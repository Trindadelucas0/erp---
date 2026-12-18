import type { FastifyInstance, FastifyRequest } from 'fastify'
import { z } from 'zod'
import { clientePrisma } from '../../compartilhado/banco-dados/cliente-prisma.js'
import { ErroDaAplicacao } from '../../compartilhado/erros/ErroDaAplicacao.js'
import { middlewareDeAutenticacao } from '../../infraestrutura/autenticacao/middleware-de-autenticacao.js'
import { middlewareEmpresaAtiva } from '../../infraestrutura/autenticacao/middleware-empresa-ativa.js'
import { comprovantePonto, meusComprovantes } from './ponto.js'

function identidade(req: FastifyRequest) {
  if (!req.empresaAtivaId) throw new ErroDaAplicacao('Selecione uma empresa ativa.', 400)
  return { companyId: req.empresaAtivaId, usuarioId: req.idDoUsuario! }
}

function paraTela(m: Awaited<ReturnType<typeof comprovantePonto>>) {
  return {
    titulo: 'Comprovante de registro de ponto do trabalhador',
    nsr: m.numero, data: m.dia.toISOString().slice(0, 10), hora: m.hora,
    metodo: 'sessao', metodoRotulo: 'Usuário logado', duplicada: false,
    empregadorRazao: m.empregador, empregadorDocumento: m.documentoEmpregador,
    local: '', numeroInpi: '', nome: m.empregado, cpf: m.documentoEmpregado,
    hash: m.resumo,
  }
}

export async function rotasMeuPontoOrigem(app: FastifyInstance) {
  const protegido = { preHandler: [middlewareDeAutenticacao, middlewareEmpresaAtiva] }
  app.addHook('onRequest', async (_req, reply) => { reply.header('Cache-Control', 'private, no-store') })
  app.get('/', protegido, async (req) => {
    const { companyId, usuarioId } = identidade(req)
    const vinculo = await clientePrisma.funcionarioAcesso.findUnique({
      where: { userId_companyId: { userId: usuarioId, companyId } },
      select: { funcionario: { select: { id: true, pessoa: { select: { nome: true } } } } },
    })
    if (!vinculo) return { funcionario: null, batidas: [] }
    const hoje = new Date(new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' }) + 'T00:00:00Z')
    const marcacoes = await clientePrisma.pontoMarcacao.findMany({
      where: { companyId, funcionarioId: vinculo.funcionario.id, dia: hoje },
      select: { hora: true }, orderBy: { numero: 'asc' },
    })
    return { funcionario: { id: vinculo.funcionario.id, nome: vinculo.funcionario.pessoa.nome }, batidas: marcacoes.map((m) => m.hora) }
  })
  app.get('/comprovantes', protegido, async (req) => {
    const contexto = identidade(req)
    const primeira = await meusComprovantes(contexto, 1)
    const demais = await Promise.all(Array.from({ length: Math.max(0, Math.min(6, Math.ceil(primeira.total / 30) - 1)) }, (_, i) => meusComprovantes(contexto, i + 2)))
    const lista = [primeira, ...demais].flatMap((pagina) => pagina.lista).slice(0, 200)
    return { comprovantes: lista.map((m) => ({ nsr: m.numero, data: m.dia.toISOString().slice(0, 10), hora: m.hora, metodo: 'Usuário logado', duplicada: false })) }
  })
  app.get('/comprovantes/:numero', protegido, async (req) => {
    const parsed = z.object({ numero: z.coerce.number().int().positive() }).safeParse(req.params)
    if (!parsed.success) throw new ErroDaAplicacao('Comprovante não encontrado.', 404)
    return { comprovante: paraTela(await comprovantePonto(identidade(req), parsed.data.numero, false)) }
  })
}
