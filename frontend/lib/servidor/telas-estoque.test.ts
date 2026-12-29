import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Banco, Registro } from '@/lib/servidor/banco-json'
import { tratarEstoqueEnderecos, type LinhaSaldoProduto, type ParaResolver } from './estoque-enderecos'
import { tratarWms, type MapaDoDeposito } from './wms'
import { tratarOperacoesWms, type LinhaCiclico } from './wms-operacoes'

/** O que as abas Onde está, Endereços e Inventário pedem ao servidor. */
const memoria = vi.hoisted(() => ({ banco: {} as Record<string, unknown> }))
vi.mock('@/lib/servidor/banco-json', async (original) => ({
  ...(await original<typeof import('@/lib/servidor/banco-json')>()),
  lerBanco: async () => memoria.banco,
  alterarBanco: async (f: (b: unknown) => unknown) => f(memoria.banco),
}))

const b = () => memoria.banco as unknown as Banco
const USUARIO = { id: 'u', nome: 'Pessoa Teste' } as Registro
const agora = new Date()
const dias = (n: number) => new Date(agora.getTime() - n * 86_400_000).toISOString()
const no = (id: string, nivel: string, codigo: string, parentId: string | null) => ({ id, nivel, codigo, nome: codigo, parentId, status: 'ativo' })
const pos = (codigo: string, extra: Record<string, unknown> = {}) => ({ id: `e${codigo}`, nivelId: 'n', codigo, codigoCompleto: `A-01-01-01-${codigo}`, status: 'ativo', ...extra })
const area = (qual: string, sigla: string) => ({ id: sigla, localId: 'd', area: qual, codigo: sigla, codigoCompleto: `A-${sigla}`, status: 'ativo' })
const produto = (id: string, nome: string, estoque: number, extra: Record<string, unknown> = {}) => ({ id, sku: id.toUpperCase(), nomeVenda: nome, unidade: 'UN', estoque, enderecosEstoque: [], ...extra })
const saldo = (produtoId: string, codigo: string, quantidade: number, contadoEm: string | null = agora.toISOString()) => ({ id: `${produtoId}${codigo}`, produtoId, endereco: codigo.startsWith('A-') ? codigo : `A-01-01-01-${codigo}`, quantidade, contadoEm })

beforeEach(() => {
  memoria.banco = {
    estruturaWms: [no('d', 'departamento', 'A', null), no('r', 'rua', '01', 'd'), no('pr', 'predio', '01', 'r'), no('n', 'nivel', '01', 'pr')],
    enderecosWms: [pos('01'), pos('02'), pos('03'), pos('04', { status: 'bloqueado' }), area('recebimento', 'REC'), area('expedicao', 'EXP'), area('avaria', 'AVA')],
    produtos: [
      produto('tinta', 'Tinta branca', 52, { codigoBarras: '7891000000011', enderecosEstoque: [{ endereco: 'A-01-01-01-01', minimo: 10, maximo: 30 }] }),
      produto('cabo', 'Cabo flexível', 20),
      produto('fita', 'Fita isolante', 8),
      produto('cola', 'Cola', 0),
    ],
    saldosEndereco: [saldo('tinta', '01', 2), saldo('tinta', '02', 50), saldo('cabo', '03', 15, dias(400))],
    requisicoes: [],
    movimentosEndereco: [],
    ajustesInventario: [],
    pedidosVenda: [],
  }
})
type Lista = { linhas: LinhaSaldoProduto[]; total: number; contagens: Record<string, number>; venda?: { qtdDisponivel: number } }
const pedir = <T,>(caminho = '', busca = '') => tratarEstoqueEnderecos(b(), 'GET', ['estoque-enderecos', ...(caminho ? [caminho] : [])], new URLSearchParams(busca), {}, USUARIO)!.corpo as T
const nomes = (l: Lista) => l.linhas.map((x) => x.produtoId).sort()

describe('lista da aba Onde está', () => {
  it('conta cada filtro sobre a mesma busca e devolve só as linhas do filtro escolhido', () => {
    expect(pedir<Lista>().contagens).toEqual({ todos: 4, abaixo: 1, 'sem-lugar': 1, contagem: 0, 'sem-controle': 1 })
    expect(nomes(pedir<Lista>('', 'filtro=abaixo'))).toEqual(['tinta'])
    expect(nomes(pedir<Lista>('', 'filtro=sem-lugar'))).toEqual(['cabo'])
    expect(nomes(pedir<Lista>('', 'filtro=sem-controle'))).toEqual(['fita'])
    expect(pedir<Lista>('', 'filtro=nao-existe').total).toBe(4)
  })

  it('o limite corta as linhas e mantém o total', () => {
    const l = pedir<Lista>('', 'limite=1')
    expect([l.linhas.length, l.total]).toEqual([1, 4])
  })

  it('acha pelo código de barras e pelo endereço', () => {
    expect(nomes(pedir<Lista>('', 'q=7891000000011'))).toEqual(['tinta'])
    expect(nomes(pedir<Lista>('', 'q=A-01-01-01-03'))).toEqual(['cabo'])
  })

  it('com um produto só, traz também quanto está livre para vender', () => {
    const l = pedir<Lista>('', 'produtoId=tinta')
    expect([nomes(l), l.venda?.qtdDisponivel]).toEqual([['tinta'], 52])
    expect(pedir<Lista>().venda).toBeUndefined()
  })
})

describe('faixa Para resolver e reposição', () => {
  it('reposição já criada deixa de ser pendência, e aparece no lugar e no mapa', async () => {
    expect(pedir<ParaResolver>('para-resolver')).toMatchObject({ semLugar: 1, abaixoDoMinimo: 1, contagensVencidas: 1, decisoes: 0 })
    const outra = tratarOperacoesWms(b(), 'POST', 'repor', new URLSearchParams(), { produtoId: 'cabo' }, USUARIO)!
    expect((outra.corpo as { requisicoes: Registro[] }).requisicoes).toEqual([])
    const feita = tratarOperacoesWms(b(), 'POST', 'repor', new URLSearchParams(), { produtoId: 'tinta' }, USUARIO)!
    const [r] = (feita.corpo as { requisicoes: Registro[] }).requisicoes
    expect(r).toMatchObject({ produtoNome: 'Tinta branca', destinoCodigo: 'A-01-01-01-01' })
    expect(pedir<ParaResolver>('para-resolver').abaixoDoMinimo).toBe(0)
    const picking = pedir<Lista>('', 'produtoId=tinta').linhas[0].enderecos.find((e) => e.tipo === 'picking')!
    expect(picking.reposicaoAberta).toBe(r.numero)
    const mapa = (await tratarWms('GET', ['estrutura-wms', 'mapa'], new URLSearchParams(), {}))!.corpo as MapaDoDeposito
    expect(mapa.posicoes[0].produtos[0]).toMatchObject({ produtoId: 'tinta', quantidade: 2, tipo: 'picking', minimo: 10, reposicaoAberta: r.numero })
  })
})

describe('mapa do depósito', () => {
  const mapa = async () => (await tratarWms('GET', ['estrutura-wms', 'mapa'], new URLSearchParams(), {}))!.corpo as MapaDoDeposito

  it('mostra o picking vazio, esconde o resto zerado e conta os produtos das áreas', async () => {
    b().saldosEndereco = [saldo('tinta', '01', 0), saldo('cabo', '02', 0), saldo('cabo', '03', 4), saldo('fita', 'A-AVA', 1)]
    const m = await mapa()
    expect(m.posicoes.map((p) => [p.codigo, p.produtos.map((x) => [x.produtoId, x.quantidade, x.tipo])])).toEqual([
      ['01', [['tinta', 0, 'picking']]],
      ['02', []],
      ['03', [['cabo', 4, 'pulmao']]],
      ['04', []],
    ])
    expect(m.areas).toContainEqual({ id: 'AVA', produtos: 1 })
  })

  it('separa a posição bloqueada da que está dentro de uma rua bloqueada', async () => {
    ;(b().estruturaWms as Registro[])[1].status = 'bloqueado'
    expect((await mapa()).posicoes.map((p) => [p.status, p.bloqueadoPorCima])).toEqual([['ativo', true], ['ativo', true], ['ativo', true], ['bloqueado', false]])
  })
})

describe('contagens do Inventário', () => {
  type Ciclico = { plano: LinhaCiclico[]; total: number; resumo: Record<string, number> }
  const ciclico = (busca: string) => tratarOperacoesWms(b(), 'GET', 'inventario-ciclico', new URLSearchParams(busca), {}, USUARIO)!.corpo as Ciclico

  it('separa vencidas de em contagem, com quem está contando', () => {
    expect(ciclico('situacao=vencidas').plano.map((l) => l.endereco)).toEqual(['A-01-01-01-03'])
    b().requisicoes = [{ id: 'q', numero: 9, tipoOperacao: 'inventario', status: 'em_execucao', produtoId: 'cabo', origemCodigo: 'A-01-01-01-03', responsavelNome: 'Caio Teste' }]
    expect(ciclico('situacao=vencidas').total).toBe(0)
    expect(ciclico('situacao=contando').plano).toMatchObject([{ contagemAberta: true, contando: true, responsavelNome: 'Caio Teste' }])
    expect(ciclico('situacao=contando').resumo).toMatchObject({ vencidos: 0, emContagem: 1 })
  })

  it('o limite corta o plano e mantém o total', () => {
    const r = ciclico('limite=1')
    expect([r.plano.length, r.total]).toEqual([1, 3])
  })
})
