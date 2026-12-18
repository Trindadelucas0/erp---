import type { FastifyInstance, FastifyRequest } from 'fastify'
import { z } from 'zod'
import { clientePrisma } from '../../compartilhado/banco-dados/cliente-prisma.js'
import { ErroDaAplicacao } from '../../compartilhado/erros/ErroDaAplicacao.js'
import { montarFiltroBuscaCamposEscalares } from '../../compartilhado/utilitarios/filtro-busca-textual.js'
import { middlewareDeAutenticacao } from '../../infraestrutura/autenticacao/middleware-de-autenticacao.js'
import { middlewareDeAutorizacao } from '../../infraestrutura/autenticacao/middleware-de-autorizacao.js'
import { middlewareEmpresaAtiva } from '../../infraestrutura/autenticacao/middleware-empresa-ativa.js'
import { cancelarFerias, cancelarFeriasEsquema, confirmarBaseFerias, consultarFerias, periodoFeriasEsquema, programacaoFeriasEsquema, programarFerias } from './ferias.js'
import { consultarLinhas, consultarLinhasPessoais, consultarTrajeto, linhaEsquema, registrarTrajeto, salvarLinha, salvarTeto, tetoEsquema, trajetoEsquema } from './vale-transporte.js'

const chave = z.string().uuid()
const parametros = z.object({ id: chave })
const cancelamento = z.object({ id: chave, programaId: chave })
const consulta = z.object({ q: z.string().trim().max(120).default('') })

function dados<T extends z.ZodTypeAny>(schema: T, valor: unknown): z.output<T> {
  const resposta = schema.safeParse(valor)
  if (!resposta.success) throw new ErroDaAplicacao('Confira os campos informados.', 400)
  return resposta.data
}

function identidade(req: FastifyRequest) {
  if (!req.empresaAtivaId) throw new ErroDaAplicacao('Selecione a empresa ativa.', 400)
  return { companyId: req.empresaAtivaId, usuarioId: req.idDoUsuario! }
}

export async function rotasBeneficiosRh(app: FastifyInstance) {
  const auth = [middlewareDeAutenticacao, middlewareEmpresaAtiva]
  const ler = { preHandler: [...auth, middlewareDeAutorizacao('beneficios-rh:view')] }
  const editar = { preHandler: [...auth, middlewareDeAutorizacao('beneficios-rh:edit')], bodyLimit: 4096 }
  const aprovar = { preHandler: [...auth, middlewareDeAutorizacao('beneficios-rh:approve')], bodyLimit: 4096 }
  const pessoal = { preHandler: auth }
  app.addHook('onRequest', async (_req, reply) => { reply.header('Cache-Control', 'private, no-store') })

  app.get('/funcionarios', ler, (req) => {
    const { companyId } = identidade(req)
    const { q } = dados(consulta, req.query)
    return clientePrisma.funcionario.findMany({
      where: { companyId, pessoa: { companyId, ...(montarFiltroBuscaCamposEscalares(q, ['nome']) ?? {}) } },
      orderBy: [{ ativo: 'desc' }, { pessoa: { nome: 'asc' } }], take: 100,
      select: { id: true, ativo: true, pessoa: { select: { nome: true } } },
    })
  })
  app.get('/vale/linhas', ler, (req) => consultarLinhas(identidade(req).companyId, dados(consulta, req.query).q, true))
  app.get('/vale/minhas-linhas', pessoal, (req) => consultarLinhasPessoais(identidade(req), dados(consulta, req.query).q))
  app.get('/vale/configuracao', ler, async (req) => {
    const config = await clientePrisma.valeTransporteConfig.findUnique({ where: { companyId: identidade(req).companyId } })
    return { tetoDia: config?.tetoDia ?? null }
  })
  app.post('/vale/linhas', editar, (req) => salvarLinha(identidade(req).companyId, dados(linhaEsquema, req.body)))
  app.put('/vale/linhas/:id', editar, async (req, reply) => {
    await salvarLinha(identidade(req).companyId, dados(linhaEsquema, req.body), dados(parametros, req.params).id)
    return reply.code(204).send()
  })
  app.put('/vale/configuracao', editar, async (req, reply) => {
    await salvarTeto(identidade(req).companyId, dados(tetoEsquema, req.body).tetoDia)
    return reply.code(204).send()
  })
  app.get('/vale/meu-trajeto', pessoal, (req) => consultarTrajeto(identidade(req)))
  app.post('/vale/meu-trajeto', { ...pessoal, bodyLimit: 4096 }, async (req, reply) => {
    await registrarTrajeto(identidade(req), dados(trajetoEsquema, req.body))
    return reply.code(204).send()
  })
  app.get('/vale/:id/trajeto', ler, (req) => consultarTrajeto(identidade(req), dados(parametros, req.params).id))
  app.post('/vale/:id/trajeto', aprovar, async (req, reply) => {
    await registrarTrajeto(identidade(req), dados(trajetoEsquema, req.body), dados(parametros, req.params).id)
    return reply.code(204).send()
  })
  app.get('/ferias/:id', ler, (req) => consultarFerias(identidade(req).companyId, dados(parametros, req.params).id))
  app.put('/ferias/:id/periodo', aprovar, async (req, reply) => {
    await confirmarBaseFerias(identidade(req), dados(parametros, req.params).id, dados(periodoFeriasEsquema, req.body))
    return reply.code(204).send()
  })
  app.post('/ferias/:id/programacoes', aprovar, async (req, reply) => {
    await programarFerias(identidade(req), dados(parametros, req.params).id, dados(programacaoFeriasEsquema, req.body))
    return reply.code(204).send()
  })
  app.post('/ferias/:id/programacoes/:programaId/cancelar', aprovar, async (req, reply) => {
    const { id, programaId } = dados(cancelamento, req.params)
    await cancelarFerias(identidade(req), id, programaId, dados(cancelarFeriasEsquema, req.body).motivo)
    return reply.code(204).send()
  })
}
