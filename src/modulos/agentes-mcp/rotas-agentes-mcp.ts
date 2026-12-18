import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import { z } from 'zod'
import { clientePrisma as db } from '../../compartilhado/banco-dados/cliente-prisma.js'
import { ErroDaAplicacao } from '../../compartilhado/erros/ErroDaAplicacao.js'
import { criptografarSenha } from '../../compartilhado/utilitarios/criptografia-senha.js'
import { middlewareDeAutenticacao } from '../../infraestrutura/autenticacao/middleware-de-autenticacao.js'
import { middlewareDeAutorizacao } from '../../infraestrutura/autenticacao/middleware-de-autorizacao.js'
import { middlewareEmpresaAtiva } from '../../infraestrutura/autenticacao/middleware-empresa-ativa.js'

const entrada = z.object({ nome: z.string().trim().min(2).max(40), roleId: z.string().uuid(), habilitado: z.boolean(), somenteConsulta: z.boolean() }).strict()
const PREFIXO = 'erpmcp_'
const bloqueados = new Set(['auth', 'users', 'roles', 'permissions', 'agente-claude', 'companies'])
const hash = (v: string) => createHash('sha256').update(v).digest('hex')

function empresa(req: FastifyRequest) {
  if (!req.empresaAtivaId) throw new ErroDaAplicacao('Empresa ativa obrigatória', 400)
  return req.empresaAtivaId
}

async function listar(companyId: string) {
  const agentes = await db.agenteMcp.findMany({ where: { companyId }, include: { role: { select: { id: true, name: true } } }, orderBy: { nome: 'asc' } })
  return { agentes: agentes.map(({ chaveHash, ...a }) => ({ ...a, temChave: !!chaveHash })) }
}

async function conferirPapel(roleId: string) {
  const papel = await db.role.findUnique({ where: { id: roleId }, select: { id: true } })
  if (!papel) throw new ErroDaAplicacao('Papel não encontrado', 404)
}

async function autenticarChave(req: FastifyRequest) {
  const bruto = String(req.headers.authorization ?? req.headers['x-api-key'] ?? '').replace(/^Bearer\s+/i, '')
  if (!bruto.startsWith(PREFIXO)) throw new ErroDaAplicacao('Chave de agente inválida', 401)
  const recebido = Buffer.from(hash(bruto), 'hex')
  const candidatos = await db.agenteMcp.findMany({ where: { habilitado: true, chaveHash: { not: null } }, include: { role: true, user: true } })
  const agente = candidatos.find((a) => {
    const gravado = Buffer.from(a.chaveHash ?? '', 'hex')
    return gravado.length === recebido.length && timingSafeEqual(gravado, recebido)
  })
  if (!agente || !agente.user.active) throw new ErroDaAplicacao('Chave de agente inválida, revogada ou desligada', 401)
  await db.agenteMcp.update({ where: { id: agente.id }, data: { ultimoUsoEm: new Date() } })
  return agente
}

export async function rotasAgentesMcp(app: FastifyInstance) {
  const admin = { preHandler: [middlewareDeAutenticacao, middlewareEmpresaAtiva, middlewareDeAutorizacao('configuracoes:edit')] }
  app.get('/', admin, (req) => listar(empresa(req)))
  app.post('/', { ...admin, bodyLimit: 2048 }, async (req, reply) => {
    const dados = entrada.parse(req.body)
    await conferirPapel(dados.roleId)
    const companyId = empresa(req)
    const id = randomUUID()
    const senha = await criptografarSenha(randomBytes(48).toString('base64url'))
    await db.$transaction(async (tx) => {
      const user = await tx.user.create({ data: { id, name: `Agente: ${dados.nome}`, email: `agente-${id}@erp.local`, password: senha, active: dados.habilitado } })
      await tx.userCompany.create({ data: { userId: user.id, companyId } })
      await tx.userRole.create({ data: { userId: user.id, roleId: dados.roleId } })
      await tx.agenteMcp.create({ data: { id, userId: user.id, companyId, ...dados } })
    })
    return reply.status(201).send(await listar(companyId))
  })
  app.put('/:id', { ...admin, bodyLimit: 2048 }, async (req) => {
    const id = z.string().uuid().parse((req.params as { id: string }).id)
    const dados = entrada.parse(req.body)
    await conferirPapel(dados.roleId)
    const companyId = empresa(req)
    const atual = await db.agenteMcp.findFirst({ where: { id, companyId } })
    if (!atual) throw new ErroDaAplicacao('Agente não encontrado', 404)
    await db.$transaction([
      db.agenteMcp.update({ where: { id }, data: dados }),
      db.user.update({ where: { id: atual.userId }, data: { name: `Agente: ${dados.nome}`, active: dados.habilitado, tokenVersion: { increment: 1 } } }),
      db.userRole.deleteMany({ where: { userId: atual.userId } }),
      db.userRole.create({ data: { userId: atual.userId, roleId: dados.roleId } }),
    ])
    return listar(companyId)
  })
  app.delete('/:id', admin, async (req) => {
    const id = z.string().uuid().parse((req.params as { id: string }).id)
    const companyId = empresa(req)
    const atual = await db.agenteMcp.findFirst({ where: { id, companyId } })
    if (!atual) throw new ErroDaAplicacao('Agente não encontrado', 404)
    await db.user.delete({ where: { id: atual.userId } })
    return listar(companyId)
  })
  app.post('/:id/chave', admin, async (req, reply) => {
    const id = z.string().uuid().parse((req.params as { id: string }).id)
    const companyId = empresa(req)
    const chave = PREFIXO + randomBytes(32).toString('base64url')
    const alterado = await db.agenteMcp.updateMany({ where: { id, companyId }, data: { chaveHash: hash(chave), chaveFinal: chave.slice(-4), chaveCriadaEm: new Date() } })
    if (!alterado.count) throw new ErroDaAplicacao('Agente não encontrado', 404)
    return reply.status(201).send({ ...(await listar(companyId)), chave, agenteId: id })
  })
  app.delete('/:id/chave', admin, async (req) => {
    const id = z.string().uuid().parse((req.params as { id: string }).id)
    const companyId = empresa(req)
    const alterado = await db.agenteMcp.updateMany({ where: { id, companyId }, data: { chaveHash: null, chaveFinal: null, chaveCriadaEm: null } })
    if (!alterado.count) throw new ErroDaAplicacao('Agente não encontrado', 404)
    return listar(companyId)
  })

  app.post('/mcp-http', { bodyLimit: 65536 }, async (req, reply) => {
    const agente = await autenticarChave(req)
    const rpc = z.object({ jsonrpc: z.literal('2.0'), id: z.union([z.string(), z.number(), z.null()]).optional(), method: z.string(), params: z.any().optional() }).parse(req.body)
    const resposta = (result: unknown) => reply.send({ jsonrpc: '2.0', id: rpc.id ?? null, result })
    if (rpc.method === 'initialize') return resposta({ protocolVersion: '2025-03-26', capabilities: { tools: {} }, serverInfo: { name: 'erp-main2', version: '1.51.0' } })
    if (rpc.method === 'tools/list') return resposta({ tools: [
      { name: 'erp_guia', description: 'Explica o acesso do agente ao ERP', inputSchema: { type: 'object', properties: {} } },
      { name: 'erp_consultar', description: 'Consulta uma rota GET autorizada do ERP', inputSchema: { type: 'object', required: ['caminho'], properties: { caminho: { type: 'string' } } } },
      { name: 'erp_executar', description: 'Executa uma rota autorizada do ERP', inputSchema: { type: 'object', required: ['metodo','caminho'], properties: { metodo: { type: 'string' }, caminho: { type: 'string' }, corpo: {} } } },
    ] })
    if (rpc.method !== 'tools/call') throw new ErroDaAplicacao('Método MCP não suportado', 404)
    const chamada = z.object({ name: z.string(), arguments: z.record(z.any()).default({}) }).parse(rpc.params)
    if (chamada.name === 'erp_guia') return resposta({ content: [{ type: 'text', text: 'O agente usa o Papel configurado, respeita empresa, permissões e auditoria. Consulte antes de gravar.' }] })
    const caminho = String(chamada.arguments.caminho ?? '').replace(/^\/+/, '')
    const primeiro = caminho.split('/')[0]
    if (!caminho || bloqueados.has(primeiro) || caminho.includes('senha') || caminho.includes('reauth')) throw new ErroDaAplicacao('Rota proibida para agentes', 403)
    const metodo = chamada.name === 'erp_consultar' ? 'GET' : String(chamada.arguments.metodo ?? 'GET').toUpperCase()
    if (agente.somenteConsulta && metodo !== 'GET') throw new ErroDaAplicacao('Agente configurado somente para consulta', 403)
    const token = app.jwt.sign({ idDoUsuario: agente.userId, tokenVersion: agente.user.tokenVersion }, { expiresIn: '5m' })
    const injetada = await app.inject({ method: metodo as any, url: '/' + caminho, headers: { authorization: `Bearer ${token}`, 'x-company-id': agente.companyId }, payload: chamada.arguments.corpo })
    const texto = injetada.body
    return resposta({ content: [{ type: 'text', text: texto }], isError: injetada.statusCode >= 400 })
  })
}
