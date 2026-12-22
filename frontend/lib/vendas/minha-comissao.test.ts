import { describe, expect, it } from 'vitest'
import { calcularComissaoVendedor, comissaoPorItem, type ItemComissao, type RegraComissaoNomeada } from './comissao'
import { contaDaComissao, mesVizinho, posicaoNasFaixas, type LinhaComissao, type MinhaComissao } from './minha-comissao'

const faixas = [{ ate: 1000, percentual: 1 }, { ate: 3000, percentual: 2 }, { ate: null, percentual: 3 }]
const regra: RegraComissaoNomeada = { id: 'r', nome: 'R', vendedorIds: [], produtosEspeciais: [{ produtoId: 'esp', percentual: 5 }], tipo: 'faixas', percentual: 0, faixas, momento: 'pago', observacoes: '' }
const item = (valor: number, produtoId = 'p', geraComissao = true): ItemComissao => ({ valor, produtoId, geraComissao })

describe('comissão item a item', () => {
  it('nas faixas, cada venda ganha pela faixa em que caiu e a devolução tira o que somou', () => {
    const r = comissaoPorItem(regra, [
      { devolucao: false, itens: [item(1000)] },
      { devolucao: false, itens: [item(500), item(200, 'esp'), item(900, 'x', false)] },
      { devolucao: true, itens: [item(500)] },
    ])
    expect(r).toEqual([[10], [10, 10, 0], [-10]])
  })

  it('a soma das linhas é sempre a comissão do mês, no centavo', () => {
    let semente = 7
    const sorteio = () => (semente = (semente * 16807) % 2147483647) / 2147483647
    for (let caso = 0; caso < 200; caso++) {
      const r = caso % 2 ? regra : { ...regra, tipo: 'percentual' as const, percentual: 1.75 }
      const movimentos = Array.from({ length: 12 }, () => ({ devolucao: sorteio() < 0.3, itens: [1, 2].map(() => item(Math.round(sorteio() * 70000) / 100, sorteio() < 0.2 ? 'esp' : 'p', sorteio() > 0.1)) }))
      const lado = (d: boolean) => movimentos.filter((m) => m.devolucao === d).flatMap((m) => m.itens)
      const { comissaoBruta } = calcularComissaoVendedor({ regras: [r] }, 'v', lado(false), lado(true))
      const soma = comissaoPorItem(r, movimentos, comissaoBruta).flat().reduce((s, v) => s + v, 0)
      expect(soma).toBeCloseTo(comissaoBruta, 6)
    }
  })
})

describe('conta escrita', () => {
  const l = (comissao: number) => ({ comissao, valor: 0, base: 0 }) as LinhaComissao
  const d = (vendas: number, devolucoes: number, comissao: number, trazido: number, sobra: number) =>
    ({ vendas: [l(vendas)], devolucoes: devolucoes ? [l(devolucoes)] : [], comissao, semRegra: '', sobra: { comissaoDoMes: vendas + devolucoes, trazido, sobra } }) as unknown as MinhaComissao
  const soma = (x: MinhaComissao) => contaDaComissao(x).reduce((s, p) => s + p.valor, 0)

  it('os passos somam a comissão, também com desconto que passa para o mês seguinte', () => {
    expect(soma(d(40, -10, 15, 15, 0))).toBe(15)
    expect(contaDaComissao(d(10, -30, 0, 5, 25)).at(-1)).toEqual({ rotulo: 'Desconto que passa para o mês seguinte', valor: 25 })
    expect(soma(d(10, -30, 0, 5, 25))).toBe(0)
    expect(soma(d(10, 0, 30, -20, 0))).toBe(30)
  })

  it('faixa atual e quanto falta para a próxima', () => {
    expect(posicaoNasFaixas(faixas, -50)).toEqual({ atual: 0, falta: 1000 })
    expect(posicaoNasFaixas(faixas, 1000)).toEqual({ atual: 1, falta: 2000 })
    expect(posicaoNasFaixas(faixas, 9000)).toEqual({ atual: 2, falta: null })
  })

  it('mês vizinho vira o ano', () => {
    expect(mesVizinho('2026-12', 1)).toBe('2027-01')
    expect(mesVizinho('2027-01', -1)).toBe('2026-12')
  })
})
