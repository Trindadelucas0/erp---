/**
 * Produtos similares: o cadastro guarda só os ids (`similaresIds`); a tela precisa do nome, do código e
 * da miniatura de cada um. Produto antigo pode ter a lista pronta em `similares`. Similar já excluído sai.
 */
import { colecao, type Banco, type Registro } from './banco-json'

export function comSimilares(banco: Banco, produto: Registro): Registro {
  const antigos = Array.isArray(produto.similares) ? (produto.similares as { id?: unknown }[]).map((s) => s?.id) : []
  const ids = (Array.isArray(produto.similaresIds) ? (produto.similaresIds as unknown[]) : antigos).map(String)
  if (!ids.length) return { ...produto, similares: [] }
  const porId = new Map(colecao(banco, 'produtos').map((p) => [String(p.id), p]))
  const similares = ids.flatMap((id) => {
    const p = porId.get(id)
    return p ? [{ id, nomeVenda: p.nomeVenda ?? '', sku: p.sku ?? null, urlFotoMiniatura: p.urlFotoMiniatura ?? null }] : []
  })
  return { ...produto, similares }
}
