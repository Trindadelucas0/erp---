import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  contaEhDoCliente,
  contemTexto,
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
