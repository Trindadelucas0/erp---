import { randomUUID } from 'node:crypto'
import { expect, it } from 'vitest'
import { datasDeFolga, feriadosDoAno } from '../../../frontend/lib/rh/feriados.js'

const executar = process.env.ERP_RUN_POSTGRES_TESTS === '1' && process.env.DB_NAME === 'erp_main2_test'

it.skipIf(!executar)('mantém o trajeto aprovado e impede duplicidade e sobreposição de férias', async () => {
  await import('../../../scripts/carregar-url-do-banco.js')
  const { clientePrisma: db } = await import('../../compartilhado/banco-dados/cliente-prisma.js')
  const { criarServidor } = await import('../../infraestrutura/http/servidor.js')
  const app = await criarServidor()
  const empresas: string[] = []
  const usuarios: string[] = []
  async function empresa() {
    const { id } = await db.company.create({ data: { name: 'Benefícios teste', cnpj: randomUUID() } })
    empresas.push(id)
    return id
  }
  async function pessoa() {
    const { id } = await db.user.create({ data: {
      name: 'Benefícios teste', email: randomUUID() + '@erp.invalid', password: randomUUID(),
      companies: { create: empresas.map((companyId) => ({ companyId })) },
    } })
    usuarios.push(id)
    return { id, auth: 'Bearer ' + app.jwt.sign({ idDoUsuario: id, tokenVersion: 0 }) }
  }
  const base = '/beneficios-rh'
  const fuso = 'America/Sao_Paulo'
  try {
    const companyId = await empresa()
    const outra = await empresa()
    const rh = await pessoa()
    const empregado = await pessoa()
    const permissoes = await db.permission.findMany({ where: { module: 'beneficios-rh' } })
    await db.userPermission.createMany({ data: permissoes.map(({ id }) => ({ userId: rh.id, permissionId: id })) })
    const ano = Number(new Date().toLocaleDateString('en-CA', { timeZone: fuso }).slice(0, 4))
    const admissao = (ano - 2) + '-01-01'
    const cargo = await db.cargo.create({ data: { companyId, nome: 'Teste' } })
    const cadastro = await db.pessoa.create({ data: { companyId, tipo: 'PF', nome: 'Empregado teste' } })
    const f = await db.funcionario.create({ data: { companyId, cargoId: cargo.id, pessoaId: cadastro.id, dataAdmissao: admissao } })
    await db.funcionarioAcesso.create({ data: { companyId, funcionarioId: f.id, userId: empregado.id } })

    const request = (path: string, auth: string, payload?: object, method?: 'PUT', ativo = companyId) => app.inject({
      url: base + path, method: method ?? (payload ? 'POST' : 'GET'), payload,
      headers: { authorization: auth, 'x-company-id': ativo },
    })
    const linha = await request('/vale/linhas', rh.auth, { nome: 'Parada 200', tipo: 'onibus', tarifa: '5,25', ativa: true })
    expect(linha.statusCode).toBe(200)
    const linhaId = linha.json().id as string
    const trajeto = { opta: true, trechos: [{ linhaId, repeticoes: 2 }], operacaoId: randomUUID() }
    expect((await request('/vale/meu-trajeto', empregado.auth, trajeto, undefined, outra)).statusCode).toBe(403)
    expect((await request('/vale/meu-trajeto', empregado.auth, trajeto)).statusCode).toBe(204)
    const consultar = () => request('/vale/meu-trajeto', empregado.auth)
    const declaracao = (await consultar()).json().declaracao
    const gestor = '/vale/' + f.id + '/trajeto'
    expect((await request(gestor, empregado.auth)).statusCode).toBe(403)
    const aprovar = { ...trajeto, declaracaoId: declaracao.id, operacaoId: randomUUID() }
    expect((await request(gestor, rh.auth, { ...aprovar, trechos: [{ linhaId, repeticoes: 1 }] })).statusCode).toBe(409)
    expect((await request(gestor, rh.auth, aprovar)).statusCode).toBe(204)
    expect((await request(gestor, rh.auth, aprovar)).statusCode).toBe(204)
    const outraDeclaracao = { ...trajeto, trechos: [{ linhaId, repeticoes: 1 }], operacaoId: randomUUID() }
    expect((await request('/vale/meu-trajeto', empregado.auth, outraDeclaracao)).statusCode).toBe(204)
    expect((await consultar()).json()).toMatchObject({
      pendente: true, aprovado: { custoAtual: '10.5' }, declaracao: { custoAtual: '5.25' },
    })
    expect((await request(gestor, rh.auth, undefined, undefined, outra)).statusCode).toBe(404)

    const ferias = '/ferias/' + f.id
    const basePeriodo = { inicio: (ano - 1) + '-01-01', faltas: 0, observacao: 'Conferência do período' }
    expect((await request(ferias + '/periodo', rh.auth, basePeriodo, 'PUT')).statusCode).toBe(204)
    const periodo = (await request(ferias, rh.auth)).json().periodos.find((p: { inicio: string }) => p.inicio === basePeriodo.inicio)
    expect(periodo.saldo).toBe(30)
    const data = new Date(Date.now() + 3 * 86400000)
    const folga = (d: Date) => datasDeFolga(feriadosDoAno(d.getUTCFullYear(), null)).includes(d.toISOString().slice(0, 10))
    while (data.getUTCDay() !== 1 || [0, 1, 2].some((n) => folga(new Date(data.getTime() + n * 86400000)))) data.setUTCDate(data.getUTCDate() + 1)
    const programa = {
      periodoId: periodo.id, inicio: data.toISOString().slice(0, 10), dias: 15, abonoDias: 0, descansoSemanal: 0,
      concordancia: true, avisoEm: null, observacao: '', operacaoId: randomUUID(),
    }
    const rota = ferias + '/programacoes'
    expect((await request(rota, rh.auth, { ...programa, concordancia: false })).statusCode).toBe(409)
    const concorrentes = await Promise.all([request(rota, rh.auth, programa), request(rota, rh.auth, programa)])
    expect(concorrentes.map((r) => r.statusCode)).toEqual([204, 204])
    expect((await request(rota, rh.auth, { ...programa, operacaoId: randomUUID() })).statusCode).toBe(409)
    const atuais = (await request(ferias, rh.auth)).json().periodos.find((p: { id: string }) => p.id === periodo.id)
    expect(atuais.saldo).toBe(15)
    expect(atuais.programacoes).toHaveLength(1)
    const cancelado = await request(rota + '/' + atuais.programacoes[0].id + '/cancelar', rh.auth, { motivo: 'Reprogramação solicitada' })
    expect(cancelado.statusCode).toBe(204)
    const depois = (await request(ferias, rh.auth)).json().periodos.find((p: { id: string }) => p.id === periodo.id)
    expect(depois.saldo).toBe(30)
    expect(depois.programacoes[0].motivoCancelamento).toBe('Reprogramação solicitada')
  } finally {
    await app.close()
    const filtro = { companyId: { in: empresas } }
    await db.feriasProgramacao.deleteMany({ where: filtro })
    await db.feriasPeriodo.deleteMany({ where: filtro })
    await db.valeTransporteRegistro.deleteMany({ where: { ...filtro, tipo: 'aprovacao' } })
    await db.valeTransporteRegistro.deleteMany({ where: filtro })
    await db.linhaTransporteRh.deleteMany({ where: filtro })
    await db.funcionario.deleteMany({ where: filtro })
    await db.pessoa.deleteMany({ where: filtro })
    await db.logDeAuditoria.deleteMany({ where: { usuarioId: { in: usuarios } } })
    await db.user.deleteMany({ where: { id: { in: usuarios } } })
    await db.company.deleteMany({ where: { id: { in: empresas } } })
    await db.$disconnect()
  }
}, 45000)
