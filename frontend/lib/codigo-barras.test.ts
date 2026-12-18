import { describe, expect, it } from 'vitest'
import { PADROES_CODE128, barrasCode128, cabeNoCode128, valoresCode128 } from './codigo-barras'

describe('Code 128', () => {
  it('a tabela tem 107 símbolos distintos, de 11 módulos (a parada tem 13)', () => {
    expect(PADROES_CODE128).toHaveLength(107)
    expect(new Set(PADROES_CODE128).size).toBe(107)
    const soma = (p: string) => [...p].reduce((s, d) => s + Number(d), 0)
    expect(PADROES_CODE128.slice(0, 106).every((p) => p.length === 6 && soma(p) === 11)).toBe(true)
    expect(soma(PADROES_CODE128[106])).toBe(13)
  })

  it('calcula o dígito verificador (início B = 104, pesos pela posição)', () => {
    // PJJ123C: 104 + 48·1 + 42·2 + 42·3 + 17·4 + 18·5 + 19·6 + 35·7 = 879; 879 mod 103 = 55.
    expect(valoresCode128('PJJ123C')).toEqual([104, 48, 42, 42, 17, 18, 19, 35, 55, 106])
  })

  it('monta as barras do endereço com a largura certa', () => {
    const { barras, modulos } = barrasCode128('A-01-01-01-01')
    // início + 13 caracteres + verificador = 15 símbolos de 11 módulos, mais a parada de 13.
    expect(modulos).toBe(15 * 11 + 13)
    expect(barras).toHaveLength(15 * 3 + 4)
    expect(barras[0]).toEqual({ x: 0, largura: 2 })
  })

  it('recusa acento e texto vazio', () => {
    expect(cabeNoCode128('PÃO')).toBe(false)
    expect(cabeNoCode128('')).toBe(false)
    expect(() => valoresCode128('ação')).toThrow()
  })
})
