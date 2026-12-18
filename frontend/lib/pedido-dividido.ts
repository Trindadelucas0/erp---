/**
 * Pedido com mais de um tipo de entrega ("pedido dividido") — regras puras.
 *
 * O pedido de venda continua um só (um número, um pagamento, um financeiro). Quando os itens
 * saem de jeitos diferentes, cada tipo de entrega vira uma "parte": um registro com o formato
 * de um pedido (itens, tipo de entrega, etapa, saída do estoque, nota) que a logística trata
 * como trata um pedido inteiro. As partes ficam em `partesPedido`, fora de `pedidosVenda`,
 * para vendas e financeiro continuarem contando o pedido uma vez só.
 *
 * O pedido guarda um resumo das partes, refeito a cada gravação (`sincronizarPedidosDivididos`).
 */
import { etapaDoPedido, type EtapaLogistica } from './logistica'

export const COLECAO_PARTES = 'partesPedido'

type Reg = Record<string, unknown>

export type ResumoParte = {
  id: string
  tipo: string
  rotulo: string
  etapa: EtapaLogistica
  quantidadeItens: number
  total: number
  nota: { id: string; numero: number } | null
  saidaEm: string | null
  aviso: string | null
}

/** Do começo ao fim: o pedido dividido fica na etapa da parte mais atrasada. */
const ORDEM: EtapaLogistica[] = ['aguardando_separacao', 'em_separacao', 'separado', 'saiu_para_entrega', 'entregue']

export function ehPedidoDividido(pedido: Reg | null | undefined): boolean {
  return !!pedido && pedido.dividido === true
}

export function ehParteDePedido(pedido: Reg | null | undefined): boolean {
  return !!pedido && typeof pedido.pedidoPaiId === 'string' && pedido.pedidoPaiId !== ''
}

export function resumoDaParte(parte: Reg): ResumoParte {
  const nota = parte.notaFiscal as { id?: unknown; numero?: unknown } | null | undefined
  return {
    id: String(parte.id),
    tipo: String(parte.prazoEntrega ?? ''),
    rotulo: String(parte.parteRotulo ?? ''),
    etapa: etapaDoPedido(parte),
    quantidadeItens: Array.isArray(parte.itens) ? parte.itens.length : 0,
    total: Number(parte.total) || 0,
    nota: nota?.id ? { id: String(nota.id), numero: Number(nota.numero) || 0 } : null,
    saidaEm: (parte.saidaEstoque as { em?: string } | null | undefined)?.em ?? null,
    aviso: typeof parte.avisoLogistica === 'string' && parte.avisoLogistica ? parte.avisoLogistica : null,
  }
}

/**
 * Refaz no pedido o resumo das suas partes: etapa (a da parte mais atrasada), saída do
 * estoque (só quando todas saíram), notas e avisos. Pedido cancelado ou ainda não pago não muda.
 */
export function agregarPartes(pai: Reg, partes: Reg[]): void {
  if (!partes.length) return
  const resumos = partes.map(resumoDaParte)
  pai.partes = resumos
  const notas = resumos.filter((r) => r.nota).map((r) => ({ ...r.nota!, parteId: r.id, parte: r.rotulo }))
  pai.notasFiscais = notas
  pai.notaFiscal = notas.length ? { id: notas[0].id, numero: notas[0].numero } : null
  if (pai.status === 'cancelado') return
  if (resumos.every((r) => r.etapa === 'aguardando_pagamento')) return

  const avisos = resumos.filter((r) => r.aviso).map((r) => `${r.rotulo}: ${r.aviso}`)
  pai.avisoLogistica = avisos.length ? avisos.join(' ') : null

  const ativas = partes.filter((p) => !['devolvido', 'cancelado'].includes(etapaDoPedido(p)))
  if (!ativas.length) {
    pai.status = 'devolvido'
    pai.estoqueBaixado = false
    return
  }
  const posicao = (p: Reg) => Math.max(0, ORDEM.indexOf(etapaDoPedido(p)))
  pai.status = ORDEM[Math.min(...ativas.map(posicao))]
  const todasSairam = ativas.every((p) => !!p.estoqueBaixado)
  pai.estoqueBaixado = todasSairam
  if (todasSairam) {
    const ultima = ativas
      .map((p) => p.saidaEstoque as { em?: string; por?: string } | undefined)
      .filter((s): s is { em: string; por?: string } => !!s?.em)
      .sort((a, b) => a.em.localeCompare(b.em))
      .pop()
    if (ultima) pai.saidaEstoque = ultima
  } else if (pai.saidaEstoque) {
    delete pai.saidaEstoque
  }
}

/** Chamado a cada gravação do banco: mantém os pedidos divididos em dia com as suas partes. */
export function sincronizarPedidosDivididos(banco: Reg): void {
  const partes = banco[COLECAO_PARTES]
  if (!Array.isArray(partes) || !partes.length) return
  const porPai = new Map<string, Reg[]>()
  for (const parte of partes as Reg[]) {
    const pai = String(parte.pedidoPaiId ?? '')
    if (!pai) continue
    porPai.set(pai, [...(porPai.get(pai) ?? []), parte])
  }
  const pedidos = (Array.isArray(banco.pedidosVenda) ? banco.pedidosVenda : []) as Reg[]
  // Pedido cancelado (ou apagado) por qualquer caminho: as partes que ainda não saíram param de
  // reservar estoque e somem das filas da logística.
  for (const [paiId, doPai] of porPai) {
    const pai = pedidos.find((p) => String(p.id) === paiId)
    if (pai && pai.status !== 'cancelado') continue
    for (const parte of doPai) {
      if (parte.status !== 'cancelado' && !parte.estoqueBaixado) parte.status = 'cancelado'
    }
  }
  for (const pedido of pedidos) {
    if (!ehPedidoDividido(pedido)) continue
    agregarPartes(pedido, porPai.get(String(pedido.id)) ?? [])
  }
}
