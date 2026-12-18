import { describe, expect, it } from 'vitest'
import { competenciaValida, esquemaLancamento } from './rotas-desempenho.js'

describe('lançamento de desempenho', () => {
  it('aceita competência e valor finito', () => {
    expect(esquemaLancamento.safeParse({ funcionarioId: '00000000-0000-4000-8000-000000000001', competencia: '2026-12', metricaId: 'vendas', valor: 120.5 }).success).toBe(true)
  })

  it('recusa competência fora do calendário e valor inválido', () => {
    expect(competenciaValida.safeParse('2026-13').success).toBe(false)
    expect(esquemaLancamento.safeParse({ funcionarioId: '00000000-0000-4000-8000-000000000001', competencia: '2026-12', metricaId: 'vendas', valor: Infinity }).success).toBe(false)
  })
})
