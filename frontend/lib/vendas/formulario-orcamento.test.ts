import { describe, expect, it } from 'vitest'
import { assinaturaDoOrcamento, pendenciasParaFechar, previaBoletos, textoPreviaBoletos, type DadosParaPendencias } from './formulario-orcamento'

const pronto: DadosParaPendencias = {
  clienteNome: 'Cliente',
  qtdItens: 2,
  temCondicao: true,
  faltaParametroBoleto: false,
  erroAgendamento: null,
  erroFrete: null,
  faltaObservacao: null,
  erroProdutosRepetidos: null,
  quantidadesInvalidas: [],
  faltasEstoque: [],
  itensAcimaDoEstoque: [],
}

describe('pendências para fechar o pedido', () => {
  it('orçamento completo não tem pendência', () => {
    expect(pendenciasParaFechar(pronto)).toEqual([])
  })

  it('orçamento em branco: cliente e itens bloqueiam; a condição é só aviso', () => {
    const lista = pendenciasParaFechar({ ...pronto, clienteNome: ' ', qtdItens: 0, temCondicao: false })
    expect(lista.map((p) => [p.id, p.bloqueia])).toEqual([
      ['cliente', true],
      ['itens', true],
      ['condicao', false],
    ])
  })

  it('entrega e observação apontam para o campo de cada uma', () => {
    const lista = pendenciasParaFechar({ ...pronto, erroAgendamento: 'Escolha o período.', erroFrete: 'Frete não permitido.', faltaObservacao: 'Preencha a observação.' })
    expect(lista.map((p) => p.alvo)).toEqual(['data-entrega', 'orcamento-frete', 'observacao-interna'])
    expect(lista.every((p) => p.bloqueia)).toBe(true)
  })

  it('falta conferida no servidor bloqueia e substitui o aviso da tela', () => {
    const soTela = pendenciasParaFechar({ ...pronto, itensAcimaDoEstoque: ['Argamassa'] })
    expect(soTela).toEqual([{ id: 'estoque-tela-0', texto: 'Argamassa: a quantidade passa do estoque.', alvo: 'bloco-itens', bloqueia: false }])
    const servidor = pendenciasParaFechar({ ...pronto, itensAcimaDoEstoque: ['Argamassa'], faltasEstoque: ['Argamassa: faltam 8'] })
    expect(servidor).toEqual([{ id: 'estoque-0', texto: 'Sem estoque: Argamassa: faltam 8', alvo: 'bloco-itens', bloqueia: true }])
  })

  it('condição com boleto sem parâmetro vira aviso', () => {
    expect(pendenciasParaFechar({ ...pronto, faltaParametroBoleto: true }).map((p) => p.id)).toEqual(['boleto'])
  })
})

describe('previsão dos boletos', () => {
  const moeda = (v: number) => `R$ ${v.toFixed(2).replace('.', ',')}`

  it('divide o valor pelos prazos e conta os vencimentos a partir de hoje', () => {
    const previa = previaBoletos(3652.37, [28, 56], '2026-12-21')!
    expect(previa).toEqual({ quantidade: 2, valorParcela: 1826.19, vencimentos: ['2027-01-18', '2027-02-15'] })
    expect(textoPreviaBoletos(previa, moeda)).toBe('2 boletos de cerca de R$ 1826,19 · 18/01/2027 e 15/02/2027')
  })

  it('um prazo só é um boleto do valor inteiro', () => {
    expect(textoPreviaBoletos(previaBoletos(100, [30], '2026-12-21')!, moeda)).toBe('1 boleto de R$ 100,00 · 20/01/2027')
  })

  it('sem prazos ou sem valor não há previsão', () => {
    expect(previaBoletos(100, [], '2026-12-21')).toBeNull()
    expect(previaBoletos(0, [28], '2026-12-21')).toBeNull()
    expect(previaBoletos(100, undefined, '2026-12-21')).toBeNull()
  })
})

describe('assinatura do orçamento (alterações não salvas)', () => {
  const base = { numero: '1', clienteNome: 'A', historico: [], pedidoVenda: null, itens: [{ id: 'i1', quantidade: 2, estoque: null, miniatura: null }] }

  it('estoque, miniatura e histórico buscados pela tela não contam como alteração', () => {
    const depois = { ...base, historico: [{ id: 'h' }], itens: [{ id: 'i1', quantidade: 2, estoque: 10, miniatura: '/foto.jpg' }] }
    expect(assinaturaDoOrcamento(depois, {}, '', '')).toBe(assinaturaDoOrcamento(base, {}, '', ''))
  })

  it('quantidade, cliente, endereço e observações contam', () => {
    const original = assinaturaDoOrcamento(base, { cep: '' }, '', '')
    expect(assinaturaDoOrcamento({ ...base, itens: [{ ...base.itens[0], quantidade: 3 }] }, { cep: '' }, '', '')).not.toBe(original)
    expect(assinaturaDoOrcamento({ ...base, clienteNome: 'B' }, { cep: '' }, '', '')).not.toBe(original)
    expect(assinaturaDoOrcamento(base, { cep: '38400' }, '', '')).not.toBe(original)
    expect(assinaturaDoOrcamento(base, { cep: '' }, '', 'obs')).not.toBe(original)
  })
})
