// @vitest-environment node
/**
 * Pix do vendedor sem depender de tela aberta, num banco de teste em pasta temporária:
 *  - o servidor confere no banco e conclui a venda sozinho (a ronda);
 *  - orçamento com Pix em aberto não se altera; para alterar, cancela-se o Pix no banco;
 *  - Pix pago que não vira venda fica com pendência, à vista de quem resolve.
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { NextRequest } from 'next/server'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { ConectorPix, PixNoBanco } from '@/lib/servidor/boleto-bancos/tipos'

type Tratar = (req: NextRequest, contexto: { params: Promise<{ rota: string[] }> }) => Promise<Response>
type ModuloPix = typeof import('@/lib/servidor/pix-cobranca')

const pastaOriginal = process.cwd()
let pasta = ''
let tratar: Tratar
let pix: ModuloPix
let desfazerConector: () => void

const agora = new Date().toISOString()
const hoje = agora.slice(0, 10)
const emUmaHora = new Date(Date.now() + 3_600_000).toISOString()
const arquivo = (texto: string) => `data:application/octet-stream;base64,${Buffer.from(texto).toString('base64')}`
const pessoa = (id: string, cargoId: string) => ({ id, nome: `Pessoa ${id}`, cargoId, ativo: true, acesso: { habilitado: true } })
const VENDAS = ['vendas:view', 'vendas:create', 'vendas:edit', 'vendas:approve']
const orcamento = (id: string, numero: number, extra: Record<string, unknown> = {}) => ({
  id,
  numero,
  data: hoje,
  status: 'em_aberto',
  clienteNome: 'Cliente de teste',
  cnpj: '11.222.333/0001-81',
  vendedorId: 'vend',
  condicaoPagamento: 'pix',
  prazoEntrega: 'a_retirar',
  total: 100,
  itens: [{ id: 'it1', descricao: 'Item de teste', quantidade: 1, precoUnitario: 100 }],
  ...extra,
})
const cobranca = (id: string, orcamentoId: string, criadoPorId: string, extra: Record<string, unknown> = {}) => ({
  id,
  txid: `tx-${id}`,
  orcamentoId,
  orcamentoNumero: orcamentoId,
  clienteNome: 'Cliente de teste',
  valor: 100,
  copiaECola: '000201-copia-e-cola',
  situacao: 'ativa',
  parametroId: 'pb1',
  banco: 'inter',
  criadoEm: agora,
  criadoPor: `Pessoa ${criadoPorId}`,
  criadoPorId,
  origem: 'vendedor',
  expiraEm: emUmaHora,
  pagoEm: null,
  usadaEm: null,
  ...extra,
})

function bancoDeTeste() {
  return {
    usuarios: [],
    papeis: [],
    versaoReceberVendedor: 1,
    empresas: [{ id: 'e1', name: 'Empresa teste', active: true }],
    cargos: [
      { id: 'cg-admin', nome: 'Administrador', acesso: { administrador: true, paginas: [], permissoes: [] } },
      { id: 'cg-vend', nome: 'Vendedor', acesso: { administrador: false, paginas: ['orcamentos'], permissoes: VENDAS, bloqueios: [] } },
      { id: 'cg-sem', nome: 'Vendedor sem liberação', acesso: { administrador: false, paginas: ['orcamentos'], permissoes: VENDAS, bloqueios: ['orcamentos/receber'] } },
      { id: 'cg-caixa', nome: 'Caixa', acesso: { administrador: false, paginas: ['receber-pagamento'], permissoes: VENDAS, bloqueios: [] } },
    ],
    funcionarios: [pessoa('adm', 'cg-admin'), pessoa('vend', 'cg-vend'), pessoa('sem', 'cg-sem'), pessoa('caixa', 'cg-caixa')],
    sessoes: Object.fromEntries(['adm', 'vend', 'sem', 'caixa'].map((p) => [`tk-${p}`, { pessoaId: p, criadaEm: agora }])),
    contas: [{ id: 'banco1', nome: 'Banco teste', tipo: 'banco' }],
    configuracaoTef: { ativo: true, provedor: 'simulador', permitirContingencia: true },
    parametrosBoleto: [
      {
        id: 'pb1',
        nome: 'Inter',
        ativo: true,
        padrao: true,
        banco: 'inter',
        ambiente: 'producao',
        clientId: 'id-de-teste',
        clientSecret: 'segredo-de-teste',
        certificadoBase64: arquivo('-----BEGIN CERTIFICATE-----\nteste\n-----END CERTIFICATE-----'),
        chaveBase64: arquivo(`-----BEGIN ${'PRIVATE'} KEY-----\nteste\n-----END ${'PRIVATE'} KEY-----`),
        pixAtivo: true,
        pixChave: '12345678000195',
        contaId: 'banco1',
      },
    ],
    orcamentos: [
      orcamento('o1', 1),
      orcamento('o2', 2),
      orcamento('o3', 3),
      orcamento('o4', 4),
      orcamento('o5', 5, { status: 'perdido' }),
      orcamento('o6', 6),
      orcamento('o7', 7),
      orcamento('o8', 8),
    ],
    pedidosVenda: [],
    pixCobrancas: [
      cobranca('px1', 'o1', 'vend'),
      cobranca('px2', 'o2', 'vend'),
      cobranca('px3', 'o3', 'sem'),
      cobranca('px4', 'o4', 'vend'),
      cobranca('px5', 'o5', 'vend'),
      cobranca('px6', 'o6', 'vend'),
      cobranca('px7', 'o7', 'vend'),
      cobranca('px8', 'o8', 'caixa', { origem: 'caixa', criadoPorId: null, situacao: 'paga', pagoEm: agora }),
    ],
  }
}

/** Banco de mentira: o teste diz o que foi pago e quando o banco está fora do ar. */
const noBancoFalso = { pagos: new Set<string>(), cancelados: new Set<string>(), foraDoAr: false }
const resposta = (txid: string): PixNoBanco => {
  const paga = noBancoFalso.pagos.has(txid)
  const cancelada = noBancoFalso.cancelados.has(txid)
  return {
    txid,
    situacao: paga ? 'paga' : cancelada ? 'cancelada' : 'ativa',
    situacaoOriginal: paga ? 'CONCLUIDA' : cancelada ? 'REMOVIDA_PELO_USUARIO_RECEBEDOR' : 'ATIVA',
    copiaECola: '000201-copia-e-cola',
    valorPago: paga ? 100 : null,
    pagoEm: paga ? agora : null,
    endToEndId: paga ? 'E123' : '',
  }
}
const conectorFalso: ConectorPix = {
  banco: 'inter',
  nome: 'Banco Inter',
  async testar() {
    return 'ok'
  },
  async criar(_c, pedido) {
    return resposta(pedido.txid)
  },
  async consultar(_c, txid) {
    if (noBancoFalso.foraDoAr) throw new Error('Banco fora do ar.')
    return resposta(txid)
  },
  async cancelar(_c, txid) {
    if (noBancoFalso.foraDoAr) throw new Error('Banco fora do ar.')
    if (noBancoFalso.pagos.has(txid)) throw new Error('A cobrança já foi concluída.')
    noBancoFalso.cancelados.add(txid)
    return resposta(txid)
  },
}

async function chamar(metodo: string, caminho: string, corpo?: unknown, token = 'tk-vend') {
  const req = new NextRequest(`http://localhost/api${caminho}`, {
    method: metodo,
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: corpo === undefined ? undefined : JSON.stringify(corpo),
  })
  const r = await tratar(req, { params: Promise.resolve({ rota: caminho.split('?')[0].split('/').filter(Boolean) }) })
  const json = (await r.json().catch(() => null)) as Record<string, unknown> | null
  return { status: r.status, json: json ?? {}, mensagem: String(json?.mensagem ?? '') }
}

const lerColecao = (colecao: string) => JSON.parse(readFileSync(path.join(pasta, 'dados', 'db.json'), 'utf8'))[colecao] as Record<string, unknown>[]
const cobrancaNoBanco = (id: string) => lerColecao('pixCobrancas').find((c) => c.id === id)!
const orcamentoNoBanco = (id: string) => lerColecao('orcamentos').find((o) => o.id === id)!
const editar = (id: string, token = 'tk-vend') => chamar('PUT', `/orcamentos/${id}`, { ...orcamento(id, Number(id.slice(1))), observacoes: 'alterado' }, token)

beforeAll(async () => {
  pasta = mkdtempSync(path.join(tmpdir(), 'erp-pix-servidor-teste-'))
  mkdirSync(path.join(pasta, 'dados'))
  writeFileSync(path.join(pasta, 'dados', 'db.json'), JSON.stringify(bancoDeTeste()))
  process.chdir(pasta)
  // Só depois de trocar de pasta: o banco de dados é o da pasta temporária.
  tratar = (await import('@/app/api/[...rota]/route')).POST as unknown as Tratar
  pix = await import('@/lib/servidor/pix-cobranca')
  const bancos = await import('@/lib/servidor/boleto-bancos')
  desfazerConector = bancos.trocarConectorPixParaTeste('inter', conectorFalso)
  Object.assign(pix.configuracaoPix, { intervaloConsultaMs: 0, consultaRecenteMs: 0, consultaAntigaMs: 0, intervaloAguardandoMs: 0 })
}, 120_000)

afterAll(() => {
  desfazerConector?.()
  process.chdir(pastaOriginal)
  rmSync(pasta, { recursive: true, force: true })
})

beforeEach(() => {
  noBancoFalso.foraDoAr = false
})

describe('orçamento com Pix em aberto', () => {
  it('não se altera, não recebe desconto e não se exclui enquanto o Pix vale', async () => {
    const r = await editar('o1')
    expect(r.status).toBe(409)
    expect(r.mensagem).toMatch(/Há um Pix de R\$\s?100,00 enviado ao cliente no orçamento nº 1/)
    expect(r.mensagem).toMatch(/cancele o Pix antes/)
    expect((await chamar('POST', '/orcamentos/o1/desconto', { percentual: 5 })).status).toBe(409)
    expect((await chamar('DELETE', '/orcamentos/o1', undefined, 'tk-adm')).status).toBe(409)
    expect(orcamentoNoBanco('o1').observacoes).toBeUndefined()
  })

  it('a tela do orçamento recebe o Pix em aberto e a frase da trava', async () => {
    const r = await chamar('GET', '/receber-pagamento/pix/orcamento/o1')
    expect(r.status).toBe(200)
    expect(r.json.pix).toMatchObject({ id: 'px1', situacao: 'ativa', valor: 100 })
    expect(String(r.json.trava)).toMatch(/cancele o Pix antes/)
    expect((await chamar('GET', '/receber-pagamento/pix/orcamento/nao-existe')).json).toEqual({ pix: null, trava: '' })
  })

  it('banco fora do ar: o Pix não é dado por cancelado e o orçamento continua travado', async () => {
    noBancoFalso.foraDoAr = true
    const r = await chamar('POST', '/receber-pagamento/pix/px1/cancelar', {})
    expect(r.status).toBe(502)
    expect(r.mensagem).toMatch(/continua valendo/)
    expect(cobrancaNoBanco('px1').situacao).toBe('ativa')
    expect((await editar('o1')).status).toBe(409)
  })

  it('cancelar o Pix no banco libera a edição', async () => {
    const r = await chamar('POST', '/receber-pagamento/pix/px1/cancelar', {})
    expect(r.mensagem).toBe('')
    expect(r.status).toBe(200)
    expect(noBancoFalso.cancelados.has('tx-px1')).toBe(true)
    expect(cobrancaNoBanco('px1')).toMatchObject({ situacao: 'cancelada', canceladaPor: 'Pessoa vend' })
    const depois = await editar('o1')
    expect(depois.mensagem).toBe('')
    expect(depois.status).toBe(200)
    expect(orcamentoNoBanco('o1').observacoes).toBe('alterado')
  })

  it('o cliente pagou antes do cancelamento: não cancela, guarda como pago e mantém a trava', async () => {
    noBancoFalso.pagos.add('tx-px2')
    const r = await chamar('POST', '/receber-pagamento/pix/px2/cancelar', {})
    expect(r.status).toBe(409)
    expect(r.mensagem).toMatch(/já pagou este Pix/)
    expect(cobrancaNoBanco('px2')).toMatchObject({ situacao: 'paga', endToEndId: 'E123' })
    const edicao = await editar('o2')
    expect(edicao.status).toBe(409)
    expect(edicao.mensagem).toMatch(/já pagou o Pix/)
  })

  it('Pix já pago: o caixa não recebe o mesmo orçamento de outra forma', async () => {
    const r = await chamar('POST', '/receber-pagamento/orcamentos/o2', { formaPagamento: 'dinheiro', origem: 'caixa', valorRecebido: 100 }, 'tk-caixa')
    expect(r.status).toBe(409)
    expect(r.mensagem).toMatch(/já pagou o Pix deste orçamento/)
  })
})

describe('o servidor conclui o Pix sozinho', () => {
  it('Pix pago com o sistema fechado: a ronda gera o pedido em nome do vendedor', async () => {
    await pix.varrerPixEmAberto()
    const usado = cobrancaNoBanco('px2')
    expect(usado.usadaEm).toBeTruthy()
    expect(usado.concluidaPeloSistema).toBe(true)
    expect(usado.pendencia).toBeUndefined()
    const pedido = lerColecao('pedidosVenda').find((p) => String(p.numero) === String(usado.pedidoNumero))!
    expect(pedido.pagamento).toMatchObject({ forma: 'pix', origem: 'vendedor', recebidoPorId: 'vend', concluidoPeloSistema: true })
    expect(orcamentoNoBanco('o2').status).toBe('convertido')
    const lista = await chamar('GET', '/receber-pagamento/pix/aguardando')
    expect((lista.json.pix as { id: string }[]).find((p) => p.id === 'px2')).toMatchObject({ situacao: 'concluida', concluidaPeloSistema: true, venda: { id: pedido.id } })
  })

  it('a ronda não conclui duas vezes; pedir de novo devolve a venda já feita', async () => {
    const pedidosAntes = lerColecao('pedidosVenda').length
    await pix.varrerPixEmAberto()
    expect(lerColecao('pedidosVenda').length).toBe(pedidosAntes)
    const r = await chamar('POST', '/receber-pagamento/pix/px2/concluir', {})
    expect(r.status).toBe(200)
    expect(r.json).toMatchObject({ jaConcluido: true, venda: { numero: Number(cobrancaNoBanco('px2').pedidoNumero) } })
  })

  it('Pix pago que não pode virar venda fica com pendência, sem tentar a toda hora', async () => {
    // Quem gerou perdeu a liberação de receber: a venda não é concluída em nome dele.
    noBancoFalso.pagos.add('tx-px3')
    await pix.varrerPixEmAberto()
    const c = cobrancaNoBanco('px3')
    expect(c.situacao).toBe('paga')
    expect(c.usadaEm).toBeFalsy()
    expect(String((c.pendencia as { mensagem: string }).mensagem)).toMatch(/não tem liberação/)
    const primeiraTentativa = (c.pendencia as { em: string }).em
    await pix.varrerPixEmAberto()
    expect((cobrancaNoBanco('px3').pendencia as { em: string }).em).toBe(primeiraTentativa)
    const lista = await chamar('GET', '/receber-pagamento/pix/aguardando', undefined, 'tk-adm')
    expect(String((lista.json.pix as { id: string; pendencia: string }[]).find((p) => p.id === 'px3')!.pendencia)).toMatch(/não tem liberação/)
  })

  it('só quem gerou ou o Administrador pede a conclusão; baixa sem venda é só do Administrador', async () => {
    expect((await chamar('POST', '/receber-pagamento/pix/px3/concluir', {}, 'tk-vend')).status).toBe(403)
    expect((await chamar('POST', '/receber-pagamento/pix/px3/baixar-sem-venda', {}, 'tk-vend')).status).toBe(403)
    expect((await editar('o3', 'tk-adm')).status).toBe(409)
    const baixa = await chamar('POST', '/receber-pagamento/pix/px3/baixar-sem-venda', {}, 'tk-adm')
    expect(baixa.status).toBe(200)
    expect(cobrancaNoBanco('px3')).toMatchObject({ descartada: true, descartadaPor: 'Pessoa adm' })
    // Sai da lista e o orçamento volta a poder ser alterado.
    const lista = await chamar('GET', '/receber-pagamento/pix/aguardando', undefined, 'tk-adm')
    expect((lista.json.pix as { id: string }[]).some((p) => p.id === 'px3')).toBe(false)
    expect((await editar('o3', 'tk-adm')).status).toBe(200)
  })

  it('orçamento que não espera mais pagamento: a ronda cancela o Pix no banco', async () => {
    expect(noBancoFalso.cancelados.has('tx-px5')).toBe(true)
    expect(cobrancaNoBanco('px5')).toMatchObject({ situacao: 'cancelada', canceladaPor: 'Sistema' })
  })

  it('cliente no balcão: a tela pede a conclusão e recebe a venda', async () => {
    noBancoFalso.pagos.add('tx-px4')
    await chamar('GET', '/receber-pagamento/pix/px4')
    const r = await chamar('POST', '/receber-pagamento/pix/px4/concluir', {})
    expect(r.mensagem).toBe('')
    expect(r.status).toBe(201)
    expect((r.json.venda as { numero: number }).numero).toBeGreaterThan(0)
    expect(cobrancaNoBanco('px4').concluidaPeloSistema).toBeUndefined()
  })

  it('Pix em aberto e banco fora do ar: o caixa não recebe de outra forma, porque o cliente ainda pode pagar', async () => {
    noBancoFalso.foraDoAr = true
    const r = await chamar('POST', '/receber-pagamento/orcamentos/o7', { formaPagamento: 'pix', origem: 'caixa', pixSemQrMotivo: 'Cliente pagou pela chave' }, 'tk-caixa')
    expect(r.status).toBe(409)
    expect(r.mensagem).toMatch(/Para não receber duas vezes/)
    expect(orcamentoNoBanco('o7').status).toBe('em_aberto')
  })

  it('o cliente pagou o Pix que a tela ainda mostrava em aberto: não recebe outra vez', async () => {
    noBancoFalso.pagos.add('tx-px7')
    const pedidosAntes = lerColecao('pedidosVenda').length
    const r = await chamar('POST', '/receber-pagamento/orcamentos/o7', { formaPagamento: 'pix', origem: 'caixa', pixSemQrMotivo: 'Cliente pagou pela chave' }, 'tk-caixa')
    expect(r.status).toBe(409)
    expect(r.mensagem).toMatch(/já pagou o Pix/)
    expect(cobrancaNoBanco('px7').situacao).toBe('paga')
    expect(lerColecao('pedidosVenda').length).toBe(pedidosAntes)
  })

  it('Pix do caixa pago e sem venda aparece para o Administrador resolver, e só para ele', async () => {
    const doAdm = (await chamar('GET', '/receber-pagamento/pix/aguardando', undefined, 'tk-adm')).json.pix as { id: string; pendencia: string; doCaixa: boolean }[]
    expect(doAdm.find((p) => p.id === 'px8')).toMatchObject({ doCaixa: true, pendencia: expect.stringMatching(/gerado no caixa/) })
    const doVendedor = (await chamar('GET', '/receber-pagamento/pix/aguardando')).json.pix as { id: string }[]
    expect(doVendedor.some((p) => p.id === 'px8')).toBe(false)
  })

  it('recebido no caixa de outra forma: o Pix ainda em aberto é cancelado no banco', async () => {
    await chamar('POST', '/turnos-caixa', { valorAbertura: 0 }, 'tk-caixa')
    let r = await chamar('POST', '/receber-pagamento/orcamentos/o6', { formaPagamento: 'pix', origem: 'caixa' }, 'tk-caixa')
    // Pix sem o QR Code no caixa: o servidor exige o motivo, como a tela.
    expect(r.status).toBe(400)
    expect(r.mensagem).toContain('sem o QR Code')
    r = await chamar('POST', '/receber-pagamento/orcamentos/o6', { formaPagamento: 'pix', origem: 'caixa', pixSemQrMotivo: 'Cliente pagou pela chave' }, 'tk-caixa')
    expect(r.mensagem).toBe('')
    expect(r.status).toBe(201)
    for (let i = 0; i < 50 && cobrancaNoBanco('px6').situacao === 'ativa'; i++) await new Promise((ok) => setTimeout(ok, 20))
    expect(cobrancaNoBanco('px6')).toMatchObject({ situacao: 'cancelada', canceladaPor: 'Sistema' })
  })
})