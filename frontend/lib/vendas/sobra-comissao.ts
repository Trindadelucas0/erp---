/**
 * Desconto de comissão que passa para o mês seguinte.
 *
 * Quando as devoluções do mês descontam mais comissão do que as vendas geraram, a comissão do mês é
 * zero e o que sobra do desconto passa para o mês seguinte, até ser abatido por completo.
 * Começa em SOBRA_COMISSAO_DESDE: o que sobrou antes disso não é cobrado.
 */
export const SOBRA_COMISSAO_DESDE = '2026-12'

export type SobraComissao = {
  /** Comissão das vendas menos a das devoluções do mês, antes do valor trazido (pode ser negativa). */
  comissaoDoMes: number
  /** Desconto trazido do mês anterior. Negativo = foi descontado a mais antes e é devolvido agora. */
  trazido: number
  /** Desconto que passa para o mês seguinte (mesmo sinal de trazido). */
  sobra: number
}

const arred = (v: number) => Math.round(v * 100) / 100
const reais = (v: number) => `R$ ${Math.abs(v).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

/** Comissão a pagar no mês (nunca negativa) e o que passa para o seguinte. Sem regra de comissão, só repassa. */
export function abaterSobra(comissaoDoMes: number, trazido: number, temRegra = true): SobraComissao & { comissao: number } {
  if (!temRegra) return { comissaoDoMes: 0, trazido: arred(trazido), comissao: 0, sobra: arred(trazido) }
  const saldo = arred(comissaoDoMes - trazido)
  return { comissaoDoMes: arred(comissaoDoMes), trazido: arred(trazido), comissao: Math.max(0, saldo), sobra: saldo < 0 ? -saldo : 0 }
}

export function proximaCompetencia(competencia: string): string {
  const [a, m] = competencia.split('-').map(Number)
  return m === 12 ? `${a + 1}-01` : `${a}-${String(m + 1).padStart(2, '0')}`
}

/** O que se escreve onde a comissão aparece; vazio quando nada veio nem passa. */
export function textosDaSobra(s: SobraComissao | null | undefined): string[] {
  if (!s) return []
  const textos: string[] = []
  if (s.trazido > 0) {
    textos.push(
      `Desconto trazido do mês anterior: ${reais(s.trazido)} (devoluções que passaram das vendas). Comissão deste mês antes dele: ${s.comissaoDoMes < 0 ? '−' : ''}${reais(s.comissaoDoMes)}.`
    )
  }
  if (s.trazido < 0) textos.push(`Devolvido neste mês: ${reais(s.trazido)} de comissão, descontado a mais em mês já fechado.`)
  if (s.sobra > 0) textos.push(`Desconto que passa para o mês seguinte: ${reais(s.sobra)}.`)
  return textos
}