/**
 * Tarefas livres da logística (Painel › Tarefas livres), ex.: "Limpar piso do galpão".
 *
 * Prioridade sempre baixa: o sistema só manda quando não há trabalho operacional, a uma pessoa
 * do depósito por vez. O cadastro diz o que fazer e se repete; cada vez que ela precisa ser feita
 * nasce uma execução, que guarda quem fez e quanto tempo levou.
 */
export type RepeticaoTarefaLivre = 'nao' | 'diaria' | 'semanal' | 'mensal'

export const OPCOES_REPETICAO: readonly { value: RepeticaoTarefaLivre; label: string }[] = [
  { value: 'nao', label: 'Não repete' },
  { value: 'diaria', label: 'Todo dia' },
  { value: 'semanal', label: 'Toda semana' },
  { value: 'mensal', label: 'Todo mês' },
]

export type StatusTarefaLivre = 'aguardando' | 'oferecida' | 'em_execucao' | 'pausada' | 'concluida' | 'cancelada'

export const ROTULO_STATUS_TAREFA_LIVRE: Record<StatusTarefaLivre, string> = {
  aguardando: 'Esperando a equipe ficar livre',
  oferecida: 'Chamando',
  em_execucao: 'Em execução',
  pausada: 'Pausada (chegou trabalho)',
  concluida: 'Concluída',
  cancelada: 'Cancelada',
}

export const TAREFA_LIVRE_ABERTA: readonly StatusTarefaLivre[] = ['aguardando', 'oferecida', 'em_execucao', 'pausada']

export type CadastroTarefaLivre = {
  id: string
  oQueFazer: string
  instrucoes: string | null
  minutosEstimados: number | null
  repetir: RepeticaoTarefaLivre
  /** Funções da logística que podem receber; vazio = toda a equipe do depósito. */
  funcaoIds: string[]
  ativa: boolean
  /** Dia (AAAA-MM-DD) a partir do qual a próxima execução pode nascer; null = não há próxima. */
  proximaEm: string | null
  criadaPor: string
  criadaEm: string
}

export type ExecucaoTarefaLivre = {
  id: string
  tarefaId: string
  oQueFazer: string
  instrucoes: string | null
  minutosEstimados: number | null
  funcaoIds: string[]
  status: StatusTarefaLivre
  pessoaId: string | null
  pessoaNome: string | null
  prazoAceiteEm: string | null
  recusas: { pessoaId: string; em: string }[]
  iniciadaEm: string | null
  pausas: { inicio: string; fim: string | null }[]
  terminadaEm: string | null
  criadaEm: string
  /** Requisição antiga do tipo Limpeza que virou esta tarefa. */
  requisicaoId?: string | null
}

type Dados = Pick<CadastroTarefaLivre, 'oQueFazer' | 'instrucoes' | 'minutosEstimados' | 'repetir' | 'funcaoIds' | 'ativa'>

export function validarTarefaLivre(entrada: Record<string, unknown>, funcoesExistentes: readonly string[]): { dados: Dados } | { erro: string } {
  const oQueFazer = String(entrada.oQueFazer ?? '').trim()
  if (oQueFazer.length < 3) return { erro: 'Escreva o que fazer (pelo menos 3 letras).' }
  if (oQueFazer.length > 120) return { erro: 'O que fazer pode ter até 120 letras. Use as instruções para o resto.' }
  const instrucoes = String(entrada.instrucoes ?? '').trim()
  if (instrucoes.length > 1000) return { erro: 'As instruções podem ter até 1000 letras.' }
  const semTempo = entrada.minutosEstimados == null || entrada.minutosEstimados === ''
  const minutos = semTempo ? null : Number(entrada.minutosEstimados)
  if (minutos != null && (!Number.isInteger(minutos) || minutos < 1 || minutos > 480)) return { erro: 'Tempo estimado: informe de 1 a 480 minutos, ou deixe em branco.' }
  const repetir = String(entrada.repetir ?? 'nao') as RepeticaoTarefaLivre
  if (!OPCOES_REPETICAO.some((o) => o.value === repetir)) return { erro: 'Repetição: escolha uma das opções.' }
  const funcaoIds = [...new Set(Array.isArray(entrada.funcaoIds) ? entrada.funcaoIds.map(String) : [])]
  if (funcaoIds.some((id) => !funcoesExistentes.includes(id))) return { erro: 'Uma das funções marcadas não existe mais. Marque de novo quem pode receber.' }
  return { dados: { oQueFazer, instrucoes: instrucoes || null, minutosEstimados: minutos, repetir, funcaoIds, ativa: entrada.ativa !== false } }
}

/** Próximo dia da repetição, contado do dia em que foi feita (AAAA-MM-DD). Mês curto: fica no último dia. */
export function proximoDia(repetir: RepeticaoTarefaLivre, feitaNoDia: string): string | null {
  if (repetir === 'nao') return null
  const [ano, mes, dia] = feitaNoDia.split('-').map(Number)
  if (repetir === 'mensal') {
    const ultimo = new Date(Date.UTC(ano, mes + 1, 0)).getUTCDate()
    return new Date(Date.UTC(ano, mes, Math.min(dia, ultimo))).toISOString().slice(0, 10)
  }
  return new Date(Date.UTC(ano, mes - 1, dia + (repetir === 'diaria' ? 1 : 7))).toISOString().slice(0, 10)
}

/** Minutos trabalhados, sem o tempo em que ficou pausada. */
export function minutosTrabalhados(e: Pick<ExecucaoTarefaLivre, 'iniciadaEm' | 'terminadaEm' | 'pausas'>, agora: Date): number {
  if (!e.iniciadaEm) return 0
  const fim = e.terminadaEm ? new Date(e.terminadaEm).getTime() : agora.getTime()
  const parado = e.pausas.reduce((s, p) => s + ((p.fim ? new Date(p.fim).getTime() : fim) - new Date(p.inicio).getTime()), 0)
  return Math.max(0, Math.round((fim - new Date(e.iniciadaEm).getTime() - parado) / 60_000))
}
