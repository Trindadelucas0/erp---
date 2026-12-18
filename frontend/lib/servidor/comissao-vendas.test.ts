import { describe, expect, it } from 'vitest'
import { comissaoDoFuncionario } from './vendas-gestao'
import type { Banco } from './banco-json'

/** Banco em memória: dois pedidos fechados da Ana em dezembro, um para cada cliente. */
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
      { id: 'pv1', numero: '1', data: '2026-12-05', vendedorId: 'ana', clienteId: 'c1', itens: [{ produtoId: 'p1', total: 1000 }] },
      { id: 'pv2', numero: '2', data: '2026-12-06', vendedorId: 'ana', clienteId: 'c2', itens: [{ produtoId: 'p1', total: 1000 }] },
    ],
    devolucoesVenda: [{ id: 'd1', pedidoId: 'pv2', data: '2026-12-07', status: 'concluida', total: 500 }],
  } as unknown as Banco
}

describe('Comissão do funcionário (contracheque e relatório)', () => {
  it('cliente marcado "não calcula comissão" fica fora, com a devolução dele', () => {
    // Só o pedido do cliente 1 conta: 1.000 × 2%. A devolução do cliente 2 não abate nada.
    expect(comissaoDoFuncionario(bancoDeTeste(false), 'ana', '2026-12')).toMatchObject({ base: 1000, comissao: 20 })
  })

  it('"quando a venda conta" é de cada regra (pedido não pago só conta na regra "fechado")', () => {
    const banco = bancoDeTeste(true) as unknown as Record<string, unknown>
    banco.configComissaoVendas = {
      regras: [
        { id: 'pago', nome: 'Paga no recebimento', vendedorIds: ['ana'], tipo: 'percentual', percentual: 2, faixas: [], produtosEspeciais: [], momento: 'pago' },
        { id: 'fech', nome: 'Paga no fechamento', vendedorIds: [], tipo: 'percentual', percentual: 2, faixas: [], produtosEspeciais: [], momento: 'fechado' },
      ],
    }
    banco.funcionarios = [{ id: 'ana', nome: 'Ana' }, { id: 'bia', nome: 'Bia' }]
    // Pedidos da Bia iguais aos da Ana, nenhum pago.
    banco.pedidosVenda = [
      ...(banco.pedidosVenda as Record<string, unknown>[]),
      { id: 'pv3', numero: '3', data: '2026-12-05', vendedorId: 'bia', clienteId: 'c1', itens: [{ produtoId: 'p1', total: 1000 }] },
    ]
    // Ana: regra "pago" e nada foi pago → nenhuma venda conta no mês, então nem aparece linha de comissão.
    expect(comissaoDoFuncionario(banco as unknown as Banco, 'ana', '2026-12')).toBeNull()
    // Bia: regra "fechado" → o pedido fechado em dezembro conta.
    expect(comissaoDoFuncionario(banco as unknown as Banco, 'bia', '2026-12')).toMatchObject({ base: 1000, comissao: 20 })
  })

  it('cliente marcado "sim" ou sem a marcação: entra normalmente', () => {
    // 2.000 vendidos − 500 devolvidos = 1.500 × 2%.
    expect(comissaoDoFuncionario(bancoDeTeste(true), 'ana', '2026-12')).toMatchObject({ base: 1500, comissao: 30 })
    expect(comissaoDoFuncionario(bancoDeTeste(undefined), 'ana', '2026-12')).toMatchObject({ base: 1500, comissao: 30 })
  })
})
