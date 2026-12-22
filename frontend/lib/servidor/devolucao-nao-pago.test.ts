import { describe, expect, it } from 'vitest'
import type { Banco, Registro } from '@/lib/servidor/banco-json'
import { devolverPorPrazoDeRetirada, tratarDevolucoes } from '@/lib/servidor/devolucoes'

const usuario = { id: 'u1', nome: 'Pessoa' } as Registro
const pedido = (extra: Partial<Registro>): Registro => ({
  id: 'p1',
  numero: '10',
  clienteId: 'c1',
  clienteNome: 'Cliente de teste',
  prazoEntrega: 'a_retirar',
  retirarAte: '2026-01-10',
  total: 1000,
  itens: [{ id: 'i1', codigo: '1', descricao: 'Item', quantidade: 2, precoUnitario: 500, total: 1000 }],
  ...extra,
})
const bancoCom = (p: Registro) =>
  ({ clientes: [{ id: 'c1', nome: 'Cliente de teste', cpf: '11144477735' }], pedidosVenda: [p], produtos: [], contasAPagar: [], contasAReceber: [], devolucoesVenda: [], requisicoes: [], planosFinanceiros: [] }) as unknown as Banco
const devolver = (banco: Banco) => tratarDevolucoes(banco, 'POST', ['devolucoes-venda'], { pedidoId: 'p1', itens: [{ itemId: 'i1', quantidade: 1 }] }, usuario)

describe('devolução de pedido que não foi pago', () => {
  it('aguardando pagamento ou cancelado: recusa e não gera crédito', () => {
    for (const [status, texto] of [['aguardando_pagamento', /ainda não foi pago/], ['cancelado', /está cancelado/]] as const) {
      const banco = bancoCom(pedido({ status }))
      expect(() => devolver(banco)).toThrow(texto)
      expect(banco.contasAPagar).toHaveLength(0)
      expect(banco.devolucoesVenda).toHaveLength(0)
    }
  })

  it('pago: devolve e o valor vira crédito', () => {
    const banco = bancoCom(pedido({ status: 'aguardando_separacao', pagamento: { forma: 'pix' } }))
    expect(devolver(banco).status).toBe(201)
    expect(banco.contasAPagar).toMatchObject([{ tipo: 'credito', saldoDevedor: 500 }])
  })
})

describe('devolução automática da retirada vencida', () => {
  it('funciona no pedido sem frete e no com frete; não pago fica de fora', () => {
    const semFrete = pedido({ status: 'aguardando_separacao', pagamento: { forma: 'pix' }, valorFrete: 0 })
    const banco = bancoCom(semFrete)
    expect(devolverPorPrazoDeRetirada(banco, semFrete, '2026-01-20')).toBe('1')
    expect(banco.contasAPagar).toMatchObject([{ tipo: 'credito', saldoDevedor: 1000 }])
    expect(semFrete.devolvidoPorPrazo).toBeTruthy()

    const comFrete = pedido({ status: 'aguardando_separacao', pagamento: { forma: 'pix' }, valorFrete: 30 })
    const outro = bancoCom(comFrete)
    devolverPorPrazoDeRetirada(outro, comFrete, '2026-01-20')
    expect(outro.contasAPagar).toMatchObject([{ saldoDevedor: 1030 }])

    const naoPago = pedido({ status: 'aguardando_pagamento' })
    const terceiro = bancoCom(naoPago)
    expect(devolverPorPrazoDeRetirada(terceiro, naoPago, '2026-01-20')).toBeNull()
    expect(terceiro.contasAPagar).toHaveLength(0)
  })
})