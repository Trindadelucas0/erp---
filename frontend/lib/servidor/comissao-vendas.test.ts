import { describe, expect, it } from 'vitest'
import { comissaoDoFuncionario } from './vendas-gestao'
import type { Banco } from './banco-json'

/** Banco em memória: dois pedidos da Ana fechados e recebidos em dezembro, um para cada cliente. */
function bancoDeTeste(calculaComissaoDoCliente2: boolean | undefined): Banco {
  return {
    configComissaoVendas: {
      ativo: true,
      momento: 'fechado',
      descontarDevolucoes: true,
      regras: [{ id: 'g', nome: 'Geral', vendedorIds: [], tipo: 'percentual', percentual: 2, faixas: [], produtosEspeciais: [] }],
    },
    funcionarios: [{ id: 'ana', nome: 'Ana' }],
    produtos: [{ id: 'p1', sku: '1', flagComissao: true }],
    clientes: [
      { id: 'c1', nome: 'Cliente 1', calculaComissao: true },
      { id: 'c2', nome: 'Cliente 2', ...(calculaComissaoDoCliente2 === undefined ? {} : { calculaComissao: calculaComissaoDoCliente2 }) },
    ],
    pedidosVenda: [
      { id: 'pv1', numero: '1', data: '2026-12-05', status: 'entregue', vendedorId: 'ana', clienteId: 'c1', itens: [{ produtoId: 'p1', total: 1000 }] },
      { id: 'pv2', numero: '2', data: '2026-12-06', status: 'entregue', vendedorId: 'ana', clienteId: 'c2', itens: [{ produtoId: 'p1', total: 1000 }] },
    ],
    devolucoesVenda: [{ id: 'd1', pedidoId: 'pv2', data: '2026-12-07', status: 'concluida', total: 500 }],
  } as unknown as Banco
}

describe('Comissão do funcionário (contracheque e relatório)', () => {
  it('cliente marcado "não calcula comissão" fica fora, com a devolução dele', () => {
    // Só o pedido do cliente 1 conta: 1.000 × 2%. A devolução do cliente 2 não abate nada.
    expect(comissaoDoFuncionario(bancoDeTeste(false), 'ana', '2026-12')).toMatchObject({ base: 1000, comissao: 20 })
  })

  it('"quando a venda conta" é de cada regra; pedido não pago nunca conta', () => {
    const banco = bancoDeTeste(true) as unknown as Record<string, unknown>
    banco.configComissaoVendas = {
      regras: [
        { id: 'pago', nome: 'Paga no recebimento', vendedorIds: ['ana'], tipo: 'percentual', percentual: 2, faixas: [], produtosEspeciais: [], momento: 'pago' },
        { id: 'fech', nome: 'Paga no fechamento', vendedorIds: [], tipo: 'percentual', percentual: 2, faixas: [], produtosEspeciais: [], momento: 'fechado' },
      ],
    }
    banco.funcionarios = [{ id: 'ana', nome: 'Ana' }, { id: 'bia', nome: 'Bia' }]
    // Ana: pedidos fechados em dezembro, mas recebidos em janeiro.
    for (const pedido of banco.pedidosVenda as Record<string, unknown>[]) pedido.pagamento = { recebidoEm: '2027-01-10T10:00:00.000Z' }
    // Bia: um pedido fechado e recebido (pago em janeiro) e outro fechado que ainda aguarda pagamento.
    banco.pedidosVenda = [
      ...(banco.pedidosVenda as Record<string, unknown>[]),
      { id: 'pv3', numero: '3', data: '2026-12-05', status: 'entregue', pagamento: { recebidoEm: '2027-01-10T10:00:00.000Z' }, vendedorId: 'bia', clienteId: 'c1', itens: [{ produtoId: 'p1', total: 1000 }] },
      { id: 'pv4', numero: '4', data: '2026-12-08', status: 'aguardando_pagamento', vendedorId: 'bia', clienteId: 'c1', itens: [{ produtoId: 'p1', total: 700 }] },
    ]
    // Ana: regra "pago" → as vendas contam em janeiro, não em dezembro (a devolução, de dezembro, não abate em janeiro).
    expect(comissaoDoFuncionario(banco as unknown as Banco, 'ana', '2026-12')).toBeNull()
    expect(comissaoDoFuncionario(banco as unknown as Banco, 'ana', '2027-01')).toMatchObject({ base: 2000, comissao: 40 })
    // Bia: regra "fechado" → conta em dezembro (data do fechamento), só o pedido já recebido.
    expect(comissaoDoFuncionario(banco as unknown as Banco, 'bia', '2026-12')).toMatchObject({ base: 1000, comissao: 20 })
  })

  it('cliente marcado "sim" ou sem a marcação: entra normalmente', () => {
    // 2.000 vendidos − 500 devolvidos = 1.500 × 2%.
    expect(comissaoDoFuncionario(bancoDeTeste(true), 'ana', '2026-12')).toMatchObject({ base: 1500, comissao: 30 })
    expect(comissaoDoFuncionario(bancoDeTeste(undefined), 'ana', '2026-12')).toMatchObject({ base: 1500, comissao: 30 })
  })

  it('venda recebida às 21h30 do último dia do mês conta naquele mês (item 36)', () => {
    const banco = bancoDeTeste(true) as unknown as Record<string, unknown>
    banco.configComissaoVendas = { regras: [{ id: 'g', nome: 'Geral', vendedorIds: [], tipo: 'percentual', percentual: 2, faixas: [], produtosEspeciais: [], momento: 'pago' }] }
    banco.devolucoesVenda = []
    // 21h30 de 31/12 em Brasília; o segundo, 00h30 de 01/01.
    const [p1, p2] = banco.pedidosVenda as Record<string, unknown>[]
    p1.pagamento = { recebidoEm: '2027-01-01T00:30:00.000Z' }
    p2.pagamento = { recebidoEm: '2027-01-01T03:30:00.000Z' }
    expect(comissaoDoFuncionario(banco as unknown as Banco, 'ana', '2026-12')).toMatchObject({ base: 1000, comissao: 20 })
    expect(comissaoDoFuncionario(banco as unknown as Banco, 'ana', '2027-01')).toMatchObject({ base: 1000, comissao: 20 })
  })

  it('dois produtos com o mesmo código: vale o produto do item, não o primeiro com aquele código (item 13)', () => {
    const banco = bancoDeTeste(true) as unknown as Record<string, unknown>
    banco.produtos = [{ id: 'outro', sku: '1', flagComissao: false }, { id: 'p1', sku: '1', flagComissao: true }]
    banco.devolucoesVenda = []
    for (const p of banco.pedidosVenda as { itens: Record<string, unknown>[] }[]) p.itens[0].codigo = '1'
    expect(comissaoDoFuncionario(banco as unknown as Banco, 'ana', '2026-12')).toMatchObject({ base: 2000, comissao: 40 })
  })

  describe('devolução descontada item a item (item 6)', () => {
    /** Pedido com um produto que gera comissão (p1) e outro que não (p2), mais frete. */
    function comDevolucao(devolucao: Record<string, unknown>, status = 'entregue') {
      const banco = bancoDeTeste(true) as unknown as Record<string, unknown>
      banco.produtos = [{ id: 'p1', sku: '1', flagComissao: true }, { id: 'p2', sku: '2', flagComissao: false }]
      banco.pedidosVenda = [
        { id: 'pv0', numero: '9', data: '2026-12-04', status: 'entregue', vendedorId: 'ana', clienteId: 'c1', itens: [{ id: 'i0', produtoId: 'p1', total: 1000 }] },
        { id: 'pv1', numero: '1', data: '2026-12-05', status, vendedorId: 'ana', clienteId: 'c1', valorFrete: 50, itens: [{ id: 'i1', produtoId: 'p1', total: 1000 }, { id: 'i2', produtoId: 'p2', total: 1000 }] },
      ]
      banco.devolucoesVenda = [{ id: 'd1', pedidoId: 'pv1', data: '2026-12-07', status: 'concluida', ...devolucao }]
      return comissaoDoFuncionario(banco as unknown as Banco, 'ana', '2026-12')
    }

    it('produto que não gera comissão, com frete: a comissão dos outros não muda', () => {
      expect(comDevolucao({ itens: [{ itemId: 'i2', total: 1000 }], valorFrete: 50, total: 1050 })).toMatchObject({ base: 2000, comissao: 40 })
    })

    it('produto que gera comissão: abate só o valor dele, sem o frete', () => {
      expect(comDevolucao({ itens: [{ itemId: 'i1', total: 500 }], valorFrete: 50, total: 550 })).toMatchObject({ base: 1500, comissao: 30 })
    })

    it('devolução antiga só com o valor: reparte entre os itens do pedido', () => {
      expect(comDevolucao({ total: 1000 })).toMatchObject({ base: 1500, comissao: 30 })
    })

    it('pedido que não conta como venda: a devolução também não abate', () => {
      expect(comDevolucao({ itens: [{ itemId: 'i1', total: 1000 }], total: 1000 }, 'cancelado')).toMatchObject({ base: 1000, comissao: 20 })
    })
  })
})
