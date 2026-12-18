import { describe, expect, it } from 'vitest'
import { nomeCurto } from './nome-curto'

describe('nomeCurto', () => {
  it('fica só com o primeiro e o segundo nome', () => {
    expect(nomeCurto('Gustavo Henrique Braga Feliciano')).toBe('Gustavo Henrique')
    expect(nomeCurto('  Ana   Souza ')).toBe('Ana Souza')
    expect(nomeCurto('Ana')).toBe('Ana')
    expect(nomeCurto(undefined)).toBe('')
  })
})
