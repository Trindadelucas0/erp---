/**
 * Resumo das taxas de um cartão para a lista de Configurações › Financeiro › Cartões de Pagamento.
 *
 * A taxa vira retenção no contas a receber (total × taxa% + valor fixo). Quando falta a linha do
 * número de parcelas da venda, o recebível sai SEM retenção — por isso a lista avisa o que falta.
 */

export const MAXIMO_PARCELAS_CARTAO = 24

type TaxaResumo = { numeroParcelas: number; taxaPercentual: number; valorFixo?: number }

type CartaoResumo = {
  tipo: string
  permitirParcelamento?: boolean
  taxas: TaxaResumo[]
}

export type ResumoTaxasCartao = {
  /** Ex.: "1x 3,00% · até 12x 5,90%". */
  texto: string
  /** Avisos escritos: parcelas sem taxa no meio da faixa e linhas com taxa zero. */
  avisos: string[]
}

function percentual(valor: number): string {
  return `${valor.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 4 })}%`
}

/** "2x, 3x e 5x" → agrupa sequências: "2x a 3x e 5x". */
export function faixasDeParcelas(numeros: number[]): string {
  const ordenados = [...new Set(numeros)].sort((a, b) => a - b)
  const faixas: string[] = []
  for (let i = 0; i < ordenados.length; i += 1) {
    let fim = i
    while (fim + 1 < ordenados.length && ordenados[fim + 1] === ordenados[fim] + 1) fim += 1
    faixas.push(fim > i ? `${ordenados[i]}x a ${ordenados[fim]}x` : `${ordenados[i]}x`)
    i = fim
  }
  if (faixas.length <= 1) return faixas.join('')
  return `${faixas.slice(0, -1).join(', ')} e ${faixas[faixas.length - 1]}`
}

function linha(t: TaxaResumo, prefixo: string): string {
  const fixo = Number(t.valorFixo) || 0
  const fixoTexto = fixo > 0 ? ` + R$ ${fixo.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : ''
  return `${prefixo} ${percentual(Number(t.taxaPercentual) || 0)}${fixoTexto}`
}

export function resumoTaxasCartao(cartao: CartaoResumo): ResumoTaxasCartao {
  const taxas = [...(cartao.taxas ?? [])].sort((a, b) => a.numeroParcelas - b.numeroParcelas)
  if (!taxas.length) return { texto: 'Sem taxa', avisos: ['nenhuma taxa cadastrada: a venda entra sem retenção'] }

  const avisos: string[] = []
  const zeradas = taxas.filter((t) => !(Number(t.taxaPercentual) > 0) && !(Number(t.valorFixo) > 0)).map((t) => t.numeroParcelas)
  if (zeradas.length) avisos.push(`taxa zero em ${faixasDeParcelas(zeradas)} (sem retenção)`)

  const primeira = taxas[0]
  const ultima = taxas[taxas.length - 1]
  if (cartao.tipo === 'debito' || taxas.length === 1) {
    if (primeira.numeroParcelas !== 1) avisos.push('sem taxa para 1x')
    return { texto: linha(primeira, `${primeira.numeroParcelas}x`), avisos }
  }

  const cadastradas = new Set(taxas.map((t) => t.numeroParcelas))
  const faltam: number[] = []
  for (let n = 1; n < ultima.numeroParcelas; n += 1) if (!cadastradas.has(n)) faltam.push(n)
  if (faltam.length) avisos.push(`sem taxa para ${faixasDeParcelas(faltam)}`)

  return { texto: `${linha(primeira, `${primeira.numeroParcelas}x`)} · ${linha(ultima, `até ${ultima.numeroParcelas}x`)}`, avisos }
}
