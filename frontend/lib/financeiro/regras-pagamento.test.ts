import { describe, expect, it } from 'vitest'
import {
  REGRAS_PAGAMENTO_PADRAO,
  creditoPodeSerUsado,
  custoConhecido,
  custoDoPagamento,
  normalizarRegrasPagamento,
  origemDoCredito,
  pagamentoNegociado,
  recusaFormaMaisCara,
  recusaFormaNoCaixa,
  validarRegrasPagamento,
  type CustoDaCondicao,
} from './regras-pagamento'

const regras = REGRAS_PAGAMENTO_PADRAO
// Condição "Cartão até 12x": outras formas custam 1%; crédito 3% em 1x e +1% por parcela.
const custos: CustoDaCondicao = { nome: 'Cartão até 12x', custoPercentual: 1, custoParcelas: Array.from({ length: 12 }, (_, i) => 3 + i) }
const condicao = { formasPagamento: ['dinheiro', 'pix', 'cartao_debito', 'cartao_credito'], parcelasCredito: 12 }

describe('custo do pagamento na condição', () => {
  it('crédito pela tabela de parcelas; outras formas pelo custo geral', () => {
    expect(custoDoPagamento(custos, 'cartao_credito', 1)).toBe(3)
    expect(custoDoPagamento(custos, 'cartao_credito', 12)).toBe(14)
    expect(custoDoPagamento(custos, 'dinheiro')).toBe(1)
    expect(custoDoPagamento(custos, 'credito_cliente')).toBe(0)
  })
})

describe('uma forma por condição: o caixa troca de forma pelo custo', () => {
  // Condição "Crédito até 10x"; Pix custa 0% e débito 1% pelas outras condições; boleto sem condição.
  const credito10: CustoDaCondicao = {
    nome: 'Crédito até 10x',
    custoPercentual: 0,
    custoParcelas: Array.from({ length: 10 }, (_, i) => 2 + i),
    formas: ['cartao_credito'],
    custoOutrasFormas: { pix: 0, cartao_debito: 1, dinheiro: 0 },
    custoOutrasParcelas: [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13],
  }
  const formas = ['cartao_credito']
  const negociado6x = pagamentoNegociado({ formasPagamento: formas, parcelasEscolhidas: 6, parcelasCredito: 10 }, credito10)

  it('custo de forma fora da condição vem das outras condições; sem condição é desconhecido', () => {
    expect(custoConhecido(credito10, 'pix')).toBe(0)
    expect(custoConhecido(credito10, 'cartao_credito', 3)).toBe(4)
    expect(custoConhecido(credito10, 'boleto')).toBeNull()
  })
  it('Pix (mais barato) passa; boleto fora da condição não; trava desligada libera', () => {
    expect(recusaFormaNoCaixa(regras, formas, negociado6x, credito10, 'pix')).toBe('')
    // Parcelas da própria condição: a forma passa; o custo maior (7x) é barrado por recusaFormaMaisCara.
    expect(recusaFormaNoCaixa(regras, formas, negociado6x, credito10, 'cartao_credito', 7)).toBe('')
    expect(recusaFormaMaisCara(regras, negociado6x, credito10, 'cartao_credito', 7)).toMatch(/custa mais/)
    expect(recusaFormaNoCaixa(regras, formas, negociado6x, credito10, 'boleto')).toMatch(/Boleto só/)
    expect(recusaFormaNoCaixa({ ...regras, travarFormaMaisCara: false }, formas, negociado6x, credito10, 'dinheiro')).toBe('')
    // Orçamento sem condição aceita qualquer forma.
    expect(recusaFormaNoCaixa(regras, [], null, null, 'boleto')).toBe('')
  })
  it('negociado Pix: crédito mais caro bloqueia; forma sem custo cadastrado também', () => {
    const pix: CustoDaCondicao = { ...credito10, nome: 'Pix', custoPercentual: 0, custoParcelas: [], formas: ['pix'], custoOutrasFormas: { cartao_debito: 1 } }
    const negociadoPix = pagamentoNegociado({ formasPagamento: ['pix'] }, pix)
    expect(recusaFormaNoCaixa(regras, ['pix'], negociadoPix, pix, 'cartao_credito', 1)).toMatch(/custa mais/)
    expect(recusaFormaNoCaixa(regras, ['pix'], negociadoPix, pix, 'dinheiro')).toMatch(/não tem custo cadastrado/)
  })
})

describe('pagamento negociado', () => {
  it('parcelas escolhidas pelo vendedor valem como o negociado', () => {
    expect(pagamentoNegociado({ ...condicao, parcelasEscolhidas: 1 }, custos)).toMatchObject({ forma: 'cartao_credito', parcelas: 1, custo: 3 })
  })
  it('condição sem crédito: o custo geral', () => {
    expect(pagamentoNegociado({ formasPagamento: ['pix'] }, { custoPercentual: 0.5, custoParcelas: [] })).toMatchObject({ forma: 'pix', custo: 0.5, rotulo: 'Pix' })
  })
  it('sem parcelas escolhidas: o custo das formas sem parcela (o preço do orçamento é o delas)', () => {
    expect(pagamentoNegociado(condicao, custos)).toMatchObject({ forma: '', custo: 1, rotulo: 'Dinheiro, Pix, Cartão de débito' })
    expect(pagamentoNegociado({ formasPagamento: ['cartao_credito'], parcelasCredito: 12 }, custos)).toMatchObject({ forma: 'cartao_credito', parcelas: 1, custo: 3 })
  })
  it('negociado no Pix com o mesmo custo do crédito em 6x: 6x passa, 7x não', () => {
    const tabela: CustoDaCondicao = { custoPercentual: 4, custoParcelas: [2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7] }
    const pix = pagamentoNegociado({ formasPagamento: ['pix', 'cartao_credito'], parcelasCredito: 12 }, tabela)
    expect(recusaFormaMaisCara(regras, pix, tabela, 'cartao_credito', 6)).toBe('')
    expect(recusaFormaMaisCara(regras, pix, tabela, 'cartao_credito', 7)).toMatch(/Cartão de crédito em 7x custa mais/)
    expect(recusaFormaMaisCara(regras, pix, tabela, 'dinheiro')).toBe('')
  })
  it('sem condição cadastrada: sem trava', () => {
    expect(pagamentoNegociado({ formasPagamento: ['pix'] }, null)).toBeNull()
    expect(pagamentoNegociado({ formasPagamento: [] }, custos)).toBeNull()
  })
})

describe('pagamento mais caro que o negociado', () => {
  const negociado1x = pagamentoNegociado({ ...condicao, parcelasEscolhidas: 1 }, custos)

  it('negociado 1x: recusa 12x, aceita 1x e dinheiro', () => {
    expect(recusaFormaMaisCara(regras, negociado1x, custos, 'cartao_credito', 12)).toMatch(/custa mais para a empresa \(14%\)/)
    expect(recusaFormaMaisCara(regras, negociado1x, custos, 'cartao_credito', 1)).toBe('')
    expect(recusaFormaMaisCara(regras, negociado1x, custos, 'dinheiro')).toBe('')
  })
  it('parcelas com o mesmo custo podem ser trocadas', () => {
    const iguais: CustoDaCondicao = { custoPercentual: 0, custoParcelas: [2, 2, 2, 5] }
    const neg = pagamentoNegociado({ formasPagamento: ['cartao_credito'], parcelasCredito: 4, parcelasEscolhidas: 1 }, iguais)
    expect(recusaFormaMaisCara(regras, neg, iguais, 'cartao_credito', 3)).toBe('')
    expect(recusaFormaMaisCara(regras, neg, iguais, 'cartao_credito', 4)).not.toBe('')
  })
  it('trava desligada ou sem negociado: aceita', () => {
    expect(recusaFormaMaisCara({ ...regras, travarFormaMaisCara: false }, negociado1x, custos, 'cartao_credito', 12)).toBe('')
    expect(recusaFormaMaisCara(regras, null, custos, 'cartao_credito', 12)).toBe('')
  })
})

describe('crédito do cliente pela origem', () => {
  const dinheiro = pagamentoNegociado({ formasPagamento: ['dinheiro'] }, { custoPercentual: 0, custoParcelas: [] })
  const doze = pagamentoNegociado({ ...condicao, parcelasEscolhidas: 12 }, custos)

  it('crédito de venda em 12x não entra em venda no dinheiro', () => {
    expect(creditoPodeSerUsado(regras, dinheiro, { custo: 14, rotulo: 'Cartão de crédito em 12x' })).toBe(false)
    expect(creditoPodeSerUsado(regras, doze, { custo: 14, rotulo: 'Cartão de crédito em 12x' })).toBe(true)
    expect(creditoPodeSerUsado(regras, doze, { custo: 0, rotulo: 'Dinheiro' })).toBe(true)
  })
  it('sem origem gravada ou trava desligada: pode', () => {
    expect(creditoPodeSerUsado(regras, dinheiro, null)).toBe(true)
    expect(creditoPodeSerUsado({ ...regras, travarCreditoDeFormaMaisCara: false }, dinheiro, { custo: 14, rotulo: '' })).toBe(true)
  })
  it('origem: a parte mais cara do pagamento', () => {
    expect(origemDoCredito({ forma: 'pix+cartao_credito', partes: [{ forma: 'pix' }, { forma: 'cartao_credito', numeroParcelas: 6 }] }, custos)).toEqual({
      custo: 8,
      rotulo: 'Cartão de crédito em 6x',
    })
    expect(origemDoCredito({ forma: 'dinheiro' }, custos)).toEqual({ custo: 1, rotulo: 'Dinheiro' })
    expect(origemDoCredito({ forma: 'credito_cliente', partes: [{ forma: 'credito_cliente' }] }, custos)).toBeNull()
    expect(origemDoCredito({ forma: 'dinheiro' }, null)).toBeNull()
  })
})

describe('parâmetros', () => {
  it('normaliza com os padrões e valida', () => {
    expect(normalizarRegrasPagamento(undefined)).toEqual(REGRAS_PAGAMENTO_PADRAO)
    expect(normalizarRegrasPagamento({ travarFormaMaisCara: false }).travarFormaMaisCara).toBe(false)
    expect(validarRegrasPagamento(undefined)).toBeNull()
    expect(validarRegrasPagamento({ travarFormaMaisCara: 'sim' })).toMatch(/sim ou não/)
  })
})
