import { describe, expect, it } from 'vitest'
import type { Banco, Registro } from '@/lib/servidor/banco-json'
import { baixaCancelada, dataDaBaixa, ehBaixaDoCaixa, valorDaBaixa } from '@/lib/servidor/baixas'
import {
  ajustarTituloEditado,
  completarTituloNovo,
  liquidoDoTitulo,
  tirarCamposDoSistema,
  travaDaEdicaoDoTitulo,
  travaDaExclusaoDoTitulo,
} from '@/lib/servidor/titulos'

function banco(): Banco {
  return {
    fornecedores: [{ id: 'f1', razaoSocial: 'Cimentos Beta Ltda', nomeFantasia: 'Beta', cnpj: '99.888.777/0001-66' }],
    planosFinanceiros: [{ id: 'pl1', codigo: '2.1.1', nome: 'Compra de mercadoria' }],
    contasAPagar: [{ id: 'x', codigo: 'CP00007' }],
    contasAReceber: [],
  } as unknown as Banco
}

describe('título lançado pela tela', () => {
  it('nasce em aberto, com código, saldo e os dados da pessoa e do plano', () => {
    const b = banco()
    const corpo: Record<string, unknown> = { pessoaId: 'f1', planoFinanceiroId: 'pl1', vencimento: '2027-01-10', valorTotal: 100, valorDesconto: 10, status: 'pago', saldoDevedor: 0 }
    tirarCamposDoSistema(corpo)
    const novo = { ...corpo, id: 'n1' } as Registro
    completarTituloNovo(b, 'contasAPagar', novo)
    expect(novo).toMatchObject({
      codigo: 'CP00008',
      status: 'aberto',
      valorLiquido: 90,
      saldoDevedor: 90,
      valorPagoPrincipal: 0,
      baixas: [],
      origem: 'manual',
      pessoa: { id: 'f1', nome: 'Cimentos Beta Ltda', documento: '99.888.777/0001-66' },
      planoFinanceiro: { id: 'pl1', codigo: '2.1.1' },
    })
    const receber = { id: 'n2', valorTotal: 50 } as Registro
    completarTituloNovo(b, 'contasAReceber', receber)
    expect(receber.codigo).toBe('CR00001')
  })

  it('a edição não troca situação nem saldo; mudar o valor refaz o saldo pelo que já foi pago', () => {
    const b = banco()
    const titulo = { id: 't', codigo: 'CP00001', status: 'parcial', valorTotal: 100, valorDesconto: 0, valorLiquido: 100, saldoDevedor: 60, valorPagoPrincipal: 40 } as Registro
    const corpo: Record<string, unknown> = { valorTotal: 120, status: 'pago', saldoDevedor: 0, baixas: [] }
    tirarCamposDoSistema(corpo)
    expect(corpo).toEqual({ valorTotal: 120 })
    expect(travaDaEdicaoDoTitulo(titulo, corpo)).toBe('')
    const antes = liquidoDoTitulo(titulo)
    Object.assign(titulo, corpo)
    ajustarTituloEditado(b, titulo, antes)
    expect(titulo).toMatchObject({ valorLiquido: 120, saldoDevedor: 80, status: 'parcial' })
  })

  it('recusa valor abaixo do já pago, título cancelado e exclusão com baixa valendo', () => {
    const titulo = { id: 't', codigo: 'CP00001', status: 'parcial', valorTotal: 100, valorPagoPrincipal: 40, baixas: [{ id: 'b1', canceladaEm: null }] } as Registro
    expect(travaDaEdicaoDoTitulo(titulo, { valorTotal: 30 })).toMatch(/já tem R\$ 40,00 pagos/)
    expect(travaDaEdicaoDoTitulo(titulo, { vencimento: '2027-02-01' })).toBe('')
    expect(travaDaEdicaoDoTitulo({ ...titulo, status: 'cancelado' }, { vencimento: '2027-02-01' })).toMatch(/cancelado/)
    expect(travaDaExclusaoDoTitulo(titulo)).toMatch(/tem baixa registrada/)
    expect(travaDaExclusaoDoTitulo({ ...titulo, baixas: [{ id: 'b1', canceladaEm: '2026-12-01' }] })).toBe('')
  })
})

describe('os dois formatos de baixa', () => {
  it('lê data, valor e cancelamento da baixa da tela e da baixa do caixa', () => {
    const daTela = { id: 'a', pagoEm: '2026-12-01', valorPrincipal: 100, valorTotalPago: 103, canceladaEm: null }
    const doCaixa = { id: 'b', data: '2026-12-02', valor: 50, forma: 'pix' }
    expect([ehBaixaDoCaixa(daTela), dataDaBaixa(daTela), valorDaBaixa(daTela), baixaCancelada(daTela)]).toEqual([false, '2026-12-01', 103, false])
    expect([ehBaixaDoCaixa(doCaixa), dataDaBaixa(doCaixa), valorDaBaixa(doCaixa), baixaCancelada(doCaixa)]).toEqual([true, '2026-12-02', 50, false])
    expect(baixaCancelada({ ...daTela, canceladaEm: '2026-12-03T10:00:00Z' })).toBe(true)
  })
})
