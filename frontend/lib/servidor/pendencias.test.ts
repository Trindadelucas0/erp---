import { describe, expect, it } from 'vitest'
import type { Banco } from '@/lib/servidor/banco-json'
import { calcularPendencias, pendenciasDaPessoa, resumirPendencias } from './pendencias'

const AGORA = new Date('2026-12-07T15:00:00')
const haHoras = (h: number) => new Date(AGORA.getTime() - h * 3_600_000).toISOString()

function banco(): Banco {
  return {
    contasAPagar: [
      { id: 'cp1', codigo: 'CP00001', status: 'aberto', vencimento: '2026-12-01', valorTotal: 100, pessoa: { nome: 'Fornecedor A' } },
      { id: 'cp2', codigo: 'CP00002', status: 'aberto', vencimento: '2027-03-01', valorTotal: 100, pessoa: { nome: 'Longe' } },
    ],
    contasAReceber: [],
    clientes: [{ id: 'c1', nome: 'Cliente Novo', statusAprovacao: 'pendente_aprovacao' }],
    pedidosVenda: [],
    pedidosCompra: [
      { id: 'pc1', numero: 7, status: 'enviado', fornecedorNome: 'Fornecedor A' },
      { id: 'pc2', numero: 8, status: 'aprovado', fornecedorNome: 'Fornecedor B' },
    ],
    recebimentosCompra: [
      { id: 'r1', numeroNota: '100', fornecedorNome: 'Fornecedor A', status: 'conferencia' },
      { id: 'r2', numeroNota: '101', fornecedorNome: 'Fornecedor B', status: 'divergente' },
      { id: 'r3', numeroNota: '102', fornecedorNome: 'Fornecedor C', status: 'concluido', pendenciaFornecedor: { aberta: true } },
      { id: 'r4', numeroNota: '103', fornecedorNome: 'Fornecedor D', status: 'concluido' },
    ],
    devolucoesVenda: [{ id: 'd1', numero: '3', clienteNome: 'Cliente X', status: 'solicitada' }],
    requisicoes: [
      { id: 'q1', tipoOperacao: 'armazenagem', status: 'disponivel', createdAt: haHoras(50) },
      { id: 'q2', tipoOperacao: 'armazenagem', status: 'disponivel', createdAt: haHoras(2) },
      { id: 'q3', tipoOperacao: 'armazenagem', status: 'concluida', createdAt: haHoras(90) },
    ],
    produtos: [
      { id: 'p1', nomeVenda: 'Cimento', enderecosEstoque: [{ endereco: 'A-01-01-01-01', tipo: 'picking', minimo: 10 }] },
      { id: 'p2', nomeVenda: 'Areia', enderecosEstoque: [{ endereco: 'A-01-02-01-01', tipo: 'picking', minimo: 10 }] },
    ],
    saldosEndereco: [{ id: 's1', produtoId: 'p1', endereco: 'A-01-01-01-01', quantidade: 3, contadoEm: AGORA.toISOString() }],
    enderecosWms: [],
    movimentosEstoque: [],
    notasFiscais: [
      { id: 'n1', numero: 55, status: 'gerada', destinatario: { nome: 'Cliente X' }, sefaz: { status: 'rejeitada', mensagem: 'NCM inválido' } },
      { id: 'n2', numero: 56, status: 'gerada', sefaz: { status: 'autorizada' } },
    ],
  } as unknown as Banco
}

describe('pendências por setor', () => {
  it('traz financeiro, vendas, compras, logística e fiscal', () => {
    const itens = calcularPendencias(banco(), AGORA)
    const tipos = itens.map((i) => i.tipo).sort()
    expect(tipos).toEqual(
      [
        'cliente_aprovacao',
        'conta_pagar_vencida',
        'devolucao_conferir',
        'guarda_parada',
        'nota_rejeitada',
        'pedido_aprovar',
        'pendencia_fornecedor',
        'picking_minimo',
        'recebimento_conferir',
        'recebimento_divergente',
      ].sort()
    )
    expect(resumirPendencias(itens).porSetor).toEqual({ financeiro: 1, vendas: 1, compras: 3, logistica: 4, fiscal: 1 })
    // O mais urgente vem primeiro.
    expect(itens[0].urgencia).toBe('vencido')
  })

  it('guarda parada conta só as ordens abertas há mais de um dia; picking sem saldo lançado não entra', () => {
    const itens = calcularPendencias(banco(), AGORA)
    expect(itens.find((i) => i.tipo === 'guarda_parada')).toMatchObject({ titulo: '1 ordem(ns) de guarda parada(s)', urgencia: 'vencido', href: '/guardar-mercadorias' })
    expect(itens.find((i) => i.tipo === 'picking_minimo')).toMatchObject({ titulo: '1 picking(s) abaixo do mínimo', urgencia: 'hoje' })
    expect(itens.find((i) => i.tipo === 'nota_rejeitada')?.descricao).toBe('NCM inválido')
  })

  it('cada pessoa vê só o das telas que tem; o administrador vê tudo', () => {
    const itens = calcularPendencias(banco(), AGORA)
    const logistica = pendenciasDaPessoa(itens, { ehAdmin: false, paginas: ['entrada-notas', 'contagens', 'guardar-mercadorias'] })
    expect(logistica.map((i) => i.tipo).sort()).toEqual(['guarda_parada', 'pendencia_fornecedor', 'recebimento_conferir', 'recebimento_divergente'])
    expect(pendenciasDaPessoa(itens, { ehAdmin: false, paginas: [] })).toEqual([])
    expect(pendenciasDaPessoa(itens, { ehAdmin: true, paginas: [] })).toHaveLength(itens.length)
    expect(pendenciasDaPessoa(itens, { ehAdmin: true, paginas: [] }, 'fiscal').map((i) => i.tipo)).toEqual(['nota_rejeitada'])
  })
})
