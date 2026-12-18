/**
 * Cadastro de NCM (Configurações › Fiscal › NCM): cada NCM usado nos produtos é cadastrado
 * aqui com a sua parametrização fiscal, que a nota fiscal usa no cálculo:
 *
 *  - Situação do ICMS (CST):
 *      00 tributada integralmente · 20 com redução de base · 40 isenta · 41 não tributada ·
 *      60 ICMS já cobrado por substituição tributária (sem destaque na venda)
 *  - Redução da base do ICMS (%), usada no CST 20.
 *  - Alíquota interna própria (%), quando o NCM tem alíquota diferente da padrão da empresa
 *    (vale só nas operações dentro do estado). Em branco = a padrão.
 *  - PIS/COFINS: tributado (CST 01), monofásico (04), alíquota zero (06) ou isento (07).
 *  - CEST (7 dígitos), obrigatório na NF-e para produtos com ST.
 *  - Alíquota de IPI (%), informativa (comércio não destaca IPI na revenda).
 *  - MVA do ST (%): usada na Precificação quando o produto tem ST (CST 60) e a nota do fornecedor
 *    chega sem ST destacado — a empresa paga a guia, e o valor entra no custo. Em branco = não calcula.
 *
 * O produto só aceita NCM cadastrado e ativo.
 */

export const CSTS_ICMS = [
  { valor: '00', rotulo: '00 — Tributada integralmente' },
  { valor: '20', rotulo: '20 — Com redução de base de cálculo' },
  { valor: '40', rotulo: '40 — Isenta' },
  { valor: '41', rotulo: '41 — Não tributada' },
  { valor: '60', rotulo: '60 — ICMS cobrado anteriormente por ST' },
] as const

export type CstIcms = (typeof CSTS_ICMS)[number]['valor']

export const REGIMES_PIS_COFINS = [
  { valor: 'tributado', cst: '01', rotulo: 'Tributado (CST 01)' },
  { valor: 'monofasico', cst: '04', rotulo: 'Monofásico — revenda a alíquota zero (CST 04)' },
  { valor: 'aliquota_zero', cst: '06', rotulo: 'Alíquota zero (CST 06)' },
  { valor: 'isento', cst: '07', rotulo: 'Isento (CST 07)' },
] as const

export type RegimePisCofins = (typeof REGIMES_PIS_COFINS)[number]['valor']

export type ParametrosFiscaisNcm = {
  cstIcms: CstIcms
  /** % de redução da base do ICMS (só no CST 20). */
  reducaoBaseIcms: number
  /** Alíquota interna própria do NCM (%); null = a padrão da empresa. */
  aliquotaIcmsInterna: number | null
  regimePisCofins: RegimePisCofins
  cest: string
  aliquotaIpi: number
  /** MVA do ST (%), para calcular o ST pago por guia; null = não calcula. */
  mvaSt: number | null
}

export type Ncm = ParametrosFiscaisNcm & {
  id: string
  /** 8 dígitos, sem pontos. */
  codigo: string
  descricao: string
  ativo: boolean
  createdAt?: string
  updatedAt?: string
}

export const PARAMETROS_NCM_PADRAO: ParametrosFiscaisNcm = {
  cstIcms: '00',
  reducaoBaseIcms: 0,
  aliquotaIcmsInterna: null,
  regimePisCofins: 'tributado',
  cest: '',
  aliquotaIpi: 0,
  mvaSt: null,
}

export const somenteDigitos = (v: unknown) => String(v ?? '').replace(/\D/g, '')

/** 8 dígitos → 0000.00.00 */
export function formatarNcm(codigo: string): string {
  const d = somenteDigitos(codigo)
  return d.length === 8 ? `${d.slice(0, 4)}.${d.slice(4, 6)}.${d.slice(6)}` : d
}

export function rotuloCstIcms(cst: string | null | undefined): string {
  return CSTS_ICMS.find((c) => c.valor === cst)?.rotulo ?? '—'
}

export function regimePisCofins(valor: string | null | undefined) {
  return REGIMES_PIS_COFINS.find((r) => r.valor === valor) ?? REGIMES_PIS_COFINS[0]
}

/** Resumo curto da parametrização, para a lista. */
export function resumoParametros(n: ParametrosFiscaisNcm): string {
  const partes = [`ICMS CST ${n.cstIcms}`]
  if (n.cstIcms === '20') partes.push(`redução ${n.reducaoBaseIcms.toLocaleString('pt-BR')}%`)
  if (n.aliquotaIcmsInterna != null) partes.push(`alíq. interna ${n.aliquotaIcmsInterna.toLocaleString('pt-BR')}%`)
  partes.push(`PIS/COFINS ${regimePisCofins(n.regimePisCofins).cst}`)
  if (n.aliquotaIpi) partes.push(`IPI ${n.aliquotaIpi.toLocaleString('pt-BR')}%`)
  if (n.mvaSt != null) partes.push(`MVA ${n.mvaSt.toLocaleString('pt-BR')}%`)
  return partes.join(' · ')
}

const percentual = (v: unknown) => {
  if (v === '' || v == null) return null
  const n = Number(String(v).replace(',', '.'))
  return Number.isFinite(n) ? n : NaN
}

/**
 * Confere e normaliza os parâmetros fiscais (parciais, para a edição em massa).
 * Devolve os valores prontos para gravar ou o primeiro erro em texto.
 */
export function validarParametros(
  dados: Record<string, unknown>,
  parcial = false
): { valores: Partial<ParametrosFiscaisNcm>; erro: string } {
  const valores: Partial<ParametrosFiscaisNcm> = {}
  const tem = (campo: string) => campo in dados && dados[campo] !== undefined
  if (tem('cstIcms') || !parcial) {
    const cst = String(dados.cstIcms ?? PARAMETROS_NCM_PADRAO.cstIcms)
    if (!CSTS_ICMS.some((c) => c.valor === cst)) return { valores, erro: 'Situação do ICMS (CST) inválida.' }
    valores.cstIcms = cst as CstIcms
  }
  if (tem('reducaoBaseIcms') || !parcial) {
    const r = percentual(dados.reducaoBaseIcms) ?? 0
    if (Number.isNaN(r) || r < 0 || r >= 100) return { valores, erro: 'Redução da base do ICMS deve ser de 0 a 99,99%.' }
    valores.reducaoBaseIcms = r
  }
  if (tem('aliquotaIcmsInterna') || !parcial) {
    const a = percentual(dados.aliquotaIcmsInterna)
    if (a != null && (Number.isNaN(a) || a < 0 || a > 40)) return { valores, erro: 'Alíquota interna de ICMS deve ser de 0 a 40% (ou em branco para usar a padrão).' }
    valores.aliquotaIcmsInterna = a
  }
  if (tem('regimePisCofins') || !parcial) {
    const reg = String(dados.regimePisCofins ?? PARAMETROS_NCM_PADRAO.regimePisCofins)
    if (!REGIMES_PIS_COFINS.some((r) => r.valor === reg)) return { valores, erro: 'Regime de PIS/COFINS inválido.' }
    valores.regimePisCofins = reg as RegimePisCofins
  }
  if (tem('cest') || !parcial) {
    const cest = somenteDigitos(dados.cest)
    if (cest && cest.length !== 7) return { valores, erro: 'CEST deve ter 7 dígitos (ou ficar em branco).' }
    valores.cest = cest
  }
  if (tem('aliquotaIpi') || !parcial) {
    const ipi = percentual(dados.aliquotaIpi) ?? 0
    if (Number.isNaN(ipi) || ipi < 0 || ipi > 100) return { valores, erro: 'Alíquota de IPI deve ser de 0 a 100%.' }
    valores.aliquotaIpi = ipi
  }
  if (tem('mvaSt') || !parcial) {
    const mva = percentual(dados.mvaSt)
    if (mva != null && (Number.isNaN(mva) || mva < 0 || mva > 1000)) return { valores, erro: 'MVA do ST deve ser de 0 a 1000% (ou em branco para não calcular).' }
    valores.mvaSt = mva
  }
  // Coerência: com o CST final (o novo ou o atual), redução só faz sentido no CST 20.
  if (!parcial && valores.cstIcms === '20' && !valores.reducaoBaseIcms) {
    return { valores, erro: 'No CST 20, informe o percentual de redução da base.' }
  }
  if (!parcial && valores.cstIcms !== '20') valores.reducaoBaseIcms = 0
  return { valores, erro: '' }
}

/** Confere o NCM inteiro (cadastro/edição). */
export function validarNcm(dados: Record<string, unknown>): { valores: Omit<Ncm, 'id'>; erro: string } {
  const codigo = somenteDigitos(dados.codigo)
  const descricao = String(dados.descricao ?? '').trim()
  const vazio = { ...PARAMETROS_NCM_PADRAO, codigo, descricao, ativo: dados.ativo !== false }
  if (codigo.length !== 8) return { valores: vazio, erro: 'NCM deve ter 8 dígitos.' }
  if (!descricao) return { valores: vazio, erro: 'Informe a descrição do NCM.' }
  const { valores, erro } = validarParametros(dados)
  if (erro) return { valores: vazio, erro }
  return { valores: { ...vazio, ...(valores as ParametrosFiscaisNcm) }, erro: '' }
}

/**
 * Aplica a edição em massa a um NCM, mantendo a coerência (CST diferente de 20 zera a redução;
 * CST 20 sem redução é recusado). Devolve o NCM novo ou o erro.
 */
export function aplicarEdicaoEmMassa(ncm: Ncm, alteracoes: Partial<ParametrosFiscaisNcm> & { ativo?: boolean }): { ncm: Ncm; erro: string } {
  const novo: Ncm = { ...ncm, ...alteracoes }
  if (novo.cstIcms !== '20') novo.reducaoBaseIcms = 0
  if (novo.cstIcms === '20' && !novo.reducaoBaseIcms) {
    return { ncm, erro: `NCM ${formatarNcm(ncm.codigo)}: no CST 20, informe o percentual de redução da base.` }
  }
  return { ncm: novo, erro: '' }
}
