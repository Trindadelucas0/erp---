import { describe, expect, it } from 'vitest'
import { fraseDeChamada, nomeNoPainel, pedidosAChamar, separadoAindaNoPainel, situacaoNoPainel, type PedidoPainel } from './painel-cliente'
import { pedidosDoPainel } from './servidor/painel-cliente'
import type { Banco } from './servidor/banco-json'

const pedido = (extra: Partial<PedidoPainel>): PedidoPainel => ({
  chave: '10-0',
  numero: '10',
  parte: null,
  cliente: 'Maria Silva',
  situacao: 'na_fila',
  separadoEm: null,
  chamadoEm: null,
  ...extra,
})

describe('situação do pedido no painel do cliente', () => {
  it('pago e ainda sem separação: na fila', () => {
    expect(situacaoNoPainel({ etapa: 'aguardando_separacao', requisicoes: [], missoes: [] })).toBe('na_fila')
  })

  it('separação criada, ninguém pegou: na fila', () => {
    expect(situacaoNoPainel({ etapa: 'em_separacao', requisicoes: [{ status: 'pendente' }], missoes: [{ status: 'convocada' }] })).toBe('na_fila')
  })

  it('operador aceitou a missão: em separação', () => {
    expect(situacaoNoPainel({ etapa: 'em_separacao', requisicoes: [{ status: 'atribuida' }], missoes: [{ status: 'em_execucao' }] })).toBe('em_separacao')
    expect(situacaoNoPainel({ etapa: 'em_separacao', requisicoes: [{ status: 'pausada' }], missoes: [] })).toBe('em_separacao')
  })

  it('parte já separada e o resto de volta na fila: em separação', () => {
    expect(situacaoNoPainel({ etapa: 'em_separacao', requisicoes: [{ status: 'concluida' }, { status: 'pendente' }], missoes: [{ status: 'aguardando' }] })).toBe('em_separacao')
  })

  it('tudo separado, aguardando a conferência: em conferência', () => {
    for (const status of ['pendente', 'em_andamento', 'divergente']) {
      expect(situacaoNoPainel({ etapa: 'em_separacao', requisicoes: [{ status: 'concluida' }], missoes: [{ status: 'concluida', conferencia: { status } }] })).toBe('em_conferencia')
    }
  })

  it('item em falta segura o pedido em separação', () => {
    expect(situacaoNoPainel({ etapa: 'em_separacao', requisicoes: [{ status: 'concluida' }, { status: 'falta' }], missoes: [{ status: 'concluida', conferencia: null }] })).toBe('em_separacao')
  })

  it('separado aparece; entregue, cancelado e não pago ficam fora', () => {
    expect(situacaoNoPainel({ etapa: 'separado', requisicoes: [], missoes: [] })).toBe('separado')
    for (const etapa of ['aguardando_pagamento', 'entregue', 'cancelado', 'devolvido', 'saiu_para_entrega']) {
      expect(situacaoNoPainel({ etapa, requisicoes: [], missoes: [] })).toBeNull()
    }
  })
})

describe('chamada no painel', () => {
  it('painel recém-aberto não chama ninguém', () => {
    expect(pedidosAChamar(null, [pedido({ situacao: 'separado' })])).toEqual([])
  })

  it('chama quem acabou de ficar separado, uma vez só', () => {
    const antes = [pedido({ situacao: 'em_conferencia' })]
    const agora = [pedido({ situacao: 'separado' })]
    expect(pedidosAChamar(antes, agora).map((p) => p.numero)).toEqual(['10'])
    expect(pedidosAChamar(agora, agora)).toEqual([])
  })

  it('chama o pedido que entrou no painel já separado', () => {
    expect(pedidosAChamar([], [pedido({ situacao: 'separado' })])).toHaveLength(1)
  })

  it('chama de novo quando o balcão manda', () => {
    const antes = [pedido({ situacao: 'separado' })]
    expect(pedidosAChamar(antes, [pedido({ situacao: 'separado', chamadoEm: '2026-01-01T10:00:00.000Z' })])).toHaveLength(1)
  })

  it('mudança que não é para separado não chama', () => {
    expect(pedidosAChamar([pedido({})], [pedido({ situacao: 'em_separacao' })])).toEqual([])
  })

  it('frase falada leva número e nome', () => {
    expect(fraseDeChamada({ numero: '10', cliente: 'Maria Silva' })).toBe('Pedido 10, Maria Silva. Pronto para retirada no balcão.')
    expect(fraseDeChamada({ numero: '10', cliente: '' })).toBe('Pedido 10. Pronto para retirada no balcão.')
  })
})

describe('o que aparece na TV', () => {
  it('nome curto: só as duas primeiras palavras', () => {
    expect(nomeNoPainel('Maria Aparecida da Silva')).toBe('Maria Aparecida')
    expect(nomeNoPainel('  João ')).toBe('João')
    expect(nomeNoPainel(null)).toBe('')
  })

  it('separado esquecido sai do painel depois de 12 horas', () => {
    const agora = new Date('2026-01-02T12:00:00.000Z')
    expect(separadoAindaNoPainel('2026-01-02T08:00:00.000Z', agora)).toBe(true)
    expect(separadoAindaNoPainel('2026-01-01T20:00:00.000Z', agora)).toBe(false)
    expect(separadoAindaNoPainel(null, agora)).toBe(true)
  })

  it('lista só o balcão: entrega e retirada ainda não pedida ficam fora', () => {
    const agora = new Date('2026-01-02T12:00:00.000Z')
    const banco = {
      pedidosVenda: [
        { id: 'a', numero: 1, clienteNome: 'Ana Souza Lima', prazoEntrega: 'no_ato', status: 'aguardando_separacao' },
        { id: 'b', numero: 2, clienteNome: 'Bia', prazoEntrega: 'entregar', status: 'em_separacao' },
        { id: 'c', numero: 3, clienteNome: 'Caio', prazoEntrega: 'a_retirar', status: 'aguardando_separacao' },
        { id: 'd', numero: 4, clienteNome: 'Davi', prazoEntrega: 'no_ato', status: 'em_separacao' },
        { id: 'e', numero: 5, clienteNome: 'Eva', prazoEntrega: 'a_retirar', status: 'separado', separacao: { concluidaEm: '2026-01-02T11:00:00.000Z' }, chamadaPainel: { em: '2026-01-02T11:30:00.000Z' } },
        { id: 'f', numero: 6, clienteNome: 'Fabio', prazoEntrega: 'no_ato', status: 'separado', separacao: { concluidaEm: '2026-01-01T09:00:00.000Z' } },
        { id: 'g', numero: 7, clienteNome: 'Gil', prazoEntrega: 'no_ato', status: 'entregue' },
      ],
      requisicoes: [{ id: 'r1', tipoOperacao: 'separacao', pedidoVendaId: 'd', status: 'atribuida' }],
      missoesSeparacao: [{ id: 'm1', status: 'em_execucao', pedidoVendaId: 'd', requisicaoIds: ['r1'] }],
    } as unknown as Banco
    const lista = pedidosDoPainel(banco, agora)
    expect(lista.map((p) => [p.numero, p.situacao])).toEqual([
      ['1', 'na_fila'],
      ['4', 'em_separacao'],
      ['5', 'separado'],
    ])
    expect(lista[0].cliente).toBe('Ana Souza')
    expect(lista[2].chamadoEm).toBe('2026-01-02T11:30:00.000Z')
  })
})
