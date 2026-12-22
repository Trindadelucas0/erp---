// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { filtrarPedidosCompra } from './filtros-pedido-compra'

const pedidos = [
  { id: 'a', fornecedorPessoaId: 'f1', status: 'rascunho', createdAt: new Date(2026, 4, 10, 8).toISOString() },
  // 23h no horário daqui: em UTC já seria o dia seguinte.
  { id: 'b', fornecedorPessoaId: 'f2', status: 'aprovado', createdAt: new Date(2026, 4, 10, 23).toISOString() },
  { id: 'c', fornecedorPessoaId: 'f1', status: 'cancelado', createdAt: new Date(2026, 4, 12, 8).toISOString() },
]
const filtrar = (qs: string) => filtrarPedidosCompra(pedidos, new URLSearchParams(qs)).map((p) => p.id)

describe('filtros da lista de pedidos de compra', () => {
  it('fornecedor, vários status e período com os nomes que a tela manda', () => {
    expect(filtrar('fornecedorId=f1')).toEqual(['a', 'c'])
    expect(filtrar('statuses=rascunho,aprovado')).toEqual(['a', 'b'])
    expect(filtrar('dataInicio=2026-05-10&dataFim=2026-05-10')).toEqual(['a', 'b'])
    expect(filtrar('dataInicio=2026-05-11')).toEqual(['c'])
  })
  it('sem filtro vem tudo', () => expect(filtrar('')).toHaveLength(3))
})
