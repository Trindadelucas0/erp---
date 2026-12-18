import { describe, expect, it } from 'vitest'
import type { Banco } from '@/lib/servidor/banco-json'
import { documentoDoOrcamento, erroClienteNaoAprovado, saldoDeCredito, usarCredito } from './credito-cliente'
import { MENSAGEM_CLIENTE_NAO_APROVADO } from '@/lib/status-cliente'

const DOC = '12345678909'

function banco(): Banco {
  return {
    contasAPagar: [
      { id: 'a', tipo: 'credito', status: 'aberto', saldoDevedor: 30, valorTotal: 30, createdAt: '2026-01-01', pessoa: { documento: '123.456.789-09' } },
      { id: 'b', tipo: 'credito', status: 'aberto', saldoDevedor: 50, valorTotal: 50, createdAt: '2026-02-01', pessoa: { documento: DOC } },
      // Não contam: outro cliente, conta comum, já paga.
      { id: 'c', tipo: 'credito', status: 'aberto', saldoDevedor: 99, createdAt: '2026-01-01', pessoa: { documento: '98765432100' } },
      { id: 'd', tipo: 'fornecedor', status: 'aberto', saldoDevedor: 99, createdAt: '2026-01-01', pessoa: { documento: DOC } },
      { id: 'e', tipo: 'credito', status: 'pago', saldoDevedor: 0, createdAt: '2026-01-01', pessoa: { documento: DOC } },
    ],
  } as unknown as Banco
}

const conta = (b: Banco, id: string) => (b.contasAPagar as Array<Record<string, unknown>>).find((c) => c.id === id)!

describe('crédito do cliente', () => {
  it('documento do orçamento: código do cadastro ou CNPJ, só dígitos', () => {
    expect(documentoDoOrcamento({ id: 'o', clienteCodigo: '123.456.789-09' })).toBe(DOC)
    expect(documentoDoOrcamento({ id: 'o', clienteCodigo: '', cnpj: '11.222.333/0001-81' })).toBe('11222333000181')
    expect(documentoDoOrcamento({ id: 'o' })).toBe('')
  })

  it('saldo soma só as contas de crédito em aberto do cliente', () => {
    expect(saldoDeCredito(banco(), DOC)).toBe(80)
    expect(saldoDeCredito(banco(), '')).toBe(0)
  })

  it('uso parcial abate da conta mais antiga primeiro', () => {
    const b = banco()
    expect(usarCredito(b, DOC, 40, 'Orçamento 10')).toBe('')
    expect(conta(b, 'a')).toMatchObject({ saldoDevedor: 0, status: 'pago', valorPagoPrincipal: 30 })
    expect(conta(b, 'b')).toMatchObject({ saldoDevedor: 40, status: 'parcial', valorPagoPrincipal: 10 })
    expect(saldoDeCredito(b, DOC)).toBe(40)
    expect((conta(b, 'b').baixas as Array<{ forma: string }>)[0].forma).toBe('credito_cliente')
  })

  it('recusa valor acima do saldo sem alterar nada', () => {
    const b = banco()
    expect(usarCredito(b, DOC, 81, 'Orçamento 10')).toMatch(/não cobre/)
    expect(saldoDeCredito(b, DOC)).toBe(80)
  })
})

describe('cliente não aprovado no orçamento', () => {
  const b = {
    clientes: [
      { id: 'p', cpf: '123.456.789-09', statusAprovacao: 'pendente_aprovacao' },
      { id: 'r', cnpj: '11.222.333/0001-81', statusAprovacao: 'reprovado' },
      { id: 'a', cpf: '987.654.321-00', statusAprovacao: 'ativo' },
      { id: 'v', cpf: '111.444.777-35' },
    ],
  } as unknown as Banco

  it('recusa cliente pendente ou reprovado, pelo documento ou pelo id', () => {
    expect(erroClienteNaoAprovado(b, { id: 'o', clienteCodigo: '123.456.789-09' })).toBe(MENSAGEM_CLIENTE_NAO_APROVADO)
    expect(erroClienteNaoAprovado(b, { id: 'o', cnpj: '11222333000181' })).toBe(MENSAGEM_CLIENTE_NAO_APROVADO)
    expect(erroClienteNaoAprovado(b, { id: 'o', clienteId: 'p' })).toBe(MENSAGEM_CLIENTE_NAO_APROVADO)
  })

  it('libera cliente ativo, cadastro antigo sem status e cliente sem cadastro', () => {
    expect(erroClienteNaoAprovado(b, { id: 'o', clienteCodigo: '987.654.321-00' })).toBeNull()
    expect(erroClienteNaoAprovado(b, { id: 'o', clienteCodigo: '111.444.777-35' })).toBeNull()
    expect(erroClienteNaoAprovado(b, { id: 'o', clienteCodigo: '', clienteNome: 'Balcão' })).toBeNull()
  })

  it('trocou de cliente: vale o documento novo, não o id antigo', () => {
    expect(erroClienteNaoAprovado(b, { id: 'o', clienteId: 'p', clienteCodigo: '987.654.321-00' })).toBeNull()
  })
})