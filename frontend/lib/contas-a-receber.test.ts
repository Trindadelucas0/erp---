import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  contaEhDoCliente,
  atalhoAtivo,
  FILTROS_BAIXA_VAZIOS,
  repartirDesconto,
  tituloPassaNoFiltroDeBaixa,
  contemTexto,
  csvContasReceber,
  diaLocalIso,
  filtrosDoAtalho,
  ordenarContasReceber,
  totaisContasReceber,
  formaDoTitulo,
  rotuloFormaRecebimento,
  rotuloOrigemContaReceber,
  diasAteVencimento,
  filtrarCanceladosDaLista,
  formatarDataBr,
  formContaReceberVazio,
  STATUS_TODOS_COM_CANCELADOS,
  tituloVencido,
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

describe('cancelados na lista de contas a receber', () => {
  const contas = [{ status: 'aberto' }, { status: 'cancelado' }, { status: 'pago' }]

  it('sem status escolhido, esconde os cancelados', () => {
    expect(filtrarCanceladosDaLista(contas, '').map((c) => c.status)).toEqual(['aberto', 'pago'])
  })

  it('"Todos, com cancelados" ou "Cancelado" mostram os cancelados', () => {
    expect(filtrarCanceladosDaLista(contas, STATUS_TODOS_COM_CANCELADOS)).toHaveLength(3)
    expect(filtrarCanceladosDaLista([{ status: 'cancelado' }], 'cancelado')).toHaveLength(1)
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

describe('diasAteVencimento (contas a receber)', () => {
  it('título que vence hoje não está em atraso', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(2026, 11, 8, 15, 0))
    expect(diasAteVencimento('2026-12-08')).toBe(0)
    expect(diasAteVencimento('2026-12-07')).toBe(-1)
    expect(diasAteVencimento('2026-12-10')).toBe(2)
    expect(tituloVencido('aberto', '2026-12-08')).toBe(false)
    expect(tituloVencido('aberto', '2026-12-07')).toBe(true)
  })
})

describe('formContaReceberVazio', () => {
  it('emissão começa no dia do computador, mesmo à noite', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(2026, 11, 8, 22, 30))
    expect(formContaReceberVazio().dataEmissao).toBe('2026-12-08')
  })
})

describe('aba Títulos: atalhos, ordenação, totais e planilha', () => {
  const hoje = new Date(2026, 11, 18, 22, 0)
  const conta = (extra: Record<string, unknown>) => ({ id: 'x', codigo: 'CR1', tipo: 'duplicata', origem: 'manual', status: 'aberto', pessoa: null, dataEmissao: null, vencimento: null, valorTotal: 0, valorDesconto: 0, ...extra }) as never

  it('atalhos preenchem status e vencimento pelo dia do computador', () => {
    expect(diaLocalIso(0, hoje)).toBe('2026-12-18')
    expect(diaLocalIso(14, hoje)).toBe('2027-01-01')
    expect(filtrosDoAtalho('vencidos', hoje)).toEqual({ status: 'em_aberto', vencimentoDe: '', vencimentoAte: '2026-12-17' })
    expect(filtrosDoAtalho('vence_hoje', hoje)).toEqual({ status: 'em_aberto', vencimentoDe: '2026-12-18', vencimentoAte: '2026-12-18' })
    expect(filtrosDoAtalho('proximos_7', hoje)).toEqual({ status: 'em_aberto', vencimentoDe: '2026-12-18', vencimentoAte: '2026-12-25' })
    expect(filtrosDoAtalho('recebidos', hoje).status).toBe('pago')
  })

  it('reconhece o atalho ativo pelos filtros', () => {
    expect(atalhoAtivo(filtrosDoAtalho('proximos_7', hoje), hoje)).toBe('proximos_7')
    expect(atalhoAtivo({ status: 'em_aberto', vencimentoDe: '', vencimentoAte: '' }, hoje)).toBe('em_aberto')
    expect(atalhoAtivo({ status: '', vencimentoDe: '', vencimentoAte: '' }, hoje)).toBeNull()
    expect(atalhoAtivo({ status: 'em_aberto', vencimentoDe: '2026-01-01', vencimentoAte: '' }, hoje)).toBeNull()
  })

  it('ordena por valor, por texto com número e mantém a ordem no empate', () => {
    const lista = [
      conta({ id: 'a', codigo: 'CR00010', valorTotal: 50, saldoDevedor: 48, vencimento: '2027-02-16' }),
      conta({ id: 'b', codigo: 'CR00002', valorTotal: 5, saldoDevedor: 0, vencimento: '2026-12-13' }),
      conta({ id: 'c', codigo: 'CR00011', valorTotal: 50, saldoDevedor: 50, vencimento: '2027-01-17' }),
    ]
    const ids = (o: Parameters<typeof ordenarContasReceber>[1]) => ordenarContasReceber(lista, o).map((c) => c.id)
    expect(ids(null)).toEqual(['a', 'b', 'c'])
    expect(ids({ coluna: 'valorTotal', sentido: 'asc' })).toEqual(['b', 'a', 'c'])
    expect(ids({ coluna: 'saldo', sentido: 'desc' })).toEqual(['c', 'a', 'b'])
    expect(ids({ coluna: 'vencimento', sentido: 'asc' })).toEqual(['b', 'c', 'a'])
    expect(ids({ coluna: 'codigo', sentido: 'desc' })).toEqual(['c', 'a', 'b'])
    expect(lista.map((c: { id: string }) => c.id)).toEqual(['a', 'b', 'c'])
  })

  it('total soma em centavos e deixa os cancelados de fora', () => {
    const t = totaisContasReceber([
      conta({ valorTotal: 0.1, valorDesconto: 0.01, saldoDevedor: 0.09 }),
      conta({ valorTotal: 0.2, valorDesconto: 0.02, saldoDevedor: 0.18 }),
      conta({ status: 'cancelado', valorTotal: 99, saldoDevedor: 0 }),
    ])
    expect(t).toEqual({ quantidade: 2, bruto: 0.3, retencao: 0.03, saldo: 0.27 })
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
describe('aba Baixas: filtros e diferença do repasse', () => {
  const titulo = (extra: Record<string, unknown>) => ({ id: 'x', codigo: 'CR00010', numeroDocumento: 'PV 47 1/4', vencimento: '2027-01-17', pessoa: { nome: 'Adquirente Teste' }, formaRecebimento: 'cartao_credito', cartao: { cartaoId: 'elo', nome: 'Elo Crédito', clienteNome: 'Hélio Braz' }, ...extra }) as never
  const f = (extra: Record<string, string>) => ({ ...FILTROS_BAIXA_VAZIOS, ...extra })

  it('sem filtro passa; busca olha código, documento, pagador, cliente e cartão', () => {
    expect(tituloPassaNoFiltroDeBaixa(titulo({}), FILTROS_BAIXA_VAZIOS)).toBe(true)
    for (const busca of ['cr0001', 'pv 47', 'adquirente', 'helio', 'elo']) expect(tituloPassaNoFiltroDeBaixa(titulo({}), f({ busca }))).toBe(true)
    expect(tituloPassaNoFiltroDeBaixa(titulo({}), f({ busca: 'visa' }))).toBe(false)
  })

  it('forma, cartão e período de vencimento', () => {
    expect(tituloPassaNoFiltroDeBaixa(titulo({}), f({ forma: 'cartao_credito', cartaoId: 'elo' }))).toBe(true)
    expect(tituloPassaNoFiltroDeBaixa(titulo({}), f({ forma: 'boleto' }))).toBe(false)
    expect(tituloPassaNoFiltroDeBaixa(titulo({}), f({ cartaoId: 'visa' }))).toBe(false)
    expect(tituloPassaNoFiltroDeBaixa(titulo({ formaRecebimento: null, cartao: null }), f({ forma: 'sem_forma' }))).toBe(true)
    expect(tituloPassaNoFiltroDeBaixa(titulo({}), f({ vencimentoDe: '2027-01-17', vencimentoAte: '2027-01-17' }))).toBe(true)
    expect(tituloPassaNoFiltroDeBaixa(titulo({}), f({ vencimentoAte: '2027-01-16' }))).toBe(false)
    expect(tituloPassaNoFiltroDeBaixa(titulo({ vencimento: null }), f({ vencimentoDe: '2020-01-01' }))).toBe(false)
  })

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