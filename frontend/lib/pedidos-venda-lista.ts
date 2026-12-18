/**
 * Lista de Pedidos de venda: só entram pedidos que já foram recebidos (pagos).
 *   - "recebidos": pagos e em andamento ou entregues;
 *   - "cancelados": desfeitos DEPOIS do recebimento (devolução inteira, retirada vencida ou cancelamento com pagamento).
 * Pedido aguardando pagamento, ou cancelado sem nunca ter sido pago, não aparece (fica em Orçamentos / Receber pagamento).
 */
import { etapaDoPedido } from '@/lib/logistica'

export type GrupoPedidoNaLista = 'recebidos' | 'cancelados'

export const ROTULO_GRUPO_PEDIDO: Record<GrupoPedidoNaLista, string> = { recebidos: 'Recebidos', cancelados: 'Cancelados' }

export function grupoDoPedidoNaLista(pedido: Record<string, unknown>): GrupoPedidoNaLista | null {
  const etapa = etapaDoPedido(pedido)
  if (etapa === 'aguardando_pagamento') return null
  if (etapa === 'devolvido') return 'cancelados'
  if (etapa === 'cancelado') return pedido.pagamento ? 'cancelados' : null
  return 'recebidos'
}