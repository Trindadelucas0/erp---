import { randomUUID } from 'node:crypto'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import { Prisma } from '@prisma/client'
import { z } from 'zod'
import { clientePrisma } from '../../compartilhado/banco-dados/cliente-prisma.js'
import { ErroDaAplicacao } from '../../compartilhado/erros/ErroDaAplicacao.js'
import { middlewareDeAutenticacao } from '../../infraestrutura/autenticacao/middleware-de-autenticacao.js'
import { middlewareDeAutorizacao } from '../../infraestrutura/autenticacao/middleware-de-autorizacao.js'
import { middlewareEmpresaAtiva } from '../../infraestrutura/autenticacao/middleware-empresa-ativa.js'
import { registrarTrajeto, salvarTeto } from './vale-transporte.js'

const aprovarSchema = z.object({
  optaValeTransporte: z.boolean(),
  trechos: z.array(z.object({ linhaId: z.string().uuid(), vezesPorDia: z.number().int().min(1).max(8) }).strict()).max(12),
  motivo: z.string().trim().max(300).default(''),
}).strict()
const tetoSchema = z.object({ tetoDia: z.number().finite().positive().max(10_000).nullable() }).strict()
const paramsSchema = z.object({ id: z.string().uuid() })

function identidade(req: FastifyRequest) {
  if (!req.empresaAtivaId) throw new ErroDaAplicacao('Selecione a empresa ativa.', 400)
  return { companyId: req.empresaAtivaId, usuarioId: req.idDoUsuario! }
}

export async function rotasValeTransporteOrigem(app: FastifyInstance) {
  const auth = [middlewareDeAutenticacao, middlewareEmpresaAtiva]
  const ler = { preHandler: [...auth, middlewareDeAutorizacao('beneficios-rh:view')] }
  const editar = { preHandler: [...auth, middlewareDeAutorizacao('beneficios-rh:edit')], bodyLimit: 4096 }
  const aprovar = { preHandler: [...auth, middlewareDeAutorizacao('beneficios-rh:approve')], bodyLimit: 4096 }
  app.addHook('onRequest', async (_req, reply) => { reply.header('Cache-Control', 'private, no-store') })

  app.get('/', ler, async (req) => {
    const { companyId } = identidade(req)
    const [linhasDb, config, funcionarios] = await clientePrisma.$transaction([
      clientePrisma.linhaTransporteRh.findMany({ where: { companyId }, orderBy: [{ ativa: 'desc' }, { nome: 'asc' }] }),
      clientePrisma.valeTransporteConfig.findUnique({ where: { companyId } }),
      clientePrisma.funcionario.findMany({ where: { companyId, ativo: true }, orderBy: { pessoa: { nome: 'asc' } },
        select: { id: true, pessoa: { select: { nome: true } }, cargo: { select: { nome: true } },
          registrosValeTransporte: { orderBy: [{ criadoEm: 'desc' }, { id: 'desc' }], take: 50,
            select: { id: true, tipo: true, opta: true, motivo: true, usuarioId: true, criadoEm: true, declaracaoId: true,
              trechos: { select: { linhaId: true, repeticoes: true } } } },
        } }),
    ], { isolationLevel: 'RepeatableRead' })
    const linhas = linhasDb.map((linha) => ({ id: linha.id, nome: linha.nome, tipo: linha.tipo,
      tarifa: linha.tarifa.toNumber(), ativa: linha.ativa }))
    const tarifa = new Map(linhas.map((linha) => [linha.id, linha.tarifa]))
    const usuarios = await clientePrisma.user.findMany({ where: { id: { in: [...new Set(funcionarios.flatMap((f) => f.registrosValeTransporte.map((r) => r.usuarioId)))] } },
      select: { id: true, name: true } })
    const nomeUsuario = new Map(usuarios.map((u) => [u.id, u.name]))
    const representarTrechos = (registro: (typeof funcionarios)[number]['registrosValeTransporte'][number] | undefined) =>
      registro?.trechos.map((t) => ({ linhaId: t.linhaId, vezesPorDia: t.repeticoes })) ?? []
    const custo = (trechos: { linhaId: string; vezesPorDia: number }[]) =>
      Math.round(trechos.reduce((s, t) => s + (tarifa.get(t.linhaId) ?? 0) * t.vezesPorDia, 0) * 100) / 100
    return { linhas, config: { tetoDia: config?.tetoDia?.toNumber() ?? null },
      funcionarios: funcionarios.map((f) => {
        const declaracao = f.registrosValeTransporte.find((r) => r.tipo === 'declaracao')
        const aprovacao = f.registrosValeTransporte.find((r) => r.tipo === 'aprovacao')
        const pendente = !!declaracao && (!aprovacao || (aprovacao.declaracaoId !== declaracao.id && declaracao.criadoEm > aprovacao.criadoEm))
        const declarado = representarTrechos(declaracao)
        const aprovado = aprovacao ? representarTrechos(aprovacao) : null
        const opta = pendente ? declaracao.opta : (aprovacao?.opta ?? declaracao?.opta ?? false)
        const situacao = pendente ? 'aguardando' : aprovacao ? (aprovacao.opta ? 'aprovado' : 'nao_usa') : 'sem_trajeto'
        return { id: f.id, nome: f.pessoa.nome, cargo: f.cargo.nome, optaValeTransporte: opta, situacao,
          declarado, declaradoEm: declaracao?.criadoEm.toISOString() ?? null,
          aprovado, aprovadoEm: aprovacao?.criadoEm.toISOString() ?? null,
          aprovadoPor: aprovacao ? (nomeUsuario.get(aprovacao.usuarioId) ?? 'Usuário removido') : null,
          motivoAjuste: aprovacao?.motivo ?? '', custoDeclarado: custo(declarado),
          custoAprovado: aprovado ? custo(aprovado) : null,
          historico: f.registrosValeTransporte.slice().reverse().map((registro) => ({
            em: registro.criadoEm.toISOString(), por: nomeUsuario.get(registro.usuarioId) ?? 'Usuário removido',
            texto: registro.tipo === 'declaracao' ? 'Trajeto declarado' : registro.opta ? 'Trajeto aprovado' : 'Vale-transporte recusado',
          })),
        }
      }) }
  })

  app.put('/config', editar, async (req) => {
    const entrada = tetoSchema.safeParse(req.body)
    if (!entrada.success) throw new ErroDaAplicacao('Teto do vale-transporte inválido.', 400)
    await salvarTeto(identidade(req).companyId,
      entrada.data.tetoDia == null ? null : new Prisma.Decimal(entrada.data.tetoDia.toFixed(2)))
    return { config: entrada.data }
  })

  app.post('/:id/aprovar', aprovar, async (req) => {
    const params = paramsSchema.safeParse(req.params)
    const entrada = aprovarSchema.safeParse(req.body)
    if (!params.success || !entrada.success) throw new ErroDaAplicacao('Confira o trajeto do vale-transporte.', 400)
    const contexto = identidade(req)
    const declaracao = await clientePrisma.valeTransporteRegistro.findFirst({ where: {
      companyId: contexto.companyId, funcionarioId: params.data.id, tipo: 'declaracao',
    }, orderBy: [{ criadoEm: 'desc' }, { id: 'desc' }], select: { id: true } })
    const trechos = entrada.data.optaValeTransporte ? entrada.data.trechos : []
    if (entrada.data.optaValeTransporte && (!trechos.length || new Set(trechos.map((t) => t.linhaId)).size !== trechos.length)) {
      throw new ErroDaAplicacao('Confira as linhas do trajeto.', 400)
    }
    await registrarTrajeto(contexto, {
      opta: entrada.data.optaValeTransporte,
      trechos: trechos.map((t) => ({ linhaId: t.linhaId, repeticoes: t.vezesPorDia })),
      motivo: entrada.data.motivo, operacaoId: randomUUID(), declaracaoId: declaracao?.id ?? null,
    }, params.data.id)
    return { ok: true }
  })
}
