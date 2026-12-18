import { z } from 'zod'
import type { Prisma } from '@prisma/client'
import { clientePrisma } from '../../compartilhado/banco-dados/cliente-prisma.js'
import { ErroDaAplicacao } from '../../compartilhado/erros/ErroDaAplicacao.js'
import { datasDeFolga, feriadosDoAno, type CalendarioAno } from '../../../frontend/lib/rh/feriados.js'

type Db = Prisma.TransactionClient
type Identidade = { companyId: string; usuarioId: string }
const conflito = (mensagem: string) => new ErroDaAplicacao(mensagem, 409)
const falta = () => new ErroDaAplicacao('Funcionário ou período de férias não encontrado.', 404)
const deltaDia = 86400000
const dia = (data: string) => new Date(data + 'T00:00:00Z')
const iso = (data: Date) => data.toISOString().slice(0, 10)
const somarDias = (data: Date, dias: number) => new Date(data.getTime() + dias * deltaDia)
const hojeLocal = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' })
const diaEsquema = z.string().regex(/^20\d{2}-\d{2}-\d{2}$/).refine((valor) =>
  Number.isFinite(dia(valor).getTime()) && iso(dia(valor)) === valor)
const observacao = z.string().trim().min(3).max(300)
export const periodoFeriasEsquema = z.object({ inicio: diaEsquema, faltas: z.number().int().min(0).max(366), observacao }).strict()
export const programacaoFeriasEsquema = z.object({
  periodoId: z.string().uuid(), inicio: diaEsquema, dias: z.number().int().min(5).max(30),
  abonoDias: z.number().int().min(0).max(10), descansoSemanal: z.number().int().min(0).max(6),
  concordancia: z.boolean(), avisoEm: diaEsquema.nullable(), observacao: z.string().trim().max(300),
  operacaoId: z.string().uuid(),
}).strict()
export const cancelarFeriasEsquema = z.object({ motivo: observacao }).strict()

function aniversario(origem: Date, anos: number) {
  const ano = origem.getUTCFullYear() + anos
  const mes = origem.getUTCMonth()
  const maximo = new Date(Date.UTC(ano, mes + 1, 0)).getUTCDate()
  return new Date(Date.UTC(ano, mes, Math.min(maximo, origem.getUTCDate())))
}

export function periodosDoContrato(admissao: string, ultimoDia: string) {
  const primeiroDia = dia(admissao)
  if (!Number.isFinite(primeiroDia.getTime())) return []
  const periodos = []
  for (let anos = 0; anos < 75; anos++) {
    const inicio = aniversario(primeiroDia, anos)
    if (iso(inicio) > ultimoDia) break
    const fim = somarDias(aniversario(primeiroDia, anos + 1), -1)
    const limite = somarDias(aniversario(primeiroDia, anos + 2), -1)
    periodos.push({ inicio, fim, limite })
  }
  return periodos.reverse()
}

export function diasDireitoFerias(faltas: number) {
  if (faltas <= 5) return 30
  if (faltas <= 14) return 24
  if (faltas <= 23) return 18
  if (faltas <= 32) return 12
  return 0
}

type Parte = { dias: number; abonoDias: number; concordancia: boolean }
export function validarFracionamento(direito: number, partes: Parte[]) {
  if (partes.length > 3) throw conflito('O período já tem três partes programadas.')
  const abono = partes.reduce((soma, parte) => soma + parte.abonoDias, 0)
  if (abono > Math.floor(direito / 3)) throw conflito('O abono ultrapassa um terço do direito confirmado.')
  const usado = partes.reduce((soma, parte) => soma + parte.dias, abono)
  const restante = direito - usado
  if (restante < 0) throw conflito('A programação ultrapassa o saldo do período.')
  if (restante > 0 && (restante < 5 || partes.length === 3)) throw conflito('Esta divisão deixa um saldo que não cabe nas partes restantes.')
  const fracionado = partes.length > 1 || restante > 0
  if (fracionado && !partes.every((parte) => parte.concordancia)) throw conflito('Confirme a concordância para o fracionamento.')
  if (fracionado && restante < 14 && !partes.some((parte) => parte.dias >= 14)) {
    throw conflito('Reserve pelo menos 14 dias para uma das partes.')
  }
}

async function travarFuncionario(tx: Db, companyId: string, funcionarioId: string) {
  const [f] = await tx.$queryRaw<{ id: string; ativo: boolean; dataAdmissao: string; dataDesligamento: string | null }[]>`
    SELECT id, ativo, "dataAdmissao", "dataDesligamento" FROM "Funcionario"
    WHERE "companyId" = ${companyId} AND id = ${funcionarioId} FOR UPDATE
  `
  if (!f) throw falta()
  return f
}

const selecaoPrograma = {
  id: true, inicio: true, fim: true, dias: true, abonoDias: true, avisoEm: true, observacao: true,
  canceladoEm: true, motivoCancelamento: true,
} satisfies Prisma.FeriasProgramacaoSelect

export async function consultarFerias(companyId: string, funcionarioId: string) {
  const f = await clientePrisma.funcionario.findFirst({ where: { companyId, id: funcionarioId }, select: {
    dataAdmissao: true, dataDesligamento: true, ativo: true, pessoa: { select: { nome: true } },
    periodosFerias: { include: { programacoes: { select: selecaoPrograma, orderBy: { inicio: 'asc' } } } },
  } })
  if (!f) throw falta()
  const hoje = hojeLocal()
  const limite = f.dataDesligamento && f.dataDesligamento < hoje ? f.dataDesligamento : hoje
  const registrados = new Map(f.periodosFerias.map((periodo) => [iso(periodo.inicio), periodo]))
  return {
    nome: f.pessoa.nome, ativo: f.ativo && (!f.dataDesligamento || f.dataDesligamento >= hoje), hoje,
    periodos: periodosDoContrato(f.dataAdmissao, limite).map((previsto) => {
      const confirmado = registrados.get(iso(previsto.inicio))
      const direito = confirmado ? diasDireitoFerias(confirmado.faltas) : null
      const programacoes = confirmado?.programacoes ?? []
      const usados = programacoes.filter((p) => !p.canceladoEm).reduce((s, p) => s + p.dias + p.abonoDias, 0)
      return {
        inicio: iso(previsto.inicio), fim: iso(previsto.fim), limite: iso(previsto.limite),
        id: confirmado?.id ?? null, faltas: confirmado?.faltas ?? null, observacao: confirmado?.observacao ?? null,
        direito, saldo: direito === null ? null : direito - usados, programacoes,
      }
    }),
  }
}

export async function confirmarBaseFerias(identidade: Identidade, funcionarioId: string, entrada: z.output<typeof periodoFeriasEsquema>) {
  const { companyId, usuarioId } = identidade
  await clientePrisma.$transaction(async (tx) => {
    const f = await travarFuncionario(tx, companyId, funcionarioId)
    const hoje = hojeLocal()
    const fimVinculo = f.dataDesligamento && f.dataDesligamento < hoje ? f.dataDesligamento : hoje
    const periodo = periodosDoContrato(f.dataAdmissao, fimVinculo).find((p) => iso(p.inicio) === entrada.inicio)
    if (!periodo || iso(periodo.fim) >= fimVinculo) throw conflito('Confirme somente períodos completos do contrato.')
    const where = { companyId_funcionarioId_inicio: { companyId, funcionarioId, inicio: periodo.inicio } }
    const existente = await tx.feriasPeriodo.findUnique({ where, include: { _count: { select: { programacoes: true } } } })
    if (existente?._count.programacoes) throw conflito('O período já possui programação registrada.')
    const dados = { faltas: entrada.faltas, observacao: entrada.observacao, usuarioId }
    const registro = await tx.feriasPeriodo.upsert({
      where, update: dados, create: { companyId, funcionarioId, inicio: periodo.inicio, fim: periodo.fim, ...dados },
    })
    await tx.logDeAuditoria.create({ data: {
      usuarioId, entidade: 'FeriasPeriodo', entidadeId: registro.id, acao: 'conferir_faltas',
      valoresAntes: existente ? { faltas: existente.faltas, observacao: existente.observacao } : undefined,
      valoresDepois: { faltas: dados.faltas, observacao: dados.observacao },
    } })
  })
}

async function folgasDoInicio(tx: Db, companyId: string, inicio: Date) {
  const ano = inicio.getUTCFullYear()
  const anoFinal = somarDias(inicio, 2).getUTCFullYear()
  const feriados = await tx.calendarioFeriados.findMany({ where: { companyId, ano: { gte: ano, lte: anoFinal } } })
  const folgas = new Set<string>()
  for (let atual = ano; atual <= anoFinal; atual++) {
    const salvo = feriados.find((f) => f.ano === atual)
    const calendario = salvo ? { decisoes: salvo.decisoes, locais: salvo.locais } as CalendarioAno : undefined
    for (const data of datasDeFolga(feriadosDoAno(atual, calendario))) folgas.add(data)
  }
  return folgas
}

export async function programarFerias(identidade: Identidade, funcionarioId: string, entrada: z.output<typeof programacaoFeriasEsquema>) {
  const { companyId, usuarioId } = identidade
  await clientePrisma.$transaction(async (tx) => {
    const f = await travarFuncionario(tx, companyId, funcionarioId)
    const periodo = await tx.feriasPeriodo.findFirst({ where: { companyId, id: entrada.periodoId, funcionarioId } })
    if (!periodo) throw falta()
    const { inicio: data, avisoEm, observacao, operacaoId, dias, abonoDias, descansoSemanal, concordancia } = entrada
    const inicio = dia(data)
    const fim = somarDias(inicio, dias - 1)
    const repetido = await tx.feriasProgramacao.findUnique({ where: {
      companyId_periodoId_operacaoId: { companyId, periodoId: periodo.id, operacaoId },
    } })
    if (repetido) {
      if (repetido.criadoPor !== usuarioId || iso(repetido.inicio) !== data || repetido.dias !== dias ||
          repetido.abonoDias !== abonoDias || repetido.descansoSemanal !== descansoSemanal ||
          repetido.concordancia !== concordancia || repetido.observacao !== (observacao || null) ||
          (repetido.avisoEm ? iso(repetido.avisoEm) : null) !== avisoEm) throw conflito('Este identificador já foi utilizado.')
      return
    }
    const hoje = hojeLocal()
    if (!f.ativo || data < hoje || inicio <= periodo.fim || (f.dataDesligamento && iso(fim) > f.dataDesligamento)) {
      throw conflito('Programe um período completo, a partir de hoje e dentro do vínculo ativo.')
    }
    if (avisoEm && (avisoEm > data || avisoEm > hoje)) throw conflito('Informe uma data de aviso já realizado.')
    const feriados = await folgasDoInicio(tx, companyId, inicio)
    if ([0, 1, 2].some((n) => {
      const data = somarDias(inicio, n)
      return data.getUTCDay() === descansoSemanal || feriados.has(iso(data))
    })) throw conflito('O início coincide com o descanso, feriado de folga ou com os dois dias anteriores.')
    const programas = await tx.feriasProgramacao.findMany({
      where: { companyId, periodo: { companyId, funcionarioId }, canceladoEm: null },
      select: { periodoId: true, inicio: true, fim: true, dias: true, abonoDias: true, concordancia: true },
    })
    if (programas.some((p) => p.inicio <= fim && inicio <= p.fim)) throw conflito('As datas se sobrepõem a outra programação.')
    const partes = programas.filter((p) => p.periodoId === periodo.id)
    validarFracionamento(diasDireitoFerias(periodo.faltas), [...partes, { dias, abonoDias, concordancia }])
    await tx.feriasProgramacao.create({ data: {
      companyId, periodoId: periodo.id, inicio, fim, dias, abonoDias, descansoSemanal, concordancia, operacaoId,
      avisoEm: avisoEm ? dia(avisoEm) : null, observacao: observacao || null, criadoPor: usuarioId,
    } })
  })
}

export async function cancelarFerias(identidade: Identidade, funcionarioId: string, id: string, motivo: string) {
  const { companyId, usuarioId } = identidade
  await clientePrisma.$transaction(async (tx) => {
    await travarFuncionario(tx, companyId, funcionarioId)
    const atual = await tx.feriasProgramacao.findFirst({ where: { companyId, id, periodo: { companyId, funcionarioId } } })
    if (!atual) throw falta()
    if (atual.canceladoEm) return
    if (iso(atual.inicio) <= hojeLocal()) throw conflito('Não é possível cancelar férias que já começaram.')
    await tx.feriasProgramacao.update({ where: { id }, data: {
      canceladoEm: new Date(), canceladoPor: usuarioId, motivoCancelamento: motivo,
    } })
  })
}
