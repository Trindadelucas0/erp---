import { describe, expect, it } from 'vitest'
import { limparCondicao } from '@/lib/financeiro/condicoes-pagamento'
import { custosDasOutrasFormas } from './condicoes-pagamento'

describe('custo das outras formas (para o caixa trocar de forma)', () => {
  it('por forma, o maior custo; no crédito, por parcela, até onde alguma condição cobre', () => {
    const condicoes = [
      limparCondicao({ nome: 'Pix', formas: ['pix'], custoPercentual: 0.5 }, 'a'),
      limparCondicao({ nome: 'Pix promo', formas: ['pix'], custoPercentual: 1 }, 'b'),
      limparCondicao({ nome: 'Crédito 1x', formas: ['cartao_credito'], parcelasMax: 1, custoParcelas: [3] }, 'c'),
      limparCondicao({ nome: 'Crédito 3x', formas: ['cartao_credito'], parcelasMax: 3, custoParcelas: [2, 4, 5] }, 'd'),
    ]
    expect(custosDasOutrasFormas(condicoes)).toEqual({ custoOutrasFormas: { pix: 1 }, custoOutrasParcelas: [3, 4, 5] })
  })
})
