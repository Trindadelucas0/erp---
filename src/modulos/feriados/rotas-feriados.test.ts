import { describe, expect, it } from 'vitest'
import { esquemaCalendario, validarCalendario } from './rotas-feriados.js'

describe('calendário de feriados', () => {
  it('aceita feriado local e decisão por data válida', () => {
    const cal = esquemaCalendario.parse({ decisoes: { '2026-01-01': 'folga', '2026-04-20': 'trabalha' }, locais: [{ data: '2026-04-20', nome: 'Feriado local', tipo: 'municipal' }] })
    expect(() => validarCalendario(2026, cal)).not.toThrow()
  })

  it('recusa data inválida, duplicada ou fora do ano', () => {
    for (const data of ['2026-02-31', '2025-04-20', '2026-01-01']) {
      const cal = esquemaCalendario.parse({ decisoes: {}, locais: [{ data, nome: 'Feriado local', tipo: 'municipal' }] })
      expect(() => validarCalendario(2026, cal)).toThrow()
    }
  })

  it('recusa decisão de dia que não é feriado', () => {
    const cal = esquemaCalendario.parse({ decisoes: { '2026-04-20': 'folga' }, locais: [] })
    expect(() => validarCalendario(2026, cal)).toThrow()
  })
})
