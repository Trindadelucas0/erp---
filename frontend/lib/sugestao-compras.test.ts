import { describe, expect, it } from 'vitest'
import {
  FILTROS_PADRAO,
  arredondarCompra,
  calcularProduto,
  curvaAbc,
  diasUteisDoMes,
  ordenarItens,
  ultimosMesesFechados,
  validarFiltros,
  type EntradaProduto,
  type TipoSugestao,
} from './sugestao-compras'

const dias = { doMes: 20, corridos: 10 }
const base: EntradaProduto = {
  vendasPorMes: { '2026-09': 40, '2026-10': 60, '2026-11': 50, '2026-12': 30 },
  disponivel: 10,
  aReceber: 0,
  estoqueMinimo: 30,
  estoqueMaximo: 80,
  diasEntrega: 5,
  multiploCompra: 1,
  permiteFracionado: false,
}
const MESES = ['2026-11', '2026-10', '2026-09']
const filtros = (tipoSugestao: TipoSugestao = 'media', extra: Partial<typeof FILTROS_PADRAO> = {}) => ({
  ...FILTROS_PADRAO,
  tipoSugestao,
  diasSeguranca: 5,
  diasCicloCompra: 10,
  percentualCrescimento: 0,
  ...extra,
})

describe('calendário', () => {
  it('dias úteis de dezembro/2026 (seg a sex)', () => {
    const d = diasUteisDoMes(new Date(2026, 11, 1))
    expect(d.doMes).toBe(23)
    expect(d.corridos).toBe(1)
    expect(d.restantes).toBe(22)
  })
  it('últimos meses fechados', () => {
    expect(ultimosMesesFechados(new Date(2026, 11, 1), 3)).toEqual(['2026-11', '2026-10', '2026-09'])
    expect(ultimosMesesFechados(new Date(2026, 0, 15), 2)).toEqual(['2025-12', '2025-11'])
  })
})

describe('cálculo da sugestão', () => {
  it('média de saídas: média 50/mês → 2,5/dia útil × 20 dias = 50; projetado 10 → compra 40', () => {
    const c = calcularProduto(base, filtros(), MESES, dias, null)
    expect(c.mediaMensal).toBe(50)
    expect(c.demandaDiaria).toBe(2.5)
    expect(c.necessidade).toBe(50)
    expect(c.sugestao).toBe(40)
    expect(c.coberturaDias).toBe(4)
  })
  it('crescimento de 20% aumenta a necessidade', () => {
    expect(calcularProduto(base, filtros('media', { percentualCrescimento: 20 }), MESES, dias, null).sugestao).toBe(50)
  })
  it('a receber desconta da compra', () => {
    expect(calcularProduto({ ...base, aReceber: 25 }, filtros(), MESES, dias, null).sugestao).toBe(15)
  })
  it('mês atual entra projetado pelos dias úteis', () => {
    // 30 vendidos em 10 de 20 dias úteis → 60 projetados; média (50+60+40+... ) = (50+60+40+60)/4 = 52,5
    expect(calcularProduto(base, filtros(), MESES, dias, '2026-12').mediaMensal).toBe(52.5)
  })
  it('tipos com mínimo e máximo', () => {
    expect(calcularProduto(base, filtros('minimo'), MESES, dias, null).sugestao).toBe(20)
    expect(calcularProduto(base, filtros('maximo'), MESES, dias, null).sugestao).toBe(70)
    expect(calcularProduto(base, filtros('media_ou_maximo_menor'), MESES, dias, null).sugestao).toBe(40)
    expect(calcularProduto(base, filtros('media_ou_maximo_maior'), MESES, dias, null).sugestao).toBe(70)
    expect(calcularProduto({ ...base, estoqueMinimo: 70 }, filtros('media_ou_minimo_maior'), MESES, dias, null).sugestao).toBe(60)
  })
  it('máximo só se estiver no mínimo ou abaixo', () => {
    expect(calcularProduto(base, filtros('maximo_se_abaixo_minimo'), MESES, dias, null).sugestao).toBe(70)
    expect(calcularProduto({ ...base, disponivel: 40 }, filtros('maximo_se_abaixo_minimo'), MESES, dias, null).sugestao).toBe(0)
  })
  it('sem mínimo no cadastro, o tipo "mínimo" não sugere', () => {
    const c = calcularProduto({ ...base, estoqueMinimo: null }, filtros('minimo'), MESES, dias, null)
    expect(c.sugestao).toBe(0)
    expect(c.motivo).toMatch(/Sem estoque mínimo/)
  })
  it('ruptura: sem disponível e com venda', () => {
    expect(calcularProduto({ ...base, disponivel: 0 }, filtros(), MESES, dias, null).ruptura).toBe(true)
  })
})

describe('arredondamento e curva', () => {
  it('arredonda para cima no múltiplo de compra', () => {
    expect(arredondarCompra(40, 12, false)).toBe(48)
    expect(arredondarCompra(0.2, 1, false)).toBe(1)
    expect(arredondarCompra(2.25, 0.5, true)).toBe(2.5)
    expect(arredondarCompra(-3, 1, false)).toBe(0)
  })
  it('curva ABCD pelo faturamento (o item que cruza 80% ainda é A; D = não vendeu)', () => {
    // acumulado antes de cada um: a 0%, b 70%, c 90%, d 96%
    const c = curvaAbc({ a: 700, b: 200, c: 60, d: 40, e: 0, f: -5 })
    expect(c).toEqual({ a: 'A', b: 'A', c: 'B', d: 'C', e: 'D', f: 'D' })
  })
  it('ordenação dentro do grupo', () => {
    const item = (nome: string, sku: string, codigoOriginal: string, curva: 'A' | 'B' | 'C' | 'D', valorSugestao: number, grupo = 'G') => ({ nome, sku, codigoOriginal, curva, valorSugestao, grupo, ruptura: false })
    const itens = [item('Martelo', '000003', 'F-300', 'C', 50), item('Alicate', '000010', '', 'A', 10), item('Broca', '000002', 'F-100', 'D', 90), item('Zarcão', '000001', 'F-200', 'B', 0, 'A-grupo')]
    const nomes = (o: Parameters<typeof ordenarItens>[1]) => ordenarItens(itens, o).map((i) => i.nome)
    expect(nomes('nome')).toEqual(['Zarcão', 'Alicate', 'Broca', 'Martelo'])
    expect(nomes('curva')).toEqual(['Zarcão', 'Alicate', 'Martelo', 'Broca'])
    expect(nomes('valor')).toEqual(['Zarcão', 'Broca', 'Martelo', 'Alicate'])
    expect(nomes('codigo_original')).toEqual(['Zarcão', 'Broca', 'Martelo', 'Alicate'])
    expect(nomes('codigo_produto')).toEqual(['Zarcão', 'Broca', 'Martelo', 'Alicate'])
  })
  it('valida os filtros', () => {
    expect(validarFiltros({ ...FILTROS_PADRAO, diasCicloCompra: 0 })).toMatch(/ciclo/)
    expect(validarFiltros({ ...FILTROS_PADRAO, selecaoMeses: 'manuais', mesesManuais: [] })).toMatch(/mês/)
    expect(validarFiltros(FILTROS_PADRAO)).toBe('')
  })
})
