/**
 * Pedido com mais de um tipo de entrega: um pedido só (um número, um pagamento), dividido em
 * partes que a logística trata uma a uma; a nota sai por parte.
 */
import { describe, expect, it } from 'vitest'
import { agregarPartes, sincronizarPedidosDivididos } from '@/lib/pedido-dividido'
import type { Banco, Registro } from '@/lib/servidor/banco-json'
import { itensQueSaem } from './estoque'
import { acharPedidoDaLogistica, dividirPedido, espelharNasPartes, idDoPedidoDeVenda, nomeDoPedido, parteDoItem, partesDoPedido, pedidoPaiDe, pedidosDaLogistica, tiposDoOrcamento } from './partes-pedido'

const OPCOES = { hoje: '2026-12-15', diasRetirada: 5 }

function novoPedido(extra: Partial<Registro> = {}): Registro {
  return {
    id: 'pv1',
    numero: 120,
    data: '2026-12-15',
    clienteId: 'c1',
    clienteNome: 'Cliente Teste',
    prazoEntrega: 'entregar',
    dataEntrega: '2026-12-18',
    periodoEntrega: 'manha',
    endereco: { logradouro: 'Rua A' },
    valorFrete: 30,
    status: 'aguardando_pagamento',
    itens: [
      { id: 'i1', codigo: 'A', descricao: 'Cimento', quantidade: 2, total: 100, valorSt: 5, tipoEntrega: 'no_ato' },
      { id: 'i2', codigo: 'B', descricao: 'Areia', quantidade: 1, total: 200, valorSt: 0, tipoEntrega: 'entregar' },
      { id: 'i3', codigo: 'C', descricao: 'Tijolo', quantidade: 3, total: 50, valorSt: 0, tipoEntrega: 'a_retirar' },
    ],
    total: 385,
    ...extra,
  }
}

function bancoCom(pedido: Registro): Banco {
  return { pedidosVenda: [pedido] } as unknown as Banco
}

describe('tipos de entrega do orçamento', () => {
  it('lê o tipo de cada item, na ordem das opções; item sem tipo segue o padrão', () => {
    const orcamento: Registro = {
      id: 'o1',
      prazoEntrega: 'entregar',
      itens: [
        { codigo: 'B', descricao: 'Areia' },
        { codigo: 'A', descricao: 'Cimento', tipoEntrega: 'no_ato' },
      ],
    }
    expect(tiposDoOrcamento(orcamento)).toEqual(['no_ato', 'entregar'])
    expect(tiposDoOrcamento({ id: 'o2', prazoEntrega: 'a_retirar', itens: [{ codigo: 'A', descricao: 'x' }] })).toEqual(['a_retirar'])
    expect(tiposDoOrcamento({ id: 'o3', prazoEntrega: 'no_ato', itens: [] })).toEqual(['no_ato'])
  })
})

describe('dividir o pedido em partes', () => {
  it('com um tipo só não divide: o pedido segue como sempre', () => {
    const pedido = novoPedido({ itens: [{ id: 'i1', codigo: 'A', quantidade: 1, total: 10, tipoEntrega: 'entregar' }] })
    const banco = bancoCom(pedido)
    expect(dividirPedido(banco, pedido, OPCOES)).toEqual([])
    expect(pedido.dividido).toBeUndefined()
    expect(pedidosDaLogistica(banco)).toEqual([pedido])
    expect(acharPedidoDaLogistica(banco, 'pv1')).toBe(pedido)
  })

  it('cria uma parte por tipo, com os itens, o frete, a data e o prazo de retirada no lugar certo', () => {
    const pedido = novoPedido()
    const banco = bancoCom(pedido)
    const partes = dividirPedido(banco, pedido, OPCOES)
    expect(partes.map((p) => [p.prazoEntrega, p.parteRotulo, p.parteIndice, p.parteDe])).toEqual([
      ['no_ato', 'No ato', 1, 3],
      ['a_retirar', 'A retirar', 2, 3],
      ['entregar', 'Entregar', 3, 3],
    ])
    const [noAto, retirar, entregar] = partes
    expect((noAto.itens as Registro[]).map((i) => i.id)).toEqual(['i1'])
    expect([noAto.total, noAto.valorFrete, noAto.endereco, noAto.dataEntrega, noAto.retirarAte]).toEqual([105, 0, null, null, null])
    expect([retirar.total, retirar.valorFrete, retirar.dataEntrega]).toEqual([50, 0, null])
    expect(retirar.retirarAte).toBe('2026-12-20')
    expect([entregar.total, entregar.valorFrete, entregar.dataEntrega, entregar.periodoEntrega]).toEqual([230, 30, '2026-12-18', 'manha'])
    expect(entregar.endereco).toEqual({ logradouro: 'Rua A' })
    // Mesmo número, mesmo cliente; a soma das partes é o total do pedido.
    expect(partes.every((p) => p.numero === 120 && p.pedidoPaiId === 'pv1' && p.status === 'aguardando_pagamento')).toBe(true)
    expect(partes.reduce((s, p) => s + Number(p.total), 0)).toBe(385)
    expect(pedido.dividido).toBe(true)
    expect(pedido.retirarAte).toBeNull()
  })

  it('a logística enxerga as partes; vendas e financeiro continuam vendo um pedido só', () => {
    const pedido = novoPedido()
    const simples: Registro = { id: 'pv2', numero: 121, prazoEntrega: 'no_ato', itens: [] }
    const banco = { pedidosVenda: [pedido, simples] } as unknown as Banco
    const partes = dividirPedido(banco, pedido, OPCOES)
    expect((banco.pedidosVenda as Registro[]).length).toBe(2)
    expect(pedidosDaLogistica(banco).map((p) => p.id)).toEqual(['pv2', ...partes.map((p) => p.id)])
    // O pedido dividido não é alvo da logística; as partes são.
    expect(acharPedidoDaLogistica(banco, 'pv1')).toBeUndefined()
    expect(acharPedidoDaLogistica(banco, partes[0].id)).toBe(partes[0])
    expect(partesDoPedido(banco, pedido)).toEqual(partes)
    expect(pedidoPaiDe(banco, partes[1])).toBe(pedido)
    expect(idDoPedidoDeVenda(partes[1])).toBe('pv1')
    expect(idDoPedidoDeVenda(simples)).toBe('pv2')
    expect(parteDoItem(banco, pedido, 'i2')).toBe(partes[2])
    expect(nomeDoPedido(partes[2])).toBe('pedido nº 120 (Entregar)')
    expect(nomeDoPedido(simples)).toBe('pedido nº 121')
  })

  it('pagamento e cancelamento do pedido valem para todas as partes', () => {
    const pedido = novoPedido()
    const banco = bancoCom(pedido)
    const partes = dividirPedido(banco, pedido, OPCOES)
    espelharNasPartes(banco, pedido, { status: 'aguardando_separacao', pagamento: { forma: 'pix' } })
    expect(partes.map((p) => p.status)).toEqual(['aguardando_separacao', 'aguardando_separacao', 'aguardando_separacao'])
    expect(partes.every((p) => (p.pagamento as Registro).forma === 'pix')).toBe(true)
    espelharNasPartes(banco, pedido, { status: 'cancelado' })
    expect(partes.every((p) => p.status === 'cancelado')).toBe(true)
  })
})

describe('resumo do pedido dividido', () => {
  function dividido() {
    const pedido = novoPedido({ status: 'aguardando_separacao', pagamento: { forma: 'pix' } })
    const banco = bancoCom(pedido)
    const partes = dividirPedido(banco, pedido, OPCOES)
    for (const p of partes) p.status = 'aguardando_separacao'
    return { pedido, banco, partes }
  }

  it('o pedido fica na etapa da parte mais atrasada e só "sai" quando todas saíram', () => {
    const { pedido, banco, partes } = dividido()
    const [noAto, retirar, entregar] = partes
    Object.assign(noAto, { status: 'entregue', estoqueBaixado: true, saidaEstoque: { em: '2026-12-15T10:00:00.000Z', por: 'Ana' }, notaFiscal: { id: 'n1', numero: 501 } })
    sincronizarPedidosDivididos(banco)
    expect(pedido.status).toBe('aguardando_separacao')
    expect(pedido.estoqueBaixado).toBe(false)
    expect(pedido.saidaEstoque).toBeUndefined()
    expect(pedido.notaFiscal).toEqual({ id: 'n1', numero: 501 })
    expect((pedido.partes as Registro[]).map((p) => p.etapa)).toEqual(['entregue', 'aguardando_separacao', 'aguardando_separacao'])

    Object.assign(retirar, { status: 'entregue', estoqueBaixado: true, saidaEstoque: { em: '2026-12-16T10:00:00.000Z' }, notaFiscal: { id: 'n2', numero: 502 } })
    Object.assign(entregar, { status: 'saiu_para_entrega', estoqueBaixado: true, saidaEstoque: { em: '2026-12-18T09:00:00.000Z', por: 'Bia' }, notaFiscal: { id: 'n3', numero: 503 } })
    sincronizarPedidosDivididos(banco)
    expect(pedido.status).toBe('saiu_para_entrega')
    expect(pedido.estoqueBaixado).toBe(true)
    expect(pedido.saidaEstoque).toEqual({ em: '2026-12-18T09:00:00.000Z', por: 'Bia' })
    expect((pedido.notasFiscais as Registro[]).map((n) => [n.numero, n.parte])).toEqual([[501, 'No ato'], [502, 'A retirar'], [503, 'Entregar']])
  })

  it('parte devolvida não segura o pedido; todas devolvidas, o pedido fica devolvido', () => {
    const { pedido, partes } = dividido()
    partes[0].status = 'entregue'
    partes[0].estoqueBaixado = true
    partes[1].status = 'devolvido'
    partes[2].status = 'entregue'
    partes[2].estoqueBaixado = true
    agregarPartes(pedido, partes)
    expect(pedido.status).toBe('entregue')
    for (const p of partes) p.status = 'devolvido'
    agregarPartes(pedido, partes)
    expect(pedido.status).toBe('devolvido')
  })

  it('pedido ainda não pago ou cancelado não muda de etapa; avisos das partes sobem com o tipo', () => {
    const pedido = novoPedido()
    const banco = bancoCom(pedido)
    const partes = dividirPedido(banco, pedido, OPCOES)
    sincronizarPedidosDivididos(banco)
    expect(pedido.status).toBe('aguardando_pagamento')
    pedido.status = 'cancelado'
    for (const p of partes) p.status = 'cancelado'
    sincronizarPedidosDivididos(banco)
    expect(pedido.status).toBe('cancelado')

    const outro = dividido()
    outro.partes[2].avisoLogistica = 'Entrega sem data.'
    sincronizarPedidosDivididos(outro.banco)
    expect(outro.pedido.avisoLogistica).toBe('Entregar: Entrega sem data.')
  })

  it('pedido cancelado ou apagado por qualquer caminho solta as partes que ainda não saíram', () => {
    const cancelado = dividido()
    Object.assign(cancelado.partes[0], { status: 'entregue', estoqueBaixado: true })
    cancelado.pedido.status = 'cancelado'
    sincronizarPedidosDivididos(cancelado.banco)
    expect(cancelado.partes.map((p) => p.status)).toEqual(['entregue', 'cancelado', 'cancelado'])
    expect(cancelado.pedido.status).toBe('cancelado')

    const apagado = dividido()
    ;(apagado.banco as Record<string, unknown>).pedidosVenda = []
    sincronizarPedidosDivididos(apagado.banco)
    expect(apagado.partes.every((p) => p.status === 'cancelado')).toBe(true)
  })

  it('pedido comum (sem partes) fica intocado', () => {
    const simples: Registro = { id: 'pv2', numero: 121, status: 'separado', notaFiscal: { id: 'n9', numero: 9 } }
    const banco = { pedidosVenda: [simples], partesPedido: [] } as unknown as Banco
    sincronizarPedidosDivididos(banco)
    expect(simples).toEqual({ id: 'pv2', numero: 121, status: 'separado', notaFiscal: { id: 'n9', numero: 9 } })
  })
})

describe('o que sai do estoque em cada parte', () => {
  it('desconta a devolução registrada no pedido de venda, só nos itens da parte', () => {
    const pedido = novoPedido()
    const banco = bancoCom(pedido)
    const partes = dividirPedido(banco, pedido, OPCOES)
    ;(banco as Record<string, unknown>).devolucoesVenda = [
      { id: 'd1', pedidoId: 'pv1', status: 'concluida', itens: [{ itemId: 'i3', quantidade: 1 }] },
      { id: 'd2', pedidoId: 'pv1', status: 'cancelada', itens: [{ itemId: 'i1', quantidade: 2 }] },
    ]
    const quantidades = (p: Registro) => itensQueSaem(banco, p).map((i) => [i.id, i.quantidade])
    expect(quantidades(partes[0])).toEqual([['i1', 2]])
    expect(quantidades(partes[1])).toEqual([['i3', 2]])
    expect(quantidades(partes[2])).toEqual([['i2', 1]])
  })
})
