import { describe, expect, it } from 'vitest'
import {
  freteDisponivel,
  saldoDosItens,
  statusDaDevolucao,
  validarFoto,
  validarQualidade,
  TAMANHO_MAXIMO_FOTO,
  type DevolucaoVenda,
  type PedidoParaDevolucao,
} from './devolucoes'
import { pendenciaDaBaixa } from './servidor/devolucoes'
import { dimensoesReduzidas } from './foto-baixa'

const pedido: PedidoParaDevolucao = {
  id: 'pv-1',
  numero: '1',
  clienteNome: 'Cliente',
  valorFrete: 50,
  itens: [{ id: 'torneira', descricao: 'Torneira', quantidade: 3, total: 270 }],
}

const FOTO = 'data:image/jpeg;base64,' + 'A'.repeat(100)

function devolucao(status: DevolucaoVenda['status'], qtd = 1, frete = false): DevolucaoVenda {
  return {
    id: 'd', numero: '1', data: '2026-12-01', status, pedidoId: 'pv-1', pedidoNumero: '1', clienteId: null, clienteNome: 'Cliente',
    itens: [{ itemId: 'torneira', codigo: 'T1', descricao: 'Torneira', unidade: 'UN', quantidade: qtd, valorUnitario: 90, total: 90 * qtd }],
    devolveuFrete: frete, valorFrete: frete ? 50 : 0, totalItens: 0, total: 0, motivo: '',
  }
}

describe('status da devolução', () => {
  it('sem status (antiga) conta como concluída', () => {
    expect(statusDaDevolucao({})).toBe('concluida')
    expect(statusDaDevolucao({ status: 'solicitada' })).toBe('solicitada')
  })
  it('solicitação pendente já consome o saldo; cancelada devolve o saldo e o frete', () => {
    expect(saldoDosItens(pedido, [devolucao('solicitada', 2)]).torneira.saldo).toBe(1)
    expect(saldoDosItens(pedido, [devolucao('cancelada', 2)]).torneira.saldo).toBe(3)
    expect(freteDisponivel(pedido, [devolucao('cancelada', 1, true)])).toBe(50)
    expect(freteDisponivel(pedido, [devolucao('solicitada', 1, true)])).toBe(0)
  })
})

describe('conferência de qualidade', () => {
  it('foto: obrigatória, imagem em data URL e pequena', () => {
    expect(validarFoto('')).not.toBe('')
    expect(validarFoto('http://x/foto.jpg')).not.toBe('')
    expect(validarFoto(FOTO)).toBe('')
    expect(validarFoto('data:image/jpeg;base64,' + 'A'.repeat(TAMANHO_MAXIMO_FOTO))).toMatch(/grande/)
  })
  it('condição obrigatória; com problema exige descrição', () => {
    expect(validarQualidade({ foto: FOTO })).toMatch(/condição/)
    expect(validarQualidade({ condicao: 'perfeita', foto: FOTO })).toBe('')
    expect(validarQualidade({ condicao: 'avariada', foto: FOTO })).toMatch(/Descreva/)
    expect(validarQualidade({ condicao: 'avariada', observacao: 'tampa quebrada', foto: FOTO })).toBe('')
    expect(validarQualidade({ condicao: 'perfeita' })).toMatch(/foto/)
  })
})

describe('pendência da baixa', () => {
  const qualidade = { condicao: 'perfeita' as const, observacao: '', foto: FOTO, pessoaId: 'p', pessoaNome: 'P', em: '' }
  it('exige bipar tudo e conferir a qualidade de cada item', () => {
    const d = devolucao('solicitada', 2)
    expect(pendenciaDaBaixa(d)).toMatch(/Falta bipar Torneira: 0 de 2/)
    d.conferencia = { torneira: { conferida: 2, qualidade: null } }
    expect(pendenciaDaBaixa(d)).toMatch(/qualidade/)
    d.conferencia = { torneira: { conferida: 2, qualidade } }
    expect(pendenciaDaBaixa(d)).toBe('')
  })
})

describe('foto em baixa resolução', () => {
  it('lado maior até 640 mantendo a proporção', () => {
    expect(dimensoesReduzidas(4000, 3000)).toEqual({ largura: 640, altura: 480 })
    expect(dimensoesReduzidas(1080, 1920)).toEqual({ largura: 360, altura: 640 })
    expect(dimensoesReduzidas(300, 200)).toEqual({ largura: 300, altura: 200 })
  })
})
