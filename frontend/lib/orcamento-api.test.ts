import { describe, expect, it } from 'vitest'
import { deOrcamentoApi, montarCorpoOrcamento, orcamentoEmBranco, ENDERECO_ORCAMENTO_VAZIO, type OrcamentoApi } from './orcamento-api'
import { itemOrcamentoVazio } from './orcamento-layout'

describe('Id dos itens do orçamento', () => {
  it('envia o id de cada item ao gravar', () => {
    const orcamento = { ...orcamentoEmBranco(), itens: [{ ...itemOrcamentoVazio('linha-1'), codigo: 'A' }] }
    const corpo = montarCorpoOrcamento(orcamento, ENDERECO_ORCAMENTO_VAZIO, '', '')
    expect(corpo.itens.map((i) => i.id)).toEqual(['linha-1'])
  })

  it('item gravado sem id ganha um id próprio na tela', () => {
    const item = { ...itemOrcamentoVazio(''), codigo: 'A' }
    const api = {
      ...orcamentoEmBranco(),
      id: 'o',
      endereco: ENDERECO_ORCAMENTO_VAZIO,
      complementares: '',
      observacoes: '',
      total: 0,
      itens: [{ ...item, id: undefined }, { ...item, id: null }, { ...item, id: 'x' }],
    } as unknown as OrcamentoApi
    expect(deOrcamentoApi(api).orcamento.itens.map((i) => i.id)).toEqual(['item-1', 'item-2', 'x'])
  })
})
