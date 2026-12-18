import type { FastifyInstance, FastifyRequest } from 'fastify'
import { Prisma } from '@prisma/client'
import { z } from 'zod'
import { clientePrisma } from '../../compartilhado/banco-dados/cliente-prisma.js'
import { registrarAuditoria } from '../../compartilhado/auditoria/registrar-auditoria.js'
import { ErroDaAplicacao } from '../../compartilhado/erros/ErroDaAplicacao.js'
import { middlewareDeAutenticacao } from '../../infraestrutura/autenticacao/middleware-de-autenticacao.js'
import { middlewareDeAutorizacao } from '../../infraestrutura/autenticacao/middleware-de-autorizacao.js'
import { middlewareEmpresaAtiva } from '../../infraestrutura/autenticacao/middleware-empresa-ativa.js'

export const competenciaValida = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Competência inválida')
export const esquemaLancamento = z.object({
  funcionarioId: z.string().uuid(),
  competencia: competenciaValida,
  metricaId: z.string().min(1).max(80),
  valor: z.number().finite().min(-999999999999.99).max(999999999999.99),
})

function empresa(requisicao: FastifyRequest) {
  if (!requisicao.empresaAtivaId) throw new ErroDaAplicacao('Empresa ativa obrigatória', 400)
  return requisicao.empresaAtivaId
}

function metricaManual(metricas: Prisma.JsonValue, id: string) {
  return Array.isArray(metricas) && metricas.some((item) => item && typeof item === 'object' && !Array.isArray(item) && item.id === id && item.fonte === 'manual')
}

export async function rotasDesempenho(aplicacao: FastifyInstance) {
  const auth = [middlewareDeAutenticacao, middlewareEmpresaAtiva]
  aplicacao.get('/', { preHandler: [...auth, middlewareDeAutorizacao('pessoas:view')] }, async (requisicao) => {
    const competencia = competenciaValida.safeParse((requisicao.query as { competencia?: string }).competencia)
    if (!competencia.success) throw new ErroDaAplicacao('Competência inválida', 400)
    const lancamentos = await clientePrisma.desempenhoLancamento.findMany({
      where: { companyId: empresa(requisicao), competencia: competencia.data },
      select: { id: true, funcionarioId: true, competencia: true, metricaId: true, valor: true },
    })
    return { lancamentos: lancamentos.map((l) => ({ ...l, valor: l.valor.toNumber() })) }
  })
  aplicacao.post('/', { preHandler: [...auth, middlewareDeAutorizacao('pessoas:edit')] }, async (requisicao, resposta) => {
    const companyId = empresa(requisicao)
    const resultado = esquemaLancamento.safeParse(requisicao.body)
    if (!resultado.success) throw new ErroDaAplicacao(resultado.error.issues[0]?.message ?? 'Lançamento inválido', 400)
    const dados = resultado.data
    const funcionario = await clientePrisma.funcionario.findFirst({
      where: { companyId, id: dados.funcionarioId }, include: { cargo: { select: { metricas: true } } },
    })
    if (!funcionario) throw new ErroDaAplicacao('Funcionário não encontrado', 404)
    if (!metricaManual(funcionario.cargo.metricas, dados.metricaId)) {
      throw new ErroDaAplicacao('Métrica manual não encontrada no cargo do funcionário', 400)
    }
    const lancamento = await clientePrisma.desempenhoLancamento.upsert({
      where: { funcionarioId_competencia_metricaId: { funcionarioId: dados.funcionarioId, competencia: dados.competencia, metricaId: dados.metricaId } },
      create: { companyId, ...dados }, update: { valor: dados.valor },
    })
    await registrarAuditoria({ usuarioId: requisicao.idDoUsuario!, acao: 'salvar', entidade: 'DesempenhoLancamento', entidadeId: lancamento.id,
      valoresDepois: { funcionarioId: dados.funcionarioId, competencia: dados.competencia, metricaId: dados.metricaId, valor: dados.valor } })
    return resposta.code(200).send({ lancamento: { ...lancamento, valor: lancamento.valor.toNumber() } })
  })
  aplicacao.delete('/:id', { preHandler: [...auth, middlewareDeAutorizacao('pessoas:edit')] }, async (requisicao) => {
    const id = z.string().uuid().safeParse((requisicao.params as { id?: string }).id)
    if (!id.success) throw new ErroDaAplicacao('Lançamento não encontrado', 404)
    const anterior = await clientePrisma.desempenhoLancamento.findFirst({ where: { id: id.data, companyId: empresa(requisicao) } })
    if (!anterior) throw new ErroDaAplicacao('Lançamento não encontrado', 404)
    await clientePrisma.desempenhoLancamento.delete({ where: { id: id.data } })
    await registrarAuditoria({ usuarioId: requisicao.idDoUsuario!, acao: 'excluir', entidade: 'DesempenhoLancamento', entidadeId: id.data,
      valoresAntes: { funcionarioId: anterior.funcionarioId, competencia: anterior.competencia, metricaId: anterior.metricaId } })
    return { ok: true }
  })
}
