import { describe, expect, it } from 'vitest'
import { FILTROS_PADRAO } from '@/lib/sugestao-compras'
import type { Banco, Registro } from './banco-json'
import { ErroSugestao, calcularSugestao, tratarSugestaoCompras, type LinhaSugestao } from './sugestao-compras'

const HOJE = new Date(2026, 11, 10)
const usuario = { id: 'u', nome: 'Comprador' } as Registro

const banco = (): Banco =>
  ({
    fornecedores: [
      { id: 'f1', nome: 'Alfa', prazoEntregaDias: 7 },
      { id: 'f2', nome: 'Beta', prazoEntregaDias: 12 },
      { id: 'f3', nome: 'Inativo', ativo: false },
    ],
    produtos: [
      // Vende 30/mês, sem estoque: ruptura. Último pago ao f1 = 8; custo médio = 10.
      { id: 'pa', sku: 'A', nomeVenda: 'Parafuso', precoCusto: 10, estoque: 0, multiploCompra: 12, fornecedores: [{ fornecedorPessoaId: 'f1' }, { fornecedorPessoaId: 'f2' }] },
      // Vende 30/mês e tem estoque de sobra: sem sugestão.
      { id: 'pb', sku: 'B', nomeVenda: 'Bucha', precoCusto: 5, estoque: 500, fornecedores: [{ fornecedorPessoaId: 'f2' }] },
      // Sem venda, sem estoque: nada a mostrar.
      { id: 'pc', sku: 'C', nomeVenda: 'Cola', precoCusto: 3, estoque: 0 },
      // Sem venda, com estoque e sem fornecedor: parado.
      { id: 'pd', sku: 'D', nomeVenda: 'Disco', precoCusto: 3, estoque: 4 },
    ],
    pedidosVenda: ['2026-09', '2026-10', '2026-11'].flatMap((mes, n) => [
      { id: `v${n}`, status: 'fechado', estoqueBaixado: true, data: `${mes}-15`, itens: [{ produtoId: 'pa', codigo: 'A', quantidade: 30, total: 600 }, { produtoId: 'pb', codigo: 'B', quantidade: 30, total: 300 }] },
    ]),
    pedidosCompra: [{ id: 'pc1', numero: 1, status: 'recebido', fornecedorPessoaId: 'f1', aprovadoEm: '2026-10-01', itens: [{ produtoId: 'pa', quantidade: 5, precoUnitario: '8' }] }],
  }) as unknown as Banco

const porSku = (itens: LinhaSugestao[]) => Object.fromEntries(itens.map((i) => [i.sku, i]))

describe('sugestão de compras: consulta para a mesa de compras', () => {
  it('normal: só o que tem sugestão; para simular: também o que não tem, menos o que não tem nada a mostrar', () => {
    expect(calcularSugestao(banco(), FILTROS_PADRAO, HOJE).itens.map((i) => i.sku)).toEqual(['A'])
    const simulacao = calcularSugestao(banco(), FILTROS_PADRAO, HOJE, true).itens.map((i) => i.sku).sort()
    expect(simulacao).toEqual(['A', 'B', 'D'])
  })

  it('dias corridos: 30/mês = 1 por dia; 7 de entrega + 5 de segurança + 30 de ciclo = 42, na caixa de 12 = 48', () => {
    const a = porSku(calcularSugestao(banco(), FILTROS_PADRAO, HOJE).itens).A
    expect([a.demandaDiaria, a.necessidade, a.sugestao, a.diasEntrega, a.origemDias]).toEqual([1, 42, 48, 7, 'fornecedor'])
  })

  it('o valor usa o mesmo preço do pedido: último pago ao fornecedor principal; sem histórico, custo médio', () => {
    const itens = porSku(calcularSugestao(banco(), FILTROS_PADRAO, HOJE, true).itens)
    expect([itens.A.custo, itens.A.origemPreco, itens.A.custoMedio, itens.A.valorSugestao]).toEqual([8, 'historico', 10, 384])
    expect([itens.B.custo, itens.B.origemPreco]).toEqual([5, 'estoque'])
    expect(itens.A.fornecedores).toEqual([
      { id: 'f1', nome: 'Alfa', diasEntrega: 7, ultimoPreco: 8 },
      { id: 'f2', nome: 'Beta', diasEntrega: 12, ultimoPreco: null },
    ])
  })

  it('filtro por fornecedor principal ("sem" = produto sem fornecedor)', () => {
    const skus = (fornecedorIds: string[]) => calcularSugestao(banco(), { ...FILTROS_PADRAO, fornecedorIds }, HOJE, true).itens.map((i) => i.sku).sort()
    expect(skus(['f2'])).toEqual(['B'])
    expect(skus(['sem'])).toEqual(['D'])
  })
})

describe('sugestão de compras: gerar pedidos', () => {
  const gerar = (b: Banco, corpo: Record<string, unknown>) => tratarSugestaoCompras(b, 'POST', ['sugestao-compras', 'pedido'], corpo, usuario).corpo as { pedidos: { numero: number; total: number; itens: number; fornecedor: string }[] }

  it('vários fornecedores de uma vez: um pedido em rascunho para cada', () => {
    const b = banco()
    const { pedidos } = gerar(b, {
      pedidos: [
        { fornecedorId: 'f1', itens: [{ produtoId: 'pa', quantidade: 12 }, { produtoId: 'pa', quantidade: 12 }] },
        { fornecedorId: 'f2', itens: [{ produtoId: 'pb', quantidade: 3 }] },
      ],
    })
    // O mesmo produto duas vezes vira uma linha só (24 × 8).
    expect(pedidos.map((p) => [p.fornecedor, p.itens, p.total])).toEqual([['Alfa', 1, 192], ['Beta', 1, 15]])
    expect(pedidos[1].numero).toBe(pedidos[0].numero + 1)
    expect((b.pedidosCompra as Registro[]).filter((p) => p.status === 'rascunho')).toHaveLength(2)
  })

  it('recusa quantidade quebrada em produto que não fraciona, fornecedor inativo e lista vazia', () => {
    expect(() => gerar(banco(), { pedidos: [{ fornecedorId: 'f1', itens: [{ produtoId: 'pa', quantidade: 1.5 }] }] })).toThrow(/quantidade quebrada/)
    expect(() => gerar(banco(), { pedidos: [{ fornecedorId: 'f3', itens: [{ produtoId: 'pa', quantidade: 12 }] }] })).toThrow(/inativo/)
    expect(() => gerar(banco(), { pedidos: [] })).toThrow(ErroSugestao)
  })

  it('listas dos filtros e busca de produto', () => {
    const b = banco()
    const opcoes = tratarSugestaoCompras(b, 'POST', ['sugestao-compras', 'opcoes'], {}, usuario).corpo as { fornecedores: { id: string }[] }
    expect(opcoes.fornecedores.map((f) => f.id)).toEqual(['f1', 'f2'])
    const busca = (texto: string) => (tratarSugestaoCompras(b, 'POST', ['sugestao-compras', 'buscar-produtos'], { busca: texto }, usuario).corpo as { produtos: { id: string }[] }).produtos.map((p) => p.id)
    expect(busca('paraf')).toEqual(['pa'])
    expect(busca('p')).toEqual([])
  })
})
