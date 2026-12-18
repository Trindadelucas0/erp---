/**
 * Recebíveis de cartão: o que a adquirente paga, quando e quanto fica retido.
 *
 * A configuração do cartão (Configurações › Financeiro › Cartões de pagamento) tem uma
 * linha de taxa por quantidade de parcelas: taxa (%), valor fixo (R$) e prazo (dias).
 *  - Retenção = total × taxa% + valor fixo, rateada entre as parcelas.
 *  - 1ª parcela cai no prazo da linha; as seguintes, de 30 em 30 dias depois dela.
 *  - Débito é sempre 1x.
 */

export type TaxaCartao = {
  numeroParcelas: number
  taxaPercentual: number
  prazoDias: number
  valorFixo: number
}

export type ConfigCartao = {
  id: string
  nomeExibicao: string
  tipo: 'credito' | 'debito' | string
  ativo: boolean
  permitirParcelamento: boolean
  adquirenteId: string
  adquirente?: { id: string; nome: string } | null
  taxas: TaxaCartao[]
}

export type ParcelaRecebivel = {
  numero: number
  vencimento: string
  valorBruto: number
  valorRetido: number
  valorLiquido: number
}

export type RecebiveisCartao = {
  numeroParcelas: number
  taxa: TaxaCartao
  totalBruto: number
  totalRetido: number
  totalLiquido: number
  parcelas: ParcelaRecebivel[]
  /** Escrito na tela quando a bandeira não tem taxa cadastrada para essas parcelas. */
  aviso?: string
}

const arred = (v: number) => Math.round(v * 100) / 100

export function somarDiasIso(iso: string, dias: number): string {
  const [a, m, d] = iso.slice(0, 10).split('-').map(Number)
  const data = new Date(a, m - 1, d + dias)
  return `${data.getFullYear()}-${String(data.getMonth() + 1).padStart(2, '0')}-${String(data.getDate()).padStart(2, '0')}`
}

/** Divide o valor em partes proporcionais aos pesos; a última leva a diferença de centavos. */
export function ratearCentavos(valor: number, pesos: number[]): number[] {
  const soma = pesos.reduce((s, p) => s + p, 0)
  if (!pesos.length) return []
  if (soma <= 0) return pesos.map((_, i) => (i === pesos.length - 1 ? arred(valor) : 0))
  let usado = 0
  return pesos.map((p, i) => {
    if (i === pesos.length - 1) return arred(valor - usado)
    const parte = arred((valor * p) / soma)
    usado = arred(usado + parte)
    return parte
  })
}

/** Forma de pagamento do caixa → tipo de cartão da configuração. */
export function tipoCartaoDaForma(forma: string): 'credito' | 'debito' | null {
  if (forma === 'cartao_credito') return 'credito'
  if (forma === 'cartao_debito') return 'debito'
  return null
}

export function rotuloCartao(c: Pick<ConfigCartao, 'nomeExibicao' | 'adquirente'>): string {
  return c.adquirente?.nome ? `${c.nomeExibicao} (${c.adquirente.nome})` : c.nomeExibicao
}

/**
 * O cartão tem taxa cadastrada para `n` parcelas? Só serve para preferir, na escolha
 * automática, a bandeira com taxa; não bloqueia o recebimento.
 */
export function cartaoAceitaParcelas(cartao: ConfigCartao, n: number): boolean {
  if (cartao.ativo === false) return false
  const parcelas = cartao.tipo === 'debito' ? 1 : Math.max(1, Math.floor(Number(n) || 1))
  return (cartao.taxas ?? []).some((t) => Number(t.numeroParcelas) === parcelas)
}

/**
 * Cartão do caixa: o que a pessoa escolheu ou, sem escolha, o primeiro com taxa cadastrada
 * para as parcelas (assim 2x não cai, sem necessidade, num cartão cadastrado só para 1x).
 */
export function escolherCartao<C extends ConfigCartao>(cartoes: readonly C[], escolhidoId: string, parcelas: number): C | null {
  return cartoes.find((c) => c.id === escolhidoId) ?? cartoes.find((c) => cartaoAceitaParcelas(c, parcelas)) ?? cartoes[0] ?? null
}

const semAcento = (t: string) => t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()

/**
 * TEF: cartão cadastrado da bandeira que o pinpad devolveu (ex.: "VISA" → "Visa Crédito"),
 * preferindo o que tem taxa para as parcelas. Sem bandeira ou sem cadastro dela → null.
 */
export function cartaoDaBandeira<C extends ConfigCartao>(cartoes: readonly C[], bandeira: string | null | undefined, parcelas: number): C | null {
  const alvo = semAcento(String(bandeira ?? '').trim())
  if (!alvo) return null
  const daBandeira = cartoes.filter((c) => c.ativo !== false && semAcento(c.nomeExibicao).includes(alvo))
  return daBandeira.find((c) => cartaoAceitaParcelas(c, parcelas)) ?? daBandeira[0] ?? null
}

/** Calcula as parcelas a receber da adquirente, ou explica por que não dá. */
export function calcularRecebiveisCartao(
  cartao: ConfigCartao,
  total: number,
  parcelasPedidas: number,
  dataVenda: string
): RecebiveisCartao | { erro: string } {
  const nome = rotuloCartao(cartao)
  if (!cartao.ativo) return { erro: `O cartão ${nome} está inativo.` }
  const bruto = arred(total)
  if (!(bruto > 0)) return { erro: 'O valor da venda precisa ser maior que zero.' }
  const n = cartao.tipo === 'debito' ? 1 : Math.max(1, Math.floor(Number(parcelasPedidas) || 1))
  // A bandeira não trava o recebimento (quem trava é a condição e o custo dela). Sem taxa
  // cadastrada para n parcelas, o recebível sai sem retenção, no prazo da linha de 1x (ou 30
  // dias), com aviso para cadastrar a taxa.
  const taxas = cartao.taxas ?? []
  const taxa = taxas.find((t) => Number(t.numeroParcelas) === n)
  const aviso = taxa
    ? undefined
    : `O cartão ${nome} não tem taxa cadastrada para ${n}x: o recebível foi calculado sem retenção. Cadastre em Configurações › Financeiro › Cartões de pagamento.`
  const base = taxa ?? taxas.find((t) => Number(t.numeroParcelas) === 1)
  const taxaPercentual = taxa ? Number(taxa.taxaPercentual) || 0 : 0
  const valorFixo = taxa ? Number(taxa.valorFixo) || 0 : 0
  const prazoDias = Math.max(0, Math.floor(Number(base?.prazoDias ?? 30) || 0))
  const totalRetido = Math.min(bruto, arred((bruto * taxaPercentual) / 100 + valorFixo))
  const brutos = ratearCentavos(bruto, Array.from({ length: n }, () => 1))
  const retidos = ratearCentavos(totalRetido, brutos)
  const parcelas = brutos.map((valorBruto, i) => ({
    numero: i + 1,
    vencimento: somarDiasIso(dataVenda, prazoDias + 30 * i),
    valorBruto,
    valorRetido: retidos[i],
    valorLiquido: arred(valorBruto - retidos[i]),
  }))
  return {
    numeroParcelas: n,
    taxa: { numeroParcelas: n, taxaPercentual, prazoDias, valorFixo },
    totalBruto: bruto,
    totalRetido,
    totalLiquido: arred(bruto - totalRetido),
    parcelas,
    ...(aviso ? { aviso } : {}),
  }
}
