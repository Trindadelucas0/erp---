import { randomUUID } from 'node:crypto'
import { describe, expect, it } from 'vitest'

const urlDeTeste = process.env.ERP_TEST_DATABASE_URL
describe('relatório de estoque no PostgreSQL isolado', () => {
  it.skipIf(!urlDeTeste)('lê saldo real e não mistura empresas', async () => {
    expect(new URL(urlDeTeste!).pathname).toBe('/erp_main2_test')
    process.env.DATABASE_URL = urlDeTeste
    const { clientePrisma } = await import('../../compartilhado/banco-dados/cliente-prisma.js')
    const { obterRelatorioEstoque } = await import('./relatorio-estoque.js')
    const a = await clientePrisma.company.create({ data: { name: 'Relatório A', cnpj: `teste-${randomUUID()}` } })
    const b = await clientePrisma.company.create({ data: { name: 'Relatório B', cnpj: `teste-${randomUUID()}` } })
    try {
      const pa = await clientePrisma.produto.create({ data: { companyId: a.id, nomeVenda: 'Produto A', marca: 'Teste', sku: 'A' } })
      const pb = await clientePrisma.produto.create({ data: { companyId: b.id, nomeVenda: 'Produto B', marca: 'Teste', sku: 'B' } })
      await clientePrisma.estoqueSaldo.createMany({ data: [
        { companyId: a.id, produtoId: pa.id, qtdFisica: 10, qtdReservada: 2, qtdBloqueada: 1 },
        { companyId: b.id, produtoId: pb.id, qtdFisica: 20 },
      ] })
      const ra = await obterRelatorioEstoque(a.id)
      const rb = await obterRelatorioEstoque(b.id)
      expect(ra.linhas).toEqual([expect.objectContaining({ nome: 'Produto A', disponivel: 7 })])
      expect(rb.linhas).toEqual([expect.objectContaining({ nome: 'Produto B', disponivel: 20 })])
    } finally {
      await clientePrisma.estoqueSaldo.deleteMany({ where: { companyId: { in: [a.id, b.id] } } })
      await clientePrisma.produto.deleteMany({ where: { companyId: { in: [a.id, b.id] } } })
      await clientePrisma.company.deleteMany({ where: { id: { in: [a.id, b.id] } } })
      await clientePrisma.$disconnect()
    }
  })
})
