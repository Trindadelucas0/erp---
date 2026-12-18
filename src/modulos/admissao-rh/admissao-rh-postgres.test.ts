import { randomUUID } from 'node:crypto'
import { expect, it } from 'vitest'

const executar = process.env.ERP_RUN_POSTGRES_TESTS === '1' && process.env.DB_NAME === 'erp_main2_test'

it.skipIf(!executar)('revoga convites, protege anexos e separa aprovação trabalhista do acesso', async () => {
  await import('../../../scripts/carregar-url-do-banco.js')
  const { clientePrisma: db } = await import('../../compartilhado/banco-dados/cliente-prisma.js')
  const { criarServidor } = await import('../../infraestrutura/http/servidor.js')
  const { removerAnexo } = await import('./arquivos-admissao.js')
  const { compararSenhaComHash } = await import('../../compartilhado/utilitarios/criptografia-senha.js')
  const app = await criarServidor()
  const empresas: string[] = []
  const usuarios: string[] = []
  const papeis: string[] = []
  let emailNovo = ''

  async function empresa() {
    const { id } = await db.company.create({ data: { name: 'Admissão teste', cnpj: randomUUID() } })
    empresas.push(id)
    return id
  }
  async function criarUsuario(roleId?: string) {
    const { id } = await db.user.create({ data: {
      name: 'RH de teste', email: randomUUID() + '@erp.invalid', password: randomUUID(),
      companies: { create: empresas.map((companyId) => ({ companyId })) },
      ...(roleId ? { roles: { create: { roleId } } } : {}),
    } })
    usuarios.push(id)
    return { id, auth: 'Bearer ' + app.jwt.sign({ idDoUsuario: id, tokenVersion: 0 }) }
  }
  const base = '/admissoes-rh'

  try {
    const companyId = await empresa()
    const outra = await empresa()
    const cargo = await db.cargo.create({ data: { companyId, nome: 'Cargo teste ' + randomUUID() } })
    const papelAdmin = await db.role.upsert({ where: { name: 'admin' }, create: { name: 'admin' }, update: {} })
    const papelOperador = await db.role.create({ data: { name: cargo.nome } })
    papeis.push(papelOperador.id)
    const rh = await criarUsuario()
    const admin = await criarUsuario(papelAdmin.id)
    const semPermissao = await criarUsuario()
    const permissoes = await db.permission.findMany({ where: { module: 'admissao-rh' } })
    await db.userPermission.createMany({ data: permissoes.map(({ id }) => ({ userId: rh.id, permissionId: id })) })
    const solicitar = (rota: string, auth: string, payload?: object, empresaAtiva = companyId) => app.inject({
      method: payload ? 'POST' : 'GET', url: base + rota, payload,
      headers: { authorization: auth, 'x-company-id': empresaAtiva },
    })
    const entrada = { cpf: '529.982.247-25', cargoId: cargo.id, jornadaId: null, dataAdmissao: '2027-01-15' }
    expect((await solicitar('/', semPermissao.auth, entrada)).statusCode).toBe(403)
    expect((await solicitar('/', rh.auth, entrada, outra)).statusCode).toBe(409)
    const convite = await solicitar('/', rh.auth, entrada)
    expect(convite.statusCode).toBe(201)
    const { registro, token } = convite.json()
    const id = registro.id as string
    const authConvite = 'Admissao ' + token
    expect((await solicitar('/', rh.auth, entrada)).statusCode).toBe(409)
    expect((await solicitar('/' + id, rh.auth, undefined, outra)).statusCode).toBe(404)
    const publico = await solicitar('/publico/convite', authConvite, undefined, outra)
    expect(publico.json()).toEqual({
      cargo: { nome: cargo.nome }, company: { name: 'Admissão teste' }, dataAdmissao: '2027-01-15T00:00:00.000Z',
      motivoRevisao: null, arquivos: [],
    })
    expect(publico.headers['cache-control']).toBe('private, no-store')
    expect((await solicitar('/publico/convite', 'Admissao ' + 'x'.repeat(43))).statusCode).toBe(404)
    await db.admissaoRh.update({ where: { companyId_id: { companyId, id } }, data: { tokenExpiraEm: new Date(Date.now() - 1000) } })
    expect((await solicitar('/publico/convite', authConvite)).statusCode).toBe(404)
    const novo = await solicitar('/' + id + '/acoes', rh.auth, { acao: 'renovar' })
    expect((await solicitar('/publico/convite', authConvite)).statusCode).toBe(404)
    const authNovo = 'Admissao ' + novo.json().token
    const arquivo = { nomeOriginal: 'documento.pdf', mimeType: 'application/pdf', base64: Buffer.from('%PDF-1.7 teste').toString('base64') }
    expect((await solicitar('/publico/arquivos', authNovo, { ...arquivo, tipoDocumento: 'rg', base64: 'dGVzdGU=' })).statusCode).toBe(400)
    const rg = await solicitar('/publico/arquivos', authNovo, { ...arquivo, tipoDocumento: 'rg' })
    expect(rg.statusCode).toBe(201)
    const rotaRg = '/' + id + '/arquivos/' + rg.json().id
    expect((await solicitar(rotaRg, rh.auth, undefined, outra)).statusCode).toBe(404)
    expect((await solicitar(rotaRg, semPermissao.auth)).statusCode).toBe(403)
    expect((await solicitar(rotaRg, rh.auth)).headers['content-disposition']).toContain('attachment')
    const senha = 'Senha teste 123'
    emailNovo = randomUUID() + '@erp.invalid'
    const ficha = {
      cpf: entrada.cpf, nome: 'Colaborador de teste', senha, email: emailNovo,
      rg: '123', telefone: '11999999999', dataNascimento: '1995-03-01', sexo: 'F', nacionalidade: 'Brasileira',
      estadoCivil: 'solteiro', grauInstrucao: '07', pis: null, cep: '12345-000', logradouro: 'Rua teste', numero: '1',
      bairro: 'Centro', cidade: 'São Paulo', uf: 'SP', filhosMenores14: 0, dependentesIrrf: 0,
    }
    expect((await solicitar('/publico/ficha', authNovo, ficha)).json()).toMatchObject({ codigo: 'DOCUMENTOS_PENDENTES' })
    for (const tipoDocumento of ['cpf', 'ctps', 'residencia', 'escolaridade', 'aso', 'titulo']) {
      expect((await solicitar('/publico/arquivos', authNovo, { ...arquivo, tipoDocumento })).statusCode).toBe(201)
    }
    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0x01]).toString('base64')
    expect((await solicitar('/publico/arquivos', authNovo, {
      tipoDocumento: 'foto', nomeOriginal: 'foto.jpg', mimeType: 'image/jpeg', base64: jpeg,
    })).statusCode).toBe(201)
    const envios = await Promise.all([solicitar('/publico/ficha', authNovo, ficha), solicitar('/publico/ficha', authNovo, ficha)])
    expect(envios.map((r) => r.statusCode).sort()).toEqual([204, 404])
    const parecer = await solicitar('/' + id + '/acoes', rh.auth, { acao: 'aprovar' })
    expect(parecer.statusCode).toBe(200)
    const funcionarioId = parecer.json().funcionarioId
    expect((await solicitar('/' + id + '/acoes', rh.auth, { acao: 'aprovar' })).json().funcionarioId).toBe(funcionarioId)
    expect(await db.user.count({ where: { email: emailNovo } })).toBe(0)
    const resumoOrigem = await app.inject({ method: 'GET', url: '/aprovacoes-pendentes/resumo', headers: { authorization: admin.auth, 'x-company-id': companyId } })
    expect(resumoOrigem.json()).toEqual({ total: 1 })
    const listaOrigem = await app.inject({ method: 'GET', url: '/aprovacoes-pendentes', headers: { authorization: admin.auth, 'x-company-id': companyId } })
    expect(listaOrigem.json().aprovacoes).toContainEqual(expect.objectContaining({ funcionarioId }))
    const isoladoOrigem = await app.inject({ method: 'GET', url: '/aprovacoes-pendentes/resumo', headers: { authorization: admin.auth, 'x-company-id': outra } })
    expect(isoladoOrigem.json()).toEqual({ total: 0 })
    expect((await solicitar('/acessos', rh.auth)).statusCode).toBe(403)
    expect((await solicitar('/acessos', admin.auth)).json().total).toBe(1)
    expect((await solicitar('/acessos/' + id, admin.auth, { acao: 'liberar', roleId: papelAdmin.id })).statusCode).toBe(409)
    expect((await solicitar('/acessos/' + id, admin.auth, { acao: 'liberar', roleId: papelOperador.id }, outra)).statusCode).toBe(404)
    const aprovadoOrigem = await app.inject({ method: 'POST', url: '/aprovacoes-pendentes/' + funcionarioId + '/aprovar', payload: {}, headers: { authorization: admin.auth, 'x-company-id': companyId } })
    expect(aprovadoOrigem.statusCode).toBe(200)
    expect(aprovadoOrigem.json().contrato.status).toBe('erro')
    expect((await solicitar('/acessos/' + id, admin.auth, { acao: 'liberar', roleId: papelOperador.id })).statusCode).toBe(409)
    const conta = await db.user.findUniqueOrThrow({ where: { email: emailNovo } })
    expect(await compararSenhaComHash(senha, conta.password)).toBe(true)
    expect(await db.funcionarioAcesso.findUnique({ where: { funcionarioId } })).toMatchObject({ companyId, userId: conta.id })
    expect(await db.admissaoRh.findUnique({ where: { id } })).toMatchObject({ status: 'concluida', statusAcesso: 'liberado', senhaHash: null, tokenHash: null })
  } finally {
    await app.close()
    const filtro = { companyId: { in: empresas } }
    const arquivos = await db.admissaoRhArquivo.findMany({ where: filtro, select: { companyId: true, admissaoId: true, id: true } })
    for (const arquivo of arquivos) await removerAnexo(arquivo)
    await db.admissaoRh.deleteMany({ where: filtro })
    await db.funcionario.deleteMany({ where: filtro })
    await db.pessoa.deleteMany({ where: filtro })
    await db.user.deleteMany({ where: { OR: [{ id: { in: usuarios } }, { email: emailNovo || 'inexistente@erp.invalid' }] } })
    await db.role.deleteMany({ where: { id: { in: papeis } } })
    await db.company.deleteMany({ where: { id: { in: empresas } } })
    await db.$disconnect()
  }
}, 45000)
