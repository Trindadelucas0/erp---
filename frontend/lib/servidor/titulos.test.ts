import { describe, expect, it } from 'vitest'
import type { Banco, Registro } from '@/lib/servidor/banco-json'
import { baixaCancelada, dataDaBaixa, ehBaixaDoCaixa, resumoDosTitulos, valorDaBaixa } from '@/lib/servidor/baixas'
import {
  ajustarTituloEditado,
  completarTituloNovo,
  filtrarBaixas,
  filtrarTitulos,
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

describe('filtros da lista de títulos', () => {
  const titulos = [
    { id: 't1', codigo: 'CR00010', numeroDocumento: 'PV 47 1/4', pessoaId: 'adq', vencimento: '2027-01-17', valorTotal: 50.11, cartao: { cartaoId: 'elo', forma: 'cartao_credito', clienteId: 'cli-1', clienteNome: 'Hélio Braz' } },
    { id: 't2', codigo: 'CR00011', numeroDocumento: 'PV 47 2/4', pessoaId: 'adq', vencimento: '2027-02-16', valorTotal: 50.11, cartao: { cartaoId: 'visa', forma: 'cartao_credito', clienteId: 'cli-2' } },
    { id: 't3', codigo: 'CR00012', numeroDocumento: 'PV 5', pessoaId: 'cli-1', vencimento: '2026-12-13', valorTotal: 5, observacao: 'Venda paga no caixa (pix).' },
    { id: 't4', codigo: 'CR00013', numeroDocumento: null, pessoaId: 'cli-2', vencimento: null, valorTotal: 900, origem: 'manual' },
  ] as unknown as Registro[]
  const ids = (q: string) => filtrarTitulos(titulos, new URLSearchParams(q)).map((t) => t.id)

  it('sem filtro devolve tudo', () => {
    expect(ids('')).toEqual(['t1', 't2', 't3', 't4'])
  })

  it('período de vencimento (título sem vencimento fica fora)', () => {
    expect(ids('vencimentoDe=2027-01-01')).toEqual(['t1', 't2'])
    expect(ids('vencimentoDe=2026-12-01&vencimentoAte=2027-01-31')).toEqual(['t1', 't3'])
    expect(ids('vencimentoAte=2026-12-13')).toEqual(['t3'])
  })

  it('código e documento por parte do texto', () => {
    expect(ids('numeroDocumento=pv 47')).toEqual(['t1', 't2'])
    expect(ids('numeroDocumento=PV 47 2')).toEqual(['t2'])
    expect(ids('codigo=cr0001')).toEqual(['t1', 't2', 't3', 't4'])
    expect(ids('codigo=12')).toEqual(['t3'])
  })

  it('forma de recebimento, cartão e "não informada"', () => {
    expect(ids('forma=cartao_credito')).toEqual(['t1', 't2'])
    expect(ids('forma=cartao_credito&cartaoId=elo')).toEqual(['t1'])
    expect(ids('forma=pix')).toEqual(['t3'])
    expect(ids('forma=sem_forma')).toEqual(['t4'])
  })

  it('cliente traz também as parcelas de cartão das vendas dele; valor por faixa', () => {
    expect(ids('pessoaId=cli-1')).toEqual(['t1', 't3'])
    expect(ids('valorMin=50&valorMax=100')).toEqual(['t1', 't2'])
    expect(ids('valorMin=50,12')).toEqual(['t4'])
  })
})

describe('filtros da aba Recebimentos', () => {
  const baixas = [
    { id: 'b1', pagoEm: '2026-12-12', codigo: 'CR00004', numeroDocumento: 'PV 4', pessoa: { nome: 'Vertech Portaria' } },
    { id: 'b2', pagoEm: '2026-12-13', codigo: 'CR00005', numeroDocumento: 'PV 5', pessoa: { nome: 'Adquirente' }, cartao: { clienteNome: 'Hélio Braz' } },
  ]
  const ids = (q: string) => filtrarBaixas(baixas, new URLSearchParams(q)).map((b) => b.id)

  it('período do pagamento', () => {
    expect(ids('pagoEmDe=2026-12-13')).toEqual(['b2'])
    expect(ids('pagoEmAte=2026-12-12')).toEqual(['b1'])
    expect(ids('pagoEmDe=2026-12-12&pagoEmAte=2026-12-13')).toEqual(['b1', 'b2'])
  })

  it('busca por código, documento, pagador ou cliente do cartão', () => {
    expect(ids('q=vertech')).toEqual(['b1'])
    expect(ids('q=helio')).toEqual(['b2'])
    expect(ids('q=PV 5')).toEqual(['b2'])
    expect(ids('q=cr0000')).toEqual(['b1', 'b2'])
    expect(ids('q=nada')).toEqual([])
  })
})
describe('situação "em aberto" e resumo da carteira', () => {
  const titulos = [
    { id: 'a', status: 'aberto', saldoDevedor: 100, vencimento: '2026-12-10', baixas: [] },
    { id: 'b', status: 'parcial', saldoDevedor: 40, vencimento: '2026-12-18', baixas: [{ id: 'b1', pagoEm: '2026-12-05', valorPrincipal: 60, valorTotalPago: 61 }] },
    { id: 'c', status: 'aberto', saldoDevedor: 30.1, vencimento: '2027-01-17', baixas: [] },
    { id: 'd', status: 'aberto', saldoDevedor: 30.2, vencimento: '2027-01-18', baixas: [] },
    { id: 'e', status: 'pago', saldoDevedor: 0, vencimento: '2026-11-30', baixas: [{ id: 'e1', data: '2026-12-13', valor: 5, forma: 'pix' }, { id: 'e2', data: '2026-11-30', valor: 9 }, { id: 'e3', pagoEm: '2026-12-01', valorPrincipal: 7, valorTotalPago: 7, canceladaEm: '2026-12-02' }] },
    { id: 'f', status: 'cancelado', saldoDevedor: 500, vencimento: '2026-12-01', baixas: [] },
  ] as unknown as Registro[]

  it('"em aberto" traz aberto e parcial', () => {
    expect(filtrarTitulos(titulos, new URLSearchParams('situacao=em_aberto')).map((t) => t.id)).toEqual(['a', 'b', 'c', 'd'])
    expect(filtrarTitulos(titulos, new URLSearchParams('situacao=em_aberto&vencimentoAte=2026-12-17')).map((t) => t.id)).toEqual(['a'])
  })

  it('resumo: a receber, vencido, vence em 30 dias (hoje incluído) e recebido no mês', () => {
    expect(resumoDosTitulos(titulos, '2026-12-18')).toEqual({
      aReceber: { valor: 200.3, quantidade: 4 },
      vencido: { valor: 100, quantidade: 1 },
      venceEm30Dias: { valor: 70.1, quantidade: 2 },
      recebidoNoMes: { valor: 66, quantidade: 2 },
    })
  })
})