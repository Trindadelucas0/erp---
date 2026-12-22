// @vitest-environment node
import { describe, expect, it } from 'vitest'
import type { Banco } from './banco-json'
import { buscarProdutosParaVenda } from './busca-produto-venda'
import { disponiveisDosProdutos, saldosDoProduto } from './estoque'

const HOJE = '2026-12-14'

function banco(extra: Record<string, unknown> = {}): Banco {
  return {
    produtos: [
      { id: 'p1', sku: '36120', nomeVenda: 'TUBO SOLDÁVEL 20MM BARRA C/ 6 METROS', marca: 'FORTLEV', unidade: 'UN', estoque: 148, precoVenda: 18.9, precoCusto: 9.5, codigoBarras: '7898543590644' },
      { id: 'p2', sku: '36121', nomeVenda: 'TUBO SOLDÁVEL 25MM BARRA C/ 6 METROS', marca: 'FORTLEV', unidade: 'UN', estoque: 0, precoVenda: 24.5 },
      { id: 'p3', sku: '40010', nomeVenda: 'TUBO SOLDÁVEL 20MM', marca: 'TIGRE', unidade: 'UN', estoque: 30, precoVenda: 21 },
      { id: 'p4', sku: '36217', nomeVenda: 'TUBO ESGOTO 100MM BARRA C/ 6 METROS', marca: 'FORTLEV', unidade: 'UN', estoque: 12, precoVenda: 60 },
      { id: 'p5', sku: '000152', nomeVenda: 'ADESIVO PARA TUBO SOLDÁVEL 75G', marca: 'TIGRE', unidade: 'UN', estoque: 5, precoVenda: 9, embalagensMaster: [{ codigoBarras: '17891000000152' }] },
      { id: 'p6', sku: '9.325', nomeVenda: 'LÂMPADA LED 6.500K', marca: '', unidade: 'UN', estoque: 3 },
    ],
    pedidosVenda: [],
    orcamentos: [],
    promocoes: [],
    ...extra,
  } as unknown as Banco
}

const ids = (b: Banco, q: string, resto: Record<string, unknown> = {}) => buscarProdutosParaVenda(b, { q, ...resto }, HOJE).produtos.map((p) => p.id)

describe('busca de produto do orçamento', () => {
  it('acha por trechos, em qualquer ordem e sem acento', () => {
    expect(ids(banco(), 'tubo sold')).toEqual(['p3', 'p1', 'p2', 'p5'])
    expect(ids(banco(), 'sold tubo')).toEqual(ids(banco(), 'tubo sold'))
    expect(ids(banco(), 'soldavel 25')).toEqual(['p2'])
  })

  it('desativado ou bloqueado para venda não aparece (item 39)', () => {
    const b = banco() as unknown as { produtos: Record<string, unknown>[] }
    b.produtos[0].ativo = false
    b.produtos[1].bloqueadoVenda = true
    expect(ids(b as unknown as Banco, 'tubo sold')).toEqual(['p3', 'p5'])
  })

  it('a marca digitada junto filtra', () => {
    expect(ids(banco(), 'tubo sold fortlev')).toEqual(['p1', 'p2'])
    expect(ids(banco(), 'tigre')).toEqual(['p5', 'p3'])
  })

  it('nome que começa com o trecho vem antes do que só contém', () => {
    const achados = ids(banco(), 'tubo')
    expect(achados.indexOf('p5')).toBe(achados.length - 1)
  })

  it('código exato vem primeiro: SKU, SKU sem zeros e código de barras', () => {
    const porSku = buscarProdutosParaVenda(banco(), { q: '36120' }, HOJE).produtos[0]
    expect(porSku).toMatchObject({ id: 'p1', codigoExato: true })
    expect(buscarProdutosParaVenda(banco(), { q: '152' }, HOJE).produtos[0]).toMatchObject({ id: 'p5', codigoExato: true })
    expect(buscarProdutosParaVenda(banco(), { q: '7898543590644' }, HOJE).produtos).toMatchObject([{ id: 'p1', codigoExato: true }])
    // Código de barras da embalagem e pedaço do código de barras também acham.
    expect(ids(banco(), '17891000000152')).toEqual(['p5'])
    expect(ids(banco(), '543590')).toEqual(['p1'])
  })

  it('ignora o ponto em códigos e medidas', () => {
    expect(ids(banco(), '9325')).toEqual(['p6'])
    expect(ids(banco(), '6500')).toEqual(['p6'])
  })

  it('devolve as marcas encontradas com a contagem, sem o filtro de marca mexer nela', () => {
    const r = buscarProdutosParaVenda(banco(), { q: 'tubo', marca: 'fortlev' }, HOJE)
    expect(r.marcas).toEqual([{ marca: 'FORTLEV', total: 3 }, { marca: 'TIGRE', total: 2 }])
    expect(r.total).toBe(3)
    expect(r.produtos.every((p) => p.marca === 'FORTLEV')).toBe(true)
  })

  it('só com estoque tira o que não tem disponível e ajusta as marcas', () => {
    const r = buscarProdutosParaVenda(banco(), { q: 'tubo sold', comEstoque: true }, HOJE)
    expect(r.produtos.map((p) => p.id)).toEqual(['p3', 'p1', 'p5'])
    expect(r.marcas).toEqual([{ marca: 'TIGRE', total: 2 }, { marca: 'FORTLEV', total: 1 }])
  })

  it('o estoque é o disponível: desconta o que está reservado em pedido aberto', () => {
    const b = banco({ pedidosVenda: [{ id: 'pv1', numero: '1', status: 'aguardando_pagamento', itens: [{ id: 'i1', produtoId: 'p3', quantidade: 30 }] }] })
    const r = buscarProdutosParaVenda(b, { q: 'tubo sold 20' }, HOJE)
    expect(r.produtos.find((p) => p.id === 'p3')?.estoque).toBe(0)
    expect(r.produtos.find((p) => p.id === 'p1')?.estoque).toBe(148)
    expect(ids(b, 'tubo sold 20', { comEstoque: true })).toEqual(['p1'])
    // A conta em lote é a mesma do produto sozinho.
    const lote = disponiveisDosProdutos(b, ['p1', 'p3'])
    expect(lote.get('p3')).toBe(saldosDoProduto(b, 'p3').qtdDisponivel)
    expect(lote.get('p1')).toBe(saldosDoProduto(b, 'p1').qtdDisponivel)
  })

  it('mostra o preço de venda, o promocional quando há promoção, e nunca o custo', () => {
    const promocao = { id: 'pr1', nome: 'Semana do tubo', ativo: true, inicio: '2026-12-01', fim: '2026-12-31', tipo: 'preco_fixo', valor: 15, produtoIds: ['p1'], observacoes: '' }
    const r = buscarProdutosParaVenda(banco({ promocoes: [promocao] }), { q: 'tubo sold fortlev' }, HOJE)
    expect(r.produtos[0]).toMatchObject({ id: 'p1', preco: 15, promocao: 'Semana do tubo' })
    expect(r.produtos[1]).toMatchObject({ id: 'p2', preco: 24.5, promocao: '' })
    expect(buscarProdutosParaVenda(banco(), { q: 'lampada' }, HOJE).produtos[0].preco).toBeNull()
    expect(JSON.stringify(r)).not.toMatch(/precoCusto|9\.5/)
  })

  it('busca vazia não lista nada e a lista respeita o limite', () => {
    expect(buscarProdutosParaVenda(banco(), { q: '   ' }, HOJE)).toEqual({ produtos: [], total: 0, marcas: [] })
    const r = buscarProdutosParaVenda(banco(), { q: 'tubo', limite: 2 }, HOJE)
    expect(r.produtos).toHaveLength(2)
    expect(r.total).toBe(5)
  })
})
