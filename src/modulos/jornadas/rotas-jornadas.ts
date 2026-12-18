import type { FastifyInstance, FastifyRequest } from 'fastify'
import { z } from 'zod'
import { Prisma } from '@prisma/client'
import { clientePrisma } from '../../compartilhado/banco-dados/cliente-prisma.js'
import { ErroDaAplicacao } from '../../compartilhado/erros/ErroDaAplicacao.js'
import { middlewareDeAutenticacao } from '../../infraestrutura/autenticacao/middleware-de-autenticacao.js'
import { middlewareDeAutorizacao } from '../../infraestrutura/autenticacao/middleware-de-autorizacao.js'
import { middlewareEmpresaAtiva } from '../../infraestrutura/autenticacao/middleware-empresa-ativa.js'

const dias = z.enum(['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sab'])
const hora = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Horário inválido. Use HH:MM.')
const periodo = z.object({
  tipo: z.enum(['trabalho', 'intervalo']),
  nome: z.string().max(100),
  inicio: hora,
  fim: hora,
})
export const esquemaJornada = z.object({
  nome: z.string().trim().min(1).max(120),
  dias: z.array(dias).min(1).max(6).refine((itens) => new Set(itens).size === itens.length),
  periodos: z.array(periodo).min(1).max(16),
  toleranciaMinutos: z.number().int().min(0).max(10),
  compensacao: z.enum(['hora_extra', 'banco_horas']),
  ativo: z.boolean().optional(),
  setor: z.string().optional(),
}).superRefine((dados, contexto) => {
  let fimAnterior = -1
  let minutosTrabalho = 0
  let maiorIntervalo = 0
  for (const item of dados.periodos) {
    const inicio = Number(item.inicio.slice(0, 2)) * 60 + Number(item.inicio.slice(3))
    const fim = Number(item.fim.slice(0, 2)) * 60 + Number(item.fim.slice(3))
    if (fim <= inicio || inicio < fimAnterior) {
      contexto.addIssue({ code: z.ZodIssueCode.custom, message: 'Os períodos devem ter horários crescentes e não podem se sobrepor.' })
      break
    }
    if (item.tipo === 'trabalho') minutosTrabalho += fim - inicio
    if (item.tipo === 'intervalo') maiorIntervalo = Math.max(maiorIntervalo, fim - inicio)
    fimAnterior = fim
  }
  if (minutosTrabalho === 0) contexto.addIssue({ code: z.ZodIssueCode.custom, message: 'Inclua um período de trabalho.' })
  if (minutosTrabalho * dados.dias.length > 44 * 60) contexto.addIssue({ code: z.ZodIssueCode.custom, message: 'A jornada ultrapassa 44 horas semanais.' })
  if (minutosTrabalho > 600) contexto.addIssue({ code: z.ZodIssueCode.custom, message: 'A jornada ultrapassa 10 horas de trabalho por dia.' })
  if (minutosTrabalho > 360 && maiorIntervalo < 60) contexto.addIssue({ code: z.ZodIssueCode.custom, message: 'Acima de 6 horas de trabalho, informe intervalo de pelo menos 1 hora.' })
  if (minutosTrabalho > 240 && minutosTrabalho <= 360 && maiorIntervalo < 15) contexto.addIssue({ code: z.ZodIssueCode.custom, message: 'Entre 4 e 6 horas de trabalho, informe intervalo de pelo menos 15 minutos.' })
})

function empresa(requisicao: FastifyRequest): string {
  if (!requisicao.empresaAtivaId) throw new ErroDaAplicacao('Empresa ativa obrigatória', 400)
  return requisicao.empresaAtivaId
}

function idDaRota(requisicao: FastifyRequest): string {
  const id = z.string().uuid().safeParse((requisicao.params as { id?: string }).id)
  if (!id.success) throw new ErroDaAplicacao('Jornada não encontrada', 404)
  return id.data
}

function dadosDaRota(requisicao: FastifyRequest) {
  const resultado = esquemaJornada.safeParse(requisicao.body)
  if (!resultado.success) throw new ErroDaAplicacao(resultado.error.issues[0]?.message ?? 'Jornada inválida', 400)
  return resultado.data
}

async function obter(companyId: string, id: string) {
  const jornada = await clientePrisma.jornada.findFirst({ where: { companyId, id } })
  if (!jornada) throw new ErroDaAplicacao('Jornada não encontrada', 404)
  return jornada
}

async function nomeDisponivel(companyId: string, nome: string, id?: string) {
  const existente = await clientePrisma.jornada.findFirst({
    where: { companyId, nome: { equals: nome, mode: 'insensitive' }, ...(id ? { id: { not: id } } : {}) },
    select: { id: true },
  })
  if (existente) throw new ErroDaAplicacao('Já existe uma jornada com esse nome nesta empresa', 409)
}

export async function rotasJornadas(aplicacao: FastifyInstance) {
  const auth = [middlewareDeAutenticacao, middlewareEmpresaAtiva]
  aplicacao.get('/', { preHandler: [...auth, middlewareDeAutorizacao('pessoas:view')] }, async (requisicao) => ({
    jornadas: await clientePrisma.jornada.findMany({ where: { companyId: empresa(requisicao) }, orderBy: { nome: 'asc' } }),
  }))
  aplicacao.post('/', { preHandler: [...auth, middlewareDeAutorizacao('pessoas:create')] }, async (requisicao, resposta) => {
    const companyId = empresa(requisicao)
    const dados = dadosDaRota(requisicao)
    await nomeDisponivel(companyId, dados.nome)
    const jornada = await clientePrisma.jornada.create({ data: {
      companyId, nome: dados.nome, dias: dados.dias, periodos: dados.periodos as Prisma.InputJsonValue,
      toleranciaMinutos: dados.toleranciaMinutos, compensacao: dados.compensacao, ativo: dados.ativo ?? true,
    } })
    return resposta.code(201).send({ jornada })
  })
  aplicacao.put('/:id', { preHandler: [...auth, middlewareDeAutorizacao('pessoas:edit')] }, async (requisicao) => {
    const companyId = empresa(requisicao)
    const id = idDaRota(requisicao)
    const dados = dadosDaRota(requisicao)
    await obter(companyId, id)
    await nomeDisponivel(companyId, dados.nome, id)
    const jornada = await clientePrisma.jornada.update({ where: { id }, data: {
      nome: dados.nome, dias: dados.dias, periodos: dados.periodos as Prisma.InputJsonValue,
      toleranciaMinutos: dados.toleranciaMinutos, compensacao: dados.compensacao, ativo: dados.ativo,
    } })
    return { jornada }
  })
  aplicacao.delete('/:id', { preHandler: [...auth, middlewareDeAutorizacao('pessoas:delete')] }, async (requisicao) => {
    const companyId = empresa(requisicao)
    const id = idDaRota(requisicao)
    await obter(companyId, id)
    try {
      await clientePrisma.jornada.delete({ where: { id } })
    } catch (erro) {
      if ((erro instanceof Prisma.PrismaClientKnownRequestError && erro.code === 'P2003') ||
          (erro instanceof Prisma.PrismaClientUnknownRequestError && erro.message.includes('code: "23001"'))) {
        throw new ErroDaAplicacao('Jornada em uso. Inative a jornada para preservar os vínculos.', 409)
      }
      throw erro
    }
    return { ok: true }
  })
}
