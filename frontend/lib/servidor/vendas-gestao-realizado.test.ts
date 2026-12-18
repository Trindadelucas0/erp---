import { describe, expect, it } from 'vitest'
import { realizadoDoMes } from './vendas-gestao'
import type { Banco } from './banco-json'

describe('realizadoDoMes — detalhe por vendedor', () => {
  it('separa produtos, devoluções (abatem) e frete (fora da meta); só pedidos recebidos', () => {
    const banco: Banco = {
      pedidosVenda: [
        { id: 'p1', vendedorId: 'v1', data: '2026-12-02', status: 'entregue', valorFrete: 30, itens: [{ total: 500 }, { total: 250 }] },
        { id: 'p2', vendedorId: 'v1', data: '2026-12-03', status: 'cancelado', valorFrete: 10, itens: [{ total: 999 }] },
        { id: 'p3', vendedorId: 'v1', data: '2026-11-30', status: 'entregue', valorFrete: 5, itens: [{ total: 100 }] },
        // Fechado e ainda não pago no caixa: não é venda, não entra na meta.
        { id: 'p4', vendedorId: 'v1', data: '2026-12-05', status: 'aguardando_pagamento', valorFrete: 8, itens: [{ total: 400 }] },
      ],
      devolucoesVenda: [
        { id: 'd1', pedidoId: 'p1', data: '2026-12-04', status: 'recebida', total: 50 },
        { id: 'd2', pedidoId: 'p1', data: '2026-12-04', status: 'solicitada', total: 70 },
      ],
      orcamentos: [],
    }
    const mes = realizadoDoMes(banco, '2026-12')
    expect(mes.porVendedor.v1).toBe(700)
    expect(mes.detalhePorVendedor.v1).toEqual({ produtos: 750, devolucoes: 50, frete: 30 })
  })
})
