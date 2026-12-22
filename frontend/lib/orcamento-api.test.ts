import { describe, expect, it } from 'vitest'
import { comNumeroEValidade, deOrcamentoApi, enderecoDoCep, montarCorpoOrcamento, orcamentoEmBranco, ENDERECO_ORCAMENTO_VAZIO, type OrcamentoApi } from './orcamento-api'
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

describe('Orçamento novo em rede lenta (item 93)', () => {
  it('número e validade chegam sem apagar o que já foi preenchido', () => {
    const digitado = { ...orcamentoEmBranco(), clienteNome: 'Cliente de teste', itens: [itemOrcamentoVazio('linha-1')] }
    const depois = comNumeroEValidade(digitado, { numero: '57', validadeOrcamentoDias: 3 })
    expect(depois).toMatchObject({ numero: '57', clienteNome: 'Cliente de teste', validade: orcamentoEmBranco({ validadeOrcamentoDias: 3 }).validade })
    expect(depois.itens).toHaveLength(1)
    expect(comNumeroEValidade({ ...digitado, numero: '60' }, { numero: '57', validadeOrcamentoDias: 3 }).numero).toBe('60')
    expect(comNumeroEValidade({ ...digitado, validade: '2099-01-01' }, { numero: '57', validadeOrcamentoDias: 3 }).validade).toBe('2099-01-01')
  })
})

describe('Busca de CEP (item 96)', () => {
  const digitado = { ...ENDERECO_ORCAMENTO_VAZIO, logradouro: 'Rua Exemplo', bairro: 'Centro', numero: '10' }
  it('CEP genérico não apaga rua e bairro digitados', () => {
    expect(enderecoDoCep(digitado, { city: 'Cidade Pequena', state: 'SP' })).toMatchObject({ logradouro: 'Rua Exemplo', bairro: 'Centro', numero: '10', cidade: 'Cidade Pequena', uf: 'SP' })
  })
  it('CEP de outra cidade troca o endereço; CEP completo preenche tudo', () => {
    expect(enderecoDoCep({ ...digitado, cidade: 'Outra', uf: 'MG' }, { city: 'Cidade Pequena', state: 'SP' })).toMatchObject({ logradouro: '', bairro: '' })
    expect(enderecoDoCep(digitado, { street: 'Rua do CEP', neighborhood: 'Bairro', city: 'X', state: 'SP' })).toMatchObject({ logradouro: 'Rua do CEP', bairro: 'Bairro' })
  })
})

describe('Histórico do orçamento (item 97)', () => {
  it('mostra os registros da negociação, do mais novo para o mais antigo', () => {
    const api = {
      ...orcamentoEmBranco(),
      historico: undefined,
      id: 'o',
      endereco: ENDERECO_ORCAMENTO_VAZIO,
      crm: {
        interacoes: [
          { em: '2026-12-01T10:00:00.000Z', por: 'Ana', texto: 'Orçamento criado.', tipo: 'etapa' },
          { em: '2026-12-02T10:00:00.000Z', por: 'Ana', texto: 'Cliente pediu prazo.', tipo: 'contato' },
        ],
      },
    } as unknown as OrcamentoApi
    expect(deOrcamentoApi(api).orcamento.historico.map((h) => [h.descricao, h.usuario?.name])).toEqual([
      ['Cliente pediu prazo.', 'Ana'],
      ['Orçamento criado.', 'Ana'],
    ])
    expect(deOrcamentoApi({ ...api, crm: undefined }).orcamento.historico).toEqual([])
  })
})
