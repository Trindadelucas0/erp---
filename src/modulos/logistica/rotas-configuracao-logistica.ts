import type { FastifyInstance, FastifyRequest } from 'fastify'
import { z } from 'zod'
import { Prisma } from '@prisma/client'
import { clientePrisma } from '../../compartilhado/banco-dados/cliente-prisma.js'
import { ErroDaAplicacao } from '../../compartilhado/erros/ErroDaAplicacao.js'
import { middlewareDeAutenticacao } from '../../infraestrutura/autenticacao/middleware-de-autenticacao.js'
import { middlewareDeAutorizacao } from '../../infraestrutura/autenticacao/middleware-de-autorizacao.js'
import { middlewareEmpresaAtiva } from '../../infraestrutura/autenticacao/middleware-empresa-ativa.js'

const ATIVIDADES = ['armazenagem', 'separacao', 'conferencia', 'reposicao', 'inventario', 'contagem_entrada', 'movimentacao', 'limpeza'] as const
const corpoFuncao = z.object({ nome: z.string().trim().min(2).max(80), descricao: z.string().trim().max(300).nullable().optional(), atividades: z.array(z.enum(ATIVIDADES)).min(1), ativa: z.boolean().default(true), cargos: z.array(z.string().uuid()).default([]) }).strict()
const id = z.object({ id: z.string().uuid() })
const regras = z.object({ interrupcaoAtiva: z.boolean(), prazoInterrupcaoSeg: z.coerce.number().int().min(30).max(3600), atividades: z.record(z.unknown()).default({}), prioridadeSeparacao: z.record(z.unknown()).default({}) }).strict()

function empresa(req: FastifyRequest) {
  if (!req.empresaAtivaId) throw new ErroDaAplicacao('Selecione uma empresa ativa.', 400)
  return req.empresaAtivaId
}

export async function rotasFuncoesLogistica(app: FastifyInstance) {
  const auth = [middlewareDeAutenticacao, middlewareEmpresaAtiva]
  app.get('/', { preHandler: [...auth, middlewareDeAutorizacao('configuracoes:view')] }, async (req) => ({
    funcoes: await clientePrisma.funcaoLogistica.findMany({ where: { companyId: empresa(req) }, orderBy: [{ ativa: 'desc' }, { nome: 'asc' }], include: { cargos: { select: { cargoId: true, ordem: true } } } }),
  }))
  app.post('/', { preHandler: [...auth, middlewareDeAutorizacao('configuracoes:edit')] }, async (req, reply) => {
    const entrada = corpoFuncao.safeParse(req.body)
    if (!entrada.success) throw new ErroDaAplicacao('Confira os dados da função logística.', 400)
    const { cargos, ...dados } = entrada.data
    const criada = await clientePrisma.funcaoLogistica.create({ data: { ...dados, companyId: empresa(req), cargos: { create: cargos.map((cargoId, ordem) => ({ companyId: empresa(req), cargoId, ordem })) } } })
    return reply.code(201).send(criada)
  })
  app.put('/:id', { preHandler: [...auth, middlewareDeAutorizacao('configuracoes:edit')] }, async (req) => {
    const chave = id.safeParse(req.params); const entrada = corpoFuncao.safeParse(req.body)
    if (!chave.success || !entrada.success) throw new ErroDaAplicacao('Confira os dados da função logística.', 400)
    const companyId = empresa(req); const { cargos, ...dados } = entrada.data
    const existe = await clientePrisma.funcaoLogistica.findFirst({ where: { id: chave.data.id, companyId } })
    if (!existe) throw new ErroDaAplicacao('Função logística não encontrada.', 404)
    return clientePrisma.$transaction(async (tx) => {
      await tx.cargoFuncaoLogistica.deleteMany({ where: { companyId, funcaoId: existe.id } })
      return tx.funcaoLogistica.update({ where: { companyId_id: { companyId, id: existe.id } }, data: { ...dados, cargos: { create: cargos.map((cargoId, ordem) => ({ companyId, cargoId, ordem })) } } })
    })
  })
  app.delete('/:id', { preHandler: [...auth, middlewareDeAutorizacao('configuracoes:edit')] }, async (req, reply) => {
    const chave = id.safeParse(req.params); if (!chave.success) throw new ErroDaAplicacao('Função logística não encontrada.', 404)
    const registro = await clientePrisma.funcaoLogistica.findFirst({ where: { id: chave.data.id, companyId: empresa(req) }, include: { _count: { select: { cargos: true } } } })
    if (!registro) throw new ErroDaAplicacao('Função logística não encontrada.', 404)
    if (registro.fixa || registro._count.cargos) throw new ErroDaAplicacao('Desative a função ou remova seus vínculos antes de excluir.', 409)
    await clientePrisma.funcaoLogistica.delete({ where: { companyId_id: { companyId: empresa(req), id: registro.id } } })
    return reply.code(204).send()
  })
}

export async function rotasRegrasConvocacao(app: FastifyInstance) {
  const auth = [middlewareDeAutenticacao, middlewareEmpresaAtiva]
  app.get('/', { preHandler: [...auth, middlewareDeAutorizacao('configuracoes:view')] }, async (req) => ({ regras: await clientePrisma.configuracaoConvocacaoLogistica.findUnique({ where: { companyId: empresa(req) } }) ?? { interrupcaoAtiva: true, prazoInterrupcaoSeg: 180, atividades: {}, prioridadeSeparacao: {} } }))
  app.put('/', { preHandler: [...auth, middlewareDeAutorizacao('configuracoes:edit')] }, async (req) => {
    const entrada = regras.safeParse(req.body); if (!entrada.success) throw new ErroDaAplicacao('Confira as regras de convocação.', 400)
    const dados = {
      ...entrada.data,
      atividades: entrada.data.atividades as Prisma.InputJsonValue,
      prioridadeSeparacao: entrada.data.prioridadeSeparacao as Prisma.InputJsonValue,
    }
    return { regras: await clientePrisma.configuracaoConvocacaoLogistica.upsert({ where: { companyId: empresa(req) }, create: { companyId: empresa(req), ...dados }, update: dados }) }
  })
}
