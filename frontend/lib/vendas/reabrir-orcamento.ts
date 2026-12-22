/**
 * Reabrir a negociação de um orçamento (vencido ou perdido): o vendedor não escolhe a data.
 * A nova validade é a padrão (Configurações › Vendas › Parametrização: "Validade padrão do
 * orçamento") contada de hoje, e os preços são conferidos com o cadastro atual (promoção
 * vigente ou preço de venda): o que mudou é atualizado no orçamento.
 */

import { precoNaCondicao } from '@/lib/financeiro/condicoes-pagamento'

export type ItemParaReabrir = {
  produtoId?: string | null
  descricao?: string
  codigo?: string
  quantidade?: number
  precoUnitario?: number
  percentualDesconto?: number
  valorSt?: number
}

export type AlteracaoPreco = { descricao: string; de: number; para: number }

const arred = (v: number) => Math.round(v * 100) / 100

/** Data (AAAA-MM-DD) daqui a `dias` dias, a partir de `hoje` (AAAA-MM-DD). */
export function validadeAPartirDeHoje(hoje: string, dias: number): string {
  const [a, m, d] = hoje.split('-').map(Number)
  const data = new Date(Date.UTC(a, m - 1, d + Math.max(1, Math.floor(dias) || 1)))
  return data.toISOString().slice(0, 10)
}

/**
 * Confere o preço de cada item com o preço atual do produto. `precoAtual` devolve null quando
 * não dá para saber (produto removido, item avulso): aí o item fica como está.
 */
export function atualizarPrecosDoOrcamento<T extends ItemParaReabrir>(
  itens: readonly T[],
  precoAtual: (produtoId: string) => number | null
): { itens: T[]; alteracoes: AlteracaoPreco[] } {
  const alteracoes: AlteracaoPreco[] = []
  const novos = itens.map((item) => {
    if (!item.produtoId) return item
    const atual = precoAtual(item.produtoId)
    if (atual == null || !Number.isFinite(atual)) return item
    const de = arred(Number(item.precoUnitario) || 0)
    const para = arred(atual)
    if (de === para) return item
    alteracoes.push({ descricao: item.descricao || item.codigo || 'Produto', de, para })
    // O preço voltou a ser o do cadastro: não há mais diferença para a tabela (lib/descontos).
    const { precoTabela: _tabela, ...resto } = item as T & { precoTabela?: unknown }
    return { ...(resto as unknown as T), precoUnitario: para }
  })
  return { itens: novos, alteracoes }
}

/** Total do orçamento (mesma conta do salvar): itens com desconto e ST − desconto + frete + despesas. */
export function totalDoOrcamento(o: {
  itens?: readonly ItemParaReabrir[] | null
  descontoTotal?: unknown
  valorFrete?: unknown
  outrasDespesas?: unknown
  ajusteCondicaoPercentual?: unknown
}): number {
  const produtos = (o.itens ?? []).reduce((soma, item) => {
    const qtd = Number(item.quantidade) || 0
    // Acréscimo/desconto da condição de pagamento embutido no preço unitário.
    const preco = precoNaCondicao(item.precoUnitario, o.ajusteCondicaoPercentual)
    const desconto = Number(item.percentualDesconto) || 0
    return soma + Math.round(qtd * preco * (1 - desconto / 100) * 100) / 100
  }, 0)
  const st = (o.itens ?? []).reduce((soma, item) => soma + (Number(item.valorSt) || 0), 0)
  return arred(produtos + st -(Number(o.descontoTotal) || 0) + (Number(o.valorFrete) || 0) + (Number(o.outrasDespesas) || 0))
}

const moeda = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })

/** Texto das alterações, ex.: "Martelo: R$ 39,90 → R$ 42,00; Furadeira: R$ 289,90 → R$ 279,90". */
export function descreverAlteracoes(alteracoes: readonly AlteracaoPreco[]): string {
  return alteracoes.map((a) => `${a.descricao}: ${moeda(a.de)} → ${moeda(a.para)}`).join('; ')
}
