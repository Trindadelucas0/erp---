import type { FastifyInstance, FastifyRequest } from 'fastify'
import { z } from 'zod'
import { clientePrisma } from '../../compartilhado/banco-dados/cliente-prisma.js'
import { ErroDaAplicacao } from '../../compartilhado/erros/ErroDaAplicacao.js'
import { middlewareDeAutenticacao } from '../../infraestrutura/autenticacao/middleware-de-autenticacao.js'
import { middlewareDeAutorizacao } from '../../infraestrutura/autenticacao/middleware-de-autorizacao.js'
import { middlewareEmpresaAtiva } from '../../infraestrutura/autenticacao/middleware-empresa-ativa.js'
import { middlewareSomenteAdmin } from '../../infraestrutura/autenticacao/middleware-somente-admin.js'
import {
  ajusteEsquema, buscarUsuariosPonto, comprovantePonto, consultarTerminal, espelhoPonto, listarFuncionariosPonto,
  marcacaoEsquema, meusComprovantes, periodoEsquema, registrarAjustePonto, registrarMarcacaoPonto, vincularAcessoPonto,
} from './ponto.js'

const chave = z.string().uuid()
const numero = z.coerce.number().int().min(1).max(2147483647)
const pagina = z.object({ pagina: numero.max(100000).default(1) })
const busca = z.object({ q: z.string().trim().max(120).default('') })
const funcionario = z.object({ id: chave })
const recibo = z.object({ numero })

function dados<T extends z.ZodTypeAny>(esquema: T, valor: unknown): z.output<T> {
  const validacao = esquema.safeParse(valor)
  if (!validacao.success) throw new ErroDaAplicacao('Confira os dados informados e o período selecionado.', 400)
  return validacao.data
}

function identidade(req: FastifyRequest) {
  if (!req.empresaAtivaId) throw new ErroDaAplicacao('Selecione a empresa ativa.', 400)
  return { companyId: req.empresaAtivaId, usuarioId: req.idDoUsuario! }
}

export async function rotasPonto(app: FastifyInstance) {
  const auth = [middlewareDeAutenticacao, middlewareEmpresaAtiva]
  const proprio = { preHandler: auth }
  const leitura = { preHandler: [...auth, middlewareDeAutorizacao('ponto:view')] }
  const ajustes = { preHandler: [...auth, middlewareDeAutorizacao('ponto:edit')] }
  const admin = { preHandler: [...auth, middlewareSomenteAdmin] }
  app.addHook('onRequest', async (_req, reply) => { reply.header('Cache-Control', 'private, no-store') })
  app.get('/meu/terminal', proprio, (req) => consultarTerminal(identidade(req)))
  app.post('/meu/marcacoes', { ...proprio, bodyLimit: 1024 }, (req) => {
    const contexto = identidade(req)
    const { operacaoId } = dados(marcacaoEsquema, req.body)
    return clientePrisma.$transaction((tx) => registrarMarcacaoPonto(tx, contexto, operacaoId))
  })
  app.get('/meu/comprovantes', proprio, (req) => meusComprovantes(identidade(req), dados(pagina, req.query).pagina))
  app.get('/meu/comprovantes/:numero', proprio, (req) =>
    comprovantePonto(identidade(req), dados(recibo, req.params).numero, false))
  app.get('/comprovantes/:numero', leitura, (req) =>
    comprovantePonto(identidade(req), dados(recibo, req.params).numero, true))
  app.get('/funcionarios', leitura, (req) =>
    listarFuncionariosPonto(identidade(req).companyId, dados(busca, req.query).q))
  app.get('/funcionarios/:id/espelho', leitura, (req) =>
    espelhoPonto(identidade(req).companyId, dados(funcionario, req.params).id, dados(periodoEsquema, req.query)))
  app.post('/funcionarios/:id/ajustes', { ...ajustes, bodyLimit: 3072 }, async (req, reply) => {
    const contexto = identidade(req)
    const { id } = dados(funcionario, req.params)
    const entrada = dados(ajusteEsquema, req.body)
    await clientePrisma.$transaction((tx) => registrarAjustePonto(tx, contexto, id, entrada))
    return reply.code(204).send()
  })
  app.get('/usuarios-disponiveis', admin, (req) =>
    buscarUsuariosPonto(identidade(req).companyId, dados(busca, req.query).q))
  app.post('/funcionarios/:id/vinculo', { ...admin, bodyLimit: 1024 }, async (req, reply) => {
    const contexto = identidade(req)
    const { id } = dados(funcionario, req.params)
    const { userId } = dados(z.object({ userId: chave }).strict(), req.body)
    await vincularAcessoPonto(contexto, id, userId)
    return reply.code(204).send()
  })
}
