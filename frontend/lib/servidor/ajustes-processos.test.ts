/**
 * Processos que precisavam se encaixar: data da venda na logística, pedido sem pagamento que
 * volta a orçamento, devolução antes da saída ajustando a separação e numeração sem repetir.
 */
import { describe, expect, it } from 'vitest'
import { esperaDePagamentoVencida, horasDeEsperaRestantes, normalizarParametrosVendas, validarParametrosVendas } from '@/lib/entrega-agendada'
import { etapaDoPedido, ROTULO_ETAPA } from '@/lib/logistica'
import type { Banco, Registro } from '@/lib/servidor/banco-json'
import { voltarPedidosComEsperaVencida, voltouDoCaixaPorPrazo } from './espera-pagamento'
import { proximoCodigo } from './financeiro-vendas'
import { adotarDataDaVenda, ajustarSeparacaoAposDevolucao, tratarLogistica } from './logistica'

describe('data de entrega escolhida na venda', () => {
  it('vira o agendamento da logística quando ainda não há um', () => {
    const pedido: Registro = { id: 'p1', numero: 1, dataEntrega: '2026-12-20', periodoEntrega: 'manha' }
    expect(adotarDataDaVenda(pedido)).toBe(true)
    expect(pedido.agendamento).toMatchObject({ data: '2026-12-20', hora: null, periodo: 'manha' })
    expect(String((pedido.agendamento as Registro).por)).toMatch(/Venda/)
  })

  it('não troca um agendamento feito pela logística, nem inventa data', () => {
    const agendado: Registro = { id: 'p1', dataEntrega: '2026-12-20', agendamento: { data: '2026-12-22', hora: '14:00' } }
    expect(adotarDataDaVenda(agendado)).toBe(false)
    expect((agendado.agendamento as Registro).data).toBe('2026-12-22')
    const semData: Registro = { id: 'p2' }
    expect(adotarDataDaVenda(semData)).toBe(false)
    expect(semData.agendamento).toBeUndefined()
  })
})

describe('reagendar a entrega (item 109)', () => {
  it('mantém o período combinado na venda, a não ser que a logística escolha outro', () => {
    const b = { pedidosVenda: [{ id: 'p1', numero: 1, status: 'aguardando_separacao', prazoEntrega: 'entregar', itens: [], agendamento: { data: '2099-01-10', periodo: 'manha' } }] } as unknown as Banco
    const agendar = (corpo: Record<string, unknown>) => {
      tratarLogistica(b, 'PUT', ['logistica', 'pedidos', 'p1', 'agendamento'], new URLSearchParams(), corpo, { id: 'u1', nome: 'Chefe' })
      return (b.pedidosVenda as Registro[])[0].agendamento
    }
    expect(agendar({ data: '2099-01-12', hora: '' })).toMatchObject({ data: '2099-01-12', hora: null, periodo: 'manha' })
    expect(agendar({ data: '2099-01-12', hora: '', periodo: 'tarde' })).toMatchObject({ periodo: 'tarde' })
    expect(agendar({ data: '2099-01-12', hora: '15:00', periodo: null })).toMatchObject({ hora: '15:00', periodo: null })
  })
})

describe('pedido fechado e não pago', () => {
  const em = (texto: string) => new Date(texto).toISOString()
  const AGORA = new Date('2026-12-07T12:00:00')
  const banco = (horas: number): Banco =>
    ({
      parametrosVendas: { horasEsperaPagamento: horas },
      pedidosVenda: [
        { id: 'velho', numero: 1, status: 'aguardando_pagamento', data: '2026-12-07', createdAt: em('2026-12-07T08:00:00'), orcamentoId: 'o1' },
        { id: 'novo', numero: 2, status: 'aguardando_pagamento', data: '2026-12-07', createdAt: em('2026-12-07T10:30:00'), orcamentoId: 'o2' },
        { id: 'sinal', numero: 3, status: 'aguardando_pagamento', data: '2026-12-01', orcamentoId: 'o3' },
        { id: 'pago', numero: 4, status: 'aguardando_separacao', data: '2026-12-01' },
      ],
      orcamentos: [
        { id: 'o1', status: 'fechado', pedidoVenda: { id: 'velho', numero: 1 } },
        { id: 'o2', status: 'fechado', pedidoVenda: { id: 'novo', numero: 2 } },
        { id: 'o3', status: 'fechado', pedidoVenda: { id: 'sinal', numero: 3 } },
      ],
      contasAReceber: [
        { id: 'c1', origem: 'pedido_venda', origemId: 'velho', status: 'aberto', saldoDevedor: 100, valorPagoPrincipal: 0 },
        { id: 'c3', origem: 'pedido_venda', origemId: 'sinal', status: 'parcial', saldoDevedor: 50, valorPagoPrincipal: 50 },
      ],
    }) as unknown as Banco
  const pedido = (b: Banco, id: string) => (b.pedidosVenda as Registro[]).find((p) => p.id === id)!

  it('o campo vem desligado (zero), é em horas (0 a 8760) e quem gravou em dias mantém o prazo', () => {
    expect(normalizarParametrosVendas({}).horasEsperaPagamento).toBe(0)
    expect(normalizarParametrosVendas({ horasEsperaPagamento: 5 }).horasEsperaPagamento).toBe(5)
    // Campo antigo, em dias: 2 dias viram 48 horas; o novo, quando existe, vale mais.
    expect(normalizarParametrosVendas({ diasEsperaPagamento: 2 }).horasEsperaPagamento).toBe(48)
    expect(normalizarParametrosVendas({ diasEsperaPagamento: 2, horasEsperaPagamento: 3 }).horasEsperaPagamento).toBe(3)
    const invalido = validarParametrosVendas({ ...normalizarParametrosVendas({}), horasEsperaPagamento: 9000 })
    expect(String(invalido)).toMatch(/horas.*0 a 8760/)
  })

  it('conta da hora em que o pedido foi fechado; pedido antigo, só com a data, conta do fim do dia', () => {
    const fechado = { createdAt: em('2026-12-07T08:00:00'), data: '2026-12-07' }
    expect(esperaDePagamentoVencida(fechado, 3, new Date('2026-12-07T10:59:00'))).toBe(false)
    expect(esperaDePagamentoVencida(fechado, 3, new Date('2026-12-07T11:00:00'))).toBe(true)
    expect(horasDeEsperaRestantes(fechado, 3, new Date('2026-12-07T09:30:00'))).toBeCloseTo(1.5)
    expect(esperaDePagamentoVencida({ data: '2026-12-06' }, 3, new Date('2026-12-07T02:00:00'))).toBe(false)
    expect(esperaDePagamentoVencida({ data: '2026-12-06' }, 3, new Date('2026-12-07T03:00:00'))).toBe(true)
    expect(horasDeEsperaRestantes(fechado, 0, AGORA)).toBeNull()
    expect(horasDeEsperaRestantes({}, 3, AGORA)).toBeNull()
  })

  it('desligado, ninguém volta a orçamento', () => {
    const b = banco(0)
    expect(voltarPedidosComEsperaVencida(b, AGORA)).toBe(0)
    expect(pedido(b, 'velho').status).toBe('aguardando_pagamento')
  })

  it('passado o prazo volta a orçamento, solta a conta e não mexe em quem já pagou algo', () => {
    const b = banco(3)
    expect(voltarPedidosComEsperaVencida(b, AGORA)).toBe(1)
    expect(pedido(b, 'velho')).toMatchObject({ status: 'cancelado', cancelamento: { voltouParaOrcamento: true } })
    const [o1, o2, o3] = b.orcamentos as Registro[]
    expect([o1.status, o1.pedidoVenda, (o1.voltouDoRecebimento as Registro).pedidoNumero]).toEqual(['em_aberto', undefined, '1'])
    // Volta para o vendedor: sai do caixa até ser fechado de novo.
    expect(voltouDoCaixaPorPrazo(o1)).toBe(true)
    expect(voltouDoCaixaPorPrazo({ id: 'o9', status: 'em_aberto' })).toBe(false)
    expect(voltouDoCaixaPorPrazo({ ...o1, status: 'convertido' })).toBe(false)
    expect((b.contasAReceber as Registro[])[0]).toMatchObject({ status: 'cancelado', saldoDevedor: 0 })
    // Dentro do prazo, com sinal recebido ou já pago: ficam como estão.
    expect([pedido(b, 'novo').status, pedido(b, 'sinal').status, pedido(b, 'pago').status]).toEqual([
      'aguardando_pagamento',
      'aguardando_pagamento',
      'aguardando_separacao',
    ])
    expect([o2.status, o3.status]).toEqual(['fechado', 'fechado'])
    // Rodar de novo não repete nada.
    expect(voltarPedidosComEsperaVencida(b, AGORA)).toBe(0)
  })
})

describe('devolução antes da saída', () => {
  const ordem = (id: string, numero: number, extra: Partial<Registro> = {}): Registro => ({
    id,
    numero,
    tipoOperacao: 'separacao',
    status: 'disponivel',
    pedidoVendaId: 'p1',
    pedidoVendaNumero: 7,
    produtoId: 'pa',
    produtoSku: 'TIN-1',
    produtoNome: 'Tinta',
    origemCodigo: null,
    quantidade: 10,
    qtdExecutada: 0,
    baixaEndereco: 0,
    responsavelId: null,
    eventos: [],
    ...extra,
  })
  const banco = (devolvida: number, ordens: Registro[]): Banco =>
    ({
      produtos: [{ id: 'pa', sku: 'TIN-1', nomeVenda: 'Tinta', estoque: 100 }],
      pedidosVenda: [{ id: 'p1', numero: 7, status: 'em_separacao', prazoEntrega: 'no_ato', itens: [{ id: 'i1', codigo: 'TIN-1', descricao: 'Tinta', quantidade: 10, total: 100 }] }],
      devolucoesVenda: [{ id: 'd1', numero: '1', pedidoId: 'p1', status: 'concluida', itens: [{ itemId: 'i1', quantidade: devolvida }] }],
      requisicoes: ordens,
      cargos: [],
      funcionarios: [],
      registrosPonto: [],
    }) as unknown as Banco

  it('devolução parcial reduz a ordem de separação aberta', () => {
    const b = banco(4, [ordem('r1', 1)])
    const avisos = ajustarSeparacaoAposDevolucao(b, (b.pedidosVenda as Registro[])[0], [{ codigo: 'TIN-1', descricao: 'Tinta', quantidade: 4 }], '1', null)
    const [r] = b.requisicoes as Registro[]
    expect([r.quantidade, r.status]).toEqual([6, 'disponivel'])
    expect(avisos.join(' ')).toMatch(/passou a pedir 6/)
    expect((b.pedidosVenda as Registro[])[0].status).toBe('em_separacao')
  })

  it('devolução total cancela a separação e o pedido fica "Devolvido" (não cancelado)', () => {
    const b = banco(10, [ordem('r1', 1)])
    const pedido = (b.pedidosVenda as Registro[])[0]
    const avisos = ajustarSeparacaoAposDevolucao(b, pedido, [{ codigo: 'TIN-1', descricao: 'Tinta', quantidade: 10 }], '1', null)
    expect((b.requisicoes as Registro[])[0].status).toBe('cancelada')
    expect([pedido.status, etapaDoPedido(pedido), ROTULO_ETAPA[etapaDoPedido(pedido)]]).toEqual(['devolvido', 'devolvido', 'Devolvido'])
    expect(pedido.devolvidoInteiro).toMatchObject({ devolucaoNumero: '1' })
    expect(avisos.join(' ')).toMatch(/devolvido por inteiro/)
  })

  it('o que já estava separado é descontado da ordem', () => {
    const b = banco(10, [ordem('r1', 1, { status: 'concluida', qtdExecutada: 10 })])
    const pedido = (b.pedidosVenda as Registro[])[0]
    pedido.status = 'separado'
    const avisos = ajustarSeparacaoAposDevolucao(b, pedido, [{ codigo: 'TIN-1', descricao: 'Tinta', quantidade: 10 }], '1', null)
    const [r] = b.requisicoes as Registro[]
    expect([r.quantidade, r.qtdExecutada]).toEqual([0, 0])
    expect(avisos.join(' ')).toMatch(/já separado\(s\) precisam voltar/)
    expect(pedido.status).toBe('devolvido')
  })
})

describe('numeração de títulos', () => {
  it('não repete o código depois de excluir o último', () => {
    const b = {} as Banco
    const lista: Registro[] = [{ id: 'a', codigo: 'CP00007' }]
    expect(proximoCodigo(b, lista, 'CP')).toBe('CP00008')
    // O CP00008 foi criado e excluído: o próximo é o 9, não o 8 de novo.
    expect(proximoCodigo(b, lista, 'CP')).toBe('CP00009')
    // Cada prefixo tem a sua sequência.
    expect(proximoCodigo(b, [], 'CR')).toBe('CR00001')
  })
})
