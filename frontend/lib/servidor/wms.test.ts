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
const ap = (id: string, codigo: string, extra: Record<string, unknown> = {}) => ({ id, nivelId: 'n', codigo, codigoCompleto: `A-07-01-01-${codigo}`, status: 'ativo', sequencia: 1, ...extra })
const area = (id: string, qual: string, sigla: string) => ({ id, localId: 'd', area: qual, codigo: sigla, codigoCompleto: `A-${sigla}`, status: 'ativo' })
const saldo = (endereco: string, quantidade: number, extra: Record<string, unknown> = {}) => ({ id: `s-${endereco}`, produtoId: 'p1', endereco, quantidade, ...extra })
const enderecos = () => b().enderecosWms as Registro[]
const codigos = () => enderecos().map((a) => a.codigoCompleto)

beforeEach(() => {
  memoria.banco = {
    estruturaWms: [no('d', 'departamento', 'A', null), no('r', 'rua', '07', 'd'), no('pr', 'predio', '01', 'r'), no('n', 'nivel', '01', 'pr')],
    enderecosWms: [ap('a1', '01'), ap('a2', '02'), area('rec', 'recebimento', 'REC'), area('exp', 'expedicao', 'EXP'), area('av', 'avaria', 'AVA')],
    produtos: [{ id: 'p1', sku: 'CIM', nomeVenda: 'Cimento', estoque: 10, enderecosEstoque: [] }],
    saldosEndereco: [saldo('A-07-01-01-01', 6), saldo('A-AVA', 4)],
    requisicoes: [],
    ajustesInventario: [],
  }
})
const chamar = (metodo: string, caminho: string[], corpo: Record<string, unknown> = {}) => tratarWms(metodo, caminho, new URLSearchParams(), corpo)

describe('excluir endereço em uso (item 17)', () => {
  it('recusa excluir posição (ou a rua dela) com saldo; a avaria não volta à venda', async () => {
    await expect(chamar('DELETE', ['enderecos-wms', 'a1'])).rejects.toThrow(/A-07-01-01-01 tem 6 de Cimento/)
    await expect(chamar('DELETE', ['estrutura-wms', 'r'])).rejects.toThrow(/tem 6 de Cimento/)
    expect(saldosDoProduto(b(), 'p1').qtdDisponivel).toBe(6)
  })

  it('recusa com requisição aberta (mesmo bloqueada) para o endereço; encerrada não impede', async () => {
    b().requisicoes = [{ id: 'q1', numero: 3, tipoOperacao: 'armazenagem', status: 'bloqueada', destinoCodigo: 'A-07-01-01-02' }]
    await expect(chamar('DELETE', ['enderecos-wms', 'a2'])).rejects.toThrow(/requisição nº 3/)
    ;(b().requisicoes as Registro[])[0].status = 'concluida'
    await chamar('DELETE', ['enderecos-wms', 'a2'])
    expect(enderecos().map((a) => a.id)).toEqual(['a1', 'rec', 'exp', 'av'])
  })

  it('endereço vazio sai com o saldo zerado dele', async () => {
    ;(b().saldosEndereco as Registro[]).push(saldo('A-07-01-01-02', 0))
    await chamar('DELETE', ['enderecos-wms', 'a2'])
    expect((b().saldosEndereco as Registro[]).map((s) => s.quantidade)).toEqual([6, 4])
  })

  it('posição que é picking de um produto não é excluída', async () => {
    ;(b().produtos as Registro[])[0].enderecosEstoque = [{ endereco: 'A-07-01-01-02' }]
    await expect(chamar('DELETE', ['enderecos-wms', 'a2'])).rejects.toThrow(/é o picking de Cimento/)
  })
})

describe('renomear ou mover endereço (item 17)', () => {
  it('trocar o código da rua leva o saldo, o picking, as ordens abertas e a diferença de inventário', async () => {
    ;(b().produtos as Registro[])[0].enderecosEstoque = [{ endereco: 'A-07-01-01-01', minimo: 2, maximo: 8 }]
    b().requisicoes = [
      { id: 'q1', tipoOperacao: 'reposicao', status: 'disponivel', origemCodigo: 'A-07-01-01-02', destinoCodigo: 'A-07-01-01-01' },
      { id: 'q2', tipoOperacao: 'reposicao', status: 'concluida', origemCodigo: 'A-07-01-01-02', destinoCodigo: 'A-07-01-01-01' },
    ]
    b().ajustesInventario = [{ id: 'j1', status: 'pendente', produtoId: 'p1', endereco: 'A-07-01-01-01' }]
    await chamar('PUT', ['estrutura-wms', 'r'], { codigo: '8' })
    expect(saldoNoEndereco(b(), 'p1', 'A-08-01-01-01')).toBe(6)
    expect(alocarSeparacao(b(), (b().produtos as Registro[])[0], 3)[0].endereco).toBe('A-08-01-01-01')
    expect(((b().produtos as Registro[])[0].enderecosEstoque as Registro[])[0].endereco).toBe('A-08-01-01-01')
    expect(saldosDoProduto(b(), 'p1').qtdDisponivel).toBe(6)
    const [aberta, concluida] = b().requisicoes as Registro[]
    expect([aberta.origemCodigo, aberta.destinoCodigo]).toEqual(['A-08-01-01-02', 'A-08-01-01-01'])
    expect(concluida.origemCodigo).toBe('A-07-01-01-02')
    expect((b().ajustesInventario as Registro[])[0].endereco).toBe('A-08-01-01-01')
  })

  it('trocar a letra do local leva junto as áreas e o que está nelas', async () => {
    b().requisicoes = [{ id: 'q1', tipoOperacao: 'separacao', status: 'concluida', produtoId: 'p1', origemCodigo: 'A-07-01-01-01', expedicaoCodigo: 'A-EXP', baixaEndereco: 1 }]
    b().saidasAvaria = [{ id: 's1', status: 'pendente', produtoId: 'p1', endereco: 'A-AVA', quantidade: 1 }]
    await chamar('PUT', ['estrutura-wms', 'd'], { codigo: 'b' })
    expect(codigos()).toEqual(['B-07-01-01-01', 'B-07-01-01-02', 'B-REC', 'B-EXP', 'B-AVA'])
    expect(saldoNoEndereco(b(), 'p1', 'B-AVA')).toBe(4)
    expect((b().requisicoes as Registro[])[0].expedicaoCodigo).toBe('B-EXP')
    expect((b().saidasAvaria as Registro[])[0].endereco).toBe('B-AVA')
    expect(saldosDoProduto(b(), 'p1').qtdDisponivel).toBe(6)
  })

  it('já existe saldo solto no código novo: soma num registro só', async () => {
    ;(b().saldosEndereco as Registro[]).push(saldo('A-07-01-01-03', 2, { bloqueadoAteContagem: true }))
    await chamar('PUT', ['enderecos-wms', 'a1'], { codigo: '3' })
    const lista = (b().saldosEndereco as Registro[]).filter((s) => s.endereco === 'A-07-01-01-03')
    expect(lista).toHaveLength(1)
    expect(lista[0]).toMatchObject({ quantidade: 8, bloqueadoAteContagem: true })
  })
})

describe('código novo e áreas prontas do local', () => {
  it('local novo já nasce com recebimento, expedição e avaria', async () => {
    await chamar('POST', ['estrutura-wms'], { codigo: 'b', nome: 'Galpão 2' })
    expect(codigos().filter((c) => String(c).startsWith('B-'))).toEqual(['B-REC', 'B-EXP', 'B-AVA'])
  })

  it('cadastro em lote monta o código no formato novo e cria o local com as áreas', async () => {
    const r = (await chamar('POST', ['estrutura-wms', 'gerar'], { departamentoCodigo: 'c', ruas: '1-2', predios: '5', niveis: '1', apartamentos: '1-2' }))!
    expect(r.corpo).toMatchObject({ criados: 4, codigos: ['C-01-05-01-01', 'C-01-05-01-02', 'C-02-05-01-01', 'C-02-05-01-02'] })
    expect(codigos().filter((c) => String(c).startsWith('C-'))).toEqual(['C-REC', 'C-EXP', 'C-AVA', 'C-01-05-01-01', 'C-01-05-01-02', 'C-02-05-01-01', 'C-02-05-01-02'])
  })

  it('local vizinho pode usar as áreas de outro; com mercadoria nas áreas a troca é recusada', async () => {
    await chamar('POST', ['estrutura-wms'], { codigo: 'B', usaAreasDe: 'd' })
    expect(codigos().some((c) => String(c).startsWith('B-'))).toBe(false)
    const novo = (b().estruturaWms as Registro[]).find((n) => n.codigo === 'B')!
    // O local A tem 4 na avaria: não dá para ele abrir mão das áreas; e quem empresta não pode ser excluído.
    await expect(chamar('PUT', ['estrutura-wms', 'd'], { usaAreasDe: novo.id })).rejects.toThrow(/já usa as áreas de outro/)
    await expect(chamar('DELETE', ['estrutura-wms', 'd'])).rejects.toThrow(/usa as áreas deste/)
    // Voltando a ter as próprias, as três áreas aparecem.
    await chamar('PUT', ['estrutura-wms', String(novo.id)], { usaAreasDe: '' })
    expect(codigos().filter((c) => String(c).startsWith('B-'))).toEqual(['B-REC', 'B-EXP', 'B-AVA'])
    await expect(chamar('PUT', ['estrutura-wms', 'd'], { usaAreasDe: novo.id })).rejects.toThrow(/A-AVA tem 4 de Cimento/)
  })

  it('a área faz parte do local: não é excluída nem muda de código; a vaga da expedição entra e sai', async () => {
    await expect(chamar('DELETE', ['enderecos-wms', 'rec'])).rejects.toThrow(/faz parte do local/)
    await chamar('PUT', ['enderecos-wms', 'rec'], { codigo: '99', status: 'bloqueado' })
    expect(enderecos().find((a) => a.id === 'rec')).toMatchObject({ codigoCompleto: 'A-REC', status: 'bloqueado' })
    const r = (await chamar('POST', ['enderecos-wms'], { localId: 'd', vaga: '1', nome: 'Balcão' }))!
    const vaga = (r.corpo as { endereco: Registro }).endereco
    expect(vaga).toMatchObject({ codigoCompleto: 'A-EXP-01', area: 'expedicao', vaga: '01', nome: 'Balcão' })
    await expect(chamar('POST', ['enderecos-wms'], { localId: 'd', vaga: '01' })).rejects.toThrow(/já existe/)
    await expect(chamar('POST', ['enderecos-wms'], { localId: 'd', vaga: 'x' })).rejects.toThrow(/de 1 a 99/)
    await chamar('DELETE', ['enderecos-wms', String(vaga.id)])
    expect(codigos()).not.toContain('A-EXP-01')
  })

  it('situação é só em uso ou bloqueado; o limite de peso fica no nível', async () => {
    await expect(chamar('PUT', ['enderecos-wms', 'a1'], { status: 'inativo' })).rejects.toThrow(/Situação inválida/)
    await chamar('PUT', ['estrutura-wms', 'n'], { capacidadePesoKg: '1.200,5' })
    expect((b().estruturaWms as Registro[]).find((n) => n.id === 'n')!.capacidadePesoKg).toBe(1200.5)
    await expect(chamar('PUT', ['estrutura-wms', 'n'], { capacidadePesoKg: 'muito' })).rejects.toThrow(/Limite de peso/)
  })
})

describe('bloqueio vale para tudo o que fica abaixo', () => {
  it('bloquear a rua tira da venda e da separação o que está nas posições dela', async () => {
    await chamar('PUT', ['estrutura-wms', 'r'], { status: 'bloqueado' })
    expect(saldosDoProduto(b(), 'p1').qtdDisponivel).toBe(0)
    expect(alocarSeparacao(b(), (b().produtos as Registro[])[0], 3)).toEqual([{ endereco: null, quantidade: 3, semSaldo: true }])
    const lista = ((await chamar('GET', ['enderecos-wms']))!.corpo as { enderecos: Registro[] }).enderecos
    expect(lista.find((a) => a.id === 'a1')).toMatchObject({ status: 'ativo', bloqueadoPorCima: true })
    // As áreas do local não ficam na rua: seguem em uso.
    expect(lista.find((a) => a.id === 'rec')).toMatchObject({ bloqueadoPorCima: false })
    await chamar('PUT', ['estrutura-wms', 'r'], { status: 'ativo' })
    expect(saldosDoProduto(b(), 'p1').qtdDisponivel).toBe(6)
  })

  it('bloquear o local bloqueia também as áreas dele', async () => {
    await chamar('PUT', ['estrutura-wms', 'd'], { status: 'bloqueado' })
    const arvore = ((await chamar('GET', ['estrutura-wms']))!.corpo as { arvore: Registro[] }).arvore
    expect((arvore[0].areas as Registro[]).every((a) => a.bloqueadoPorCima)).toBe(true)
    expect((arvore[0].filhos as Registro[])[0]).toMatchObject({ bloqueadoPorCima: true })
  })
})
