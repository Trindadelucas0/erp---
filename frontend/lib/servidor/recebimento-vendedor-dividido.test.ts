// @vitest-environment node
/**
 * Pagamento dividido pelo vendedor (tela do orçamento), de ponta a ponta num banco de teste em pasta
 * temporária: 2 a 3 formas entre cartão pelo TEF (uma transação por cartão) e Pix pelo QR Code do
 * valor da parte. Dinheiro, boleto e cartão sem TEF continuam só no caixa.
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { NextRequest } from 'next/server'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { recusaRecebimentoDoVendedor } from '@/lib/financeiro/recebimento-vendedor'

type Tratar = (req: NextRequest, contexto: { params: Promise<{ rota: string[] }> }) => Promise<Response>

const pastaOriginal = process.cwd()
let pasta = ''
let tratar: Tratar

const agora = new Date().toISOString()
const hoje = agora.slice(0, 10)
const emUmaHora = new Date(Date.now() + 3_600_000).toISOString()
const arquivo = (texto: string) => `data:application/octet-stream;base64,${Buffer.from(texto).toString('base64')}`
const VENDAS = ['vendas:view', 'vendas:create', 'vendas:edit', 'vendas:approve']
const orcamento = (id: string, numero: number) => ({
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
})
const cobranca = (id: string, orcamentoId: string, valor: number, extra: Record<string, unknown> = {}) => ({
  id,
  txid: `tx-${id}`,
  orcamentoId,
  orcamentoNumero: orcamentoId,
  clienteNome: 'Cliente de teste',
  valor,
  copiaECola: '000201-copia-e-cola',
  situacao: 'paga',
  parametroId: 'pb1',
  banco: 'inter',
  criadoEm: agora,
  criadoPor: 'Pessoa vend',
  criadoPorId: 'vend',
  origem: 'vendedor',
  expiraEm: emUmaHora,
  pagoEm: agora,
  usadaEm: null,
  parcial: true,
  ...extra,
})
const cartao = (id: string, tipo: 'credito' | 'debito') => ({
  id,
  bandeira: 'visa',
  tipo,
  nomeExibicao: tipo === 'credito' ? 'Visa Crédito' : 'Visa Débito',
  ativo: true,
  permitirParcelamento: tipo === 'credito',
  adquirenteId: 'adq1',
  taxas: [
    { numeroParcelas: 1, taxaPercentual: 2, prazoDias: tipo === 'credito' ? 30 : 1, valorFixo: 0 },
    ...(tipo === 'credito' ? [{ numeroParcelas: 2, taxaPercentual: 4, prazoDias: 30, valorFixo: 0 }] : []),
  ],
})

function bancoDeTeste() {
  return {
    usuarios: [],
    papeis: [],
    versaoReceberVendedor: 1,
    empresas: [{ id: 'e1', name: 'Empresa teste', active: true }],
    cargos: [{ id: 'cg-vend', nome: 'Vendedor', acesso: { administrador: false, paginas: ['orcamentos'], permissoes: VENDAS, bloqueios: [] } }],
    funcionarios: [{ id: 'vend', nome: 'Pessoa vend', cargoId: 'cg-vend', ativo: true, acesso: { habilitado: true } }],
    sessoes: { 'tk-vend': { pessoaId: 'vend', criadaEm: agora } },
    contas: [{ id: 'banco1', nome: 'Banco teste', tipo: 'banco' }],
    adquirentes: [{ id: 'adq1', nome: 'Cielo', ativo: true }],
    cartoesPagamento: [cartao('car-cred', 'credito'), cartao('car-deb', 'debito')],
    configuracaoTef: { ativo: true, provedor: 'simulador', permitirContingencia: true },
    parametrosVendas: { regrasPagamento: { travarFormaMaisCara: false, travarCreditoDeFormaMaisCara: false } },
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
    orcamentos: [orcamento('o1', 1), orcamento('o2', 2), orcamento('o3', 3), orcamento('o4', 4)],
    pedidosVenda: [],
    pixCobrancas: [cobranca('px-40', 'o2', 40), cobranca('px-30', 'o3', 30), cobranca('px-so', 'o4', 40)],
  }
}

async function chamar(metodo: string, caminho: string, corpo?: unknown) {
  const req = new NextRequest(`http://localhost/api${caminho}`, {
    method: metodo,
    headers: { authorization: 'Bearer tk-vend', 'content-type': 'application/json' },
    body: corpo === undefined ? undefined : JSON.stringify(corpo),
  })
  const resposta = await tratar(req, { params: Promise.resolve({ rota: caminho.split('?')[0].split('/').filter(Boolean) }) })
  const json = (await resposta.json().catch(() => null)) as Record<string, unknown> | null
  return { status: resposta.status, json: json ?? {}, mensagem: String(json?.mensagem ?? '') }
}

const noBanco = (colecao: string) => JSON.parse(readFileSync(path.join(pasta, 'dados', 'db.json'), 'utf8'))[colecao] as Record<string, unknown>[]
const tef = (transacaoId: string) => ({ transacaoId, nsu: `nsu-${transacaoId}`, codigoAutorizacao: `aut-${transacaoId}`, bandeira: 'VISA', comprovanteCliente: 'via cliente', comprovanteLoja: 'via loja' })
const receber = (id: string, pagamentos: Record<string, unknown>[]) => chamar('POST', `/receber-pagamento/orcamentos/${id}`, { origem: 'vendedor', pagamentos })

beforeAll(async () => {
  pasta = mkdtempSync(path.join(tmpdir(), 'erp-vendedor-dividido-'))
  mkdirSync(path.join(pasta, 'dados'))
  writeFileSync(path.join(pasta, 'dados', 'db.json'), JSON.stringify(bancoDeTeste()))
  process.chdir(pasta)
  tratar = (await import('@/app/api/[...rota]/route')).POST as unknown as Tratar
}, 120_000)

afterAll(() => {
  process.chdir(pastaOriginal)
  rmSync(pasta, { recursive: true, force: true })
})

describe('regra do pagamento dividido pelo vendedor', () => {
  const base = { forma: 'dividido', dividido: true, pixAtivo: true, tefAtivo: true, temPixDoQrCode: false, temTef: false }
  const parte = (forma: string, ok = true) => ({ forma, temTef: ok && forma !== 'pix', temPixDoQrCode: ok && forma === 'pix' })

  it('só entre Pix do QR Code e cartão pelo TEF, cada parte confirmada', () => {
    expect(recusaRecebimentoDoVendedor({ ...base, partes: [parte('cartao_credito'), parte('cartao_debito')] })).toBe('')
    expect(recusaRecebimentoDoVendedor({ ...base, partes: [parte('cartao_credito'), parte('pix')] })).toBe('')
    expect(recusaRecebimentoDoVendedor({ ...base, partes: [parte('cartao_credito'), parte('dinheiro')] })).toMatch(/caixa/)
    expect(recusaRecebimentoDoVendedor({ ...base })).toMatch(/caixa/)
    expect(recusaRecebimentoDoVendedor({ ...base, partes: [parte('cartao_credito', false), parte('pix')] })).toMatch(/Parte 1.*pinpad/)
    expect(recusaRecebimentoDoVendedor({ ...base, partes: [parte('cartao_credito'), parte('pix', false)] })).toMatch(/Parte 2.*QR Code/)
    expect(recusaRecebimentoDoVendedor({ ...base, tefAtivo: false, partes: [parte('cartao_credito'), parte('pix')] })).toMatch(/Parte 1.*TEF/)
  })
})

describe('pagamento dividido pelo vendedor na API', () => {
  it('parte em dinheiro, cartão sem TEF e Pix sem QR Code são recusados', async () => {
    const dinheiro = await receber('o1', [{ forma: 'cartao_credito', valor: 60, tef: tef('t-x') }, { forma: 'dinheiro', valor: 40 }])
    expect(dinheiro.status).toBe(409)
    expect(dinheiro.mensagem).toMatch(/caixa/)
    const semTef = await receber('o1', [{ forma: 'cartao_credito', valor: 60 }, { forma: 'cartao_debito', valor: 40, tef: tef('t-x') }])
    expect(semTef.status).toBe(409)
    expect(semTef.mensagem).toMatch(/Parte 1.*pinpad/)
    const semQr = await receber('o1', [{ forma: 'cartao_credito', valor: 60, tef: tef('t-x') }, { forma: 'pix', valor: 40 }])
    expect(semQr.status).toBe(409)
    expect(semQr.mensagem).toMatch(/Parte 2.*QR Code/)
    expect(noBanco('orcamentos').find((o) => o.id === 'o1')!.status).toBe('em_aberto')
  })

  it('a mesma transação TEF não vale para duas partes; a soma tem de fechar o total', async () => {
    const repetida = await receber('o1', [{ forma: 'cartao_credito', valor: 60, tef: tef('t-1') }, { forma: 'cartao_debito', valor: 40, tef: tef('t-1') }])
    expect(repetida.status).toBe(409)
    expect(repetida.mensagem).toMatch(/já foi usada/)
    const faltando = await receber('o1', [{ forma: 'cartao_credito', valor: 50, tef: tef('t-1') }, { forma: 'cartao_debito', valor: 40, tef: tef('t-2') }])
    expect(faltando.status).toBe(409)
    expect(faltando.mensagem).toMatch(/faltam/)
  })

  it('dois cartões: recebe, guarda o TEF de cada parte e gera os recebíveis', async () => {
    const r = await receber('o1', [
      { forma: 'cartao_credito', valor: 60, numeroParcelas: 2, tef: tef('t-1') },
      { forma: 'cartao_debito', valor: 40, tef: tef('t-2') },
    ])
    expect(r.mensagem).toBe('')
    expect(r.status).toBe(201)
    const pedido = noBanco('pedidosVenda').find((p) => p.id === (r.json.venda as { id: string }).id)!
    const pagamento = pedido.pagamento as { forma: string; origem: string; partes: { forma: string; valor: number; tef: { nsu: string } }[] }
    expect(pagamento).toMatchObject({ forma: 'cartao_credito+cartao_debito', origem: 'vendedor' })
    expect(pagamento.partes.map((p) => [p.forma, p.valor, p.tef.nsu])).toEqual([
      ['cartao_credito', 60, 'nsu-t-1'],
      ['cartao_debito', 40, 'nsu-t-2'],
    ])
    const financeiro = (r.json.venda as { financeiro: { cartoes: unknown[] } }).financeiro
    expect(financeiro.cartoes).toHaveLength(2)
    // A transação de uma venda não vale em outra.
    const outra = await receber('o3', [{ forma: 'cartao_credito', valor: 70, tef: tef('t-1') }, { forma: 'pix', valor: 30, pixCobrancaId: 'px-30' }])
    expect(outra.status).toBe(409)
    expect(outra.mensagem).toMatch(/já foi usada/)
  })

  it('cartão + Pix: o QR Code tem de ser do valor da parte; recebido, o Pix fica usado', async () => {
    const valorErrado = await receber('o2', [{ forma: 'cartao_credito', valor: 50, tef: tef('t-3') }, { forma: 'pix', valor: 50, pixCobrancaId: 'px-40' }])
    expect(valorErrado.status).toBe(409)
    expect(valorErrado.mensagem).toMatch(/Parte 2/)
    const r = await receber('o2', [{ forma: 'cartao_credito', valor: 60, tef: tef('t-3') }, { forma: 'pix', valor: 40, pixCobrancaId: 'px-40' }])
    expect(r.mensagem).toBe('')
    expect(r.status).toBe(201)
    const pedido = noBanco('pedidosVenda').find((p) => p.id === (r.json.venda as { id: string }).id)!
    expect(pedido.pagamento).toMatchObject({ forma: 'cartao_credito+pix', origem: 'vendedor', pix: { cobrancaId: 'px-40' } })
    expect(noBanco('pixCobrancas').find((c) => c.id === 'px-40')!.usadaEm).toBeTruthy()
    expect(noBanco('orcamentos').find((o) => o.id === 'o2')!.status).toBe('convertido')
  })

  it('o Pix de uma parte não fecha a venda sozinho nem vale como Pix do orçamento inteiro', async () => {
    const sozinho = await chamar('POST', '/receber-pagamento/pix/px-so/concluir', {})
    expect(sozinho.status).toBe(409)
    expect(sozinho.mensagem).toMatch(/pagamento dividido/)
    const inteiro = await chamar('POST', '/receber-pagamento/orcamentos/o4', { formaPagamento: 'pix', origem: 'vendedor', pixCobrancaId: 'px-so' })
    expect(inteiro.status).toBe(409)
    expect(noBanco('orcamentos').find((o) => o.id === 'o4')!.status).toBe('em_aberto')
  })

  it('o Pix de uma parte tem de ser menor que o total', async () => {
    const r = await chamar('POST', '/receber-pagamento/pix', { orcamentoId: 'o1', origem: 'vendedor', valor: 100 })
    // o1 já foi recebido acima: a recusa vem antes; em orçamento aberto, o valor igual ao total é recusado.
    expect([400, 409]).toContain(r.status)
    const aberto = await chamar('POST', '/receber-pagamento/pix', { orcamentoId: 'o4', origem: 'vendedor', valor: 100 })
    expect(aberto.status).toBe(400)
    expect(aberto.mensagem).toMatch(/menor que o total/)
  })
})
