import { describe, expect, it } from 'vitest'
import { avaliarPremiacao, descreverCondicao, limparRegraPremiacao, validarRegraPremiacao, type RegraPremiacao } from './premiacoes'

const regra = (corpo: Record<string, unknown>): RegraPremiacao => ({ id: 'p1', ...limparRegraPremiacao({ nome: 'Prêmio', cargoIds: ['c1'], valor: 150, ...corpo }) })

describe('premiações: cadastro', () => {
  it('guarda só os campos do tipo e valida cada tipo', () => {
    const r = limparRegraPremiacao({ nome: 'A', tipo: 'assiduidade', cargoIds: ['c1', 'c1'], valor: 100, assiduidadeMinima: 100, metaSeparacao: 50 })
    expect(r.cargoIds).toEqual(['c1'])
    expect(r.metaSeparacao).toBeNull()
    expect(validarRegraPremiacao(r)).toEqual({})
    expect(validarRegraPremiacao(limparRegraPremiacao({ tipo: 'x' }))).toMatchObject({ nome: expect.any(String), tipo: expect.any(String), cargoIds: expect.any(String), valor: expect.any(String) })
    expect(validarRegraPremiacao(regra({ tipo: 'assiduidade', assiduidadeMinima: 120 }))).toHaveProperty('assiduidadeMinima')
    expect(validarRegraPremiacao(regra({ tipo: 'meta_vendas', baseMetaVendas: 'loja', atingimentoMinimo: 100 }))).toHaveProperty('baseMetaVendas')
    expect(validarRegraPremiacao(regra({ tipo: 'meta_separacao', indicadorSeparacao: 'separacao_precisao', metaSeparacao: 150 }))).toHaveProperty('metaSeparacao')
    expect(validarRegraPremiacao(regra({ tipo: 'meta_separacao', indicadorSeparacao: 'separacao_itens_hora', metaSeparacao: 150 }))).toEqual({})
  })

  it('descreve a condição em uma linha', () => {
    expect(descreverCondicao(regra({ tipo: 'assiduidade', assiduidadeMinima: 100 }))).toBe('Nenhuma falta no mês')
    expect(descreverCondicao(regra({ tipo: 'assiduidade', assiduidadeMinima: 95, pontualidadeMinima: 90 }))).toBe('Assiduidade de 95% ou mais e pontualidade de 90% ou mais')
    expect(descreverCondicao(regra({ tipo: 'meta_vendas', baseMetaVendas: 'empresa', atingimentoMinimo: 100 }))).toBe('Atingir 100% ou mais da meta geral da empresa')
    expect(descreverCondicao(regra({ tipo: 'meta_separacao', indicadorSeparacao: 'separacao_itens_hora', metaSeparacao: 60 }))).toBe('Itens separados por hora: 60 itens/h ou mais no mês')
  })
})

describe('premiações: quem ganha', () => {
  it('assiduidade, com pontualidade opcional', () => {
    const r = regra({ tipo: 'assiduidade', assiduidadeMinima: 100, pontualidadeMinima: 95 })
    expect(avaliarPremiacao(r, { assiduidade: 100, pontualidade: 96 }).ganha).toBe(true)
    expect(avaliarPremiacao(r, { assiduidade: 95.5, pontualidade: 100 })).toEqual({ ganha: false, motivo: expect.stringMatching(/abaixo de 100%/) })
    expect(avaliarPremiacao(r, { assiduidade: 100, pontualidade: 90 }).ganha).toBe(false)
    expect(avaliarPremiacao(r, {}).motivo).toMatch(/Sem ponto/)
  })
  it('meta de vendas do vendedor ou da empresa', () => {
    const vendedor = regra({ tipo: 'meta_vendas', baseMetaVendas: 'vendedor', atingimentoMinimo: 100 })
    expect(avaliarPremiacao(vendedor, { atingimentoVendedor: 104, atingimentoEmpresa: 80 }).ganha).toBe(true)
    expect(avaliarPremiacao({ ...vendedor, baseMetaVendas: 'empresa' }, { atingimentoVendedor: 104, atingimentoEmpresa: 80 }).ganha).toBe(false)
    expect(avaliarPremiacao(vendedor, {}).motivo).toMatch(/Sem meta/)
  })
  it('meta de separação pelo indicador; inativa não paga', () => {
    const r = regra({ tipo: 'meta_separacao', indicadorSeparacao: 'separacao_itens_hora', metaSeparacao: 60 })
    expect(avaliarPremiacao(r, { separacao: { separacao_itens_hora: 62 } }).ganha).toBe(true)
    expect(avaliarPremiacao(r, { separacao: { separacao_itens_hora: 50 } }).ganha).toBe(false)
    expect(avaliarPremiacao({ ...r, ativo: false }, { separacao: { separacao_itens_hora: 62 } }).motivo).toMatch(/inativa/)
  })
})
