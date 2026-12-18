import type { FastifyInstance, FastifyRequest } from 'fastify'
import { z } from 'zod'
import { clientePrisma } from '../../compartilhado/banco-dados/cliente-prisma.js'
import { ErroDaAplicacao } from '../../compartilhado/erros/ErroDaAplicacao.js'
import { middlewareDeAutenticacao } from '../../infraestrutura/autenticacao/middleware-de-autenticacao.js'
import { middlewareDeAutorizacao, middlewareDeAutorizacaoQualquer } from '../../infraestrutura/autenticacao/middleware-de-autorizacao.js'
import { middlewareEmpresaAtiva } from '../../infraestrutura/autenticacao/middleware-empresa-ativa.js'
import {
  bipEsquema, cancelarDevolucao, cancelarEsquema, classificarDevolucao, confirmarDevolucao,
  conferirItemDevolucao, detalharDevolucao, filaDevolucoes, listarVendasDevolucao, obterFotoDevolucao,
  preverRestituicao, qualidadeEsquema, receberEsquema, solicitarDevolucao, solicitarEsquema, verItensDevolucao,
} from './devolucoes-venda.js'

const chave = z.string().uuid()
const parametros = z.object({ id: chave })
const foto = z.object({ id: chave, itemId: chave })
const pagina = z.object({ pagina: z.coerce.number().int().min(1).max(100000).default(1) })
const busca = z.object({ q: z.string().trim().max(100).default('') })
function dados<T extends z.ZodTypeAny>(esquema: T, entrada: unknown): z.output<T> {
  const r = esquema.safeParse(entrada)
  if (!r.success) throw new ErroDaAplicacao('Confira os dados da devolução.', 400)
  return r.data
}
function autor(req: FastifyRequest) {
  if (!req.empresaAtivaId) throw new ErroDaAplicacao('Selecione a empresa ativa.', 400)
  return { companyId: req.empresaAtivaId, usuarioId: req.idDoUsuario! }
}

export async function rotasDevolucoesVenda(app: FastifyInstance) {
  const auth = [middlewareDeAutenticacao, middlewareEmpresaAtiva]
  const ler = { preHandler: [...auth, middlewareDeAutorizacao('devolucao-venda:view')] }
  const criar = { preHandler: [...auth, middlewareDeAutorizacao('devolucao-venda:create')], bodyLimit: 20000 }
  const editar = { preHandler: [...auth, middlewareDeAutorizacao('devolucao-venda:edit')], bodyLimit: 4096 }
  const verConferencia = { preHandler: [...auth, middlewareDeAutorizacao('conferir-devolucao:view')] }
  const confirmar = { preHandler: [...auth, middlewareDeAutorizacao('conferir-devolucao:approve')] }
  app.addHook('onRequest', async (_req, reply) => { reply.header('Cache-Control', 'private, no-store') })
  app.get('/', ler, (req) => filaDevolucoes(autor(req).companyId, dados(pagina, req.query).pagina, false))
  app.get('/vendas', ler, (req) => listarVendasDevolucao(autor(req).companyId, dados(busca, req.query).q))
  app.get('/vendas/:id/itens', ler, (req) => verItensDevolucao(autor(req).companyId, dados(parametros, req.params).id))
  app.get('/:id', ler, (req) => detalharDevolucao(autor(req).companyId, dados(parametros, req.params).id, false))
  app.post('/', criar, async (req, reply) => reply.code(201).send(await solicitarDevolucao(autor(req), dados(solicitarEsquema, req.body))))
  app.post('/:id/cancelar', editar, async (req, reply) => {
    await cancelarDevolucao(autor(req), dados(parametros, req.params).id, dados(cancelarEsquema, req.body).motivo)
    return reply.code(204).send()
  })
  app.get('/conferencia', verConferencia, (req) => filaDevolucoes(autor(req).companyId, dados(pagina, req.query).pagina, true))
  app.get('/conferencia/planos', confirmar, (req) => clientePrisma.planoFinanceiro.findMany({
    where: { companyId: autor(req).companyId, ativo: true, tipo: 'despesa' }, select: { id: true, nome: true }, orderBy: { nome: 'asc' },
  }))
  app.get('/conferencia/:id', verConferencia, (req) => detalharDevolucao(autor(req).companyId, dados(parametros, req.params).id, true))
  app.get('/conferencia/:id/restituicao', confirmar, (req) => preverRestituicao(autor(req).companyId, dados(parametros, req.params).id))
  app.post('/conferencia/:id/bipar', { ...confirmar, bodyLimit: 2048 }, async (req, reply) => {
    await conferirItemDevolucao(autor(req), dados(parametros, req.params).id, dados(bipEsquema, req.body))
    return reply.code(204).send()
  })
  app.post('/conferencia/:id/qualidade', { ...confirmar, bodyLimit: 4220000 }, async (req, reply) => {
    await classificarDevolucao(autor(req), dados(parametros, req.params).id, dados(qualidadeEsquema, req.body))
    return reply.code(204).send()
  })
  app.post('/conferencia/:id/receber', { ...confirmar, bodyLimit: 2048 }, (req) =>
    confirmarDevolucao(autor(req), dados(parametros, req.params).id, dados(receberEsquema, req.body)))
  app.get('/:id/fotos/:itemId', {
    preHandler: [...auth, middlewareDeAutorizacaoQualquer('devolucao-venda:view', 'conferir-devolucao:view')],
  }, async (req, reply) => {
    const { id, itemId } = dados(foto, req.params)
    const arquivo = await obterFotoDevolucao(autor(req).companyId, id, itemId)
    reply.header('Content-Disposition', 'attachment; filename="foto.' + (arquivo.tipo === 'image/png' ? 'png' : 'jpg') + '"')
    reply.header('X-Content-Type-Options', 'nosniff')
    return reply.type(arquivo.tipo).send(arquivo.bytes)
  })
}
