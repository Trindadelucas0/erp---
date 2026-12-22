/**
 * Precificação (Compras › Precificação): custo de aquisição detalhado e formação do preço de venda.
 *
 * Custo de aquisição, por unidade de estoque, pela última nota de entrada do produto:
 *   preço de tabela − desconto + IPI + frete + custos adicionais + ICMS ST
 *   (custos adicionais = "outras despesas" e seguro da nota, ex.: taxa de boleto; ICMS ST = o
 *   cobrado na nota, com o FCP do ST)
 *   − crédito de ICMS − crédito de PIS/COFINS − crédito de CBS/IBS
 *
 * Quando o crédito vale (o que não vira crédito fica dentro do custo):
 *   - ICMS ST por guia: NCM de ST (CST 60) e nota sem ST destacado. Calculado pela MVA do NCM:
 *     (mercadoria + IPI + frete + custos adicionais) × (1 + MVA) × alíquota interna − ICMS da nota.
 *     A MVA é usada como está no cadastro (se a compra pede MVA ajustada, cadastre a ajustada).
 *   - ICMS: empresa fora do Simples e NCM que não é de ST (CST 60). Vale o ICMS destacado na nota.
 *   - CBS (regra da reforma): empresa com CBS por fora. Vale a CBS destacada na nota; nota emitida
 *     antes de 2027 (CBS de teste ou sem destaque) usa a alíquota dos Parâmetros de Vendas sobre a
 *     mercadoria + frete, sem o ICMS destacado. Os campos se chamam "CbsIbs", mas a Precificação
 *     trabalha SÓ com a CBS: o IBS ainda não entra (o servidor zera a alíquota do IBS).
 *   - PIS/COFINS (regra antiga): só Lucro Real e NCM tributado, na mesma base.
 *
 * A Precificação trabalha SEMPRE na regra da reforma (CBS/IBS no lugar de PIS/COFINS), mesmo antes
 * de 01/01/2027: a empresa decidiu formar os preços já com a CBS. Ver dataDaPrecificacao.
 *
 * Encargos da venda (% do preço): os dos Parâmetros de Vendas, ajustados pelo NCM do produto:
 *   - ICMS da venda: alíquota interna do NCM (ou a padrão da empresa), com a redução de base do
 *     CST 20; zero nos CST 40, 41 e 60 e no Simples (o ICMS já está no DAS);
 *   - PIS e COFINS saem quando o NCM é monofásico, alíquota zero ou isento.
 *
 *   preço = custo ÷ (1 − (encargos% + lucro antes do IR%))
 *
 * A margem da tela é LÍQUIDA: o que sobra do preço depois do IRPJ e da CSLL. No Lucro Real eles
 * incidem sobre o lucro (t = IRPJ% + CSLL%), então lucro antes do IR = margem ÷ (1 − t). Margem
 * negativa é prejuízo: não paga IR, fica como está. Nos outros regimes t = 0.
 */
import { precoPorMargem, margemPorPreco } from '@/lib/calculo-precificacao'
import type { ParametrosFiscaisNcm } from '@/lib/ncm'
import { INICIO_REFORMA, cobraCbsIbsPorFora, ehSimples, encargosDaVenda, regraNaData, type ParametrizacaoCustos, type ParteEncargo } from '@/lib/parametrizacao-custos'
import { lerNumeroBr } from '@/lib/numero-brasileiro'

/** Data usada nas contas da Precificação: nunca antes do início da reforma (CBS/IBS desde já). */
export const dataDaPrecificacao = (hojeIso: string) => (hojeIso.slice(0, 10) < INICIO_REFORMA ? INICIO_REFORMA : hojeIso.slice(0, 10))

const r4 = (v: number) => Math.round(v * 10000) / 10000
const r2 = (v: number) => Math.round(v * 100) / 100
const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0)

/** O que a nota traz do item, já dividido pela quantidade na unidade de estoque (R$ por unidade). */
export type ItemDaNotaPorUnidade = {
  precoTabela: number
  desconto: number
  ipi: number
  frete: number
  outras: number
  st: number
  icms: number
  cbsIbs: number
  /** Frete de CT-e pago à parte: entra cheio no custo, fora das bases de crédito e de ST. */
  freteForaDaNota?: number
}

export type CustoDetalhado = {
  precoTabela: number
  desconto: number
  ipi: number
  frete: number
  outras: number
  st: number
  /** ST que a empresa paga por guia (nota sem ST destacado), calculado pela MVA do NCM. */
  stGuia: number
  /** true = produto de ST, nota sem ST e NCM sem MVA: o ST da guia ficou fora do custo. */
  stSemMva: boolean
  creditoIcms: number
  creditoPisCofins: number
  creditoCbsIbs: number
  /** true = a nota não destacou CBS/IBS e o crédito foi calculado pelas alíquotas dos parâmetros. */
  creditoCbsIbsCalculado: boolean
  custo: number
}

export function custoDeAquisicao(item: ItemDaNotaPorUnidade, p: ParametrizacaoCustos, ncm: ParametrosFiscaisNcm | null, dataIso: string, aliquotaIcmsInterna = 0): CustoDetalhado {
  const regra = regraNaData(dataIso)
  const simples = ehSimples(p.regimeTributario)
  const mercadoria = item.precoTabela - item.desconto
  const creditoIcms = !simples && ncm?.cstIcms !== '60' ? n(item.icms) : 0
  // Base dos dois créditos: mercadoria + frete, sem o ICMS destacado.
  const base = Math.max(0, mercadoria + item.frete - n(item.icms))
  const creditaPisCofins = regra === 'atual' && p.regimeTributario === 'lucro_real' && (ncm?.regimePisCofins ?? 'tributado') === 'tributado'
  const creditoPisCofins = creditaPisCofins ? (base * (n(p.pis) + n(p.cofins))) / 100 : 0
  const creditaCbsIbs = regra === 'reforma' && cobraCbsIbsPorFora(p.regimeTributario)
  const creditoCbsIbs = !creditaCbsIbs ? 0 : n(item.cbsIbs) > 0 ? n(item.cbsIbs) : (base * (n(p.aliquotaCbs) + n(p.aliquotaIbs))) / 100
  // Produto de ST que chegou sem ST na nota: a empresa paga a guia.
  //   base = (mercadoria + IPI + frete + custos adicionais) × (1 + MVA);  ST = base × alíquota interna − ICMS da nota
  const faltaSt = ncm?.cstIcms === '60' && !(item.st > 0)
  const mva = ncm?.mvaSt
  const temMva = typeof mva === 'number' && Number.isFinite(mva)
  const interna = n(ncm?.aliquotaIcmsInterna ?? aliquotaIcmsInterna)
  const stGuia = faltaSt && temMva ? Math.max(0, ((mercadoria + item.ipi + item.frete + item.outras) * (1 + (mva as number) / 100) * interna) / 100 - n(item.icms)) : 0
  const custo = mercadoria + item.ipi + item.frete + item.outras + item.st + stGuia + n(item.freteForaDaNota) - creditoIcms - creditoPisCofins - creditoCbsIbs
  return {
    precoTabela: r4(item.precoTabela),
    desconto: r4(item.desconto),
    ipi: r4(item.ipi),
    frete: r4(item.frete + n(item.freteForaDaNota)),
    outras: r4(item.outras),
    st: r4(item.st),
    stGuia: r4(stGuia),
    stSemMva: faltaSt && !temMva,
    creditoIcms: r4(creditoIcms),
    creditoPisCofins: r4(creditoPisCofins),
    creditoCbsIbs: r4(creditoCbsIbs),
    creditoCbsIbsCalculado: creditaCbsIbs && !(n(item.cbsIbs) > 0),
    custo: r4(custo),
  }
}

export type EncargosDoProduto = {
  total: number
  partes: ParteEncargo[]
  /** IRPJ + CSLL, em % do lucro (Lucro Real); 0 nos outros regimes. */
  sobreLucro: number
  partesSobreLucro: ParteEncargo[]
}

/** Encargos de uma conta de preço: só o total (% do preço) ou o total mais o IR sobre o lucro. */
export type EncargosDaConta = number | { total: number; sobreLucro?: number }
const abrir = (e: EncargosDaConta) => (typeof e === 'number' ? { total: e, t: 0 } : { total: e.total, t: Math.min(Math.max(n(e.sobreLucro), 0), 99.99) / 100 })

/** Lucro antes do IR (% do preço) que deixa a margem líquida pedida. */
export const lucroAntesDoIr = (margemLiquida: number, encargos: EncargosDaConta) => (margemLiquida > 0 ? margemLiquida / (1 - abrir(encargos).t) : margemLiquida)

/** Encargos da venda do produto: os dos Parâmetros de Vendas, ajustados pelo NCM. */
export function encargosDoProduto(p: ParametrizacaoCustos, ncm: ParametrosFiscaisNcm | null, aliquotaIcmsInterna: number, dataIso: string): EncargosDoProduto {
  const gerais = encargosDaVenda(p, dataIso)
  const semPisCofins = !!ncm && ncm.regimePisCofins !== 'tributado'
  const semIbs = !(n(p.aliquotaIbs) > 0)
  const filtradas = gerais.partes.filter((x) => !(semPisCofins && (x.rotulo === 'PIS' || x.rotulo === 'COFINS')))
  // Sem IBS na conta, o rótulo fala só da CBS.
  const partes = semIbs ? filtradas.map((x) => (x.rotulo === 'CBS + IBS (dentro do preço)' ? { ...x, rotulo: 'CBS (dentro do preço)' } : x)) : filtradas
  if (!ehSimples(p.regimeTributario)) {
    const cst = ncm?.cstIcms ?? '00'
    const semIcms = cst === '40' || cst === '41' || cst === '60'
    const aliquota = semIcms ? 0 : n(ncm?.aliquotaIcmsInterna ?? aliquotaIcmsInterna)
    const efetiva = cst === '20' ? aliquota * (1 - n(ncm?.reducaoBaseIcms) / 100) : aliquota
    if (efetiva > 0) partes.unshift({ rotulo: cst === '20' ? 'ICMS da venda (base reduzida)' : 'ICMS da venda', valor: r4(efetiva) })
  }
  return { total: r4(partes.reduce((s, x) => s + x.valor, 0)), partes, sobreLucro: gerais.sobreLucro, partesSobreLucro: gerais.partesSobreLucro }
}

export const ARREDONDAMENTOS = [
  { valor: 'nenhum', rotulo: 'Sem arredondar' },
  { valor: 'noventa', rotulo: 'Terminar em ,90' },
  { valor: 'cinco', rotulo: 'Múltiplo de 0,05' },
] as const
export type Arredondamento = (typeof ARREDONDAMENTOS)[number]['valor']

/** Arredonda sempre para cima (ou mantém), para a margem pedida não ser cortada. */
export function arredondarPreco(valor: number, modo: Arredondamento): number {
  if (!(valor > 0)) return 0
  if (modo === 'noventa') {
    const base = Math.floor(valor) + 0.9
    return r2(base + 1e-9 < valor ? base + 1 : base)
  }
  if (modo === 'cinco') return r2(Math.ceil(valor * 20 - 1e-9) / 20)
  return r2(valor)
}

/** Preço para a margem líquida pedida, já arredondado; null quando encargos + lucro chegam a 100%. */
export function precoDaMargem(custo: number, encargos: EncargosDaConta, margem: number, modo: Arredondamento = 'nenhum'): number | null {
  const preco = precoPorMargem(custo, abrir(encargos).total, lucroAntesDoIr(margem, encargos))
  return preco == null ? null : arredondarPreco(preco, modo)
}

/** Margem líquida (%) que o preço deixa, depois do IR sobre o lucro, com 2 casas; null sem custo ou sem preço. */
export function margemDoPreco(custo: number, encargos: EncargosDaConta, preco: number): number | null {
  const { total, t } = abrir(encargos)
  const bruta = margemPorPreco(custo, total, preco)
  return bruta == null ? null : r2(bruta > 0 ? bruta * (1 - t) : bruta)
}

/** Lê o que a pessoa digitou (regra do ponto em lib/numero-brasileiro); null quando não é número. */
export function lerNumero(texto: string): number | null {
  return lerNumeroBr(texto)
}

export const formatarNumero = (v: number | null | undefined, casas = 2) =>
  v == null || !Number.isFinite(v) ? '' : v.toLocaleString('pt-BR', { minimumFractionDigits: casas, maximumFractionDigits: casas })

// ─── O que a tela recebe ─────────────────────────────────────────────────────

export type LinhaPrecificacao = {
  produtoId: string
  sku: string
  nome: string
  marca: string
  ncm: string
  /** Texto da situação fiscal do NCM (ex.: "ICMS já pago por ST"). */
  ncmSituacao: string
  fornecedorIds: string[]
  /** 'nota' = custo aberto pela última nota; 'nota-sem-detalhe' = nota antiga, só o total; 'cadastro' = custo do cadastro. */
  origemCusto: 'nota' | 'nota-sem-detalhe' | 'cadastro' | 'sem-custo'
  origemTexto: string
  recebimentoId: string | null
  detalhe: CustoDetalhado | null
  custo: number
  custoMedio: number | null
  encargos: EncargosDoProduto
  precoAtual: number | null
  margemAtual: number | null
  /** Custo usado na última vez em que o preço foi gravado pela Precificação. */
  custoNoUltimoPreco: number | null
  custoMudou: boolean
}

export type NotaDaPrecificacao = { id: string; numero: string; numeroNota: string; fornecedorNome: string; data: string; produtoIds: string[] }

export type DadosPrecificacao = {
  linhas: LinhaPrecificacao[]
  notas: NotaDaPrecificacao[]
  fornecedores: { id: string; nome: string }[]
  margemMinima: number | null
  regra: 'atual' | 'reforma'
  parametrizacaoCadastrada: boolean
  /** Regra da reforma sem a alíquota da CBS nos Parâmetros de Vendas: encargos e créditos ficam incompletos. */
  faltaAliquotaCbs: boolean
  podeGravar: boolean
}
