/**
 * Desempenho: cada cargo define métricas com meta. O realizado vem do ponto
 * (assiduidade, pontualidade, horas) ou de lançamento manual (ex.: valor vendido).
 */
import type { EscopoCargo, LimitesCargo } from '@/lib/regras-cargo'
import type { ApuracaoMes } from './ponto'

export type FonteMetrica =
  | 'manual'
  | 'assiduidade'
  | 'pontualidade'
  | 'horas_trabalhadas'
  | 'separacao_missoes'
  | 'separacao_itens_hora'
  | 'separacao_no_prazo'
  | 'separacao_precisao'

/** Fontes que vêm das missões de separação (WMS). */
export type FonteSeparacao = Extract<FonteMetrica, `separacao_${string}`>
export type RealizadoSeparacao = Partial<Record<FonteSeparacao, number | null>>

export const FONTES_METRICA: readonly { valor: FonteMetrica; rotulo: string; unidade: string; dica: string }[] = [
  { valor: 'manual', rotulo: 'Lançamento manual', unidade: '', dica: 'O gestor lança o realizado do mês (ex.: valor vendido).' },
  { valor: 'assiduidade', rotulo: 'Assiduidade (ponto)', unidade: '%', dica: 'Dias trabalhados ÷ dias previstos na jornada.' },
  { valor: 'pontualidade', rotulo: 'Pontualidade (ponto)', unidade: '%', dica: 'Dias sem atraso ÷ dias trabalhados.' },
  { valor: 'horas_trabalhadas', rotulo: 'Horas trabalhadas (ponto)', unidade: 'h', dica: 'Total de horas batidas no mês.' },
  { valor: 'separacao_missoes', rotulo: 'Missões de separação concluídas (WMS)', unidade: '', dica: 'Pedidos separados no mês, pela tela Minha missão.' },
  { valor: 'separacao_itens_hora', rotulo: 'Itens separados por hora (WMS)', unidade: 'itens/h', dica: 'Itens (linhas) ÷ horas líquidas de separação, sem as pausas.' },
  { valor: 'separacao_no_prazo', rotulo: 'Missões no prazo (WMS)', unidade: '%', dica: 'Missões concluídas dentro da meta de tempo.' },
  { valor: 'separacao_precisao', rotulo: 'Precisão das leituras (WMS)', unidade: '%', dica: 'Leituras certas ÷ todas as leituras (endereço e produto errados derrubam).' },
]

export type MetricaCargo = {
  id: string
  nome: string
  fonte: FonteMetrica
  unidade: string
  meta: number
  /** true: quanto maior melhor (vendas). false: quanto menor melhor (ex.: devoluções). */
  maiorMelhor: boolean
}

export type Cargo = {
  id: string
  nome: string
  descricao: string
  metricas: MetricaCargo[]
  /** Cargo fixo do sistema: não pode ser excluído nem renomeado. */
  fixo?: 'administrador' | 'vendedor'
  /** O que quem ocupa o cargo acessa no sistema (o antigo "papel"). */
  acesso?: { administrador: boolean; permitidas?: string[]; paginas?: string[]; permissoes?: string[]; bloqueios?: string[] }
  /** Desconto máximo que quem ocupa o cargo pode dar, em % (null/ausente = não permite desconto). */
  descontoMaximo?: number | null
  /** Limites de valor (alçadas), em R$; null/ausente = sem limite. Ver lib/regras-cargo. */
  limites?: LimitesCargo | null
  /** Escopo de dados por tela ("meus" ou "todos"). Ver lib/regras-cargo. */
  escopo?: EscopoCargo | null
  /** Primeira tela ao entrar no sistema (chave da tela); null/ausente = padrão. Ver lib/tela-inicial. */
  telaInicial?: string | null
  /** Funções de logística (ex.: "separacao"): a distribuição automática de tarefas usa isto. */
  funcoes?: string[]
  /** Código CBO da ocupação (obrigatório no eSocial), ex.: 5211-10. */
  cbo?: string
  /** Adicional de insalubridade do cargo (art. 192 da CLT), conforme laudo. */
  insalubridade?: 'nao' | 'minimo' | 'medio' | 'maximo'
  /** Adicional de periculosidade de 30% (art. 193 da CLT), conforme laudo. */
  periculosidade?: boolean
  ativo?: boolean
}

export type LancamentoDesempenho = {
  id: string
  funcionarioId: string
  competencia: string
  metricaId: string
  valor: number
}

export type ResultadoMetrica = {
  metrica: MetricaCargo
  realizado: number | null
  atingimento: number | null
}

export function validarCargo(c: Omit<Cargo, 'id'>): Record<string, string> {
  const e: Record<string, string> = {}
  if (!c.nome.trim()) e.nome = 'Informe o nome do cargo.'
  if (c.cbo && !/^\d{4}-?\d{2}$/.test(c.cbo.trim())) e.cbo = 'CBO tem 6 dígitos, ex.: 5211-10.'
  for (const m of c.metricas) {
    if (!m.nome.trim()) {
      e.metricas = 'Toda métrica precisa de um nome.'
      break
    }
    if (!(m.meta > 0)) {
      e.metricas = `Informe a meta de "${m.nome}".`
      break
    }
  }
  return e
}

export function realizadoDoPonto(fonte: FonteMetrica, apuracao: ApuracaoMes | null): number | null {
  if (!apuracao) return null
  if (fonte === 'assiduidade') {
    const previstos = apuracao.diasTrabalhados + apuracao.faltas
    return previstos ? Math.round((apuracao.diasTrabalhados / previstos) * 1000) / 10 : null
  }
  if (fonte === 'pontualidade') {
    return apuracao.diasTrabalhados
      ? Math.round(((apuracao.diasTrabalhados - apuracao.diasComAtraso) / apuracao.diasTrabalhados) * 1000) / 10
      : null
  }
  if (fonte === 'horas_trabalhadas') return Math.round((apuracao.trabalhado / 60) * 10) / 10
  return null
}

/** Percentual da meta atingido (limitado a 200%). */
export function atingimento(m: Pick<MetricaCargo, 'meta' | 'maiorMelhor'>, realizado: number | null): number | null {
  if (realizado == null || !(m.meta > 0)) return null
  const bruto = m.maiorMelhor ? realizado / m.meta : realizado > 0 ? m.meta / realizado : 2
  return Math.round(Math.min(bruto, 2) * 1000) / 10
}

export function avaliarFuncionario(
  cargo: Cargo | undefined,
  apuracao: ApuracaoMes | null,
  lancamentos: Pick<LancamentoDesempenho, 'metricaId' | 'valor'>[],
  separacao: RealizadoSeparacao = {}
): { resultados: ResultadoMetrica[]; nota: number | null } {
  if (!cargo) return { resultados: [], nota: null }
  const resultados = cargo.metricas.map((metrica) => {
    const realizado =
      metrica.fonte === 'manual'
        ? lancamentos.find((l) => l.metricaId === metrica.id)?.valor ?? null
        : metrica.fonte.startsWith('separacao_')
          ? separacao[metrica.fonte as FonteSeparacao] ?? null
          : realizadoDoPonto(metrica.fonte, apuracao)
    return { metrica, realizado, atingimento: atingimento(metrica, realizado) }
  })
  const validos = resultados.map((r) => r.atingimento).filter((a): a is number => a != null)
  const nota = validos.length ? Math.round((validos.reduce((s, a) => s + Math.min(a, 100), 0) / validos.length) * 10) / 10 : null
  return { resultados, nota }
}

export function faixaDeNota(nota: number | null): { rotulo: string; variante: 'sucesso' | 'pendente' | 'reprovado' | 'inativo' } {
  if (nota == null) return { rotulo: 'Sem dados', variante: 'inativo' }
  if (nota >= 90) return { rotulo: 'Atingiu', variante: 'sucesso' }
  if (nota >= 70) return { rotulo: 'Parcial', variante: 'pendente' }
  return { rotulo: 'Abaixo', variante: 'reprovado' }
}
