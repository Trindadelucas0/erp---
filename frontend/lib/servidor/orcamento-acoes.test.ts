// @vitest-environment node
/**
 * Ações do orçamento (fechar, reabrir, copiar, copiar pedido) num banco de teste em pasta
 * temporária: vencido não fecha, Pix e link travam, preço é o de hoje, produto e cliente fora de
 * venda são recusados na hora de vender e ação desconhecida não responde "ok".
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { NextRequest } from 'next/server'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { hojeBrasilia } from '@/lib/data-brasilia'

type Tratar = (req: NextRequest, contexto: { params: Promise<{ rota: string[] }> }) => Promise<Response>
type Reg = Record<string, unknown>

const pastaOriginal = process.cwd()
let pasta = ''
let rotas: Record<'GET' | 'POST' | 'PATCH', Tratar>

const agora = new Date().toISOString()
const hoje = hojeBrasilia()
const emUmaHora = new Date(Date.now() + 3_600_000).toISOString()
const VENDAS = ['vendas:view', 'vendas:create', 'vendas:edit', 'vendas:approve']
const linha = (produtoId: string, precoUnitario: number, extra: Reg = {}) => ({ id: `l-${produtoId}`, produtoId, codigo: produtoId, descricao: `Produto ${produtoId}`, quantidade: 1, precoUnitario, ...extra })
const orcamento = (id: string, extra: Reg = {}) => ({
  id,
  numero: id.slice(1),
  data: hoje,
  validade: '2099-12-31',
  status: 'em_aberto',
  clienteNome: 'Cliente de teste',
  cnpj: '11.222.333/0001-81',
  vendedorId: 'vend',
  condicaoPagamento: 'pix',
  prazoEntrega: 'a_retirar',
  total: 100,
  itens: [linha('a', 100)],
  ...extra,
})
const pix = (orcamentoId: string, situacao: string) => ({ id: `px-${orcamentoId}`, txid: `tx-${orcamentoId}`, orcamentoId, valor: 100, situacao, criadoEm: agora, expiraEm: emUmaHora, usadaEm: null })
const produto = (id: string, extra: Reg = {}) => ({ id, sku: id, nomeVenda: `Produto ${id}`, precoVenda: 120, estoque: 100, ativo: true, ...extra })
const pessoa = (id: string, cargoId: string) => ({ id, nome: `Pessoa ${id}`, cargoId, ativo: true, acesso: { habilitado: true } })
const cargo = (id: string, administrador: boolean) => ({ id, nome: administrador ? 'Administrador' : 'Vendedor', acesso: { administrador, paginas: administrador ? [] : ['orcamentos', 'pedidos-venda'], permissoes: administrador ? [] : VENDAS, bloqueios: [] } })

function bancoDeTeste() {
  return {
    usuarios: [],
    papeis: [],
    versaoReceberVendedor: 1,
    empresas: [{ id: 'e1', name: 'Empresa teste', active: true }],
    cargos: [cargo('cg-vend', false), cargo('cg-admin', true)],
    funcionarios: [pessoa('vend', 'cg-vend'), pessoa('vend2', 'cg-vend'), pessoa('adm', 'cg-admin')],
    sessoes: Object.fromEntries(['vend', 'vend2', 'adm'].map((p) => [`tk-${p}`, { pessoaId: p, criadaEm: agora }])),
    turnosCaixa: [{ id: 't1', numero: 1, status: 'aberto', operadorId: 'adm', valorAbertura: 0, entradas: [] }],
    clientes: [
      { id: 'c1', nome: 'Cliente de teste', cnpj: '11.222.333/0001-81', ativo: true },
      { id: 'c2', nome: 'Cliente parado', cnpj: '22.333.444/0001-81', ativo: false },
    ],
    produtos: [produto('a'), produto('b'), produto('off', { ativo: false }), produto('bloq', { bloqueadoVenda: true }), produto('promo'), produto('semPreco', { precoVenda: null })],
    // Preço fixo cadastrado quando o produto custava mais: hoje está acima do preço de venda.
    promocoes: [{ id: 'pr', nome: 'Antiga', ativo: true, inicio: '2020-01-01', fim: '2099-12-31', tipo: 'preco_fixo', valor: 150, produtoIds: ['promo'], observacoes: '' }],
    orcamentos: [
      orcamento('o1', { validade: '2020-01-01' }),
      orcamento('o2', { validade: '2020-01-01' }),
      orcamento('o3', { validade: '2020-01-01' }),
      orcamento('o4', { status: 'perdido' }),
      orcamento('o5', { validade: '2020-01-01', itens: [linha('a', 100), linha('promo', 100), linha('semPreco', 50)] }),
      orcamento('o6'),
      orcamento('o7'),
      orcamento('o8', { itens: [linha('a', 100), linha('off', 10)] }),
      orcamento('o9', { itens: [linha('a', 100), linha('bloq', 10)] }),
      orcamento('o10', { cnpj: '22.333.444/0001-81' }),
      orcamento('o11', { itens: [linha('a', 100), linha('b', 10, { quantidade: 0 })] }),
      orcamento('o12', { itens: [linha('a', 120)], total: 120 }),
      orcamento('o13'),
    ],
    pixCobrancas: [pix('o2', 'ativa'), pix('o3', 'paga'), pix('o7', 'ativa')],
    linksCartao: [{ id: 'lk', orcamentoId: 'o13', valor: 100, situacao: 'ativa', criadoEm: agora, expiraEm: emUmaHora, usadaEm: null }],
    pedidosVenda: [
      {
        id: 'pv1',
        numero: '70',
        data: '2020-01-10',
        status: 'entregue',
        vendedorId: 'vend',
        clienteNome: 'Cliente de teste',
        itens: [
          { id: 'i1', produtoId: 'a', descricao: 'Produto a', quantidade: 5, precoUnitario: 80 },
          { id: 'i2', produtoId: 'b', descricao: 'Produto b', quantidade: 2, precoUnitario: 80, percentualDesconto: 50 },
          { id: 'i3', codigo: 'b', descricao: 'Produto b', quantidade: 1, precoUnitario: 80 },
          { id: 'i4', produtoId: 'off', descricao: 'Produto off', quantidade: 1, precoUnitario: 80 },
          { id: 'i5', produtoId: 'sumiu', descricao: 'Produto sumido', quantidade: 1, precoUnitario: 80 },
        ],
      },
      { id: 'pv2', numero: '71', data: '2020-01-11', status: 'entregue', vendedorId: 'vend2', itens: [{ id: 'i1', produtoId: 'b', quantidade: 1 }] },
    ],
    devolucoesVenda: [{ id: 'd1', pedidoId: 'pv2', data: '2021-05-10', status: 'concluida', total: 30 }],
  }
}

async function chamar(quem: string, metodo: 'GET' | 'POST' | 'PATCH', caminho: string, corpo?: unknown) {
  const req = new NextRequest(`http://localhost/api${caminho}`, {
    method: metodo,
    headers: { authorization: `Bearer tk-${quem}`, 'content-type': 'application/json' },
    body: corpo === undefined ? undefined : JSON.stringify(corpo),
  })
  const r = await rotas[metodo](req, { params: Promise.resolve({ rota: caminho.split('?')[0].split('/').filter(Boolean) }) })
  const json = ((await r.json().catch(() => null)) ?? {}) as Reg
  return { status: r.status, json, mensagem: String(json.mensagem ?? '') }
}
const agir = (id: string, acao: string, corpo: unknown = {}, quem = 'vend') => chamar(quem, 'POST', `/orcamentos/${id}/${acao}`, corpo)
const noBanco = (id: string) => (JSON.parse(readFileSync(path.join(pasta, 'dados', 'db.json'), 'utf8')).orcamentos as Reg[]).find((o) => o.id === id)!

beforeAll(async () => {
  pasta = mkdtempSync(path.join(tmpdir(), 'erp-orcamento-acoes-'))
  mkdirSync(path.join(pasta, 'dados'))
  writeFileSync(path.join(pasta, 'dados', 'db.json'), JSON.stringify(bancoDeTeste()))
  process.chdir(pasta)
  rotas = (await import('@/app/api/[...rota]/route')) as unknown as typeof rotas
}, 120_000)

afterAll(() => {
  process.chdir(pastaOriginal)
  rmSync(pasta, { recursive: true, force: true })
})

describe('fechar pedido', () => {
  it('orçamento vencido não fecha (item 32)', async () => {
    const r = await agir('o1', 'finalizar')
    expect(r.status).toBe(409)
    expect(r.mensagem).toMatch(/venceu em 01\/01\/2020.*antes de fechar o pedido/)
    expect(noBanco('o1').status).toBe('em_aberto')
  })

  it('produto desativado ou bloqueado e cliente inativo não vendem, mas o orçamento abre e salva (item 39)', async () => {
    for (const [id, motivo] of [['o8', /Produto off \(linha 2\): desativado/], ['o9', /bloqueado para venda/], ['o10', /Cliente inativo/]] as const) {
      const fechar = await agir(id, 'finalizar')
      expect(fechar.status).toBe(409)
      expect(fechar.mensagem).toMatch(motivo)
      const receber = await agirNoCaixa(id)
      expect(receber.mensagem).toMatch(motivo)
      expect(receber.status).toBe(400)
      expect((await chamar('vend', 'GET', `/orcamentos/${id}`)).status).toBe(200)
      const { itens, cnpj } = noBanco(id)
      expect((await chamar('vend', 'PATCH', `/orcamentos/${id}`, { itens, cnpj, observacoes: 'ok' })).mensagem).toBe('')
    }
    const novo = await chamar('vend', 'POST', '/orcamentos', { clienteNome: 'Cliente parado', cnpj: '22.333.444/0001-81', itens: [] })
    expect(novo.mensagem).toMatch(/Cliente inativo/)
  })

  it('item sem quantidade não entra no pedido (item 99)', async () => {
    const r = await agir('o11', 'finalizar')
    expect(r.status).toBe(409)
    expect(r.mensagem).toMatch(/Item sem quantidade: Produto b \(linha 2\)/)
  })

  it('orçamento em dia continua fechando', async () => {
    const r = await agir('o12', 'finalizar')
    expect(r.mensagem).toBe('')
    expect(noBanco('o12').status).toBe('convertido')
  })
})

const agirNoCaixa = (id: string) => chamar('adm', 'POST', `/receber-pagamento/orcamentos/${id}`, { origem: 'caixa', formaPagamento: 'dinheiro', valorRecebido: 1000 })

describe('reabrir negociação', () => {
  it('com Pix ou link na mão do cliente: recusa e não muda nada (item 34)', async () => {
    const r = await agir('o2', 'reabrir')
    expect(r.status).toBe(400)
    expect(r.mensagem).toMatch(/cancele o Pix antes/)
    expect(noBanco('o2')).toMatchObject({ total: 100, validade: '2020-01-01' })
    expect((await agir('o13', 'reabrir')).mensagem).toMatch(/cancele o link antes/)
  })

  it('Pix já pago: reabre sem mudar o preço, para o valor pago continuar valendo', async () => {
    const r = await agir('o3', 'reabrir')
    expect(r.status).toBe(200)
    expect(noBanco('o3')).toMatchObject({ status: 'em_aberto', total: 100 })
    expect(String(noBanco('o3').validade) >= hoje).toBe(true)
  })

  it('sem cobrança em aberto: preço de hoje', async () => {
    expect((await agir('o4', 'reabrir')).status).toBe(200)
    expect(noBanco('o4')).toMatchObject({ status: 'em_aberto', total: 120 })
  })
})

describe('copiar', () => {
  it('orçamento de outro vendedor sai com o preço de hoje; promoção mais cara não vale (itens 35 e 37)', async () => {
    const r = await agir('o5', 'copiar', {}, 'vend2')
    expect(r.status).toBe(201)
    const copia = r.json.orcamento as Reg
    // Sem preço no cadastro (último item): fica o preço que estava.
    expect((copia.itens as Reg[]).map((i) => i.precoUnitario)).toEqual([120, 120, 50])
    expect(copia.total).toBe(290)
    expect(JSON.stringify(copia.crm)).toMatch(/Preços atualizados/)
    expect(noBanco('o5').total).toBe(100)
  })

  it('itens de um pedido: entram os que faltam, com preço de hoje, e o resto é avisado (item 33)', async () => {
    const r = await agir('o6', 'copiar-pedido', { pedidoVendaId: 'pv1' })
    expect(r.status).toBe(200)
    const itens = noBanco('o6').itens as Reg[]
    expect(itens).toHaveLength(2)
    expect(itens[1]).toMatchObject({ produtoId: 'b', quantidade: 3, precoUnitario: 120, percentualDesconto: 0 })
    expect(itens[1].id).toBeTruthy()
    expect(noBanco('o6').total).toBe(460)
    expect(r.json.avisoCopia).toMatch(/1 item copiado do pedido nº 70/)
    expect(r.json.avisoCopia).toMatch(/Já estavam no orçamento.*Produto a/)
    expect(r.json.avisoCopia).toMatch(/Produto off \(desativado\), Produto sumido \(não está mais no cadastro\)/)
  })

  it('pedido de outro vendedor, Pix na mão do cliente ou orçamento fechado: recusa', async () => {
    expect((await agir('o6', 'copiar-pedido', { pedidoVendaId: 'pv2' })).status).toBe(404)
    expect((await agir('o7', 'copiar-pedido', { pedidoVendaId: 'pv1' })).mensagem).toMatch(/cancele o Pix antes/)
    expect((await agir('o12', 'copiar-pedido', { pedidoVendaId: 'pv1' })).status).toBe(409)
  })

  it('ação que não existe não responde "ok"', async () => {
    const r = await agir('o6', 'qualquer-coisa')
    expect(r.status).toBe(404)
    expect(r.mensagem).toMatch(/Nada foi alterado/)
  })
})

describe('relatório de vendas', () => {
  it('quem só teve devolução no período aparece (item 98)', async () => {
    const r = await chamar('adm', 'GET', '/relatorios/vendas?inicio=2021-05-01&fim=2021-05-31')
    expect(r.json.totais).toMatchObject({ devolucoes: 30 })
    expect(r.json.porVendedor).toEqual([expect.objectContaining({ vendedorId: 'vend2', pedidos: 0, valor: 0, devolucoes: 30 })])
  })
})