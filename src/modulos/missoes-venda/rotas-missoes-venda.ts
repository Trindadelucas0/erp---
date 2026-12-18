import type { FastifyInstance, FastifyRequest } from 'fastify'
import { z } from 'zod'
import { ErroDaAplicacao } from '../../compartilhado/erros/ErroDaAplicacao.js'
import { middlewareDeAutenticacao } from '../../infraestrutura/autenticacao/middleware-de-autenticacao.js'
import { middlewareDeAutorizacao, middlewareDeAutorizacaoQualquer } from '../../infraestrutura/autenticacao/middleware-de-autorizacao.js'
import { middlewareEmpresaAtiva } from '../../infraestrutura/autenticacao/middleware-empresa-ativa.js'
import { repositorioDePermissoes } from '../permissoes/repositorio-permissoes.js'
import { Prisma } from '@prisma/client'
import { clientePrisma } from '../../compartilhado/banco-dados/cliente-prisma.js'
import { assumirLote, buscarConvocacao, detalharMissao, esquemaAcaoMissao, esquemaLoteSeparacao, executarAcaoMissao, indicadoresMissoes, listarMissoes, responderConvocacao } from './missoes-venda.js'

const numeroPagina = z.coerce.number().int().min(1).max(100_000).default(1)
const parametros = z.object({ id: z.string().uuid() })

function empresa(req: FastifyRequest) {
  if (!req.empresaAtivaId) throw new ErroDaAplicacao('Selecione uma empresa ativa.', 400)
  return req.empresaAtivaId
}

function identidade(req: FastifyRequest) {
  const dados = parametros.safeParse(req.params)
  if (!dados.success) throw new ErroDaAplicacao('Venda não encontrada.', 404)
  return { companyId: empresa(req), vendaId: dados.data.id, usuarioId: req.idDoUsuario! }
}

export async function rotasMissoesVenda(app: FastifyInstance) {
  const auth = [middlewareDeAutenticacao, middlewareEmpresaAtiva]
  const podeSupervisionar = (req: FastifyRequest) =>
    repositorioDePermissoes.usuarioPossuiPermissao(req.idDoUsuario!, 'missoes:edit')
  const convocar = { preHandler: [...auth, middlewareDeAutorizacaoQualquer('missoes:view', 'missoes:edit')], bodyLimit: 1024 }
  app.get('/minha', convocar, async (req, reply) => {
    reply.header('Cache-Control', 'private, no-store')
    const companyId = empresa(req)
    const tarefa = await clientePrisma.requisicaoWms.findFirst({
      where: { companyId, responsavelId: req.idDoUsuario!, status: { in: ['atribuida', 'em_execucao', 'pausada'] } },
      orderBy: [{ prioridade: 'asc' }, { createdAt: 'asc' }],
      include: { produto: { select: { nomeVenda: true, sku: true } }, origemEndereco: { select: { codigoCompleto: true } }, destinoEndereco: { select: { codigoCompleto: true } } },
    })
    const disponibilidade = await clientePrisma.disponibilidadeLogistica.findUnique({ where: { companyId_usuarioId: { companyId, usuarioId: req.idDoUsuario! } } })
    return { tarefa, disponibilidade }
  })
  app.post('/disponibilidade', convocar, async (req) => {
    const entrada = z.object({ disponivel: z.boolean(), atividadeAtual: z.string().trim().max(40).nullable().optional() }).strict().safeParse(req.body)
    if (!entrada.success) throw new ErroDaAplicacao('Disponibilidade inválida.', 400)
    const companyId = empresa(req)
    const ativa = await clientePrisma.requisicaoWms.count({ where: { companyId, responsavelId: req.idDoUsuario!, status: { in: ['atribuida', 'em_execucao', 'pausada'] } } })
    if (entrada.data.disponivel && ativa) throw new ErroDaAplicacao('Conclua ou pause corretamente a tarefa atual antes de ficar disponível.', 409)
    return clientePrisma.disponibilidadeLogistica.upsert({
      where: { companyId_usuarioId: { companyId, usuarioId: req.idDoUsuario! } },
      create: { companyId, usuarioId: req.idDoUsuario!, ...entrada.data }, update: entrada.data,
    })
  })
  app.post('/chamado', convocar, async (req) => {
    const companyId = empresa(req); const usuarioId = req.idDoUsuario!
    return clientePrisma.$transaction(async (tx) => {
      const ativa = await tx.requisicaoWms.findFirst({ where: { companyId, responsavelId: usuarioId, status: { in: ['atribuida', 'em_execucao', 'pausada'] } } })
      if (ativa) return { tarefa: ativa, reutilizada: true }
      const [candidata] = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT id FROM "RequisicaoWms" WHERE "companyId" = ${companyId}
          AND status IN ('disponivel', 'pendente') AND "responsavelId" IS NULL
        ORDER BY prioridade ASC, "createdAt" ASC FOR UPDATE SKIP LOCKED LIMIT 1
      `
      if (!candidata) return { tarefa: null }
      const tarefa = await tx.requisicaoWms.update({ where: { id: candidata.id }, data: { responsavelId: usuarioId, status: 'atribuida' } })
      await tx.disponibilidadeLogistica.upsert({ where: { companyId_usuarioId: { companyId, usuarioId } }, create: { companyId, usuarioId, disponivel: false, recursoAtualId: tarefa.id, atividadeAtual: tarefa.tipoOperacao }, update: { disponivel: false, recursoAtualId: tarefa.id, atividadeAtual: tarefa.tipoOperacao } })
      return { tarefa, reutilizada: false }
    }, { isolationLevel: 'Serializable' })
  })
  app.post('/interrupcao/atender', convocar, async (req) => {
    const companyId = empresa(req); const usuarioId = req.idDoUsuario!
    const disponibilidade = await clientePrisma.disponibilidadeLogistica.findUnique({ where: { companyId_usuarioId: { companyId, usuarioId } } })
    if (!disponibilidade?.interrupcao) throw new ErroDaAplicacao('Não há interrupção crítica pendente.', 409)
    return clientePrisma.disponibilidadeLogistica.update({ where: { companyId_usuarioId: { companyId, usuarioId } }, data: { interrupcao: Prisma.DbNull } })
  })
  app.post('/missao/lotes', convocar, (req, reply) => {
    const entrada = esquemaLoteSeparacao.safeParse(req.body)
    if (!entrada.success) throw new ErroDaAplicacao('Selecione de dois a cinco pedidos diferentes.', 400)
    reply.header('Cache-Control', 'private, no-store')
    return assumirLote(empresa(req), req.idDoUsuario!, entrada.data)
  })
  app.post('/missao/convocacoes', convocar, (req, reply) => {
    const dados = z.object({ agrupar: z.boolean().default(false) }).strict().safeParse(req.body ?? {})
    if (!dados.success) throw new ErroDaAplicacao('Preferência de convocação inválida.', 400)
    reply.header('Cache-Control', 'private, no-store')
    return buscarConvocacao(empresa(req), req.idDoUsuario!, dados.data.agrupar)
  })
  app.post('/missao/convocacoes/:id', convocar, (req) => {
    const id = parametros.safeParse(req.params)
    const entrada = z.object({ aceitar: z.boolean() }).strict().safeParse(req.body)
    if (!id.success || !entrada.success) throw new ErroDaAplicacao('Confira a resposta à convocação.', 400)
    return responderConvocacao(empresa(req), req.idDoUsuario!, id.data.id, entrada.data.aceitar)
  })
  for (const contexto of ['missao', 'conferencia'] as const) {
    const permissao = contexto === 'missao'
      ? middlewareDeAutorizacaoQualquer('missoes:view', 'missoes:edit')
      : middlewareDeAutorizacao('conferencia-wms:view')
    const protegido = { preHandler: [...auth, permissao] }
    app.get('/' + contexto, protegido, async (req, reply) => {
      const query = z.object({ pagina: numeroPagina }).safeParse(req.query)
      if (!query.success) throw new ErroDaAplicacao('Página inválida.', 400)
      reply.header('Cache-Control', 'no-store')
      return listarMissoes(empresa(req), req.idDoUsuario!, contexto, query.data.pagina, contexto === 'missao' && await podeSupervisionar(req))
    })
    app.get('/' + contexto + '/:id', protegido, async (req, reply) => {
      reply.header('Cache-Control', 'no-store')
      return detalharMissao(identidade(req), contexto, contexto === 'missao' && await podeSupervisionar(req))
    })
    app.post('/' + contexto + '/:id', { ...protegido, bodyLimit: 2048 }, async (req, reply) => {
      const entrada = esquemaAcaoMissao.safeParse(req.body)
      if (!entrada.success) throw new ErroDaAplicacao('Confira os dados da ação.', 400)
      const conferencia = ['iniciar-conferencia', 'conferir', 'concluir-conferencia', 'recontar-conferencia'].includes(entrada.data.acao)
      if (conferencia !== (contexto === 'conferencia')) throw new ErroDaAplicacao('Ação indisponível nesta fila.', 400)
      const supervisor = entrada.data.acao === 'reabrir' && await podeSupervisionar(req)
      await executarAcaoMissao(identidade(req), entrada.data, supervisor)
      return reply.code(204).send()
    })
  }
  app.get('/indicadores', { preHandler: [...auth, middlewareDeAutorizacao('indicadores-wms:view')] }, (req, reply) => {
    const query = z.object({ dias: z.coerce.number().int().min(1).max(90).default(7) }).safeParse(req.query)
    if (!query.success) throw new ErroDaAplicacao('Período inválido.', 400)
    reply.header('Cache-Control', 'no-store')
    return indicadoresMissoes(empresa(req), query.data.dias)
  })
}
