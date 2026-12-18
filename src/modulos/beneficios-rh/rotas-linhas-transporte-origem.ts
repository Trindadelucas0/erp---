import type { FastifyInstance, FastifyRequest } from 'fastify'
import { Prisma } from '@prisma/client'
import { z } from 'zod'
import { clientePrisma } from '../../compartilhado/banco-dados/cliente-prisma.js'
import { ErroDaAplicacao } from '../../compartilhado/erros/ErroDaAplicacao.js'
import { middlewareDeAutenticacao } from '../../infraestrutura/autenticacao/middleware-de-autenticacao.js'
import { middlewareDeAutorizacao } from '../../infraestrutura/autenticacao/middleware-de-autorizacao.js'
import { middlewareEmpresaAtiva } from '../../infraestrutura/autenticacao/middleware-empresa-ativa.js'
import { consultarLinhas, linhaEsquema, salvarLinha } from './vale-transporte.js'

const idSchema = z.object({ id: z.string().uuid() })
const entradaSchema = z.object({
  nome: z.string().trim().min(2).max(180),
  tipo: z.enum(['onibus', 'metro', 'brt', 'trem', 'outro']),
  tarifa: z.coerce.number().finite().positive().max(100),
  ativa: z.boolean(),
}).strict()

function empresa(req: FastifyRequest) {
  if (!req.empresaAtivaId) throw new ErroDaAplicacao('Selecione a empresa ativa.', 400)
  return req.empresaAtivaId
}

function entrada(body: unknown) {
  const lida = entradaSchema.safeParse(body)
  if (!lida.success) throw new ErroDaAplicacao('Confira os dados da linha de transporte.', 400)
  const validada = linhaEsquema.safeParse({ ...lida.data, tarifa: lida.data.tarifa.toFixed(2) })
  if (!validada.success) throw new ErroDaAplicacao('Confira os dados da linha de transporte.', 400)
  return validada.data
}

function parametroId(params: unknown) {
  const lido = idSchema.safeParse(params)
  if (!lido.success) throw new ErroDaAplicacao('Linha não encontrada.', 404)
  return lido.data.id
}

function representar(linha: { id: string; nome: string; tipo: string; tarifa: { toNumber(): number }; ativa: boolean }) {
  return { id: linha.id, nome: linha.nome, tipo: linha.tipo, tarifa: linha.tarifa.toNumber(), ativa: linha.ativa }
}

export async function rotasLinhasTransporteDaOrigem(app: FastifyInstance) {
  const auth = [middlewareDeAutenticacao, middlewareEmpresaAtiva]
  const ler = { preHandler: [...auth, middlewareDeAutorizacao('beneficios-rh:view')] }
  const editar = { preHandler: [...auth, middlewareDeAutorizacao('beneficios-rh:edit')], bodyLimit: 4096 }
  app.get('/', ler, async (req, reply) => {
    const companyId = empresa(req)
    const [linhas, config] = await Promise.all([
      consultarLinhas(companyId, '', true),
      clientePrisma.valeTransporteConfig.findUnique({ where: { companyId }, select: { tetoDia: true } }),
    ])
    return reply.header('Cache-Control', 'private, no-store').send({ linhas: linhas.map(representar), tetoDia: config?.tetoDia?.toNumber() ?? null })
  })
  app.post('/', editar, async (req, reply) => {
    const linha = await salvarLinha(empresa(req), entrada(req.body))
    return reply.code(201).send({ linha: representar(linha!) })
  })
  app.put('/:id', editar, async (req) => {
    const id = parametroId(req.params)
    const companyId = empresa(req)
    await salvarLinha(companyId, entrada(req.body), id)
    const linha = await clientePrisma.linhaTransporteRh.findFirst({ where: { id, companyId } })
    return { linha: representar(linha!) }
  })
  app.delete('/:id', editar, async (req) => {
    const id = parametroId(req.params)
    const companyId = empresa(req)
    const linha = await clientePrisma.linhaTransporteRh.findFirst({ where: { id, companyId }, select: { id: true } })
    if (!linha) throw new ErroDaAplicacao('Linha não encontrada.', 404)
    const emUso = await clientePrisma.valeTransporteTrecho.findFirst({ where: { linhaId: id, companyId }, select: { linhaId: true } })
    if (emUso) throw new ErroDaAplicacao('Esta linha está em uso. Marque como inativa em vez de excluir.', 409)
    try {
      await clientePrisma.linhaTransporteRh.deleteMany({ where: { id, companyId } })
    } catch (erro) {
      if (erro instanceof Prisma.PrismaClientKnownRequestError && erro.code === 'P2003') {
        throw new ErroDaAplicacao('Esta linha está em uso. Marque como inativa em vez de excluir.', 409)
      }
      throw erro
    }
    return { ok: true }
  })
}
