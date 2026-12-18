import { describe, expect, it } from 'vitest'
import { atingimento, notaManual, type Metrica } from './desempenho-manual'

const vendas: Metrica = { id: 'vendas', nome: 'Vendas', fonte: 'manual', unidade: 'R$', meta: 100, maiorMelhor: true }
const atrasos: Metrica = { id: 'atrasos', nome: 'Atrasos', fonte: 'manual', unidade: '', meta: 2, maiorMelhor: false }
const ponto: Metrica = { id: 'ponto', nome: 'Assiduidade', fonte: 'assiduidade', unidade: '%', meta: 90, maiorMelhor: true }

describe('nota de desempenho manual', () => {
  it('limita atingimento a 200% e nota a 100%', () => {
    expect(atingimento(vendas, 250)).toBe(200)
    expect(notaManual([vendas], [{ id: '1', funcionarioId: 'f', competencia: '2026-12', metricaId: 'vendas', valor: 250 }])).toBe(100)
  })

  it('considera direção da meta e só métricas manuais lançadas', () => {
    const lancamentos = [
      { id: '1', funcionarioId: 'f', competencia: '2026-12', metricaId: 'vendas', valor: 80 },
      { id: '2', funcionarioId: 'f', competencia: '2026-12', metricaId: 'atrasos', valor: 4 },
    ]
    expect(notaManual([vendas, atrasos, ponto], lancamentos)).toBe(65)
    expect(notaManual([ponto], lancamentos)).toBeNull()
  })
})
