import { randomUUID } from 'node:crypto'
import { expect, it } from 'vitest'

const rodar = process.env.ERP_RUN_POSTGRES_TESTS === '1' && process.env.DB_NAME === 'erp_main2_test'

it.skipIf(!rodar)('aplica regime, hierarquia, exclusões e isolamento da empresa no DRE', async () => {
  await import('../../../scripts/carregar-url-do-banco.js')
  const { clientePrisma } = await import('../../compartilhado/banco-dados/cliente-prisma.js')
  const { obterDre } = await import('./relatorio-dre.js')
  const empresas: string[] = []
  const data = new Date('2026-12-04T00:00:00Z')
  const periodo = { inicio: '2026-12-04', fim: '2026-12-04' }
  const criarEmpresa = async () => {
    const { id } = await clientePrisma.company.create({ data: { name: 'DRE Teste', cnpj: randomUUID() } })
    empresas.push(id)
    return id
  }
  try {
    const companyId = await criarEmpresa()
    const outra = await criarEmpresa()
    const planoPai = await clientePrisma.planoFinanceiro.create({
      data: { companyId, codigo: '1', nome: 'Receitas' },
    })
    const planoFilho = await clientePrisma.planoFinanceiro.create({
      data: { companyId, codigo: '1.1', nome: 'Produtos', parentId: planoPai.id },
    })
    const oculto = await clientePrisma.planoFinanceiro.create({
      data: { companyId, codigo: '2', nome: 'Fora do DRE', mostrarNaDre: false },
    })
    await clientePrisma.contaReceber.createMany({
      data: [
        { companyId, tipo: 'duplicata', codigo: '1', planoFinanceiroId: planoFilho.id, dataEmissao: data, valorTotal: 100, valorDesconto: 10 },
        { companyId, tipo: 'duplicata', codigo: '2', dataEmissao: data, valorTotal: 15 },
        { companyId, tipo: 'duplicata', codigo: '3', planoFinanceiroId: oculto.id, dataEmissao: data, valorTotal: 200 },
        { companyId, tipo: 'duplicata', codigo: '4', dataEmissao: data, status: 'cancelado', valorTotal: 50 },
        { companyId: outra, tipo: 'duplicata', codigo: '1', dataEmissao: data, valorTotal: 2000 },
      ],
    })
    await clientePrisma.contaPagar.create({
      data: {
        companyId, tipo: 'duplicata', codigo: '1', dataEmissao: data, valorTotal: 40,
        valorImpostoRetido: 3, valorDesconto: 2,
        parcelas: { create: { numeroParcela: 1, vencimento: data, valor: 40,
          baixas: { create: [
            { companyId, pagoEm: data, valorPrincipal: 20, valorJuros: 3 },
            { companyId, pagoEm: data, valorPrincipal: 10, canceladaEm: data },
          ] },
        } },
      },
    })
    const competencia = await obterDre(companyId, periodo)
    expect(competencia).toMatchObject({ receitas: 105, despesas: 35, resultado: 70, semPlano: { receita: 15, despesa: 35 } })
    expect(competencia.linhas.map(({ codigo, valor }) => [codigo, valor])).toEqual([['1', 90], ['1.1', 90]])
    await expect(obterDre(companyId, { ...periodo, regime: 'caixa' })).resolves.toMatchObject({
      receitas: 0, despesas: 23, resultado: -23,
    })
    await expect(obterDre(outra, periodo)).resolves.toMatchObject({ receitas: 2000, despesas: 0 })
    await expect(obterDre(companyId, { ...periodo, fim: '2026-02-30' })).rejects.toMatchObject({ codigoHttp: 400 })
  } finally {
    await clientePrisma.contaReceber.deleteMany({ where: { companyId: { in: empresas } } })
    await clientePrisma.contaPagar.deleteMany({ where: { companyId: { in: empresas } } })
    await clientePrisma.planoFinanceiro.deleteMany({ where: { companyId: { in: empresas }, parentId: { not: null } } })
    await clientePrisma.planoFinanceiro.deleteMany({ where: { companyId: { in: empresas } } })
    await clientePrisma.company.deleteMany({ where: { id: { in: empresas } } })
    await clientePrisma.$disconnect()
  }
})
