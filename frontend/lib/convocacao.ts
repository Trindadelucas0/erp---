/**
 * Convocação da logística: as regras que decidem qual trabalho cada pessoa recebe.
 *
 * Um só critério para tudo que passa pelo coletor (separação, contagem de entrada e tarefas do
 * depósito). Para cada pessoa, os trabalhos que ela pode fazer são ordenados assim:
 *   1. crítico primeiro (prioridade 1 de origem);
 *   2. depois o que esperou mais que o limite da atividade (ninguém fica esquecido);
 *   3. depois a ordem das atividades na função da pessoa;
 *   4. dentro da mesma atividade, a prioridade (que sobe com a espera);
 *   5. por fim, o que chegou antes.
 *
 * Interrupção: um trabalho crítico sem ninguém livre para fazer pode pedir a quem está em um
 * trabalho que aceita interrupção. A pessoa termina o que está na mão e confirma no coletor; o
 * trabalho dela fica pausado e volta para ela depois.
 */
import { ATIVIDADES_DO_COLETOR, type AtividadeLogistica } from '@/lib/funcoes-logistica'
import { PRIORIDADE_SEPARACAO_PADRAO, validarPrioridadeSeparacao, type PrioridadeSeparacao } from '@/lib/logistica'

/** Prioridade de origem que conta como crítica. */
export const PRIORIDADE_CRITICA = 1

/** A contagem às cegas não fica pela metade: depois de começada, nunca é interrompida. */
export const ATIVIDADES_QUE_NAO_PARAM: readonly AtividadeLogistica[] = ['contagem_entrada']

export type RegraDaAtividade = {
  /** Quem está nesta atividade pode ser interrompido por um trabalho crítico. */
  podeSerInterrompida: boolean
  /** Esperou mais que isto, passa na frente da ordem da função (0 = sem limite). */
  esperaMaxMin: number
}

export type RegrasConvocacao = {
  interrupcaoAtiva: boolean
  /** Tempo para a pessoa confirmar a interrupção; passou disso, o pedido vai para outra. */
  prazoInterrupcaoSeg: number
  atividades: Record<string, RegraDaAtividade>
  /** Prioridade com que a separação nasce, por tipo de venda (só a 1 é crítica). */
  prioridadeSeparacao: PrioridadeSeparacao
}

const regra = (podeSerInterrompida: boolean): RegraDaAtividade => ({ podeSerInterrompida, esperaMaxMin: 0 })

export const REGRAS_CONVOCACAO_PADRAO: RegrasConvocacao = {
  interrupcaoAtiva: true,
  prazoInterrupcaoSeg: 180,
  atividades: {
    separacao: regra(false),
    contagem_entrada: regra(false),
    armazenagem: regra(true),
    reposicao: regra(true),
    inventario: regra(true),
    movimentacao: regra(true),
  },
  prioridadeSeparacao: PRIORIDADE_SEPARACAO_PADRAO,
}

export function regraDaAtividade(regras: RegrasConvocacao, atividade: string): RegraDaAtividade {
  return regras.atividades[atividade] ?? REGRAS_CONVOCACAO_PADRAO.atividades[atividade] ?? regra(false)
}

const inteiro = (v: unknown) => (typeof v === 'number' || (typeof v === 'string' && v.trim() !== '') ? Math.round(Number(v)) : NaN)

/** Confere e completa o que veio da tela (o que não veio fica como está em `base`). */
export function validarRegrasConvocacao(entrada: unknown, base: RegrasConvocacao = REGRAS_CONVOCACAO_PADRAO): { erro: string } | { regras: RegrasConvocacao } {
  const e = (entrada ?? {}) as Partial<RegrasConvocacao>
  const prazo = e.prazoInterrupcaoSeg === undefined ? base.prazoInterrupcaoSeg : inteiro(e.prazoInterrupcaoSeg)
  if (!Number.isFinite(prazo) || prazo < 30 || prazo > 900) return { erro: 'O prazo para confirmar a interrupção vai de 30 a 900 segundos.' }
  const ps = validarPrioridadeSeparacao(e.prioridadeSeparacao, base.prioridadeSeparacao ?? PRIORIDADE_SEPARACAO_PADRAO)
  if ('erro' in ps) return ps
  const atividades: Record<string, RegraDaAtividade> = {}
  for (const a of ATIVIDADES_DO_COLETOR) {
    const atual = regraDaAtividade(base, a)
    const nova = ((e.atividades ?? {}) as Record<string, Partial<RegraDaAtividade> | undefined>)[a] ?? {}
    const espera = nova.esperaMaxMin === undefined ? atual.esperaMaxMin : inteiro(nova.esperaMaxMin)
    if (!Number.isFinite(espera) || espera < 0 || espera > 1440) return { erro: 'A espera máxima vai de 0 a 1440 minutos (0 = sem limite).' }
    atividades[a] = {
      podeSerInterrompida: ATIVIDADES_QUE_NAO_PARAM.includes(a) ? false : nova.podeSerInterrompida === undefined ? atual.podeSerInterrompida : nova.podeSerInterrompida === true,
      esperaMaxMin: espera,
    }
  }
  return { regras: { interrupcaoAtiva: e.interrupcaoAtiva === undefined ? base.interrupcaoAtiva : e.interrupcaoAtiva === true, prazoInterrupcaoSeg: prazo, atividades, prioridadeSeparacao: ps.prioridade } }
}

/** O que a ordenação precisa saber de um trabalho. */
export type TrabalhoNaFila = {
  atividade: AtividadeLogistica
  id: string
  /** Prioridade de origem (1 = crítica … 5). */
  prioridade: number
  /** Prioridade já com o envelhecimento da espera. */
  prioridadeEfetiva: number
  /** Desde quando espera (ISO). */
  desde: string
}

export const ehCritico = (t: Pick<TrabalhoNaFila, 'prioridade'>) => t.prioridade <= PRIORIDADE_CRITICA

export function esperouDemais(t: Pick<TrabalhoNaFila, 'atividade' | 'desde'>, regras: RegrasConvocacao, agora: Date): boolean {
  const limite = regraDaAtividade(regras, t.atividade).esperaMaxMin
  if (!limite) return false
  const desde = new Date(t.desde).getTime()
  return Number.isFinite(desde) && agora.getTime() - desde > limite * 60_000
}

/** Ordena os trabalhos para uma pessoa (`ordem` = atividades da função dela, a primeira é a mais prioritária). */
export function ordenarParaPessoa<T extends TrabalhoNaFila>(trabalhos: readonly T[], ordem: readonly string[], regras: RegrasConvocacao, agora: Date): T[] {
  const posicao = (t: T) => ordem.indexOf(t.atividade)
  return trabalhos
    .filter((t) => posicao(t) >= 0)
    .sort(
      (a, b) =>
        Number(ehCritico(b)) - Number(ehCritico(a)) ||
        Number(esperouDemais(b, regras, agora)) - Number(esperouDemais(a, regras, agora)) ||
        posicao(a) - posicao(b) ||
        a.prioridadeEfetiva - b.prioridadeEfetiva ||
        a.desde.localeCompare(b.desde)
    )
}
