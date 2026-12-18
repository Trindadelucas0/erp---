import { describe, expect, it } from 'vitest'
import type { Banco, Registro } from '@/lib/servidor/banco-json'
import {
  contasDoRecebimentoDoPedidoFechado,
  ErroRecebimento,
  gerarContasDaVenda,
  gerarRecebiveisCartao,
  lancarDevolucaoNoFinanceiro,
} from '@/lib/servidor/financeiro-vendas'
import {
  cartaoDoRecebimento,
  conferirPartes,
  emitirBoletosDaVenda,
  lancarDinheiroNoTurno,
  lancarPartes,
  lancarPixNaConta,
  partesParaRegistro,
  regrasDoOrcamento,
} from '@/lib/servidor/recebimento'
import { movimentoDeRecebimento } from '@/lib/servidor/baixas'
import { saldoDeCredito } from '@/lib/servidor/credito-cliente'
import { calcularRecebiveisCartao } from '@/lib/financeiro/recebimento-cartao'

function bancoBase(): Banco {
  return {
    clientes: [{ id: 'cli1', nome: 'Padaria Boa' }],
    adquirentes: [{ id: 'adq1', nome: 'Cielo', ativo: true }],
    cartoesPagamento: [
      {
        id: 'car1',
        bandeira: 'visa',
        tipo: 'credito',
        nomeExibicao: 'Visa Crédito',
        ativo: true,
        permitirParcelamento: true,
        adquirenteId: 'adq1',
        taxas: [{ numeroParcelas: 2, taxaPercentual: 4, prazoDias: 30, valorFixo: 0 }],
      },
    ],
    parametrosBoleto: [
      { id: 'pb1', nome: 'Itaú teste', ativo: true, padrao: true, banco: 'itau', ambiente: 'homologacao', permitirParcelamento: true, quantidadeMaximaParcelas: 3 },
    ],
    contasAReceber: [],
    contasAPagar: [],
    planosFinanceiros: [],
    turnosCaixa: [],
  } as unknown as Banco
}

const pedido = (extra: Partial<Registro> = {}): Registro => ({ id: 'ped1', numero: 12, clienteId: 'cli1', clienteNome: 'Padaria Boa', total: 300, data: '2026-12-03', ...extra })

describe('Financeiro do recebimento', () => {
  it('cartão: contas da adquirente com retenção e as do cliente canceladas', () => {
    const banco = bancoBase()
    const p = pedido()
    gerarContasDaVenda(banco, p, { pago: false }) // pedido fechado antes pelo vendedor
    const cartao = cartaoDoRecebimento(banco, 'cartao_credito', undefined)
    const r = calcularRecebiveisCartao(cartao, 300, 2, '2026-12-03')
    if ('erro' in r) throw new Error(r.erro)
    const criadas = gerarRecebiveisCartao(banco, p, cartao, r, 'cartao_credito')
    expect(criadas).toHaveLength(2)
    expect(criadas[0]).toMatchObject({ valorTotal: 150, valorDesconto: 6, valorLiquido: 144, saldoDevedor: 144, vencimento: '2027-01-02' })
    expect((criadas[0].pessoa as { nome: string }).nome).toBe('Cielo')
    const doCliente = (banco.contasAReceber as Registro[]).filter((c) => !c.cartao)
    expect(doCliente.every((c) => c.status === 'cancelado')).toBe(true)
    // Devolução não abate o que a adquirente deve: vira reembolso ao cliente.
    const dev = lancarDevolucaoNoFinanceiro(banco, { id: 'd1', numero: '1', pedidoId: 'ped1', total: 50 }, p)
    expect(dev.abatido).toBe(0)
    expect(dev.reembolso?.valorTotal).toBe(50)
  })

  it('pedido fechado sem conta: a conta do cliente nasce só no recebimento, já paga', () => {
    const banco = bancoBase()
    const p = pedido()
    expect(banco.contasAReceber).toHaveLength(0) // fechar o pedido não gera financeiro
    contasDoRecebimentoDoPedidoFechado(banco, p, 'pix')
    const contas = banco.contasAReceber as Registro[]
    expect(contas).toHaveLength(1)
    expect(contas[0]).toMatchObject({ status: 'pago', valorTotal: 300, saldoDevedor: 0 })
  })

  it('pedido fechado sem conta, pago em boleto: parcelas em aberto no recebimento', () => {
    const banco = bancoBase()
    const p = pedido({ prazosBoleto: [30, 60] })
    contasDoRecebimentoDoPedidoFechado(banco, p, 'boleto')
    const contas = banco.contasAReceber as Registro[]
    expect(contas).toHaveLength(2)
    expect(contas.every((c) => c.status === 'aberto')).toBe(true)
  })

  it('pedido antigo, fechado com a conta em aberto: o recebimento só dá baixa nela', () => {
    const banco = bancoBase()
    const p = pedido()
    gerarContasDaVenda(banco, p, { pago: false })
    contasDoRecebimentoDoPedidoFechado(banco, p, 'dinheiro')
    const contas = banco.contasAReceber as Registro[]
    expect(contas).toHaveLength(1)
    expect(contas[0]).toMatchObject({ status: 'pago', saldoDevedor: 0 })
  })

  it('cartão sem configuração do tipo explica o que fazer', () => {
    expect(() => cartaoDoRecebimento(bancoBase(), 'cartao_debito', undefined)).toThrow(/Cartões de pagamento/)
  })

  it('boleto: gera nosso número e linha digitável por parcela, só em homologação', () => {
    const banco = bancoBase()
    const p = pedido({ prazosBoleto: [30, 60] })
    gerarContasDaVenda(banco, p, { pago: false })
    const boletos = emitirBoletosDaVenda(banco, p)
    expect(boletos.map((b) => b.nossoNumero)).toEqual(['0000000001', '0000000002'])
    expect(boletos[0].linhaDigitavel.replace(/\D/g, '')).toHaveLength(47)
    expect((banco.contasAReceber as Registro[])[0].boleto).toMatchObject({ ambiente: 'homologacao', codigoBanco: '341' })

    const producao = bancoBase()
    ;(producao.parametrosBoleto as Registro[])[0].ambiente = 'producao'
    gerarContasDaVenda(producao, p, { pago: false })
    expect(() => emitirBoletosDaVenda(producao, p)).toThrow(ErroRecebimento)
  })

  it('boleto respeita o limite de parcelas do parâmetro', () => {
    const banco = bancoBase()
    const p = pedido({ prazosBoleto: [30, 60, 90, 120] })
    gerarContasDaVenda(banco, p, { pago: false })
    expect(() => emitirBoletosDaVenda(banco, p)).toThrow(/até 3 parcelas/)
  })

  it('dinheiro entra no turno do caixa', () => {
    const banco = bancoBase()
    const turno: Registro = { id: 't1', numero: 1, status: 'aberto', operadorId: 'u1', valorAbertura: 100, entradas: [] }
    ;(banco.turnosCaixa as Registro[]).push(turno)
    const p = pedido()
    gerarContasDaVenda(banco, p, { pago: true, forma: 'dinheiro' })
    lancarDinheiroNoTurno(banco, turno, p, 300)
    expect(turno.entradas).toHaveLength(1)
    const conta = (banco.contasAReceber as Registro[])[0]
    expect(conta.turnoCaixaId).toBe('t1')
    expect((conta.baixas as Registro[])[0].turnoCaixaId).toBe('t1')
  })
})

describe('Pagamento em até 3 formas', () => {
  const contexto = { total: 300, formasAceitas: [] as string[], parcelasMaximas: 0, usuarioId: 'u1', hoje: '2026-12-03' }

  function comTurno(): Banco {
    const banco = bancoBase()
    ;(banco.turnosCaixa as Registro[]).push({ id: 't1', numero: 1, status: 'aberto', operadorId: 'u1', valorAbertura: 0, entradas: [] })
    ;(banco.cartoesPagamento as Registro[]).push({
      id: 'car2',
      bandeira: 'master',
      tipo: 'credito',
      nomeExibicao: 'Master Crédito',
      ativo: true,
      permitirParcelamento: false,
      adquirenteId: 'adq1',
      taxas: [{ numeroParcelas: 1, taxaPercentual: 2, prazoDias: 30, valorFixo: 0 }],
    })
    return banco
  }

  it('confere soma, formas repetidas, turno e limite de 3', () => {
    const banco = comTurno()
    const falta = conferirPartes(banco, [{ forma: 'dinheiro', valor: 100 }, { forma: 'pix', valor: 150 }], contexto)
    expect(falta).toEqual({ erro: expect.stringMatching(/faltam R\$\s?50,00/) })
    const passa = conferirPartes(banco, [{ forma: 'dinheiro', valor: 200 }, { forma: 'pix', valor: 150 }], contexto)
    expect(passa).toEqual({ erro: expect.stringMatching(/passam R\$\s?50,00/) })
    expect(conferirPartes(banco, [{ forma: 'pix', valor: 100 }, { forma: 'pix', valor: 200 }], contexto)).toEqual({ erro: 'Use o Pix em uma parte só.' })
    const quatro = Array.from({ length: 4 }, () => ({ forma: 'cartao_credito', valor: 75, cartaoId: 'car2' }))
    expect(conferirPartes(banco, quatro, contexto)).toEqual({ erro: expect.stringMatching(/no máximo 3/) })
    expect(conferirPartes(bancoBase(), [{ forma: 'dinheiro', valor: 100 }, { forma: 'pix', valor: 200 }], contexto)).toEqual({
      erro: expect.stringMatching(/Abra o turno/),
    })
    expect(conferirPartes(banco, [{ forma: 'dinheiro', valor: 100, valorRecebido: 50 }, { forma: 'pix', valor: 200 }], contexto)).toEqual({
      erro: expect.stringMatching(/menor que o valor/),
    })
    // Forma fora da condição do orçamento é recusada.
    const soPix = conferirPartes(banco, [{ forma: 'dinheiro', valor: 100 }, { forma: 'pix', valor: 200 }], { ...contexto, formasAceitas: ['pix'] })
    expect('erro' in soPix).toBe(true)
  })

  /** Condições com custo: Pix sem custo; "Cartão até 12x" com Pix a 1% e crédito de 2% (1x) a 13% (12x). */
  function comCondicoes(banco: Banco): Banco {
    banco.condicoesPagamento = [
      { id: 'cPix', nome: 'Pix', formas: ['pix'], prazos: [], parcelasMax: null, acrescimoParcelas: [], ajustePercentual: 0, custoPercentual: 0, custoParcelas: [], ativa: true },
      {
        id: 'cCartao',
        nome: 'Cartão até 12x',
        formas: ['pix', 'cartao_credito'],
        prazos: [],
        parcelasMax: 12,
        acrescimoParcelas: [],
        ajustePercentual: 0,
        custoPercentual: 1,
        custoParcelas: Array.from({ length: 12 }, (_, i) => i + 2),
        ativa: true,
      },
    ] as unknown as Banco['condicoesPagamento']
    return banco
  }

  it('regra de custo: parte mais cara que a negociada e crédito de origem mais cara são recusados', () => {
    const banco = comCondicoes(comTurno())
    const DOC = '12345678909'
    ;(banco.contasAPagar as Registro[]).push(
      { id: 'cr12', tipo: 'credito', status: 'aberto', saldoDevedor: 100, createdAt: '2026-01-01', pessoa: { documento: DOC }, origemPagamento: { custo: 13, rotulo: 'Cartão de crédito em 12x' } },
      { id: 'crpix', tipo: 'credito', status: 'aberto', saldoDevedor: 50, createdAt: '2026-02-01', pessoa: { documento: DOC }, origemPagamento: { custo: 0, rotulo: 'Pix' } }
    )
    // Negociado crédito em 1x (custo 2%): Pix (1%) passa, crédito em 2x (3%) não.
    const em1x = {
      ...contexto,
      parcelasMaximas: 12,
      ...regrasDoOrcamento(banco, { id: 'o0', condicaoPagamentoId: 'cCartao', formasPagamento: ['pix', 'cartao_credito'], parcelasCredito: 12, parcelasEscolhidas: 1 }),
    }
    expect(em1x.negociado).toMatchObject({ forma: 'cartao_credito', parcelas: 1, custo: 2 })
    expect(conferirPartes(banco, [{ forma: 'pix', valor: 200 }, { forma: 'cartao_credito', valor: 100, cartaoId: 'car1', numeroParcelas: 2 }], em1x)).toEqual({
      erro: expect.stringMatching(/Parte 2: Cartão de crédito em 2x custa mais para a empresa/),
    })
    expect('erro' in conferirPartes(banco, [{ forma: 'pix', valor: 200 }, { forma: 'cartao_credito', valor: 100, cartaoId: 'car2', numeroParcelas: 1 }], em1x)).toBe(false)
    // Orçamento negociado no Pix (custo 0).
    const noPix = { ...contexto, documentoCliente: DOC, ...regrasDoOrcamento(banco, { id: 'o1', condicaoPagamentoId: 'cPix', formasPagamento: ['pix'] }) }
    // Só os R$ 50 que vieram de Pix entram; os R$ 100 de venda em 12x ficam travados.
    expect(conferirPartes(banco, [{ forma: 'credito_cliente', valor: 100 }, { forma: 'pix', valor: 200 }], noPix)).toEqual({
      erro: expect.stringMatching(/R\$ 50,00 de crédito para usar.*Outros R\$ 100,00/),
    })
    const ok = conferirPartes(banco, [{ forma: 'credito_cliente', valor: 50 }, { forma: 'pix', valor: 250 }], noPix)
    if ('erro' in ok) throw new Error(ok.erro)
    lancarPartes(banco, pedido(), ok.partes, ok.turno, noPix.aceitaCredito)
    const contas = banco.contasAPagar as Registro[]
    expect(contas.find((c) => c.id === 'cr12')).toMatchObject({ saldoDevedor: 100, status: 'aberto' })
    expect(contas.find((c) => c.id === 'crpix')).toMatchObject({ saldoDevedor: 0, status: 'pago' })
    // Negociado em 12x: o crédito de 12x entra.
    const em12x = regrasDoOrcamento(banco, { id: 'o2', condicaoPagamentoId: 'cCartao', formasPagamento: ['pix', 'cartao_credito'], parcelasCredito: 12, parcelasEscolhidas: 12 })
    expect(saldoDeCredito(banco, DOC, em12x.aceitaCredito)).toBe(100)
    // Orçamento sem condição cadastrada: nada é travado.
    const antigo = regrasDoOrcamento(banco, { id: 'o3', formasPagamento: ['pix'] })
    expect(antigo.negociado).toBeNull()
    expect(saldoDeCredito(banco, DOC, antigo.aceitaCredito)).toBe(100)
    // Trava desligada em Parâmetros de vendas: o crédito de 12x entra no Pix.
    banco.parametrosVendas = { regrasPagamento: { travarFormaMaisCara: false, travarCreditoDeFormaMaisCara: false } } as unknown as Banco['parametrosVendas']
    const solto = regrasDoOrcamento(banco, { id: 'o1', condicaoPagamentoId: 'cPix', formasPagamento: ['pix'] })
    expect(saldoDeCredito(banco, DOC, solto.aceitaCredito)).toBe(100)
  })

  it('devolução grava no crédito o custo da condição em que a venda foi paga', () => {
    const banco = comCondicoes(bancoBase())
    const p = pedido({ condicaoPagamentoId: 'cCartao', pagamento: { forma: 'cartao_credito', numeroParcelas: 12 } })
    const dev = lancarDevolucaoNoFinanceiro(banco, { id: 'd1', numero: '1', pedidoId: 'ped1', total: 50 }, p)
    expect(dev.reembolso?.origemPagamento).toEqual({ custo: 13, rotulo: 'Cartão de crédito em 12x' })
    // Pedido sem condição cadastrada: crédito sem trava.
    const semCondicao = lancarDevolucaoNoFinanceiro(comCondicoes(bancoBase()), { id: 'd2', numero: '2', pedidoId: 'ped1', total: 50 }, pedido({ pagamento: { forma: 'pix' } }))
    expect(semCondicao.reembolso?.origemPagamento).toBeNull()
  })

  it('dinheiro + dois cartões: conta paga no turno e contas de cada adquirente', () => {
    const banco = comTurno()
    const p = pedido()
    gerarContasDaVenda(banco, p, { pago: false }) // pedido fechado antes: a conta do cliente vai ser trocada
    const r = conferirPartes(
      banco,
      [
        { forma: 'dinheiro', valor: 100, valorRecebido: 120 },
        { forma: 'cartao_credito', valor: 120, cartaoId: 'car1', numeroParcelas: 2 },
        { forma: 'cartao_credito', valor: 80, cartaoId: 'car2' },
      ],
      contexto
    )
    if ('erro' in r) throw new Error(r.erro)
    expect(r.partes[0].troco).toBe(20)
    expect(r.turno?.id).toBe('t1')
    lancarPartes(banco, p, r.partes, r.turno)

    const contas = banco.contasAReceber as Registro[]
    const ativas = contas.filter((c) => c.status !== 'cancelado')
    expect(contas.filter((c) => c.status === 'cancelado')).toHaveLength(1)
    const dinheiro = ativas.filter((c) => !c.cartao)
    expect(dinheiro).toHaveLength(1)
    expect(dinheiro[0]).toMatchObject({ valorTotal: 100, status: 'pago', turnoCaixaId: 't1' })
    const cartao = ativas.filter((c) => c.cartao)
    expect(cartao).toHaveLength(3) // 2 parcelas do Visa + 1 do Master
    expect(cartao.reduce((s, c) => s + Number(c.valorTotal), 0)).toBe(200)
    const entradas = (banco.turnosCaixa as Registro[])[0].entradas as Registro[]
    expect(entradas).toHaveLength(1)
    expect(entradas[0].valor).toBe(100)
    expect(partesParaRegistro(r.partes)[2]).toMatchObject({ forma: 'cartao_credito', cartaoId: 'car2', valor: 80 })
  })

  it('Pix + boleto: só a parte do boleto fica em aberto com boleto', () => {
    const banco = comTurno()
    const p = pedido({ prazosBoleto: [30] })
    const r = conferirPartes(banco, [{ forma: 'pix', valor: 100 }, { forma: 'boleto', valor: 200 }], contexto)
    if ('erro' in r) throw new Error(r.erro)
    const boletos = lancarPartes(banco, p, r.partes, r.turno)
    expect(boletos).toHaveLength(1)
    const contas = banco.contasAReceber as Registro[]
    expect(contas.find((c) => c.status === 'pago')).toMatchObject({ valorTotal: 100 })
    expect(contas.find((c) => c.boleto)).toMatchObject({ valorTotal: 200, status: 'aberto' })
    // Sem "Conta que recebe o Pix" definida, nada entra em Movimentações.
    expect(banco.movimentacoesFinanceiras ?? []).toHaveLength(0)
  })

  it('dinheiro + Pix: só o Pix entra na conta definida, e a baixa dele aponta para ela', () => {
    const banco = comTurno()
    ;(banco as Record<string, unknown>).contas = [{ id: 'bco1', nome: 'Itaú', tipo: 'bancaria', ativo: true }]
    ;(banco as Record<string, unknown>).parametrizacaoCustos = { contaPixId: 'bco1' }
    const p = pedido()
    const r = conferirPartes(banco, [{ forma: 'dinheiro', valor: 100 }, { forma: 'pix', valor: 200 }], contexto)
    if ('erro' in r) throw new Error(r.erro)
    lancarPartes(banco, p, r.partes, r.turno)
    const movimentos = banco.movimentacoesFinanceiras as Registro[]
    expect(movimentos).toHaveLength(1)
    expect(movimentos[0]).toMatchObject({ tipo: 'entrada', contaId: 'bco1', valor: 200, origem: 'pix-caixa', origemId: 'ped1' })
    expect(String(movimentos[0].descricao)).toMatch(/Pix da venda nº 12 \(Padaria Boa\)/)
    const contas = banco.contasAReceber as Registro[]
    const doPix = contas.find((c) => c.valorTotal === 200)!
    const doDinheiro = contas.find((c) => c.valorTotal === 100)!
    expect((doPix.baixas as Registro[])[0].conta).toEqual({ id: 'bco1', nome: 'Itaú' })
    expect((doDinheiro.baixas as Registro[])[0]).toMatchObject({ turnoCaixaId: 't1' })
    expect((doDinheiro.baixas as Registro[])[0].conta).toBeUndefined()
  })
})

describe('Pix recebido no caixa', () => {
  const comConta = (ativo = true): Banco => {
    const banco = bancoBase()
    ;(banco as Record<string, unknown>).contas = [{ id: 'bco1', nome: 'Itaú', tipo: 'bancaria', ativo }]
    ;(banco as Record<string, unknown>).parametrizacaoCustos = { contaPixId: 'bco1' }
    return banco
  }

  it('venda inteira no Pix lança a entrada na conta definida', () => {
    const banco = comConta()
    const p = pedido()
    gerarContasDaVenda(banco, p, { pago: true, forma: 'pix' })
    expect(lancarPixNaConta(banco, p, 300)).toBe(true)
    expect(banco.movimentacoesFinanceiras as Registro[]).toMatchObject([{ tipo: 'entrada', contaId: 'bco1', valor: 300, origem: 'pix-caixa' }])
    expect(((banco.contasAReceber as Registro[])[0].baixas as Registro[])[0].conta).toEqual({ id: 'bco1', nome: 'Itaú' })
    expect(movimentoDeRecebimento((banco.movimentacoesFinanceiras as Registro[])[0])).toBe(true)
  })

  it('sem conta definida, com conta inativa ou apagada não lança nada', () => {
    const p = pedido()
    for (const banco of [bancoBase(), comConta(false), { ...comConta(), contas: [] } as unknown as Banco]) {
      gerarContasDaVenda(banco, p, { pago: true, forma: 'pix' })
      expect(lancarPixNaConta(banco, p, 300)).toBe(false)
      expect(banco.movimentacoesFinanceiras ?? []).toHaveLength(0)
      expect(((banco.contasAReceber as Registro[])[0].baixas as Registro[])[0].conta).toBeUndefined()
    }
  })
})
