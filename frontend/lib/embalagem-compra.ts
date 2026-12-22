/**
 * Conversão entre a embalagem do fornecedor (caixa, fardo) e a unidade de estoque do produto.
 *
 * O pedido de compra é feito em embalagens (10 CX a R$ 120); o estoque, a contagem, o custo e a
 * sugestão de compras são em unidades (120 UN a R$ 10). Antes de comparar ou somar um com o
 * outro, converta com o fator da linha.
 */

export type FornecedorDoProduto = {
  fornecedorPessoaId?: unknown
  codigoFornecedor?: unknown
  unidadeEntrada?: unknown
  /** Quantas unidades de estoque há em uma embalagem deste fornecedor. */
  multiplicadorEntrada?: unknown
  /** De quantas em quantas embalagens o fornecedor vende. */
  multiploEntrada?: unknown
}

// object: aceita o registro do banco (campos livres) e o produto tipado da tela.
export type ProdutoComFornecedores = object
type CamposDoProduto = { unidade?: unknown; fornecedores?: unknown }
const unidadeDe = (produto: ProdutoComFornecedores | null | undefined) => normalizarUnidade((produto as CamposDoProduto | null | undefined)?.unidade) || 'UN'

const positivo = (v: unknown): number | null => {
  const n = typeof v === 'number' ? v : Number(String(v ?? '').replace(',', '.'))
  return Number.isFinite(n) && n > 0 ? n : null
}

const SINONIMOS_DE_UNIDADE: Record<string, string> = {
  UN: 'UN', UND: 'UN', UNI: 'UN', UNID: 'UN', UNIDADE: 'UN', PC: 'UN', PCA: 'UN', PECA: 'UN', PCS: 'UN',
  CX: 'CX', CXA: 'CX', CAIXA: 'CX',
  SC: 'SC', SAC: 'SC', SACO: 'SC',
  M: 'M', MT: 'M', MTS: 'M', METRO: 'M',
  KG: 'KG', KGS: 'KG', QUILO: 'KG',
  L: 'L', LT: 'L', LITRO: 'L',
}

/** "und", "UNID" e "PÇ" são a mesma unidade; o que não se conhece fica como veio, em maiúsculas. */
export function normalizarUnidade(v: unknown): string {
  const limpa = String(v ?? '')
    .normalize('NFD')
    .replace(/[^A-Za-z0-9]/g, '')
    .toUpperCase()
  return SINONIMOS_DE_UNIDADE[limpa] ?? limpa
}

export function vinculoDoFornecedor(produto: ProdutoComFornecedores | null | undefined, fornecedorId: unknown): FornecedorDoProduto | undefined {
  const fornecedores = (produto as CamposDoProduto | null | undefined)?.fornecedores
  if (!fornecedorId || !Array.isArray(fornecedores)) return undefined
  return (fornecedores as FornecedorDoProduto[]).find((f) => f.fornecedorPessoaId === fornecedorId)
}

/** Unidades de estoque em uma embalagem, pelo cadastro do fornecedor no produto; sem cadastro, 1. */
export function unidadesPorEmbalagem(produto: ProdutoComFornecedores | null | undefined, fornecedorId: unknown): number {
  return positivo(vinculoDoFornecedor(produto, fornecedorId)?.multiplicadorEntrada) ?? 1
}

/** Texto gravado na descrição dos pedidos criados pela Sugestão de compras. */
export const DESCRICAO_PEDIDO_DA_SUGESTAO = 'Gerado pela sugestão de compras'

/**
 * Quantas unidades de estoque vale uma unidade da linha do pedido de compra. O pedido novo guarda
 * o fator na linha (mudar o cadastro depois não muda o pedido). Pedido antigo, sem o campo, usa o
 * cadastro do fornecedor, como a tela sempre mostrou; a exceção é o que a sugestão de compras
 * gerou, que saía em unidades de venda.
 */
export function fatorDaLinha(
  linha: object,
  produto: ProdutoComFornecedores | null | undefined,
  fornecedorId: unknown,
  descricaoDoPedido?: unknown
): number {
  const { itensPorEmbalagem, unidade } = linha as { itensPorEmbalagem?: unknown; unidade?: unknown }
  const gravado = positivo(itensPorEmbalagem)
  if (gravado) return gravado
  const emUnidadeDeVenda = (normalizarUnidade(unidade) || 'UN') === unidadeDe(produto)
  if (emUnidadeDeVenda && descricaoDoPedido === DESCRICAO_PEDIDO_DA_SUGESTAO) return 1
  return unidadesPorEmbalagem(produto, fornecedorId)
}

export type ConversaoDaNota = {
  fator: number
  /** A nota usa outra unidade e o cadastro não diz a conversão: alguém precisa informar. */
  confirmar: boolean
}

/** Quantas unidades de estoque vale 1 unidade da nota, pelo cadastro do fornecedor no produto. */
export function conversaoDaNota(produto: ProdutoComFornecedores | null | undefined, fornecedorId: unknown, unidadeDaNota: unknown): ConversaoDaNota {
  const daNota = normalizarUnidade(unidadeDaNota)
  if (!daNota || daNota === unidadeDe(produto)) return { fator: 1, confirmar: false }
  const vinculo = vinculoDoFornecedor(produto, fornecedorId)
  const cadastrado = positivo(vinculo?.multiplicadorEntrada)
  if (cadastrado && normalizarUnidade(vinculo?.unidadeEntrada) === daNota) return { fator: cadastrado, confirmar: false }
  // Conversão cadastrada para outra unidade serve de sugestão, não de certeza.
  return { fator: cadastrado ?? 1, confirmar: true }
}
