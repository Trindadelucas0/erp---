import { describe, expect, it } from 'vitest'
import {
  confereEndereco,
  pedidoRecebido,
  confereProduto,
  entregaLiberadaParaSeparar,
  estaNoTurno,
  etapaDoPedido,
  modalidadeDoPedido,
  prioridadeDaSeparacao,
  validarAgendamento,
  validarPrioridadeSeparacao,
} from './logistica'

describe('etapaDoPedido', () => {
  it('lê os status novos', () => {
    expect(etapaDoPedido({ status: 'em_separacao' })).toBe('em_separacao')
    expect(etapaDoPedido({ status: 'aguardando_pagamento' })).toBe('aguardando_pagamento')
  })
  it('converte os status antigos', () => {
    expect(etapaDoPedido({ status: 'pago' })).toBe('aguardando_separacao')
    expect(etapaDoPedido({ status: 'saiu_estoque', prazoEntrega: 'entregar' })).toBe('saiu_para_entrega')
    expect(etapaDoPedido({ status: 'saiu_estoque', prazoEntrega: 'a_retirar' })).toBe('entregue')
    expect(etapaDoPedido({})).toBe('aguardando_pagamento')
  })
})

describe('modalidadeDoPedido', () => {
  it('sem prazo é no ato', () => {
    expect(modalidadeDoPedido(null)).toBe('no_ato')
    expect(modalidadeDoPedido('entregar')).toBe('entregar')
  })

  it('"Por encomenda" do orçamento (por_encomenda) é encomenda, não no ato', () => {
    expect(modalidadeDoPedido('por_encomenda')).toBe('encomenda')
    expect(modalidadeDoPedido('encomenda')).toBe('encomenda')
  })
})

describe('bipagem', () => {
  it('endereço aceita com ou sem separadores e caixa', () => {
    expect(confereEndereco('a-01-02', 'A-01-02')).toBe(true)
    expect(confereEndereco('A0102', 'A-01-02')).toBe(true)
    expect(confereEndereco('A-01-03', 'A-01-02')).toBe(false)
    expect(confereEndereco('A-01-02', null)).toBe(false)
  })
  it('etiqueta antiga, com o nível em 1 dígito, ainda vale para o mesmo endereço', () => {
    expect(confereEndereco('A-07-12-2-03', 'A-07-12-02-03')).toBe(true)
    expect(confereEndereco('A-07-12-02-03', 'A-07-12-2-03')).toBe(true)
    expect(confereEndereco('A-07-12-2-03', 'A-07-12-03-03')).toBe(false)
  })
  it('produto aceita código de barras, SKU e barras de embalagem', () => {
    const produto = { codigoBarras: '7891000000001', sku: '000001', codigosBarrasEmbalagem: [{ codigo: '17891000000008' }, '27891'] }
    expect(confereProduto(' 7891000000001 ', produto)).toBe(true)
    expect(confereProduto('000001', produto)).toBe(true)
    expect(confereProduto('17891000000008', produto)).toBe(true)
    expect(confereProduto('27891', produto)).toBe(true)
    expect(confereProduto('999', produto)).toBe(false)
    expect(confereProduto('', produto)).toBe(false)
  })
})

describe('entregas', () => {
  it('agendamento não aceita passado nem hora inválida', () => {
    expect(validarAgendamento('2026-12-01', '09:30', '2026-12-01')).toBe('')
    expect(validarAgendamento('2026-11-30', '', '2026-12-01')).not.toBe('')
    expect(validarAgendamento('2026-12-02', '25:00', '2026-12-01')).not.toBe('')
    expect(validarAgendamento('', '', '2026-12-01')).not.toBe('')
  })
  it('separação sai no dia agendado (ou depois)', () => {
    expect(entregaLiberadaParaSeparar({ data: '2026-12-01' }, '2026-12-01')).toBe(true)
    expect(entregaLiberadaParaSeparar({ data: '2026-11-30' }, '2026-12-01')).toBe(true)
    expect(entregaLiberadaParaSeparar({ data: '2026-12-02' }, '2026-12-01')).toBe(false)
    expect(entregaLiberadaParaSeparar(null, '2026-12-01')).toBe(false)
  })
  it('prioridade: cliente esperando é alta; entrega da manhã também', () => {
    expect(prioridadeDaSeparacao('no_ato')).toBe(1)
    expect(prioridadeDaSeparacao('a_retirar')).toBe(1)
    expect(prioridadeDaSeparacao('entregar', '08:00')).toBe(2)
    expect(prioridadeDaSeparacao('entregar', '15:00')).toBe(3)
  })
  it('prioridade parametrizada por tipo de venda e horário de corte', () => {
    const r = validarPrioridadeSeparacao({ a_retirar: 2, encomenda: '3', horaCorteEntrega: '10:00' })
    if ('erro' in r) throw new Error(r.erro)
    expect(prioridadeDaSeparacao('no_ato', null, r.prioridade)).toBe(1)
    expect(prioridadeDaSeparacao('a_retirar', null, r.prioridade)).toBe(2)
    expect(prioridadeDaSeparacao('encomenda', null, r.prioridade)).toBe(3)
    expect(prioridadeDaSeparacao('entregar', '11:00', r.prioridade)).toBe(3)
    expect(prioridadeDaSeparacao('entregar', '09:30', r.prioridade)).toBe(2)
    expect(validarPrioridadeSeparacao({ no_ato: 0 })).toHaveProperty('erro')
    expect(validarPrioridadeSeparacao({ no_ato: 2.5 })).toHaveProperty('erro')
    expect(validarPrioridadeSeparacao({ horaCorteEntrega: '25:00' })).toHaveProperty('erro')
  })
})

describe('estaNoTurno', () => {
  it('batidas ímpares = entrou e não saiu', () => {
    expect(estaNoTurno(['08:00'])).toBe(true)
    expect(estaNoTurno(['08:00', '12:00'])).toBe(false)
    expect(estaNoTurno(['08:00', '12:00', '13:00'])).toBe(true)
    expect(estaNoTurno([])).toBe(false)
    expect(estaNoTurno(undefined)).toBe(false)
  })
})

describe('pedidoRecebido (relatórios e metas)', () => {
  it('conta só o pedido pago no caixa e não cancelado', () => {
    expect(pedidoRecebido({ status: 'aguardando_pagamento' })).toBe(false)
    expect(pedidoRecebido({ status: 'cancelado' })).toBe(false)
    expect(pedidoRecebido({})).toBe(false)
    expect(pedidoRecebido({ status: 'pago' })).toBe(true)
    expect(pedidoRecebido({ status: 'aguardando_separacao' })).toBe(true)
    expect(pedidoRecebido({ status: 'entregue' })).toBe(true)
    expect(pedidoRecebido({ status: 'devolvido' })).toBe(true)
  })
})
