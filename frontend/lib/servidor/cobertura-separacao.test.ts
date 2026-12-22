import { describe, expect, it } from 'vitest'
import type { Banco, Registro } from '@/lib/servidor/banco-json'
import { itensPorSeparar } from './cobertura-separacao'
import { ajustarSeparacaoAposDevolucao, criarSeparacaoDoPedido, separacaoPendente, tratarLogistica, tratarRequisicoes } from './logistica'

const chefe: Registro = { id: 's1', nome: 'Chefe' }

function banco(): Banco {
  return {
    cargos: [],
    funcionarios: [],
    registrosPonto: [],
    requisicoes: [],
    devolucoesVenda: [],
    produtos: [
      { id: 'pc', sku: 'CIM', nomeVenda: 'Cimento', estoque: 50 },
      { id: 'pa', sku: 'ARE', nomeVenda: 'Areia', estoque: 50 },
    ],
    pedidosVenda: [
      {
        id: 'p1',
        numero: 7,
        status: 'aguardando_separacao',
        prazoEntrega: 'no_ato',
        clienteNome: 'Mercado Bom',
        itens: [
          { id: 'i1', produtoId: 'pc', codigo: 'CIM', descricao: 'Cimento', quantidade: 5, total: 50 },
          { id: 'i2', produtoId: 'pa', codigo: 'ARE', descricao: 'Areia', quantidade: 5, total: 50 },
        ],
      },
    ],
  } as unknown as Banco
}
const pedido = (b: Banco) => (b.pedidosVenda as Registro[])[0]
const ordens = (b: Banco) => b.requisicoes as Registro[]
const acao = (b: Banco, id: string, nome: string, corpo: Record<string, unknown> = {}) =>
  tratarRequisicoes(b, 'POST', ['requisicoes', id, nome], new URLSearchParams(), corpo, chefe)
const separar = (b: Banco) => tratarLogistica(b, 'POST', ['logistica', 'pedidos', 'p1', 'separacao'], new URLSearchParams(), {}, chefe)
const noBalcao = (b: Banco) =>
  (tratarLogistica(b, 'GET', ['logistica', 'balcao'], new URLSearchParams(), {}, chefe).corpo as { pedidos: { etapa: string; aviso: string; faltaSeparar: boolean }[] }).pedidos[0]

/** Conclui a ordem como a missão faz (tudo bipado). */
function pegar(r: Registro) {
  r.status = 'concluida'
  r.qtdExecutada = r.quantidade
}

describe('pedido só fica separado quando tudo o que sai foi separado (item 15)', () => {
  it('ordem de um item cancelada: o pedido volta a aguardar separação e só o que falta é separado de novo', () => {
    const b = banco()
    criarSeparacaoDoPedido(b, pedido(b), chefe)
    const [cimento, areia] = ordens(b)
    pegar(cimento)
    acao(b, String(areia.id), 'cancelar', { motivo: 'engano' })
    expect(pedido(b).status).toBe('aguardando_separacao')
    expect(pedido(b).avisoLogistica).toMatch(/Falta separar: Areia \(5\)/)
    expect(separacaoPendente(b, pedido(b))).toMatch(/Areia \(5\)/)
    expect(noBalcao(b)).toMatchObject({ etapa: 'aguardando_separacao' })

    separar(b)
    const novas = ordens(b).filter((r) => r.status !== 'concluida' && r.status !== 'cancelada')
    expect(novas.map((r) => [r.produtoSku, r.quantidade])).toEqual([['ARE', 5]])
    expect(pedido(b)).toMatchObject({ status: 'em_separacao', avisoLogistica: null })
  })

  it('pedido antigo já marcado como separado sem um item: não sai, avisa e deixa separar o que falta', () => {
    const b = banco()
    criarSeparacaoDoPedido(b, pedido(b), chefe)
    pegar(ordens(b)[0])
    ordens(b)[1].status = 'cancelada'
    pedido(b).status = 'separado'
    expect(separacaoPendente(b, pedido(b))).toMatch(/não foi separado por inteiro/)
    expect(noBalcao(b)).toMatchObject({ etapa: 'separado', faltaSeparar: true, aviso: 'Falta separar: Areia (5).' })
    separar(b)
    expect(pedido(b).status).toBe('em_separacao')
    expect(ordens(b)).toHaveLength(3)
  })

  it('o item que faltava foi devolvido: o pedido fica separado sozinho', () => {
    const b = banco()
    criarSeparacaoDoPedido(b, pedido(b), chefe)
    pegar(ordens(b)[0])
    acao(b, String(ordens(b)[1].id), 'cancelar', { motivo: 'acabou' })
    const itens = [{ itemId: 'i2', codigo: 'ARE', descricao: 'Areia', quantidade: 5 }]
    ;(b.devolucoesVenda as Registro[]).push({ id: 'd1', pedidoId: 'p1', status: 'concluida', itens })
    ajustarSeparacaoAposDevolucao(b, pedido(b), itens, '1', chefe)
    expect(pedido(b).status).toBe('separado')
    expect(separacaoPendente(b, pedido(b))).toBe('')
  })

  it('cancelar a ordem que sobrou de um pedido cancelado não reabre o pedido', () => {
    const b = banco()
    criarSeparacaoDoPedido(b, pedido(b), chefe)
    pedido(b).status = 'cancelado'
    for (const r of ordens(b)) acao(b, String(r.id), 'cancelar', { motivo: 'pedido cancelado' })
    expect(pedido(b).status).toBe('cancelado')
  })

  it('ordem bloqueada segura o pedido', () => {
    const b = banco()
    criarSeparacaoDoPedido(b, pedido(b), chefe)
    pegar(ordens(b)[0])
    acao(b, String(ordens(b)[1].id), 'bloquear', { motivo: 'conferir' })
    expect(separacaoPendente(b, pedido(b))).toMatch(/bloqueada/)
    expect(() => separar(b)).toThrow(/bloqueada/)
  })

  it('venda antiga sem nenhuma ordem continua liberada; código trocado do produto não confunde a conta', () => {
    const b = banco()
    expect(separacaoPendente(b, pedido(b))).toBe('')
    criarSeparacaoDoPedido(b, pedido(b), chefe)
    ordens(b).forEach(pegar)
    ;(b.produtos as Registro[])[0].sku = 'CIM-NOVO'
    delete (pedido(b).itens as Registro[])[0].produtoId
    expect(itensPorSeparar(b, pedido(b))).toEqual([])
  })
})
