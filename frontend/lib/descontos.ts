/**
 * Limite de desconto por cargo.
 *
 *  - O cargo define até quantos % de desconto a pessoa pode dar (em branco = não permite
 *    desconto). O Administrador não tem limite.
 *  - O desconto de um orçamento é o maior entre o desconto de cada item e o desconto
 *    geral (itens + desconto em R$ sobre o valor cheio dos produtos).
 *  - Acima do limite, alguém com limite maior libera com o próprio login e senha.
 */
import { numeroOpcional } from '@/lib/numero-brasileiro'


export type ItemComDesconto = {
  quantidade?: unknown
  precoUnitario?: unknown
  percentualDesconto?: unknown
  /** Preço do cadastro (ou da promoção), gravado pelo servidor quando o item entra por menos do que ele. */
  precoTabela?: unknown
}
export type OrcamentoComDesconto = { itens?: unknown; descontoTotal?: unknown }

const numero = (v: unknown) => Number(v) || 0
const arredondar = (v: number) => Math.round(v * 100) / 100

/** Desconto do orçamento em %, arredondado a 2 casas (0 quando não há produtos). */
export function descontoDoOrcamento(orcamento: OrcamentoComDesconto): number {
  const itens = Array.isArray(orcamento.itens) ? (orcamento.itens as ItemComDesconto[]) : []
  let bruto = 0
  let liquido = 0
  let maiorDoItem = 0
  for (const item of itens) {
    const preco = numero(item.precoUnitario)
    // Item vendido abaixo da tabela: a diferença também é desconto.
    const cheio = Math.max(preco, numero(item.precoTabela))
    const valor = numero(item.quantidade) * cheio
    const percentual = cheio > preco ? (1 - (preco * (1 - numero(item.percentualDesconto) / 100)) / cheio) * 100 : numero(item.percentualDesconto)
    bruto += valor
    liquido += valor * (1 - percentual / 100)
    if (valor > 0) maiorDoItem = Math.max(maiorDoItem, percentual)
  }
  if (bruto <= 0) return 0
  liquido -= numero(orcamento.descontoTotal)
  const geral = (1 - liquido / bruto) * 100
  return arredondar(Math.max(maiorDoItem, geral, 0))
}

/**
 * Limite do cargo em %: em branco (ou valor que não é número) = 0, não permite desconto.
 * Quem não tem limite é só o Administrador (ver limiteDaPessoa).
 */
export function limiteDoCargo(descontoMaximo: unknown): number {
  if (typeof descontoMaximo !== 'number' || !Number.isFinite(descontoMaximo)) return 0
  // Valor fora de 0–100 (gravado direto pela API) não vale: trata como 0, o mais seguro.
  return descontoMaximo >= 0 && descontoMaximo <= 100 ? descontoMaximo : 0
}

/** O desconto passa do limite? Limite nulo = sem limite (Administrador). */
export function passaDoLimite(percentual: number, limite: number | null | undefined): boolean {
  if (limite == null) return false
  return percentual > limite + 0.005
}

export function formatarPercentual(valor: number): string {
  return `${arredondar(valor).toLocaleString('pt-BR', { maximumFractionDigits: 2 })}%`
}

export function textoDoLimite(limite: number | null | undefined): string {
  if (limite == null) return 'sem limite'
  return limite <= 0 ? 'não permite desconto' : `até ${formatarPercentual(limite)}`
}

/**
 * Converte o texto do campo "Desconto máximo (%)" do cargo.
 * Em branco = não permite desconto (grava null). Devolve o erro em texto quando o valor não serve.
 */
export function lerLimiteDesconto(texto: string): { valor: number | null; erro: string } {
  const valor = numeroOpcional(texto)
  if (valor == null) return { valor: null, erro: '' }
  if (!Number.isFinite(valor) || valor < 0 || valor > 100) {
    return { valor: null, erro: 'Informe um percentual entre 0 e 100, ou deixe em branco para não permitir desconto.' }
  }
  return { valor: arredondar(valor), erro: '' }
}

/** Erro que a API devolve quando o desconto passa do limite de quem está fechando. */
export const CODIGO_DESCONTO_ACIMA = 'DESCONTO_ACIMA_DO_LIMITE'

export type LiberacaoDesconto = { usuario: string; senha: string }

/**
 * Liberação gravada no orçamento. Vale para o que foi mostrado a quem liberou: até aquele
 * percentual, até aquele valor em R$ e para aquele cliente. Mudou para mais (ou trocou o
 * cliente), pede nova liberação. Liberação antiga, sem valor gravado, não vale mais.
 */
export type DescontoLiberado = { pessoaId: string; nome: string; percentual: number; em: string; valor?: number; cliente?: string }

/** Desconto do orçamento em R$ (itens abaixo da tabela + desconto dos itens + desconto geral). */
export function valorDoDesconto(orcamento: OrcamentoComDesconto): number {
  const itens = Array.isArray(orcamento.itens) ? (orcamento.itens as ItemComDesconto[]) : []
  let total = 0
  for (const item of itens) {
    const preco = numero(item.precoUnitario)
    const cheio = Math.max(preco, numero(item.precoTabela))
    total += numero(item.quantidade) * (cheio - preco * (1 - numero(item.percentualDesconto) / 100))
  }
  return arredondar(Math.max(0, total + numero(orcamento.descontoTotal)))
}

/** A liberação gravada cobre o orçamento como ele está agora? */
export function liberacaoCobre(liberado: DescontoLiberado | null | undefined, orcamento: OrcamentoComDesconto, cliente: string): boolean {
  if (!liberado || typeof liberado.valor !== 'number') return false
  if (passaDoLimite(descontoDoOrcamento(orcamento), liberado.percentual)) return false
  if (valorDoDesconto(orcamento) > liberado.valor + 0.005) return false
  return (liberado.cliente ?? '') === cliente
}
