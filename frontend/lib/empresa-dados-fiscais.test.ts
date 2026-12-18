import { describe, expect, it } from 'vitest'
import { faltasFiscaisDaEmpresa, resumoDasFaltasFiscais } from './empresa-dados-fiscais'

const completa = {
  inscricaoEstadual: '0712345600188',
  cep: '70000-000',
  logradouro: 'SIA TRECHO 1',
  numero: 'S/N',
  bairro: 'ZONA INDUSTRIAL',
  cidade: 'BRASILIA',
  estado: 'DF',
  codigoMunicipio: '5300108',
}

describe('faltasFiscaisDaEmpresa', () => {
  it('não aponta nada quando a empresa tem tudo que a nota exige', () => {
    expect(faltasFiscaisDaEmpresa(completa)).toEqual({})
    expect(resumoDasFaltasFiscais({})).toBe('')
  })

  it('aponta cada campo vazio ou incompleto', () => {
    const faltas = faltasFiscaisDaEmpresa({ ...completa, inscricaoEstadual: '  ', cep: '7000', numero: null, codigoMunicipio: '53001' })
    expect(Object.keys(faltas).sort()).toEqual(['cep', 'codigoMunicipio', 'inscricaoEstadual', 'numero'])
    expect(resumoDasFaltasFiscais(faltas)).toContain('inscrição estadual')
  })

  it('empresa só com CNPJ falha em todos os campos', () => {
    expect(Object.keys(faltasFiscaisDaEmpresa({}))).toHaveLength(8)
  })
})
