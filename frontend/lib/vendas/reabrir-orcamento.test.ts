import { describe, expect, it } from 'vitest'
import { atualizarPrecosDoOrcamento, descreverAlteracoes, totalDoOrcamento, validadeAPartirDeHoje } from './reabrir-orcamento'

describe('Reabrir orçamento', () => {
  it('validade padrão contada de hoje (vira mês e ano)', () => {
    expect(validadeAPartirDeHoje('2026-12-02', 14)).toBe('2026-12-16')
    expect(validadeAPartirDeHoje('2026-12-25', 14)).toBe('2027-01-08')
  })

  it('atualiza só os preços que mudaram e recalcula o total', () => {
    const itens = [
      { produtoId: 'martelo', descricao: 'Martelo', quantidade: 2, precoUnitario: 39.9, percentualDesconto: 0, valorSt: 0 },
      { produtoId: 'furadeira', descricao: 'Furadeira', quantidade: 1, precoUnitario: 289.9, percentualDesconto: 10, valorSt: 0 },
      { produtoId: 'removido', descricao: 'Produto que saiu do cadastro', quantidade: 1, precoUnitario: 10, percentualDesconto: 0, valorSt: 0 },
      { produtoId: null, descricao: 'Item avulso', quantidade: 1, precoUnitario: 5, percentualDesconto: 0, valorSt: 0 },
    ]
    const precos: Record<string, number> = { martelo: 42, furadeira: 289.9 }
    const r = atualizarPrecosDoOrcamento(itens, (id) => precos[id] ?? null)
    expect(r.alteracoes).toEqual([{ descricao: 'Martelo', de: 39.9, para: 42 }])
    expect(r.itens[0].precoUnitario).toBe(42)
    // O desconto do item continua valendo sobre o preço novo.
    expect(r.itens[1]).toEqual(itens[1])
    // Sem preço atual (removido) ou sem produto (avulso): fica como estava.
    expect(r.itens[2].precoUnitario).toBe(10)
    expect(r.itens[3].precoUnitario).toBe(5)
    // 2 × 42 + 289,90 × 0,9 + 10 + 5 − 10 de desconto + 20 de frete
    expect(totalDoOrcamento({ itens: r.itens, descontoTotal: 10, valorFrete: 20 })).toBe(84 + 260.91 + 15 - 10 + 20)
    expect(descreverAlteracoes(r.alteracoes)).toMatch(/Martelo: R\$\s?39,90 → R\$\s?42,00/)
  })
})
