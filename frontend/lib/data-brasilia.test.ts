import { describe, expect, it } from 'vitest'
import { diaBrasilia, hojeBrasilia, mesBrasilia } from './data-brasilia'

describe('dia e mês em Brasília (item 36)', () => {
  it('depois das 21h continua no mesmo dia, mês e ano', () => {
    // 21h30 de 31/12 em Brasília = 00h30 de 01/01 em UTC.
    expect(diaBrasilia('2027-01-01T00:30:00.000Z')).toBe('2026-12-31')
    expect(mesBrasilia('2027-01-01T00:30:00.000Z')).toBe('2026-12')
    expect(hojeBrasilia(new Date('2027-01-01T00:30:00.000Z'))).toBe('2026-12-31')
    // 00h30 de 01/01 em Brasília.
    expect(diaBrasilia('2027-01-01T03:30:00.000Z')).toBe('2027-01-01')
    expect(diaBrasilia(new Date('2026-12-21T15:00:00Z'))).toBe('2026-12-21')
  })

  it('data sem hora, com meia-noite UTC cravada ou já no fuso local não muda de dia', () => {
    expect(diaBrasilia('2026-12-21')).toBe('2026-12-21')
    expect(diaBrasilia('2026-12-21T00:00:00.000Z')).toBe('2026-12-21')
    expect(diaBrasilia('2026-12-21T22:15:00')).toBe('2026-12-21')
    expect(diaBrasilia('2026-12-21T22:15:00-03:00')).toBe('2026-12-21')
  })

  it('sem data: vazio', () => {
    for (const v of [null, undefined, '', 'abc', new Date('x')]) expect(diaBrasilia(v)).toBe('')
  })
})