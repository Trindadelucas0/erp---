import { afterEach, describe, expect, it, vi } from 'vitest'
import { diasAteVencimento, formatarDataBr, formContaReceberVazio, tituloVencido } from './contas-a-receber'

afterEach(() => vi.useRealTimers())

describe('formatarDataBr (contas a receber)', () => {
  it('data sem hora aparece no dia que foi gravado, em qualquer fuso', () => {
    expect(formatarDataBr('2026-12-08')).toBe('08/12/2026')
    expect(formatarDataBr('2026-01-01')).toBe('01/01/2026')
    expect(formatarDataBr('2026-12-08T00:00:00.000Z')).toBe('08/12/2026')
  })

  it('data com hora usa o dia do computador', () => {
    const momento = new Date(2026, 11, 8, 22, 30)
    expect(formatarDataBr(momento.toISOString())).toBe('08/12/2026')
  })

  it('vazio ou inválido vira traço', () => {
    expect(formatarDataBr(null)).toBe('—')
    expect(formatarDataBr('abc')).toBe('—')
  })
})

describe('diasAteVencimento (contas a receber)', () => {
  it('título que vence hoje não está em atraso', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(2026, 11, 8, 15, 0))
    expect(diasAteVencimento('2026-12-08')).toBe(0)
    expect(diasAteVencimento('2026-12-07')).toBe(-1)
    expect(diasAteVencimento('2026-12-10')).toBe(2)
    expect(tituloVencido('aberto', '2026-12-08')).toBe(false)
    expect(tituloVencido('aberto', '2026-12-07')).toBe(true)
  })
})

describe('formContaReceberVazio', () => {
  it('emissão começa no dia do computador, mesmo à noite', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(2026, 11, 8, 22, 30))
    expect(formContaReceberVazio().dataEmissao).toBe('2026-12-08')
  })
})
