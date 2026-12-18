import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { z } from 'zod'
import { clientePrisma } from '../../compartilhado/banco-dados/cliente-prisma.js'
import { ErroDaAplicacao } from '../../compartilhado/erros/ErroDaAplicacao.js'
import { middlewareDeAutenticacao } from '../../infraestrutura/autenticacao/middleware-de-autenticacao.js'
import { middlewareDeAutorizacao } from '../../infraestrutura/autenticacao/middleware-de-autorizacao.js'
import { middlewareEmpresaAtiva } from '../../infraestrutura/autenticacao/middleware-empresa-ativa.js'
import { middlewareSomenteAdmin } from '../../infraestrutura/autenticacao/middleware-somente-admin.js'
import {
  acessoSchema, acaoRhSchema, anexarAdmissao, apagarAnexoAdmissao, consultarConvite, conviteSchema,
  criarConvite, detalharAdmissao, enviarAdmissao, envioSchema, executarAcaoRh, executarAcessoAdmissao,
  listarAdmissoes, opcoesContratacao,
} from './admissao-rh.js'
import { esquemaArquivoAdmissao, lerAnexo } from './arquivos-admissao.js'

const chave = z.string().uuid()
const pagina = z.object({ pagina: z.coerce.number().int().min(1).max(100000).default(1) })

function empresa(req: FastifyRequest) {
  if (!req.empresaAtivaId) throw new ErroDaAplicacao('Selecione a empresa ativa.', 400)
  return req.empresaAtivaId
}

function dados<T extends z.ZodTypeAny>(esquema: T, valor: unknown): z.output<T> {
  const resultado = esquema.safeParse(valor)
  if (!resultado.success) {
    const problema = resultado.error.issues[0]?.path.join('.')
    throw new ErroDaAplicacao(problema ? 'Confira o campo ' + problema + '.' : 'Confira os dados da solicitação.', 400)
  }
  return resultado.data
}

function ids(req: FastifyRequest) {
  const r = z.object({ id: chave, arquivoId: chave.optional() }).safeParse(req.params)
  if (!r.success) throw new ErroDaAplicacao('Registro não encontrado.', 404)
  return r.data
}

function token(req: FastifyRequest) {
  const convite = /^Admissao ([A-Za-z0-9_-]{43})$/.exec(req.headers.authorization ?? '')?.[1]
  if (!convite) throw new ErroDaAplicacao('Link indisponível. Solicite um novo link ao RH.', 404)
  return convite
}

function privado(reply: FastifyReply) {
  reply.header('Cache-Control', 'private, no-store')
  reply.header('X-Content-Type-Options', 'nosniff')
}

export async function rotasAdmissaoRh(app: FastifyInstance) {
  const auth = [middlewareDeAutenticacao, middlewareEmpresaAtiva]
  const ler = { preHandler: [...auth, middlewareDeAutorizacao('admissao-rh:view')] }
  const aprovarAcesso = { preHandler: [...auth, middlewareSomenteAdmin] }
  app.addHook('onRequest', async (_req, reply) => { privado(reply) })
  app.setErrorHandler((erro, req, reply) => {
    if (erro instanceof ErroDaAplicacao) throw erro
    const status = typeof erro === 'object' && erro !== null && 'statusCode' in erro ? erro.statusCode : undefined
    if (typeof status === 'number' && status >= 400 && status < 500) {
      const mensagem = status === 413 ? 'O arquivo é maior que o limite permitido.' : 'Confira os dados da solicitação.'
      return reply.code(status).send({ mensagem })
    }
    const codigo = typeof erro === 'object' && erro !== null && 'code' in erro ? erro.code : undefined
    app.log.error({ rota: req.routeOptions.url, codigo }, 'Falha interna em admissão')
    return reply.code(500).send({ mensagem: 'Não foi possível concluir a operação.' })
  })

  app.get('/', ler, (req) => listarAdmissoes(empresa(req), dados(pagina, req.query).pagina))
  app.get('/opcoes', ler, (req) => opcoesContratacao(empresa(req)))
  app.get('/:id', ler, (req) => detalharAdmissao(empresa(req), ids(req).id))
  app.post('/', { preHandler: [...auth, middlewareDeAutorizacao('admissao-rh:create')], bodyLimit: 4096 }, async (req, reply) => {
    const registro = await criarConvite(empresa(req), req.idDoUsuario!, dados(conviteSchema, req.body))
    return reply.code(201).send(registro)
  })
  app.post('/:id/acoes', { preHandler: auth, bodyLimit: 4096 }, async (req, reply) => {
    const entrada = dados(acaoRhSchema, req.body)
    const permissao = entrada.acao === 'aprovar' ? 'approve' : 'edit'
    await middlewareDeAutorizacao('admissao-rh:' + permissao)(req, reply)
    return executarAcaoRh({ companyId: empresa(req), id: ids(req).id, usuarioId: req.idDoUsuario! }, entrada)
  })
  app.get('/:id/arquivos/:arquivoId', ler, async (req, reply) => {
    const { id, arquivoId } = ids(req)
    const registro = await clientePrisma.admissaoRhArquivo.findFirst({
      where: { companyId: empresa(req), admissaoId: id, id: arquivoId },
      select: { companyId: true, admissaoId: true, id: true, mimeType: true },
    })
    if (!registro) throw new ErroDaAplicacao('Anexo não encontrado.', 404)
    const extensao = registro.mimeType === 'application/pdf' ? 'pdf' : registro.mimeType === 'image/jpeg' ? 'jpg' : 'png'
    reply.header('Content-Disposition', 'attachment; filename="documento.' + extensao + '"')
    reply.header('Content-Security-Policy', "default-src 'none'; sandbox")
    return reply.type(registro.mimeType).send(await lerAnexo(registro))
  })
  app.get('/acessos', aprovarAcesso, (req) => listarAdmissoes(empresa(req), dados(pagina, req.query).pagina, true))
  app.get('/acessos/papeis', aprovarAcesso, async (req) => {
    empresa(req)
    return { papeis: await clientePrisma.role.findMany({
      where: { name: { not: 'admin' } }, select: { id: true, name: true, description: true }, orderBy: { name: 'asc' },
    }) }
  })
  app.post('/acessos/:id', { ...aprovarAcesso, bodyLimit: 4096 }, async (req, reply) => {
    await executarAcessoAdmissao({ companyId: empresa(req), id: ids(req).id, usuarioId: req.idDoUsuario! }, dados(acessoSchema, req.body))
    return reply.code(204).send()
  })

  app.get('/publico/convite', (req) => consultarConvite(token(req)))
  app.post('/publico/ficha', { bodyLimit: 8192 }, async (req, reply) => {
    await enviarAdmissao(token(req), dados(envioSchema, req.body))
    return reply.code(204).send()
  })
  app.post('/publico/arquivos', {
    bodyLimit: 7_010_000, onRequest: async (req) => { await consultarConvite(token(req)) },
  }, async (req, reply) => {
    const arquivo = await anexarAdmissao(token(req), dados(esquemaArquivoAdmissao, req.body))
    return reply.code(201).send(arquivo)
  })
  app.delete('/publico/arquivos/:id', async (req, reply) => {
    await apagarAnexoAdmissao(token(req), ids(req).id)
    return reply.code(204).send()
  })
}
