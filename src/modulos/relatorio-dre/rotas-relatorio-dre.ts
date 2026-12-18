import type { FastifyInstance } from 'fastify'
import { ErroDaAplicacao } from '../../compartilhado/erros/ErroDaAplicacao.js'
import { middlewareDeAutenticacao } from '../../infraestrutura/autenticacao/middleware-de-autenticacao.js'
import { middlewareDeAutorizacao } from '../../infraestrutura/autenticacao/middleware-de-autorizacao.js'
import { middlewareEmpresaAtiva } from '../../infraestrutura/autenticacao/middleware-empresa-ativa.js'
import { obterDre } from './relatorio-dre.js'

export async function rotasRelatorioDre(app: FastifyInstance) {
  app.get('/dre', {
    preHandler: [middlewareDeAutenticacao, middlewareEmpresaAtiva, middlewareDeAutorizacao('financeiro:view')],
  }, async (req, reply) => {
    if (!req.empresaAtivaId) throw new ErroDaAplicacao('Selecione uma empresa ativa', 400)
    reply.header('Cache-Control', 'no-store')
    return obterDre(req.empresaAtivaId, req.query)
  })
}
