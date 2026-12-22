// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'

const memoria = vi.hoisted(() => ({ banco: {} as Record<string, unknown> }))
vi.mock('@/lib/servidor/banco-json', async (original) => ({
  ...(await original<typeof import('@/lib/servidor/banco-json')>()),
  lerBanco: async () => memoria.banco,
}))
import type { Registro } from '@/lib/servidor/banco-json'
import { tratarVendasGestao } from './vendas-gestao'

const conta = (id: string, planoFinanceiroId: string | null, valorTotal: number) => ({ id, planoFinanceiroId, valorTotal, valorLiquido: valorTotal, dataEmissao: '2026-12-10', status: 'aberto' })

describe('DRE (item 29)', () => {
  it('estorno de despesa diminui a despesa e plano de resultado entra pelo líquido', async () => {
    memoria.banco = {
      planosFinanceiros: [
        { id: 'r', codigo: '1', nome: 'Receitas', tipo: 'receita' },
        { id: 'd', codigo: '2', nome: 'Despesas', tipo: 'despesa' },
        { id: 'd1', codigo: '2.1', nome: 'Energia', tipo: 'despesa', parentId: 'd' },
        // Sem o tipo gravado: vale a raiz do código.
        { id: 'x', codigo: '3.1', nome: 'Rendimentos e tarifas' },
      ],
      contasAReceber: [conta('v', 'r', 1000), conta('estorno', 'd1', 50), conta('rend', 'x', 30), conta('solta', null, 5)],
      contasAPagar: [conta('luz', 'd1', 200), conta('tarifa', 'x', 40)],
    }
    const r = await tratarVendasGestao('GET', ['relatorios', 'dre'], new URLSearchParams('inicio=2026-12-01&fim=2026-12-31'), {}, { id: 'adm' } as Registro)
    const corpo = r!.corpo as { linhas: { id: string; valor: number }[] }
    expect(corpo).toMatchObject({ receitas: 1005, despesas: 150, outrosResultados: -10, resultado: 845 })
    expect(Object.fromEntries(corpo.linhas.map((l) => [l.id, l.valor]))).toEqual({ r: 1000, d: 150, d1: 150, x: -10 })
  })
})
