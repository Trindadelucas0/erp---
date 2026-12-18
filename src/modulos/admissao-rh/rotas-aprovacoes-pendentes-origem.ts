import type { FastifyInstance, FastifyRequest } from 'fastify'
import { z } from 'zod'
import { clientePrisma } from '../../compartilhado/banco-dados/cliente-prisma.js'
import { ErroDaAplicacao } from '../../compartilhado/erros/ErroDaAplicacao.js'
import { middlewareDeAutenticacao } from '../../infraestrutura/autenticacao/middleware-de-autenticacao.js'
import { middlewareEmpresaAtiva } from '../../infraestrutura/autenticacao/middleware-empresa-ativa.js'
import { middlewareSomenteAdmin } from '../../infraestrutura/autenticacao/middleware-somente-admin.js'
import { usuarioEhAdmin } from '../../compartilhado/paginas/registro-de-paginas.js'
import { repositorioDeUsuarios } from '../usuarios/repositorio-usuarios.js'
import { executarAcessoAdmissao } from './admissao-rh.js'

function empresa(req: FastifyRequest) {
  if (!req.empresaAtivaId) throw new ErroDaAplicacao('Selecione uma empresa ativa.', 400)
  return req.empresaAtivaId
}

export async function rotasAprovacoesPendentesOrigem(app: FastifyInstance) {
  const protegido = { preHandler: [middlewareDeAutenticacao, middlewareEmpresaAtiva, middlewareSomenteAdmin] }
  const resumo = { preHandler: [middlewareDeAutenticacao, middlewareEmpresaAtiva] }
  app.addHook('onRequest', async (_req, reply) => { reply.header('Cache-Control', 'private, no-store') })
  app.get('/resumo', resumo, async (req) => {
    const usuario = await repositorioDeUsuarios.buscarPorId(req.idDoUsuario!)
    if (!usuario || !usuarioEhAdmin(usuario.roles)) return { total: 0 }
    const total = await clientePrisma.admissaoRh.count({ where: { companyId: empresa(req), status: 'concluida', statusAcesso: 'pendente' } })
    return { total }
  })
  app.get('/', protegido, async (req) => {
    const companyId = empresa(req)
    const linhas = await clientePrisma.admissaoRh.findMany({
      where: { companyId, status: 'concluida', statusAcesso: 'pendente', funcionarioId: { not: null } },
      orderBy: { atualizadoEm: 'desc' }, take: 100,
      include: { cargo: { select: { nome: true } }, jornada: { select: { nome: true } },
        company: { select: { name: true } }, eventos: { orderBy: { criadoEm: 'desc' }, take: 1, select: { criadoEm: true, usuarioId: true } },
      },
    })
    return { aprovacoes: linhas.map((a) => ({
      funcionarioId: a.funcionarioId, nome: a.nome ?? '', cpf: a.cpf,
      cargo: a.cargo.nome, cargoAdministrador: false,
      jornada: a.jornada?.nome ?? '', jornadaResumo: '', salario: null, salarioOrigem: 'Consulte o cadastro do cargo.',
      dataAdmissao: a.dataAdmissao.toISOString().slice(0, 10), empresas: [a.company.name],
      observacao: '', observacoesAdmissao: '', solicitadoPor: a.eventos[0]?.usuarioId ?? 'RH',
      solicitadoEm: (a.eventos[0]?.criadoEm ?? a.atualizadoEm).toISOString(),
    })) }
  })
  app.get('/contratos', protegido, () => ({ contratos: [] }))
  app.post('/:funcionarioId/:acao', { ...protegido, bodyLimit: 1024 }, async (req) => {
    const params = z.object({ funcionarioId: z.string().uuid(), acao: z.enum(['aprovar', 'recusar']) }).safeParse(req.params)
    if (!params.success) throw new ErroDaAplicacao('Aprovação não encontrada.', 404)
    const companyId = empresa(req)
    const admissao = await clientePrisma.admissaoRh.findFirst({
      where: { companyId, funcionarioId: params.data.funcionarioId, status: 'concluida', statusAcesso: 'pendente' },
      select: { id: true, cargo: { select: { nome: true } } },
    })
    if (!admissao) throw new ErroDaAplicacao('Aprovação não encontrada nesta empresa.', 404)
    const identidade = { companyId, id: admissao.id, usuarioId: req.idDoUsuario! }
    if (params.data.acao === 'recusar') {
      const corpo = z.object({ motivo: z.string().trim().min(3).max(500) }).strict().safeParse(req.body)
      if (!corpo.success) throw new ErroDaAplicacao('Informe o motivo da recusa.', 400)
      await executarAcessoAdmissao(identidade, { acao: 'recusar', motivo: corpo.data.motivo })
      return { contrato: null }
    }
    const papeis = await clientePrisma.role.findMany({
      where: { name: { equals: admissao.cargo.nome, mode: 'insensitive' }, NOT: { name: 'admin' } },
      select: { id: true }, take: 2,
    })
    if (papeis.length !== 1) throw new ErroDaAplicacao('Configure um papel operacional com o mesmo nome do cargo antes de liberar o acesso.', 409)
    await executarAcessoAdmissao(identidade, { acao: 'liberar', roleId: papeis[0].id })
    return { contrato: { status: 'erro', erro: 'O envio do contrato de trabalho ainda não está conectado nesta versão.' } }
  })
}
