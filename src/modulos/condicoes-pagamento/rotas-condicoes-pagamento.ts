import type { FastifyInstance, FastifyRequest } from 'fastify'
import { Prisma } from '@prisma/client'
import { z } from 'zod'
import { clientePrisma as db } from '../../compartilhado/banco-dados/cliente-prisma.js'
import { ErroDaAplicacao } from '../../compartilhado/erros/ErroDaAplicacao.js'
import { middlewareDeAutenticacao } from '../../infraestrutura/autenticacao/middleware-de-autenticacao.js'
import { middlewareDeAutorizacao } from '../../infraestrutura/autenticacao/middleware-de-autorizacao.js'
import { middlewareEmpresaAtiva } from '../../infraestrutura/autenticacao/middleware-empresa-ativa.js'

const formas = z.enum(['dinheiro', 'pix', 'boleto', 'cartao_debito', 'cartao_credito'])
const percentual = z.coerce.number().min(-50).max(100)
const entrada = z.object({
  nome: z.string().trim().min(2).max(60), forma: formas, prazos: z.array(z.number().int().min(0).max(720)).max(24).default([]),
  parcelasMax: z.number().int().min(1).max(24).nullable().default(null), acrescimoParcelas: z.array(percentual).max(24).default([]),
  ajustePercentual: percentual.default(0), custoPercentual: percentual.min(0).default(0), custoParcelas: z.array(percentual.min(0)).max(24).default([]), ativa: z.boolean().default(true),
}).strict().superRefine((v, ctx) => {
  if (v.forma === 'boleto' && !v.prazos.length) ctx.addIssue({ code: 'custom', path: ['prazos'], message: 'Informe os prazos do boleto.' })
  if (v.forma === 'cartao_credito' && !v.parcelasMax) ctx.addIssue({ code: 'custom', path: ['parcelasMax'], message: 'Informe o máximo de parcelas.' })
})
function empresa(req: FastifyRequest) { if (!req.empresaAtivaId) throw new ErroDaAplicacao('Empresa ativa obrigatória', 400); return req.empresaAtivaId }
const dinheiro = (n: number) => new Prisma.Decimal(n)
const dados = (v: z.output<typeof entrada>) => ({ ...v, acrescimoParcelas: v.acrescimoParcelas.map(dinheiro), ajustePercentual: dinheiro(v.ajustePercentual), custoPercentual: dinheiro(v.custoPercentual), custoParcelas: v.custoParcelas.map(dinheiro) })

export async function rotasCondicoesPagamento(app: FastifyInstance) {
  const ler = { preHandler: [middlewareDeAutenticacao, middlewareEmpresaAtiva, middlewareDeAutorizacao('configuracoes:view')] }
  const editar = { preHandler: [middlewareDeAutenticacao, middlewareEmpresaAtiva, middlewareDeAutorizacao('configuracoes:edit')], bodyLimit: 4096 }
  app.get('/', ler, async (req) => ({ condicoes: await db.condicaoPagamentoVenda.findMany({ where: { companyId: empresa(req) }, orderBy: { nome: 'asc' } }) }))
  app.post('/', editar, async (req, reply) => reply.status(201).send(await db.condicaoPagamentoVenda.create({ data: { companyId: empresa(req), ...dados(entrada.parse(req.body)) } })))
  app.put('/:id', editar, async (req) => {
    const id = z.string().uuid().parse((req.params as { id: string }).id), companyId = empresa(req)
    const alterado = await db.condicaoPagamentoVenda.updateMany({ where: { id, companyId }, data: dados(entrada.parse(req.body)) })
    if (!alterado.count) throw new ErroDaAplicacao('Condição não encontrada', 404)
    return db.condicaoPagamentoVenda.findFirstOrThrow({ where: { id, companyId } })
  })
  app.delete('/:id', editar, async (req) => {
    const id = z.string().uuid().parse((req.params as { id: string }).id), companyId = empresa(req)
    const usada = await db.orcamento.count({ where: { companyId, condicaoPagamentoId: id } })
    if (usada) throw new ErroDaAplicacao('Condição em uso: inative em vez de excluir.', 409)
    const removida = await db.condicaoPagamentoVenda.deleteMany({ where: { id, companyId } })
    if (!removida.count) throw new ErroDaAplicacao('Condição não encontrada', 404)
    return { ok: true }
  })
}
