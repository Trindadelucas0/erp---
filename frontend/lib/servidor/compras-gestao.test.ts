import { describe, expect, it } from 'vitest'
import type { Banco, Registro } from './banco-json'
import { completarPedidoCompra, conferirAprovacaoPedido } from './compras-gestao'

function bancoBase(): Banco {
  return {
    fornecedores: [{ id: 'f1', nome: 'Fornecedor Razão', nomeFantasia: 'Fornecedor X' }],
    transportadoras: [{ id: 't1', nome: 'Transporta Ltda' }],
    produtos: [{ id: 'p1', nomeVenda: 'Cimento 50kg', sku: 'CIM50', marca: 'Votoran' }],
    pedidosCompra: [],
  }
}

describe('completarPedidoCompra', () => {
  it('calcula os totais no servidor: desconto (o maior entre valor e %), despesas, frete e crédito', () => {
    const pedido: Registro = {
      id: 'pc1',
      fornecedorPessoaId: 'f1',
      transportadoraPessoaId: 't1',
      valorFrete: 50,
      creditoAplicado: 20,
      itens: [
        { produtoId: 'p1', quantidade: '10', precoUnitario: '100', percentualDesconto: 10, valorDesconto: 30, outrasDespesas: 5 },
        { produtoId: 'p1', quantidade: 2, precoUnitario: '12,50', valorDesconto: 5 },
      ],
      totalLiquido: 1, // valor vindo da tela é ignorado
    }
    completarPedidoCompra(bancoBase(), pedido)
    const itens = pedido.itens as Record<string, unknown>[]
    expect(itens[0]).toMatchObject({ total: 1000, totalLiquido: 905, produtoNome: 'Cimento 50kg', produtoSku: 'CIM50', produtoMarca: 'Votoran' })
    expect(itens[1]).toMatchObject({ total: 25, totalLiquido: 20 })
    expect(pedido.totalPedido).toBe(925)
    expect(pedido.totalLiquido).toBe(955)
    expect(pedido.fornecedorNome).toBe('Fornecedor X')
    expect(pedido.transportadoraNome).toBe('Transporta Ltda')
  })

  it('não troca os nomes que o pedido já tem', () => {
    const pedido: Registro = { id: 'pc1', fornecedorPessoaId: 'f1', fornecedorNome: 'Nome gravado', itens: [{ produtoId: 'p1', produtoNome: 'Nome do item', quantidade: 1, precoUnitario: 1 }] }
    completarPedidoCompra(bancoBase(), pedido)
    expect(pedido.fornecedorNome).toBe('Nome gravado')
    expect((pedido.itens as Record<string, unknown>[])[0].produtoNome).toBe('Nome do item')
  })
})

describe('conferirAprovacaoPedido com pedidos sem total gravado', () => {
  it('pedido antigo aprovado, sem total, entra no comprometido pelo valor dos itens', () => {
    const agora = new Date()
    const mes = `${agora.getFullYear()}-${String(agora.getMonth() + 1).padStart(2, '0')}`
    const banco = bancoBase()
    banco.configCompras = { limiteMensalPadrao: 1500, politica: 'bloquear' }
    ;(banco.pedidosCompra as Registro[]).push({
      id: 'antigo',
      status: 'aprovado',
      aprovadoEm: `${mes}-15T12:00:00.000Z`,
      itens: [{ produtoId: 'p1', quantidade: 10, precoUnitario: 100 }],
    })
    const novo: Registro = { id: 'novo', fornecedorPessoaId: 'f1', itens: [{ produtoId: 'p1', quantidade: 6, precoUnitario: 100 }] }
    completarPedidoCompra(banco, novo)
    const resultado = conferirAprovacaoPedido(banco, novo, false)
    expect(resultado.status).toBe(409)
    expect(resultado.erro).toMatch(/já comprometido R\$\s1\.000,00/)
  })
})
