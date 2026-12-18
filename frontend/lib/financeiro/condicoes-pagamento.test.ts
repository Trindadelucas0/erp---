import { describe, expect, it } from 'vitest'
import { itemNaCondicao, itemOrcamentoVazio, resumirOrcamento } from '@/lib/orcamento-layout'
import { totalDoOrcamento } from '@/lib/vendas/reabrir-orcamento'
import { itensDoOrcamento, parcelasOferecidas } from '@/lib/receber-pagamento-orcamento'
import {
  CONDICOES_PADRAO,
  descreverCondicao,
  lerPrazos,
  limparCondicao,
  opcoesCondicaoOrcamento,
  parcelasSemAcrescimo,
  percentualDoPagamento,
  recusaFormaNaoAceita,
  precoNaCondicao,
  validarCondicao,
  valorCondicaoNoSelect,
} from './condicoes-pagamento'

describe('Condições de pagamento', () => {
  it('lê prazos e limpa o que não é da forma', () => {
    expect(lerPrazos('30/60/90')).toEqual([30, 60, 90])
    expect(lerPrazos(' 28 / 56 ')).toEqual([28, 56])
    expect(lerPrazos('')).toEqual([])
    expect(lerPrazos('30,60')).toBeNull()
    // Pix não guarda prazos nem parcelas.
    expect(limparCondicao({ nome: ' Pix ', formas: ['pix'], prazos: [30], parcelasMax: 3 }, 'x')).toMatchObject({ nome: 'Pix', prazos: [], parcelasMax: null })
    // Formato antigo (uma forma, "parcelas") vira a lista; forma repetida/desconhecida some.
    expect(limparCondicao({ nome: 'C', forma: 'cartao_credito', parcelas: 6 } as never, 'c')).toMatchObject({ formas: ['cartao_credito'], parcelasMax: 6 })
    expect(limparCondicao({ nome: 'V', formas: ['boleto', 'pix', 'pix', 'cheque'] as never, prazos: [30] }, 'v').formas).toEqual(['pix', 'boleto'])
  })

  it('validações', () => {
    const base = limparCondicao({ nome: 'Boleto 30/60', formas: ['boleto'], prazos: [30, 60] }, 'b')
    expect(validarCondicao(base)).toBe('')
    expect(validarCondicao({ ...base, formas: [] })).toMatch(/Escolha a forma/)
    // Uma forma por condição (o caixa troca de forma pelo custo).
    expect(validarCondicao({ ...base, formas: ['pix', 'boleto'] })).toMatch(/só uma forma/)
    expect(validarCondicao({ ...base, prazos: [] })).toMatch(/prazos/)
    expect(validarCondicao({ ...base, prazos: [60, 30] })).toMatch(/crescentes/)
    expect(validarCondicao({ ...base, nome: '' })).toMatch(/nome/)
    expect(validarCondicao({ ...base, ajustePercentual: 80 })).toMatch(/50%/)
    expect(validarCondicao(limparCondicao({ nome: 'Crédito', formas: ['cartao_credito'], parcelasMax: 0 }, 'c'))).toMatch(/máximo de parcelas/)
    expect(validarCondicao({ ...base, id: 'outra', nome: 'boleto 30/60' }, [base])).toMatch(/Já existe/)
    expect(CONDICOES_PADRAO.every((c) => validarCondicao(c, CONDICOES_PADRAO) === '')).toBe(true)
  })

  it('crédito: uma tabela de acréscimo por parcela no mesmo cadastro', () => {
    const c = limparCondicao(
      { nome: 'Crédito até 6x', formas: ['cartao_credito'], parcelasMax: 6, acrescimoParcelas: [0, 0, 0, 2.5, 3.249, 4], ajustePercentual: 5 },
      'cc'
    )
    // Uma posição por parcela; o ajuste geral não vale quando só aceita crédito.
    expect(c.acrescimoParcelas).toEqual([0, 0, 0, 2.5, 3.25, 4])
    expect(c.ajustePercentual).toBe(0)
    expect(parcelasSemAcrescimo(c.acrescimoParcelas)).toBe(3)
    // Máximo menor corta a tabela; maior completa com zero.
    expect(limparCondicao({ ...c, parcelasMax: 2 }, 'cc').acrescimoParcelas).toEqual([0, 0])
    expect(limparCondicao({ ...c, parcelasMax: 8 }, 'cc').acrescimoParcelas).toEqual([0, 0, 0, 2.5, 3.25, 4, 0, 0])
    expect(validarCondicao({ ...c, acrescimoParcelas: [0, 0, 0, 120, 0, 0] })).toMatch(/4x/)
    // Condição antiga (sem tabela) vira tabela zerada.
    expect(limparCondicao({ nome: 'X', forma: 'cartao_credito', parcelas: 3 } as never, 'x').acrescimoParcelas).toEqual([0, 0, 0])

    const orc = { acrescimoParcelas: c.acrescimoParcelas, ajusteGeralPercentual: -5 }
    expect(percentualDoPagamento(orc, 'cartao_credito', 5)).toBe(3.25)
    expect(percentualDoPagamento(orc, 'cartao_credito', 2)).toBe(0)
    expect(percentualDoPagamento(orc, 'pix', null)).toBe(-5)
    expect(percentualDoPagamento(orc, 'cartao_credito', 9)).toBe(-5)
    // Orçamento gravado antes da tabela: usa o ajuste que ele tinha.
    expect(percentualDoPagamento({ ajusteCondicaoPercentual: 2 }, 'pix', null)).toBe(2)
  })

  it('recebimento mostra os itens com o % que o vendedor embutiu no orçamento', () => {
    const itens = [{ id: 'i', codigo: 'A', descricao: 'A', quantidade: 1, unidade: 'UN', precoUnitario: 100, percentualDesconto: 0 }]
    expect(itensDoOrcamento({ itens, ajusteCondicaoPercentual: 4 })[0].precoUnitario).toBe(104)
    expect(itensDoOrcamento({ itens, ajusteCondicaoPercentual: 0 })[0].precoUnitario).toBe(100)
    // Parcelas: com condição, de 1x ao máximo dela; orçamento antigo, as do cartão.
    const doCartao = [{ numeroParcelas: 1 }, { numeroParcelas: 12 }]
    expect(parcelasOferecidas({ formasPagamento: ['cartao_credito'], parcelasCredito: 3 }, doCartao).map((p) => p.numeroParcelas)).toEqual([1, 2, 3])
    expect(parcelasOferecidas({ formasPagamento: [], parcelasCredito: null }, doCartao)).toEqual(doCartao)
  })

  it('recebimento só aceita as formas da condição', () => {
    expect(recusaFormaNaoAceita(['pix', 'boleto'], 'pix')).toBe('')
    expect(recusaFormaNaoAceita(['pix', 'boleto'], 'dinheiro')).toBe('Dinheiro não é aceito na condição deste orçamento. Formas aceitas: Pix, Boleto.')
    // Orçamento antigo (sem lista): qualquer forma.
    expect(recusaFormaNaoAceita([], 'dinheiro')).toBe('')
  })

  it('descrição e ajuste no total', () => {
    expect(descreverCondicao({ formas: ['boleto'], prazos: [30, 60, 90], parcelasMax: null, ajustePercentual: 0 })).toBe('Boleto · boleto 30/60/90 dias')
    expect(descreverCondicao({ formas: ['pix'], prazos: [], parcelasMax: null, ajustePercentual: -5 })).toBe('Pix · desconto de 5%')
    expect(descreverCondicao({ formas: ['pix', 'cartao_credito'], prazos: [], parcelasMax: 10, ajustePercentual: -3 })).toBe(
      'Pix, Cartão de Crédito · crédito em até 10x sem acréscimo · desconto de 3% nas outras formas'
    )
    expect(
      descreverCondicao({ formas: ['cartao_credito'], prazos: [], parcelasMax: 4, acrescimoParcelas: [0, 0, 2, 3], ajustePercentual: 0 })
    ).toBe('Cartão de Crédito · crédito em até 4x (sem acréscimo até 2x)')
    // Ajuste embutido no preço unitário, arredondado ao centavo.
    expect(precoNaCondicao(1000, -5)).toBe(950)
    expect(precoNaCondicao(10.33, 4)).toBe(10.74)
    expect(precoNaCondicao(1.4925, 0)).toBe(1.4925)
  })

  it('campo do orçamento: ativas, a inativa salva e a forma antiga', () => {
    const lista = [
      ...CONDICOES_PADRAO,
      { ...CONDICOES_PADRAO[1], id: 'pix-velho', nome: 'Pix 10% off', ajustePercentual: -10, ativa: false },
    ]
    const ativas = opcoesCondicaoOrcamento(lista, { condicaoPagamento: '' })
    expect(ativas.map((o) => o.value)).toEqual(CONDICOES_PADRAO.map((c) => c.id))
    expect(opcoesCondicaoOrcamento(lista, { condicaoPagamento: 'pix', condicaoPagamentoId: 'pix-velho' }).at(-1)).toEqual({ value: 'pix-velho', label: 'Pix 10% off (inativa)' })
    expect(valorCondicaoNoSelect({ condicaoPagamento: 'boleto' })).toBe('forma:boleto')
    expect(opcoesCondicaoOrcamento(lista, { condicaoPagamento: 'boleto' }).at(-1)?.label).toMatch(/^Boleto \(anterior/)
  })
})

describe('Resumo do orçamento com a condição', () => {
  it('soma o acréscimo / subtrai o desconto sobre os produtos', () => {
    const item = { ...itemOrcamentoVazio('1'), codigo: 'A', quantidade: 2, precoUnitario: 50, percentualDesconto: 10 }
    const base = { itens: [item], descontoTotal: 0, valorFrete: 20, outrasDespesas: 0 }
    expect(resumirOrcamento({ ...base, ajusteCondicaoPercentual: -5 })).toMatchObject({ ajusteCondicao: -4.5, total: 105.5 })
    expect(resumirOrcamento({ ...base, ajusteCondicaoPercentual: 3 })).toMatchObject({ ajusteCondicao: 2.7, total: 112.7 })
    expect(resumirOrcamento(base)).toMatchObject({ ajusteCondicao: 0, total: 110 })
    // Mesma conta do servidor.
    expect(totalDoOrcamento({ ...base, ajusteCondicaoPercentual: -5 })).toBe(105.5)
    // Preço unitário 10,33 + 4% = 10,74; 3 un. = 32,22 (a soma bate com o preço mostrado).
    const quebrado = { ...item, precoUnitario: 10.33, quantidade: 3, percentualDesconto: 0 }
    expect(itemNaCondicao(quebrado, 4).precoUnitario).toBe(10.74)
    expect(resumirOrcamento({ ...base, itens: [quebrado], valorFrete: 0, ajusteCondicaoPercentual: 4 }).total).toBe(32.22)
    expect(totalDoOrcamento({ ...base, itens: [quebrado], valorFrete: 0, ajusteCondicaoPercentual: 4 })).toBe(32.22)
  })
})
