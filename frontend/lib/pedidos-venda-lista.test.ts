import { describe, expect, it } from 'vitest'
import { grupoDoPedidoNaLista } from './pedidos-venda-lista'

describe('grupo do pedido na lista de pedidos de venda', () => {
  it('aguardando pagamento não aparece', () => {
    expect(grupoDoPedidoNaLista({ status: 'aguardando_pagamento' })).toBeNull()
    expect(grupoDoPedidoNaLista({})).toBeNull()
  })
  it('pago, em qualquer etapa da logística, é recebido', () => {
    for (const status of ['aguardando_separacao', 'em_separacao', 'separado', 'saiu_para_entrega', 'entregue', 'pago', 'saiu_estoque']) {
      expect(grupoDoPedidoNaLista({ status, pagamento: { recebidoEm: 'x' } })).toBe('recebidos')
    }
  })
  it('cancelado sem nunca ter sido pago não aparece', () => {
    expect(grupoDoPedidoNaLista({ status: 'cancelado', cancelamento: { motivo: 'não pagou' } })).toBeNull()
  })
  it('cancelado ou devolvido depois de recebido é cancelado', () => {
    expect(grupoDoPedidoNaLista({ status: 'cancelado', pagamento: { recebidoEm: 'x' } })).toBe('cancelados')
    expect(grupoDoPedidoNaLista({ status: 'devolvido', pagamento: { recebidoEm: 'x' } })).toBe('cancelados')
  })
})