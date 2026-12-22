import { describe, expect, it } from 'vitest'
import type { Banco, Registro } from '@/lib/servidor/banco-json'
import { ajustarEstoqueDoProduto } from './ajuste-estoque'
import { kardex } from './estoque'

const usuario: Registro = { id: 'u1', nome: 'João Estoquista' }
const banco = (extra: Record<string, unknown> = {}): Banco =>
  ({
    produtos: [{ id: 'p1', sku: 'TIN-1', nomeVenda: 'Tinta', estoque: 10, precoCusto: 5 }],
    fornecedores: [{ id: 'f1', razaoSocial: 'Cimentos Beta Ltda', cnpj: '99888777000166' }],
    movimentosEstoque: [],
    pedidosVenda: [],
    requisicoes: [],
    saldosEndereco: [],
    ...extra,
  }) as unknown as Banco
const produto = (b: Banco) => (b.produtos as Registro[])[0]
const ajustar = (b: Banco, corpo: Record<string, unknown>) => ajustarEstoqueDoProduto(b, 'p1', { observacao: 'contagem da loja', ...corpo }, usuario)

describe('ajuste de inventário pelo extrato (item 60)', () => {
  it('quantidade final ou diferença mudam o físico e ficam no extrato', () => {
    const b = banco()
    expect(ajustar(b, { quantidadeNova: 7, precoCusto: 4.5, fornecedorPessoaId: 'f1' })).toMatchObject({ saldo: 7, avisoSemCusto: false })
    expect(ajustar(b, { delta: 2.5, precoCusto: null })).toMatchObject({ saldo: 9.5, avisoSemCusto: true })
    expect(produto(b)).toMatchObject({ estoque: 9.5, precoCusto: 5 })
    const linhas = kardex(b, new URLSearchParams({ produtoId: 'p1' }))!.linhas
    expect(linhas.map((l) => [l.qtdSaida, l.qtdEntrada, l.saldo, l.precoCusto, l.motivo])).toEqual([
      [3, null, 7, 4.5, 'contagem da loja'],
      [null, 2.5, 9.5, null, 'contagem da loja'],
    ])
    expect(linhas[0].parceiroNome).toBe('Cimentos Beta Ltda')
  })

  it('recusa sem motivo, sem mudança, inválido e negativo (salvo produto que permite)', () => {
    const b = banco()
    expect(() => ajustar(b, { quantidadeNova: 7, observacao: ' ' })).toThrow(/motivo/)
    expect(() => ajustar(b, { quantidadeNova: 10 })).toThrow(/não há o que ajustar/)
    expect(() => ajustar(b, { quantidadeNova: 'abc' })).toThrow(/em número/)
    expect(() => ajustar(b, {})).toThrow(/só uma delas/)
    expect(() => ajustar(b, { delta: -11 })).toThrow(/negativo/)
    expect(produto(b).estoque).toBe(10)
    produto(b).permiteEstoqueNegativo = true
    expect(ajustar(b, { delta: -11 }).saldo).toBe(-1)
  })

  it('não baixa o total para menos do que está nos endereços', () => {
    const b = banco({ saldosEndereco: [{ id: 's1', produtoId: 'p1', endereco: 'A-01', quantidade: 8 }] })
    expect(() => ajustar(b, { quantidadeNova: 6 })).toThrow(/Há 8 deste produto nos endereços/)
    expect(ajustar(b, { quantidadeNova: 8 }).saldo).toBe(8)
    expect(ajustar(b, { delta: 1 }).saldo).toBe(9)
  })
})

describe('saldo do extrato em período anterior aos movimentos (item 110)', () => {
  it('mostra o saldo daquela época, não o de hoje', () => {
    const b = banco({ movimentosEstoque: [{ id: 'm1', produtoId: 'p1', data: '2026-11-10T15:00:00.000Z', tipoMovimento: 'compra', quantidade: 6, saldo: 10, origem: 'x' }] })
    const k = kardex(b, new URLSearchParams({ produtoId: 'p1', de: '2026-10-01', ate: '2026-10-31' }))!
    expect([k.saldoInicial, k.saldoFinal]).toEqual([4, 4])
  })
})