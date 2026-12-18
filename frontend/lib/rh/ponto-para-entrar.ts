/**
 * Ponto para entrar no sistema: a jornada pode exigir que a pessoa tenha batido o ponto do dia
 * antes de fazer login (parâmetro "Exigir ponto para entrar no sistema" em Pessoas › Jornadas).
 *
 * Fica de fora da regra: Administrador, acesso externo, quem não tem jornada, dia que a jornada
 * não prevê trabalho e feriado de folga. "Bateu o ponto" = existe pelo menos uma marcação hoje.
 * A regra é conferida só no login: quem já está dentro não é derrubado.
 *
 * Liberação de emergência: o Administrador libera o acesso sem ponto para todos, com motivo;
 * vale só no dia em que foi dada (no dia seguinte a regra volta sozinha).
 */
import { diaDaSemana, pontoParaEntrarDaJornada, type DiaSemana } from '@/lib/rh/jornadas'

export type LiberacaoSemPonto = {
  /** Dia (AAAA-MM-DD) em que vale. */
  data: string
  motivo: string
  porId: string
  porNome: string
  /** Quando foi dada (ISO). */
  em: string
}

export type SituacaoPontoParaEntrar = 'livre' | 'avisar' | 'bloquear'

export type DadosPontoParaEntrar = {
  ehAdmin: boolean
  externo: boolean
  jornada: { dias?: DiaSemana[]; pontoParaEntrar?: unknown } | null | undefined
  /** Hoje, AAAA-MM-DD (hora local). */
  data: string
  /** Feriados de folga (AAAA-MM-DD). */
  feriados: readonly string[]
  /** Quantas marcações de ponto a pessoa tem hoje. */
  marcacoesHoje: number
  liberacao: LiberacaoSemPonto | null | undefined
}

export const MENSAGEM_BLOQUEIO_SEM_PONTO =
  'Você ainda não bateu o ponto hoje. Registre o ponto no terminal de ponto e entre de novo. Se o ponto não estiver funcionando, peça ao Administrador para liberar o acesso sem ponto hoje.'

export const MENSAGEM_AVISO_SEM_PONTO = 'Você ainda não bateu o ponto hoje. Registre o ponto no terminal de ponto.'

export function liberacaoValeHoje(liberacao: LiberacaoSemPonto | null | undefined, data: string): boolean {
  return !!liberacao && liberacao.data === data
}

export function situacaoPontoParaEntrar(d: DadosPontoParaEntrar): SituacaoPontoParaEntrar {
  if (d.ehAdmin || d.externo || !d.jornada) return 'livre'
  const exigencia = pontoParaEntrarDaJornada(d.jornada)
  if (exigencia === 'nao') return 'livre'
  if (!(d.jornada.dias ?? []).includes(diaDaSemana(d.data))) return 'livre'
  if (d.feriados.includes(d.data)) return 'livre'
  if (d.marcacoesHoje > 0) return 'livre'
  if (liberacaoValeHoje(d.liberacao, d.data)) return 'livre'
  return exigencia
}
