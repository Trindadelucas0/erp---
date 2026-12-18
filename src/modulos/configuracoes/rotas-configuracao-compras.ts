import type { FastifyInstance, FastifyRequest } from 'fastify'
import { middlewareDeAutenticacao } from '../../infraestrutura/autenticacao/middleware-de-autenticacao.js'
import { middlewareDeAutorizacao } from '../../infraestrutura/autenticacao/middleware-de-autorizacao.js'
import { middlewareEmpresaAtiva } from '../../infraestrutura/autenticacao/middleware-empresa-ativa.js'
import { ErroDaAplicacao } from '../../compartilhado/erros/ErroDaAplicacao.js'
import { exigirAcessoAba } from '../acesso/servico-acesso-aba.js'
import { esquemaConfiguracaoCompras } from './esquema-configuracao-compras.js'
import { servicoConfiguracaoCompras } from './servico-configuracao-compras.js'
import { acompanhamentoCompras } from './acompanhamento-compras.js'

function empresa(req: FastifyRequest) {
  if (!req.empresaAtivaId) throw new ErroDaAplicacao('Empresa ativa não informada', 400)
  return req.empresaAtivaId
}

async function acesso(req: FastifyRequest) {
  if (!req.idDoUsuario) throw new ErroDaAplicacao('Não autenticado', 401)
  await exigirAcessoAba(req.idDoUsuario, 'configuracoes', 'compras:limites')
}

export async function rotasConfiguracaoCompras(app: FastifyInstance) {
  app.get('/', { preHandler: [middlewareDeAutenticacao, middlewareEmpresaAtiva, middlewareDeAutorizacao('configuracoes:view'), acesso] },
    async req => ({ config: await servicoConfiguracaoCompras.obter(empresa(req)) }))
  app.get('/acompanhamento', { preHandler: [middlewareDeAutenticacao, middlewareEmpresaAtiva, middlewareDeAutorizacao('configuracoes:view'), acesso] },
    async req => {
      const query = req.query as { competencia?: string }
      const agora = new Date()
      const competencia = query.competencia ?? `${agora.getFullYear()}-${String(agora.getMonth() + 1).padStart(2, '0')}`
      return acompanhamentoCompras(empresa(req), competencia)
    })
  app.put('/', { preHandler: [middlewareDeAutenticacao, middlewareEmpresaAtiva, middlewareDeAutorizacao('configuracoes:edit'), acesso] },
    async req => {
      const parsed = esquemaConfiguracaoCompras.safeParse(req.body)
      if (!parsed.success) throw new ErroDaAplicacao(parsed.error.issues[0]?.message ?? 'Configuração inválida', 400)
      return { config: await servicoConfiguracaoCompras.gravar(empresa(req), parsed.data, req.idDoUsuario!) }
    })
}
