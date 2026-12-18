import { describe, expect, it } from 'vitest'
import { dataHojeIso } from './conciliacao-bancaria'
import { formContaPagarVazio } from './contas-a-pagar'
import { hojeLocal } from './logistica'

/**
 * "Hoje" é o dia do relógio local. Com `toISOString` (UTC), no fuso do Brasil a data sugerida
 * virava a do dia seguinte entre 21h e meia-noite.
 */
describe('data de hoje no fuso local', () => {
  const noite = new Date(2026, 11, 14, 22, 30)
  const madrugada = new Date(2026, 11, 14, 0, 30)

  it('hojeLocal devolve o dia do relógio local, à noite e de madrugada', () => {
    expect(hojeLocal(noite)).toBe('2026-12-14')
    expect(hojeLocal(madrugada)).toBe('2026-12-14')
    expect(hojeLocal(new Date(2026, 0, 5, 23, 59))).toBe('2026-01-05')
  })

  it('a conciliação bancária sugere o dia local', () => {
    expect(dataHojeIso(noite)).toBe('2026-12-14')
    expect(dataHojeIso(madrugada)).toBe('2026-12-14')
  })

  it('a conta a pagar nova nasce com a emissão no dia local', () => {
    expect(formContaPagarVazio(noite).dataEmissao).toBe('2026-12-14')
    expect(formContaPagarVazio(madrugada).dataEmissao).toBe('2026-12-14')
  })
})
