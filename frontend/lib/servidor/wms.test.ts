import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Banco, Registro } from '@/lib/servidor/banco-json'
import { saldosDoProduto } from './estoque'
import { alocarSeparacao, saldoNoEndereco } from './estoque-enderecos'
import { tratarWms } from './wms'

// Banco em memória no lugar do arquivo.
const memoria = vi.hoisted(() => ({ banco: {} as Record<string, unknown> }))
vi.mock('@/lib/servidor/banco-json', async (original) => ({
  ...(await original<typeof import('@/lib/servidor/banco-json')>()),
  lerBanco: async () => memoria.banco,
  alterarBanco: async (f: (b: unknown) => unknown) => f(memoria.banco),
}))

const b = () => memoria.banco as unknown as Banco
const no = (id: string, nivel: string, codigo: string, parentId: string | null) => ({ id, nivel, codigo, nome: codigo, parentId, sequencia: 1, status: 'ativo' })
const ap = (id: string, codigo: string, extra: Record<string, unknown> = {}) => ({ id, nivelId: 'n', codigo, codigoCompleto: `14-7-1-0-${codigo}`, status: 'ativo', sequencia: 1, ...extra })
const saldo = (endereco: string, quantidade: number, extra: Record<string, unknown> = {}) => ({ id: `s-${endereco}`, produtoId: 'p1', endereco, quantidade, ...extra })

beforeEach(() => {
  memoria.banco = {
    estruturaWms: [no('d', 'departamento', '14', null), no('r', 'rua', '7', 'd'), no('pr', 'predio', '1', 'r'), no('n', 'nivel', '0', 'pr')],
    enderecosWms: [ap('a1', '101'), ap('a2', '102'), ap('av', '900', { tipoEndereco: 'avaria' })],
    produtos: [{ id: 'p1', sku: 'CIM', nomeVenda: 'Cimento', estoque: 10, enderecosEstoque: [] }],
    saldosEndereco: [saldo('14-7-1-0-101', 6), saldo('14-7-1-0-900', 4)],
    requisicoes: [],
    ajustesInventario: [],
  }
})
const chamar = (metodo: string, caminho: string[], corpo: Record<string, unknown> = {}) => tratarWms(metodo, caminho, new URLSearchParams(), corpo)

describe('excluir endereço em uso (item 17)', () => {
  it('recusa excluir endereço (ou a rua dele) com saldo; a avaria não volta à venda', async () => {
    await expect(chamar('DELETE', ['enderecos-wms', 'av'])).rejects.toThrow(/900 tem 4 de Cimento/)
    await expect(chamar('DELETE', ['estrutura-wms', 'r'])).rejects.toThrow(/tem 6 de Cimento/)
    expect(saldosDoProduto(b(), 'p1').qtdDisponivel).toBe(6)
  })

  it('recusa com requisição aberta (mesmo bloqueada) para o endereço; encerrada não impede', async () => {
    b().requisicoes = [{ id: 'q1', numero: 3, tipoOperacao: 'armazenagem', status: 'bloqueada', destinoCodigo: '14-7-1-0-102' }]
    await expect(chamar('DELETE', ['enderecos-wms', 'a2'])).rejects.toThrow(/requisição nº 3/)
    ;(b().requisicoes as Registro[])[0].status = 'concluida'
    await chamar('DELETE', ['enderecos-wms', 'a2'])
    expect((b().enderecosWms as Registro[]).map((a) => a.id)).toEqual(['a1', 'av'])
  })

  it('endereço vazio sai com o saldo zerado dele', async () => {
    ;(b().saldosEndereco as Registro[]).push(saldo('14-7-1-0-102', 0))
    await chamar('DELETE', ['enderecos-wms', 'a2'])
    expect((b().saldosEndereco as Registro[]).map((s) => s.quantidade)).toEqual([6, 4])
  })
})

describe('renomear ou mover endereço (item 17)', () => {
  it('trocar o código da rua leva o saldo, as ordens abertas e a diferença de inventário', async () => {
    b().requisicoes = [
      { id: 'q1', tipoOperacao: 'reposicao', status: 'disponivel', origemCodigo: '14-7-1-0-102', destinoCodigo: '14-7-1-0-101' },
      { id: 'q2', tipoOperacao: 'reposicao', status: 'concluida', origemCodigo: '14-7-1-0-102', destinoCodigo: '14-7-1-0-101' },
    ]
    b().ajustesInventario = [{ id: 'j1', status: 'pendente', produtoId: 'p1', endereco: '14-7-1-0-101' }]
    await chamar('PUT', ['estrutura-wms', 'r'], { codigo: '8' })
    expect(saldoNoEndereco(b(), 'p1', '14-8-1-0-101')).toBe(6)
    expect(alocarSeparacao(b(), (b().produtos as Registro[])[0], 3)[0].endereco).toBe('14-8-1-0-101')
    expect(saldosDoProduto(b(), 'p1').qtdDisponivel).toBe(6)
    const [aberta, concluida] = b().requisicoes as Registro[]
    expect([aberta.origemCodigo, aberta.destinoCodigo]).toEqual(['14-8-1-0-102', '14-8-1-0-101'])
    expect(concluida.origemCodigo).toBe('14-7-1-0-102')
    expect((b().ajustesInventario as Registro[])[0].endereco).toBe('14-8-1-0-101')
  })

  it('renomear a área de avaria mantém o avariado fora da venda', async () => {
    await chamar('PUT', ['enderecos-wms', 'av'], { codigo: '901' })
    expect(saldosDoProduto(b(), 'p1').qtdDisponivel).toBe(6)
  })

  it('já existe saldo solto no código novo: soma num registro só', async () => {
    ;(b().saldosEndereco as Registro[]).push(saldo('14-7-1-0-103', 2, { bloqueadoAteContagem: true }))
    await chamar('PUT', ['enderecos-wms', 'a1'], { codigo: '103' })
    const lista = (b().saldosEndereco as Registro[]).filter((s) => s.endereco === '14-7-1-0-103')
    expect(lista).toHaveLength(1)
    expect(lista[0]).toMatchObject({ quantidade: 8, bloqueadoAteContagem: true })
  })
})
