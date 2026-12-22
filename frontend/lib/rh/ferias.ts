/**
 * Férias (CLT): a cada 12 meses de contrato (período aquisitivo) o funcionário
 * ganha até 30 dias, que devem ser gozados nos 12 meses seguintes (período concessivo).
 *  - faltas sem justificativa no período reduzem o direito (art. 130);
 *  - até 3 partes: uma com 14+ dias, as outras com 5+ (art. 134 §1º);
 *  - não pode começar nos 2 dias antes de feriado ou do descanso semanal (art. 134 §3º);
 *  - aviso ao funcionário com 30 dias de antecedência (art. 135);
 *  - pode vender 1/3 do direito (abono, art. 143) e recebe com 1/3 a mais (CF art. 7º, XVII);
 *  - pagamento até 2 dias antes do início (art. 145);
 *  - férias fora do período concessivo são pagas em dobro (art. 137).
 */
import { apurarMes, type PeriodoFerias, type RegistroPonto } from './ponto'
import type { Jornada } from './jornadas'
import { somarDias } from './turnos'

export type ProgramacaoFerias = {
  id: string
  funcionarioId: string
  /** Início do período aquisitivo a que as férias se referem. */
  periodoAquisitivoInicio: string
  inicio: string
  dias: number
  abonoDias: number
  observacao?: string | null
}

export type PeriodoAquisitivo = {
  inicio: string
  fim: string
  limiteConcessivo: string
  completo: boolean
  direito: number
  usados: number
  saldo: number
  vencido: boolean
  programacoes: ProgramacaoFerias[]
  /** Faltas sem justificativa no período (do controle de ponto). */
  faltas: number
}

export const DIAS_DIREITO = 30
export const MAX_ABONO = 10

/** Dias de férias conforme as faltas sem justificativa no período aquisitivo (art. 130). */
export function diasDeDireito(faltas: number): number {
  if (faltas <= 5) return 30
  if (faltas <= 14) return 24
  if (faltas <= 23) return 18
  if (faltas <= 32) return 12
  return 0
}

/** Abono pecuniário: até 1/3 do direito (art. 143). */
export function maximoAbono(direito: number): number {
  return Math.floor(direito / 3)
}

/**
 * Desde quando as faltas do funcionário podem ser contadas: o dia da primeira marcação dele.
 * Antes disso ele não usava o ponto (admitido antes de a empresa começar a usar), e a ausência
 * de marcação não prova falta. Sem nenhuma marcação: null (não há falta a contar).
 */
export function inicioDoUsoDoPonto(registros: Pick<RegistroPonto, 'data' | 'batidas'>[]): string | null {
  let primeira: string | null = null
  for (const r of registros) {
    const data = r.data.slice(0, 10)
    if (r.batidas?.length && (!primeira || data < primeira)) primeira = data
  }
  return primeira
}

/** Faltas sem justificativa entre duas datas, pela apuração do ponto (registros de um funcionário só). */
export function faltasNoPeriodo(
  registros: Pick<RegistroPonto, 'data' | 'batidas' | 'abono'>[],
  jornada: Pick<Jornada, 'periodos' | 'dias' | 'toleranciaMinutos'> | null,
  inicio: string,
  fim: string,
  opcoes: { hoje: string; admissao?: string | null; desligamento?: string | null; feriadosFolga?: readonly string[]; ferias?: readonly PeriodoFerias[] }
): number {
  const usoDoPonto = inicioDoUsoDoPonto(registros)
  if (!jornada || !usoDoPonto) return 0
  const desde = inicio > usoDoPonto ? inicio : usoDoPonto
  let faltas = 0
  let competencia = desde.slice(0, 7)
  const ultima = (fim < opcoes.hoje ? fim : opcoes.hoje).slice(0, 7)
  while (competencia <= ultima) {
    const apuracao = apurarMes(competencia, registros, jornada, opcoes)
    faltas += apuracao.dias.filter((d) => d.falta && d.data >= desde && d.data <= fim).length
    const [a, m] = competencia.split('-').map(Number)
    competencia = m === 12 ? `${a + 1}-01` : `${a}-${String(m + 1).padStart(2, '0')}`
  }
  return faltas
}

function somarAnos(iso: string, anos: number): string {
  const [a, m, d] = iso.slice(0, 10).split('-').map(Number)
  return new Date(Date.UTC(a + anos, m - 1, d)).toISOString().slice(0, 10)
}

export function fimDasFerias(inicio: string, dias: number): string {
  return somarDias(inicio, dias - 1)
}

export function statusProgramacao(p: Pick<ProgramacaoFerias, 'inicio' | 'dias'>, hoje: string) {
  const fim = fimDasFerias(p.inicio, p.dias)
  if (hoje < p.inicio) return 'programada' as const
  if (hoje > fim) return 'concluida' as const
  return 'em_gozo' as const
}

export const ROTULO_STATUS_FERIAS = { programada: 'Programada', em_gozo: 'Em férias', concluida: 'Concluída' } as const

/** Períodos aquisitivos desde a admissão até hoje (ou desligamento). */
export function periodosAquisitivos(
  admissao: string,
  hoje: string,
  programacoes: ProgramacaoFerias[],
  desligamento?: string | null,
  contarFaltas?: (inicio: string, fim: string) => number
): PeriodoAquisitivo[] {
  const limite = desligamento && desligamento < hoje ? desligamento : hoje
  const periodos: PeriodoAquisitivo[] = []
  let inicio = admissao.slice(0, 10)
  while (inicio <= limite && periodos.length < 60) {
    const fim = somarDias(somarAnos(inicio, 1), -1)
    const completo = fim < limite
    const proprias = programacoes.filter((p) => p.periodoAquisitivoInicio === inicio)
    const usados = proprias.reduce((s, p) => s + p.dias + (p.abonoDias || 0), 0)
    const limiteConcessivo = somarDias(somarAnos(fim, 1), 0)
    const faltas = contarFaltas ? contarFaltas(inicio, fim) : 0
    const direito = diasDeDireito(faltas)
    periodos.push({
      inicio,
      fim,
      limiteConcessivo,
      completo,
      direito,
      usados,
      saldo: Math.max(0, direito - usados),
      vencido: completo && hoje > limiteConcessivo && direito - usados > 0,
      programacoes: proprias.sort((a, b) => a.inicio.localeCompare(b.inicio)),
      faltas,
    })
    inicio = somarAnos(inicio, 1)
  }
  return periodos
}

export function validarProgramacao(
  nova: Omit<ProgramacaoFerias, 'id'>,
  periodo: PeriodoAquisitivo | undefined,
  outrasDoPeriodo: ProgramacaoFerias[],
  todasDoFuncionario: ProgramacaoFerias[] = []
): string[] {
  const erros: string[] = []
  if (!periodo) return ['Escolha o período aquisitivo.']
  if (periodo.direito === 0) return [`Com ${periodo.faltas} faltas sem justificativa no período, o funcionário perdeu o direito a estas férias (art. 130 da CLT).`]
  if (!nova.inicio) erros.push('Informe a data de início.')
  if (!Number.isInteger(nova.dias) || nova.dias < 5) erros.push('As férias precisam ter pelo menos 5 dias.')
  const abonoMaximo = maximoAbono(periodo.direito)
  const abonoAnterior = outrasDoPeriodo.reduce((s, p) => s + (p.abonoDias || 0), 0)
  if (!Number.isInteger(nova.abonoDias) || nova.abonoDias < 0 || nova.abonoDias + abonoAnterior > abonoMaximo) {
    erros.push(`O abono (venda de dias) é de no máximo 1/3 do direito: ${abonoMaximo} dias neste período (art. 143).`)
  }
  const usados = outrasDoPeriodo.reduce((s, p) => s + p.dias + (p.abonoDias || 0), 0)
  const saldo = periodo.direito - usados
  if (nova.dias + nova.abonoDias > saldo) erros.push(`Saldo do período: ${saldo} dias. Pedido: ${nova.dias + nova.abonoDias}.`)
  const partes = [...outrasDoPeriodo.map((p) => p.dias), nova.dias]
  if (partes.length > 3) erros.push('As férias podem ser divididas em no máximo 3 partes (art. 134 §1º).')
  const totalGozo = partes.reduce((s, d) => s + d, 0) + abonoAnterior + nova.abonoDias
  if (totalGozo >= periodo.direito && !partes.some((d) => d >= 14)) {
    erros.push('Uma das partes precisa ter pelo menos 14 dias (art. 134 §1º).')
  }
  // Ainda sobra saldo, mas a parte de 14 dias não cabe mais nele: recusa agora, enquanto dá para corrigir.
  const restante = periodo.direito - totalGozo
  if (periodo.direito >= 14 && restante > 0 && !partes.some((d) => d >= 14) && (restante < 14 || partes.length >= 3)) {
    erros.push(
      `Assim sobrariam ${restante} dia${restante > 1 ? 's' : ''} e nenhuma parte teria 14 dias, como a lei exige (art. 134 §1º). ` +
        'Programe agora pelo menos 14 dias, ou menos dias, deixando 14 ou mais para outra parte.'
    )
  }
  if (nova.inicio) {
    const [a, m, d] = nova.inicio.split('-').map(Number)
    const diaSemana = new Date(Date.UTC(a, m - 1, d)).getUTCDay()
    if (diaSemana === 5 || diaSemana === 6) {
      erros.push('As férias não podem começar nos 2 dias antes do descanso semanal (sexta ou sábado) — art. 134 §3º. Confira também os feriados.')
    }
  }
  if (nova.inicio && nova.dias > 0) {
    const fim = fimDasFerias(nova.inicio, nova.dias)
    const conflito = todasDoFuncionario.find((p) => !(fim < p.inicio || nova.inicio > fimDasFerias(p.inicio, p.dias)))
    if (conflito) erros.push(`Conflita com as férias de ${conflito.inicio.split('-').reverse().join('/')}.`)
  }
  return erros
}

/** Data limite para pagar as férias: 2 dias antes do início (art. 145). */
export function dataPagamentoFerias(inicio: string): string {
  return somarDias(inicio, -2)
}

/** Valor estimado: dias de descanso + abono, cada um com 1/3 constitucional. */
export function valorEstimadoFerias(salarioMensal: number, dias: number, abonoDias: number) {
  const diaria = salarioMensal / 30
  const ferias = diaria * dias
  const terco = ferias / 3
  const abono = diaria * abonoDias
  const tercoAbono = abono / 3
  const r = (v: number) => Math.round(v * 100) / 100
  return { ferias: r(ferias), terco: r(terco), abono: r(abono), tercoAbono: r(tercoAbono), total: r(ferias + terco + abono + tercoAbono) }
}

/** Avisos que não impedem programar, mas o RH precisa saber. */
export function avisosProgramacao(nova: Pick<ProgramacaoFerias, 'inicio' | 'dias'>, periodo: PeriodoAquisitivo | undefined, hoje: string): string[] {
  const avisos: string[] = []
  if (!nova.inicio) return avisos
  if (nova.inicio < somarDias(hoje, 30)) {
    avisos.push('Menos de 30 dias de antecedência: a CLT exige avisar o funcionário por escrito 30 dias antes (art. 135).')
  }
  if (periodo && fimDasFerias(nova.inicio, nova.dias || 1) > periodo.limiteConcessivo) {
    avisos.push(`Termina depois do limite (${periodo.limiteConcessivo.split('-').reverse().join('/')}): os dias fora do prazo são pagos em dobro (art. 137).`)
  }
  if (periodo && !periodo.completo) avisos.push('Período aquisitivo ainda em formação: são férias antecipadas.')
  return avisos
}