import type { FastifyInstance, FastifyRequest } from 'fastify'
import { z } from 'zod'
import { clientePrisma } from '../../compartilhado/banco-dados/cliente-prisma.js'
import { ErroDaAplicacao } from '../../compartilhado/erros/ErroDaAplicacao.js'
import { middlewareDeAutenticacao } from '../../infraestrutura/autenticacao/middleware-de-autenticacao.js'
import { middlewareDeAutorizacao } from '../../infraestrutura/autenticacao/middleware-de-autorizacao.js'
import { middlewareEmpresaAtiva } from '../../infraestrutura/autenticacao/middleware-empresa-ativa.js'
import { apuracaoEsquema, competenciaFiscalEsquema, consultarApuracao, importarEntradaFiscal, salvarApuracao } from './apuracao.js'
import {
  configEmissaoEsquema, configurarEmissao, consultarConfiguracaoEmissao, criarNotaEmissao, descartarNotaRascunho,
  detalharNotaEmissao, listarNotasEmissao, listarPedidosFiscais, notaEmissaoEsquema, obterPedidoFiscal,
} from './emissao.js'
import { processarNotaFocus } from './transmissao-focus.js'

const idEsquema = z.object({ id: z.string().uuid() })
const competencia = z.object({ competencia: competenciaFiscalEsquema })
const pagina = z.object({ pagina: z.coerce.number().int().min(1).max(100000).default(1) })
function dados<T extends z.ZodTypeAny>(esquema: T, valor: unknown): z.output<T> {
  const r = esquema.safeParse(valor)
  if (!r.success) throw new ErroDaAplicacao('Confira os campos da operação fiscal.', 400)
  return r.data
}
function autor(req: FastifyRequest) {
  if (!req.empresaAtivaId) throw new ErroDaAplicacao('Selecione a empresa ativa.', 400)
  return { companyId: req.empresaAtivaId, usuarioId: req.idDoUsuario! }
}

export async function rotasNotasFiscais(app: FastifyInstance) {
  const auth = [middlewareDeAutenticacao, middlewareEmpresaAtiva]
  const ler = { preHandler: [...auth, middlewareDeAutorizacao('fiscal-emissao:view')] }
  const criar = { preHandler: [...auth, middlewareDeAutorizacao('fiscal-emissao:create')] }
  const editar = { preHandler: [...auth, middlewareDeAutorizacao('fiscal-emissao:edit')] }
  const aprovar = { preHandler: [...auth, middlewareDeAutorizacao('fiscal-emissao:approve')] }
  app.addHook('onRequest', async (_req, reply) => { reply.header('Cache-Control', 'private, no-store') })

  app.get('/config', ler, (req) => consultarConfiguracaoEmissao(autor(req).companyId))
  app.put('/config', { ...editar, bodyLimit: 1024 }, async (req, reply) => {
    await configurarEmissao(autor(req).companyId, dados(configEmissaoEsquema, req.body))
    return reply.code(204).send()
  })
  app.get('/cfops', ler, (req) => clientePrisma.cfop.findMany({
    where: { companyId: autor(req).companyId, ativo: true },
    select: { codigo: true, nome: true }, orderBy: { codigo: 'asc' },
  }))
  app.get('/pedidos', ler, (req) => listarPedidosFiscais(autor(req).companyId))
  app.get('/pedidos/:id', ler, (req) => obterPedidoFiscal(clientePrisma, autor(req).companyId, dados(idEsquema, req.params).id))
  app.get('/emissao', ler, (req) => listarNotasEmissao(autor(req).companyId, dados(pagina, req.query).pagina))
  app.get('/emissao/:id', ler, (req) => detalharNotaEmissao(autor(req).companyId, dados(idEsquema, req.params).id))
  app.post('/emissao', { ...criar, bodyLimit: 96000 }, async (req, reply) => {
    const criado = await criarNotaEmissao(autor(req), dados(notaEmissaoEsquema, req.body))
    return reply.code(201).send(criado)
  })
  for (const acao of ['enviar', 'consultar'] as const) {
    app.post('/emissao/:id/' + acao, { ...aprovar, bodyLimit: 512 }, (req) =>
      processarNotaFocus(autor(req), dados(idEsquema, req.params).id, acao))
  }
  app.post('/emissao/:id/descartar', { ...editar, bodyLimit: 512 }, async (req, reply) => {
    await descartarNotaRascunho(autor(req).companyId, dados(idEsquema, req.params).id)
    return reply.code(204).send()
  })
  app.post('/entrada-manual', { ...criar, bodyLimit: 8500000 }, (req) => importarEntradaFiscal(autor(req).companyId,
    dados(z.object({ xml: z.string().min(30).max(4000000) }).strict(), req.body).xml))
  app.get('/apuracao/:competencia', ler, (req) => consultarApuracao(autor(req).companyId, dados(competencia, req.params).competencia))
  app.put('/apuracao/:competencia', { ...editar, bodyLimit: 4096 }, async (req, reply) => {
    await salvarApuracao(autor(req), dados(competencia, req.params).competencia, dados(apuracaoEsquema, req.body))
    return reply.code(204).send()
  })
}
