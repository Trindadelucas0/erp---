import { describe, expect, it } from 'vitest'
import { codigoDaCidade, lerMunicipios, normalizarCidade } from './municipios-ibge'

const df = lerMunicipios([{ id: 5300108, nome: 'Brasília' }])
const go = lerMunicipios([
  { id: 5220009, nome: "São João d'Aliança" },
  { id: 5208707, nome: 'Goiânia' },
  { id: 123, nome: 'Código curto' },
  { id: 5200050, nome: '' },
])

describe('municípios do IBGE', () => {
  it('lê a resposta, descarta o que está incompleto e ordena pelo nome', () => {
    expect(go).toEqual([
      { codigo: '5208707', nome: 'Goiânia' },
      { codigo: '5220009', nome: "São João d'Aliança" },
    ])
    expect(lerMunicipios(null)).toEqual([])
    expect(lerMunicipios({ erro: true })).toEqual([])
  })

  it('acha o código sem ligar para acento, caixa ou pontuação', () => {
    expect(codigoDaCidade(df, 'BRASILIA')).toBe('5300108')
    expect(codigoDaCidade(df, '  brasília ')).toBe('5300108')
    expect(codigoDaCidade(go, 'SAO JOAO D ALIANCA')).toBe('5220009')
    expect(codigoDaCidade(go, "São João D'Aliança")).toBe('5220009')
    expect(normalizarCidade('Goiânia')).toBe('GOIANIA')
  })

  it('cidade que não existe na UF, incompleta ou vazia não devolve código', () => {
    expect(codigoDaCidade(go, 'BRASILIA')).toBeNull()
    expect(codigoDaCidade(go, 'GOIAN')).toBeNull()
    expect(codigoDaCidade(go, '')).toBeNull()
    expect(codigoDaCidade([], 'GOIANIA')).toBeNull()
  })
})
