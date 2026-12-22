import { lerNumeroBr } from '@/lib/numero-brasileiro'

/**
 * Converte o texto digitado em Qtd. Entrada para número persistível.
 * Campo vazio ou inválido → 0 (contrato da API: min 0). Ponto e vírgula: regra em lib/numero-brasileiro.
 */
export function textoQtdParaNumero(texto: string): number {
  return Math.max(0, lerNumeroBr(texto) ?? 0)
}
