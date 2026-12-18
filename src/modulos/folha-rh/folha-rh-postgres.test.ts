import { randomUUID } from 'node:crypto'
import { expect, it } from 'vitest'

const executar = process.env.ERP_RUN_POSTGRES_TESTS === '1' && process.env.DB_NAME === 'erp_main2_test'

it.skipIf(!executar)('guarda salários e contracheques, confere permissões e libera uma única revisão', async () => {
  await import('../../../scripts/carregar-url-do-banco.js')
  const { clientePrisma: db } = await import('../../compartilhado/banco-dados/cliente-prisma.js')
  const { criarServidor } = await import('../../infraestrutura/http/servidor.js')
  let app = await criarServidor()
  const empresas: string[] = []
  const usuarios: string[] = []
  try {
    for (const name of ['Folha teste', 'Outra empresa teste']) {
      empresas.push((await db.company.create({ data: { name, cnpj: randomUUID() } })).id)
    }
    const [companyId, outra] = empresas
    async function usuario(chaves: string[]) {
      const u = await db.user.create({ data: {
        name: 'Folha teste', email: randomUUID() + '@erp.invalid', password: randomUUID(),
        companies: { create: empresas.map((companyId) => ({ companyId })) },
      } })
      usuarios.push(u.id)
      const permissoes = await db.permission.findMany({ where: { key: { in: chaves } } })
      await db.userPermission.createMany({ data: permissoes.map((p) => ({ userId: u.id, permissionId: p.id })) })
      return { id: u.id, token: app.jwt.sign({ idDoUsuario: u.id, tokenVersion: 0 }) }
    }
    const operador = await usuario(['folha-rh:view', 'folha-rh:edit', 'folha-rh:approve', 'salarios-rh:view', 'salarios-rh:edit'])
    const empregado = await usuario(['contracheques-rh:view'])
    const semVinculo = await usuario(['contracheques-rh:view'])
    const cargo = await db.cargo.create({ data: { companyId, nome: 'Cargo teste' } })
    const pessoa = await db.pessoa.create({ data: { companyId, tipo: 'PF', nome: 'Funcionário teste' } })
    const funcionario = await db.funcionario.create({ data: {
      companyId, cargoId: cargo.id, pessoaId: pessoa.id, dataAdmissao: '2026-01-01',
      acesso: { create: { membro: { connect: { userId_companyId: { userId: empregado.id, companyId } } } } },
    } })
    const req = (method: 'GET' | 'PUT' | 'POST', url: string, payload?: object, token = operador.token, ativa = companyId) =>
      app.inject({ method, url: '/folha-rh' + url, payload, headers: { authorization: 'Bearer ' + token, 'x-company-id': ativa } })
    const competencia = '2026-12'
    const remun = { cargoId: cargo.id, vigencia: '2026-11', valor: '2500,00' }
    expect((await req('PUT', '/salarios', remun, operador.token, outra)).statusCode).toBe(404)
    expect((await req('PUT', '/salarios', remun)).json()).toMatchObject({ valor: '2500' })
    const gerar = '/contracheques/gerar'
    const previa = { funcionarioId: funcionario.id, competencia: '2026-01', pagamentoEm: '2026-02-05', dependentes: 0, comissaoConferida: '0' }
    expect((await req('POST', gerar, previa, empregado.token)).statusCode).toBe(403)
    expect((await req('POST', gerar, { ...previa, pagamentoEm: '2026-02-30' })).statusCode).toBe(400)
    expect((await req('POST', gerar, previa, operador.token, outra)).statusCode).toBe(404)
    expect((await req('POST', gerar, previa)).statusCode).toBe(409)
    const regra = { vigencia: '2026-01', divisorHoras: 220, extraUtil: '50', extraDescanso: '100', baseInsalubridade: '1621' }
    expect((await req('PUT', '/salarios/regra-folha', regra, empregado.token)).statusCode).toBe(403)
    expect((await req('PUT', '/salarios/regra-folha', { ...regra, extraUtil: '40' })).statusCode).toBe(400)
    expect((await req('PUT', '/salarios/regra-folha', regra)).statusCode).toBe(200)
    expect((await req('GET', '/salarios', undefined, operador.token, outra)).json().regras).toEqual([])
    expect((await req('PUT', '/salarios', { ...remun, vigencia: '2026-01', valor: '3000' })).statusCode).toBe(200)
    const { comissaoConferida: _, ...identificacao } = previa
    const dadosRescisao = { ...identificacao, motivo: 'dispensa', aviso: 'indenizado', diasAviso: 30, diasSaldo: 15,
      diasFeriasAdquiridas: 0, diasFeriasEmDobro: 0, diasDireitoFerias: 30, avosFerias: 1, avosDecimo: 1, mediaVariavel: '0',
      valoresMes: '0', descontosFolha: '0', adiantamento13: '0', adiantamentoMensal: '0', baseMultaFgts: '500', observacao: 'Dias e verbas confirmados.' }
    const gerarRescisao = '/contracheques/gerar-rescisao'
    expect((await req('POST', gerarRescisao, dadosRescisao)).statusCode).toBe(409)
    await db.funcionario.update({ where: { id: funcionario.id }, data: { dataDesligamento: '2026-01-15', tipoDesligamento: 'indenizado' } })
    expect((await req('POST', gerarRescisao, dadosRescisao, operador.token, outra)).statusCode).toBe(404)
    expect((await req('POST', gerarRescisao, { ...dadosRescisao, diasSaldo: 16 })).statusCode).toBe(409)
    const rescisao = await req('POST', gerarRescisao, dadosRescisao)
    expect(rescisao.statusCode).toBe(200)
    expect(rescisao.json()).toMatchObject({ tipo: 'rescisao', liberadoEm: null, proventos: '5083.33', descontos: '131.25', liquido: '4952.08' })
    expect((await req('POST', gerarRescisao, dadosRescisao)).statusCode).toBe(409)
    await db.funcionario.update({ where: { id: funcionario.id }, data: { dataDesligamento: null, tipoDesligamento: null } })
    const pessoal = '/meus-contracheques?competencia=' + competencia
    const gestao = '/contracheques?competencia=' + competencia
    expect((await req('GET', gestao, undefined, empregado.token)).statusCode).toBe(403)
    expect((await req('GET', gestao)).json().funcionarios).toMatchObject([{ referencia: '2500' }])
    const rascunho = { competencia, funcionarioId: funcionario.id, linhas: [
      { tipo: 'provento', descricao: 'Salário conferido', valor: '2500' },
      { tipo: 'desconto', descricao: 'Descontos conferidos', valor: '480' },
    ] }
    expect((await req('PUT', '/contracheques', { ...rascunho, competencia: '2026-00' })).statusCode).toBe(400)
    expect((await req('PUT', '/contracheques', rascunho, operador.token, outra)).statusCode).toBe(404)
    const concorrentes = await Promise.all([req('PUT', '/contracheques', rascunho), req('PUT', '/contracheques', rascunho)])
    expect(concorrentes.map((r) => r.statusCode).sort()).toEqual([200, 409])
    const registro = concorrentes.find((r) => r.statusCode === 200)!.json()
    expect(registro).toMatchObject({ liquido: '2020', revisao: 1 })
    expect((await req('GET', pessoal, undefined, empregado.token)).json().registros).toEqual([])
    const atualizado = await req('PUT', '/contracheques', { ...rascunho, revisao: 1 })
    expect(atualizado.json().revisao).toBe(2)
    const liberar = '/contracheques/' + registro.id + '/liberar'
    expect((await req('POST', liberar, { revisao: 1 })).statusCode).toBe(409)
    expect((await req('POST', liberar, { revisao: 2 }, empregado.token)).statusCode).toBe(403)
    const liberacoes = await Promise.all([req('POST', liberar, { revisao: 2 }), req('POST', liberar, { revisao: 2 })])
    expect(liberacoes.map((r) => r.statusCode)).toEqual([200, 200])
    expect(liberacoes[0].json().liberadoEm).toBe(liberacoes[1].json().liberadoEm)
    expect((await req('PUT', '/contracheques', { ...rascunho, revisao: 2 })).statusCode).toBe(409)
    expect((await req('GET', pessoal, undefined, empregado.token)).json().registros).toMatchObject([{ id: registro.id, liquido: '2020' }])
    expect((await req('GET', pessoal, undefined, semVinculo.token)).json().registros).toEqual([])
    expect((await req('GET', pessoal, undefined, empregado.token, outra)).json().registros).toEqual([])
    await app.close()
    app = await criarServidor()
    expect((await req('GET', pessoal, undefined, empregado.token)).json().registros).toMatchObject([{ id: registro.id, tipo: 'mensal', liquido: '2020' }])
  } finally {
    await app.close()
    const filtro = { companyId: { in: empresas } }
    await db.contrachequeRhLinha.deleteMany({ where: filtro })
    await db.contrachequeRh.deleteMany({ where: filtro })
    await db.salarioCargoRh.deleteMany({ where: filtro })
    await db.regraFolhaRh.deleteMany({ where: filtro })
    await db.funcionario.deleteMany({ where: filtro })
    await db.cargo.deleteMany({ where: filtro })
    await db.pessoa.deleteMany({ where: filtro })
    await db.logDeAuditoria.deleteMany({ where: { usuarioId: { in: usuarios } } })
    await db.user.deleteMany({ where: { id: { in: usuarios } } })
    await db.company.deleteMany({ where: { id: { in: empresas } } })
    await db.$disconnect()
  }
}, 60000)
