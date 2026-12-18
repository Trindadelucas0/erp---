import { randomUUID } from 'node:crypto'
import { expect, it } from 'vitest'

const executar = process.env.ERP_RUN_POSTGRES_TESTS === '1' && process.env.DB_NAME === 'erp_main2_test'

it.skipIf(!executar)('grava e reabre o vale-transporte na empresa correta', async () => {
  await import('../../../scripts/carregar-url-do-banco.js')
  const { clientePrisma: db } = await import('../../compartilhado/banco-dados/cliente-prisma.js')
  const { criarServidor } = await import('../../infraestrutura/http/servidor.js')
  const app = await criarServidor()
  const empresas: string[] = []
  const usuarios: string[] = []
  const criarEmpresa = async () => {
    const empresa = await db.company.create({ data: { name: 'Vale transporte teste', cnpj: randomUUID() } })
    empresas.push(empresa.id)
    return empresa.id
  }
  try {
    const companyId = await criarEmpresa()
    const outraEmpresa = await criarEmpresa()
    const usuario = await db.user.create({ data: { name: 'RH teste', email: randomUUID() + '@erp.invalid', password: randomUUID(),
      companies: { create: [{ companyId }, { companyId: outraEmpresa }] } } })
    usuarios.push(usuario.id)
    const permissoes = await db.permission.findMany({ where: { module: 'beneficios-rh' } })
    await db.userPermission.createMany({ data: permissoes.map(({ id }) => ({ userId: usuario.id, permissionId: id })) })
    const cargo = await db.cargo.create({ data: { companyId, nome: 'Cargo de teste' } })
    const pessoa = await db.pessoa.create({ data: { companyId, tipo: 'PF', nome: 'Funcionário de teste' } })
    const funcionario = await db.funcionario.create({ data: { companyId, cargoId: cargo.id, pessoaId: pessoa.id, dataAdmissao: '2025-01-01' } })
    const linha = await db.linhaTransporteRh.create({ data: { companyId, nome: 'Linha de teste', tipo: 'onibus', tarifa: 5, ativa: true } })
    const auth = 'Bearer ' + app.jwt.sign({ idDoUsuario: usuario.id, tokenVersion: 0 })
    const chamar = (method: 'GET' | 'PUT' | 'POST', url: string, payload?: object, ativa = companyId) => app.inject({
      method, url: '/vale-transporte' + url, ...(payload ? { payload } : {}),
      headers: { authorization: auth, 'x-company-id': ativa },
    })
    expect((await chamar('PUT', '/config', { tetoDia: 15 })).statusCode).toBe(200)
    const aprovação = await chamar('POST', '/' + funcionario.id + '/aprovar', {
      optaValeTransporte: true, trechos: [{ linhaId: linha.id, vezesPorDia: 2 }], motivo: '',
    })
    expect(aprovação.statusCode).toBe(200)
    const lida = await chamar('GET', '/')
    expect(lida.statusCode).toBe(200)
    expect(lida.json()).toMatchObject({ config: { tetoDia: 15 }, funcionarios: [{ id: funcionario.id, situacao: 'aprovado', custoAprovado: 10 }] })
    expect((await chamar('POST', '/' + funcionario.id + '/aprovar', {
      optaValeTransporte: false, trechos: [], motivo: '',
    }, outraEmpresa)).statusCode).toBe(404)
    expect((await chamar('GET', '/', undefined, outraEmpresa)).json().funcionarios).toEqual([])
    const naoUsa = await chamar('POST', '/' + funcionario.id + '/aprovar', {
      optaValeTransporte: false, trechos: [{ linhaId: linha.id, vezesPorDia: 2 }], motivo: '',
    })
    expect(naoUsa.statusCode).toBe(200)
    expect((await chamar('GET', '/')).json().funcionarios[0]).toMatchObject({ situacao: 'nao_usa', aprovado: [], custoAprovado: 0 })
  } finally {
    for (const id of empresas) await db.valeTransporteRegistro.deleteMany({ where: { companyId: id } })
    for (const id of empresas) await db.company.delete({ where: { id } }).catch(() => undefined)
    for (const id of usuarios) await db.user.delete({ where: { id } }).catch(() => undefined)
    await app.close()
    await db.$disconnect()
  }
}, 30_000)
