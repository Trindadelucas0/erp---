/**
 * Orçamentos "aguardando recebimento" (aba de Vendas › Orçamentos):
 *
 *  - caixa: o vendedor fechou o pedido e o cliente ainda não pagou no caixa;
 *  - pix:   há um QR Code de Pix do orçamento em aberto (enviado ao cliente);
 *  - link:  há um link de cartão do orçamento em aberto.
 *
 *   GET  /orcamentos/aguardando-recebimento       → a lista (o vendedor restrito vê só os dele)
 *   POST /orcamentos/:id/cancelar-recebimento     → desiste do recebimento: o orçamento volta a
 *                                                   "em aberto", livre para alterar e fechar de novo
 *
 * Cancelar nunca desfaz dinheiro recebido: pedido com valor já recebido, Pix ou link já pago
 * não se cancelam por aqui.
 */
import { etapaDoPedido } from '@/lib/logistica'
import { alterarBanco, colecao, lerBanco, type Banco, type Registro } from '@/lib/servidor/banco-json'
import { recebeuAlgo, voltarPedidoParaOrcamento } from '@/lib/servidor/espera-pagamento'
import { cancelarLinkCartao, linkEmAbertoDoOrcamento } from '@/lib/servidor/link-cartao'
import { cancelarPixDoCaixa, pixEmAbertoDoOrcamento } from '@/lib/servidor/pix-cobranca'
import { crmDo, type CrmOrcamento } from '@/lib/vendas/crm'

type Resposta = { corpo: unknown; status?: number }
const falha = (mensagem: string, status = 400): Resposta => ({ corpo: { mensagem }, status })

export type TipoAguardando = 'caixa' | 'pix' | 'link'

export type AguardandoRecebimento = {
  orcamentoId: string
  tipo: TipoAguardando
  /** Onde o recebimento está parado, em texto para a tela. */
  descricao: string
  /** Desde quando espera (ISO). */
  desde: string
  /** Até quando o Pix ou o link vale (ISO); '' no caixa. */
  expiraEm: string
  pedidoId: string
  pedidoNumero: string
  podeCancelar: boolean
  /** Por que não dá para cancelar ('' = pode). */
  motivoNaoCancela: string
}

const reais = (v: unknown) => (Number(v) || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })

function pedidoNoCaixa(banco: Banco, orcamento: Registro): Registro | null {
  if (orcamento.status !== 'convertido') return null
  const pedidoId = (orcamento.pedidoVenda as { id?: string } | undefined)?.id
  const pedido = pedidoId ? colecao(banco, 'pedidosVenda').find((p) => p.id === pedidoId) : undefined
  return pedido && etapaDoPedido(pedido) === 'aguardando_pagamento' ? pedido : null
}

/** Onde o recebimento do orçamento está parado, ou null se ele não espera recebimento. */
export function aguardandoDoOrcamento(banco: Banco, orcamento: Registro): AguardandoRecebimento | null {
  const orcamentoId = String(orcamento.id)
  const pix = pixEmAbertoDoOrcamento(banco, orcamentoId)
  const link = linkEmAbertoDoOrcamento(banco, orcamentoId)
  const jaPago = pix?.situacao === 'paga' ? 'O cliente já pagou o Pix: conclua o recebimento.' : link?.situacao === 'paga' ? 'O cliente já pagou o link de cartão: conclua o recebimento.' : ''

  const pedido = pedidoNoCaixa(banco, orcamento)
  if (pedido) {
    const recebeu = recebeuAlgo(banco, pedido)
    return {
      orcamentoId,
      tipo: 'caixa',
      descricao: `No caixa: pedido nº ${pedido.numero} aguardando o pagamento`,
      desde: String(pedido.createdAt ?? pedido.updatedAt ?? ''),
      expiraEm: '',
      pedidoId: String(pedido.id),
      pedidoNumero: String(pedido.numero ?? ''),
      podeCancelar: !recebeu && !jaPago,
      motivoNaoCancela: recebeu ? `O pedido nº ${pedido.numero} já recebeu pagamento no caixa.` : jaPago,
    }
  }
  if ((orcamento.status ?? 'em_aberto') !== 'em_aberto') return null
  const cobranca = pix ?? link
  if (!cobranca) return null
  const ehPix = cobranca === pix
  const nome = ehPix ? 'Pix (QR Code)' : 'Link de cartão'
  return {
    orcamentoId,
    tipo: ehPix ? 'pix' : 'link',
    descricao: cobranca.situacao === 'paga' ? `${nome} de ${reais(cobranca.valor)} pago pelo cliente: concluindo o recebimento` : `${nome} de ${reais(cobranca.valor)} enviado ao cliente`,
    desde: String(cobranca.criadoEm ?? cobranca.createdAt ?? ''),
    expiraEm: String(cobranca.expiraEm ?? ''),
    pedidoId: '',
    pedidoNumero: '',
    podeCancelar: !jaPago,
    motivoNaoCancela: jaPago,
  }
}

/** Todos os orçamentos que esperam recebimento. `donoId` limita aos de um vendedor. */
export function listarAguardandoRecebimento(banco: Banco, donoId: string | null): AguardandoRecebimento[] {
  const lista: AguardandoRecebimento[] = []
  for (const o of colecao(banco, 'orcamentos')) {
    if (donoId && String(o.vendedorId || o.criadoPor || '') !== donoId) continue
    const aguardando = aguardandoDoOrcamento(banco, o)
    if (aguardando) lista.push(aguardando)
  }
  return lista
}

function anotarNoHistorico(orcamento: Registro, quem: string, texto: string, em: string) {
  const crm: CrmOrcamento = crmDo(orcamento as unknown as { status: string; crm?: Partial<CrmOrcamento> })
  crm.interacoes.push({ em, por: quem, texto, tipo: 'etapa' })
  orcamento.crm = crm
  orcamento.updatedAt = em
}

/**
 * Cancela o recebimento do orçamento. O Pix e o link só são dados por cancelados quando o banco
 * (ou a empresa de pagamento) confirma; se não confirmar, nada muda e a tela mostra o motivo.
 */
export async function cancelarRecebimentoDoOrcamento(orcamentoId: string, quem: string): Promise<Resposta> {
  const banco = await lerBanco()
  const orcamento = colecao(banco, 'orcamentos').find((o) => o.id === orcamentoId)
  if (!orcamento) return falha('Orçamento não encontrado.', 404)
  const aguardando = aguardandoDoOrcamento(banco, orcamento)
  if (!aguardando) return falha(`O orçamento nº ${orcamento.numero} não está aguardando recebimento.`, 409)
  if (!aguardando.podeCancelar) return falha(`${aguardando.motivoNaoCancela} O recebimento não pode ser cancelado.`, 409)

  // O código que o cliente tem na mão (QR Code ou link) precisa deixar de valer antes de tudo.
  const motivo = `Recebimento cancelado por ${quem}.`
  const cancelados: string[] = []
  const pix = pixEmAbertoDoOrcamento(banco, orcamentoId)
  if (pix) {
    const r = await cancelarPixDoCaixa(String(pix.id), quem, motivo)
    if ((r.status ?? 200) >= 400) return r
    cancelados.push(`Pix de ${reais(pix.valor)}`)
  }
  const link = linkEmAbertoDoOrcamento(banco, orcamentoId)
  if (link) {
    const r = await cancelarLinkCartao(String(link.id), quem, motivo)
    if ((r.status ?? 200) >= 400) return r
    cancelados.push(`link de cartão de ${reais(link.valor)}`)
  }

  const resultado = await alterarBanco((b): Resposta => {
    const o = colecao(b, 'orcamentos').find((x) => x.id === orcamentoId)
    if (!o) return falha('Orçamento não encontrado.', 404)
    const em = new Date().toISOString()
    const pedido = pedidoNoCaixa(b, o)
    let pedidoNumero = ''
    if (pedido) {
      pedidoNumero = String(pedido.numero ?? '')
      const voltou = voltarPedidoParaOrcamento(b, pedido, `o recebimento do pedido nº ${pedidoNumero} foi cancelado por ${quem} e o pedido voltou a orçamento.`, quem)
      if (!voltou) return falha(`O pedido nº ${pedidoNumero} já recebeu pagamento no caixa. O recebimento não pode ser cancelado.`, 409)
    } else if (aguardando.tipo === 'caixa') {
      // O caixa recebeu (ou o prazo venceu) enquanto se cancelava.
      return falha(`O orçamento nº ${o.numero} não está mais aguardando no caixa. Atualize a tela.`, 409)
    }
    const partes = [pedidoNumero ? `pedido nº ${pedidoNumero} cancelado` : '', ...cancelados.map((c) => `${c} cancelado`)].filter(Boolean)
    anotarNoHistorico(o, quem, `Recebimento cancelado: ${partes.join('; ')}. O orçamento voltou a "em aberto".`, em)
    return { corpo: { ok: true, orcamentoNumero: String(o.numero ?? ''), pedidoNumero, cancelados } }
  })
  return resultado
}
