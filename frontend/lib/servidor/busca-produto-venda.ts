/**
 * Busca de produto do orçamento (GET /produtos/busca-venda).
 *
 * Um campo só: cada palavra digitada precisa aparecer no nome, no SKU, na marca ou no código
 * de barras (unidade e embalagens), em qualquer ordem e sem acento — "tubo sold fortlev" acha
 * "TUBO SOLDÁVEL 25MM" da marca Fortlev.
 *
 * Ordem: código exato (SKU ou código de barras) → nome que começa com uma das palavras →
 * todas as palavras no início de palavras → o resto; empate em ordem alfabética.
 *
 * Cada linha sai com o estoque disponível (físico − reservado − o que não pode ser vendido) e o preço
 * de venda (o promocional, se houver). Custo e margem nunca saem daqui.
 */
import { galpoes } from '@/lib/servidor/caminho-wms'
import { linhaDoProduto } from '@/lib/servidor/estoque-enderecos'
import { normalizarTermoBusca, tokensBusca } from '@/lib/normalizar-busca'
import { melhorPromocao, type Promocao } from '@/lib/vendas/promocoes'
import { colecao, type Banco, type Registro } from './banco-json'
import { disponiveisDosProdutos } from './estoque'
import { produtoForaDeVenda } from './itens-orcamento'

export const LIMITE_BUSCA_PRODUTO_VENDA = 50
const LIMITE_MARCAS = 12
/** Trecho só de números procura no código de barras a partir deste tamanho. */
const DIGITOS_MINIMOS_BARRAS = 3

export type ProdutoBuscaVenda = {
  id: string
  sku: string
  nomeVenda: string
  marca: string
  unidade: string
  /** Disponível para vender agora. */
  estoque: number
  /** Com mais de um galpão: quanto há em cada um, para avisar o cliente quando houver duas retiradas. */
  estoquePorGalpao: { nome: string; quantidade: number }[]
  /** Preço de venda (o promocional, quando há promoção); null = sem preço no cadastro. */
  preco: number | null
  /** Nome da promoção que deu o preço, ou ''. */
  promocao: string
  /** O que foi digitado é o SKU ou o código de barras deste produto. */
  codigoExato: boolean
}

export type MarcaEncontrada = { marca: string; total: number }

export type ResultadoBuscaVenda = {
  produtos: ProdutoBuscaVenda[]
  /** Quantos produtos a busca achou (a lista vem cortada no limite). */
  total: number
  /** Marcas dos produtos achados, com a contagem (antes do filtro de marca). */
  marcas: MarcaEncontrada[]
}

export type FiltroBuscaVenda = { q: string; marca?: string; comEstoque?: boolean; limite?: number }

const texto = (v: unknown) => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '').trim()
const soDigitos = (v: string) => v.replace(/\D/g, '')
const semPontos = (v: string) => v.replace(/\./g, '')
const semZeros = (v: string) => v.replace(/^0+(?=\d)/, '')

type Preparado = { nome: string; sku: string; marca: string; barras: string[] }

function preparar(p: Registro): Preparado {
  const embalagens = Array.isArray(p.embalagensMaster) ? (p.embalagensMaster as { codigoBarras?: unknown }[]) : []
  return {
    nome: normalizarTermoBusca(texto(p.nomeVenda)),
    sku: normalizarTermoBusca(texto(p.sku)),
    marca: normalizarTermoBusca(texto(p.marca)),
    barras: [texto(p.codigoBarras), ...embalagens.map((e) => texto(e?.codigoBarras))].map(soDigitos).filter(Boolean),
  }
}

function trechoBate(p: Preparado, trecho: string): boolean {
  if (p.nome.includes(trecho) || p.marca.includes(trecho) || p.sku.includes(trecho)) return true
  // "9.325" acha "9325" e "6500" acha "6.500K".
  const limpo = semPontos(trecho)
  if (limpo && (semPontos(p.nome).includes(limpo) || semPontos(p.sku).includes(limpo))) return true
  return /^\d+$/.test(trecho) && trecho.length >= DIGITOS_MINIMOS_BARRAS && p.barras.some((b) => b.includes(trecho))
}

function codigoExato(p: Preparado, trechos: string[]): boolean {
  if (trechos.length !== 1) return false
  const t = trechos[0]
  if (p.sku && (p.sku === t || semPontos(p.sku) === semPontos(t))) return true
  if (!/^\d+$/.test(t)) return false
  // SKU "000152" digitado como "152".
  return (/^\d+$/.test(p.sku) && semZeros(p.sku) === semZeros(t)) || p.barras.includes(t)
}

/** 0 código exato · 1 nome começa com uma das palavras · 2 todas no início de palavras · 3 o resto · null não bate. */
function nivel(p: Preparado, trechos: string[]): number | null {
  if (!trechos.every((t) => trechoBate(p, t))) return null
  if (codigoExato(p, trechos)) return 0
  if (trechos.some((t) => p.nome.startsWith(t))) return 1
  const palavras = `${p.nome} ${p.marca}`.split(/[^a-z0-9]+/).filter(Boolean)
  if (trechos.every((t) => palavras.some((palavra) => palavra.startsWith(t)))) return 2
  return 3
}

export function buscarProdutosParaVenda(banco: Banco, filtro: FiltroBuscaVenda, hoje: string): ResultadoBuscaVenda {
  const trechos = tokensBusca(filtro.q)
  if (!trechos.length) return { produtos: [], total: 0, marcas: [] }
  const limite = Math.min(Math.max(1, Math.floor(Number(filtro.limite) || LIMITE_BUSCA_PRODUTO_VENDA)), LIMITE_BUSCA_PRODUTO_VENDA)

  let achados: { produto: Registro; nivel: number; nome: string; marca: string }[] = []
  for (const produto of colecao(banco, 'produtos')) {
    // Desativado ou bloqueado para venda não aparece para vender.
    if (produtoForaDeVenda(produto)) continue
    const p = preparar(produto)
    const n = nivel(p, trechos)
    if (n !== null) achados.push({ produto, nivel: n, nome: p.nome, marca: p.marca })
  }

  const disponiveis = disponiveisDosProdutos(banco, achados.map((a) => String(a.produto.id)))
  const estoqueDe = (a: { produto: Registro }) => disponiveis.get(String(a.produto.id)) ?? 0
  if (filtro.comEstoque) achados = achados.filter((a) => estoqueDe(a) > 0)

  // Marcas do que foi achado (o filtro de marca não mexe na contagem: é ele que escolhe entre elas).
  const porMarca = new Map<string, MarcaEncontrada>()
  for (const a of achados) {
    if (!a.marca) continue
    const atual = porMarca.get(a.marca)
    if (atual) atual.total += 1
    else porMarca.set(a.marca, { marca: texto(a.produto.marca), total: 1 })
  }
  const marcas = [...porMarca.values()].sort((a, b) => b.total - a.total || a.marca.localeCompare(b.marca, 'pt-BR')).slice(0, LIMITE_MARCAS)

  const marcaEscolhida = normalizarTermoBusca(filtro.marca ?? '')
  if (marcaEscolhida) achados = achados.filter((a) => a.marca === marcaEscolhida)

  achados.sort((a, b) => a.nivel - b.nivel || a.nome.localeCompare(b.nome, 'pt-BR') || texto(a.produto.sku).localeCompare(texto(b.produto.sku)))

  const promocoes = colecao(banco, 'promocoes') as unknown as Promocao[]
  // Com um galpão só (o caso comum), a busca não gasta tempo montando o estoque por galpão.
  const variosGalpoes = galpoes(banco).length > 1
  const produtos = achados.slice(0, limite).map((a): ProdutoBuscaVenda => {
    const id = String(a.produto.id)
    const precoVenda = a.produto.precoVenda != null && Number.isFinite(Number(a.produto.precoVenda)) ? Number(a.produto.precoVenda) : null
    const promocao = precoVenda != null ? melhorPromocao(promocoes, id, precoVenda, hoje) : null
    return {
      id,
      sku: texto(a.produto.sku),
      nomeVenda: texto(a.produto.nomeVenda),
      marca: texto(a.produto.marca),
      unidade: texto(a.produto.unidade) || 'UN',
      estoque: estoqueDe(a),
      estoquePorGalpao: variosGalpoes ? linhaDoProduto(banco, a.produto).porGalpao.filter((g) => g.quantidade > 0).map((g) => ({ nome: g.nome, quantidade: g.quantidade })) : [],
      preco: promocao ? promocao.preco : precoVenda,
      promocao: promocao ? promocao.promocao.nome : '',
      codigoExato: a.nivel === 0,
    }
  })
  return { produtos, total: achados.length, marcas }
}
