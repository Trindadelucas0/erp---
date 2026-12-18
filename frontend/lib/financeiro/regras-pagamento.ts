/**
 * Regras de pagamento no caixa.
 *
 * O custo para a empresa fica na condição de pagamento (Configurações › Financeiro › Condições
 * de Pagamento): um custo (%) para as formas sem parcela e, no cartão de crédito, um custo
 * para cada quantidade de parcelas. Com isso:
 *  - o caixa não recebe em pagamento mais caro que o negociado no orçamento (ex.: negociado
 *    crédito em 1x, cliente quer 12x);
 *  - o crédito do cliente que veio de uma venda paga em condição cara não entra em venda
 *    negociada em condição mais barata (ex.: devolução de venda em 12x usada no dinheiro).
 * As duas travas ligam/desligam em Configurações › Vendas › Parâmetros de vendas.
 */

export type RegrasPagamento = {
  /** Não receber em pagamento de custo maior que o negociado no orçamento. */
  travarFormaMaisCara: boolean
  /** Não usar crédito do cliente que veio de venda de custo maior que o negociado. */
  travarCreditoDeFormaMaisCara: boolean
}

export const REGRAS_PAGAMENTO_PADRAO: RegrasPagamento = {
  travarFormaMaisCara: true,
  travarCreditoDeFormaMaisCara: true,
}

export function normalizarRegrasPagamento(bruto: unknown): RegrasPagamento {
  const obj = (bruto && typeof bruto === 'object' ? bruto : {}) as Record<string, unknown>
  return {
    travarFormaMaisCara: typeof obj.travarFormaMaisCara === 'boolean' ? obj.travarFormaMaisCara : REGRAS_PAGAMENTO_PADRAO.travarFormaMaisCara,
    travarCreditoDeFormaMaisCara:
      typeof obj.travarCreditoDeFormaMaisCara === 'boolean'
        ? obj.travarCreditoDeFormaMaisCara
        : REGRAS_PAGAMENTO_PADRAO.travarCreditoDeFormaMaisCara,
  }
}

/** Mensagem de erro, ou null se as regras podem ser gravadas. */
export function validarRegrasPagamento(bruto: unknown): string | null {
  if (bruto === undefined) return null
  if (!bruto || typeof bruto !== 'object') return 'Regras de pagamento inválidas.'
  const obj = bruto as Record<string, unknown>
  for (const campo of ['travarFormaMaisCara', 'travarCreditoDeFormaMaisCara'] as const) {
    if (obj[campo] !== undefined && typeof obj[campo] !== 'boolean') return 'Regras de pagamento: marque sim ou não em cada trava.'
  }
  return null
}

/** Custos cadastrados na condição de pagamento do orçamento. */
export type CustoDaCondicao = {
  /** Nome da condição, para os textos. */
  nome?: string | null
  /** Custo (%) das formas sem parcela (dinheiro, Pix, débito, boleto). */
  custoPercentual: number
  /** Cartão de crédito: custo (%) por quantidade de parcelas (posição 0 = 1x). */
  custoParcelas: readonly number[]
  /** Formas da condição. Sem isto, todas as formas usam os custos acima (cadastro antigo). */
  formas?: readonly string[]
  /**
   * Formas fora da condição: custo (%) pelo cadastro das outras condições ativas daquela forma
   * (o maior, se houver mais de uma). Forma sem condição cadastrada fica de fora: custo desconhecido.
   */
  custoOutrasFormas?: Readonly<Record<string, number>>
  /** Crédito fora da condição: custo (%) por parcela (posição 0 = 1x), pelas condições de crédito. */
  custoOutrasParcelas?: readonly number[]
}

/**
 * Custo (%) de receber nessa forma/parcelas. Na forma da condição, o cadastrado nela; fora dela,
 * o das outras condições daquela forma; null quando não há custo cadastrado para ela.
 * Crédito do cliente custa 0.
 */
export function custoConhecido(custos: CustoDaCondicao, forma: string | null | undefined, parcelas?: number | null): number | null {
  if (forma === 'credito_cliente') return 0
  const n = Math.max(1, Math.floor(Number(parcelas) || 1))
  if (!custos.formas || (forma && custos.formas.includes(forma))) {
    if (forma === 'cartao_credito' && custos.custoParcelas.length) {
      // Além da tabela (não deveria acontecer): vale o custo da última parcela cadastrada.
      return Number(custos.custoParcelas[Math.min(n, custos.custoParcelas.length) - 1]) || 0
    }
    return Number(custos.custoPercentual) || 0
  }
  if (forma === 'cartao_credito') {
    const tabela = custos.custoOutrasParcelas ?? []
    return n <= tabela.length ? Number(tabela[n - 1]) || 0 : null
  }
  const custo = forma ? custos.custoOutrasFormas?.[forma] : undefined
  return typeof custo === 'number' ? custo : null
}

/** Custo (%) de receber nessa forma/parcelas; sem custo cadastrado conta 0. */
export function custoDoPagamento(custos: CustoDaCondicao, forma: string | null | undefined, parcelas?: number | null): number {
  return custoConhecido(custos, forma, parcelas) ?? 0
}

const ROTULOS: Record<string, string> = {
  dinheiro: 'Dinheiro',
  pix: 'Pix',
  cartao_debito: 'Cartão de débito',
  cartao_credito: 'Cartão de crédito',
  boleto: 'Boleto',
}

/** "Cartão de crédito em 12x", "Pix"… */
export function rotuloPagamento(forma: string, parcelas?: number | null): string {
  const nome = ROTULOS[forma] ?? forma
  return forma === 'cartao_credito' && parcelas ? `${nome} em ${parcelas}x` : nome
}

export type PagamentoNegociado = {
  /** Forma negociada; '' quando a condição aceita várias e o vendedor não fixou as parcelas. */
  forma: string
  parcelas: number | null
  /** Custo (%) do que foi negociado: o teto do que o caixa pode receber. */
  custo: number
  rotulo: string
}

type OrcamentoNegociado = {
  formasPagamento?: unknown
  parcelasEscolhidas?: unknown
  parcelasCredito?: unknown
}

/**
 * O que foi negociado no orçamento, para comparar com o que o caixa quer receber. O preço do
 * orçamento é o do pagamento negociado e não muda no caixa; o cliente pode trocar para outro
 * pagamento de custo igual ou menor (ex.: negociado Pix com o mesmo custo do crédito em 6x →
 * 6x passa; 7x, mais caro, não).
 *  - Parcelas do crédito escolhidas pelo vendedor → crédito nessas parcelas.
 *  - Sem parcelas escolhidas e a condição aceita outras formas → o custo dessas formas (o
 *    preço do orçamento é o delas).
 *  - Condição só de crédito, sem parcelas escolhidas → crédito em 1x.
 *  - Orçamento sem condição cadastrada (antigo) → null: nada é travado.
 */
export function pagamentoNegociado(o: OrcamentoNegociado, custos: CustoDaCondicao | null | undefined): PagamentoNegociado | null {
  if (!custos) return null
  const formas = Array.isArray(o.formasPagamento) ? o.formasPagamento.filter((f): f is string => typeof f === 'string' && f in ROTULOS) : []
  if (!formas.length) return null
  const aceitaCredito = formas.includes('cartao_credito')
  const escolhidas = Math.floor(Number(o.parcelasEscolhidas)) || 0
  const noCredito = (n: number): PagamentoNegociado => ({
    forma: 'cartao_credito',
    parcelas: n,
    custo: custoDoPagamento(custos, 'cartao_credito', n),
    rotulo: rotuloPagamento('cartao_credito', n),
  })
  if (aceitaCredito && escolhidas >= 1) return noCredito(escolhidas)
  const outras = formas.filter((f) => f !== 'cartao_credito')
  if (!outras.length) return noCredito(1)
  return {
    forma: outras.length === 1 ? outras[0] : '',
    parcelas: null,
    custo: custoDoPagamento(custos, outras[0]),
    rotulo: outras.map((f) => ROTULOS[f]).join(', '),
  }
}

const TOLERANCIA = 0.0001

/** Recusa (texto) se o pagamento custa mais para a empresa que o negociado; '' se pode. */
export function recusaFormaMaisCara(
  regras: RegrasPagamento,
  negociado: PagamentoNegociado | null,
  custos: CustoDaCondicao | null | undefined,
  forma: string,
  parcelas?: number | null
): string {
  if (!regras.travarFormaMaisCara || !negociado || !custos || !(forma in ROTULOS)) return ''
  const custo = custoConhecido(custos, forma, parcelas)
  if (custo === null) {
    return `${rotuloPagamento(forma, parcelas)} não tem custo cadastrado (nenhuma condição de pagamento ativa cobre). Cadastre a condição em Configurações › Financeiro › Condições de Pagamento ou receba no negociado (${negociado.rotulo}).`
  }
  if (custo <= negociado.custo + TOLERANCIA) return ''
  const pct = (v: number) => `${v.toLocaleString('pt-BR')}%`
  return `${rotuloPagamento(forma, parcelas)} custa mais para a empresa (${pct(custo)}) que o negociado no orçamento (${negociado.rotulo}, ${pct(negociado.custo)}). Receba no que foi negociado ou em outro de custo igual ou menor, ou peça ao vendedor para renegociar o orçamento.`
}

/**
 * O caixa pode receber nesta forma? Cada condição tem uma forma; o caixa troca para outra
 * se ela custa para a empresa igual ou menos que o negociado (trava de Parâmetros de vendas).
 *  - Orçamento sem condição (antigo), forma da condição ou crédito do cliente → pode.
 *  - Boleto fora da condição → não (os prazos do boleto vêm da condição).
 *  - Trava desligada → pode; ligada → compara o custo (recusaFormaMaisCara).
 */
export function recusaFormaNoCaixa(
  regras: RegrasPagamento,
  formasAceitas: readonly string[] | null | undefined,
  negociado: PagamentoNegociado | null,
  custos: CustoDaCondicao | null | undefined,
  forma: string,
  parcelas?: number | null
): string {
  if (!formasAceitas?.length || formasAceitas.includes(forma) || forma === 'credito_cliente') return ''
  if (forma === 'boleto') return 'Boleto só é recebido quando a condição do orçamento é de boleto (os prazos vêm dela). Peça ao vendedor para trocar a condição.'
  if (!regras.travarFormaMaisCara) return ''
  if (!negociado || !custos) return `${rotuloPagamento(forma)} não é a forma da condição deste orçamento.`
  return recusaFormaMaisCara(regras, negociado, custos, forma, parcelas)
}

/** Custo da venda que gerou o crédito (gravado na conta de crédito, na devolução). */
export type OrigemDoCredito = { custo: number; rotulo: string }

/**
 * Pagamento mais caro de um pedido (dividido: a parte mais cara), pelos custos da condição
 * dele, para marcar o crédito gerado na devolução. Sem condição ou sem pagamento → null
 * (crédito sem trava).
 */
export function origemDoCredito(
  pagamento: { forma?: unknown; numeroParcelas?: unknown; partes?: unknown } | null | undefined,
  custos: CustoDaCondicao | null | undefined
): OrigemDoCredito | null {
  if (!pagamento || !custos) return null
  const partes = Array.isArray(pagamento.partes) ? (pagamento.partes as Array<{ forma?: unknown; numeroParcelas?: unknown }>) : []
  const candidatas = (partes.length ? partes : [pagamento])
    .map((p) => ({ forma: String(p.forma ?? ''), parcelas: Math.floor(Number(p.numeroParcelas)) || null }))
    .filter((p) => p.forma in ROTULOS)
    .map((p) => {
      const parcelas = p.forma === 'cartao_credito' ? p.parcelas ?? 1 : null
      return { custo: custoDoPagamento(custos, p.forma, parcelas), rotulo: rotuloPagamento(p.forma, parcelas) }
    })
  if (!candidatas.length) return null
  return candidatas.reduce((maior, c) => (c.custo > maior.custo ? c : maior))
}

/** O crédito (pela origem) pode ser usado numa venda com esse negociado? */
export function creditoPodeSerUsado(regras: RegrasPagamento, negociado: PagamentoNegociado | null, origem: OrigemDoCredito | null | undefined): boolean {
  if (!regras.travarCreditoDeFormaMaisCara || !negociado || !origem) return true
  return (Number(origem.custo) || 0) <= negociado.custo + TOLERANCIA
}
