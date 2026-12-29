import { describe, expect, it } from 'vitest'
import {
  completarCodigoEnderecoWms,
  codigoDaArea,
  interpretarCodigosWms,
  interpretarListaWms,
  mascaraParteEnderecoWms,
  montarDetalheEnderecoWms,
  normalizarParteEnderecoWms,
  normalizarVagaExpedicao,
  segmentosCodigoEnderecoWms,
  validarParteEnderecoWms,
} from './endereco-wms'

describe('partes do endereço', () => {
  it('limita cada parte: o local aceita letras e números, as outras só dígitos', () => {
    expect(mascaraParteEnderecoWms('departamento', 'a-1x')).toBe('A1')
    expect(mascaraParteEnderecoWms('rua', '123')).toBe('12')
    expect(mascaraParteEnderecoWms('predio', '417')).toBe('41')
    expect(mascaraParteEnderecoWms('nivel', '125')).toBe('12')
    expect(mascaraParteEnderecoWms('apartamento', '2031')).toBe('203')
  })

  it('local fica como digitado; rua, prédio, nível e posição ganham 2 dígitos', () => {
    expect(normalizarParteEnderecoWms('departamento', 'a')).toBe('A')
    expect(normalizarParteEnderecoWms('departamento', '14')).toBe('14')
    expect(normalizarParteEnderecoWms('rua', '7')).toBe('07')
    expect(normalizarParteEnderecoWms('predio', '12')).toBe('12')
    expect(normalizarParteEnderecoWms('nivel', '2')).toBe('02')
    expect(normalizarParteEnderecoWms('apartamento', '3')).toBe('03')
    expect(normalizarParteEnderecoWms('apartamento', '003')).toBe('03')
    expect(normalizarParteEnderecoWms('apartamento', '203')).toBe('203')
    expect(normalizarParteEnderecoWms('rua', '')).toBe('')
  })

  it('valida tamanho e o que cada parte aceita', () => {
    expect(validarParteEnderecoWms('rua', '7')).toBe('')
    expect(validarParteEnderecoWms('departamento', 'A')).toBe('')
    expect(validarParteEnderecoWms('rua', '123')).toMatch(/2 dígitos/)
    expect(validarParteEnderecoWms('nivel', '123')).toMatch(/2 dígitos/)
    expect(validarParteEnderecoWms('apartamento', 'A1')).toMatch(/só números/)
    expect(validarParteEnderecoWms('departamento', 'A-1')).toMatch(/letras e números/)
    expect(validarParteEnderecoWms('departamento', '')).toMatch(/Informe/)
  })
})

describe('áreas do local', () => {
  it('monta o código da área e da vaga da expedição, sem acento', () => {
    expect(codigoDaArea('A', 'recebimento')).toBe('A-REC')
    expect(codigoDaArea('A', 'avaria')).toBe('A-AVA')
    expect(codigoDaArea('B', 'expedicao', '01')).toBe('B-EXP-01')
  })

  it('a vaga é um número de 1 a 99, com 2 dígitos', () => {
    expect(normalizarVagaExpedicao('1')).toBe('01')
    expect(normalizarVagaExpedicao(' 12 ')).toBe('12')
    expect(normalizarVagaExpedicao('0')).toBe('')
    expect(normalizarVagaExpedicao('100')).toBe('')
    expect(normalizarVagaExpedicao('A')).toBe('')
  })
})

describe('interpretarListaWms', () => {
  it('aceita número, lista e faixa juntos', () => {
    expect(interpretarListaWms('predio', '1-3, 8 10-11').valores).toEqual(['01', '02', '03', '08', '10', '11'])
    expect(interpretarListaWms('apartamento', '1-3;205').valores).toEqual(['01', '02', '03', '205'])
    expect(interpretarListaWms('rua', '07, 7, 3').valores).toEqual(['03', '07'])
  })

  it('explica o que está errado', () => {
    expect(interpretarListaWms('rua', '5-2').erro).toMatch(/final é menor/)
    expect(interpretarListaWms('nivel', '0-100').erro).toMatch(/2 dígitos/)
    expect(interpretarListaWms('predio', 'A').erro).toMatch(/não é número/)
    expect(interpretarListaWms('rua', '').erro).toMatch(/Informe/)
  })
})

describe('interpretarCodigosWms', () => {
  it('lê códigos colados em formatos diferentes e normaliza', () => {
    const r = interpretarCodigosWms('A-07-12-02-03\na 7 12 2 3\nB\t6\t77\t1\t202\n\n14-8-41-0-5')
    expect(r.codigos).toEqual(['A-07-12-02-03', 'B-06-77-01-202', '14-08-41-00-05'])
    expect(r.erros).toEqual([])
  })

  it('aponta a linha com erro', () => {
    const r = interpretarCodigosWms('A-07-12-02-03\nA-07-12-2\nA-123-01-1-01')
    expect(r.erros.map((e) => e.linha)).toEqual([2, 3])
    expect(r.erros[0].erro).toMatch(/5 partes/)
    expect(r.erros[1].erro).toMatch(/Rua/)
  })
})

describe('código completo', () => {
  it('separa o código em partes', () => {
    expect(segmentosCodigoEnderecoWms('A-07-12-02-03')).toEqual({
      departamento: 'A',
      rua: '07',
      predio: '12',
      nivel: '02',
      apartamento: '03',
    })
    // Área do local e código fora do formato não têm as cinco partes.
    expect(segmentosCodigoEnderecoWms('A-EXP-01')).toBeNull()
    expect(segmentosCodigoEnderecoWms('A-RC-20-01-02-05')).toBeNull()
  })
})

describe('montarDetalheEnderecoWms', () => {
  it('expande A-07-12-02-03 em local, rua, prédio, nível e posição', () => {
    const d = montarDetalheEnderecoWms({ codigoCompleto: 'A-07-12-02-03' })
    expect(d).toEqual({
      codigo: 'A-07-12-02-03',
      caminho: 'Local A · Rua 07 · Prédio 12 · Nível 02 · Posição 03',
    })
  })

  it('completa os zeros de um endereço e deixa os outros códigos como vieram', () => {
    expect(completarCodigoEnderecoWms('A-7-12-2-3')).toBe('A-07-12-02-03')
    expect(completarCodigoEnderecoWms('G1-07-12-02-203')).toBe('G1-07-12-02-203')
    expect(completarCodigoEnderecoWms('A-EXP-01')).toBe('A-EXP-01')
    expect(completarCodigoEnderecoWms('7891000000001')).toBe('7891000000001')
  })
})
