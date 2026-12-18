import { randomUUID } from 'node:crypto'
import { expect, it } from 'vitest'

const executar = process.env.ERP_RUN_POSTGRES_TESTS === '1' && process.env.DB_NAME === 'erp_main2_test'

it.skipIf(!executar)('consulta o emitente da nota autorizada e isola empresas e permissões', async () => {
  await import('../../../scripts/carregar-url-do-banco.js')
  const { clientePrisma: db } = await import('../../compartilhado/banco-dados/cliente-prisma.js')
  const { criarServidor } = await import('../../infraestrutura/http/servidor.js')
  const app = await criarServidor()
  const empresas: string[] = []
  const usuarios: string[] = []
  let permissaoCriada: string | undefined
  try {
    for (const name of ['Fornecedor teste', 'Outra empresa teste']) {
      empresas.push((await db.company.create({ data: { name, cnpj: randomUUID() } })).id)
    }
    const [companyId, outra] = empresas
    const admin = await db.role.findUniqueOrThrow({ where: { name: 'admin' } })
    const chave = 'fornecedores:create'
    const existente = await db.permission.findUnique({ where: { key: chave } })
    const permissao = existente ?? await db.permission.create({ data: { key: chave, module: 'fornecedores', action: 'create' } })
    if (!existente) permissaoCriada = permissao.id
    async function token(permissao: boolean) {
      const u = await db.user.create({ data: {
        name: 'Fornecedor teste', email: randomUUID() + '@erp.invalid', password: randomUUID(),
        companies: { create: empresas.map((companyId) => ({ companyId })) },
        roles: permissao ? { create: { roleId: admin.id } } : undefined,
      } })
      usuarios.push(u.id)
      if (permissao) await db.userPermission.create({ data: { userId: u.id, permissionId } })
      return app.jwt.sign({ idDoUsuario: u.id, tokenVersion: 0 })
    }
    const permissionId = permissao.id
    const autorizado = await token(true)
    const semPermissao = await token(false)
    const nota = await db.nfeRecebida.create({ data: {
      companyId, chaveNfe: randomUUID(), documentoEmitente: '12345678000190',
      nomeEmitente: 'A &amp; B', xmlConteudo: 'não deve sair na resposta',
    } })
    const url = '/entrada-notas/' + nota.id + '/emitente-para-cadastro'
    const consultar = (token: string, empresa = companyId) => app.inject({
      url, headers: { authorization: 'Bearer ' + token, 'x-company-id': empresa },
    })
    const resposta = await consultar(autorizado)
    expect(resposta.statusCode).toBe(200)
    expect(resposta.headers['cache-control']).toBe('private, no-store')
    expect(resposta.json()).toEqual({ documento: '12345678000190', nome: 'A & B' })
    expect((await consultar(semPermissao)).statusCode).toBe(403)
    expect((await consultar(autorizado, outra)).statusCode).toBe(404)
  } finally {
    await app.close()
    await db.nfeRecebida.deleteMany({ where: { companyId: { in: empresas } } })
    await db.user.deleteMany({ where: { id: { in: usuarios } } })
    if (permissaoCriada) await db.permission.delete({ where: { id: permissaoCriada } })
    await db.company.deleteMany({ where: { id: { in: empresas } } })
    await db.$disconnect()
  }
}, 60000)
