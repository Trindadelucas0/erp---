import { randomUUID } from 'node:crypto'
import { expect, it } from 'vitest'

const executar = process.env.ERP_RUN_POSTGRES_TESTS === '1' && process.env.DB_NAME === 'erp_main2_test'

it.skipIf(!executar)('reconcilia alocações, protege concorrência, histórico e empresa', async () => {
  await import('../../../scripts/carregar-url-do-banco.js')
  const { clientePrisma: db } = await import('../../compartilhado/banco-dados/cliente-prisma.js')
  const { ajustarEstoqueEndereco, listarEstoqueEnderecos, listarMovimentosEndereco } = await import('./estoque-enderecos.js')
  const { servicoDeEstoque } = await import('../estoque/servico-estoque.js')
  const { criarServidor } = await import('../../infraestrutura/http/servidor.js')
  const app = await criarServidor()
  const empresas: string[] = []
  const criarEmpresa = async () => {
    const registro = await db.company.create({ data: { name: 'Teste WMS', cnpj: randomUUID() } })
    empresas.push(registro.id)
    return registro.id
  }
  try {
    const companyId = await criarEmpresa()
    const outra = await criarEmpresa()
    const produto = await db.produto.create({
      data: { companyId, nomeVenda: 'Joelho Esgoto', sku: '9325', marca: 'Teste' },
    })
    const andar = await db.nivelEnderecoWms.create({ data: { companyId, nivel: 'andar', codigo: '1', nome: 'Andar' } })
    const endereco = await db.enderecoWms.create({
      data: {
        companyId, andarId: andar.id, codigo: '01', codigoCompleto: 'A-RC-20-01-1-01',
        local: 'A', area: 'RC', rua: '20', bloco: '01', andar: '1', posicao: '01', tipoEndereco: 'PP',
      },
    })
    const usuario = randomUUID()
    const mover = (qtd: number) => servicoDeEstoque.registrarMovimentoEstoque({
      companyId, produtoId: produto.id, dimensao: 'fisico', quantidade: qtd,
      tipoMovimento: 'ajuste_inventario', origem: 'teste', chaveIdempotencia: randomUUID(),
    })
    await mover(10)
    const inicial = await listarEstoqueEnderecos(companyId, { q: 'esg 9.325' })
    expect(inicial.linhas).toMatchObject([{ fisico: 10, enderecado: 0, semEndereco: 10 }])
    const ajuste = {
      produtoId: produto.id, endereco: endereco.codigoCompleto, lote: 'L1', quantidade: '6,2500',
      saldoEsperado: '0', motivo: 'Contagem inicial', operacaoId: randomUUID(),
    }
    await expect(ajustarEstoqueEndereco(outra, usuario, ajuste)).rejects.toMatchObject({ codigoHttp: 404 })
    const dois = await Promise.all([
      ajustarEstoqueEndereco(companyId, usuario, ajuste),
      ajustarEstoqueEndereco(companyId, usuario, ajuste),
    ])
    expect(dois[0]).toEqual(dois[1])
    expect((await listarMovimentosEndereco(companyId, {})).movimentos).toHaveLength(1)
    expect((await listarMovimentosEndereco(outra, {})).movimentos).toEqual([])
    expect((await listarEstoqueEnderecos(companyId, { q: 'esg A-RC-20-01-1' })).linhas)
      .toMatchObject([{ fisico: 10, enderecado: 6.25, semEndereco: 3.75 }])
    await expect(ajustarEstoqueEndereco(companyId, usuario, { ...ajuste, operacaoId: randomUUID(), quantidade: '4' }))
      .rejects.toMatchObject({ codigoHttp: 409 })
    const concorrentes = await Promise.allSettled(['L2', 'L3'].map((lote) => ajustarEstoqueEndereco(
      companyId, usuario, { ...ajuste, operacaoId: randomUUID(), lote, quantidade: '3' }
    )))
    expect(concorrentes.filter(({ status }) => status === 'fulfilled')).toHaveLength(1)
    await expect(mover(-1)).rejects.toMatchObject({ codigoHttp: 409 })
    expect((await listarEstoqueEnderecos(companyId, {})).linhas)
      .toMatchObject([{ fisico: 10, enderecado: 9.25, semEndereco: 0.75 }])
    await ajustarEstoqueEndereco(companyId, usuario, {
      ...ajuste, operacaoId: randomUUID(), quantidade: '5,2500', saldoEsperado: '6,2500',
    })
    await mover(-1)
    expect((await listarEstoqueEnderecos(companyId, {})).linhas)
      .toMatchObject([{ fisico: 9, enderecado: 8.25, semEndereco: 0.75 }])
    const resultado = await app.inject({ method: 'POST', url: '/estoque-enderecos/ajuste', payload: ajuste })
    expect(resultado.statusCode).toBe(401)
  } finally {
    await app.close()
    await db.produto.deleteMany({ where: { companyId: { in: empresas } } })
    await db.company.deleteMany({ where: { id: { in: empresas } } })
    await db.$disconnect()
  }
}, 15_000)
