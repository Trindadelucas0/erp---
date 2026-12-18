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
})
