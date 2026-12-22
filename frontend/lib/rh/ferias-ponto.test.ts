/** Férias e ponto juntos: dia de férias não é falta, e as faltas que reduzem o direito são só as de verdade. */
import { describe, expect, it } from 'vitest'
import { calcularContracheque, CONFIG_FOLHA_PADRAO, type RegraSalario } from './folha'
import { faltasNoPeriodo, inicioDoUsoDoPonto, periodosAquisitivos, validarProgramacao, type ProgramacaoFerias } from './ferias'
import { feriadosDoAno, datasDeFolga } from './feriados'
import { JORNADA_VAZIA, diaDaSemana } from './jornadas'
import { apurarMes, diasDaCompetencia } from './ponto'

const jornada = { ...JORNADA_VAZIA, nome: 'Comercial', compensacao: 'hora_extra' as const }
const DIA_CHEIO = ['08:00', '12:00', '13:00', '17:00']
const regra: RegraSalario = {
  id: 'r1',
  nome: 'Auxiliar',
  cargoIds: ['c1'],
  base: 'fixo',
  valorFixo: 3000,
  regraComissaoId: null,
  valeAlimentacaoDia: 20,
  adicionais: [],
}

const contracheque = (apuracao: ReturnType<typeof apurarMes>) =>
  calcularContracheque({
    competencia: '2026-09',
    funcionario: { id: 'f1', nome: 'Pessoa Teste', dataAdmissao: '2024-01-02' },
    regra,
    comissao: null,
    config: CONFIG_FOLHA_PADRAO,
    apuracao,
    baseComissao: 0,
  })

describe('férias no ponto e no contracheque (item 3)', () => {
  it('mês inteiro de férias: sem falta, sem débito, sem perder DSR; avisa no contracheque', () => {
    const m = apurarMes('2026-09', [], jornada, { hoje: '2026-10-05', admissao: '2024-01-02', ferias: [{ inicio: '2026-09-01', dias: 30 }] })
    expect(m).toMatchObject({ faltas: 0, semanasComFalta: 0, debito: 0, saldo: 0, previsto: 0, diasUteis: 0, diasFerias: 30 })
    const c = contracheque(m)
    expect(c.descontos.map((d) => d.descricao)).toEqual(['INSS'])
    expect(c.proventos.map((p) => p.descricao)).toEqual(['Salário base'])
    expect(c.avisos.join(' ')).toMatch(/Férias: 30 dias neste mês.*contador/)
  })

  it('férias de parte do mês: só os dias delas saem; a falta fora delas continua', () => {
    const uteis = diasDaCompetencia('2026-09').filter((d) => jornada.dias.includes(diaDaSemana(d)))
    const registros = uteis.filter((d) => d > '2026-09-14' && d !== '2026-09-16').map((data) => ({ data, batidas: DIA_CHEIO }))
    const m = apurarMes('2026-09', registros, jornada, { hoje: '2026-10-05', ferias: [{ inicio: '2026-09-01', dias: 14 }] })
    expect(m.faltas).toBe(1)
    expect(m.dias.find((d) => d.data === '2026-09-14')).toMatchObject({ ferias: true, falta: false, previsto: 0 })
    expect(m.dias.find((d) => d.data === '2026-09-15')).toMatchObject({ ferias: false, trabalhado: 480 })
    expect(m.diasUteis).toBe(12)
  })

  it('marcação em dia de férias: conta como dia normal (não vira extra a 100%) e pede conferência', () => {
    const m = apurarMes('2026-09', [{ data: '2026-09-02', batidas: DIA_CHEIO }], jornada, { hoje: '2026-10-05', ferias: [{ inicio: '2026-09-01', dias: 30 }] })
    expect(m).toMatchObject({ extras100: 0, extras: 0, faltas: 0, diasUteis: 1, diasFeriasComMarcacao: 1 })
    expect(m.dias[1].alertas.join()).toMatch(/férias programadas/)
    expect(contracheque(m).avisos.join(' ')).toMatch(/marcação de ponto em 1 dia/)
  })
})

describe('faltas que reduzem as férias (item 4)', () => {
  const folgas = datasDeFolga(feriadosDoAno(2025, null))
  const doAno = (de: string) =>
    Array.from({ length: 12 }, (_, i) => `2025-${String(i + 1).padStart(2, '0')}`)
      .flatMap(diasDaCompetencia)
      .filter((d) => d >= de && jornada.dias.includes(diaDaSemana(d)) && !folgas.includes(d))
      .map((data) => ({ data, batidas: DIA_CHEIO }))
  const contar = (registros: { data: string; batidas: string[] }[], extra: object = {}) =>
    faltasNoPeriodo(registros, jornada, '2025-01-01', '2025-12-31', { hoje: '2026-02-01', admissao: '2025-01-01', feriadosFolga: folgas, ...extra })

  it('feriado de folga não é falta: direito inteiro de 30 dias', () => {
    expect(contar(doAno('2025-01-01'))).toBe(0)
    const [p] = periodosAquisitivos('2025-01-01', '2026-02-01', [], null, () => contar(doAno('2025-01-01')))
    expect(p.direito).toBe(30)
    // Sem a lista de feriados, cada feriado em dia útil virava falta.
    expect(contar(doAno('2025-01-01'), { feriadosFolga: [] })).toBe(5)
  })

  it('antes da primeira marcação não há falta; depois dela, a falta conta', () => {
    expect(contar([])).toBe(0)
    const desdeOutubro = doAno('2025-10-01')
    expect(inicioDoUsoDoPonto(desdeOutubro)).toBe('2025-10-01')
    expect(contar(desdeOutubro)).toBe(0)
    expect(contar(desdeOutubro.filter((x) => x.data !== '2025-11-05'))).toBe(1)
    // Abono lançado antes de existir marcação não muda o começo.
    expect(inicioDoUsoDoPonto([{ data: '2025-02-03', batidas: [] }, ...desdeOutubro])).toBe('2025-10-01')
  })

  it('férias do período anterior tiradas neste período não são falta', () => {
    const registros = doAno('2025-01-01').filter((x) => x.data < '2025-06-02' || x.data > '2025-07-01')
    expect(contar(registros, { ferias: [{ inicio: '2025-06-02', dias: 30 }] })).toBe(0)
    expect(contar(registros)).toBeGreaterThan(14)
  })
})
describe('divisão das férias (item 120)', () => {
  const programar = (dias: number, anteriores: number[] = [], abonoDias = 0, faltas = 0) => {
    const outras: ProgramacaoFerias[] = anteriores.map((d, i) => ({ id: `p${i}`, funcionarioId: 'f1', periodoAquisitivoInicio: '2024-01-01', inicio: `2025-0${i + 2}-03`, dias: d, abonoDias: 0 }))
    const [p] = periodosAquisitivos('2024-01-01', '2025-01-15', outras, null, () => faltas)
    return validarProgramacao({ funcionarioId: 'f1', periodoAquisitivoInicio: '2024-01-01', inicio: '2025-08-04', dias, abonoDias }, p, outras).join(' ')
  }
  it('10 + 10 é recusado já na segunda parte, dizendo por quê', () => {
    expect(programar(10)).toBe('')
    expect(programar(10, [10])).toMatch(/sobrariam 10 dias.*14 dias/)
  })
  it('as divisões que a lei aceita continuam passando', () => {
    expect(programar(14, [10])).toBe('')
    expect(programar(20, [10])).toBe('')
    expect(programar(6, [10, 14])).toBe('')
    expect(programar(10, [14])).toBe('')
    expect(programar(20, [], 10)).toBe('')
  })
  it('três partes pequenas também não fecham', () => {
    expect(programar(5, [5, 5])).toMatch(/14 dias/)
  })
  it('direito menor que 14 dias: a regra nova não entra', () => {
    expect(programar(6, [], 0, 25)).toBe('')
  })
})

describe('marcação faltando (item 76)', () => {
  it('o contracheque avisa quantos dias; o dia de hoje em andamento não conta', () => {
    const registros = [{ data: '2026-09-01', batidas: ['08:00', '12:00', '13:00'] }, { data: '2026-09-02', batidas: ['08:00'] }]
    const opcoes = { admissao: '2026-09-01' }
    const c = contracheque(apurarMes('2026-09', registros, jornada, { ...opcoes, hoje: '2026-09-03' }))
    expect(c.avisos.join(' ')).toMatch(/Marcação de ponto faltando em 2 dias/)
    expect(contracheque(apurarMes('2026-09', registros, jornada, { ...opcoes, hoje: '2026-09-02' })).avisos.join(' ')).toMatch(/faltando em 1 dia:/)
    expect(contracheque(apurarMes('2026-09', [], jornada, { ...opcoes, hoje: '2026-09-03' })).avisos.join(' ')).not.toMatch(/faltando/)
  })
})