/**
 * Controle de ponto: um registro por funcionário e dia, com as batidas (HH:MM).
 * A apuração compara o trabalhado com o previsto pela jornada do funcionário.
 *
 * Regras legais aplicadas (CLT e Portaria MTP 671/2021):
 *  - a marcação original nunca é apagada nem alterada: o gestor inclui uma marcação
 *    ou desconsidera uma existente, sempre com motivo (fica o histórico);
 *  - falta justificada (atestado, art. 473) é abonada e não desconta;
 *  - alertas: intervalo intrajornada (art. 71), descanso de 11h entre jornadas (art. 66)
 *    e mais de 2h extras no dia (art. 59);
 *  - trabalho entre 22h e 5h é noturno (art. 73) e trabalho em dia de folga é extra a 100%.
 */
import {
  diaDaSemana,
  duracaoPeriodo,
  entradaPrevista,
  minutosDaHora,
  minutosPrevistosNoDia,
  type Jornada,
} from './jornadas'

export type TipoAjustePonto = 'inclusao' | 'desconsiderada'

/** Ajuste do gestor sobre as marcações do dia (a original continua guardada). */
export type AjustePonto = { tipo: TipoAjustePonto; hora: string; motivo: string; por: string; em: string }

export const TIPOS_ABONO = [
  { valor: 'atestado_medico', rotulo: 'Atestado médico' },
  { valor: 'falta_legal', rotulo: 'Falta legal (art. 473 da CLT: luto, casamento, doação de sangue...)' },
  { valor: 'acordo', rotulo: 'Abonada pela empresa' },
] as const

export type TipoAbono = (typeof TIPOS_ABONO)[number]['valor']

export type AbonoPonto = { tipo: TipoAbono; motivo: string; por: string; em: string }

export type RegistroPonto = {
  id: string
  funcionarioId: string
  data: string
  /** Marcações que valem (originais menos as desconsideradas, mais as incluídas). */
  batidas: string[]
  /** Marcações feitas no registrador — nunca mudam. */
  originais?: string[]
  /** Número sequencial de registro (NSR) de cada marcação original. */
  nsr?: Record<string, number>
  ajustes?: AjustePonto[]
  abono?: AbonoPonto | null
  observacao?: string | null
}

export type ApuracaoDia = {
  data: string
  batidas: string[]
  previsto: number
  trabalhado: number
  saldo: number
  atraso: number
  falta: boolean
  incompleto: boolean
  futuro: boolean
  foraDoContrato: boolean
  /** Falta ou atraso justificado (não desconta). */
  abonado: boolean
  /** Dia de folga da jornada (ou feriado de folga) com trabalho: as horas são extras a 100%. */
  trabalhoEmFolga: boolean
  /** Feriado em que a empresa não trabalha (calendário de feriados): não é dia previsto. */
  feriado: boolean
  /** Férias programadas (Pessoas › Férias) e sem marcação: não é dia previsto nem falta. */
  ferias: boolean
  /** Minutos de relógio trabalhados entre 22h e 5h. */
  noturno: number
  /** Avisos legais do dia, escritos por extenso. */
  alertas: string[]
}

export type ApuracaoMes = {
  dias: ApuracaoDia[]
  previsto: number
  trabalhado: number
  saldo: number
  /** Extras em dia de trabalho (50%): saldo positivo acima da tolerância. */
  extras: number
  /** Extras em dia de folga da jornada (100%). */
  extras100: number
  /** Soma dos dias com saldo negativo acima da tolerância (sem contar faltas). */
  debito: number
  /**
   * Jornada com banco de horas: crédito (extras 50%) menos débito (atrasos) do mês, em minutos.
   * Nesse caso extras e debito ficam zerados (não são pagos nem descontados no contracheque).
   */
  bancoHoras: number
  /** Regime da jornada usado na apuração. */
  compensacao: 'hora_extra' | 'banco_horas'
  /**
   * Dias úteis do mês inteiro (dentro do contrato): dias da escala menos os feriados de folga.
   * Base do VA e do VT: dias úteis − faltas + dias trabalhados em folga.
   */
  diasUteis: number
  /** Feriados de folga que caíram em dia da escala no mês. */
  feriadosNoMes: number
  /** Dias corridos de férias no mês (não são falta, não entram nos dias úteis nem no VA/VT). */
  diasFerias: number
  /** Dias de férias programadas em que houve marcação: contam como dia normal e pedem conferência. */
  diasFeriasComMarcacao: number
  /** Dias de folga (ou feriado) em que houve trabalho. */
  diasTrabalhoEmFolga: number
  faltas: number
  /** Semanas (segunda a domingo) com falta não justificada: perdem o DSR (Lei 605/1949). */
  semanasComFalta: number
  abonos: number
  noturno: number
  diasTrabalhados: number
  diasComAtraso: number
  incompletos: number
  /** Dias com algum alerta legal. */
  diasComAlerta: number
}

/** Marcações que valem: as originais, aplicados os ajustes em ordem. */
export function batidasEfetivas(originais: string[], ajustes: AjustePonto[] = []): string[] {
  const lista = new Set(originais)
  for (const a of ajustes) {
    if (a.tipo === 'inclusao') lista.add(a.hora)
    else lista.delete(a.hora)
  }
  return ordenarBatidas([...lista])
}

/** Ajustes necessários para as marcações atuais virarem as desejadas. */
export function planejarAjustes(atuais: string[], desejadas: string[]): { tipo: TipoAjustePonto; hora: string }[] {
  const atual = new Set(atuais)
  const desejado = new Set(desejadas)
  return [
    ...[...atual].filter((h) => !desejado.has(h)).map((hora) => ({ tipo: 'desconsiderada' as const, hora })),
    ...[...desejado].filter((h) => !atual.has(h)).map((hora) => ({ tipo: 'inclusao' as const, hora })),
  ]
}

/** Próxima marcação esperada: entrada quando o número de marcações é par. */
export function proximaMarcacao(batidas: string[]): 'Entrada' | 'Saída' {
  return batidas.length % 2 === 0 ? 'Entrada' : 'Saída'
}

export const ALERTA_MARCACAO_NAS_FERIAS = 'Marcação em dia de férias programadas: confira se as férias aconteceram.'

const INICIO_NOTURNO = 22 * 60
const FIM_NOTURNO = 5 * 60

/** Minutos de relógio entre 22h e 5h dentro dos pares de marcação. */
export function minutosNoturnos(batidas: string[]): number {
  const b = ordenarBatidas(batidas)
  let total = 0
  for (let i = 0; i + 1 < b.length; i += 2) {
    const inicio = minutosDaHora(b[i])
    const duracao = duracaoPeriodo(b[i], b[i + 1])
    for (let m = 0; m < duracao; m++) {
      const relogio = (inicio + m) % 1440
      if (relogio >= INICIO_NOTURNO || relogio < FIM_NOTURNO) total++
    }
  }
  return total
}

/** Maior intervalo entre um par de marcações e o seguinte. */
function maiorIntervalo(batidas: string[]): number {
  const b = ordenarBatidas(batidas)
  let maior = 0
  for (let i = 1; i + 1 < b.length; i += 2) maior = Math.max(maior, duracaoPeriodo(b[i], b[i + 1]))
  return maior
}

function alertasDoDia(batidas: string[], trabalhado: number, saldo: number, ultimaSaidaAnterior: string | null): string[] {
  const alertas: string[] = []
  if (batidas.length >= 2 && batidas.length % 2 === 0) {
    const intervalo = maiorIntervalo(batidas)
    if (trabalhado > 6 * 60 && intervalo < 60) alertas.push('Intervalo menor que 1h em jornada acima de 6h (art. 71 da CLT).')
    else if (trabalhado > 4 * 60 && trabalhado <= 6 * 60 && intervalo < 15) {
      alertas.push('Intervalo menor que 15 min em jornada de 4h a 6h (art. 71 §1º da CLT).')
    }
  }
  if (saldo > 120) alertas.push('Mais de 2h extras no dia (art. 59 da CLT).')
  if (ultimaSaidaAnterior && batidas.length) {
    const descanso = 1440 - minutosDaHora(ultimaSaidaAnterior) + minutosDaHora(batidas[0])
    if (descanso < 11 * 60) alertas.push('Descanso entre jornadas menor que 11h (art. 66 da CLT).')
  }
  return alertas
}

export function ordenarBatidas(batidas: string[]): string[] {
  return [...batidas]
    .filter((b) => !Number.isNaN(minutosDaHora(b)))
    .sort((a, b) => minutosDaHora(a) - minutosDaHora(b))
}

/** Soma dos pares entrada/saída. Batida sem par fica de fora. */
export function minutosTrabalhados(batidas: string[]): number {
  const b = ordenarBatidas(batidas)
  let total = 0
  for (let i = 0; i + 1 < b.length; i += 2) total += duracaoPeriodo(b[i], b[i + 1])
  return total
}

export function diasDaCompetencia(competencia: string): string[] {
  const [a, m] = competencia.split('-').map(Number)
  const ultimo = new Date(Date.UTC(a, m, 0)).getUTCDate()
  return Array.from({ length: ultimo }, (_, i) => `${competencia}-${String(i + 1).padStart(2, '0')}`)
}

type JornadaApuracao = Pick<Jornada, 'periodos' | 'dias' | 'toleranciaMinutos'> & Partial<Pick<Jornada, 'compensacao'>>

export function apurarDia(
  data: string,
  registro: Pick<RegistroPonto, 'batidas' | 'abono'> | undefined,
  jornada: JornadaApuracao | null,
  opcoes: { hoje: string; admissao?: string | null; desligamento?: string | null; ultimaSaidaAnterior?: string | null; feriado?: boolean; ferias?: boolean }
): ApuracaoDia {
  const batidas = ordenarBatidas(registro?.batidas ?? [])
  const foraDoContrato =
    (!!opcoes.admissao && data < opcoes.admissao) || (!!opcoes.desligamento && data > opcoes.desligamento)
  const futuro = data > opcoes.hoje
  // Feriado de folga: não é dia previsto (não conta falta); trabalhar nele vira extra a 100%.
  const feriado = !!opcoes.feriado
  // Férias: sem marcação, o dia não é previsto. Com marcação (férias que não aconteceram), vale como dia
  // normal, com alerta: nem falta, nem extra a 100% por engano.
  const ferias = !!opcoes.ferias && !foraDoContrato && !batidas.length
  const marcouNasFerias = !!opcoes.ferias && !foraDoContrato && batidas.length > 0
  const previsto = jornada && !foraDoContrato && !feriado && !ferias ? minutosPrevistosNoDia(jornada, data) : 0
  const trabalhado = minutosTrabalhados(batidas)
  const entrada = jornada ? entradaPrevista(jornada) : null
  const tolerancia = jornada?.toleranciaMinutos ?? 0
  const atrasoBruto =
    entrada && batidas.length && previsto > 0 ? minutosDaHora(batidas[0]) - minutosDaHora(entrada) : 0
  const incompleto = batidas.length % 2 === 1
  const abonado = !!registro?.abono && previsto > 0
  // Hoje o dia ainda não acabou: não é falta e só entra no saldo com as batidas completas.
  const hojeEmAberto = data === opcoes.hoje && (batidas.length === 0 || incompleto)
  const contaSaldo = !futuro && !foraDoContrato && !hojeEmAberto
  // Abonado: o que faltou não desconta; o que passou do previsto continua extra.
  const saldoBruto = contaSaldo ? trabalhado - previsto : 0
  const saldo = abonado ? Math.max(0, saldoBruto) : saldoBruto
  return {
    data,
    batidas,
    previsto: hojeEmAberto ? 0 : previsto,
    trabalhado,
    saldo,
    atraso: !abonado && atrasoBruto > tolerancia ? atrasoBruto : 0,
    falta: !abonado && contaSaldo && previsto > 0 && batidas.length === 0,
    incompleto,
    futuro,
    foraDoContrato,
    abonado,
    trabalhoEmFolga: contaSaldo && previsto === 0 && trabalhado > 0,
    feriado,
    ferias,
    noturno: minutosNoturnos(batidas),
    alertas: [
      ...(marcouNasFerias ? [ALERTA_MARCACAO_NAS_FERIAS] : []),
      ...(contaSaldo && !incompleto ? alertasDoDia(batidas, trabalhado, saldo, opcoes.ultimaSaidaAnterior ?? null) : []),
    ],
  }
}

/** Período de férias programado (Pessoas › Férias). */
export type PeriodoFerias = { inicio: string; dias: number }

/** A data cai dentro de alguma das férias? */
export function estaDeFerias(data: string, ferias: readonly PeriodoFerias[]): boolean {
  return ferias.some((f) => {
    if (!f.inicio || data < f.inicio) return false
    const [a, m, d] = f.inicio.slice(0, 10).split('-').map(Number)
    return data < new Date(Date.UTC(a, m - 1, d + (Number(f.dias) || 0))).toISOString().slice(0, 10)
  })
}

/** Segunda-feira da semana da data (chave da semana para o DSR). */
function semanaDe(data: string): string {
  const [a, m, d] = data.split('-').map(Number)
  const dia = new Date(Date.UTC(a, m - 1, d))
  const recuo = (dia.getUTCDay() + 6) % 7
  dia.setUTCDate(dia.getUTCDate() - recuo)
  return dia.toISOString().slice(0, 10)
}

export function apurarMes(
  competencia: string,
  registros: Pick<RegistroPonto, 'data' | 'batidas' | 'abono'>[],
  jornada: JornadaApuracao | null,
  opcoes: {
    hoje: string
    admissao?: string | null
    desligamento?: string | null
    ultimaSaidaMesAnterior?: string | null
    /** Datas de feriado em que a empresa não trabalha (Pessoas › Feriados). */
    feriadosFolga?: readonly string[]
    /** Férias programadas do funcionário (Pessoas › Férias): os dias não são previstos nem viram falta. */
    ferias?: readonly PeriodoFerias[]
  }
): ApuracaoMes {
  const porData = new Map(registros.map((r) => [r.data.slice(0, 10), r]))
  const tolerancia = jornada?.toleranciaMinutos ?? 0
  const feriados = new Set(opcoes.feriadosFolga ?? [])
  const { ferias = [], ...opcoesDoDia } = opcoes
  let ultimaSaida: string | null = opcoes.ultimaSaidaMesAnterior ?? null
  const dias = diasDaCompetencia(competencia).map((d) => {
    const dia = apurarDia(d, porData.get(d), jornada, { ...opcoesDoDia, ultimaSaidaAnterior: ultimaSaida, feriado: feriados.has(d), ferias: estaDeFerias(d, ferias) })
    ultimaSaida = dia.batidas.length && !dia.incompleto ? dia.batidas[dia.batidas.length - 1] : null
    return dia
  })
  const resumo: ApuracaoMes = {
    dias,
    previsto: 0,
    trabalhado: 0,
    saldo: 0,
    extras: 0,
    extras100: 0,
    debito: 0,
    bancoHoras: 0,
    compensacao: jornada?.compensacao === 'banco_horas' ? 'banco_horas' : 'hora_extra',
    diasUteis: 0,
    feriadosNoMes: 0,
    diasFerias: 0,
    diasFeriasComMarcacao: 0,
    diasTrabalhoEmFolga: 0,
    faltas: 0,
    semanasComFalta: 0,
    abonos: 0,
    noturno: 0,
    diasTrabalhados: 0,
    diasComAtraso: 0,
    incompletos: 0,
    diasComAlerta: 0,
  }
  const semanas = new Set<string>()
  for (const d of dias) {
    // Dias úteis do mês inteiro (inclusive os que ainda vão chegar): base do VA/VT.
    if (d.ferias) resumo.diasFerias++
    else if (d.alertas.includes(ALERTA_MARCACAO_NAS_FERIAS)) resumo.diasFeriasComMarcacao++
    if (!d.foraDoContrato && !d.ferias && jornada && minutosPrevistosNoDia(jornada, d.data) > 0) {
      if (d.feriado) resumo.feriadosNoMes++
      else resumo.diasUteis++
    }
    if (d.futuro || d.foraDoContrato) continue
    if (d.trabalhoEmFolga) resumo.diasTrabalhoEmFolga++
    resumo.previsto += d.previsto
    resumo.trabalhado += d.trabalhado
    resumo.saldo += d.saldo
    resumo.noturno += d.noturno
    if (d.falta) {
      resumo.faltas++
      semanas.add(semanaDe(d.data))
    }
    if (d.abonado) resumo.abonos++
    if (d.batidas.length) resumo.diasTrabalhados++
    if (d.atraso > 0) resumo.diasComAtraso++
    if (d.incompleto) resumo.incompletos++
    if (d.alertas.length) resumo.diasComAlerta++
    if (d.trabalhoEmFolga) resumo.extras100 += d.saldo
    else if (!d.falta && d.saldo > tolerancia) resumo.extras += d.saldo
    if (!d.falta && d.saldo < -tolerancia) resumo.debito += -d.saldo
  }
  resumo.semanasComFalta = semanas.size
  // Banco de horas: o que passou e o que faltou no dia útil vão para o banco (não pagam nem descontam).
  // Trabalho em folga (extras100) e faltas do dia inteiro seguem como antes.
  if (resumo.compensacao === 'banco_horas') {
    resumo.bancoHoras = resumo.extras - resumo.debito
    resumo.extras = 0
    resumo.debito = 0
  }
  return resumo
}

/** Domingos da competência (dias de repouso semanal remunerado). */
export function domingosDaCompetencia(competencia: string): number {
  return diasDaCompetencia(competencia).filter((d) => diaDaSemana(d) === 'dom').length
}

/** Valida uma batida digitada à mão. */
export function validarBatida(hora: string): string {
  return Number.isNaN(minutosDaHora(hora)) ? 'Horário inválido. Use HH:MM, ex.: 08:02.' : ''
}
