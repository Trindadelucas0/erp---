/** Turno que passa da meia-noite: a marcação conta no dia em que o turno começou (item 5). */
import { describe, expect, it } from 'vitest'
import { JORNADA_VAZIA, diaDaSemana, validarJornada, type PeriodoJornada } from './jornadas'
import { apurarMes, diasDaCompetencia } from './ponto'
import { jornadaPassaDaMeiaNoite, marcacoesPorTurno, somarDias } from './turnos'

const periodos = (...horas: [string, string][]): PeriodoJornada[] =>
  horas.flatMap(([inicio, fim], i) => [
    ...(i > 0 ? [{ tipo: 'intervalo' as const, nome: '', inicio: horas[i - 1][1], fim: inicio }] : []),
    { tipo: 'trabalho' as const, nome: '', inicio, fim },
  ])
const jornadaDe = (...horas: [string, string][]) => ({ ...JORNADA_VAZIA, nome: 'Teste', compensacao: 'hora_extra' as const, periodos: periodos(...horas) })

const COMERCIAL = jornadaDe(['08:00', '12:00'], ['13:00', '17:00'])
const NOTURNA = jornadaDe(['22:00', '02:00'], ['03:00', '06:00'])

/** Registros por dia do calendário, como o registrador grava, a partir de turnos inteiros. */
function gravar(turnos: { data: string; horas: string[] }[]) {
  const porDia = new Map<string, string[]>()
  for (const t of turnos) {
    let data = t.data
    t.horas.forEach((hora, i) => {
      if (i > 0 && hora < t.horas[i - 1]) data = somarDias(data, 1)
      porDia.set(data, [...(porDia.get(data) ?? []), hora].sort())
    })
  }
  return [...porDia].map(([data, batidas]) => ({ data, batidas }))
}
const TURNO = ['22:00', '02:00', '03:00', '06:00']
const noites = (competencia: string) =>
  diasDaCompetencia(competencia).filter((d) => NOTURNA.dias.includes(diaDaSemana(d))).map((data) => ({ data, horas: TURNO }))
const horasDe = (m: Map<string, { hora: string }[]>, dia: string) => (m.get(dia) ?? []).map((x) => x.hora)

describe('mês inteiro no turno da noite, com todas as marcações certas', () => {
  it('sem extra, sem débito, sem falta: 7h por noite (eram 180h de extras falsas)', () => {
    expect(validarJornada(NOTURNA)).toEqual({})
    // Setembro/2026: 22 noites. A última começa na quarta, dia 30, e termina em 1º de outubro.
    const registros = gravar([...noites('2026-08'), ...noites('2026-09'), ...noites('2026-10')])
    const m = apurarMes('2026-09', registros, NOTURNA, { hoje: '2026-10-20' })
    expect(m).toMatchObject({ extras: 0, extras100: 0, debito: 0, faltas: 0, incompletos: 0, saldo: 0, diasTrabalhados: 22, diasComAtraso: 0, diasComAlerta: 0 })
    expect(m.trabalhado).toBe(22 * 7 * 60)
    // 22h–2h e 3h–5h: 6h de noturno por noite.
    expect(m.noturno).toBe(22 * 6 * 60)
    const ultima = m.dias.find((d) => d.data === '2026-09-30')!
    expect(ultima.marcacoes.map((x) => `${x.data} ${x.hora}`)).toEqual(['2026-09-30 22:00', '2026-10-01 02:00', '2026-10-01 03:00', '2026-10-01 06:00'])
    // A madrugada de 1º/10 é do turno de setembro: em outubro não vira trabalho a mais.
    const outubro = apurarMes('2026-10', registros, NOTURNA, { hoje: '2026-11-20' })
    expect(outubro).toMatchObject({ extras: 0, extras100: 0, debito: 0, faltas: 0, diasTrabalhados: 22 })
  })

  it('banco de horas também fica zerado', () => {
    const m = apurarMes('2026-09', gravar([...noites('2026-09')]), { ...NOTURNA, compensacao: 'banco_horas' }, { hoje: '2026-10-20' })
    expect(m).toMatchObject({ bancoHoras: 0, extras100: 0 })
  })

  it('extra, atraso, falta e saída esquecida aparecem na noite certa', () => {
    const turnos = noites('2026-09')
      .filter((t) => t.data !== '2026-09-08')
      .map((t) => {
        if (t.data === '2026-09-02') return { ...t, horas: ['22:00', '02:00', '03:00', '07:30'] }
        if (t.data === '2026-09-03') return { ...t, horas: ['22:40', '02:00', '03:00', '06:00'] }
        if (t.data === '2026-09-09') return { ...t, horas: ['21:55', '02:00', '03:00'] }
        return t
      })
    const m = apurarMes('2026-09', gravar(turnos), NOTURNA, { hoje: '2026-10-20' })
    const dia = (d: string) => m.dias.find((x) => x.data === d)!
    expect(dia('2026-09-02')).toMatchObject({ saldo: 90, falta: false })
    expect(dia('2026-09-03')).toMatchObject({ atraso: 40, saldo: -40 })
    expect(dia('2026-09-08')).toMatchObject({ falta: true })
    expect(dia('2026-09-09')).toMatchObject({ incompleto: true, falta: false })
    expect(m).toMatchObject({ faltas: 1, incompletos: 1, extras: 90, extras100: 0 })
  })

  it('turno em andamento na virada do dia não é falta nem débito', () => {
    const m = apurarMes('2026-09', gravar([{ data: '2026-09-02', horas: ['22:00', '02:00', '03:00'] }]), NOTURNA, { hoje: '2026-09-03', admissao: '2026-09-02' })
    expect(m.dias.find((d) => d.data === '2026-09-02')).toMatchObject({ emAberto: true, saldo: 0, falta: false })
    expect(m).toMatchObject({ faltas: 0, debito: 0 })
  })
})

describe('de que turno é a marcação', () => {
  it('reconhece a jornada que passa da meia-noite', () => {
    expect(jornadaPassaDaMeiaNoite(NOTURNA)).toBe(true)
    expect(jornadaPassaDaMeiaNoite(jornadaDe(['14:00', '18:00'], ['19:00', '00:00']))).toBe(true)
    expect(jornadaPassaDaMeiaNoite(COMERCIAL)).toBe(false)
    expect(jornadaPassaDaMeiaNoite(null)).toBe(false)
  })

  it('jornada até a meia-noite: sair alguns minutos depois não embaralha o dia seguinte', () => {
    const j = jornadaDe(['14:00', '18:00'], ['19:00', '00:00'])
    const m = apurarMes('2026-09', gravar([{ data: '2026-09-02', horas: ['14:00', '18:00', '19:00', '00:04'] }, { data: '2026-09-03', horas: ['14:00', '18:00', '19:00', '23:58'] }]), j, {
      hoje: '2026-09-20',
      admissao: '2026-09-02',
      desligamento: '2026-09-03',
    })
    expect(m).toMatchObject({ extras: 0, debito: 0, incompletos: 0, saldo: 2 })
  })

  it('jornada comum com extra até 00:30: a saída fecha o dia anterior', () => {
    const registros = [
      { data: '2026-09-01', batidas: ['08:00', '12:00', '13:00'] },
      { data: '2026-09-02', batidas: ['00:30', '08:00', '12:00', '13:00', '17:00'] },
    ]
    const m = apurarMes('2026-09', registros, COMERCIAL, { hoje: '2026-09-02' })
    expect(m).toMatchObject({ incompletos: 0, extras: 7 * 60 + 30, noturno: 150, faltas: 0 })
    expect(m.dias[1]).toMatchObject({ saldo: 0, batidas: ['08:00', '12:00', '13:00', '17:00'] })
    expect(m.dias[1].alertas.join()).toMatch(/menor que 11h/)
  })

  it('jornada comum: entrada antecipada não vira saída da véspera quando a véspera está fechada ou faz tempo demais', () => {
    const fechada = marcacoesPorTurno(
      [{ data: '2026-09-01', batidas: ['08:00', '12:00', '13:00', '17:00'] }, { data: '2026-09-02', batidas: ['04:30', '12:00'] }],
      COMERCIAL, '2026-09-01', '2026-09-02'
    )
    expect(horasDe(fechada, '2026-09-02')).toEqual(['04:30', '12:00'])
    const esquecida = marcacoesPorTurno(
      [{ data: '2026-09-01', batidas: ['08:00', '12:00', '13:00'] }, { data: '2026-09-02', batidas: ['04:30', '12:00'] }],
      COMERCIAL, '2026-09-01', '2026-09-02'
    )
    expect(horasDe(esquecida, '2026-09-01')).toHaveLength(3)
  })

  it('intervalo na madrugada, sem jornada definida, continua no mesmo turno', () => {
    const t = marcacoesPorTurno(
      [{ data: '2026-09-01', batidas: ['18:00', '23:50'] }, { data: '2026-09-02', batidas: ['00:50', '03:00', '18:00', '23:00'] }],
      null, '2026-09-01', '2026-09-02'
    )
    expect(horasDe(t, '2026-09-01')).toEqual(['18:00', '23:50', '00:50', '03:00'])
    expect(horasDe(t, '2026-09-02')).toEqual(['18:00', '23:00'])
  })

  it('turno que começa à meia-noite: a chegada na véspera é do turno seguinte, sem atraso', () => {
    const j = jornadaDe(['00:00', '03:00'], ['03:15', '06:00'])
    const m = apurarMes('2026-09', [{ data: '2026-09-01', batidas: ['23:55'] }, { data: '2026-09-02', batidas: ['03:00', '03:15', '06:00'] }], j, {
      hoje: '2026-09-20',
      admissao: '2026-09-02',
      desligamento: '2026-09-02',
    })
    expect(m).toMatchObject({ incompletos: 0, faltas: 0, diasComAtraso: 0, saldo: 5 })
  })

  it('com o turno do dia, nada muda para quem não trabalha de madrugada', () => {
    const t = marcacoesPorTurno([{ data: '2026-09-01', batidas: ['17:00', '08:00', '13:00', '12:00'] }], COMERCIAL, '2026-09-01', '2026-09-01')
    expect(horasDe(t, '2026-09-01')).toEqual(['08:00', '12:00', '13:00', '17:00'])
  })
})