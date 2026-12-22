/**
 * Itens do orçamento conferidos no servidor: preço de hoje, produto que saiu de venda, item sem
 * quantidade e a cópia dos itens de um pedido já feito (POST /orcamentos/:id/copiar-pedido).
 */
import { hojeBrasilia } from '@/lib/data-brasilia'
import { linhaDoProduto } from '@/lib/orcamento-layout'
import { colecao, novoId, type Banco, type Registro } from '@/lib/servidor/banco-json'
import { melhorPromocao, type Promocao } from '@/lib/vendas/promocoes'

type Item = Record<string, unknown>

const itensDe = (r: Registro) => (Array.isArray(r.itens) ? (r.itens as Item[]) : [])

/** Produto do cadastro de um item: pelo id ou, no item sem id, pelo código (SKU). */
function produtoDoItem(banco: Banco, item: Item): Registro | undefined {
  const produtos = colecao(banco, 'produtos')
  return item.produtoId ? produtos.find((p) => p.id === item.produtoId) : item.codigo ? produtos.find((p) => p.sku === item.codigo) : undefined
}

/** Por que o produto não pode ser vendido ('' = pode). */
export function produtoForaDeVenda(produto: Registro): '' | 'desativado' | 'bloqueado para venda' {
  if (produto.ativo === false) return 'desativado'
  return produto.bloqueadoVenda === true ? 'bloqueado para venda' : ''
}

/** Preço de venda de hoje (promoção vigente ou cadastro); null = produto removido ou sem preço. */
export function precoAtualDeVenda(banco: Banco, produtoId: string, dia = hojeBrasilia()): number | null {
  const preco = Number(colecao(banco, 'produtos').find((p) => p.id === produtoId)?.precoVenda)
  if (!(preco > 0)) return null
  return melhorPromocao(colecao(banco, 'promocoes') as unknown as Promocao[], produtoId, preco, dia)?.preco ?? preco
}

/**
 * O que impede vender os itens: produto desativado ou bloqueado para venda e item sem quantidade.
 * Vale na hora de vender; abrir e editar um orçamento antigo com esses itens continua possível.
 */
export function erroItensForaDeVenda(banco: Banco, orcamento: Registro): string | null {
  const fora: string[] = []
  const semQuantidade: string[] = []
  itensDe(orcamento).forEach((item, i) => {
    if (!item.produtoId && !item.codigo && !item.descricao) return
    const nome = `${item.descricao || item.codigo || 'Produto'} (linha ${i + 1})`
    const produto = produtoDoItem(banco, item)
    const motivo = produto ? produtoForaDeVenda(produto) : ''
    if (motivo) fora.push(`${nome}: ${motivo}`)
    if (!(Number(item.quantidade) > 0)) semQuantidade.push(nome)
  })
  if (fora.length) return `Produto que não pode ser vendido: ${fora.join('; ')}. Tire o item do orçamento ou libere o produto no cadastro.`
  if (semQuantidade.length) return `Item sem quantidade: ${semQuantidade.join('; ')}. Informe a quantidade ou tire o item do orçamento.`
  return null
}

/**
 * Acrescenta ao orçamento os itens de um pedido de venda, com a quantidade do pedido e o preço de
 * hoje, sem o desconto da venda antiga. Fica de fora (e é avisado) o produto que já está no
 * orçamento, o que saiu de venda e o que não existe mais no cadastro.
 */
export function copiarItensDoPedido(banco: Banco, orcamento: Registro, pedido: Registro): { aviso: string } | { erro: string } {
  const jaNoOrcamento = itensDe(orcamento) as { produtoId?: string | null; descricao?: string }[]
  const novos: Item[] = []
  const repetidos: string[] = []
  const recusados: string[] = []
  for (const item of itensDe(pedido)) {
    const quantidade = Number(item.quantidade) || 0
    if (quantidade <= 0) continue
    const nome = String(item.descricao || item.codigo || 'Produto')
    const produto = produtoDoItem(banco, item)
    if (!produto) {
      recusados.push(`${nome} (não está mais no cadastro)`)
      continue
    }
    const id = String(produto.id)
    const motivo = produtoForaDeVenda(produto)
    if (motivo) {
      recusados.push(`${nome} (${motivo})`)
      continue
    }
    if (linhaDoProduto(jaNoOrcamento, id)) {
      repetidos.push(nome)
      continue
    }
    // O pedido pode ter o produto em mais de uma linha; no orçamento é uma linha só.
    const mesmo = novos.find((n) => n.produtoId === id)
    if (mesmo) {
      mesmo.quantidade = Math.round((Number(mesmo.quantidade) + quantidade) * 1000) / 1000
      continue
    }
    novos.push({
      id: novoId(),
      produtoId: id,
      codigo: String(produto.sku ?? ''),
      descricao: String(produto.nomeVenda ?? nome),
      marca: String(produto.marca ?? ''),
      ncm: String(produto.ncm ?? ''),
      quantidade,
      unidade: String(produto.unidade ?? 'UN'),
      precoUnitario: precoAtualDeVenda(banco, id) ?? 0,
      percentualDesconto: 0,
      valorSt: 0,
      multiploVenda: Number(produto.multiploVenda ?? 1),
      permiteVendaFracionada: Boolean(produto.permiteVendaFracionada),
    })
  }
  const deFora =
    (repetidos.length ? ` Já estavam no orçamento e não entraram de novo: ${repetidos.join(', ')}.` : '') +
    (recusados.length ? ` Não entraram: ${recusados.join(', ')}.` : '')
  if (!novos.length) return { erro: `Nenhum item do pedido nº ${pedido.numero} foi copiado.${deFora || ' O pedido não tem itens.'}` }
  orcamento.itens = [...itensDe(orcamento), ...novos]
  return {
    aviso: `${novos.length} ${novos.length === 1 ? 'item copiado' : 'itens copiados'} do pedido nº ${pedido.numero}, com os preços de hoje e sem o desconto daquela venda. Confira preços e quantidades.${deFora}`,
  }
}