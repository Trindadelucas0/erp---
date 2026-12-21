// @vitest-environment node
/**
 * Aba "Aguardando recebimento" dos orçamentos, pela API, num banco de teste em pasta temporária:
 * o que aparece na lista (caixa, Pix, link) e o cancelamento, que devolve o orçamento a "em aberto".
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { NextRequest } from 'next/server'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

type Tratar = (req: NextRequest, contexto: { params: Promise<{ rota: string[] }> }) => Promise<Response>
type Linha = Record<string, unknown>

const pastaOriginal = process.cwd()
let pasta = ''
let tratar: Tratar

const agora = new Date().toISOString()
const hoje = agora.slice(0, 10)
const emUmaHora = new Date(Date.now() + 3_600_000).toISOString()
const VENDAS = ['vendas:view', 'vendas:create', 'vendas:edit', 'vendas:approve']
const pessoa = (id: string, cargoId: string) => ({ id, nome: `Pessoa ${id}`, cargoId, ativo: true, acesso: { habilitado: true } })

const orcamento = (id: string, numero: number, extra: Linha = {}) => ({
  id,
  numero: String(numero),
  data: hoje,
  status: 'em_aberto',
  clienteNome: 'Cliente de teste',
  vendedorId: 'vend',
  total: 100,
  itens: [],
  ...extra,
})
/** Orçamento que virou pedido e espera o pagamento no caixa. */
const fechado = (id: string, numero: number, pedidoId: string, extra: Linha = {}) => orcamento(id, numero, { status: 'convertido', pedidoVenda: { id: pedidoId, numero: numero + 100 }, ...extra })
const pedido = (id: string, numero: number, orcamentoId: string, extra: Linha = {}) => ({
  id,
  numero,
  orcamentoId,
  status: 'aguardando_pagamento',
  clienteNome: 'Cliente de teste',
  total: 100,
  itens: [],
  createdAt: agora,
  ...extra,
})
const titulo = (id: string, pedidoId: string) => ({ id, origem: 'pedido_venda', origemId: pedidoId, status: 'aberto', valorTotal: 100, saldoDevedor: 100 })

function bancoDeTeste() {
  return {
    usuarios: [],
    papeis: [],
    empresas: [{ id: 'e1', name: 'Empresa teste', active: true }],
    cargos: [
      { id: 'cg-admin', nome: 'Administrador', acesso: { administrador: true, paginas: [], permissoes: [] } },
      { id: 'cg-vend', nome: 'Vendedor', acesso: { administrador: false, paginas: ['orcamentos'], permissoes: VENDAS, bloqueios: [] } },
    ],
    funcionarios: [pessoa('adm', 'cg-admin'), pessoa('vend', 'cg-vend'), pessoa('outro', 'cg-vend')],
    sessoes: Object.fromEntries(['adm', 'vend', 'outro'].map((p) => [`tk-${p}`, { pessoaId: p, criadaEm: agora }])),
    orcamentos: [
      orcamento('o-aberto', 1),
      fechado('o-caixa', 2, 'pv-caixa'),
      fechado('o-pago', 3, 'pv-pago'),
      fechado('o-recebido', 4, 'pv-recebido'),
      orcamento('o-pix-pago', 5),
      orcamento('o-link', 6),
      fechado('o-do-outro', 7, 'pv-outro', { vendedorId: 'outro' }),
    ],
    pedidosVenda: [
      pedido('pv-caixa', 102, 'o-caixa'),
      // Recebeu parte no caixa: não volta a orçamento.
      pedido('pv-pago', 103, 'o-pago', { pagamento: { forma: 'dinheiro', valor: 40 } }),
      // Já pago e na separação: não espera recebimento.
      pedido('pv-recebido', 104, 'o-recebido', { status: 'aguardando_separacao', pagamento: { forma: 'pix', valor: 100 } }),
      pedido('pv-outro', 107, 'o-do-outro'),
      // Pedidos antigos de um cliente cadastrado (cartão "Último pedido" do orçamento).
      { id: 'pv-antigo-1', numero: 90, clienteId: 'cli-1', clienteNome: 'Cliente cadastrado', vendedorId: 'vend', status: 'entregue', data: '2026-01-10', total: 250, itens: [], createdAt: agora },
      { id: 'pv-antigo-2', numero: 95, clienteId: 'cli-1', clienteNome: 'Cliente cadastrado', vendedorId: 'vend', status: 'entregue', data: '2026-03-05', total: 480, itens: [], createdAt: agora },
      { id: 'pv-antigo-3', numero: 99, clienteId: 'cli-1', clienteNome: 'Cliente cadastrado', vendedorId: 'vend', status: 'cancelado', data: '2026-04-01', total: 999, itens: [], createdAt: agora },
    ],
    clientes: [{ id: 'cli-1', nome: 'Cliente cadastrado', cnpj: '11.222.333/0001-81' }],
    contasAReceber: [titulo('cr-caixa', 'pv-caixa'), titulo('cr-outro', 'pv-outro')],
    pixCobrancas: [
      { id: 'px-pago', txid: 'tx1', orcamentoId: 'o-pix-pago', valor: 100, situacao: 'paga', origem: 'vendedor', criadoPorId: 'vend', criadoEm: agora, expiraEm: emUmaHora, pagoEm: agora, usadaEm: null },
    ],
    linksCartao: [
      { id: 'lk1', orcamentoId: 'o-link', orcamentoNumero: '6', valor: 100, parcelas: 2, situacao: 'ativa', provedor: 'simulador', idNoProvedor: 'sim1', simulado: true, criadoPorId: 'vend', criadoEm: agora, expiraEm: emUmaHora, usadaEm: null },
    ],
    linksCartaoSimulador: [{ id: 'sim1', token: 'tok1', valor: 100, parcelas: 2, expiraEm: emUmaHora, situacao: 'ativa', finalCartao: '', pagoEm: null }],
  }
}

async function chamar(metodo: string, caminho: string, token = 'tk-vend') {
  const req = new NextRequest(`http://localhost/api${caminho}`, {
    method: metodo,
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: metodo === 'GET' ? undefined : '{}',
  })
  const resposta = await tratar(req, { params: Promise.resolve({ rota: caminho.split('?')[0].split('/').filter(Boolean) }) })
  const json = (await resposta.json().catch(() => null)) as Linha | null
  return { status: resposta.status, json: json ?? {}, mensagem: String(json?.mensagem ?? '') }
}

const noBanco = (colecao: string, id: string) => (JSON.parse(readFileSync(path.join(pasta, 'dados', 'db.json'), 'utf8'))[colecao] as Linha[]).find((r) => r.id === id)!
const lista = async (token = 'tk-vend') => ((await chamar('GET', '/orcamentos/aguardando-recebimento', token)).json.aguardando ?? []) as Linha[]
const doOrcamento = (itens: Linha[], id: string) => itens.find((a) => a.orcamentoId === id)

beforeAll(async () => {
  pasta = mkdtempSync(path.join(tmpdir(), 'erp-aguardando-teste-'))
  mkdirSync(path.join(pasta, 'dados'))
  writeFileSync(path.join(pasta, 'dados', 'db.json'), JSON.stringify(bancoDeTeste()))
  process.chdir(pasta)
  tratar = (await import('@/app/api/[...rota]/route')).POST as unknown as Tratar
}, 120_000)

afterAll(() => {
  process.chdir(pastaOriginal)
  rmSync(pasta, { recursive: true, force: true })
})

describe('painel de orçamentos (lista resumida)', () => {
  const painel = async (token = 'tk-vend', periodo = '') => (await chamar('GET', `/orcamentos/painel${periodo ? `?periodo=${periodo}` : ''}`, token)).json as { orcamentos: Linha[]; aguardando: Linha[] }

  it('o vendedor recebe só os dele, sem os itens completos, com quem espera recebimento', async () => {
    const meu = await painel()
    expect(meu.orcamentos.map((o) => o.id)).not.toContain('o-do-outro')
    expect(meu.orcamentos.find((o) => o.id === 'o-aberto')).toMatchObject({ numero: '1', clienteNome: 'Cliente de teste', qtdItens: 0, vendedorNome: 'Pessoa vend', total: 100 })
    expect(meu.aguardando.map((a) => a.orcamentoId)).toContain('o-caixa')
    const todos = await painel('tk-adm')
    expect(todos.orcamentos.map((o) => o.id)).toContain('o-do-outro')
  })
})

describe('último pedido do cliente', () => {
  it('traz o pedido mais recente que não foi cancelado', async () => {
    const { json } = await chamar('GET', '/orcamentos/ultimo-pedido?cliente=cli-1')
    expect(json.pedido).toEqual({ id: 'pv-antigo-2', numero: '95', data: '2026-03-05', total: 480 })
  })

  it('cliente sem pedido (ou não informado) responde vazio', async () => {
    expect((await chamar('GET', '/orcamentos/ultimo-pedido?documento=52998224725')).json.pedido).toBeNull()
    expect((await chamar('GET', '/orcamentos/ultimo-pedido')).json.pedido).toBeNull()
  })
})

describe('orçamentos aguardando recebimento', () => {
  it('lista o que está no caixa e o que tem Pix ou link enviado; o vendedor vê só os dele', async () => {
    const meus = await lista()
    expect(meus.map((a) => a.orcamentoId).sort()).toEqual(['o-caixa', 'o-link', 'o-pago', 'o-pix-pago'])
    expect(doOrcamento(meus, 'o-caixa')).toMatchObject({ tipo: 'caixa', pedidoNumero: '102', podeCancelar: true })
    expect(doOrcamento(meus, 'o-pago')).toMatchObject({ tipo: 'caixa', podeCancelar: false })
    expect(String(doOrcamento(meus, 'o-pago')!.motivoNaoCancela)).toMatch(/já recebeu pagamento/)
    expect(doOrcamento(meus, 'o-pix-pago')).toMatchObject({ tipo: 'pix', podeCancelar: false })
    expect(doOrcamento(meus, 'o-link')).toMatchObject({ tipo: 'link', podeCancelar: true })
    // O Administrador vê os de todos os vendedores.
    expect((await lista('tk-adm')).map((a) => a.orcamentoId)).toContain('o-do-outro')
  })

  it('cancelar no caixa: o pedido é cancelado, o título também, e o orçamento volta a em aberto', async () => {
    const r = await chamar('POST', '/orcamentos/o-caixa/cancelar-recebimento')
    expect(r.mensagem).toBe('')
    expect(r.status).toBe(200)
    expect(r.json).toMatchObject({ ok: true, pedidoNumero: '102' })
    const o = noBanco('orcamentos', 'o-caixa')
    expect(o.status).toBe('em_aberto')
    expect(o.pedidoVenda).toBeUndefined()
    expect(noBanco('pedidosVenda', 'pv-caixa')).toMatchObject({ status: 'cancelado', cancelamento: { por: 'Pessoa vend', voltouParaOrcamento: true } })
    expect(noBanco('contasAReceber', 'cr-caixa')).toMatchObject({ status: 'cancelado', saldoDevedor: 0 })
    const historico = (o.crm as { interacoes: { texto: string; por: string }[] }).interacoes
    expect(historico.at(-1)).toMatchObject({ por: 'Pessoa vend' })
    expect(historico.at(-1)!.texto).toMatch(/Recebimento cancelado: pedido nº 102 cancelado/)
    expect(doOrcamento(await lista(), 'o-caixa')).toBeUndefined()
    // De novo: não há mais o que cancelar.
    expect((await chamar('POST', '/orcamentos/o-caixa/cancelar-recebimento')).status).toBe(409)
  })

  it('cancelar o link de cartão: o link deixa de valer e o orçamento sai da lista', async () => {
    const r = await chamar('POST', '/orcamentos/o-link/cancelar-recebimento')
    expect(r.mensagem).toBe('')
    expect(r.status).toBe(200)
    expect(noBanco('linksCartao', 'lk1')).toMatchObject({ situacao: 'cancelada', canceladaPor: 'Pessoa vend' })
    expect(noBanco('linksCartaoSimulador', 'sim1').situacao).toBe('cancelada')
    expect(noBanco('orcamentos', 'o-link').status).toBe('em_aberto')
    expect(doOrcamento(await lista(), 'o-link')).toBeUndefined()
  })

  it('não cancela o que já recebeu dinheiro, o que não espera recebimento nem o de outro vendedor', async () => {
    const pago = await chamar('POST', '/orcamentos/o-pago/cancelar-recebimento')
    expect(pago.status).toBe(409)
    expect(pago.mensagem).toMatch(/já recebeu pagamento/)
    expect(noBanco('pedidosVenda', 'pv-pago').status).toBe('aguardando_pagamento')

    const pix = await chamar('POST', '/orcamentos/o-pix-pago/cancelar-recebimento')
    expect(pix.status).toBe(409)
    expect(pix.mensagem).toMatch(/já pagou o Pix/)
    expect(noBanco('pixCobrancas', 'px-pago').situacao).toBe('paga')

    expect((await chamar('POST', '/orcamentos/o-aberto/cancelar-recebimento')).status).toBe(409)
    expect((await chamar('POST', '/orcamentos/o-recebido/cancelar-recebimento')).status).toBe(409)

    expect((await chamar('POST', '/orcamentos/o-do-outro/cancelar-recebimento')).status).toBe(403)
    expect(noBanco('pedidosVenda', 'pv-outro').status).toBe('aguardando_pagamento')
    // O Administrador cancela o de qualquer vendedor.
    expect((await chamar('POST', '/orcamentos/o-do-outro/cancelar-recebimento', 'tk-adm')).status).toBe(200)
    expect(noBanco('orcamentos', 'o-do-outro').status).toBe('em_aberto')
  })
})
