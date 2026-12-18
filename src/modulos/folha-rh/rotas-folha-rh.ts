import type { FastifyInstance, FastifyRequest } from 'fastify'
import { Prisma } from '@prisma/client'
import { z } from 'zod'
import { clientePrisma as db } from '../../compartilhado/banco-dados/cliente-prisma.js'
import { ErroDaAplicacao } from '../../compartilhado/erros/ErroDaAplicacao.js'
import { middlewareDeAutenticacao } from '../../infraestrutura/autenticacao/middleware-de-autenticacao.js'
import { middlewareDeAutorizacao } from '../../infraestrutura/autenticacao/middleware-de-autorizacao.js'
import { middlewareEmpresaAtiva } from '../../infraestrutura/autenticacao/middleware-empresa-ativa.js'
import { gerarPreviaFolha } from './gerar-previa-folha.js'
import { gerarPreviaRescisao } from './gerar-previa-rescisao.js'

const id = z.string().uuid()
const competencia = z.string().regex(/^20\d\d-(0[1-9]|1[0-2])$/)
const valor = z.string().regex(/^\d{1,10}([.,]\d{1,2})?$/)
  .transform((s) => new Prisma.Decimal(s.replace(',', '.'))).refine((s) => s.gt(0))
const valorOuZero = z.string().regex(/^\d{1,10}([.,]\d{1,2})?$/).transform((s) => new Prisma.Decimal(s.replace(',', '.')))
const tipo = z.enum(['mensal', 'rescisao'])
const salario = z.object({ cargoId: id, vigencia: competencia, valor }).strict()
const linha = z.object({ tipo: z.enum(['provento', 'desconto']), descricao: z.string().trim().min(2).max(150), valor }).strict()
const rascunho = z.object({
  funcionarioId: id, competencia, revisao: z.number().int().positive().max(2147483646).optional(),
  tipo: tipo.default('mensal'),
  linhas: z.array(linha).min(1).max(80),
}).strict()
const publicar = z.object({ revisao: z.number().int().positive().max(2147483646) }).strict()
const pagamentoEm = z.string().regex(/^2026-\d{2}-\d{2}$/).refine((s) => {
    const d = new Date(s + 'T00:00:00Z')
    return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === s
})
const explicacao = { funcionarioId: id, competencia, dependentes: z.number().int().min(0).max(20), pagamentoEm }
const inteira = (limite: number) => z.number().int().min(0).max(limite)
const previa = z.object({ ...explicacao, comissaoConferida: valorOuZero,
  adicionais: z.object({ minutosFalta: inteira(45000), reflexos: valorOuZero,
    feriasAntecipadas: valorOuZero, inssFeriasRetido: valorOuZero, irrfFeriasRetido: valorOuZero, baseFerias: valorOuZero,
  }).strict().optional(),
}).strict()
const rescisao = z.object({ ...explicacao,
  motivo: z.enum(['dispensa', 'pedido', 'acordo', 'justa_causa', 'fim_contrato']),
  aviso: z.enum(['trabalhado', 'indenizado', 'descontado', 'dispensado', 'inaplicavel']),
  diasAviso: inteira(90), diasSaldo: inteira(30), diasFeriasAdquiridas: inteira(360), diasFeriasEmDobro: inteira(360),
  diasDireitoFerias: inteira(30), avosFerias: inteira(12), avosDecimo: inteira(12), mediaVariavel: valorOuZero,
  valoresMes: valorOuZero, descontosFolha: valorOuZero, adiantamento13: valorOuZero, adiantamentoMensal: valorOuZero,
  baseMultaFgts: valorOuZero, observacao: z.string().trim().min(5).max(500),
}).strict()
const regraFolha = z.object({ vigencia: competencia, divisorHoras: z.number().int().min(1).max(220),
  extraUtil: valorOuZero.refine((v) => v.gte(50) && v.lte(500)), extraDescanso: valorOuZero.refine((v) => v.gte(100) && v.lte(500)),
  baseInsalubridade: valorOuZero,
}).strict()
const periodo = z.object({ competencia }).strict()
const premiacao = z.object({ nome: z.string().trim().min(2).max(80), tipo: z.enum(['assiduidade','meta_vendas','meta_separacao']),
  cargoIds: z.array(id).min(1).max(100), valor, ativo: z.boolean(), assiduidadeMinima: z.coerce.number().min(1).max(100).nullable().optional(),
  pontualidadeMinima: z.coerce.number().min(1).max(100).nullable().optional(), baseMetaVendas: z.enum(['vendedor','empresa']).nullable().optional(),
  atingimentoMinimo: z.coerce.number().min(1).max(200).nullable().optional(), indicadorSeparacao: z.string().max(40).nullable().optional(),
  metaSeparacao: z.coerce.number().positive().nullable().optional(), }).strict()
const comLinhas = { linhas: { orderBy: { ordem: 'asc' as const } } }

function validar<S extends z.ZodTypeAny>(schema: S, payload: unknown): z.output<S> {
  const resultado = schema.safeParse(payload)
  if (!resultado.success) throw new ErroDaAplicacao('Confira a competência e os dados informados.', 400)
  return resultado.data
}

function empresa(req: FastifyRequest) {
  if (!req.empresaAtivaId) throw new ErroDaAplicacao('Selecione a empresa ativa.', 400)
  return req.empresaAtivaId
}

function conflito() {
  return new ErroDaAplicacao('O contracheque mudou. Atualize a lista e confira os valores.', 409)
}

async function salvarRascunho(companyId: string, usuarioId: string, entrada: z.output<typeof rascunho>, referencia?: Prisma.InputJsonObject) {
  const { funcionarioId, competencia, linhas, revisao, tipo } = entrada
  const proventos = linhas.filter((l) => l.tipo === 'provento').reduce((s, l) => s.plus(l.valor), new Prisma.Decimal(0))
  const descontos = linhas.filter((l) => l.tipo === 'desconto').reduce((s, l) => s.plus(l.valor), new Prisma.Decimal(0))
  if (proventos.lte(0) || descontos.gt(proventos)) {
    throw new ErroDaAplicacao('Informe proventos suficientes para cobrir os descontos.', 400)
  }
  return db.$transaction(async (tx) => {
    const funcionario = await tx.funcionario.findFirst({
      where: { id: funcionarioId, companyId, pessoa: { companyId }, cargo: { companyId } },
      select: { dataAdmissao: true, dataDesligamento: true, pessoa: { select: { nome: true } }, cargo: { select: { nome: true } } },
    })
    if (!funcionario) throw new ErroDaAplicacao('Funcionário não encontrado nesta empresa.', 404)
    if (funcionario.dataAdmissao.slice(0, 7) > competencia ||
      (funcionario.dataDesligamento && funcionario.dataDesligamento.slice(0, 7) < competencia)) {
      throw new ErroDaAplicacao('A competência está fora do vínculo do funcionário.', 400)
    }
    if (tipo === 'rescisao' && !funcionario.dataDesligamento?.startsWith(competencia)) throw conflito()
    const where = { companyId_funcionarioId_competencia_tipo: { companyId, funcionarioId, competencia, tipo } }
    const anterior = await tx.contrachequeRh.findUnique({ where })
    if (tipo === 'rescisao' && !anterior && !referencia) throw conflito()
    if (anterior?.liberadoEm || anterior?.revisao !== revisao) throw conflito()
    const totais = { proventos, descontos, liquido: proventos.minus(descontos) }
    const registro = anterior
      ? await tx.contrachequeRh.update({
        where: { id: anterior.id, companyId, revisao, liberadoEm: null }, data: { ...totais, revisao: { increment: 1 } },
      })
      : await tx.contrachequeRh.create({ data: {
        companyId, funcionarioId, competencia, tipo, ...totais, nomeFuncionario: funcionario.pessoa.nome.slice(0, 300),
        nomeCargo: funcionario.cargo.nome.slice(0, 300),
      } })
    if (anterior) await tx.contrachequeRhLinha.deleteMany({ where: { companyId, contrachequeId: registro.id } })
    await tx.contrachequeRhLinha.createMany({ data: linhas.map((l, ordem) => ({ ...l, companyId, contrachequeId: registro.id, ordem })) })
    await tx.logDeAuditoria.create({ data: {
      usuarioId, entidade: 'ContrachequeRh', entidadeId: registro.id,
      acao: referencia ? 'gerar_rascunho' : anterior ? 'editar_rascunho' : 'criar_rascunho',
      valoresDepois: { competencia, tipo, revisao: registro.revisao, ...(referencia ? { referencia } : {}) },
    } })
    return tx.contrachequeRh.findUniqueOrThrow({ where, include: comLinhas })
  }).catch((e: unknown) => {
    if (e instanceof Prisma.PrismaClientKnownRequestError && ['P2002', 'P2025'].includes(e.code)) throw conflito()
    throw e
  })
}

export async function rotasFolhaRh(app: FastifyInstance) {
  const auth = [middlewareDeAutenticacao, middlewareEmpresaAtiva]
  const acesso = (permissao: string) => ({ preHandler: [...auth, middlewareDeAutorizacao(permissao)] })
  app.addHook('onRequest', async (_req, reply) => { reply.header('Cache-Control', 'private, no-store') })
  app.get('/salarios', acesso('salarios-rh:view'), async (req) => {
    const companyId = empresa(req)
    const [cargos, salarios, regras] = await Promise.all([
      db.cargo.findMany({ where: { companyId }, select: { id: true, nome: true, ativo: true }, orderBy: { nome: 'asc' } }),
      db.salarioCargoRh.findMany({ where: { companyId }, orderBy: [{ vigencia: 'desc' }, { cargoId: 'asc' }] }),
      db.regraFolhaRh.findMany({ where: { companyId }, orderBy: { vigencia: 'desc' } }),
    ])
    return { cargos, salarios, regras }
  })
  app.get('/premiacoes', acesso('salarios-rh:view'), async req => ({ regras: await db.regraPremiacaoRh.findMany({ where: { companyId: empresa(req) }, include: { cargos: true }, orderBy: { nome: 'asc' } }) }))
  app.post('/premiacoes', { ...acesso('salarios-rh:edit'), bodyLimit: 4096 }, async (req, reply) => {
    const companyId = empresa(req), dados = validar(premiacao, req.body), { cargoIds, ...regra } = dados
    const cargos = await db.cargo.count({ where: { companyId, id: { in: cargoIds } } })
    if (cargos !== new Set(cargoIds).size) throw new ErroDaAplicacao('Cargo não encontrado nesta empresa.', 404)
    return reply.status(201).send(await db.regraPremiacaoRh.create({ data: { companyId, ...regra, cargos: { create: [...new Set(cargoIds)].map(cargoId => ({ companyId, cargoId })) } }, include: { cargos: true } }))
  })
  app.put('/premiacoes/:id', { ...acesso('salarios-rh:edit'), bodyLimit: 4096 }, async req => {
    const companyId = empresa(req), chave = validar(z.object({ id }), req.params).id, dados = validar(premiacao, req.body), { cargoIds, ...regra } = dados
    const atual = await db.regraPremiacaoRh.findFirst({ where: { id: chave, companyId } })
    if (!atual) throw new ErroDaAplicacao('Premiação não encontrada.', 404)
    return db.regraPremiacaoRh.update({ where: { id: chave }, data: { ...regra, cargos: { deleteMany: {}, create: [...new Set(cargoIds)].map(cargoId => ({ companyId, cargoId })) } }, include: { cargos: true } })
  })
  app.delete('/premiacoes/:id', acesso('salarios-rh:edit'), async req => {
    const companyId = empresa(req), chave = validar(z.object({ id }), req.params).id
    const removida = await db.regraPremiacaoRh.deleteMany({ where: { id: chave, companyId } })
    if (!removida.count) throw new ErroDaAplicacao('Premiação não encontrada.', 404)
    return { ok: true }
  })
  app.put('/salarios/regra-folha', { ...acesso('salarios-rh:edit'), bodyLimit: 2048 }, (req) => {
    const companyId = empresa(req)
    const regra = validar(regraFolha, req.body)
    return db.$transaction(async (tx) => {
      const registro = await tx.regraFolhaRh.upsert({ where: { companyId_vigencia: { companyId, vigencia: regra.vigencia } },
        create: { companyId, ...regra }, update: regra })
      await tx.logDeAuditoria.create({ data: { usuarioId: req.idDoUsuario!, entidade: 'RegraFolhaRh', entidadeId: companyId,
        acao: 'gravar_vigencia', valoresDepois: { vigencia: regra.vigencia, divisorHoras: regra.divisorHoras,
          extraUtil: regra.extraUtil.toString(), extraDescanso: regra.extraDescanso.toString(), baseInsalubridade: regra.baseInsalubridade.toString() } } })
      return registro
    })
  })
  app.put('/salarios', { ...acesso('salarios-rh:edit'), bodyLimit: 2048 }, async (req) => {
    const companyId = empresa(req)
    const entrada = validar(salario, req.body)
    return db.$transaction(async (tx) => {
      const { cargoId, vigencia, valor } = entrada
      const cargo = await tx.cargo.findFirst({ where: { id: cargoId, companyId, ativo: true }, select: { id: true } })
      if (!cargo) throw new ErroDaAplicacao('Cargo ativo não encontrado nesta empresa.', 404)
      const registro = await tx.salarioCargoRh.upsert({
        where: { companyId_cargoId_vigencia: { companyId, cargoId, vigencia } },
        create: { companyId, cargoId, vigencia, valor }, update: { valor },
      })
      await tx.logDeAuditoria.create({ data: {
        usuarioId: req.idDoUsuario!, entidade: 'SalarioCargoRh', entidadeId: registro.id, acao: 'salvar_vigencia',
        valoresDepois: { vigencia, valor: valor.toString() },
      } })
      return registro
    })
  })
  app.get('/contracheques', acesso('folha-rh:view'), async (req) => {
    const companyId = empresa(req)
    const mes = validar(periodo, req.query).competencia
    const [registros, funcionarios, salarios] = await Promise.all([
      db.contrachequeRh.findMany({ where: { companyId, competencia: mes }, include: comLinhas, orderBy: { nomeFuncionario: 'asc' } }),
      db.funcionario.findMany({
        where: { companyId, pessoa: { companyId }, cargo: { companyId }, dataAdmissao: { lt: mes + '-32' },
          OR: [{ dataDesligamento: null }, { dataDesligamento: { gte: mes + '-01' } }] },
        select: { id: true, cargoId: true, dataDesligamento: true, pessoa: { select: { nome: true } }, cargo: { select: { nome: true } } },
        orderBy: { pessoa: { nome: 'asc' } },
      }),
      db.salarioCargoRh.findMany({ where: { companyId, vigencia: { lte: mes } }, orderBy: { vigencia: 'desc' } }),
    ])
    const porCargo = new Map<string, Prisma.Decimal>()
    for (const s of salarios) if (!porCargo.has(s.cargoId)) porCargo.set(s.cargoId, s.valor)
    return { registros, funcionarios: funcionarios.map((f) => ({
      id: f.id, nome: f.pessoa.nome, cargo: f.cargo.nome, referencia: porCargo.get(f.cargoId) ?? null,
      dataDesligamento: f.dataDesligamento?.startsWith(mes) ? f.dataDesligamento : null,
    })) }
  })
  app.put('/contracheques', { ...acesso('folha-rh:edit'), bodyLimit: 65536 }, (req) =>
    salvarRascunho(empresa(req), req.idDoUsuario!, validar(rascunho, req.body)))
  app.post('/contracheques/gerar', { ...acesso('folha-rh:edit'), bodyLimit: 2048 }, async (req) => {
    const companyId = empresa(req)
    const dados = validar(previa, req.body)
    const { linhas, referencia } = await gerarPreviaFolha(companyId, dados)
    return salvarRascunho(companyId, req.idDoUsuario!, {
      funcionarioId: dados.funcionarioId, competencia: dados.competencia, tipo: 'mensal', linhas,
    }, referencia)
  })
  app.post('/contracheques/gerar-rescisao', { ...acesso('folha-rh:edit'), bodyLimit: 4096 }, async (req) => {
    const companyId = empresa(req)
    const dados = validar(rescisao, req.body)
    const { linhas, referencia } = await gerarPreviaRescisao(companyId, dados)
    return salvarRascunho(companyId, req.idDoUsuario!, {
      funcionarioId: dados.funcionarioId, competencia: dados.competencia, tipo: 'rescisao', linhas,
    }, referencia)
  })
  app.post('/contracheques/:id/liberar', { ...acesso('folha-rh:approve'), bodyLimit: 1024 }, async (req) => {
    const companyId = empresa(req)
    const chave = validar(z.object({ id }), req.params).id
    const { revisao } = validar(publicar, req.body)
    return db.$transaction(async (tx) => {
      const where = { id: chave, companyId }
      const registro = await tx.contrachequeRh.findFirst({ where })
      if (!registro) throw new ErroDaAplicacao('Contracheque não encontrado.', 404)
      if (registro.revisao !== revisao) throw conflito()
      if (registro.liberadoEm) return registro
      const alterados = await tx.contrachequeRh.updateMany({
        where: { ...where, revisao, liberadoEm: null }, data: { liberadoEm: new Date(), liberadoPor: req.idDoUsuario! },
      })
      if (alterados.count) await tx.logDeAuditoria.create({ data: {
        usuarioId: req.idDoUsuario!, entidade: 'ContrachequeRh', entidadeId: chave, acao: 'liberar',
        valoresDepois: { competencia: registro.competencia, revisao },
      } })
      const atual = await tx.contrachequeRh.findFirstOrThrow({ where })
      if (!atual.liberadoEm || atual.revisao !== revisao) throw conflito()
      return atual
    })
  })
  app.get('/meus-contracheques', acesso('contracheques-rh:view'), async (req) => {
    const companyId = empresa(req)
    const mes = validar(periodo, req.query).competencia
    const registros = await db.contrachequeRh.findMany({
      where: { companyId, competencia: mes, liberadoEm: { not: null },
        funcionario: { acesso: { companyId, userId: req.idDoUsuario! } } },
      select: {
        id: true, tipo: true, competencia: true, nomeFuncionario: true, nomeCargo: true, liberadoEm: true,
        proventos: true, descontos: true, liquido: true,
        linhas: { ...comLinhas.linhas, select: { id: true, tipo: true, descricao: true, valor: true } },
      },
    })
    return { registros }
  })
}
