import type { FastifyInstance, FastifyRequest } from 'fastify'
import { Prisma } from '@prisma/client'
import { z } from 'zod'
import { clientePrisma } from '../../compartilhado/banco-dados/cliente-prisma.js'
import { ErroDaAplicacao } from '../../compartilhado/erros/ErroDaAplicacao.js'
import { registrarAuditoria } from '../../compartilhado/auditoria/registrar-auditoria.js'
import { middlewareDeAutenticacao } from '../../infraestrutura/autenticacao/middleware-de-autenticacao.js'
import { middlewareDeAutorizacao } from '../../infraestrutura/autenticacao/middleware-de-autorizacao.js'
import { middlewareEmpresaAtiva } from '../../infraestrutura/autenticacao/middleware-empresa-ativa.js'
import { feriadosNacionais } from '../../../frontend/lib/rh/feriados.js'

const decisao = z.enum(['folga', 'trabalha'])
const local = z.object({ data: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), nome: z.string().trim().min(2).max(120), tipo: z.enum(['estadual', 'municipal']) })
export const esquemaCalendario = z.object({
  decisoes: z.record(z.string(), decisao),
  locais: z.array(local).max(100),
})

function empresa(requisicao: FastifyRequest) {
  if (!requisicao.empresaAtivaId) throw new ErroDaAplicacao('Empresa ativa obrigatória', 400)
  return requisicao.empresaAtivaId
}

function anoDaRota(requisicao: FastifyRequest) {
  const ano = Number((requisicao.params as { ano?: string }).ano)
  if (!Number.isInteger(ano) || ano < 2000 || ano > 2100) throw new ErroDaAplicacao('Ano inválido', 400)
  return ano
}

function dataValida(data: string, ano: number) {
  const dt = new Date(`${data}T00:00:00Z`)
  return !Number.isNaN(dt.getTime()) && dt.toISOString().slice(0, 10) === data && data.startsWith(`${ano}-`)
}

export function validarCalendario(ano: number, entrada: z.infer<typeof esquemaCalendario>) {
  const datas = new Set(feriadosNacionais(ano).map((f) => f.data))
  for (const feriado of entrada.locais) {
    if (!dataValida(feriado.data, ano)) throw new ErroDaAplicacao('Data de feriado inválida', 400)
    if (datas.has(feriado.data)) throw new ErroDaAplicacao('Já existe um feriado nessa data', 400)
    datas.add(feriado.data)
  }
  for (const data of Object.keys(entrada.decisoes)) {
    if (!datas.has(data)) throw new ErroDaAplicacao('Decisão para data sem feriado', 400)
  }
}

export async function rotasFeriados(aplicacao: FastifyInstance) {
  const auth = [middlewareDeAutenticacao, middlewareEmpresaAtiva]
  aplicacao.get('/:ano', { preHandler: [...auth, middlewareDeAutorizacao('pessoas:view')] }, async (requisicao) => {
    const registro = await clientePrisma.calendarioFeriados.findUnique({ where: { companyId_ano: { companyId: empresa(requisicao), ano: anoDaRota(requisicao) } } })
    return { calendario: registro ? { decisoes: registro.decisoes, locais: registro.locais } : { decisoes: {}, locais: [] } }
  })
  aplicacao.put('/:ano', { preHandler: [...auth, middlewareDeAutorizacao('pessoas:edit')] }, async (requisicao) => {
    const companyId = empresa(requisicao)
    const ano = anoDaRota(requisicao)
    const resultado = esquemaCalendario.safeParse(requisicao.body)
    if (!resultado.success) throw new ErroDaAplicacao(resultado.error.issues[0]?.message ?? 'Calendário inválido', 400)
    validarCalendario(ano, resultado.data)
    const registro = await clientePrisma.calendarioFeriados.upsert({
      where: { companyId_ano: { companyId, ano } },
      create: { companyId, ano, decisoes: resultado.data.decisoes as Prisma.InputJsonValue, locais: resultado.data.locais as Prisma.InputJsonValue },
      update: { decisoes: resultado.data.decisoes as Prisma.InputJsonValue, locais: resultado.data.locais as Prisma.InputJsonValue },
    })
    await registrarAuditoria({ usuarioId: requisicao.idDoUsuario!, acao: 'salvar', entidade: 'CalendarioFeriados', entidadeId: registro.id,
      valoresDepois: { ano, feriadosLocais: resultado.data.locais.length } })
    return { calendario: { decisoes: registro.decisoes, locais: registro.locais } }
  })
}
