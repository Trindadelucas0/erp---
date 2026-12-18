import { randomUUID } from 'node:crypto'
import { expect, it } from 'vitest'

const executar = process.env.ERP_RUN_POSTGRES_TESTS === '1' && process.env.DB_NAME === 'erp_main2_test'

it.skipIf(!executar)('grava a conta Pix somente para a empresa ativa', async () => {
  await import('../../../scripts/carregar-url-do-banco.js')
  const { clientePrisma: db } = await import('../../compartilhado/banco-dados/cliente-prisma.js')
  const { criarServidor } = await import('../../infraestrutura/http/servidor.js')
  const app = await criarServidor()
  const empresas: string[] = []
  let usuarioId = ''
  try {
    for (let i = 0; i < 2; i++) {
      const empresa = await db.company.create({ data: { name: 'Pix teste', cnpj: randomUUID() } })
      empresas.push(empresa.id)
    }
    const usuario = await db.user.create({ data: {
      name: 'Pix teste', email: randomUUID() + '@erp.invalid', password: randomUUID(),
      companies: { create: empresas.map((companyId) => ({ companyId })) },
    } })
    usuarioId = usuario.id
    const permissoes = await db.permission.findMany({ where: { module: 'financeiro' } })
    await db.userPermission.createMany({ data: permissoes.map(({ id }) => ({ userId: usuario.id, permissionId: id })) })
    const bancaria = await db.contaEmpresa.create({ data: { companyId: empresas[0], nome: 'Banco Pix', tipo: 'bancaria' } })
    const caixa = await db.contaEmpresa.create({ data: { companyId: empresas[0], nome: 'Caixa', tipo: 'caixa' } })
    const outra = await db.contaEmpresa.create({ data: { companyId: empresas[1], nome: 'Outro banco', tipo: 'bancaria' } })
    const authorization = 'Bearer ' + app.jwt.sign({ idDoUsuario: usuario.id, tokenVersion: 0 })
    const chamar = (method: 'GET' | 'PUT', companyId: string, payload?: object) => app.inject({
      method, url: '/contas/conta-pix', ...(payload ? { payload } : {}),
      headers: { authorization, 'x-company-id': companyId },
    })
    expect((await chamar('PUT', empresas[0], { contaId: outra.id, chavePix: 'teste' })).statusCode).toBe(400)
    expect((await chamar('PUT', empresas[0], { contaId: caixa.id, chavePix: 'teste' })).statusCode).toBe(400)
    const gravar = await chamar('PUT', empresas[0], { contaId: bancaria.id, chavePix: '  pix@teste.invalid  ' })
    expect(gravar.statusCode).toBe(200)
    expect(gravar.json()).toEqual({ contaPixId: bancaria.id, chavePix: 'pix@teste.invalid' })
    expect((await chamar('GET', empresas[0])).json()).toEqual({ contaPixId: bancaria.id, chavePix: 'pix@teste.invalid' })
    expect((await chamar('GET', empresas[1])).json()).toEqual({ contaPixId: null, chavePix: null })
    expect((await chamar('PUT', empresas[0], { contaId: null, chavePix: null })).json()).toEqual({ contaPixId: null, chavePix: null })
  } finally {
    await app.close()
    for (const companyId of empresas) {
      await db.parametrizacaoCustoVenda.deleteMany({ where: { companyId } }).catch(() => undefined)
      await db.contaEmpresa.deleteMany({ where: { companyId } }).catch(() => undefined)
      await db.company.delete({ where: { id: companyId } }).catch(() => undefined)
    }
    if (usuarioId) await db.user.delete({ where: { id: usuarioId } }).catch(() => undefined)
    await db.$disconnect()
  }
}, 30_000)
