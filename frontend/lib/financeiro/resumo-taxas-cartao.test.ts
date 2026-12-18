import { describe, expect, it } from 'vitest'
import { faixasDeParcelas, resumoTaxasCartao } from './resumo-taxas-cartao'

const t = (numeroParcelas: number, taxaPercentual: number, valorFixo = 0) => ({ numeroParcelas, taxaPercentual, valorFixo })

describe('faixasDeParcelas', () => {
  it('agrupa sequências', () => {
    expect(faixasDeParcelas([2, 3, 4, 7])).toBe('2x a 4x e 7x')
    expect(faixasDeParcelas([5])).toBe('5x')
    expect(faixasDeParcelas([2, 4, 6])).toBe('2x, 4x e 6x')
  })
})

describe('resumoTaxasCartao', () => {
  it('uma linha só: mostra a taxa de 1x, sem aviso', () => {
    expect(resumoTaxasCartao({ tipo: 'credito', taxas: [t(1, 3)] })).toEqual({ texto: '1x 3,00%', avisos: [] })
  })

  it('várias linhas: primeira e última, com valor fixo', () => {
    const r = resumoTaxasCartao({ tipo: 'credito', taxas: [t(3, 4.5), t(1, 3, 0.5), t(2, 4)] })
    expect(r.texto).toBe('1x 3,00% + R$ 0,50 · até 3x 4,50%')
    expect(r.avisos).toEqual([])
  })

  it('avisa parcelas sem taxa no meio da faixa', () => {
    const r = resumoTaxasCartao({ tipo: 'credito', taxas: [t(1, 3), t(6, 6), t(12, 9)] })
    expect(r.avisos).toEqual(['sem taxa para 2x a 5x e 7x a 11x'])
  })

  it('avisa taxa zero (sem retenção) e cartão sem taxa nenhuma', () => {
    expect(resumoTaxasCartao({ tipo: 'debito', taxas: [t(1, 0)] }).avisos).toEqual(['taxa zero em 1x (sem retenção)'])
    expect(resumoTaxasCartao({ tipo: 'credito', taxas: [] }).avisos).toHaveLength(1)
  })

  it('só valor fixo não conta como taxa zero', () => {
    expect(resumoTaxasCartao({ tipo: 'debito', taxas: [t(1, 0, 0.3)] }).avisos).toEqual([])
  })
})
