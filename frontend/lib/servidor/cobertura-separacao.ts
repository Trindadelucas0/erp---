/**
 * O que ainda falta separar de um pedido: o que precisa sair (vendido − devolvido) menos o que
 * as ordens de separação concluídas já pegaram. Ordem cancelada não cobre nada: o item dela
 * continua faltando até ser separado de novo ou devolvido.
 */
import { colecao, type Banco, type Registro } from '@/lib/servidor/banco-json'
import { itensQueSaem, produtoDoItem } from '@/lib/servidor/estoque'
import { arredQtd } from '@/lib/missoes-separacao'

/** Itens do pedido com a quantidade que falta separar (vazio = tudo separado). */
export function itensPorSeparar(banco: Banco, pedido: Registro): Record<string, unknown>[] {
  const ordens = colecao(banco, 'requisicoes')
    .filter((r) => r.tipoOperacao === 'separacao' && r.pedidoVendaId === pedido.id && r.status === 'concluida')
    .map((r) => ({ r, resta: Number(r.qtdExecutada) || 0 }))
  const faltam: Record<string, unknown>[] = []
  for (const item of itensQueSaem(banco, pedido)) {
    const produto = produtoDoItem(banco, item)
    let falta = Number(item.quantidade) || 0
    for (const o of ordens) {
      if (falta <= 1e-9) break
      if (o.resta <= 0) continue
      const mesmo =
        (!!produto && o.r.produtoId === produto.id) ||
        (!!item.produtoId && o.r.produtoId === item.produtoId) ||
        // Produto apagado ou com o código trocado: vale o código gravado na ordem.
        (!!item.codigo && o.r.produtoSku === item.codigo) ||
        (!produto && !item.codigo && !o.r.produtoId && o.r.produtoNome === (item.descricao ?? null))
      if (!mesmo) continue
      const usa = Math.min(falta, o.resta)
      o.resta = arredQtd(o.resta - usa)
      falta = arredQtd(falta - usa)
    }
    if (falta > 1e-9) faltam.push({ ...item, quantidade: falta })
  }
  return faltam
}

/** "Areia (5), Cimento (2)" para os avisos; '' quando não falta nada. */
export function textoPorSeparar(banco: Banco, pedido: Registro): string {
  return itensPorSeparar(banco, pedido)
    .map((i) => `${i.descricao ?? produtoDoItem(banco, i)?.nomeVenda ?? i.codigo ?? 'item'} (${(Number(i.quantidade) || 0).toLocaleString('pt-BR')})`)
    .join(', ')
}
