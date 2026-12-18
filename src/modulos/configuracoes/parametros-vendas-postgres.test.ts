import { randomUUID } from 'node:crypto'
import { describe, expect, it } from 'vitest'

const executarNoPostgres =
  process.env.ERP_RUN_POSTGRES_TESTS === '1' && process.env.DB_NAME === 'erp_main2_test'

describe('parâmetros de vendas no PostgreSQL isolado', () => {
  it.skipIf(!executarNoPostgres)('persiste e isola a regra de cliente sem cadastro por empresa', async () => {
    await import('../../../scripts/carregar-url-do-banco.js')
    const { clientePrisma } = await import('../../compartilhado/banco-dados/cliente-prisma.js')
    const { repositorioDeOrcamentos } = await import('../orcamentos/repositorio-orcamentos.js')
    const empresaA = await clientePrisma.company.create({
      data: { name: 'Teste parâmetros de vendas A', cnpj: `teste-${randomUUID()}` },
    })
    const empresaB = await clientePrisma.company.create({
      data: { name: 'Teste parâmetros de vendas B', cnpj: `teste-${randomUUID()}` },
    })

    try {
      await clientePrisma.parametrizacaoCustoVenda.create({
        data: {
          id: randomUUID(),
          companyId: empresaA.id,
          permitirClienteSemCadastro: false,
        },
      })

      const daA = await clientePrisma.parametrizacaoCustoVenda.findUnique({
        where: { companyId: empresaA.id },
      })
      const daB = await clientePrisma.parametrizacaoCustoVenda.findUnique({
        where: { companyId: empresaB.id },
      })

      expect(daA?.permitirClienteSemCadastro).toBe(false)
      expect(daB).toBeNull()

      const orcamento = await clientePrisma.orcamento.create({
        data: {
          companyId: empresaA.id,
          numero: 'ORC-000001',
          data: new Date('2026-12-04T12:00:00Z'),
          clienteNome: 'Cliente digitado',
          condicaoPagamento: 'dinheiro',
          itens: { create: { descricao: 'Produto de teste', quantidade: 1, precoUnitario: 10 } },
        },
      })
      await expect(repositorioDeOrcamentos.finalizar(empresaB.id, orcamento.id)).resolves.toBeNull()
      await expect(repositorioDeOrcamentos.finalizar(empresaA.id, orcamento.id)).rejects.toMatchObject({
        codigoHttp: 400,
        message: expect.stringContaining('Buscar cliente'),
      })
      expect(await clientePrisma.pedidoVenda.count({ where: { orcamentoId: orcamento.id } })).toBe(0)
    } finally {
      await clientePrisma.parametrizacaoCustoVenda.deleteMany({
        where: { companyId: { in: [empresaA.id, empresaB.id] } },
      })
      await clientePrisma.company.deleteMany({
        where: { id: { in: [empresaA.id, empresaB.id] } },
      })
      await clientePrisma.$disconnect()
    }
  })
})
