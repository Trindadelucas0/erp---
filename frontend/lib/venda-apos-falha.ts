/**
 * O que aconteceu com a venda quando o POST do recebimento falhou.
 *
 * Com cartão aprovado no TEF, a tela precisa decidir entre desfazer a transação (venda não
 * gravada) e confirmá-la (venda gravada). Uma recusa do servidor (4xx) é certeza de que nada
 * foi gravado. Já resposta perdida, queda de rede ou erro 5xx podem acontecer DEPOIS de a venda
 * ser gravada: desfazer o cartão aí deixaria a venda paga sem o dinheiro. Nesses casos a tela
 * pergunta ao servidor se o orçamento já consta como recebido.
 */
export type SituacaoDaVenda = 'recusada' | 'gravada' | 'incerta'

/** O servidor respondeu recusando (4xx): nada foi gravado. */
export function servidorRecusou(falha: unknown): boolean {
  const status = Number((falha as { response?: { status?: unknown } } | null)?.response?.status)
  return status >= 400 && status < 500
}

/**
 * `consultarJaRecebido` lê o orçamento no servidor e diz se ele já consta como recebido.
 * Se nem a consulta responder, a situação é incerta: a tela não desfaz nem confirma o cartão.
 */
export async function situacaoDaVendaAposFalha(falha: unknown, consultarJaRecebido: () => Promise<boolean>): Promise<SituacaoDaVenda> {
  if (servidorRecusou(falha)) return 'recusada'
  try {
    return (await consultarJaRecebido()) ? 'gravada' : 'recusada'
  } catch {
    return 'incerta'
  }
}

export const AVISO_VENDA_GRAVADA_SEM_RESPOSTA =
  'Pagamento recebido. A resposta do servidor não chegou, mas a venda foi gravada: confira o pedido na lista antes de liberar o cliente.'

export const AVISO_VENDA_INCERTA =
  'O servidor não respondeu e não foi possível confirmar se a venda foi gravada. O cartão NÃO foi desfeito. Confira se este orçamento aparece como recebido: se não aparecer, estorne a transação no sistema do TEF.'
