import { randomUUID } from 'node:crypto'
import { expect, it } from 'vitest'

const executar = process.env.ERP_RUN_POSTGRES_TESTS === '1' && process.env.DB_NAME === 'erp_main2_test'

it.skipIf(!executar)('gera uma guarda por saldo sem endereço e isola empresas', async () => {
  await import('../../../scripts/carregar-url-do-banco.js')
  const { clientePrisma: db } = await import('../../compartilhado/banco-dados/cliente-prisma.js')
  const { gerarGuardaDoSaldo } = await import('./gerar-guarda-origem.js')
  const empresas: string[] = []
  try {
    for (let i = 0; i < 2; i++) {
      const empresa = await db.company.create({ data: { name: 'Guarda teste ' + i, cnpj: randomUUID() } })
      empresas.push(empresa.id)
    }
    const companyId = empresas[0]!
    const produto = await db.produto.create({ data: { companyId, nomeVenda: 'Produto de guarda', sku: 'G-' + randomUUID(), marca: 'Teste' } })
    const andar = await db.nivelEnderecoWms.create({ data: { companyId, nivel: 'andar', codigo: '1', nome: 'Andar' } })
    const endereco = await db.enderecoWms.create({ data: {
      companyId, andarId: andar.id, codigo: '01', codigoCompleto: ('G-' + randomUUID()).toUpperCase(),
      local: 'G', area: 'RC', rua: '20', bloco: '01', andar: '1', posicao: '01', tipoEndereco: 'PP',
    } })
    await db.produtoEnderecoEstoque.create({ data: { produtoId: produto.id, endereco: endereco.codigoCompleto } })
    await db.estoqueSaldo.create({ data: { companyId, produtoId: produto.id, qtdFisica: 5 } })

    const primeiro = await gerarGuardaDoSaldo(companyId, { produtoId: produto.id })
    const repetido = await gerarGuardaDoSaldo(companyId, { produtoId: produto.id })
    expect(repetido).toEqual(primeiro)
    expect(primeiro.requisicoes).toHaveLength(1)
    expect(primeiro.requisicoes[0]).toMatchObject({ quantidade: 5, destinoCodigo: endereco.codigoCompleto })
    expect(await db.requisicaoWms.count({ where: { companyId, produtoId: produto.id, tipoOperacao: 'armazenagem' } })).toBe(1)
    await expect(gerarGuardaDoSaldo(empresas[1]!, { produtoId: produto.id })).rejects.toMatchObject({ statusCode: 404 })
  } finally {
    await db.requisicaoWms.deleteMany({ where: { companyId: { in: empresas } } })
    await db.produto.deleteMany({ where: { companyId: { in: empresas } } })
    await db.enderecoWms.deleteMany({ where: { companyId: { in: empresas } } })
    await db.nivelEnderecoWms.deleteMany({ where: { companyId: { in: empresas } } })
    await db.company.deleteMany({ where: { id: { in: empresas } } })
    await db.$disconnect()
  }
}, 30_000)
