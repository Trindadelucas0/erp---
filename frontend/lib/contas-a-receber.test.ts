import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  aReceberPorOrigem,
  contaEhDoCliente,
  contemTexto,
  csvContasReceber,
  diaLocalIso,
  formaDoTitulo,
  formatarDataBr,
  formContaReceberVazio,
  formParaPayload,
  grupoDoTitulo,
  itensDaLista,
  mensagemDeCobranca,
  nomeDoPagador,
  repartirDesconto,
  resumoPorPagador,
  rotuloFormaRecebimento,
  rotuloOrigemContaReceber,
  titulosVencidosDoCliente,
  tituloPassaNaBusca,
  totaisDoRepasse,
  validarFormContaReceber,
  valorDaLinha,
} from './contas-a-receber'

afterEach(() => vi.useRealTimers())

describe('filtro por cliente com venda no cartão', () => {
  it('traz a conta do cliente e as parcelas de cartão das vendas dele (que são da adquirente)', () => {
    expect(contaEhDoCliente({ pessoaId: 'cli-1' }, 'cli-1')).toBe(true)
    expect(contaEhDoCliente({ pessoaId: 'adq-1', cartao: { clienteId: 'cli-1' } }, 'cli-1')).toBe(true)
  })

  it('não traz conta de outro cliente nem parcela de cartão de outra venda', () => {
    expect(contaEhDoCliente({ pessoaId: 'cli-2' }, 'cli-1')).toBe(false)
    expect(contaEhDoCliente({ pessoaId: 'adq-1', cartao: { clienteId: 'cli-2' } }, 'cli-1')).toBe(false)
    expect(contaEhDoCliente({ pessoaId: null, cartao: null }, 'cli-1')).toBe(false)
  })
})

describe('forma de recebimento do título', () => {
  it('parcela de cartão usa a forma do cartão (crédito quando não diz)', () => {
    expect(formaDoTitulo({ cartao: { forma: 'cartao_debito' } })).toBe('cartao_debito')
    expect(formaDoTitulo({ cartao: { cartaoId: 'c1' } })).toBe('cartao_credito')
  })

  it('usa a forma gravada no título e o boleto emitido', () => {
    expect(formaDoTitulo({ formaPagamento: 'pix' })).toBe('pix')
    expect(formaDoTitulo({ boleto: { id: 'b1' } })).toBe('boleto')
  })

  it('título antigo: lê a forma do texto do caixa (vale o último recebimento) ou da baixa', () => {
    expect(formaDoTitulo({ observacao: 'Venda paga no caixa (dinheiro).', baixas: [{ forma: 'caixa' }] })).toBe('dinheiro')
    expect(formaDoTitulo({ origem: 'pedido_venda', observacao: 'Pedido de venda nº 9. Recebido no caixa (pix).' })).toBe('pix')
    expect(formaDoTitulo({ baixas: [{ forma: 'pix', canceladaEm: '2026-12-01' }, { forma: 'credito_cliente' }] })).toBe('credito_cliente')
  })

  it('venda a prazo antiga em aberto é boleto; título manual sem nada fica sem forma', () => {
    expect(formaDoTitulo({ origem: 'pedido_venda', status: 'aberto', observacao: 'Pedido de venda nº 49.' })).toBe('boleto')
    expect(formaDoTitulo({ origem: 'manual', status: 'aberto', baixas: [] })).toBeNull()
    expect(formaDoTitulo({ formaPagamento: 'pix+dinheiro' })).toBeNull()
  })

  it('rótulos escritos para gente', () => {
    expect(rotuloFormaRecebimento('cartao_credito')).toBe('Cartão de crédito')
    expect(rotuloFormaRecebimento(null)).toBe('—')
    expect(rotuloOrigemContaReceber('pedido_venda')).toBe('Pedido de venda')
    expect(rotuloOrigemContaReceber('devolucao_venda')).toBe('Devolucao venda')
  })

  it('busca por parte do texto, sem acento e sem caixa', () => {
    expect(contemTexto('PV 47 1/4', 'pv 4')).toBe(true)
    expect(contemTexto('Hélio Braz', 'helio')).toBe(true)
    expect(contemTexto('PV 47', 'PV 48')).toBe(false)
    expect(contemTexto(null, 'x')).toBe(false)
  })
})

describe('formatarDataBr (contas a receber)', () => {
  it('data sem hora aparece no dia que foi gravado, em qualquer fuso', () => {
    expect(formatarDataBr('2026-12-08')).toBe('08/12/2026')
    expect(formatarDataBr('2026-01-01')).toBe('01/01/2026')
    expect(formatarDataBr('2026-12-08T00:00:00.000Z')).toBe('08/12/2026')
  })

  it('data com hora usa o dia do computador', () => {
    const momento = new Date(2026, 11, 8, 22, 30)
    expect(formatarDataBr(momento.toISOString())).toBe('08/12/2026')
  })

  it('vazio ou inválido vira traço', () => {
    expect(formatarDataBr(null)).toBe('—')
    expect(formatarDataBr('abc')).toBe('—')
  })
})

describe('formContaReceberVazio', () => {
  it('emissão começa no dia do computador, mesmo à noite', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(2026, 11, 8, 22, 30))
    expect(formContaReceberVazio().dataEmissao).toBe('2026-12-08')
  })
})

describe('dia do computador e planilha', () => {
  const hoje = new Date(2026, 11, 18, 22, 0)
  const conta = (extra: Record<string, unknown>) => ({ id: 'x', codigo: 'CR1', tipo: 'duplicata', origem: 'manual', status: 'aberto', pessoa: null, dataEmissao: null, vencimento: null, valorTotal: 0, valorDesconto: 0, ...extra }) as never

  it('dia do computador, somando dias', () => {
    expect(diaLocalIso(0, hoje)).toBe('2026-12-18')
    expect(diaLocalIso(14, hoje)).toBe('2027-01-01')
  })

  it('planilha: ponto e vírgula, vírgula decimal, aspas e texto que viraria fórmula', () => {
    const csv = csvContasReceber([
      conta({ codigo: 'CR00010', codigoExibicao: 'CR00010', vencimento: '2027-01-17', pessoa: { nome: 'Adquirente; "Teste"' }, numeroDocumento: '=1+1', valorTotal: 50.11, valorDesconto: 2, saldoDevedor: 48.11, formaRecebimento: 'cartao_credito', origem: 'pedido_venda', cartao: { nome: 'Elo Crédito', parcela: 1, totalParcelas: 4, clienteNome: 'Hélio' } }),
    ])
    const [cabecalho, linha] = csv.split('\r\n')
    expect(cabecalho.split(';')).toHaveLength(15)
    expect(linha).toBe(`CR00010;;17/01/2027;"Adquirente; ""Teste""";Hélio;'=1+1;Cartão de crédito;Elo Crédito;1/4;50,11;2,00;48,11;Duplicata;Pedido de venda;Aberto`)
  })
})

describe('diferença do repasse de cartão', () => {
  it('reparte a diferença na proporção do principal e fecha nos centavos', () => {
    expect(repartirDesconto([100, 100, 100], 1)).toEqual([0.33, 0.33, 0.34])
    expect(repartirDesconto([48.11, 24.88, 1.47], 0.21)).toEqual([0.13, 0.07, 0.01])
    expect(repartirDesconto([50, 0, 50], 0.01)).toEqual([0, 0, 0.01])
    const partes = repartirDesconto([33.33, 66.67], 10)
    expect(Math.round(partes.reduce((s, p) => s + p, 0) * 100)).toBe(1000)
  })

  it('sem diferença, com sobra ou diferença maior que o total: nenhum desconto', () => {
    expect(repartirDesconto([100, 50], 0)).toEqual([0, 0])
    expect(repartirDesconto([100, 50], -5)).toEqual([0, 0])
    expect(repartirDesconto([100, 50], 151)).toEqual([0, 0])
    expect(repartirDesconto([], 5)).toEqual([])
  })
})

describe('tela nova: clientes, cartões, repasses, quem paga e cobrança', () => {
  const hoje = '2026-12-18'
  const t = (extra: Record<string, unknown>) =>
    ({ id: 'x', codigo: 'CR1', tipo: 'duplicata', origem: 'manual', status: 'aberto', pessoaId: 'cli-1', pessoa: { id: 'cli-1', nome: 'Hélio Braz' }, vencimento: '2026-12-20', valorTotal: 100, valorDesconto: 0, valorLiquido: 100, saldoDevedor: 100, ...extra }) as never
  const parcela = (id: string, vencimento: string, bruto: number, retido: number, extra: Record<string, unknown> = {}) =>
    t({ id, codigo: id, pessoaId: 'adq-1', pessoa: { id: 'adq-1', nome: 'Adquirente Teste' }, vencimento, valorTotal: bruto, valorDesconto: retido, valorLiquido: bruto - retido, saldoDevedor: bruto - retido, numeroDocumento: 'PV 47 1/4', cartao: { cartaoId: 'elo', nome: 'Elo Crédito', clienteId: 'cli-1', clienteNome: 'Hélio Braz', parcela: 1, totalParcelas: 4 }, ...extra })

  it('quem paga: o cliente, ou a adquirente com o cartão', () => {
    expect(nomeDoPagador(t({}))).toBe('Hélio Braz')
    expect(nomeDoPagador(t({ pessoa: null }))).toBe('Sem cliente')
    expect(nomeDoPagador(parcela('p1', '2026-12-20', 50, 2))).toBe('Adquirente Teste · Elo Crédito')
  })

  it('a linha mostra o saldo enquanto falta receber e o líquido depois de quitado', () => {
    expect(valorDaLinha(t({ status: 'parcial', saldoDevedor: 40 }))).toBe(40)
    expect(valorDaLinha(t({ status: 'pago', saldoDevedor: 0, valorLiquido: 95 }))).toBe(95)
    // Quitado com desconto, juros ou pelo caixa: vale o que entrou, sem contar o estornado.
    const baixas = [{ valorTotalPago: 60.1, canceladaEm: '2026-12-01' }, { valorTotalPago: 90.2 }, { valor: 3.3 }]
    expect(valorDaLinha(t({ status: 'pago', saldoDevedor: 0, valorLiquido: 95, baixas }))).toBe(93.5)
    expect(valorDaLinha(t({ status: 'cancelado', saldoDevedor: 0, valorLiquido: 95, baixas }))).toBe(95)
  })

  it('busca única: código, documento, pagador, cliente da venda e cartão, sem acento', () => {
    const p = parcela('CR00010', '2026-12-20', 50, 2)
    for (const busca of ['cr0001', 'pv 47', 'adquirente', 'helio', 'elo', '']) expect(tituloPassaNaBusca(p, busca)).toBe(true)
    expect(tituloPassaNaBusca(p, 'visa')).toBe(false)
  })

  it('grupo do título: recebidos e cancelados à parte; o resto pelo vencimento', () => {
    expect(grupoDoTitulo(t({ status: 'pago' }), hoje)).toBe('recebidos')
    expect(grupoDoTitulo(t({ status: 'cancelado' }), hoje)).toBe('cancelados')
    expect(grupoDoTitulo(t({ vencimento: '2026-12-17' }), hoje)).toBe('vencidas')
    expect(grupoDoTitulo(t({ vencimento: '2026-12-18' }), hoje)).toBe('hoje')
  })

  it('a receber de clientes e de cartões (líquido), sem os quitados', () => {
    expect(aReceberPorOrigem([t({ saldoDevedor: 0.1 }), t({ saldoDevedor: 0.2 }), parcela('p1', '2026-12-20', 50, 2), t({ status: 'pago', saldoDevedor: 0 })])).toEqual({ clientes: 0.3, cartoes: 48 })
  })

  it('parcelas de cartão do mesmo dia e cartão viram um repasse; o resto fica linha a linha', () => {
    const itens = itensDaLista([
      parcela('p1', '2026-12-20', 50, 2),
      t({ id: 'c1' }),
      parcela('p2', '2026-12-20T00:00:00.000Z', 30, 1.2),
      parcela('p3', '2026-12-21', 30, 1.2),
      parcela('p4', '2026-12-20', 10, 0.4, { status: 'pago', saldoDevedor: 0 }),
      parcela('p5', '2026-12-20', 10, 0.4, { cartao: { cartaoId: 'visa', nome: 'Visa' } }),
    ])
    expect(itens.map((i) => (i.tipo === 'repasse' ? i.repasse.titulos.map((x) => x.id) : i.titulo.id))).toEqual([['p1', 'p2'], 'c1', 'p3', 'p4', 'p5'])
    const repasse = itens[0].tipo === 'repasse' ? itens[0].repasse : null
    expect(repasse?.nome).toBe('Adquirente Teste · Elo Crédito')
    expect(totaisDoRepasse(repasse!.titulos)).toEqual({ bruto: 80, taxa: 3.2, liquido: 76.8 })
  })

  it('por quem paga: soma, vencido e o atraso mais antigo; quem deve em atraso vem primeiro', () => {
    const resumo = resumoPorPagador(
      [
        t({ id: 'a', pessoaId: 'cli-2', pessoa: { id: 'cli-2', nome: 'Ana' }, saldoDevedor: 900 }),
        t({ id: 'b', vencimento: '2026-12-08', saldoDevedor: 100.1 }),
        t({ id: 'c', vencimento: '2026-11-18', status: 'parcial', saldoDevedor: 50.2 }),
        t({ id: 'd', vencimento: '2026-12-30', saldoDevedor: 10 }),
        parcela('p1', '2026-12-10', 50, 2),
      ],
      hoje
    )
    expect(resumo.map((r) => r.nome)).toEqual(['Hélio Braz', 'Adquirente Teste · Elo Crédito', 'Ana'])
    expect(resumo[0]).toMatchObject({ cartao: false, pessoaId: 'cli-1', total: 160.3, vencido: 150.3, quantidadeVencida: 2, diasDoMaisAntigo: 30 })
    expect(resumo[1]).toMatchObject({ cartao: true, vencido: 48, diasDoMaisAntigo: 8 })
    expect(resumo[2]).toMatchObject({ vencido: 0, quantidadeVencida: 0, diasDoMaisAntigo: 0 })
  })

  it('cobrança: só os vencidos em aberto do cliente (sem cartão), do mais antigo ao mais novo, e a mensagem pronta', () => {
    const vencidos = titulosVencidosDoCliente(
      [
        t({ id: 'b', vencimento: '2026-12-08', numeroDocumento: 'NF 10', saldoDevedor: 100.1 }),
        t({ id: 'c', vencimento: '2026-11-18', codigoExibicao: 'CR00003', saldoDevedor: 50.2 }),
        t({ id: 'hoje', vencimento: '2026-12-18' }),
        t({ id: 'pago', vencimento: '2026-11-01', status: 'pago' }),
        t({ id: 'outro', pessoaId: 'cli-2', vencimento: '2026-11-01' }),
        parcela('p1', '2026-12-10', 50, 2),
      ],
      'cli-1',
      hoje
    )
    expect(vencidos.map((c) => c.id)).toEqual(['c', 'b'])
    const linhas = mensagemDeCobranca(vencidos, ' Loja Teste ').split('\n')
    expect(linhas[0]).toBe('Olá! Aqui é do financeiro da Loja Teste.')
    expect(linhas[1]).toBe('Constam em aberto no seu cadastro:')
    expect(linhas[2]).toContain('CR00003 — venceu em 18/11/2026')
    expect(linhas[3]).toContain('NF 10 — venceu em 08/12/2026')
    expect(linhas[4].replace(/\s/g, ' ')).toBe('Total vencido: R$ 150,30')
    expect(mensagemDeCobranca([vencidos[0]]).split('\n')).toHaveLength(4)
    expect(mensagemDeCobranca([vencidos[0]])).toContain('Aqui é do financeiro.\nConsta em aberto')
  })

  it('cadastro curto: cliente, valor e vencimento; plano só quando a empresa tem planos', () => {
    const form = { ...formContaReceberVazio(), pessoaId: 'cli-1', valorTotal: '1.250,50', vencimento: '2026-12-30' }
    expect(validarFormContaReceber(form)).toBeNull()
    expect(validarFormContaReceber(form, { exigirPlano: true })).toBe('Escolha o plano financeiro')
    expect(validarFormContaReceber({ ...form, planoFinanceiroId: 'pl' }, { exigirPlano: true })).toBeNull()
    expect(validarFormContaReceber({ ...form, pessoaId: '' })).toBe('Escolha o cliente')
    expect(validarFormContaReceber({ ...form, valorTotal: '0' })).toBe('Informe o valor')
    expect(validarFormContaReceber({ ...form, vencimento: '' })).toBe('Informe o vencimento')
  })
})

describe('valor digitado (item 14)', () => {
  it('ponto de centavos não multiplica o valor; ponto de milhar continua milhar', () => {
    const valorDe = (valorTotal: string) => formParaPayload({ ...formContaReceberVazio(), valorTotal }).valorTotal
    expect(['4.50', '4,50', '150.75', '1.500', '1.500,00', '1500'].map(valorDe)).toEqual([4.5, 4.5, 150.75, 1500, 1500, 1500])
    expect(formParaPayload({ ...formContaReceberVazio(), valorTotal: '100', valorDesconto: '2.50', valorJuros: '' })).toMatchObject({ valorDesconto: 2.5, valorJuros: 0 })
  })
})