import type { FastifyInstance, FastifyRequest } from 'fastify'
import { Prisma } from '@prisma/client'
import { z } from 'zod'
import { clientePrisma } from '../../compartilhado/banco-dados/cliente-prisma.js'
import { registrarAuditoria } from '../../compartilhado/auditoria/registrar-auditoria.js'
import { ErroDaAplicacao } from '../../compartilhado/erros/ErroDaAplicacao.js'
import { middlewareDeAutenticacao } from '../../infraestrutura/autenticacao/middleware-de-autenticacao.js'
import { middlewareDeAutorizacao } from '../../infraestrutura/autenticacao/middleware-de-autorizacao.js'
import { middlewareEmpresaAtiva } from '../../infraestrutura/autenticacao/middleware-empresa-ativa.js'

const metrica = z.object({
  id: z.string().min(1).max(80),
  nome: z.string().trim().min(1).max(120),
  fonte: z.enum(['manual', 'assiduidade', 'pontualidade', 'horas_trabalhadas']),
  unidade: z.string().max(20),
  meta: z.number().positive().finite(),
  maiorMelhor: z.boolean(),
})

export const esquemaCargo = z.object({
  nome: z.string().trim().min(2).max(120),
  descricao: z.string().trim().max(1000).default(''),
  cbo: z.string().trim().refine((v) => !v || /^\d{4}-?\d{2}$/.test(v), 'CBO deve ter 6 dígitos.'),
  funcoes: z.array(z.enum(['separacao', 'entrega'])).max(2).refine((v) => new Set(v).size === v.length),
  metricas: z.array(metrica).max(20).refine((v) => new Set(v.map((m) => m.id)).size === v.length, 'Métrica repetida.'),
  descontoMaximo: z.number().min(0).max(100).nullable().optional(),
  insalubridade: z.enum(['nao', 'minimo', 'medio', 'maximo']).default('nao'),
  periculosidade: z.boolean().default(false),
  ativo: z.boolean().default(true),
})

function companyId(requisicao: FastifyRequest): string {
  if (!requisicao.empresaAtivaId) throw new ErroDaAplicacao('Empresa ativa obrigatória', 400)
  return requisicao.empresaAtivaId
}

function idDaRota(requisicao: FastifyRequest): string {
  const id = z.string().uuid().safeParse((requisicao.params as { id?: string }).id)
  if (!id.success) throw new ErroDaAplicacao('Cargo não encontrado', 404)
  return id.data
}

function dados(requisicao: FastifyRequest) {
  const parsed = esquemaCargo.safeParse(requisicao.body)
  if (!parsed.success) throw new ErroDaAplicacao(parsed.error.issues[0]?.message ?? 'Cargo inválido', 400)
  return parsed.data
}

async function obter(companyId: string, id: string) {
  const cargo = await clientePrisma.cargo.findFirst({ where: { companyId, id } })
  if (!cargo) throw new ErroDaAplicacao('Cargo não encontrado', 404)
  return cargo
}

async function nomeLivre(companyId: string, nome: string, id?: string) {
  const existente = await clientePrisma.cargo.findFirst({
    where: { companyId, nome: { equals: nome, mode: 'insensitive' }, ...(id ? { id: { not: id } } : {}) },
    select: { id: true },
  })
  if (existente) throw new ErroDaAplicacao('Já existe cargo com esse nome nesta empresa', 409)
}

function conflitoNome(erro: unknown): never {
  if (erro instanceof Prisma.PrismaClientKnownRequestError && erro.code === 'P2002') {
    throw new ErroDaAplicacao('Já existe cargo com esse nome nesta empresa', 409)
  }
  throw erro
}

export async function rotasCargos(aplicacao: FastifyInstance) {
  const auth = [middlewareDeAutenticacao, middlewareEmpresaAtiva]
  aplicacao.get('/', { preHandler: [...auth, middlewareDeAutorizacao('pessoas:view')] }, async (requisicao) => ({
    cargos: await clientePrisma.cargo.findMany({ where: { companyId: companyId(requisicao) }, orderBy: { nome: 'asc' } }),
  }))
  aplicacao.post('/', { preHandler: [...auth, middlewareDeAutorizacao('pessoas:create')] }, async (requisicao, resposta) => {
    const empresa = companyId(requisicao)
    const entrada = dados(requisicao)
    await nomeLivre(empresa, entrada.nome)
    let cargo
    try {
      cargo = await clientePrisma.cargo.create({ data: {
        companyId: empresa, nome: entrada.nome, descricao: entrada.descricao,
        cbo: entrada.cbo, funcoes: entrada.funcoes, metricas: entrada.metricas as Prisma.InputJsonValue,
        descontoMaximo: entrada.descontoMaximo, insalubridade: entrada.insalubridade,
        periculosidade: entrada.periculosidade, ativo: entrada.ativo,
      } })
    } catch (erro) { conflitoNome(erro) }
    await registrarAuditoria({ usuarioId: requisicao.idDoUsuario!, acao: 'criar', entidade: 'Cargo', entidadeId: cargo.id, valoresDepois: { nome: cargo.nome } })
    return resposta.code(201).send({ cargo })
  })
  aplicacao.put('/:id', { preHandler: [...auth, middlewareDeAutorizacao('pessoas:edit')] }, async (requisicao) => {
    const empresa = companyId(requisicao)
    const id = idDaRota(requisicao)
    const entrada = dados(requisicao)
    const antes = await obter(empresa, id)
    await nomeLivre(empresa, entrada.nome, id)
    let cargo
    try {
      cargo = await clientePrisma.cargo.update({ where: { id }, data: {
        nome: entrada.nome, descricao: entrada.descricao, cbo: entrada.cbo,
        funcoes: entrada.funcoes, metricas: entrada.metricas as Prisma.InputJsonValue,
        descontoMaximo: entrada.descontoMaximo, insalubridade: entrada.insalubridade,
        periculosidade: entrada.periculosidade, ativo: entrada.ativo,
      } })
    } catch (erro) { conflitoNome(erro) }
    await registrarAuditoria({ usuarioId: requisicao.idDoUsuario!, acao: 'editar', entidade: 'Cargo', entidadeId: cargo.id, valoresAntes: { nome: antes.nome }, valoresDepois: { nome: cargo.nome } })
    return { cargo }
  })
  aplicacao.delete('/:id', { preHandler: [...auth, middlewareDeAutorizacao('pessoas:delete')] }, async (requisicao) => {
    const empresa = companyId(requisicao)
    const id = idDaRota(requisicao)
    const antes = await obter(empresa, id)
    try {
      await clientePrisma.cargo.delete({ where: { id } })
    } catch (erro) {
      if ((erro instanceof Prisma.PrismaClientKnownRequestError && erro.code === 'P2003') ||
          (erro instanceof Prisma.PrismaClientUnknownRequestError && erro.message.includes('code: "23001"'))) {
        throw new ErroDaAplicacao('Cargo em uso. Inative o cargo para preservar os vínculos.', 409)
      }
      throw erro
    }
    await registrarAuditoria({ usuarioId: requisicao.idDoUsuario!, acao: 'excluir', entidade: 'Cargo', entidadeId: id, valoresAntes: { nome: antes.nome } })
    return { ok: true }
  })
}
