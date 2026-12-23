/**
 * Combinado do pagamento: como o cliente disse ao vendedor que vai pagar, marcado ao fechar o
 * pedido. O caixa abre o recebimento já preenchido com ele. Não é o pagamento: nada é lançado no
 * financeiro, e o caixa pode trocar a forma dentro das mesmas regras (financeiro/regras-pagamento).
 *
 * A conferência é uma só para a tela do vendedor e para o servidor.
 */
import {
  custoConhecido,
  recusaFormaMaisCara,
  recusaFormaNoCaixa,
  rotuloPagamento,
  type CustoDaCondicao,
  type PagamentoNegociado,
  type RegrasPagamento,
} from '@/lib/financeiro/regras-pagamento'
import { FORMA_CREDITO_CLIENTE, ROTULO_CREDITO_CLIENTE, type FormaParteUi } from '@/lib/receber-pagamento-desenvolvimento'

export const MAXIMO_FORMAS_COMBINADAS = 3
export const TAMANHO_MAXIMO_RECADO = 300

/** Formas na ordem em que aparecem para o vendedor. */
export const FORMAS_COMBINADAS: readonly FormaParteUi[] = ['dinheiro', 'pix', 'cartao_debito', 'cartao_credito', 'boleto', FORMA_CREDITO_CLIENTE]

export type ParteCombinada = {
  forma: FormaParteUi
  valor: number
  /** Só no cartão de crédito. */
  numeroParcelas: number | null
  /** Só no dinheiro: a nota que o cliente vai dar (o caixa separa o troco). */
  trocoPara: number | null
}

export type CombinadoPagamento = {
  partes: ParteCombinada[]
  recado: string
  /** Total do pedido quando foi combinado: se mudar, o combinado não vale mais. */
  total: number
}

export type ContextoDoCombinado = {
  total: number
  regras: RegrasPagamento
  formasAceitas: readonly string[]
  negociado: PagamentoNegociado | null
  custos: CustoDaCondicao | null
  /** Máximo de parcelas da condição (0 = sem limite). */
  parcelasMaximas: number
  /** Crédito do cliente que esta pessoa pode combinar neste pedido. */
  creditoDisponivel: number
}

const arred = (v: number) => Math.round(v * 100) / 100
const moeda = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })

/** "Pix", "Cartão de crédito em 3x", "Crédito do cliente". */
export function rotuloCombinado(forma: string, parcelas?: number | null): string {
  return forma === FORMA_CREDITO_CLIENTE ? ROTULO_CREDITO_CLIENTE : rotuloPagamento(forma, parcelas)
}

/** Recusa (texto inteiro) da forma neste orçamento, pelas regras do caixa; '' se pode. */
export function recusaDoCombinado(ctx: ContextoDoCombinado, forma: string, parcelas: number | null): string {
  if (forma === FORMA_CREDITO_CLIENTE) return ctx.creditoDisponivel > 0 ? '' : 'O cliente não tem crédito para usar neste pedido.'
  if (parcelas && ctx.formasAceitas.length && ctx.parcelasMaximas && parcelas > ctx.parcelasMaximas) {
    return `A condição deste orçamento aceita o crédito em até ${ctx.parcelasMaximas}x.`
  }
  return recusaFormaNoCaixa(ctx.regras, ctx.formasAceitas, ctx.negociado, ctx.custos, forma, parcelas) || recusaFormaMaisCara(ctx.regras, ctx.negociado, ctx.custos, forma, parcelas)
}

/** O mesmo motivo em poucas palavras, para caber no cartão da forma; '' se pode. */
export function bloqueioCurto(ctx: ContextoDoCombinado, forma: FormaParteUi): string {
  // Crédito: a forma só fica bloqueada se nem em 1x ela cabe no negociado.
  const n = forma === 'cartao_credito' ? 1 : null
  if (!recusaDoCombinado(ctx, forma, n)) return ''
  if (forma === FORMA_CREDITO_CLIENTE) return 'cliente sem crédito para usar'
  if (forma === 'boleto' && ctx.formasAceitas.length && !ctx.formasAceitas.includes('boleto')) return 'a condição deste orçamento não é boleto'
  if (ctx.custos && custoConhecido(ctx.custos, forma, n) === null) return 'sem condição cadastrada para esta forma'
  return `custa mais que o negociado${ctx.negociado ? ` (${ctx.negociado.rotulo})` : ''}`
}

/** Confere e normaliza o que o vendedor marcou. Os valores já chegam lidos como número. */
export function conferirCombinado(bruto: unknown, ctx: ContextoDoCombinado): { erro: string } | { combinado: CombinadoPagamento } {
  const obj = (bruto && typeof bruto === 'object' ? bruto : {}) as { partes?: unknown; recado?: unknown }
  const recebidas = Array.isArray(obj.partes) ? (obj.partes as Record<string, unknown>[]) : []
  if (!recebidas.length) return { erro: 'Marque como o cliente vai pagar.' }
  if (recebidas.length > MAXIMO_FORMAS_COMBINADAS) return { erro: `Marque no máximo ${MAXIMO_FORMAS_COMBINADAS} formas de pagamento.` }
  const partes: ParteCombinada[] = []
  for (const p of recebidas) {
    const forma = FORMAS_COMBINADAS.find((f) => f === p?.forma)
    if (!forma) return { erro: 'Forma de pagamento inválida.' }
    const nome = rotuloCombinado(forma)
    if (partes.some((x) => x.forma === forma)) return { erro: `${nome} está repetido: use cada forma uma vez.` }
    const numeroParcelas = forma === 'cartao_credito' ? Math.max(1, Math.floor(Number(p.numeroParcelas) || 1)) : null
    const recusa = recusaDoCombinado(ctx, forma, numeroParcelas)
    if (recusa) return { erro: recusa }
    const valor = arred(Number(p.valor))
    if (!Number.isFinite(valor) || valor <= 0) return { erro: `Informe o valor em ${nome}.` }
    if (forma === FORMA_CREDITO_CLIENTE && valor > ctx.creditoDisponivel + 0.005) {
      return { erro: `O cliente tem ${moeda(ctx.creditoDisponivel)} de crédito para usar neste pedido; ${moeda(valor)} passa disso.` }
    }
    let trocoPara: number | null = null
    if (forma === 'dinheiro' && p.trocoPara !== null && p.trocoPara !== undefined && p.trocoPara !== '') {
      trocoPara = arred(Number(p.trocoPara))
      if (!Number.isFinite(trocoPara)) return { erro: 'O campo "Troco para" não é um valor válido.' }
      if (trocoPara + 0.0001 < valor) return { erro: `"Troco para" precisa ser ${moeda(valor)} ou mais, que é o valor em dinheiro.` }
    }
    partes.push({ forma, valor, numeroParcelas, trocoPara })
  }
  const soma = arred(partes.reduce((s, p) => s + p.valor, 0))
  const falta = arred(ctx.total - soma)
  if (Math.abs(falta) > 0.005) {
    return { erro: falta > 0 ? `Faltam ${moeda(falta)} para fechar o total de ${moeda(ctx.total)}.` : `As formas passam ${moeda(-falta)} do total de ${moeda(ctx.total)}.` }
  }
  return { combinado: { partes, recado: String(obj.recado ?? '').trim().slice(0, TAMANHO_MAXIMO_RECADO), total: arred(ctx.total) } }
}

/** Combinado gravado que ainda vale para este total; senão null (pedido mudou ou não há combinado). */
export function combinadoValido(gravado: unknown, total: number): CombinadoPagamento | null {
  const c = gravado as CombinadoPagamento | null | undefined
  if (!c || !Array.isArray(c.partes) || !c.partes.length) return null
  return Math.round((Number(c.total) || 0) * 100) === Math.round(total * 100) ? { partes: c.partes, recado: String(c.recado ?? ''), total: c.total } : null
}
