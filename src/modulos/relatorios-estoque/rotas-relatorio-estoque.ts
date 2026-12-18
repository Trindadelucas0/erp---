import type { FastifyInstance } from 'fastify'
import { middlewareDeAutenticacao } from '../../infraestrutura/autenticacao/middleware-de-autenticacao.js'
import { middlewareEmpresaAtiva } from '../../infraestrutura/autenticacao/middleware-empresa-ativa.js'
import { middlewareDeAutorizacao } from '../../infraestrutura/autenticacao/middleware-de-autorizacao.js'
import { obterRelatorioEstoque } from './relatorio-estoque.js'
import { ErroDaAplicacao } from '../../compartilhado/erros/ErroDaAplicacao.js'

export async function rotasRelatorioEstoque(app: FastifyInstance) {
  app.get('/estoque', { preHandler: [middlewareDeAutenticacao, middlewareEmpresaAtiva, middlewareDeAutorizacao('estoque:view')] },
    async request => {
      if (!request.empresaAtivaId) throw new ErroDaAplicacao('Selecione uma empresa ativa', 400)
      return obterRelatorioEstoque(request.empresaAtivaId)
    })
}
