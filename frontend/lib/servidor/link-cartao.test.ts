// @vitest-environment node
/**
 * Link de pagamento por cartão de crédito, num banco de teste em pasta temporária, com o simulador:
 *  - só cliente autorizado (e, se exigido, com final de cartão cadastrado) recebe link;
 *  - cartão com final fora do cadastro não é cobrado e o link continua valendo;
 *  - orçamento com link em aberto não se altera; cancelar o link libera;
 *  - o servidor conclui a venda sozinho quando o link é pago.
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { NextRequest } from 'next/server'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

type Tratar = (req: NextRequest, contexto: { params: Promise<{ rota: string[] }> }) => Promise<Response>
type ModuloLink = typeof import('@/lib/servidor/link-cartao')

const pastaOriginal = process.cwd()
let pasta = ''
let tratar: Tratar
let modulo: ModuloLink

const agora = new Date().toISOString()
const hoje = agora.slice(0, 10)
const pessoa = (id: string, cargoId: string) => ({ id, nome: `Pessoa ${id}`, cargoId, ativo: true, acesso: { habilitado: true } })
const VENDAS = ['vendas:view', 'vendas:create', 'vendas:edit', 'vendas:approve', 'clientes:view', 'clientes:edit', 'clientes:create']
const orcamento = (id: string, numero: number, clienteId: string, extra: Record<string, unknown> = {}) => ({
  id,
  numero,
  data: hoje,
  status: 'em_aberto',
  clienteId,
  clienteNome: `Cliente ${clienteId}`,
  cnpj: '11.222.333/0001-81',
  vendedorId: 'vend',
  condicaoPagamento: 'cartao_credito',
  prazoEntrega: 'a_retirar',
  total: 100,
  itens: [{ id: 'it1', descricao: 'Item de teste', quantidade: 1, precoUnitario: 100 }],
  ...extra,
})
const cliente = (id: string, extra: Record<string, unknown> = {}) => ({ id, nome: `Cliente ${id}`, tipo: 'PJ', cnpj: '11.222.333/0001-81', statusAprovacao: 'ativo', ativo: true, ...extra })

function bancoDeTeste() {
  return {
    usuarios: [],
    papeis: [],
    versaoReceberVendedor: 1,
    versaoAutorizarLinkCartao: 1,
    empresas: [{ id: 'e1', name: 'Empresa teste', active: true }],
    cargos: [
      { id: 'cg-admin', nome: 'Administrador', acesso: { administrador: true, paginas: [], permissoes: [] } },
      { id: 'cg-vend', nome: 'Vendedor', acesso: { administrador: false, paginas: ['orcamentos', 'clientes'], permissoes: VENDAS, bloqueios: ['clientes/campo:link-cartao'] } },
      { id: 'cg-sem', nome: 'Vendedor sem liberação', acesso: { administrador: false, paginas: ['orcamentos'], permissoes: VENDAS, bloqueios: ['orcamentos/receber'] } },
    ],
    funcionarios: [pessoa('adm', 'cg-admin'), pessoa('vend', 'cg-vend'), pessoa('sem', 'cg-sem')],
    sessoes: Object.fromEntries(['adm', 'vend', 'sem'].map((p) => [`tk-${p}`, { pessoaId: p, criadaEm: agora }])),
    contas: [{ id: 'banco1', nome: 'Banco teste', tipo: 'banco' }],
    adquirentes: [{ id: 'adq1', nome: 'Adquirente teste', ativo: true }],
    cartoesPagamento: [
      {
        id: 'car1',
        bandeira: 'visa',
        tipo: 'credito',
        nomeExibicao: 'Crédito do link',
        ativo: true,
        permitirParcelamento: true,
        adquirenteId: 'adq1',
        taxas: [
          { numeroParcelas: 1, taxaPercentual: 3, prazoDias: 30, valorFixo: 0 },
          { numeroParcelas: 2, taxaPercentual: 4, prazoDias: 30, valorFixo: 0 },
        ],
      },
    ],
    parametrosVendas: { regrasPagamento: { travarFormaMaisCara: false, travarCreditoDeFormaMaisCara: false } },
    clientes: [
      cliente('c-ok', { linkCartaoAutorizado: true, linkCartaoFinais: ['1234', '5678'] }),
      cliente('c-nao'),
      cliente('c-sem-final', { linkCartaoAutorizado: true, linkCartaoFinais: [] }),
      cliente('c-doc', { cnpj: '45.723.174/0001-10', linkCartaoAutorizado: true, linkCartaoFinais: ['1234'] }),
    ],
    orcamentos: [
      orcamento('o1', 1, 'c-ok'),
      orcamento('o2', 2, 'c-ok'),
      orcamento('o3', 3, 'c-nao'),
      orcamento('o4', 4, 'c-sem-final'),
      orcamento('o5', 5, 'c-ok'),
      ...[6, 7, 8, 9, 10].map((n) => orcamento(`o${n}`, n, 'c-ok')),
      // Como a tela grava: sem o id do cliente, só com o CPF/CNPJ dele.
      orcamento('o11', 11, 'c-doc', { clienteId: undefined, cnpj: '45.723.174/0001-10' }),
    ],
    pedidosVenda: [],
  }
}

async function chamar(metodo: string, caminho: string, corpo?: unknown, token: string | null = 'tk-vend') {
  const req = new NextRequest(`http://localhost/api${caminho}`, {
    method: metodo,
    headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), 'content-type': 'application/json' },
    body: corpo === undefined ? undefined : JSON.stringify(corpo),
  })
  const r = await tratar(req, { params: Promise.resolve({ rota: caminho.split('?')[0].split('/').filter(Boolean) }) })
  const json = (await r.json().catch(() => null)) as Record<string, unknown> | null
  return { status: r.status, json: json ?? {}, mensagem: String(json?.mensagem ?? '') }
}

const lerColecao = (colecao: string) => (JSON.parse(readFileSync(path.join(pasta, 'dados', 'db.json'), 'utf8'))[colecao] ?? []) as Record<string, unknown>[]
const linkDoOrcamento = (orcamentoId: string) => lerColecao('linksCartao').filter((l) => l.orcamentoId === orcamentoId).at(-1)!
const gerar = (orcamentoId: string, parcelas = 1, token = 'tk-vend') => chamar('POST', '/receber-pagamento/link-cartao', { orcamentoId, parcelas }, token)
const pagarNoSimulador = (tokenDoLink: unknown, finalCartao: string) => chamar('POST', `/link-cartao-publico/${tokenDoLink}/pagar`, { finalCartao }, null)
const editar = (id: string, clienteId: string) => chamar('PUT', `/orcamentos/${id}`, { ...orcamento(id, Number(id.slice(1)), clienteId), observacoes: 'alterado' })

beforeAll(async () => {
  pasta = mkdtempSync(path.join(tmpdir(), 'erp-link-cartao-teste-'))
  mkdirSync(path.join(pasta, 'dados'))
  writeFileSync(path.join(pasta, 'dados', 'db.json'), JSON.stringify(bancoDeTeste()))
  process.chdir(pasta)
  tratar = (await import('@/app/api/[...rota]/route')).POST as unknown as Tratar
  modulo = await import('@/lib/servidor/link-cartao')
  Object.assign(modulo.configuracaoDaRonda, { consultaRecenteMs: 0, consultaAntigaMs: 0 })
}, 120_000)

afterAll(() => {
  process.chdir(pastaOriginal)
  rmSync(pasta, { recursive: true, force: true })
})

describe('configuração', () => {
  it('desligado: o vendedor não gera link', async () => {
    const r = await gerar('o1')
    expect(r.status).toBe(409)
    expect(r.mensagem).toMatch(/não está ligado/)
  })

  it('ligar exige o cartão de crédito das taxas; depois de salvo, fica disponível', async () => {
    const sem = await chamar('PUT', '/configuracoes/link-cartao', { ativo: true }, 'tk-adm')
    expect(sem.status).toBe(400)
    expect(sem.mensagem).toMatch(/Escolha o cartão de crédito/)
    const ok = await chamar('PUT', '/configuracoes/link-cartao', { ativo: true, cartaoId: 'car1', parcelasMaximas: 2, validadeHoras: 24, exigirCartaoCadastrado: true }, 'tk-adm')
    expect(ok.mensagem).toBe('')
    expect(ok.status).toBe(200)
    const s = await chamar('GET', '/receber-pagamento/link-cartao')
    expect(s.json).toMatchObject({ ativo: true, simulado: true, parcelasMaximas: 2, exigirCartaoCadastrado: true })
  })
})

describe('quem pode receber link', () => {
  it('cliente não autorizado, sem final cadastrado ou vendedor sem liberação: recusa', async () => {
    const nao = await gerar('o3')
    expect(nao.status).toBe(409)
    expect(nao.mensagem).toMatch(/não está autorizado a pagar por link/)
    const semFinal = await gerar('o4')
    expect(semFinal.status).toBe(409)
    expect(semFinal.mensagem).toMatch(/nenhum final de cartão cadastrado/)
    expect((await gerar('o1', 1, 'tk-sem')).status).toBe(403)
    // No sistema em produção o simulador não gera link (não movimenta dinheiro, mas concluiria a venda).
    const ambiente = process.env.NODE_ENV
    vi.stubEnv('NODE_ENV', 'production')
    const emProducao = await gerar('o1')
    vi.unstubAllEnvs()
    expect(process.env.NODE_ENV).toBe(ambiente)
    expect(emProducao.status).toBe(409)
    expect(emProducao.mensagem).toMatch(/só funciona em ambiente de teste/)
    expect((await gerar('o1', 3)).mensagem).toMatch(/até 2x/)
    expect(lerColecao('linksCartao')).toHaveLength(0)
  })

  it('cargo sem a liberação não autoriza cliente nem cadastra final; o Administrador sim', async () => {
    const r = await chamar('PUT', '/clientes/c-nao', { ...cliente('c-nao'), linkCartaoAutorizado: true, linkCartaoFinais: ['9999'] })
    expect(r.status).toBe(200)
    expect(lerColecao('clientes').find((c) => c.id === 'c-nao')?.linkCartaoAutorizado).not.toBe(true)
    const adm = await chamar('PUT', '/clientes/c-sem-final', { ...cliente('c-sem-final'), linkCartaoAutorizado: true, linkCartaoFinais: '4321, 12, 4321' }, 'tk-adm')
    expect(adm.status).toBe(200)
    expect(lerColecao('clientes').find((c) => c.id === 'c-sem-final')).toMatchObject({ linkCartaoAutorizado: true, linkCartaoFinais: ['4321'] })
  })
})

describe('link em aberto', () => {
  it('gera o link, trava o orçamento e não gera um segundo', async () => {
    const r = await gerar('o1', 2)
    expect(r.mensagem).toBe('')
    expect(r.status).toBe(201)
    expect(r.json.link).toMatchObject({ situacao: 'ativa', valor: 100, parcelas: 2, simulado: true })
    expect(String((r.json.link as { url: string }).url)).toMatch(/^\/pagar-link\/[0-9a-f-]{36}$/)
    const travado = await editar('o1', 'c-ok')
    expect(travado.status).toBe(409)
    expect(travado.mensagem).toMatch(/link de cartão de R\$\s?100,00 enviado ao cliente/)
    expect((await gerar('o1', 2)).status).toBe(200)
    expect((await gerar('o1', 1)).mensagem).toMatch(/Cancele-o antes de gerar outro/)
    expect(lerColecao('linksCartao')).toHaveLength(1)
    const tela = await chamar('GET', '/receber-pagamento/link-cartao/orcamento/o1')
    expect(tela.json.link).toMatchObject({ situacao: 'ativa' })
    expect(String(tela.json.trava)).toMatch(/cancele o link antes/)
  })

  it('cartão com final fora do cadastro: nada é cobrado, o vendedor é avisado e o link continua valendo', async () => {
    const link = linkDoOrcamento('o1')
    const r = await pagarNoSimulador(link.token, '0000')
    expect(r.status).toBe(409)
    expect(r.mensagem).toMatch(/não está autorizado para esta compra, e nada foi cobrado/)
    const depois = linkDoOrcamento('o1')
    expect(depois.situacao).toBe('ativa')
    expect(String((depois.ultimaRecusa as { mensagem: string }).mensagem)).toMatch(/cartão final 0000/)
    expect(lerColecao('linksCartaoSimulador').find((s) => s.id === link.idNoProvedor)?.situacao).toBe('ativa')
    expect(lerColecao('pedidosVenda')).toHaveLength(0)
  })

  it('cartão com final cadastrado: é cobrado e o servidor conclui a venda sozinho', async () => {
    const link = linkDoOrcamento('o1')
    const r = await pagarNoSimulador(link.token, '5678')
    expect(r.mensagem).toBe('Pagamento aprovado.')
    expect(r.status).toBe(200)
    expect(linkDoOrcamento('o1')).toMatchObject({ situacao: 'paga', finalCartao: '5678' })
    await modulo.varrerLinksEmAberto()
    const concluido = linkDoOrcamento('o1')
    expect(concluido.pendencia).toBeUndefined()
    expect(concluido.usadaEm).toBeTruthy()
    expect(concluido.concluidaPeloSistema).toBe(true)
    const pedido = lerColecao('pedidosVenda').at(-1)!
    expect(pedido.pagamento).toMatchObject({
      forma: 'cartao_credito',
      numeroParcelas: 2,
      origem: 'vendedor',
      concluidoPeloSistema: true,
      cartaoId: 'car1',
      linkCartao: { linkId: concluido.id, finalCartao: '5678', simulado: true },
    })
    // Um link vale para uma venda só.
    await modulo.varrerLinksEmAberto()
    expect(lerColecao('pedidosVenda')).toHaveLength(1)
    const lista = await chamar('GET', '/receber-pagamento/link-cartao/aguardando')
    expect((lista.json.links as { situacao: string }[])[0]).toMatchObject({ situacao: 'concluida', concluidaPeloSistema: true })
  })

  it('cancelar o link libera a edição e o endereço deixa de valer', async () => {
    expect((await gerar('o2')).status).toBe(201)
    const link = linkDoOrcamento('o2')
    expect((await editar('o2', 'c-ok')).status).toBe(409)
    expect((await chamar('POST', `/receber-pagamento/link-cartao/${link.id}/cancelar`, {}, 'tk-sem')).status).toBe(403)
    const r = await chamar('POST', `/receber-pagamento/link-cartao/${link.id}/cancelar`, {})
    expect(r.mensagem).toBe('')
    expect(linkDoOrcamento('o2')).toMatchObject({ situacao: 'cancelada', canceladaPor: 'Pessoa vend' })
    expect((await editar('o2', 'c-ok')).status).toBe(200)
    expect((await pagarNoSimulador(link.token, '1234')).status).toBe(409)
    expect((await chamar('GET', `/link-cartao-publico/${link.token}`, undefined, null)).json.link).toMatchObject({ situacao: 'cancelada' })
  })

  it('link pago que não vira venda: fica com pendência e só o Administrador estorna sem venda', async () => {
    expect((await gerar('o5')).status).toBe(201)
    const link = linkDoOrcamento('o5')
    expect((await pagarNoSimulador(link.token, '1234')).status).toBe(200)
    // O cartão das taxas some depois do pagamento: a venda não pode ser concluída.
    const arquivo = path.join(pasta, 'dados', 'db.json')
    const banco = JSON.parse(readFileSync(arquivo, 'utf8'))
    const cartoes = banco.cartoesPagamento
    banco.cartoesPagamento = []
    writeFileSync(arquivo, JSON.stringify(banco))
    const tentativa = await chamar('POST', `/receber-pagamento/link-cartao/${link.id}/concluir`, {})
    expect(tentativa.status).toBeGreaterThanOrEqual(400)
    expect(linkDoOrcamento('o5').pendencia).toBeTruthy()
    expect(linkDoOrcamento('o5').usadaEm).toBeFalsy()
    const depois = JSON.parse(readFileSync(arquivo, 'utf8'))
    depois.cartoesPagamento = cartoes
    writeFileSync(arquivo, JSON.stringify(depois))
    expect((await chamar('POST', `/receber-pagamento/link-cartao/${link.id}/estornar-sem-venda`, {})).status).toBe(403)
    const estorno = await chamar('POST', `/receber-pagamento/link-cartao/${link.id}/estornar-sem-venda`, {}, 'tk-adm')
    expect(estorno.mensagem).toBe('')
    expect(linkDoOrcamento('o5')).toMatchObject({ descartada: true })
    expect(lerColecao('linksCartaoSimulador').find((s) => s.id === link.idNoProvedor)?.situacao).toBe('cancelada')
    expect((await editar('o5', 'c-ok')).status).toBe(200)
  })
})

describe('receber de outra forma com link em aberto', () => {
  const receberPorFora = (id: string) => chamar('POST', `/receber-pagamento/orcamentos/${id}`, { formaPagamento: 'pix', origem: 'caixa' }, 'tk-adm')
  const situacaoDo = (id: string) => lerColecao('orcamentos').find((o) => o.id === id)?.status
  const original = () => modulo.conectorDoLinkCartao('simulador')!
  const comConector = async (mudancas: Partial<ReturnType<typeof original>>, fazer: () => Promise<void>) => {
    const desfazer = modulo.trocarConectorLinkParaTeste('simulador', { ...original(), ...mudancas })
    try {
      await fazer()
    } finally {
      desfazer()
    }
  }

  it('o link é cancelado ANTES de a venda ser gravada', async () => {
    expect((await gerar('o6')).status).toBe(201)
    const conector = original()
    let vendaNaHora: unknown = 'não cancelou'
    await comConector(
      {
        cancelar: async (idNoProvedor) => {
          vendaNaHora = situacaoDo('o6')
          return conector.cancelar(idNoProvedor)
        },
      },
      async () => {
        const r = await receberPorFora('o6')
        expect([r.status, r.mensagem]).toEqual([201, ''])
      }
    )
    expect(vendaNaHora).toBe('em_aberto')
    expect(linkDoOrcamento('o6')).toMatchObject({ situacao: 'cancelada' })
    expect((await pagarNoSimulador(linkDoOrcamento('o6').token, '1234')).status).toBe(409)
  })

  it('cancelamento que falha: não recebe, diz por quê e o link continua valendo', async () => {
    expect((await gerar('o7')).status).toBe(201)
    await comConector(
      {
        cancelar: async () => {
          throw new Error('sem resposta.')
        },
      },
      async () => {
        const r = await receberPorFora('o7')
        expect(r.status).toBe(409)
        expect(r.mensagem).toMatch(/ainda pode pagar.*precisa ser cancelado antes.*não confirmou o cancelamento.*sem resposta/)
        expect((await chamar('POST', '/receber-pagamento/orcamentos/o7/encerrar-link', {}, 'tk-adm')).status).toBe(409)
      }
    )
    expect([situacaoDo('o7'), linkDoOrcamento('o7').situacao]).toEqual(['em_aberto', 'ativa'])
    // A empresa voltou a responder: recebe.
    expect((await receberPorFora('o7')).status).toBe(201)
  })

  it('o cliente pagou no último instante: não recebe de novo e manda concluir pelo link', async () => {
    expect((await gerar('o8')).status).toBe(201)
    const link = linkDoOrcamento('o8')
    // Pago na empresa de pagamento, sem o sistema ter conferido ainda.
    await original().consultar(String(link.idNoProvedor))
    const arquivo = path.join(pasta, 'dados', 'db.json')
    const banco = JSON.parse(readFileSync(arquivo, 'utf8'))
    Object.assign(banco.linksCartaoSimulador.find((s: { id: string }) => s.id === link.idNoProvedor), { situacao: 'autorizada', finalCartao: '1234' })
    writeFileSync(arquivo, JSON.stringify(banco))
    for (let vez = 0; vez < 2; vez++) {
      const r = await receberPorFora('o8')
      expect(r.status).toBe(409)
      expect(r.mensagem).toMatch(/já pagou o link de cartão/)
    }
    expect([situacaoDo('o8'), linkDoOrcamento('o8').situacao]).toEqual(['em_aberto', 'paga'])
    expect((await chamar('POST', `/receber-pagamento/link-cartao/${link.id}/concluir`, {})).status).toBeLessThan(300)
    expect(situacaoDo('o8')).toBe('convertido')
  })

  it('link vencido: sem resposta da empresa não recebe; com resposta, recebe', async () => {
    expect((await gerar('o9')).status).toBe(201)
    const arquivo = path.join(pasta, 'dados', 'db.json')
    const banco = JSON.parse(readFileSync(arquivo, 'utf8'))
    banco.linksCartao.find((l: { orcamentoId: string }) => l.orcamentoId === 'o9').expiraEm = new Date(Date.now() - 60_000).toISOString()
    writeFileSync(arquivo, JSON.stringify(banco))
    await comConector(
      {
        consultar: async () => {
          throw new Error('fora do ar')
        },
      },
      async () => {
        expect((await receberPorFora('o9')).mensagem).toMatch(/venceu, mas ainda não foi possível confirmar/)
      }
    )
    expect((await receberPorFora('o9')).status).toBe(201)
    expect(linkDoOrcamento('o9').situacao).toBe('expirada')
  })

  it('antes do pinpad: encerra o link, e só quem pode receber', async () => {
    expect((await gerar('o10')).status).toBe(201)
    expect((await chamar('POST', '/receber-pagamento/orcamentos/o10/encerrar-link', {}, 'tk-sem')).status).toBe(403)
    expect(linkDoOrcamento('o10').situacao).toBe('ativa')
    expect((await chamar('POST', '/receber-pagamento/orcamentos/o10/encerrar-link', {}, 'tk-adm')).json).toEqual({ ok: true, cancelado: true })
    expect(linkDoOrcamento('o10').situacao).toBe('cancelada')
    expect((await chamar('POST', '/receber-pagamento/orcamentos/o10/encerrar-link', {}, 'tk-adm')).json).toEqual({ ok: true, cancelado: false })
  })
})

describe('orçamento feito na tela', () => {
  it('sem o id do cliente gravado, o cadastro é achado pelo CPF/CNPJ e o link é gerado', async () => {
    const r = await gerar('o11')
    expect(r.mensagem).toBe('')
    expect(r.status).toBe(201)
    expect(linkDoOrcamento('o11').clienteId).toBe('c-doc')
  })
})
