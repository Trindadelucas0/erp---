// @vitest-environment node
/** Item 13: nenhum produto nasce sem código, código não se repete e o estoque segue o vínculo, não o código. */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { NextRequest } from 'next/server'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { montarDevolucao, type PedidoParaDevolucao } from '@/lib/devolucoes'
import type { Banco } from './banco-json'

type Tratar = (req: NextRequest, contexto: { params: Promise<{ rota: string[] }> }) => Promise<Response>

const pastaOriginal = process.cwd()
let pasta = ''
let tratar: Tratar
let acharProdutoDoItem: typeof import('./estoque').acharProdutoDoItem
let saldosDoProduto: typeof import('./estoque').saldosDoProduto

function bancoDeTeste() {
  return {
    usuarios: [],
    papeis: [],
    contasBancariasPessoas: {},
    pessoas: {},
    ncms: [],
    cargos: [{ id: 'cg-admin', nome: 'Administrador', acesso: { administrador: true, paginas: [], permissoes: [] } }],
    funcionarios: [{ id: 'adm', nome: 'adm', cargoId: 'cg-admin', ativo: true, acesso: { habilitado: true } }],
    sessoes: { tk: { pessoaId: 'adm', criadaEm: new Date().toISOString() } },
    produtos: [
      { id: 'sem', nomeVenda: 'ANTIGO SEM CODIGO', ativo: true },
      { id: 'r1', sku: '000007', nomeVenda: 'REPETIDO UM', ativo: true },
      { id: 'r2', sku: '000007', nomeVenda: 'REPETIDO DOIS', ativo: true },
      { id: 'ok', sku: '000012', nomeVenda: 'CERTO', ativo: true },
    ],
  }
}

async function chamar(metodo: string, rota: string, corpo?: unknown) {
  const req = new NextRequest(`http://localhost/api${rota}`, {
    method: metodo,
    headers: { authorization: 'Bearer tk', 'content-type': 'application/json' },
    body: corpo === undefined ? undefined : JSON.stringify(corpo),
  })
  const resposta = await tratar(req, { params: Promise.resolve({ rota: rota.split('/').filter(Boolean) }) })
  return { status: resposta.status, json: ((await resposta.json().catch(() => ({}))) ?? {}) as Record<string, unknown> }
}

const produto = (id: string) =>
  (JSON.parse(readFileSync(path.join(pasta, 'dados', 'db.json'), 'utf8')).produtos as Record<string, unknown>[]).find((p) => p.id === id)!

beforeAll(async () => {
  pasta = mkdtempSync(path.join(tmpdir(), 'erp-codigo-produto-'))
  mkdirSync(path.join(pasta, 'dados'))
  writeFileSync(path.join(pasta, 'dados', 'db.json'), JSON.stringify(bancoDeTeste()))
  // O caminho do banco é lido quando o módulo carrega: troca a pasta antes de importar qualquer peça do servidor.
  process.chdir(pasta)
  ;({ acharProdutoDoItem, saldosDoProduto } = await import('./estoque'))
  tratar = (await import('@/app/api/[...rota]/route')).POST as unknown as Tratar
}, 60000)

afterAll(() => {
  process.chdir(pastaOriginal)
  rmSync(pasta, { recursive: true, force: true })
})

describe('código do produto', () => {
  it('produto novo sem código recebe o próximo; dois seguidos não repetem', async () => {
    const a = await chamar('POST', '/produtos', { nomeVenda: 'NOVO A' })
    const b = await chamar('POST', '/produtos', { nomeVenda: 'NOVO B', sku: '' })
    expect([a.status, b.status]).toEqual([201, 201])
    expect([a.json.sku, b.json.sku]).toEqual(['000013', '000014'])
  })

  it('recusa criar com código que já existe (com ou sem ponto)', async () => {
    const r = await chamar('POST', '/produtos', { nomeVenda: 'COPIA', sku: '000.012' })
    expect(r.status).toBe(409)
    expect(JSON.stringify(r.json)).toContain('CERTO')
  })

  it('produto antigo sem código ou com código repetido continua editável', async () => {
    expect((await chamar('PUT', '/produtos/sem', { sku: null, nomeVenda: 'ANTIGO MUDADO' })).status).toBe(200)
    expect((await chamar('PUT', '/produtos/r2', { sku: '000007', nomeVenda: 'REPETIDO MUDADO' })).status).toBe(200)
    expect(produto('r2').nomeVenda).toBe('REPETIDO MUDADO')
  })

  it('mudar o código: recusa o de outro produto e o vazio; aceita um livre', async () => {
    expect((await chamar('PUT', '/produtos/r2', { sku: '000012' })).status).toBe(409)
    expect((await chamar('PUT', '/produtos/ok', { sku: '' })).status).toBe(409)
    expect(produto('ok').sku).toBe('000012')
    expect((await chamar('PUT', '/produtos/sem', { sku: '900' })).status).toBe(200)
    expect(produto('sem').sku).toBe('900')
  })
})

it('similares voltam com nome e código; o excluído sai (item 102)', async () => {
  expect((await chamar('PUT', '/produtos/ok', { similaresIds: ['r1', 'excluido'] })).status).toBe(200)
  const req = new NextRequest('http://localhost/api/produtos/ok', { headers: { authorization: 'Bearer tk' } })
  const lido = (await (await tratar(req, { params: Promise.resolve({ rota: ['produtos', 'ok'] }) })).json()) as { produto: { similares: unknown } }
  expect(lido.produto.similares).toEqual([{ id: 'r1', nomeVenda: 'REPETIDO UM', sku: '000007', urlFotoMiniatura: null }])
  expect(produto('ok').similares).toBeUndefined()
})

describe('item com código repetido', () => {
  const produtos = [
    { id: 'p1', sku: '1', ativo: true, estoque: 10 },
    { id: 'p2', sku: '1', ativo: true, estoque: 10 },
  ]
  it('vale o vínculo do item, não o primeiro produto com o mesmo código', () => {
    expect(acharProdutoDoItem(produtos, { produtoId: 'p2', codigo: '1' })?.id).toBe('p2')
    expect(acharProdutoDoItem(produtos, { codigo: '1' })?.id).toBe('p1')
    expect(acharProdutoDoItem([{ ...produtos[0], ativo: false }, produtos[1]], { codigo: '1' })?.id).toBe('p2')
    expect(acharProdutoDoItem(produtos, {})).toBeUndefined()
  })
  it('a venda reserva o produto vendido', () => {
    const banco = {
      produtos,
      pedidosVenda: [{ id: 'v1', numero: '1', status: 'aguardando_separacao', itens: [{ id: 'i1', produtoId: 'p2', codigo: '1', quantidade: 3 }] }],
    } as unknown as Banco
    expect(saldosDoProduto(banco, 'p1').qtdReservada).toBe(0)
    expect(saldosDoProduto(banco, 'p2').qtdReservada).toBe(3)
  })
  it('a devolução guarda o produto do item do pedido', () => {
    const pedido = { id: 'v1', numero: '1', clienteNome: 'C', itens: [{ id: 'i1', produtoId: 'p2', codigo: '1', descricao: 'X', quantidade: 3, total: 30 }] } as PedidoParaDevolucao
    const r = montarDevolucao(pedido, [], { itens: [{ itemId: 'i1', quantidade: 1 }], devolverFrete: false } as never)
    expect(r.itens[0].produtoId).toBe('p2')
  })
})
