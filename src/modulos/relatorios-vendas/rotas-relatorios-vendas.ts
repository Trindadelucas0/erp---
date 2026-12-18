import type { FastifyInstance, FastifyRequest } from 'fastify'
import { z } from 'zod'
import { ErroDaAplicacao } from '../../compartilhado/erros/ErroDaAplicacao.js'
import { middlewareDeAutenticacao } from '../../infraestrutura/autenticacao/middleware-de-autenticacao.js'
import { middlewareDeAutorizacao } from '../../infraestrutura/autenticacao/middleware-de-autorizacao.js'
import { middlewareEmpresaAtiva } from '../../infraestrutura/autenticacao/middleware-empresa-ativa.js'
import { calcularComissaoVendas, competenciaComissao, dashboardVendas, gravarComissaoVendas, periodoVendas, regraComissao, vendasDoPeriodo } from './relatorios-vendas.js'

function empresa(req: FastifyRequest) {
  if (!req.empresaAtivaId) throw new ErroDaAplicacao('Selecione a empresa ativa.', 400)
  return req.empresaAtivaId
}
function competencia(valor: unknown) {
  const r = z.object({ competencia: competenciaComissao }).safeParse(valor)
  if (!r.success) throw new ErroDaAplicacao('Informe a competência.', 400)
  return r.data.competencia
}
export async function rotasRelatoriosVendas(app: FastifyInstance) {
  const auth = [middlewareDeAutenticacao, middlewareEmpresaAtiva]
  const acesso = (permissao: string) => ({ preHandler: [...auth, middlewareDeAutorizacao(permissao)] })
  app.addHook('onRequest', async (_req, reply) => { reply.header('Cache-Control', 'private, no-store') })
  app.get('/dashboard', acesso('dashboard-erp:view'), (req) => dashboardVendas(empresa(req)))
  app.get('/vendas', acesso('relatorio-vendas:view'), (req) => {
    const r = periodoVendas.safeParse(req.query)
    if (!r.success) throw new ErroDaAplicacao('Informe um período válido de até 367 dias.', 400)
    return vendasDoPeriodo(empresa(req), r.data, req.idDoUsuario!)
  })
  app.get('/comissao', acesso('comissao-vendas:view'), (req) => calcularComissaoVendas(empresa(req), competencia(req.query)))
  app.put('/comissao/:competencia', { ...acesso('comissao-vendas:edit'), bodyLimit: 4096 }, async (req, reply) => {
    const r = regraComissao.safeParse(req.body)
    if (!r.success) throw new ErroDaAplicacao('Confira o vendedor, os percentuais e os limites crescentes das faixas.', 400)
    await gravarComissaoVendas(empresa(req), req.idDoUsuario!, competencia(req.params), r.data)
    return reply.code(204).send()
  })
}
