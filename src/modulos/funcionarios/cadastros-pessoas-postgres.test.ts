import { randomUUID } from 'node:crypto'
import { expect, it } from 'vitest'

const executar = process.env.ERP_RUN_POSTGRES_TESTS === '1' && process.env.DB_NAME === 'erp_main2_test'

it.skipIf(!executar)('grava cadastros de Pessoas, respeita permissões e relê após reiniciar a API', async () => {
  await import('../../../scripts/carregar-url-do-banco.js')
  const { clientePrisma: db } = await import('../../compartilhado/banco-dados/cliente-prisma.js')
  const { criarServidor } = await import('../../infraestrutura/http/servidor.js')
  const [alvo] = await db.$queryRaw<{ banco: string; host: string }[]>`SELECT current_database() AS banco, host(inet_server_addr()) AS host`
  expect(alvo.banco).toBe('erp_main2_test')
  expect(['127.0.0.1', '::1']).toContain(alvo.host)
  let app = await criarServidor()
  const empresas: string[] = []
  const usuarios: string[] = []
  try {
    for (const name of ['Pessoas QA', 'Outra empresa QA']) {
      empresas.push((await db.company.create({ data: { name, cnpj: randomUUID() } })).id)
    }
    const [companyId, outra] = empresas
    async function criarUsuario(acoes: string[], vinculos: string[]) {
      const chaves = acoes.map((acao) => 'pessoas:' + acao)
      const permissoes = await db.permission.findMany({ where: { key: { in: chaves } } })
      expect(permissoes).toHaveLength(chaves.length)
      const usuario = await db.user.create({ data: {
        name: 'Pessoas QA', email: randomUUID() + '@erp.invalid', password: randomUUID(),
        companies: { create: vinculos.map((companyId) => ({ companyId })) },
        permissoesExtras: { create: permissoes.map((p) => ({ permissionId: p.id })) },
      } })
      usuarios.push(usuario.id)
      return app.jwt.sign({ idDoUsuario: usuario.id, tokenVersion: 0 })
    }
    const editor = await criarUsuario(['view', 'create', 'edit', 'delete'], empresas)
    const leitor = await criarUsuario(['view'], [companyId])
    const req = (method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, payload?: object, token = editor, ativa = companyId) =>
      app.inject({ method, url, payload, headers: { authorization: 'Bearer ' + token, 'x-company-id': ativa } })
    const dadosCargo = { nome: 'Operador QA', cbo: '', funcoes: ['separacao'], metricas: [], descontoMaximo: 10 }
    const dadosJornada = { nome: 'Turno QA', dias: ['seg', 'ter'], periodos: [{ tipo: 'trabalho', nome: 'Manhã', inicio: '08:00', fim: '12:00' }],
      toleranciaMinutos: 5, compensacao: 'hora_extra' }
    expect((await req('POST', '/cargos', dadosCargo, leitor)).statusCode).toBe(403)
    expect((await req('POST', '/jornadas', dadosJornada, leitor)).statusCode).toBe(403)
    expect((await req('GET', '/cargos', undefined, leitor, outra)).statusCode).toBe(403)
    const cargo = await req('POST', '/cargos', dadosCargo)
    const jornada = await req('POST', '/jornadas', dadosJornada)
    const cargoExterno = await req('POST', '/cargos', dadosCargo, editor, outra)
    expect([cargo.statusCode, jornada.statusCode, cargoExterno.statusCode]).toEqual([201, 201, 201])
    const cargoId = cargo.json().cargo.id
    const jornadaId = jornada.json().jornada.id
    const funcionario = { cpf: '52998224725', nome: 'Funcionário QA', cargoId, jornadaId, dataAdmissao: '2026-01-01',
      contratoExperiencia: null, dataDesligamento: null, tipoDesligamento: null, ativo: true }
    expect((await req('POST', '/funcionarios', funcionario, leitor)).statusCode).toBe(403)
    expect((await req('POST', '/funcionarios', { ...funcionario, cargoId: cargoExterno.json().cargo.id })).statusCode).toBe(400)
    const criado = await req('POST', '/funcionarios', funcionario)
    expect(criado.statusCode).toBe(201)
    const id = criado.json().funcionario.id
    expect((await req('POST', '/funcionarios', funcionario)).statusCode).toBe(409)
    expect((await req('PUT', '/funcionarios/' + id, funcionario, editor, outra)).statusCode).toBe(404)
    expect((await req('PUT', '/funcionarios/' + id, { ...funcionario, ativo: false })).statusCode).toBe(200)
    expect((await req('DELETE', '/jornadas/' + jornadaId, undefined, leitor)).statusCode).toBe(403)
    expect((await req('DELETE', '/jornadas/' + jornadaId)).statusCode).toBe(409)
    expect((await req('DELETE', '/cargos/' + cargoId)).statusCode).toBe(409)
    const calendario = { decisoes: { '2026-01-01': 'trabalha' }, locais: [{ data: '2026-01-20', nome: 'Feriado QA', tipo: 'municipal' }] }
    expect((await req('PUT', '/feriados/2026', calendario, leitor)).statusCode).toBe(403)
    expect((await req('PUT', '/feriados/2026', calendario)).statusCode).toBe(200)

    await app.close()
    await db.$disconnect()
    app = await criarServidor()
    expect((await req('GET', '/funcionarios', undefined, leitor)).json().funcionarios).toMatchObject([{ id, ativo: false, cargoId, jornadaId }])
    expect((await req('GET', '/cargos', undefined, leitor)).json().cargos).toMatchObject([{ id: cargoId, descontoMaximo: '10' }])
    expect((await req('GET', '/jornadas', undefined, leitor)).json().jornadas).toMatchObject([{ id: jornadaId, toleranciaMinutos: 5 }])
    expect((await req('GET', '/feriados/2026', undefined, leitor)).json().calendario).toEqual(calendario)
    expect((await req('GET', '/funcionarios', undefined, editor, outra)).json().funcionarios).toEqual([])
    expect((await req('GET', '/feriados/2026', undefined, editor, outra)).json().calendario).toEqual({ decisoes: {}, locais: [] })
  } finally {
    await app.close()
    const filtro = { companyId: { in: empresas } }
    await db.funcionario.deleteMany({ where: filtro })
    await db.pessoa.deleteMany({ where: filtro })
    await db.cargo.deleteMany({ where: filtro })
    await db.jornada.deleteMany({ where: filtro })
    await db.calendarioFeriados.deleteMany({ where: filtro })
    await db.logDeAuditoria.deleteMany({ where: { usuarioId: { in: usuarios } } })
    await db.user.deleteMany({ where: { id: { in: usuarios } } })
    await db.company.deleteMany({ where: { id: { in: empresas } } })
    await db.$disconnect()
  }
}, 45000)
