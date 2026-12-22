/** Filtros da lista de pedidos de compra que não são igualdade simples de campo (nomes que a tela manda). */
import { dataLocalDe } from '@/lib/missoes-separacao'
import type { Registro } from './banco-json'

export const FILTROS_DE_PEDIDO_COMPRA = ['fornecedorId', 'statuses', 'dataInicio', 'dataFim']

export function filtrarPedidosCompra(lista: Registro[], params: URLSearchParams): Registro[] {
  const texto = (chave: string) => (params.get(chave) ?? '').trim()
  const fornecedorId = texto('fornecedorId')
  const statuses = texto('statuses').split(',').map((s) => s.trim()).filter(Boolean)
  const de = texto('dataInicio')
  const ate = texto('dataFim')
  return lista.filter((p) => {
    if (fornecedorId && String(p.fornecedorPessoaId ?? '') !== fornecedorId) return false
    if (statuses.length && !statuses.includes(String(p.status ?? 'rascunho'))) return false
    if (!de && !ate) return true
    // Dia do pedido no horário daqui, o mesmo que a coluna Data mostra.
    const dia = dataLocalDe(p.createdAt as string)
    return !!dia && (!de || dia >= de) && (!ate || dia <= ate)
  })
}
