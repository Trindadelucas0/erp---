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
 *
 * O dia da apuração é o do turno: a saída da madrugada conta no dia em que o turno começou (ver turnos.ts).
 */
import {
  diaDaSemana,
  entradaPrevista,
  minutosDaHora,
  minutosPrevistosNoDia,
  type Jornada,
} from './jornadas'
import { jornadaPassaDaMeiaNoite, marcacoesPorTurno, somarDias, type MarcacaoTurno } from './turnos'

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
  /** Dia em que o turno começou. */
  data: string
  /** Horas do turno, na ordem em que aconteceram (depois da meia-noite vêm no fim). */
  batidas: string[]
  /** As mesmas marcações, com o dia em que cada uma foi feita. */
  marcacoes: MarcacaoTurno[]
  previsto: number
  trabalhado: number
  saldo: number
  atraso: number
  falta: boolean
  incompleto: boolean
  futuro: boolean
  /** Turno que ainda não terminou (hoje, ou o que começou ontem e passa da meia-noite): não é falta nem débito. */
  emAberto: boolean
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
  return somarNoturno(ordenarBatidas(batidas).map(minutosDaHora))
}

// Daqui para baixo as contas usam minutos em sequência (passam de 1440 depois da meia-noite, ver turnos.ts).

function somarNoturno(minutos: number[]): number {
  let total = 0
  for (let i = 0; i + 1 < minutos.length; i += 2) {
    for (let m = minutos[i]; m < minutos[i + 1]; m++) {
      const relogio = ((m % 1440) + 1440) % 1440
      if (relogio >= INICIO_NOTURNO || relogio < FIM_NOTURNO) total++
    }
  }
  return total
}

function somarTrabalhado(minutos: number[]): number {
  let total = 0
  for (let i = 0; i + 1 < minutos.length; i += 2) total += minutos[i + 1] - minutos[i]
  return total
}

/** Maior intervalo entre um par de marcações e o seguinte. */
function maiorIntervalo(minutos: number[]): number {
  let maior = 0
  for (let i = 1; i + 1 < minutos.length; i += 2) maior = Math.max(maior, minutos[i + 1] - minutos[i])
  return maior
}

/** `ultimaSaidaAnterior`: minuto da saída do turno de ontem, contado desde a 00:00 de ontem. */
function alertasDoDia(minutos: number[], trabalhado: number, saldo: number, ultimaSaidaAnterior: number | null): string[] {
  const alertas: string[] = []
  if (minutos.length >= 2 && minutos.length % 2 === 0) {
    const intervalo = maiorIntervalo(minutos)
    if (trabalhado > 6 * 60 && intervalo < 60) alertas.push('Intervalo menor que 1h em jornada acima de 6h (art. 71 da CLT).')
    else if (trabalhado > 4 * 60 && trabalhado <= 6 * 60 && intervalo < 15) {
      alertas.push('Intervalo menor que 15 min em jornada de 4h a 6h (art. 71 §1º da CLT).')
    }
  }
  if (saldo > 120) alertas.push('Mais de 2h extras no dia (art. 59 da CLT).')
  if (ultimaSaidaAnterior != null && minutos.length) {
    const descanso = 1440 - ultimaSaidaAnterior + minutos[0]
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
  return somarTrabalhado(ordenarBatidas(batidas).map(minutosDaHora))
}

export function diasDaCompetencia(competencia: string): string[] {
  const [a, m] = competencia.split('-').map(Number)
  const ultimo = new Date(Date.UTC(a, m, 0)).getUTCDate()
  return Array.from({ length: ultimo }, (_, i) => `${competencia}-${String(i + 1).padStart(2, '0')}`)
}

type JornadaApuracao = Pick<Jornada, 'periodos' | 'dias' | 'toleranciaMinutos'> & Partial<Pick<Jornada, 'compensacao'>>

export function apurarDia(
  data: string,
  turno: { marcacoes: MarcacaoTurno[]; abono?: RegistroPonto['abono'] },
  jornada: JornadaApuracao | null,
  opcoes: { hoje: string; admissao?: string | null; desligamento?: string | null; ultimaSaidaAnterior?: number | null; feriado?: boolean; ferias?: boolean }
): ApuracaoDia {
  const { marcacoes, abono } = turno
  const batidas = marcacoes.map((m) => m.hora)
  const minutos = marcacoes.map((m) => m.minuto)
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
  const trabalhado = somarTrabalhado(minutos)
  const entrada = jornada ? entradaPrevista(jornada) : null
  const tolerancia = jornada?.toleranciaMinutos ?? 0
  const atrasoBruto =
    entrada && batidas.length && previsto > 0 ? minutos[0] - minutosDaHora(entrada) : 0
  const incompleto = batidas.length % 2 === 1
  const abonado = !!abono && previsto > 0
  // Hoje o dia ainda não acabou: não é falta e só entra no saldo com as batidas completas.
  // O turno que começou ontem e passa da meia-noite pode estar acontecendo agora.
  const emAberto =
    (data === opcoes.hoje && (batidas.length === 0 || incompleto)) ||
    (incompleto && data === somarDias(opcoes.hoje, -1) && jornadaPassaDaMeiaNoite(jornada))
  const contaSaldo = !futuro && !foraDoContrato && !emAberto
  // Abonado: o que faltou não desconta; o que passou do previsto continua extra.
  const saldoBruto = contaSaldo ? trabalhado - previsto : 0
  const saldo = abonado ? Math.max(0, saldoBruto) : saldoBruto
  return {
    data,
    batidas,
    marcacoes,
    previsto: emAberto ? 0 : previsto,
    trabalhado,
    saldo,
    atraso: !abonado && atrasoBruto > tolerancia ? atrasoBruto : 0,
    falta: !abonado && contaSaldo && previsto > 0 && batidas.length === 0,
    incompleto,
    futuro,
    emAberto,
    foraDoContrato,
    abonado,
    trabalhoEmFolga: contaSaldo && previsto === 0 && trabalhado > 0,
    feriado,
    ferias,
    noturno: somarNoturno(minutos),
    alertas: [
      ...(marcouNasFerias ? [ALERTA_MARCACAO_NAS_FERIAS] : []),
      ...(contaSaldo && !incompleto ? alertasDoDia(minutos, trabalhado, saldo, opcoes.ultimaSaidaAnterior ?? null) : []),
    ],
  }
}

/** Período de férias programado (Pessoas › Férias). */
export type PeriodoFerias = { inicio: string; dias: number }

/** A data cai dentro de alguma das férias? */
export function estaDeFerias(data: string, ferias: readonly PeriodoFerias[]): boolean {
  return ferias.some((f) => {
    if (!f.inicio || data < f.inicio) return false
    return data < somarDias(f.inicio, Number(f.dias) || 0)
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

/**
 * Apura o mês. Passe todos os registros do funcionário (ou ao menos os dias vizinhos ao mês): o turno
 * que passa da meia-noite no último dia termina no mês seguinte.
 */
export function apurarMes(
  competencia: string,
  registros: Pick<RegistroPonto, 'data' | 'batidas' | 'abono'>[],
  jornada: JornadaApuracao | null,
  opcoes: {
    hoje: string
    admissao?: string | null
    desligamento?: string | null
    /** Datas de feriado em que a empresa não trabalha (Pessoas › Feriados). */
    feriadosFolga?: readonly string[]
    /** Férias programadas do funcionário (Pessoas › Férias): os dias não são previstos nem viram falta. */
    ferias?: readonly PeriodoFerias[]
  }
): ApuracaoMes {
  const datas = diasDaCompetencia(competencia)
  const vespera = somarDias(datas[0], -1)
  const abonos = new Map(registros.map((r) => [r.data.slice(0, 10), r.abono]))
  const turnos = marcacoesPorTurno(registros, jornada, vespera, datas[datas.length - 1])
  const tolerancia = jornada?.toleranciaMinutos ?? 0
  const feriados = new Set(opcoes.feriadosFolga ?? [])
  const { ferias = [], ...opcoesDoDia } = opcoes
  const saidaDo = (m: MarcacaoTurno[]) => (m.length && m.length % 2 === 0 ? m[m.length - 1].minuto : null)
  let ultimaSaida = saidaDo(turnos.get(vespera) ?? [])
  const dias = datas.map((d) => {
    const marcacoes = turnos.get(d) ?? []
    const dia = apurarDia(d, { marcacoes, abono: abonos.get(d) }, jornada, { ...opcoesDoDia, ultimaSaidaAnterior: ultimaSaida, feriado: feriados.has(d), ferias: estaDeFerias(d, ferias) })
    ultimaSaida = saidaDo(marcacoes)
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
