import { describe, expect, it } from 'vitest'
import { esquemaJornada } from './rotas-jornadas.js'

const jornada = {
  nome: 'Expedição',
  dias: ['seg', 'ter', 'qua', 'qui', 'sex'],
  periodos: [
    { tipo: 'trabalho', nome: 'Manhã', inicio: '08:00', fim: '12:00' },
    { tipo: 'intervalo', nome: 'Almoço', inicio: '12:00', fim: '13:00' },
    { tipo: 'trabalho', nome: 'Tarde', inicio: '13:00', fim: '17:00' },
  ],
  toleranciaMinutos: 10,
  compensacao: 'banco_horas',
}

describe('cadastro de jornadas', () => {
  it('aceita escala de 40 horas com intervalo de uma hora', () => {
    expect(esquemaJornada.safeParse(jornada).success).toBe(true)
  })

  it('recusa sobreposição de períodos e excesso de 44 horas semanais', () => {
    const sobreposta = {
      ...jornada,
      periodos: [jornada.periodos[0], { tipo: 'trabalho', nome: 'Outro', inicio: '11:00', fim: '14:00' }],
    }
    const excessiva = { ...jornada, dias: ['seg', 'ter', 'qua', 'qui', 'sex', 'sab'] }
    expect(esquemaJornada.safeParse(sobreposta).success).toBe(false)
    expect(esquemaJornada.safeParse(excessiva).success).toBe(false)
  })

  it('recusa turno longo sem intervalo mínimo', () => {
    const semIntervalo = {
      ...jornada,
      periodos: [{ tipo: 'trabalho', nome: 'Dia', inicio: '08:00', fim: '16:00' }],
    }
    expect(esquemaJornada.safeParse(semIntervalo).success).toBe(false)
  })
})
