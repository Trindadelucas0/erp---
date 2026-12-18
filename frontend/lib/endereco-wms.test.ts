import { describe, expect, it } from 'vitest'
import {
  interpretarCodigosWms,
  interpretarListaWms,
  mascaraParteEnderecoWms,
  montarCodigoEnderecoWms,
  montarDetalheEnderecoWms,
  normalizarParteEnderecoWms,
  segmentosCodigoEnderecoWms,
  validarParteEnderecoWms,
} from './endereco-wms'

describe('partes do endereço', () => {
  it('limita os dígitos de cada parte', () => {
    expect(mascaraParteEnderecoWms('departamento', '1a45')).toBe('14')
    expect(mascaraParteEnderecoWms('rua', '123')).toBe('12')
    expect(mascaraParteEnderecoWms('predio', '417')).toBe('41')
    expect(mascaraParteEnderecoWms('nivel', '05')).toBe('0')
    expect(mascaraParteEnderecoWms('apartamento', '2031')).toBe('203')
  })

  it('completa departamento e apartamento e tira zeros de rua e prédio', () => {
    expect(normalizarParteEnderecoWms('departamento', '5')).toBe('05')
    expect(normalizarParteEnderecoWms('rua', '07')).toBe('7')
    expect(normalizarParteEnderecoWms('predio', '04')).toBe('4')
    expect(normalizarParteEnderecoWms('nivel', '0')).toBe('0')
    expect(normalizarParteEnderecoWms('apartamento', '5')).toBe('005')
    expect(normalizarParteEnderecoWms('rua', '')).toBe('')
  })

  it('valida tamanho e só números', () => {
    expect(validarParteEnderecoWms('rua', '7')).toBe('')
    expect(validarParteEnderecoWms('rua', '123')).toMatch(/até 2 dígitos/)
    expect(validarParteEnderecoWms('nivel', '12')).toMatch(/1 dígito/)
    expect(validarParteEnderecoWms('apartamento', 'A1')).toMatch(/só números/)
    expect(validarParteEnderecoWms('departamento', '')).toMatch(/Informe/)
  })
})

describe('interpretarListaWms', () => {
  it('aceita número, lista e faixa juntos', () => {
    expect(interpretarListaWms('predio', '1-3, 8 10-11').valores).toEqual(['1', '2', '3', '8', '10', '11'])
    expect(interpretarListaWms('apartamento', '101-103;205').valores).toEqual(['101', '102', '103', '205'])
    expect(interpretarListaWms('rua', '07, 7, 3').valores).toEqual(['3', '7'])
  })

  it('explica o que está errado', () => {
    expect(interpretarListaWms('rua', '5-2').erro).toMatch(/final é menor/)
    expect(interpretarListaWms('nivel', '0-12').erro).toMatch(/1 dígito/)
    expect(interpretarListaWms('predio', 'A').erro).toMatch(/não é número/)
    expect(interpretarListaWms('rua', '').erro).toMatch(/Informe/)
  })
})

describe('interpretarCodigosWms', () => {
  it('lê códigos colados em formatos diferentes e normaliza', () => {
    const r = interpretarCodigosWms('14-7-41-0-203\n14 07 41 0 203\n13\t6\t77\t0\t202\n\n15-8-41-0-5')
    expect(r.codigos).toEqual(['14-7-41-0-203', '13-6-77-0-202', '15-8-41-0-005'])
    expect(r.erros).toEqual([])
  })

  it('aponta a linha com erro', () => {
    const r = interpretarCodigosWms('14-7-41-0-203\n14-7-41-0\n14-123-1-0-101')
    expect(r.erros.map((e) => e.linha)).toEqual([2, 3])
    expect(r.erros[0].erro).toMatch(/5 partes/)
    expect(r.erros[1].erro).toMatch(/Rua/)
  })
})

describe('código completo', () => {
  it('monta DEP-RUA-PRÉDIO-NÍVEL-APTO', () => {
    expect(
      montarCodigoEnderecoWms({ departamento: '14', rua: '07', predio: '41', nivel: '0', apartamento: '203' })
    ).toBe('14-7-41-0-203')
    expect(
      montarCodigoEnderecoWms({ departamento: '14', rua: '', predio: '41', nivel: '0', apartamento: '203' })
    ).toBeNull()
  })

  it('separa o código em partes', () => {
    expect(segmentosCodigoEnderecoWms('13-6-77-0-202')).toEqual({
      departamento: '13',
      rua: '6',
      predio: '77',
      nivel: '0',
      apartamento: '202',
    })
    expect(segmentosCodigoEnderecoWms('A-RC-20-01-2-05')).toBeNull()
  })
})

describe('montarDetalheEnderecoWms', () => {
  it('expande 14-7-41-0-203 em departamento, rua, prédio, nível e apartamento', () => {
    const d = montarDetalheEnderecoWms({ codigoCompleto: '14-7-41-0-203' })
    expect(d).toEqual({
      codigo: '14-7-41-0-203',
      caminho: 'Departamento 14 · Rua 7 · Prédio 41 · Nível 0 · Apartamento 203',
    })
  })
})
