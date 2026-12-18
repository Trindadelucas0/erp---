import { describe, expect, it } from 'vitest'
import {
  formaPadraoDoOrcamento,
  tituloParcelasDoPedido,
} from './receber-pagamento-orcamento'

describe('tituloParcelasDoPedido', () => {
  it('só fala em boleto quando a venda é no boleto', () => {
    expect(tituloParcelasDoPedido({ condicaoPagamento: 'boleto' })).toBe('Parcelas do boleto')
    expect(tituloParcelasDoPedido({ condicaoPagamento: 'cond-1', formasPagamento: ['boleto'] })).toBe('Parcelas do boleto')
    expect(tituloParcelasDoPedido({ condicaoPagamento: 'pix', formaPaga: 'boleto' })).toBe('Parcelas do boleto')
  })

  it('pedido no Pix não mostra "boleto", pago ou não', () => {
    expect(tituloParcelasDoPedido({ condicaoPagamento: 'pix' })).toBe('Parcelas a receber')
    expect(tituloParcelasDoPedido({ condicaoPagamento: 'pix', formaPaga: 'pix' })).toBe('Parcelas recebidas no caixa')
    // Combinado no boleto, mas o cliente pagou em dinheiro: vale a forma paga.
    expect(tituloParcelasDoPedido({ condicaoPagamento: 'boleto', formaPaga: 'dinheiro' })).toBe('Parcelas recebidas no caixa')
  })

  it('cartão e pagamento dividido', () => {
    expect(tituloParcelasDoPedido({ condicaoPagamento: 'pix', formaPaga: 'cartao_credito' })).toBe('Parcelas do cartão (a receber da adquirente)')
    expect(tituloParcelasDoPedido({ condicaoPagamento: 'pix', formaPaga: 'dinheiro+cartao_credito' })).toBe('Parcelas do pagamento')
  })
})

describe('formaPadraoDoOrcamento', () => {
  it('prazo 30 dias não escolhe a forma; o padrão é pix', () => {
    expect(formaPadraoDoOrcamento('30_dias')).toBe('pix')
  })

  it('abre na forma combinada no orçamento', () => {
    expect(formaPadraoDoOrcamento('cartao_credito')).toBe('cartao_credito')
    expect(formaPadraoDoOrcamento('boleto')).toBe('boleto')
    expect(formaPadraoDoOrcamento('dinheiro')).toBe('dinheiro')
    expect(formaPadraoDoOrcamento('a_vista')).toBe('dinheiro')
  })

  it('condição cadastrada abre numa forma aceita', () => {
    expect(formaPadraoDoOrcamento('cond-123', ['cartao_credito', 'boleto'])).toBe('cartao_credito')
    expect(formaPadraoDoOrcamento('cond-123', ['boleto', 'pix'])).toBe('pix')
    expect(formaPadraoDoOrcamento('a_vista', ['pix'])).toBe('pix')
  })
})
