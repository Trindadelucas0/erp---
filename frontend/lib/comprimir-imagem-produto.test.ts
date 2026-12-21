import { describe, expect, it } from 'vitest'
import {
  ajustarRecorte,
  formatarTamanho,
  ladoDeSaida,
  recorteCentral,
  recorteComZoom,
  validarArquivoDeFoto,
} from './comprimir-imagem-produto'

describe('recorte quadrado da foto do produto', () => {
  it('começa com o maior quadrado, no centro', () => {
    expect(recorteCentral(4000, 3000)).toEqual({ lado: 3000, x: 500, y: 0 })
    expect(recorteCentral(900, 1600)).toEqual({ lado: 900, x: 0, y: 350 })
  })

  it('não deixa o quadrado sair da foto', () => {
    expect(ajustarRecorte({ x: -50, y: 9999, lado: 1000 }, 4000, 3000)).toEqual({ x: 0, y: 2000, lado: 1000 })
    expect(ajustarRecorte({ x: 3500, y: 0, lado: 5000 }, 4000, 3000)).toEqual({ x: 1000, y: 0, lado: 3000 })
  })

  it('aproxima mantendo o centro e respeita o zoom máximo', () => {
    expect(recorteComZoom(recorteCentral(4000, 3000), 2, 4000, 3000)).toEqual({ lado: 1500, x: 1250, y: 750 })
    expect(recorteComZoom(recorteCentral(4000, 3000), 10, 4000, 3000).lado).toBe(1000)
    // Afastar de volta, com o recorte encostado na borda, continua dentro da foto.
    expect(recorteComZoom({ x: 3000, y: 2000, lado: 1000 }, 1, 4000, 3000)).toEqual({ lado: 3000, x: 1000, y: 0 })
  })
})

describe('tamanho gravado', () => {
  it('mantém os pixels do recorte até 1600 px e limita acima disso', () => {
    expect(ladoDeSaida(800)).toBe(800)
    expect(ladoDeSaida(1600)).toBe(1600)
    expect(ladoDeSaida(3000)).toBe(1600)
    expect(ladoDeSaida(0.2)).toBe(1)
  })

  it('escreve o tamanho em KB e MB', () => {
    expect(formatarTamanho(180 * 1024)).toBe('180 KB')
    expect(formatarTamanho(3.8 * 1024 * 1024)).toBe('3,8 MB')
  })
})

describe('arquivo aceito', () => {
  it('recusa o que não é imagem e o que passa de 25 MB', () => {
    expect(validarArquivoDeFoto({ type: 'application/pdf', size: 10 })).toContain('imagem')
    expect(validarArquivoDeFoto({ type: 'image/jpeg', size: 26 * 1024 * 1024 })).toContain('muito grande')
    expect(validarArquivoDeFoto({ type: 'image/png', size: 1024 })).toBeNull()
  })
})
