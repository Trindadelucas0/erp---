/**
 * Parametrização de custos de venda (Configurações › Vendas), já na regra da reforma
 * tributária do consumo (EC 132/2023 e LC 214/2025).
 *
 * Transição que importa para a formação de preço:
 * - até 31/12/2026: PIS e COFINS sobre a venda (CBS 0,9% e IBS 0,1% de 2026 são só teste, compensados);
 * - a partir de 01/01/2027: PIS e COFINS extintos; a CBS entra no lugar; o IBS fica em 0,1%
 *   (0,05% estadual + 0,05% municipal) em 2027 e 2028; o IPI é zerado (exceto Zona Franca);
 * - de 2029 a 2032 ICMS e ISS caem 10% ao ano enquanto o IBS sobe; em 2033 só IBS/CBS.
 *
 * Imposto de renda e contribuição social: no Lucro Real incidem sobre o LUCRO (ex.: 25% + 9%),
 * não sobre o faturamento — ficam fora da soma dos encargos e vêm em "sobreLucro". No Lucro
 * Presumido são um percentual da receita (ex.: 1,20% + 1,08%) e entram na soma.
 *
 * CBS e IBS são cobrados "por fora" (não entram na própria base). Se o preço de prateleira já
 * inclui o tributo, a parte dele dentro do preço é t ÷ (1 + t).
 */

export const INICIO_REFORMA = '2027-01-01'

export const REGIMES_TRIBUTARIOS = [
  { valor: 'lucro_real', rotulo: 'Lucro Real' },
  { valor: 'lucro_presumido', rotulo: 'Lucro Presumido' },
  { valor: 'simples_nacional', rotulo: 'Simples Nacional (IBS/CBS dentro do DAS)' },
  { valor: 'simples_regime_regular', rotulo: 'Simples Nacional com IBS/CBS por fora (regime regular)' },
] as const

export type RegimeTributario = (typeof REGIMES_TRIBUTARIOS)[number]['valor']

export type ParametrizacaoCustos = {
  regimeTributario: RegimeTributario
  /** Valem só até 31/12/2026. */
  pis: number | null
  cofins: number | null
  impRendaSupSimples: number | null
  contribuicaoSocial: number | null
  custoFixo: number | null
  comissao: number | null
  /** Margem mínima (%) na Precificação: abaixo dela a tela avisa. Vazio = sem aviso. */
  margemMinima: number | null
  /** Valem a partir de 01/01/2027. */
  aliquotaCbs: number | null
  aliquotaIbs: number | null
  precoIncluiCbsIbs: boolean
  jurosMensaisCustoFinanOperac: number | null
  validadeOrcamentoDias: number
  chavePix: string | null
  /**
   * Conta (banco) onde o Pix recebido no caixa entra nas movimentações financeiras.
   * Escolhida em Configurações › Integrações › Bancos (serviço Pix) (rota /contas/conta-pix).
   */
  contaPixId: string | null
}

export const PARAMETRIZACAO_PADRAO: ParametrizacaoCustos = {
  regimeTributario: 'lucro_presumido',
  pis: null,
  cofins: null,
  impRendaSupSimples: null,
  contribuicaoSocial: null,
  custoFixo: null,
  comissao: null,
  margemMinima: null,
  aliquotaCbs: null,
  aliquotaIbs: 0.1,
  precoIncluiCbsIbs: true,
  jurosMensaisCustoFinanOperac: null,
  validadeOrcamentoDias: 14,
  chavePix: null,
  contaPixId: null,
}

export function ehSimples(regime: RegimeTributario): boolean {
  return regime === 'simples_nacional' || regime === 'simples_regime_regular'
}

/** CBS/IBS entram no cálculo (fora do DAS) a partir de 2027. */
export function cobraCbsIbsPorFora(regime: RegimeTributario): boolean {
  return regime !== 'simples_nacional'
}

export function regraNaData(dataIso: string): 'atual' | 'reforma' {
  return dataIso.slice(0, 10) >= INICIO_REFORMA ? 'reforma' : 'atual'
}

const r4 = (n: number) => Math.round(n * 10000) / 10000
const v = (n: number | null | undefined) => (typeof n === 'number' && Number.isFinite(n) ? n : 0)

export type ParteEncargo = { rotulo: string; valor: number }
export type EncargosDaVenda = {
  /** % do preço de venda. */
  total: number
  partes: ParteEncargo[]
  /** % do LUCRO (IRPJ + CSLL no Lucro Real); 0 nos outros regimes. */
  sobreLucro: number
  partesSobreLucro: ParteEncargo[]
  regra: 'atual' | 'reforma'
}

/** No Lucro Real o IRPJ e a CSLL são sobre o lucro, não sobre o faturamento. */
export const irSobreLucro = (regime: RegimeTributario) => regime === 'lucro_real'

/** Percentual do preço de venda consumido por tributos e custos de venda na data informada. */
export function encargosDaVenda(p: ParametrizacaoCustos, dataIso: string): EncargosDaVenda {
  const regra = regraNaData(dataIso)
  const simples = ehSimples(p.regimeTributario)
  const partes: ParteEncargo[] = []
  const somar = (rotulo: string, valor: number) => {
    if (valor > 0) partes.push({ rotulo, valor: r4(valor) })
  }

  if (regra === 'atual' && !simples) {
    somar('PIS', v(p.pis))
    somar('COFINS', v(p.cofins))
  }
  if (regra === 'reforma' && cobraCbsIbsPorFora(p.regimeTributario) && p.precoIncluiCbsIbs) {
    const t = (v(p.aliquotaCbs) + v(p.aliquotaIbs)) / 100
    somar('CBS + IBS (dentro do preço)', (t / (1 + t)) * 100)
  }
  const partesSobreLucro: ParteEncargo[] = []
  if (irSobreLucro(p.regimeTributario)) {
    if (v(p.impRendaSupSimples) > 0) partesSobreLucro.push({ rotulo: 'Imposto de renda', valor: r4(v(p.impRendaSupSimples)) })
    if (v(p.contribuicaoSocial) > 0) partesSobreLucro.push({ rotulo: 'Contribuição social', valor: r4(v(p.contribuicaoSocial)) })
  } else {
    somar(simples ? 'Simples Nacional (DAS)' : 'Imposto de renda', v(p.impRendaSupSimples))
    if (!simples) somar('Contribuição social', v(p.contribuicaoSocial))
  }
  somar('Custo fixo', v(p.custoFixo))
  somar('Comissão', v(p.comissao))

  return {
    total: r4(partes.reduce((s, x) => s + x.valor, 0)),
    partes,
    sobreLucro: r4(partesSobreLucro.reduce((s, x) => s + x.valor, 0)),
    partesSobreLucro,
    regra,
  }
}

export type ErrosParametrizacao = Partial<Record<keyof ParametrizacaoCustos, string>>

/** Junta o salvo com o padrão, descartando campos estranhos (dados antigos ficam compatíveis). */
export function normalizarParametrizacao(salvo: unknown): ParametrizacaoCustos {
  const s = (salvo && typeof salvo === 'object' ? salvo : {}) as Record<string, unknown>
  const p: ParametrizacaoCustos = { ...PARAMETRIZACAO_PADRAO }
  for (const chave of Object.keys(PARAMETRIZACAO_PADRAO) as (keyof ParametrizacaoCustos)[]) {
    if (chave in s && s[chave] !== undefined) (p as Record<string, unknown>)[chave] = s[chave]
  }
  return p
}

const CAMPOS_PERCENTUAIS = ['pis', 'cofins', 'impRendaSupSimples', 'contribuicaoSocial', 'custoFixo', 'comissao', 'margemMinima', 'jurosMensaisCustoFinanOperac'] as const

export function validarParametrizacao(p: ParametrizacaoCustos): ErrosParametrizacao {
  const erros: ErrosParametrizacao = {}
  if (!REGIMES_TRIBUTARIOS.some((r) => r.valor === p.regimeTributario)) erros.regimeTributario = 'Escolha o regime tributário.'
  const numeroOuNulo = (n: unknown) => n === null || (typeof n === 'number' && Number.isFinite(n))
  for (const campo of CAMPOS_PERCENTUAIS) {
    const n = p[campo]
    if (!numeroOuNulo(n) || (n !== null && (n < 0 || n > 100))) erros[campo] = 'Use um percentual entre 0 e 100.'
  }
  for (const campo of ['aliquotaCbs', 'aliquotaIbs'] as const) {
    const n = p[campo]
    if (!numeroOuNulo(n) || (n !== null && (n < 0 || n > 30))) erros[campo] = 'Use uma alíquota entre 0 e 30%.'
  }
  if (typeof p.precoIncluiCbsIbs !== 'boolean') erros.precoIncluiCbsIbs = 'Valor inválido.'
  if (!Number.isInteger(p.validadeOrcamentoDias) || p.validadeOrcamentoDias < 1 || p.validadeOrcamentoDias > 365) {
    erros.validadeOrcamentoDias = 'Use de 1 a 365 dias.'
  }
  if (p.chavePix !== null && (typeof p.chavePix !== 'string' || p.chavePix.length > 77)) erros.chavePix = 'A chave Pix tem no máximo 77 caracteres.'
  if (p.contaPixId !== null && (typeof p.contaPixId !== 'string' || !p.contaPixId.trim())) erros.contaPixId = 'Escolha a conta que recebe o Pix.'
  if (Object.keys(erros).length === 0 && irSobreLucro(p.regimeTributario) && (p.impRendaSupSimples ?? 0) + (p.contribuicaoSocial ?? 0) >= 100) {
    erros.impRendaSupSimples = 'Imposto de renda mais contribuição social precisam ficar abaixo de 100% do lucro.'
  }
  if (Object.keys(erros).length === 0) {
    for (const [data, quando] of [['2026-12-31', 'até 31/12/2026'], [INICIO_REFORMA, 'a partir de 01/01/2027']] as const) {
      if (encargosDaVenda(p, data).total >= 100) {
        erros.custoFixo = `A soma dos encargos ${quando} precisa ficar abaixo de 100%.`
        break
      }
    }
  }
  return erros
}
