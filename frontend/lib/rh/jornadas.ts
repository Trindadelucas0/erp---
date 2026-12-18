/**
 * Jornadas de trabalho (escalas): dias da semana + períodos do dia.
 * Ex.: Logística — 08:00–12:00 trabalho, 12:00–13:00 almoço, 13:00–17:00 trabalho, seg a sex.
 */

export type DiaSemana = 'dom' | 'seg' | 'ter' | 'qua' | 'qui' | 'sex' | 'sab'

export const DIAS_SEMANA: readonly { chave: DiaSemana; rotulo: string; nome: string }[] = [
  { chave: 'seg', rotulo: 'Seg', nome: 'Segunda' },
  { chave: 'ter', rotulo: 'Ter', nome: 'Terça' },
  { chave: 'qua', rotulo: 'Qua', nome: 'Quarta' },
  { chave: 'qui', rotulo: 'Qui', nome: 'Quinta' },
  { chave: 'sex', rotulo: 'Sex', nome: 'Sexta' },
  { chave: 'sab', rotulo: 'Sáb', nome: 'Sábado' },
  { chave: 'dom', rotulo: 'Dom', nome: 'Domingo' },
]

/** Índice de Date.getUTCDay() → chave. */
const DIA_POR_INDICE: DiaSemana[] = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sab']

export type TipoPeriodo = 'trabalho' | 'intervalo'

export type PeriodoJornada = {
  tipo: TipoPeriodo
  nome: string
  inicio: string
  fim: string
}

/**
 * O que acontece com as horas a mais (e a menos) em dia de trabalho:
 *   hora_extra  → pagas com adicional no contracheque; atrasos são descontados.
 *   banco_horas → vão para o banco de horas (crédito e débito), sem pagar nem descontar no mês
 *                 (art. 59 §§2º e 5º da CLT: acordo escrito, compensação em até 6 meses, ou 1 ano por convenção).
 * Trabalho em dia de folga continua pago a 100% e falta do dia inteiro continua descontada.
 * Vazio: jornada antiga, ainda sem a escolha (tratada como hora extra).
 */
export type CompensacaoHoras = 'hora_extra' | 'banco_horas'

export const OPCOES_COMPENSACAO: readonly { valor: CompensacaoHoras; rotulo: string; descricao: string }[] = [
  { valor: 'hora_extra', rotulo: 'Hora extra', descricao: 'As horas a mais são pagas com adicional no contracheque (50%) e os atrasos são descontados.' },
  {
    valor: 'banco_horas',
    rotulo: 'Banco de horas',
    descricao: 'As horas a mais e a menos vão para o banco de horas e são compensadas com folgas, sem pagar nem descontar no mês. Exige acordo escrito; compensação em até 6 meses (art. 59 §5º da CLT).',
  },
]

export function rotuloCompensacao(c: CompensacaoHoras | '' | undefined): string {
  return OPCOES_COMPENSACAO.find((o) => o.valor === c)?.rotulo ?? 'Hora extra (não definido)'
}

/**
 * Ponto para entrar no sistema: quem é desta jornada precisa ter batido o ponto do dia para fazer login?
 *   nao      → não exige (padrão; jornadas antigas, sem o campo, ficam assim).
 *   avisar   → entra, mas vê o aviso de que ainda não bateu o ponto.
 *   bloquear → só entra depois de bater o ponto.
 * Não vale para Administrador, acesso externo, dia de folga da jornada e feriado.
 * A regra completa está em lib/rh/ponto-para-entrar.ts.
 */
export type PontoParaEntrar = 'nao' | 'avisar' | 'bloquear'

export const OPCOES_PONTO_PARA_ENTRAR: readonly { valor: PontoParaEntrar; rotulo: string; descricao: string }[] = [
  { valor: 'nao', rotulo: 'Não exigir', descricao: 'Entra no sistema com ou sem ponto batido.' },
  { valor: 'avisar', rotulo: 'Só avisar', descricao: 'Entra, mas vê um aviso enquanto não bater o ponto do dia.' },
  { valor: 'bloquear', rotulo: 'Bloquear', descricao: 'Só entra no sistema depois de bater o ponto do dia.' },
]

export function pontoParaEntrarDaJornada(j: object | null | undefined): PontoParaEntrar {
  const valor = (j as { pontoParaEntrar?: unknown } | null | undefined)?.pontoParaEntrar
  return valor === 'avisar' || valor === 'bloquear' ? valor : 'nao'
}

export function rotuloPontoParaEntrar(p: unknown): string {
  return OPCOES_PONTO_PARA_ENTRAR.find((o) => o.valor === pontoParaEntrarDaJornada({ pontoParaEntrar: p }))!.rotulo
}

export type Jornada = {
  id: string
  nome: string
  /** Campo antigo, não usado mais (jornadas cadastradas antes podem ter). */
  setor?: string
  dias: DiaSemana[]
  periodos: PeriodoJornada[]
  /** Minutos de tolerância para atraso/saída antecipada (CLT: até 10 min/dia). */
  toleranciaMinutos: number
  /** Banco de horas ou hora extra (ver CompensacaoHoras). */
  compensacao?: CompensacaoHoras | ''
  /** Exigir ponto batido para entrar no sistema (ver PontoParaEntrar). Vazio = não exige. */
  pontoParaEntrar?: PontoParaEntrar
  ativo?: boolean
}

export const JORNADA_VAZIA: Omit<Jornada, 'id'> = {
  nome: '',
  // Em branco de propósito: quem cadastra precisa escolher.
  compensacao: '',
  pontoParaEntrar: 'nao',
  dias: ['seg', 'ter', 'qua', 'qui', 'sex'],
  periodos: [
    { tipo: 'trabalho', nome: 'Manhã', inicio: '08:00', fim: '12:00' },
    { tipo: 'intervalo', nome: 'Almoço', inicio: '12:00', fim: '13:00' },
    { tipo: 'trabalho', nome: 'Tarde', inicio: '13:00', fim: '17:00' },
  ],
  toleranciaMinutos: 10,
}

/** "08:30" → 510. Inválido → NaN. */
export function minutosDaHora(hora: string): number {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(hora ?? '').trim())
  if (!m) return NaN
  const h = Number(m[1])
  const min = Number(m[2])
  if (h > 23 || min > 59) return NaN
  return h * 60 + min
}

export function horaDosMinutos(minutos: number): string {
  const total = ((Math.round(minutos) % 1440) + 1440) % 1440
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`
}

/** Duração de um período; se o fim for menor que o início, atravessa a meia-noite. */
export function duracaoPeriodo(inicio: string, fim: string): number {
  const a = minutosDaHora(inicio)
  const b = minutosDaHora(fim)
  if (Number.isNaN(a) || Number.isNaN(b)) return 0
  return b >= a ? b - a : b + 1440 - a
}

/** "480" → "8h", "450" → "7h30", "-15" → "-0h15". */
export function formatarMinutos(minutos: number): string {
  const sinal = minutos < 0 ? '-' : ''
  const abs = Math.abs(Math.round(minutos))
  const h = Math.floor(abs / 60)
  const m = abs % 60
  return `${sinal}${h}h${m ? String(m).padStart(2, '0') : ''}`
}

export function minutosTrabalhoPorDia(j: Pick<Jornada, 'periodos'>): number {
  return j.periodos
    .filter((p) => p.tipo === 'trabalho')
    .reduce((s, p) => s + duracaoPeriodo(p.inicio, p.fim), 0)
}

export function minutosPorSemana(j: Pick<Jornada, 'periodos' | 'dias'>): number {
  return minutosTrabalhoPorDia(j) * j.dias.length
}

/** Limite semanal da CLT (CF art. 7º, XIII): 44h. */
export const LIMITE_SEMANAL_MINUTOS = 44 * 60

/**
 * Calculadora de horas da escala (atualiza conforme os dias e horários preenchidos).
 * Mês: horas da semana × 5 (o "divisor da hora", usado no valor da hora extra; 44h → 220).
 */
export function calcularHorasJornada(j: Pick<Jornada, 'periodos' | 'dias'>) {
  const trabalhoDia = minutosTrabalhoPorDia(j)
  const intervaloDia = j.periodos.filter((p) => p.tipo === 'intervalo').reduce((s, p) => s + duracaoPeriodo(p.inicio, p.fim), 0)
  const semana = trabalhoDia * j.dias.length
  return {
    trabalhoDia,
    intervaloDia,
    dias: j.dias.length,
    semana,
    mes: semana * 5,
    divisorHora: Math.round((semana / 60) * 5),
    /** Positivo: quanto ainda cabe até 44h. Negativo: quanto passa. */
    folgaSemana: LIMITE_SEMANAL_MINUTOS - semana,
  }
}

export function diaDaSemana(dataIso: string): DiaSemana {
  const [a, m, d] = dataIso.slice(0, 10).split('-').map(Number)
  return DIA_POR_INDICE[new Date(Date.UTC(a, m - 1, d)).getUTCDay()]
}

/** Minutos previstos de trabalho na data (0 se não é dia da jornada). */
export function minutosPrevistosNoDia(j: Pick<Jornada, 'periodos' | 'dias'>, dataIso: string): number {
  return j.dias.includes(diaDaSemana(dataIso)) ? minutosTrabalhoPorDia(j) : 0
}

/** Primeiro horário de trabalho (entrada prevista). */
export function entradaPrevista(j: Pick<Jornada, 'periodos'>): string | null {
  const trabalho = j.periodos.filter((p) => p.tipo === 'trabalho')
  return trabalho.length ? trabalho[0].inicio : null
}

/** "Seg a Sex" / "Seg, Qua, Sex" / "Todos os dias". */
export function resumoDias(dias: DiaSemana[]): string {
  const ordem = DIAS_SEMANA.map((d) => d.chave)
  const marcados = ordem.filter((d) => dias.includes(d))
  if (marcados.length === 7) return 'Todos os dias'
  if (!marcados.length) return 'Nenhum dia'
  const rotulo = (d: DiaSemana) => DIAS_SEMANA.find((x) => x.chave === d)!.rotulo
  const indices = marcados.map((d) => ordem.indexOf(d))
  const consecutivos = indices.every((v, i) => i === 0 || v === indices[i - 1] + 1)
  if (consecutivos && marcados.length >= 3) return `${rotulo(marcados[0])} a ${rotulo(marcados[marcados.length - 1])}`
  return marcados.map(rotulo).join(', ')
}

/** "Seg a Sex · 08:00–12:00, 13:00–17:00 · 8h/dia · 40h/semana" */
export function resumoJornada(j: Pick<Jornada, 'periodos' | 'dias'>): string {
  const horarios = j.periodos
    .filter((p) => p.tipo === 'trabalho')
    .map((p) => `${p.inicio}–${p.fim}`)
    .join(', ')
  return [
    resumoDias(j.dias),
    horarios || 'sem horário',
    `${formatarMinutos(minutosTrabalhoPorDia(j))}/dia`,
    `${formatarMinutos(minutosPorSemana(j))}/semana`,
  ].join(' · ')
}

export function validarJornada(j: Omit<Jornada, 'id'>): Record<string, string> {
  const erros: Record<string, string> = {}
  if (!j.nome.trim()) erros.nome = 'Informe o nome da jornada.'
  if (!j.dias.length) erros.dias = 'Marque pelo menos um dia da semana.'
  if (!j.periodos.some((p) => p.tipo === 'trabalho')) erros.periodos = 'Inclua pelo menos um período de trabalho.'
  for (const [i, p] of j.periodos.entries()) {
    const n = `Período ${i + 1}${p.nome ? ` (${p.nome})` : ''}`
    if (Number.isNaN(minutosDaHora(p.inicio)) || Number.isNaN(minutosDaHora(p.fim))) {
      erros.periodos = `${n}: horário inválido. Use HH:MM.`
      break
    }
    if (p.inicio === p.fim) {
      erros.periodos = `${n}: início e fim iguais.`
      break
    }
    if (i > 0 && p.inicio !== j.periodos[i - 1].fim && minutosDaHora(p.inicio) < minutosDaHora(j.periodos[i - 1].fim)) {
      erros.periodos = `${n}: começa antes do fim do período anterior.`
      break
    }
  }
  if (!Number.isFinite(j.toleranciaMinutos) || j.toleranciaMinutos < 0 || j.toleranciaMinutos > 10) {
    erros.toleranciaMinutos = 'Tolerância de 0 a 10 minutos por dia (art. 58 §1º da CLT).'
  }
  if (j.dias.length === 7) erros.dias = 'Deixe pelo menos um dia de descanso semanal (art. 67 da CLT).'
  if (j.compensacao !== 'hora_extra' && j.compensacao !== 'banco_horas') {
    erros.compensacao = 'Escolha se as horas a mais vão para o banco de horas ou são pagas como hora extra.'
  }
  if (j.pontoParaEntrar != null && !OPCOES_PONTO_PARA_ENTRAR.some((o) => o.valor === j.pontoParaEntrar)) {
    erros.pontoParaEntrar = 'Escolha se o ponto é exigido para entrar no sistema: não exigir, só avisar ou bloquear.'
  }
  if (!erros.periodos) {
    if (minutosPorSemana(j) > 44 * 60) erros.periodos = `A jornada soma ${formatarMinutos(minutosPorSemana(j))} por semana; o limite é 44h (CF art. 7º, XIII).`
    const trabalho = minutosTrabalhoPorDia(j)
    const intervalo = maiorIntervaloPrevisto(j)
    if (trabalho > 6 * 60 && intervalo < 60) erros.periodos = 'Acima de 6h por dia, o intervalo para descanso precisa ter pelo menos 1h (art. 71 da CLT).'
    else if (trabalho > 4 * 60 && trabalho <= 6 * 60 && intervalo < 15) erros.periodos = 'De 4h a 6h por dia, inclua um intervalo de pelo menos 15 min (art. 71 §1º da CLT).'
    if (trabalho > 10 * 60) erros.periodos = 'A jornada passa de 10h por dia (8h + 2h extras, art. 59). Escalas como 12x36 precisam de acordo e não são aceitas aqui.'
  }
  return erros
}

function maiorIntervaloPrevisto(j: Pick<Jornada, 'periodos'>): number {
  return j.periodos.filter((p) => p.tipo === 'intervalo').reduce((m, p) => Math.max(m, duracaoPeriodo(p.inicio, p.fim)), 0)
}

/** Minutos previstos entre 22h e 5h num dia da jornada. */
export function minutosNoturnosPrevistos(j: Pick<Jornada, 'periodos'>): number {
  let total = 0
  for (const p of j.periodos.filter((x) => x.tipo === 'trabalho')) {
    const inicio = minutosDaHora(p.inicio)
    for (let m = 0; m < duracaoPeriodo(p.inicio, p.fim); m++) {
      const relogio = (inicio + m) % 1440
      if (relogio >= 22 * 60 || relogio < 5 * 60) total++
    }
  }
  return total
}

/** Avisos (não impedem salvar) sobre a jornada, escritos por extenso. */
export function avisosJornada(j: Omit<Jornada, 'id'>): string[] {
  const avisos: string[] = []
  const trabalho = minutosTrabalhoPorDia(j)
  if (trabalho > 8 * 60) avisos.push('Mais de 8h por dia: só vale com acordo de compensação ou banco de horas (art. 59 da CLT).')
  if (maiorIntervaloPrevisto(j) > 120) avisos.push('Intervalo maior que 2h: só vale com acordo escrito ou convenção coletiva (art. 71 da CLT).')
  const noturno = minutosNoturnosPrevistos(j)
  if (noturno > 0) avisos.push(`${formatarMinutos(noturno)} por dia entre 22h e 5h: trabalho noturno com adicional de 20% e hora de 52min30s (art. 73 da CLT).`)
  if (j.dias.includes('dom')) {
    avisos.push('Trabalho aos domingos: o descanso semanal precisa coincidir com o domingo ao menos uma vez a cada 3 semanas (comércio — Lei 10.101/2000, art. 6º).')
  }
  return avisos
}
