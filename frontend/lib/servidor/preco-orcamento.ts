/**
 * Conferência dos valores do orçamento no servidor: a tela não deixa digitar valor negativo nem
 * mudar o preço do cadastro, mas quem grava é a API.
 */
import { melhorPromocao, type Promocao } from '@/lib/vendas/promocoes'
import { colecao, type Banco, type Registro } from '@/lib/servidor/banco-json'

type Item = Record<string, unknown>

const vazio = (v: unknown) => v === null || v === undefined || v === ''
const invalido = (v: unknown) => !vazio(v) && !(Number(v) >= 0 && Number.isFinite(Number(v)))

const CAMPOS_DO_TOTAL: [string, string][] = [
  ['descontoTotal', 'O desconto'],
  ['valorFrete', 'O frete'],
  ['outrasDespesas', 'O campo Outras despesas'],
  ['creditoUsado', 'O crédito usado'],
]

const CAMPOS_DO_ITEM: [string, string][] = [
  ['quantidade', 'a quantidade'],
  ['precoUnitario', 'o preço'],
  ['valorSt', 'o valor de ST'],
  ['percentualDesconto', 'o desconto'],
]

/** Valor que não existe numa venda (negativo ou desconto acima de 100%): a frase da recusa, ou ''. */
export function valorInvalidoDoOrcamento(corpo: Record<string, unknown>): string {
  for (const [campo, rotulo] of CAMPOS_DO_TOTAL) if (invalido(corpo[campo])) return `${rotulo} não pode ser negativo.`
  const itens = Array.isArray(corpo.itens) ? (corpo.itens as Item[]) : []
  for (const item of itens) {
    if (!item || typeof item !== 'object') return 'Um dos itens do orçamento está inválido.'
    const nome = String(item.descricao || item.codigo || 'Item')
    for (const [campo, rotulo] of CAMPOS_DO_ITEM) if (invalido(item[campo])) return `${nome}: ${rotulo} não pode ser negativo.`
    if (Number(item.percentualDesconto) > 100) return `${nome}: o desconto não pode passar de 100%.`
  }
  return ''
}

/**
 * Guarda em `precoTabela` o preço do cadastro (ou da promoção vigente) do item que entra por menos do
 * que ele: a diferença conta como desconto (lib/descontos). O que vier do corpo em `precoTabela` não vale.
 *
 * Item que já estava no orçamento e não baixou de preço fica como estava: orçamento feito antes de um
 * aumento de preço continua valendo pelo preço combinado.
 */
export function marcarPrecoDeTabela(banco: Banco, orcamento: Registro, itensAntes: unknown, hoje: string): void {
  if (!Array.isArray(orcamento.itens)) return
  const produtos = colecao(banco, 'produtos')
  const promocoes = colecao(banco, 'promocoes') as unknown as Promocao[]
  const anteriores = Array.isArray(itensAntes) ? (itensAntes as Item[]) : []
  orcamento.itens = (orcamento.itens as Item[]).map((item) => {
    const { precoTabela: _doCorpo, ...resto } = item
    const produto = produtos.find((p) => (item.produtoId ? p.id === item.produtoId : !!item.codigo && p.sku === item.codigo))
    if (!produto) return resto
    const preco = Number(item.precoUnitario) || 0
    const antes = anteriores.find(
      (a) => (a.produtoId ? a.produtoId === produto.id : a.codigo === produto.sku) && preco >= (Number(a.precoUnitario) || 0) - 0.005
    )
    if (antes) return Number(antes.precoTabela) > preco + 0.005 ? { ...resto, precoTabela: antes.precoTabela } : resto
    const doCadastro = Number(produto.precoVenda) || 0
    const vigente = melhorPromocao(promocoes, String(produto.id), doCadastro, hoje)?.preco ?? doCadastro
    return vigente > preco + 0.005 ? { ...resto, precoTabela: vigente } : resto
  })
}
