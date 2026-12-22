import { describe, expect, it } from 'vitest'
import {
  freteDisponivel,
  montarDevolucao,
  pedidoTotalmenteDevolvido,
  saldoDosItens,
  type DevolucaoVenda,
  type PedidoParaDevolucao,
} from './devolucoes'

const pedido: PedidoParaDevolucao = {
  id: 'pv-1',
  numero: '1',
  clienteNome: 'Cliente',
  valorFrete: 50,
  itens: [
    { id: 'torneira', descricao: 'Torneira', quantidade: 3, precoUnitario: 100, percentualDesconto: 10, total: 270 },
    { id: 'fita', descricao: 'Fita', quantidade: 10, precoUnitario: 8, total: 80 },
  ],
}

function devolucao(itens: [string, number][], devolveuFrete = false): DevolucaoVenda {
  return {
    id: 'd', numero: '1', data: '2026-12-01', pedidoId: 'pv-1', pedidoNumero: '1', clienteId: null, clienteNome: 'Cliente',
    itens: itens.map(([itemId, quantidade]) => ({ itemId, codigo: '', descricao: itemId, unidade: 'UN', quantidade, valorUnitario: 0, total: 0 })),
    devolveuFrete, valorFrete: devolveuFrete ? 50 : 0, totalItens: 0, total: 0, motivo: '',
  }
}

describe('devolução de vendas', () => {
  it('devolver 1 de 3 torneiras deixa saldo 2', () => {
    const anteriores = [devolucao([['torneira', 1]])]
    expect(saldoDosItens(pedido, anteriores).torneira).toEqual({ vendida: 3, devolvida: 1, saldo: 2 })
  })

  it('bloqueia devolver mais que o saldo', () => {
    const anteriores = [devolucao([['torneira', 1]])]
    const r = montarDevolucao(pedido, anteriores, { itens: [{ itemId: 'torneira', quantidade: 3 }], devolverFrete: false })
    expect(r.erros[0]).toMatch(/saldo para devolver é 2/)
    expect(r.errosPorItem.torneira).toBeTruthy()
    const ok = montarDevolucao(pedido, anteriores, { itens: [{ itemId: 'torneira', quantidade: 2 }], devolverFrete: false })
    expect(ok.erros).toEqual([])
  })

  it('o mesmo item em duas linhas soma antes de conferir o saldo (item 111)', () => {
    const linhas = (a: number, b: number) => ({ itens: [{ itemId: 'torneira', quantidade: a }, { itemId: 'torneira', quantidade: b }], devolverFrete: false })
    expect(montarDevolucao(pedido, [], linhas(2, 2)).erros[0]).toMatch(/saldo para devolver é 3; você informou 4/)
    expect(montarDevolucao(pedido, [], linhas(-1, 2)).erros[0]).toMatch(/Quantidade inválida/)
    const ok = montarDevolucao(pedido, [], linhas(1, 2))
    expect(ok.itens.map((i) => i.quantidade)).toEqual([3])
    expect(ok.total).toBe(270)
  })

  it('valor devolvido usa o preço líquido (com desconto); frete só quando marcado', () => {
    const r = montarDevolucao(pedido, [], { itens: [{ itemId: 'torneira', quantidade: 1 }, { itemId: 'fita', quantidade: 0 }], devolverFrete: false })
    expect(r.itens).toHaveLength(1)
    expect(r.itens[0].valorUnitario).toBe(90)
    expect(r.total).toBe(90)
    const comFrete = montarDevolucao(pedido, [], { itens: [{ itemId: 'torneira', quantidade: 1 }], devolverFrete: true })
    expect(comFrete.valorFrete).toBe(50)
    expect(comFrete.total).toBe(140)
  })

  it('frete só se devolve uma vez e só em venda com frete', () => {
    const anteriores = [devolucao([['fita', 1]], true)]
    expect(freteDisponivel(pedido, anteriores)).toBe(0)
    expect(montarDevolucao(pedido, anteriores, { itens: [], devolverFrete: true }).erros[0]).toMatch(/já foi devolvido/)
    expect(montarDevolucao({ ...pedido, valorFrete: 0 }, [], { itens: [], devolverFrete: true }).erros[0]).toMatch(/não tem frete/)
  })

  it('exige pelo menos um item e reconhece pedido todo devolvido', () => {
    expect(montarDevolucao(pedido, [], { itens: [], devolverFrete: false }).erros[0]).toMatch(/pelo menos um item/)
    const tudo = [devolucao([['torneira', 3], ['fita', 10]])]
    expect(pedidoTotalmenteDevolvido(pedido, tudo)).toBe(true)
    expect(montarDevolucao(pedido, tudo, { itens: [{ itemId: 'fita', quantidade: 1 }], devolverFrete: false }).erros[0]).toMatch(/todo devolvido/)
  })
})
