import type { FastifyInstance, FastifyRequest } from 'fastify'
import { z } from 'zod'
import { clientePrisma as db } from '../../compartilhado/banco-dados/cliente-prisma.js'
import { ErroDaAplicacao } from '../../compartilhado/erros/ErroDaAplicacao.js'
import { middlewareDeAutenticacao } from '../../infraestrutura/autenticacao/middleware-de-autenticacao.js'
import { middlewareDeAutorizacao } from '../../infraestrutura/autenticacao/middleware-de-autorizacao.js'
import { middlewareEmpresaAtiva } from '../../infraestrutura/autenticacao/middleware-empresa-ativa.js'
const enderecoLocal = z.string().url().refine(v => /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/?$/i.test(v), 'Use somente o serviço TEF local.')
const schema = z.object({
  ativo: z.boolean(),
  provedor: z.enum(['simulador', 'agente_local']),
  enderecoAgente: enderecoLocal,
  codigoLoja: z.string().trim().max(40),
  terminal: z.string().trim().max(40),
  permitirContingencia: z.boolean(),
}).strict().superRefine((dados, contexto) => {
  if (dados.ativo && dados.provedor === 'agente_local') {
    if (!dados.codigoLoja) contexto.addIssue({ code: 'custom', message: 'Informe o código da loja no TEF.', path: ['codigoLoja'] })
    if (!dados.terminal) contexto.addIssue({ code: 'custom', message: 'Informe o terminal do TEF.', path: ['terminal'] })
  }
})
function empresa(req: FastifyRequest) { if (!req.empresaAtivaId) throw new ErroDaAplicacao('Empresa ativa obrigatória', 400); return req.empresaAtivaId }
function respostaTef(tef: { ativo: boolean; provedor: string; enderecoAgente: string; codigoLoja: string; terminal: string; permitirContingencia: boolean } | null) {
  return tef ?? { ativo: false, provedor: 'simulador', enderecoAgente: 'http://localhost:8686', codigoLoja: '', terminal: '', permitirContingencia: true }
}
export async function rotasConfiguracaoTef(app: FastifyInstance) {
  const auth = [middlewareDeAutenticacao, middlewareEmpresaAtiva]
  app.get('/', { preHandler: [...auth, middlewareDeAutorizacao('configuracoes:view')] }, async req => ({ tef: respostaTef(await db.configuracaoTef.findUnique({ where: { companyId: empresa(req) } })) }))
  app.put('/', { preHandler: [...auth, middlewareDeAutorizacao('configuracoes:edit')], bodyLimit: 1024 }, async req => {
    const dados = schema.safeParse(req.body)
    if (!dados.success) throw new ErroDaAplicacao(dados.error.issues[0]?.message ?? 'Configuração TEF inválida.', 400)
    const tef = await db.configuracaoTef.upsert({
      where: { companyId: empresa(req) },
      create: { companyId: empresa(req), ...dados.data },
      update: dados.data,
    })
    return { tef: respostaTef(tef) }
  })
}
