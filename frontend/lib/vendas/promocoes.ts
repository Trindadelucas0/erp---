/**
 * Promoções (Configurações › Vendas › Promoções): preço especial de produtos num período.
 * No orçamento, ao incluir um produto em promoção vigente, o preço já entra promocional.
 */

export type Promocao = {
  id: string
  nome: string
  ativo: boolean
  inicio: string
  fim: string
  /** percentual: desconto sobre o preço de venda; preco_fixo: preço promocional. */
  tipo: 'percentual' | 'preco_fixo'
  valor: number
  produtoIds: string[]
  observacoes: string
}

export const PROMOCAO_VAZIA: Omit<Promocao, 'id'> = {
  nome: '',
  ativo: true,
  inicio: '',
  fim: '',
  tipo: 'percentual',
  valor: 10,
  produtoIds: [],
  observacoes: '',
}

export type ProdutoPreco = { id: string; nome: string; precoVenda: number; precoCusto: number }

const arred = (v: number) => Math.round(v * 100) / 100

export function precoNaPromocao(p: Pick<Promocao, 'tipo' | 'valor'>, precoVenda: number): number {
  return p.tipo === 'percentual' ? arred(precoVenda * (1 - p.valor / 100)) : arred(p.valor)
}

/** Erros que impedem salvar a promoção (o preço nunca pode ficar abaixo do custo). */
export function validarPromocao(p: Omit<Promocao, 'id'>, produtos: ProdutoPreco[]): string {
  if (!p.nome.trim()) return 'Dê um nome à promoção.'
  if (!/^\d{4}-\d{2}-\d{2}$/.test(p.inicio) || !/^\d{4}-\d{2}-\d{2}$/.test(p.fim)) return 'Informe o início e o fim.'
  if (p.fim < p.inicio) return 'O fim não pode ser antes do início.'
  if (!p.produtoIds.length) return 'Escolha pelo menos um produto.'
  if (p.tipo === 'percentual' && (!(p.valor > 0) || p.valor >= 100)) return 'O desconto precisa ficar entre 0 e 100%.'
  if (p.tipo === 'preco_fixo' && !(p.valor > 0)) return 'Informe o preço promocional.'
  const abaixo: string[] = []
  for (const id of p.produtoIds) {
    const produto = produtos.find((x) => x.id === id)
    if (!produto) return 'Produto não encontrado.'
    const preco = precoNaPromocao(p, produto.precoVenda)
    if (p.tipo === 'preco_fixo' && preco >= produto.precoVenda) return `${produto.nome}: o preço promocional precisa ser menor que o de venda.`
    if (produto.precoCusto > 0 && preco < produto.precoCusto) abaixo.push(`${produto.nome} (R$ ${preco.toFixed(2)} < custo R$ ${produto.precoCusto.toFixed(2)})`)
  }
  if (abaixo.length) return `Preço promocional abaixo do custo: ${abaixo.join('; ')}.`
  return ''
}

export function promocaoVigente(p: Promocao, data: string): boolean {
  return p.ativo && p.inicio <= data && data <= p.fim
}

export type SituacaoPromocao = 'vigente' | 'agendada' | 'encerrada' | 'desativada'

export function situacaoPromocao(p: Promocao, hoje: string): SituacaoPromocao {
  if (!p.ativo) return 'desativada'
  if (hoje < p.inicio) return 'agendada'
  if (hoje > p.fim) return 'encerrada'
  return 'vigente'
}

/**
 * Menor preço entre as promoções vigentes para o produto (ou null). Promoção de preço fixo que
 * ficou igual ou acima do preço de venda (o cadastro baixou depois) não vale: encareceria o produto.
 */
export function melhorPromocao(promocoes: Promocao[], produtoId: string, precoVenda: number, data: string): { promocao: Promocao; preco: number } | null {
  let melhor: { promocao: Promocao; preco: number } | null = null
  for (const p of promocoes) {
    if (!promocaoVigente(p, data) || !p.produtoIds.includes(produtoId)) continue
    const preco = precoNaPromocao(p, precoVenda)
    if (precoVenda > 0 && preco >= precoVenda) continue
    if (!melhor || preco < melhor.preco) melhor = { promocao: p, preco }
  }
  return melhor
}
