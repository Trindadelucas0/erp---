/**
 * De qual turno é cada marcação de ponto.
 *
 * O registrador grava a marcação no dia e na hora em que ela aconteceu, e isso nunca muda (Portaria
 * 671: é o que vai no AFD, no AEJ e no comprovante). Para a apuração, a saída da madrugada pertence ao
 * dia em que o turno começou: quem entra às 22:00 do dia 1 e sai às 06:00 do dia 2 trabalhou no dia 1.
 *
 * Aqui só se calcula essa ligação, na hora de apurar. Nada é gravado, então vale também para as
 * marcações antigas.
 *
 *  - Jornada que passa da meia-noite: a virada do dia fica no meio da folga entre um turno e o
 *    seguinte (22:00–06:00 → 14:00). Tudo o que vem antes da virada é do turno do dia anterior.
 *  - Outras jornadas (ou sem jornada): a marcação da madrugada só passa para o dia anterior quando
 *    fecha uma entrada que ficou aberta (extra que terminou às 00:30) ou continua o mesmo turno.
 *  - Jornada que começa logo depois da meia-noite: quem chega adiantado, ainda na véspera (23:55),
 *    está no turno do dia seguinte.
 */
import { duracaoPeriodo, minutosDaHora, type Jornada } from './jornadas'

export type MarcacaoTurno = {
  /** Dia em que a marcação foi feita (o do registrador). */
  data: string
  hora: string
  /** Minutos desde a 00:00 do dia do turno: negativo na véspera, 1440 ou mais no dia seguinte. */
  minuto: number
}

const DIA = 1440
/** Fora da jornada noturna, até que hora uma saída ainda pode ser do dia anterior. */
const FIM_DA_MADRUGADA = 5 * 60
/** Uma entrada só é fechada na madrugada se a última marcação foi há menos que isto. */
const ESPERA_MAXIMA = 14 * 60
/** Volta de intervalo na madrugada: até este tempo depois da última marcação ainda é o mesmo turno. */
const INTERVALO_MAXIMO = 2 * 60
/** Antecedência com que se aceita a chegada para o turno que começa logo depois da meia-noite. */
const ANTECEDENCIA = 3 * 60

type JornadaTurno = Pick<Jornada, 'periodos'>

export function somarDias(iso: string, dias: number): string {
  const [a, m, d] = iso.slice(0, 10).split('-').map(Number)
  return new Date(Date.UTC(a, m - 1, d + dias)).toISOString().slice(0, 10)
}

/** Entrada prevista e fim do turno, em minutos desde a 00:00 do dia em que ele começa. */
function horarioDoTurno(jornada: JornadaTurno | null): { entrada: number; fim: number } | null {
  const trabalho = (jornada?.periodos ?? []).filter((p) => p.tipo === 'trabalho')
  if (!trabalho.length) return null
  const entrada = minutosDaHora(trabalho[0].inicio)
  if (Number.isNaN(entrada)) return null
  let fim = entrada
  trabalho.forEach((p, i) => {
    if (i > 0) fim += duracaoPeriodo(trabalho[i - 1].fim, p.inicio)
    fim += duracaoPeriodo(p.inicio, p.fim)
  })
  return { entrada, fim }
}

/** A jornada termina à meia-noite ou depois dela? */
export function jornadaPassaDaMeiaNoite(jornada: JornadaTurno | null): boolean {
  const turno = horarioDoTurno(jornada)
  return !!turno && turno.fim >= DIA
}

/**
 * Marcações de cada dia de turno entre `inicio` e `fim`, na ordem em que aconteceram.
 * Passe os registros do funcionário também dos dias vizinhos: o turno do último dia do mês
 * termina no primeiro dia do mês seguinte.
 */
export function marcacoesPorTurno(
  registros: readonly { data: string; batidas?: readonly string[] | null }[],
  jornada: JornadaTurno | null,
  inicio: string,
  fim: string
): Map<string, MarcacaoTurno[]> {
  const porDia = new Map(registros.map((r) => [r.data.slice(0, 10), r.batidas ?? []]))
  // Dois dias antes: para saber se a véspera do início ficou aberta, a madrugada dela já precisa estar no lugar.
  const primeiro = somarDias(inicio, -2)
  const ultimo = somarDias(fim, 1)
  const turnos = new Map<string, MarcacaoTurno[]>()
  for (let d = primeiro; d <= ultimo; d = somarDias(d, 1)) turnos.set(d, [])

  const horario = horarioDoTurno(jornada)
  const noturno = !!horario && horario.fim >= DIA
  const virada = horario ? horario.fim - DIA + (DIA - (horario.fim - horario.entrada)) / 2 : 0
  const limiteDaMadrugada = horario ? Math.min(FIM_DA_MADRUGADA, horario.entrada - ANTECEDENCIA) : FIM_DA_MADRUGADA
  const adiantadoDesde = horario && !noturno && horario.entrada < ANTECEDENCIA ? DIA + horario.entrada - ANTECEDENCIA : Infinity

  for (const dia of turnos.keys()) {
    const doDia = turnos.get(dia)!
    const anterior = turnos.get(somarDias(dia, -1))
    const seguinte = turnos.get(somarDias(dia, 1))
    const horas = (porDia.get(dia) ?? [])
      .map((hora) => ({ hora, minuto: minutosDaHora(hora) }))
      .filter((x) => !Number.isNaN(x.minuto))
      .sort((a, b) => a.minuto - b.minuto)
    let naMadrugada = true
    for (const { hora, minuto } of horas) {
      if (noturno ? minuto < virada : naMadrugada && minuto < limiteDaMadrugada && continuaOTurno(anterior, minuto)) {
        anterior?.push({ data: dia, hora, minuto: minuto + DIA })
        continue
      }
      naMadrugada = false
      if (minuto >= adiantadoDesde) seguinte?.push({ data: dia, hora, minuto: minuto - DIA })
      else doDia.push({ data: dia, hora, minuto })
    }
  }
  for (const dia of [...turnos.keys()]) if (dia < inicio || dia > fim) turnos.delete(dia)
  return turnos
}

/** A marcação da madrugada fecha uma entrada aberta na véspera, ou volta de um intervalo dela? */
function continuaOTurno(anterior: MarcacaoTurno[] | undefined, minuto: number): boolean {
  const ultima = anterior?.[anterior.length - 1]
  if (!anterior || !ultima) return false
  const espera = minuto + DIA - ultima.minuto
  return espera <= (anterior.length % 2 === 1 ? ESPERA_MAXIMA : INTERVALO_MAXIMO)
}