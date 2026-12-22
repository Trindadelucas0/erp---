import { describe, expect, it } from 'vitest'
import { lerNumeroBr, numeroIlegivel, textoDoNumero } from './numero-brasileiro'

describe('leitor único de número brasileiro', () => {
  it.each([
    ['1.500', 1500],
    ['1.500,00', 1500],
    ['4.50', 4.5],
    ['4,5', 4.5],
    ['1.234.567', 1234567],
    ['0.5', 0.5],
    ['0.500', 0.5],
    ['-3', -3],
    ['-1.500,25', -1500.25],
    ['95.5', 95.5],
    ['R$ 2.500,90', 2500.9],
    ['3,5%', 3.5],
    ['10,', 10],
    [',5', 0.5],
    ['0', 0],
  ])('lê "%s"', (texto, esperado) => {
    expect(lerNumeroBr(texto)).toBe(esperado)
  })

  it.each(['', '   ', 'abc', '1,2,3', '1,234.56', '1.23.4', '12a', '-', 'R$'])('não inventa número para "%s"', (texto) => {
    expect(lerNumeroBr(texto)).toBeNull()
  })

  it('vazio não é erro; texto que não é número é', () => {
    expect([numeroIlegivel(''), numeroIlegivel('doze'), numeroIlegivel('12')]).toEqual([false, true, false])
  })

  it('valor gravado vai para o campo com vírgula e volta igual', () => {
    for (const valor of [1.234, 1500, 0.5, 12.3456, 0]) expect(lerNumeroBr(textoDoNumero(valor))).toBe(valor)
    expect(textoDoNumero(null)).toBe('')
  })
})
