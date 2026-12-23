/**
 * Pedido fechado pelo vendedor e não pago no caixa (Parâmetros de vendas › "horas que o
 * pedido espera o pagamento"): passado o prazo, contado da hora em que o pedido foi fechado,
 * ele volta sozinho a orçamento.
 *
 *  - o pedido fica cancelado (com o motivo) e deixa de reservar estoque;
 *  - as contas a receber em aberto dele são canceladas;
 *  - o orçamento volta a "em aberto", sem pedido, para o vendedor fechar de novo.
 *
 * Pedido que já recebeu qualquer valor não volta sozinho: alguém precisa decidir.
 */
import { esperaDePagamentoVencida, normalizarParametrosVendas } from '@/lib/entrega-agendada'
import { etapaDoPedido } from '@/lib/logistica'
import { colecao, type Banco, type Registro } from '@/lib/servidor/banco-json'
import { linkEmAbertoDoOrcamento } from '@/lib/servidor/link-cartao'
import { espelharNasPartes } from '@/lib/servidor/partes-pedido'
import { pixEmAbertoDoOrcamento } from '@/lib/servidor/pix-cobranca'

const agora = () => new Date().toISOString()

/** O pedido já recebeu algum valor (no caixa ou por baixa do título)? */
export function recebeuAlgo(banco: Banco, pedido: Registro): boolean {
  if (pedido.pagamento) return true
  return colecao(banco, 'contasAReceber').some(
    (c) => c.origem === 'pedido_venda' && c.origemId === pedido.id && ((Number(c.valorPagoPrincipal) || 0) > 0 || c.status === 'pago' || c.status === 'parcial')
  )
}

/**
 * Orçamento que voltou do caixa pelo prazo de pagamento e ainda não foi fechado de novo: é do
 * vendedor. Sai da lista do caixa e o caixa não recebe até o vendedor fechar outra vez.
 */
export function voltouDoCaixaPorPrazo(orcamento: Registro): boolean {
  return (orcamento.status ?? 'em_aberto') === 'em_aberto' && !!orcamento.voltouDoRecebimento
}

/**
 * Por que o orçamento não tem o que receber ('' = tem): sem itens ou com total zerado. Orçamento
 * assim é rascunho do vendedor: não aparece no caixa, não fecha pedido e não recebe pagamento.
 */
export function semValorParaReceber(orcamento: Registro): string {
  const itens = Array.isArray(orcamento.itens) ? orcamento.itens.length : 0
  if (!itens) return `O orçamento nº ${orcamento.numero} não tem itens. Inclua os produtos antes de fechar ou receber.`
  if (!((Number(orcamento.total) || 0) > 0)) return `O orçamento nº ${orcamento.numero} está com o total zerado. Confira os itens antes de fechar ou receber.`
  return ''
}

/**
 * O cliente tem na mão um Pix ou link de cartão deste pedido que ainda vale, ou já pagou e o
 * recebimento não foi concluído. Voltar o pedido agora deixaria o dinheiro no banco sem venda.
 */
function temCobrancaComOCliente(banco: Banco, pedido: Registro): boolean {
  const orcamentoId = String(pedido.orcamentoId ?? '')
  return !!orcamentoId && !!(pixEmAbertoDoOrcamento(banco, orcamentoId) || linkEmAbertoDoOrcamento(banco, orcamentoId))
}

/**
 * Pedidos fechados, sem nenhum recebimento, com o prazo de espera vencido. Com Pix ou link em
 * aberto (ou pago e não concluído) o pedido espera: volta quando a cobrança vencer ou for cancelada.
 */
export function pedidosComEsperaVencida(banco: Banco, agora: Date): Registro[] {
  const horas = normalizarParametrosVendas(banco.parametrosVendas).horasEsperaPagamento
  if (!horas) return []
  return colecao(banco, 'pedidosVenda').filter(
    (p) => etapaDoPedido(p) === 'aguardando_pagamento' && esperaDePagamentoVencida(p, horas, agora) && !recebeuAlgo(banco, p) && !temCobrancaComOCliente(banco, p)
  )
}

/** Volta um pedido não pago a orçamento. Devolve false se o pedido já recebeu algo. */
export function voltarPedidoParaOrcamento(banco: Banco, pedido: Registro, motivo: string, por = 'Sistema (prazo de pagamento)'): boolean {
  if (etapaDoPedido(pedido) !== 'aguardando_pagamento' || recebeuAlgo(banco, pedido)) return false
  const em = agora()
  for (const c of colecao(banco, 'contasAReceber')) {
    if (c.origem !== 'pedido_venda' || c.origemId !== pedido.id) continue
    if (c.status !== 'aberto') continue
    c.status = 'cancelado'
    c.saldoDevedor = 0
    c.observacao = `${c.observacao ?? ''} Cancelada: ${motivo}`.trim()
    c.updatedAt = em
  }
  pedido.status = 'cancelado'
  pedido.cancelamento = { em, por, motivo, voltouParaOrcamento: true }
  pedido.updatedAt = em
  // Pedido com mais de um tipo de entrega: as partes param de reservar estoque junto com ele.
  espelharNasPartes(banco, pedido, { status: 'cancelado', cancelamento: pedido.cancelamento })
  const orcamento = colecao(banco, 'orcamentos').find((o) => o.id === pedido.orcamentoId)
  if (orcamento && (orcamento.pedidoVenda as { id?: string } | undefined)?.id === pedido.id) {
    orcamento.status = 'em_aberto'
    delete orcamento.pedidoVenda
    orcamento.voltouDoRecebimento = { em, pedidoNumero: String(pedido.numero), motivo }
    orcamento.updatedAt = em
  }
  return true
}

/** Aplica o prazo a todos os vencidos. Devolve quantos voltaram a orçamento. */
export function voltarPedidosComEsperaVencida(banco: Banco, agora: Date): number {
  const horas = normalizarParametrosVendas(banco.parametrosVendas).horasEsperaPagamento
  let voltaram = 0
  for (const pedido of pedidosComEsperaVencida(banco, agora)) {
    const motivo = `o pedido nº ${pedido.numero} ficou mais de ${horas} hora(s) sem pagamento e voltou a orçamento (Parâmetros de vendas).`
    if (voltarPedidoParaOrcamento(banco, pedido, motivo)) voltaram++
  }
  return voltaram
}
