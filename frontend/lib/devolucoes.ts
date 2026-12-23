/**
 * Devolução de vendas: o cliente devolve parte (ou tudo) de um pedido de venda.
 *
 *  - Cada devolução consome o saldo dos itens do pedido: vendeu 3 torneiras e
 *    devolveu 1 → saldo 2; tentar devolver 3 depois é recusado.
 *  - O frete (vendas com entrega) pode ser devolvido uma única vez; o padrão é não devolver.
 *  - Valor devolvido de cada item = valor líquido pago por unidade (com desconto) × quantidade.
 */

import { etapaDoPedido } from '@/lib/logistica'

export type ItemPedidoParaDevolucao = {
  id: string
  produtoId?: string | null
  codigo?: string | null
  descricao: string
  unidade?: string | null
  quantidade: number
  precoUnitario?: number
  percentualDesconto?: number
  total?: number
}

export type PedidoParaDevolucao = {
  id: string
  numero: string | number
  clienteId?: string | null
  clienteNome: string
  valorFrete?: number | null
  itens: ItemPedidoParaDevolucao[]
}

export type ItemDevolvido = {
  itemId: string
  /** Produto do item do pedido. Devoluções antigas só têm o código. */
  produtoId?: string | null
  codigo: string
  descricao: string
  unidade: string
  quantidade: number
  valorUnitario: number
  total: number
}

/**
 * Etapas da devolução:
 *  - solicitada: o vendedor pediu; o cliente leva a mercadoria à logística.
 *  - recebida: a logística conferiu (código de barras + qualidade com foto) e deu baixa —
 *    aqui saem a nota de entrada, a volta ao estoque e o financeiro; gera o "guardar".
 *  - concluida: mercadoria guardada (ou devolução de pedido que ainda não tinha saído).
 *  - cancelada: a solicitação foi cancelada antes da baixa.
 * Devoluções antigas, sem status, contam como concluídas.
 */
export type StatusDevolucao = 'solicitada' | 'recebida' | 'concluida' | 'cancelada'

export const ROTULO_STATUS_DEVOLUCAO: Record<StatusDevolucao, string> = {
  solicitada: 'Aguardando a mercadoria',
  recebida: 'Recebida — guardando',
  concluida: 'Concluída',
  cancelada: 'Cancelada',
}

export function statusDaDevolucao(d: { status?: string | null }): StatusDevolucao {
  return d.status === 'solicitada' || d.status === 'recebida' || d.status === 'cancelada' ? d.status : 'concluida'
}

/** Condição da mercadoria na conferência de qualidade. */
export const CONDICOES_MERCADORIA = [
  { valor: 'perfeita', rotulo: 'Perfeita (pode voltar à venda)' },
  { valor: 'embalagem_danificada', rotulo: 'Embalagem danificada' },
  { valor: 'incompleta', rotulo: 'Faltando peças ou acessórios' },
  { valor: 'avariada', rotulo: 'Avariada / com defeito' },
] as const

export type CondicaoMercadoria = (typeof CONDICOES_MERCADORIA)[number]['valor']

export function rotuloCondicao(valor: string | null | undefined): string {
  return CONDICOES_MERCADORIA.find((c) => c.valor === valor)?.rotulo ?? '—'
}

/** Registro de uma conferência de qualidade (quem, quando, condição e foto). */
export type ConferenciaQualidade = {
  condicao: CondicaoMercadoria
  observacao: string
  /** Foto em baixa resolução (data URL JPEG). Nas listas vem só `temFoto`. */
  foto?: string
  temFoto?: boolean
  pessoaId: string
  pessoaNome: string
  em: string
}

/** Tamanho máximo da foto guardada (data URL), ~150 KB. */
export const TAMANHO_MAXIMO_FOTO = 200_000

/** A foto serve? Devolve o erro em texto ou ''. */
export function validarFoto(foto: unknown): string {
  if (typeof foto !== 'string' || !foto) return 'Tire a foto da mercadoria.'
  if (!/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(foto)) return 'Foto em formato inválido.'
  if (foto.length > TAMANHO_MAXIMO_FOTO) return 'Foto grande demais. Tire de novo (a tela reduz a resolução sozinha).'
  return ''
}

export function validarQualidade(dados: { condicao?: unknown; foto?: unknown; observacao?: unknown }): string {
  if (!CONDICOES_MERCADORIA.some((c) => c.valor === dados.condicao)) return 'Escolha a condição da mercadoria.'
  if (dados.condicao !== 'perfeita' && !String(dados.observacao ?? '').trim()) return 'Descreva o problema encontrado na mercadoria.'
  return validarFoto(dados.foto)
}

/** Conferência de um item na baixa: quantos já foram bipados e a qualidade registrada. */
export type ConferenciaItemDevolucao = {
  conferida: number
  qualidade: ConferenciaQualidade | null
}

export type EventoDevolucao = { em: string; pessoaNome: string; acao: string; detalhe: string }

export type DevolucaoVenda = {
  id: string
  numero: string
  data: string
  status?: StatusDevolucao
  /** Conferência na logística, por item (chave = itemId). */
  conferencia?: Record<string, ConferenciaItemDevolucao>
  /** Quem deu a baixa (não pode ser quem guarda). */
  recebimento?: { pessoaId: string; pessoaNome: string; em: string } | null
  /** Requisições de guardar geradas na baixa. */
  requisicoesGuardar?: number[]
  motivoCancelamento?: string | null
  /** A entrega voltou com estes itens antes da baixa: o estoque já entrou de volta. */
  estoqueJaVoltou?: boolean
  /** Histórico: solicitação, bipagens, conferências, baixa, guarda. */
  log?: EventoDevolucao[]
  pedidoId: string
  /** Pedido com mais de um tipo de entrega: a parte (tipo de entrega) dos itens devolvidos. */
  parteId?: string | null
  pedidoNumero: string
  clienteId: string | null
  clienteNome: string
  itens: ItemDevolvido[]
  devolveuFrete: boolean
  valorFrete: number
  totalItens: number
  total: number
  motivo: string
  registradoPor?: string
  /** Nota de entrada gerada automaticamente (devolução de venda). */
  notaFiscal?: { id: string; numero: number } | null
  /** Motivo de a nota de entrada não ter sido gerada. */
  avisoNota?: string | null
  /** Quanto foi abatido das parcelas em aberto do pedido. */
  abatidoNoFinanceiro?: number
  /** Conta a pagar de reembolso ao cliente (quando a venda já estava paga). */
  reembolso?: { id: string; codigo: unknown; valor: unknown } | null
  createdAt?: string
}

export type PedidoDeDevolucao = {
  itens: { itemId: string; quantidade: number }[]
  devolverFrete: boolean
  motivo?: string
}

/**
 * Por que este pedido não pode ser devolvido (texto), ou ''. Cancelado ou ainda não pago no caixa
 * não tem o que devolver: a devolução viraria crédito de um dinheiro que não entrou.
 */
export function impedimentoDaDevolucao(pedido: Record<string, unknown>): string {
  const etapa = etapaDoPedido(pedido)
  if (etapa === 'cancelado') return `O pedido nº ${pedido.numero} está cancelado: não há o que devolver.`
  if (etapa === 'aguardando_pagamento' && !pedido.pagamento) {
    return `O pedido nº ${pedido.numero} ainda não foi pago no caixa. Em vez de devolver, cancele o recebimento no orçamento dele e ajuste os itens.`
  }
  return ''
}

export type SaldoItem = { vendida: number; devolvida: number; saldo: number }

const arred = (v: number) => Math.round(v * 100) / 100
/** Quantidades com até 3 casas (kg, m), sem ruído de ponto flutuante. */
const arredQtd = (v: number) => Math.round(v * 1000) / 1000

/** Valor líquido pago por unidade do item (já com desconto). */
export function valorUnitarioLiquido(item: ItemPedidoParaDevolucao): number {
  const qtd = Number(item.quantidade) || 0
  if (item.total != null && qtd > 0) return Number(item.total) / qtd
  const preco = Number(item.precoUnitario) || 0
  const desconto = Number(item.percentualDesconto) || 0
  return preco * (1 - desconto / 100)
}

/** Devoluções que contam no saldo do pedido (solicitação cancelada não conta). */
function devolucoesDoPedido(pedidoId: string, devolucoes: DevolucaoVenda[]) {
  return devolucoes.filter((d) => d.pedidoId === pedidoId && statusDaDevolucao(d) !== 'cancelada')
}

/** Saldo de cada item do pedido (vendido − já devolvido). */
export function saldoDosItens(pedido: PedidoParaDevolucao, devolucoes: DevolucaoVenda[]): Record<string, SaldoItem> {
  const doPedido = devolucoesDoPedido(pedido.id, devolucoes)
  const saldos: Record<string, SaldoItem> = {}
  for (const item of pedido.itens) {
    const vendida = Number(item.quantidade) || 0
    const devolvida = arredQtd(
      doPedido.reduce((s, d) => s + d.itens.filter((i) => i.itemId === item.id).reduce((x, i) => x + i.quantidade, 0), 0)
    )
    saldos[item.id] = { vendida, devolvida, saldo: arredQtd(Math.max(0, vendida - devolvida)) }
  }
  return saldos
}

/** O frete deste pedido ainda pode ser devolvido? (só vendas com frete, e uma vez). */
export function freteDisponivel(pedido: PedidoParaDevolucao, devolucoes: DevolucaoVenda[]): number {
  const valor = Number(pedido.valorFrete) || 0
  if (valor <= 0) return 0
  return devolucoesDoPedido(pedido.id, devolucoes).some((d) => d.devolveuFrete) ? 0 : valor
}

/** Pedido já devolvido por inteiro (nada mais a devolver)? */
export function pedidoTotalmenteDevolvido(pedido: PedidoParaDevolucao, devolucoes: DevolucaoVenda[]): boolean {
  const saldos = saldoDosItens(pedido, devolucoes)
  return pedido.itens.length > 0 && pedido.itens.every((i) => saldos[i.id].saldo <= 0)
}

export type ResultadoDevolucao = {
  erros: string[]
  /** Erro por item (chave = id do item do pedido), para mostrar na linha. */
  errosPorItem: Record<string, string>
  itens: ItemDevolvido[]
  valorFrete: number
  totalItens: number
  total: number
}

/** Confere a devolução contra o saldo do pedido e calcula os valores. */
export function montarDevolucao(
  pedido: PedidoParaDevolucao,
  devolucoesAnteriores: DevolucaoVenda[],
  pedidoDevolucao: PedidoDeDevolucao
): ResultadoDevolucao {
  const saldos = saldoDosItens(pedido, devolucoesAnteriores)
  const erros: string[] = []
  const errosPorItem: Record<string, string> = {}
  const itens: ItemDevolvido[] = []

  // O mesmo item em duas linhas soma antes de conferir: cada linha sozinha passaria pelo saldo.
  const pedidas = new Map<string, number>()
  for (const linha of pedidoDevolucao.itens) {
    const quantidade = Number(linha.quantidade)
    if (!quantidade) continue
    const anterior = pedidas.get(linha.itemId) ?? 0
    pedidas.set(linha.itemId, quantidade < 0 || anterior < 0 ? -1 : arredQtd(anterior + quantidade))
  }
  for (const [itemId, quantidade] of pedidas) {
    const item = pedido.itens.find((i) => i.id === itemId)
    if (!item) {
      erros.push('Item não pertence a este pedido.')
      continue
    }
    const saldo = saldos[item.id].saldo
    if (!Number.isFinite(quantidade) || quantidade < 0) {
      errosPorItem[item.id] = 'Quantidade inválida.'
    } else if (quantidade > saldo + 1e-9) {
      errosPorItem[item.id] =
        saldo <= 0
          ? `${item.descricao}: já foi todo devolvido.`
          : `${item.descricao}: saldo para devolver é ${saldo.toLocaleString('pt-BR')}; você informou ${quantidade.toLocaleString('pt-BR')}.`
    } else {
      const valorUnitario = valorUnitarioLiquido(item)
      itens.push({
        itemId: item.id,
        ...(item.produtoId ? { produtoId: item.produtoId } : {}),
        codigo: String(item.codigo ?? ''),
        descricao: item.descricao,
        unidade: String(item.unidade ?? ''),
        quantidade: arredQtd(quantidade),
        valorUnitario: arred(valorUnitario),
        total: arred(valorUnitario * quantidade),
      })
    }
  }
  erros.push(...Object.values(errosPorItem))

  const frete = freteDisponivel(pedido, devolucoesAnteriores)
  let valorFrete = 0
  if (pedidoDevolucao.devolverFrete) {
    if (frete > 0) valorFrete = frete
    else erros.push(Number(pedido.valorFrete) > 0 ? 'O frete deste pedido já foi devolvido.' : 'Este pedido não tem frete para devolver.')
  }

  if (!itens.length && !valorFrete && !erros.length) erros.push('Informe a quantidade de pelo menos um item a devolver.')

  const totalItens = arred(itens.reduce((s, i) => s + i.total, 0))
  return { erros, errosPorItem, itens, valorFrete, totalItens, total: arred(totalItens + valorFrete) }
}
