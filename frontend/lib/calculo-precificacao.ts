/**
 * Custo de aquisição e preço de venda por margem (tela Auditoria de entradas › Precificação).
 *
 * RECONSTRUÍDO: o original vivia no repositório do backend (src/compartilhado/precificacao)
 * e nunca foi trazido para este projeto — a tela não compilava. As fórmulas abaixo seguem o
 * uso na tela e os valores esperados nos testes; confira com quem mantém o backend.
 *
 *   mercadoria = preço tabela × (1 − desc%) × (1 − desc. destaque%)
 *   subtotal   = mercadoria + IPI + outras + frete + ST − crédito ICMS − crédito ICMS frete − crédito PIS/COFINS
 *   custo      = subtotal + custo adicional
 *   preço      = custo ÷ (1 − (margem% + encargos%))        (carga precisa ser < 100%)
 *   margem%    = (1 − custo ÷ preço) × 100 − encargos%
 * Valores da nota (base) valem até o usuário ajustar a linha (ajustes).
 */

export type BasePrecificacao = {
  precoTabela: number
  /** Valores em R$ vindos da nota. */
  desconto: number
  ipi: number
  outras: number
  frete: number
  /** Modalidade do frete na NF-e (0 remetente, 1 destinatário, 2 terceiros, 3/4 próprio, 9 sem frete). */
  tipoFrete: string
  transporteSimples: boolean | null
  st: number
  creditoIcms: number
  creditoIcmsFrete: number
  creditoPisCofins: number
}

export type AjustesPrecificacao = {
  precoTabela?: number
  descontoPercentual?: number
  descontoDestaquePercentual?: number
  ipiPercentual?: number
  outrasPercentual?: number
  fretePercentual?: number
  freteValor?: number
  stPercentual?: number
  creditoIcmsPercentual?: number
  creditoIcmsFretePercentual?: number
  pisCofinsPercentual?: number
  adicionalPercentual?: number
  adicionalValor?: number
  tipoFrete?: string
  tipoSt?: 'sem' | 'nota' | 'adicional'
  transporteSimples?: boolean | null
}

export type ResultadoAquisicao = {
  mercadoria: number
  ipi: number
  outras: number
  frete: number
  st: number
  creditoIcms: number
  creditoFrete: number
  creditoPisCofins: number
  subtotal: number
  adicional: number
  custo: number
  erro: string | null
}

const r6 = (v: number) => Math.round(v * 1e6) / 1e6
const r4 = (v: number) => Math.round(v * 1e4) / 1e4
const pct = (base: number, percentual: number) => (base * percentual) / 100

/** Quanto `valor` representa de `base`, em %. Base zero → 0. */
export function percentualDe(valor: number | null | undefined, base: number | null | undefined): number {
  const b = Number(base) || 0
  return b ? r6(((Number(valor) || 0) / b) * 100) : 0
}

export function calcularAquisicao(b: BasePrecificacao, a: AjustesPrecificacao = {}): ResultadoAquisicao {
  const precoTabela = a.precoTabela ?? b.precoTabela ?? 0
  const desconto = a.descontoPercentual ?? percentualDe(b.desconto, precoTabela)
  const destaque = a.descontoDestaquePercentual ?? 0
  const mercadoria = r6(precoTabela * (1 - desconto / 100) * (1 - destaque / 100))

  const ipi = a.ipiPercentual != null ? r6(pct(mercadoria, a.ipiPercentual)) : b.ipi || 0
  const outras = a.outrasPercentual != null ? r6(pct(mercadoria, a.outrasPercentual)) : b.outras || 0

  const semFrete = (a.tipoFrete ?? b.tipoFrete) === '9'
  const frete = semFrete
    ? 0
    : a.freteValor != null
      ? a.freteValor
      : a.fretePercentual != null
        ? r6(pct(mercadoria, a.fretePercentual))
        : b.frete || 0

  const tipoSt = a.tipoSt ?? ((b.st || 0) > 0 ? 'nota' : 'sem')
  const st = tipoSt === 'sem' ? 0 : tipoSt === 'nota' ? b.st || 0 : r6(pct(mercadoria, a.stPercentual ?? 0))

  const creditoIcms = a.creditoIcmsPercentual != null ? r6(pct(mercadoria, a.creditoIcmsPercentual)) : b.creditoIcms || 0
  const creditoFrete = semFrete
    ? 0
    : a.creditoIcmsFretePercentual != null
      ? r6(pct(frete, a.creditoIcmsFretePercentual))
      : b.creditoIcmsFrete || 0
  const creditoPisCofins = a.pisCofinsPercentual != null ? r6(pct(mercadoria, a.pisCofinsPercentual)) : b.creditoPisCofins || 0

  const subtotal = r6(mercadoria + ipi + outras + frete + st - creditoIcms - creditoFrete - creditoPisCofins)
  const adicional = a.adicionalValor != null ? a.adicionalValor : a.adicionalPercentual != null ? r6(pct(subtotal, a.adicionalPercentual)) : 0
  const custo = r6(subtotal + adicional)

  let erro: string | null = null
  const percentuais = [desconto, destaque, a.ipiPercentual, a.outrasPercentual, a.fretePercentual, a.stPercentual, a.creditoIcmsPercentual, a.creditoIcmsFretePercentual, a.pisCofinsPercentual, a.adicionalPercentual]
  if (!(precoTabela > 0)) erro = 'Preço de tabela deve ser maior que zero.'
  else if (desconto < 0 || desconto > 100 || destaque < 0 || destaque > 100) erro = 'Desconto deve ficar entre 0% e 100%.'
  else if (percentuais.some((p) => p != null && p < 0) || [a.freteValor, a.adicionalValor].some((v) => v != null && v < 0)) erro = 'Valores e percentuais não podem ser negativos.'
  else if (!(custo > 0)) erro = 'O custo de aquisição ficou zerado ou negativo; confira créditos e descontos.'

  return { mercadoria, ipi, outras, frete, st, creditoIcms, creditoFrete, creditoPisCofins, subtotal, adicional, custo, erro }
}

/** Preço para a margem desejada; null se margem + encargos ≥ 100% ou dados inválidos. */
export function precoPorMargem(custo: number, encargos: number, margem: number | null | undefined): number | null {
  if (margem == null || !Number.isFinite(margem) || !(custo > 0)) return null
  const carga = (margem + (encargos || 0)) / 100
  if (carga >= 1) return null
  return r4(custo / (1 - carga))
}

/** Margem (%) que um preço dá sobre o custo, descontados os encargos de venda. */
export function margemPorPreco(custo: number, encargos: number, preco: number | null | undefined): number | null {
  if (preco == null || !(preco > 0) || !(custo > 0)) return null
  return r4((1 - custo / preco) * 100 - (encargos || 0))
}
