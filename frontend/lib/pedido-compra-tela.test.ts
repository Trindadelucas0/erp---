import { describe, expect, it } from 'vitest'
import { formVazio, itemVazio, type FormPedidoCompra, type ItemPedido } from '@/lib/pedido-compra-shared'
import {
  assinaturaDoPedido,
  lerPrazosDigitados,
  lerValorDigitado,
  pendenciasDoPedido,
  prazosDeDias,
  precoSugeridoDeCompra,
  progressoPedidoMinimo,
  textoDoValor,
  textoDosPrazos,
  totaisDoPedido,
} from '@/lib/pedido-compra-tela'

const item = (mudanca: Partial<ItemPedido> = {}): ItemPedido => ({
  ...itemVazio(),
  produtoId: 'p1',
  produtoNome: 'Bucha S10',
  quantidade: '10',
  precoUnitario: '32',
  ...mudanca,
})

/** Pedido pronto para concluir: cada teste tira ou muda uma coisa. */
const pedidoCompleto = (mudanca: Partial<FormPedidoCompra> = {}): FormPedidoCompra => ({
  ...formVazio,
  fornecedorPessoaId: 'f1',
  modalidadeTransporte: 'CIF',
  dataFaturamento: '2026-12-28',
  previsaoEntrega: '2027-01-04',
  prazos: prazosDeDias([28, 56], '2026-12-28'),
  itens: [item()],
  ...mudanca,
})

const pendencias = (form: FormPedidoCompra, extra: { creditoValido?: boolean; minimo?: number | null } = {}) => {
  const creditoValido = extra.creditoValido ?? true
  const totais = totaisDoPedido(form, creditoValido)
  return pendenciasDoPedido({ form, totalLiquido: totais.liquido, creditoValido, minimo: progressoPedidoMinimo(extra.minimo, totais.itens) })
}
const ids = (lista: { id: string }[]) => lista.map((p) => p.id)

describe('lerValorDigitado', () => {
  it('lê número em português', () => {
    expect(lerValorDigitado('1.234,56')).toBe(1234.56)
    expect(lerValorDigitado('12,5')).toBe(12.5)
    expect(lerValorDigitado('10,')).toBe(10)
  })

  it('ponto sozinho: três algarismos depois é milhar, um ou dois é decimal', () => {
    expect(lerValorDigitado('1.234')).toBe(1234)
    expect(lerValorDigitado('12.5')).toBe(12.5)
    expect(lerValorDigitado('1.234.567')).toBe(1234567)
  })

  it('vazio ou lixo vira zero', () => {
    expect(lerValorDigitado('')).toBe(0)
    expect(lerValorDigitado('abc')).toBe(0)
  })
})

describe('textoDoValor', () => {
  it('mostra vírgula e esconde o zero, a não ser que peçam', () => {
    expect(textoDoValor('28.4')).toBe('28,4')
    expect(textoDoValor('0')).toBe('')
    expect(textoDoValor('0', true)).toBe('0')
    expect(textoDoValor('')).toBe('')
  })
})

describe('prazos digitados', () => {
  it('aceita barra, espaço e vírgula; ordena e tira repetidos', () => {
    expect(lerPrazosDigitados('28/56/84')).toEqual([28, 56, 84])
    expect(lerPrazosDigitados('56 28, 28')).toEqual([28, 56])
    expect(lerPrazosDigitados('')).toEqual([])
  })

  it('para em 12 parcelas', () => {
    expect(lerPrazosDigitados(Array.from({ length: 20 }, (_, i) => i + 1).join('/'))).toHaveLength(12)
  })

  it('monta as linhas com o vencimento contado do faturamento e volta ao texto', () => {
    const prazos = prazosDeDias([28, 56], '2026-12-28')
    expect(prazos.map((p) => p.vencimento)).toEqual(['2027-01-25', '2027-02-22'])
    expect(textoDosPrazos(prazos)).toBe('28 / 56')
  })

  it('sem dias sobra uma linha em branco; sem faturamento não há vencimento', () => {
    expect(prazosDeDias([], '2026-12-28')).toEqual([{ numero: 1, dias: '', vencimento: '', valor: '' }])
    expect(prazosDeDias([30], '')[0].vencimento).toBe('')
  })
})

describe('totaisDoPedido', () => {
  it('soma itens, desconto, outras despesas, frete FOB e crédito', () => {
    const form = pedidoCompleto({
      modalidadeTransporte: 'FOB_NOTA',
      valorFrete: '50',
      creditoFornecedorId: 'c1',
      creditoAplicado: '20',
      itens: [item({ percentualDesconto: '10', outrasDespesas: '5' }), item({ produtoId: 'p2', quantidade: '2', precoUnitario: '10' })],
    })
    expect(totaisDoPedido(form, true)).toEqual({ produtos: 340, descontos: 32, outras: 5, itens: 313, frete: 50, credito: 20, liquido: 343 })
  })

  it('frete não entra no CIF e crédito inválido não é descontado', () => {
    const form = pedidoCompleto({ valorFrete: '50', creditoFornecedorId: 'c1', creditoAplicado: '9999' })
    const totais = totaisDoPedido(form, false)
    expect(totais.frete).toBe(0)
    expect(totais.credito).toBe(0)
    expect(totais.liquido).toBe(320)
  })

  it('linha sem produto não conta', () => {
    expect(totaisDoPedido(pedidoCompleto({ itens: [item(), itemVazio()] }), true).produtos).toBe(320)
  })
})

describe('progressoPedidoMinimo', () => {
  it('fornecedor sem mínimo não tem barra', () => {
    expect(progressoPedidoMinimo(null, 100)).toBeNull()
    expect(progressoPedidoMinimo(0, 100)).toBeNull()
  })

  it('diz quanto falta e quando foi atingido', () => {
    expect(progressoPedidoMinimo(1500, 895)).toEqual({ minimo: 1500, valor: 895, falta: 605, percentual: 60, atingido: false })
    expect(progressoPedidoMinimo(1500, 3200)).toMatchObject({ falta: 0, percentual: 100, atingido: true })
  })
})

describe('pendenciasDoPedido', () => {
  it('pedido completo não tem pendência', () => {
    expect(pendencias(pedidoCompleto())).toEqual([])
  })

  it('pedido em branco lista o que falta na ordem dos blocos, sem repetir a data de faturamento', () => {
    expect(ids(pendencias({ ...formVazio }))).toEqual(['fornecedor', 'itens', 'frete', 'datas', 'prazos'])
  })

  it('prazos digitados sem data de faturamento não viram segunda pendência', () => {
    const form = pedidoCompleto({ dataFaturamento: '', prazos: prazosDeDias([28], '') })
    expect(ids(pendencias(form))).toEqual(['datas'])
  })

  it('aponta o campo do item com quantidade, preço ou desconto errado', () => {
    const form = pedidoCompleto({
      itens: [item({ quantidade: '0' }), item({ produtoId: 'p2', precoUnitario: '0' }), item({ produtoId: 'p3', valorDesconto: '999' })],
    })
    // O desconto maior que o item também deixa o total negativo: essa pendência vem por último.
    expect(pendencias(form).map((p) => p.campo)).toEqual(['quantidade-item-1', 'preco-item-2', 'desconto-item-3', 'pedido-credito-valor'])
  })

  it('FOB pede transportadora; previsão antes do faturamento é recusada', () => {
    expect(ids(pendencias(pedidoCompleto({ modalidadeTransporte: 'FOB_NOTA' })))).toEqual(['transportadora'])
    const comDataErrada = pendencias(pedidoCompleto({ previsaoEntrega: '2026-12-01' }))
    expect(comDataErrada[0]).toMatchObject({ id: 'datas', campo: 'pedido-previsao-entrega' })
  })

  it('valores à mão precisam fechar com o total', () => {
    const prazos = prazosDeDias([28, 56], '2026-12-28').map((p) => ({ ...p, valor: '100' }))
    expect(ids(pendencias(pedidoCompleto({ rateioParcelas: 'manual', prazos })))).toEqual(['parcelas'])
    const fechando = prazos.map((p) => ({ ...p, valor: '160' }))
    expect(pendencias(pedidoCompleto({ rateioParcelas: 'manual', prazos: fechando }))).toEqual([])
  })

  it('crédito acima do saldo impede concluir', () => {
    const form = pedidoCompleto({ creditoFornecedorId: 'c1', creditoAplicado: '9999' })
    expect(ids(pendencias(form, { creditoValido: false }))).toEqual(['credito'])
  })

  it('pedido mínimo e prazo de 0 dia são avisos: não impedem', () => {
    const form = pedidoCompleto({ prazos: prazosDeDias([0, 28], '2026-12-28') })
    const lista = pendencias(form, { minimo: 1500 })
    expect(ids(lista)).toEqual(['minimo', 'prazo-zero'])
    expect(lista.every((p) => !p.bloqueia)).toBe(true)
  })
})

describe('precoSugeridoDeCompra', () => {
  const compra = (fornecedorPessoaId: string, precoUnitario: number) => ({ fornecedorPessoaId, precoUnitario, precoCusto: 0 })

  it('prefere a última compra deste fornecedor', () => {
    expect(precoSugeridoDeCompra('f1', 32, [compra('f2', 40), compra('f1', 17.9)])).toEqual({ valor: 17.9, origem: 'historico' })
  })

  it('sem compra deste fornecedor usa o custo do cadastro; sem custo, a última compra de qualquer um', () => {
    expect(precoSugeridoDeCompra('f1', 32, [compra('f2', 40)])).toEqual({ valor: 32, origem: 'estoque' })
    expect(precoSugeridoDeCompra('f1', 0, [compra('f2', 40)])).toEqual({ valor: 40, origem: 'historico' })
    expect(precoSugeridoDeCompra('f1', null, [])).toEqual({ valor: 0, origem: '' })
  })
})

describe('assinaturaDoPedido', () => {
  it('não muda com o jeito de escrever o número nem com o valor calculado da parcela', () => {
    const base = pedidoCompleto()
    const igual = pedidoCompleto({
      valorFrete: '0',
      itens: [item({ precoUnitario: '32.00', percentualDesconto: '' })],
      prazos: base.prazos.map((p) => ({ ...p, valor: '160' })),
    })
    expect(assinaturaDoPedido(igual)).toBe(assinaturaDoPedido(base))
  })

  it('muda quando quantidade, prazo ou observação mudam', () => {
    const base = assinaturaDoPedido(pedidoCompleto())
    expect(assinaturaDoPedido(pedidoCompleto({ itens: [item({ quantidade: '11' })] }))).not.toBe(base)
    expect(assinaturaDoPedido(pedidoCompleto({ prazos: prazosDeDias([30], '2026-12-28') }))).not.toBe(base)
    expect(assinaturaDoPedido(pedidoCompleto({ observacoes: 'entregar pela manhã' }))).not.toBe(base)
  })

  it('no rateio à mão o valor da parcela conta', () => {
    const prazos = prazosDeDias([28, 56], '2026-12-28')
    const a = pedidoCompleto({ rateioParcelas: 'manual', prazos: prazos.map((p) => ({ ...p, valor: '160' })) })
    const b = pedidoCompleto({ rateioParcelas: 'manual', prazos: prazos.map((p, i) => ({ ...p, valor: i === 0 ? '100' : '220' })) })
    expect(assinaturaDoPedido(a)).not.toBe(assinaturaDoPedido(b))
  })
})
