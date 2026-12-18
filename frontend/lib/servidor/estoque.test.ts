import { describe, expect, it } from 'vitest'
import type { Banco, Registro } from '@/lib/servidor/banco-json'
import { faltaDeEstoque, faltaDeEstoqueDoOrcamento, saldosDoProduto } from '@/lib/servidor/estoque'

function banco(permiteEstoqueNegativo?: boolean): Banco {
  return {
    produtos: [{ id: 'p1', sku: '000001', nomeVenda: 'Martelo', estoque: 2, permiteEstoqueNegativo }],
    pedidosVenda: [],
  } as unknown as Banco
}

describe('faltaDeEstoque (orçamento → pedido)', () => {
  const itens = [{ produtoId: 'p1', quantidade: 5 }]

  it('recusa quando falta estoque e o produto não permite estoque negativo', () => {
    expect(faltaDeEstoque(banco(false), itens, { disponivel: true })).toHaveLength(1)
    expect(faltaDeEstoque(banco(undefined), itens, { disponivel: true })).toHaveLength(1)
  })

  it('deixa passar quando o produto permite estoque negativo', () => {
    expect(faltaDeEstoque(banco(true), itens, { disponivel: true })).toEqual([])
  })

  it('deixa passar quando há estoque', () => {
    expect(faltaDeEstoque(banco(false), [{ produtoId: 'p1', quantidade: 2 }], { disponivel: true })).toEqual([])
  })
})

describe('última peça: Pix ou link de cartão na mão do cliente reserva o estoque', () => {
  const daqui = (minutos: number) => new Date(Date.now() + minutos * 60_000).toISOString()
  const orc = (id: string, extra: Record<string, unknown> = {}) => ({ id, status: 'em_aberto', prazoEntrega: 'a_retirar', itens: [{ produtoId: 'p1', quantidade: 1 }], ...extra })
  const cenario = (extra: Record<string, unknown>): Banco =>
    ({
      produtos: [{ id: 'p1', sku: '000001', nomeVenda: 'Peça única', estoque: 1 }],
      pedidosVenda: [],
      orcamentos: [orc('a'), orc('b')],
      pixCobrancas: [],
      linksCartao: [],
      ...extra,
    }) as unknown as Banco
  const orcamentoDe = (b: Banco, id: string) => (b.orcamentos as Registro[]).find((o) => o.id === id)!

  it('só orçar não reserva: os dois ainda podem vender', () => {
    const b = cenario({})
    expect(faltaDeEstoqueDoOrcamento(b, orcamentoDe(b, 'a'))).toEqual([])
    expect(faltaDeEstoqueDoOrcamento(b, orcamentoDe(b, 'b'))).toEqual([])
  })

  it('Pix em aberto no orçamento A: B fica sem estoque, A continua podendo', () => {
    const b = cenario({ pixCobrancas: [{ id: 'x', orcamentoId: 'a', situacao: 'ativa', expiraEm: daqui(30), usadaEm: null }] })
    expect(faltaDeEstoqueDoOrcamento(b, orcamentoDe(b, 'a'))).toEqual([])
    expect(faltaDeEstoqueDoOrcamento(b, orcamentoDe(b, 'b'))).toHaveLength(1)
    expect(saldosDoProduto(b, 'p1')).toMatchObject({ qtdFisica: 1, qtdReservada: 1, qtdDisponivel: 0 })
  })

  it('Pix pago e link de cartão em aberto também reservam', () => {
    const pago = cenario({ pixCobrancas: [{ id: 'x', orcamentoId: 'a', situacao: 'paga', expiraEm: daqui(-600), usadaEm: null }] })
    expect(faltaDeEstoqueDoOrcamento(pago, orcamentoDe(pago, 'b'))).toHaveLength(1)
    const link = cenario({ linksCartao: [{ id: 'l', orcamentoId: 'a', situacao: 'ativa', expiraEm: daqui(600), usadaEm: null }] })
    expect(faltaDeEstoqueDoOrcamento(link, orcamentoDe(link, 'b'))).toHaveLength(1)
  })

  it('Pix cancelado, vencido ou já usado solta a reserva', () => {
    for (const cobranca of [
      { situacao: 'cancelada', expiraEm: daqui(30), usadaEm: null },
      { situacao: 'ativa', expiraEm: daqui(-5), usadaEm: null },
      { situacao: 'paga', expiraEm: daqui(30), usadaEm: daqui(-1) },
    ]) {
      const b = cenario({ pixCobrancas: [{ id: 'x', orcamentoId: 'a', ...cobranca }] })
      expect(faltaDeEstoqueDoOrcamento(b, orcamentoDe(b, 'b'))).toEqual([])
    }
  })

  it('não conta em dobro quando o orçamento já virou pedido, nem reserva em encomenda', () => {
    const virouPedido = cenario({
      orcamentos: [orc('a', { status: 'convertido' }), orc('b')],
      pedidosVenda: [{ id: 'pv', orcamentoId: 'a', status: 'pago', itens: [{ id: 'i', produtoId: 'p1', quantidade: 1 }] }],
      pixCobrancas: [{ id: 'x', orcamentoId: 'a', situacao: 'paga', expiraEm: daqui(30), usadaEm: null }],
    })
    expect(saldosDoProduto(virouPedido, 'p1').qtdReservada).toBe(1)
    const encomenda = cenario({
      orcamentos: [orc('a', { prazoEntrega: 'encomenda' }), orc('b')],
      pixCobrancas: [{ id: 'x', orcamentoId: 'a', situacao: 'ativa', expiraEm: daqui(30), usadaEm: null }],
    })
    expect(faltaDeEstoqueDoOrcamento(encomenda, orcamentoDe(encomenda, 'b'))).toEqual([])
    expect(faltaDeEstoqueDoOrcamento(encomenda, orcamentoDe(encomenda, 'a'))).toEqual([])
  })

  it('"Por encomenda" do orçamento não exige estoque; em tipos misturados, só o item por encomenda fica de fora', () => {
    const semEstoque = cenario({
      produtos: [
        { id: 'p1', sku: '000001', nomeVenda: 'Peça única', estoque: 0 },
        { id: 'p2', sku: '000002', nomeVenda: 'Outra peça', estoque: 0 },
      ],
      orcamentos: [
        orc('a', { prazoEntrega: 'por_encomenda', itens: [{ produtoId: 'p1', quantidade: 3 }] }),
        orc('b', { prazoEntrega: 'no_ato', itens: [{ produtoId: 'p1', quantidade: 1, tipoEntrega: 'por_encomenda' }, { produtoId: 'p2', quantidade: 1 }] }),
        orc('c', { prazoEntrega: 'por_encomenda', itens: [{ produtoId: 'p1', quantidade: 1, tipoEntrega: 'no_ato' }] }),
      ],
    })
    expect(faltaDeEstoqueDoOrcamento(semEstoque, orcamentoDe(semEstoque, 'a'))).toEqual([])
    const misto = faltaDeEstoqueDoOrcamento(semEstoque, orcamentoDe(semEstoque, 'b'))
    expect(misto).toHaveLength(1)
    expect(misto[0]).toMatch(/Outra peça/)
    expect(faltaDeEstoqueDoOrcamento(semEstoque, orcamentoDe(semEstoque, 'c'))).toHaveLength(1)
  })
})
