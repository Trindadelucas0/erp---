// @vitest-environment node
/**
 * Recebimento pelo vendedor (tela do orçamento), de ponta a ponta num banco de teste em pasta
 * temporária: só Pix do QR Code confirmado pelo banco e cartão pelo TEF; o resto é do caixa.
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { NextRequest } from 'next/server'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { Banco } from '@/lib/servidor/banco-json'
import { formaIndisponivelParaVendedor, recusaRecebimentoDoVendedor } from '@/lib/financeiro/recebimento-vendedor'

type Tratar = (req: NextRequest, contexto: { params: Promise<{ rota: string[] }> }) => Promise<Response>

const pastaOriginal = process.cwd()
let pasta = ''
let tratar: Tratar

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
  situacao: 'paga',
  parametroId: 'pb1',
  banco: 'inter',
  criadoEm: agora,
  criadoPor: `Pessoa ${criadoPorId}`,
  criadoPorId,
  origem: 'vendedor',
  expiraEm: emUmaHora,
  pagoEm: agora,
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
    funcionarios: [pessoa('adm', 'cg-admin'), pessoa('vend', 'cg-vend'), pessoa('outro', 'cg-vend'), pessoa('sem', 'cg-sem'), pessoa('caixa', 'cg-caixa')],
    sessoes: Object.fromEntries(['adm', 'vend', 'outro', 'sem', 'caixa'].map((p) => [`tk-${p}`, { pessoaId: p, criadaEm: agora }])),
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
    orcamentos: [orcamento('o1', 1), orcamento('o2', 2), orcamento('o3', 3, { creditoUsado: 10 }), orcamento('o5', 5)],
    pedidosVenda: [],
    pixCobrancas: [cobranca('px-vend', 'o2', 'vend'), cobranca('px-outro', 'o5', 'outro'), cobranca('px-caixa', 'o5', 'caixa', { origem: 'caixa', criadoPorId: null })],
  }
}

async function chamar(metodo: string, caminho: string, corpo?: unknown, token = 'tk-vend') {
  const req = new NextRequest(`http://localhost/api${caminho}`, {
    method: metodo,
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: corpo === undefined ? undefined : JSON.stringify(corpo),
  })
  const resposta = await tratar(req, { params: Promise.resolve({ rota: caminho.split('?')[0].split('/').filter(Boolean) }) })
  const json = (await resposta.json().catch(() => null)) as Record<string, unknown> | null
  return { status: resposta.status, json: json ?? {}, mensagem: String(json?.mensagem ?? '') }
}

const noBanco = (colecao: string) => JSON.parse(readFileSync(path.join(pasta, 'dados', 'db.json'), 'utf8'))[colecao] as Record<string, unknown>[]

beforeAll(async () => {
  pasta = mkdtempSync(path.join(tmpdir(), 'erp-vendedor-teste-'))
  mkdirSync(path.join(pasta, 'dados'))
  writeFileSync(path.join(pasta, 'dados', 'db.json'), JSON.stringify(bancoDeTeste()))
  process.chdir(pasta)
  tratar = (await import('@/app/api/[...rota]/route')).POST as unknown as Tratar
}, 120_000)

afterAll(() => {
  process.chdir(pastaOriginal)
  rmSync(pasta, { recursive: true, force: true })
})

describe('regras do recebimento pelo vendedor', () => {
  const base = { dividido: false, pixAtivo: true, tefAtivo: true, temPixDoQrCode: false, temTef: false }

  it('só Pix e cartão; dinheiro, boleto e dividido sem as partes confirmadas são do caixa', () => {
    expect(recusaRecebimentoDoVendedor({ ...base, forma: 'dinheiro' })).toMatch(/caixa/)
    expect(recusaRecebimentoDoVendedor({ ...base, forma: 'boleto' })).toMatch(/caixa/)
    expect(recusaRecebimentoDoVendedor({ ...base, forma: 'pix', dividido: true, temPixDoQrCode: true })).toMatch(/caixa/)
  })

  it('Pix só com o QR Code do banco; cartão só com o TEF', () => {
    expect(recusaRecebimentoDoVendedor({ ...base, forma: 'pix' })).toMatch(/QR Code/)
    expect(recusaRecebimentoDoVendedor({ ...base, forma: 'pix', temPixDoQrCode: true })).toBe('')
    expect(recusaRecebimentoDoVendedor({ ...base, forma: 'cartao_credito' })).toMatch(/pinpad/)
    expect(recusaRecebimentoDoVendedor({ ...base, forma: 'cartao_debito', temTef: true })).toBe('')
  })

  it('banco do Pix ou TEF fora do ar: manda para o caixa', () => {
    expect(formaIndisponivelParaVendedor('pix', { pixAtivo: false, tefAtivo: true })).toMatch(/caixa/)
    expect(formaIndisponivelParaVendedor('cartao_credito', { pixAtivo: true, tefAtivo: false })).toMatch(/POS.*caixa/)
    expect(recusaRecebimentoDoVendedor({ ...base, forma: 'cartao_credito', tefAtivo: false, temTef: true })).toMatch(/caixa/)
  })

  it('a liberação começa desligada nos cargos com a tela Orçamentos (uma vez)', async () => {
    // Importado aqui: o módulo do banco lê a pasta de dados ao carregar (já a pasta de teste).
    const { bloquearRecebimentoDoVendedorNosCargos } = await import('@/lib/servidor/acessos')
    const banco = {
      cargos: [
        { id: 'adm', acesso: { administrador: true, paginas: ['orcamentos'], permissoes: [] } },
        { id: 'vend', acesso: { administrador: false, paginas: ['orcamentos'], permissoes: [], bloqueios: ['x/y'] } },
        { id: 'caixa', acesso: { administrador: false, paginas: ['receber-pagamento'], permissoes: [] } },
      ],
    } as unknown as Banco
    const bloqueios = (id: string) => (banco.cargos as { id: string; acesso: { bloqueios?: string[] } }[]).find((c) => c.id === id)!.acesso.bloqueios
    expect(bloquearRecebimentoDoVendedorNosCargos(banco)).toBe(true)
    expect(bloqueios('vend')).toEqual(['x/y', 'orcamentos/receber'])
    expect(bloqueios('adm')).toBeUndefined()
    expect(bloqueios('caixa')).toBeUndefined()
    expect(bloquearRecebimentoDoVendedorNosCargos(banco)).toBe(false)
  })
})

describe('recebimento pelo vendedor na API', () => {
  const receber = (id: string, corpo: Record<string, unknown>, token?: string) => chamar('POST', `/receber-pagamento/orcamentos/${id}`, corpo, token)

  it('sem a liberação do cargo não recebe', async () => {
    const r = await receber('o1', { formaPagamento: 'pix', origem: 'vendedor', pixCobrancaId: 'px-outro' }, 'tk-sem')
    expect(r.status).toBe(403)
    expect(r.mensagem).toMatch(/liberação/)
  })

  it('dinheiro, boleto e pagamento dividido são recusados, mesmo dizendo que é o caixa', async () => {
    for (const corpo of [
      { formaPagamento: 'dinheiro', origem: 'vendedor' },
      { formaPagamento: 'boleto', origem: 'vendedor' },
      // Quem não tem a tela do caixa é tratado como vendedor, diga a tela o que disser.
      { formaPagamento: 'dinheiro', origem: 'caixa' },
      { origem: 'vendedor', pagamentos: [{ forma: 'pix', valor: 50 }, { forma: 'dinheiro', valor: 50 }] },
    ]) {
      const r = await receber('o1', corpo)
      expect(r.status).toBe(409)
      expect(r.mensagem).toMatch(/caixa/)
    }
    expect(noBanco('orcamentos').find((o) => o.id === 'o1')!.status).toBe('em_aberto')
  })

  it('cartão sem TEF (maquininha avulsa) e Pix sem QR Code confirmado são recusados', async () => {
    const pos = await receber('o1', { formaPagamento: 'cartao_credito', origem: 'vendedor', contingenciaTef: true })
    expect(pos.status).toBe(409)
    expect(pos.mensagem).toMatch(/TEF/)
    const pix = await receber('o1', { formaPagamento: 'pix', origem: 'vendedor' })
    expect(pix.status).toBe(409)
    expect(pix.mensagem).toMatch(/QR Code/)
  })

  it('orçamento com crédito do cliente só no caixa', async () => {
    const r = await receber('o3', { formaPagamento: 'pix', origem: 'vendedor', pixCobrancaId: 'px-vend' })
    expect(r.status).toBe(409)
    expect(r.mensagem).toMatch(/crédito do cliente/)
  })

  it('o caixa continua recebendo dinheiro (a regra do vendedor não vale para ele)', async () => {
    const r = await receber('o1', { formaPagamento: 'dinheiro', origem: 'caixa', valorRecebido: 100 }, 'tk-caixa')
    // Só falta o turno aberto: prova que passou da regra do vendedor.
    expect(r.mensagem).toMatch(/turno/)
  })

  it('"Pix aguardando" mostra só os do próprio vendedor; o Administrador vê todos e o do caixa pago sem venda', async () => {
    const meus = await chamar('GET', '/receber-pagamento/pix/aguardando')
    expect(meus.status).toBe(200)
    expect((meus.json.pix as { id: string; meu: boolean }[]).map((p) => [p.id, p.meu])).toEqual([['px-vend', true]])
    const todos = await chamar('GET', '/receber-pagamento/pix/aguardando', undefined, 'tk-adm')
    expect((todos.json.pix as { id: string; meu: boolean }[]).map((p) => p.id).sort()).toEqual(['px-caixa', 'px-outro', 'px-vend'])
    expect((todos.json.pix as { meu: boolean }[]).every((p) => !p.meu)).toBe(true)
  })

  it('Pix do QR Code confirmado pelo banco: recebe, marca a origem e sai do "Pix aguardando"', async () => {
    const r = await receber('o2', { formaPagamento: 'pix', origem: 'vendedor', pixCobrancaId: 'px-vend' })
    expect(r.mensagem).toBe('')
    expect(r.status).toBe(201)
    const pedido = noBanco('pedidosVenda').find((p) => p.orcamentoId === 'o2' || p.orcamentoNumero === 2 || p.id === (r.json.venda as { id: string }).id)!
    expect(pedido.pagamento).toMatchObject({ forma: 'pix', origem: 'vendedor', recebidoPorId: 'vend', recebidoPor: 'Pessoa vend' })
    expect(noBanco('pixCobrancas').find((c) => c.id === 'px-vend')!.usadaEm).toBeTruthy()
    const depois = await chamar('GET', '/receber-pagamento/pix/aguardando')
    // Sai dos em aberto e fica algumas horas como recebido, com o pedido.
    expect(depois.json.pix).toMatchObject([{ id: 'px-vend', situacao: 'concluida', venda: { numero: Number(pedido.numero) }, concluidaPeloSistema: false }])
    // O mesmo Pix não vale duas vezes.
    expect((await receber('o2', { formaPagamento: 'pix', origem: 'vendedor', pixCobrancaId: 'px-vend' })).status).toBe(409)
  })

  it('o relatório de vendas mostra o que o vendedor recebeu', async () => {
    const r = await chamar('GET', `/relatorios/vendas?inicio=${hoje.slice(0, 8)}01&fim=${hoje}`, undefined, 'tk-adm')
    expect(r.status).toBe(200)
    expect(r.json.recebidoPeloVendedor).toEqual([{ recebidoPor: 'Pessoa vend', forma: 'Pix (QR Code)', pedidos: 1, valor: 100 }])
  })

  // Por último: regrava o banco de teste.
  it('Pix cancelado some do "Pix aguardando" quando o orçamento já virou pedido (foi ao caixa)', async () => {
    let gravacoes = 0
    const gravar = (status: string) => {
      const banco = bancoDeTeste()
      Object.assign(banco.pixCobrancas[0], { situacao: 'cancelada', canceladaEm: new Date().toISOString() })
      Object.assign(banco.orcamentos.find((o: { id: string }) => o.id === 'o2')!, { status })
      const arquivo = path.join(pasta, 'dados', 'db.json')
      writeFileSync(arquivo, JSON.stringify(banco))
      // O sistema nota a mudança pela data do arquivo: duas gravações no mesmo instante teriam a
      // mesma data e a segunda passaria despercebida. Cada gravação ganha uma data só dela.
      gravacoes += 1
      utimesSync(arquivo, new Date(), new Date(Date.now() + gravacoes * 5000))
    }
    gravar('em_aberto')
    const aberto = await chamar('GET', '/receber-pagamento/pix/aguardando')
    expect(aberto.json.pix).toMatchObject([{ id: 'px-vend', situacao: 'cancelada' }])
    gravar('convertido')
    const fechado = await chamar('GET', '/receber-pagamento/pix/aguardando')
    expect(fechado.json.pix).toEqual([])
  })
})
