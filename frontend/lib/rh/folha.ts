/**
 * Regras de salário, comissão e cálculo do contracheque (CLT).
 *
 * Valores legais (salário mínimo, INSS, IRRF) ficam em ConfigFolha e são editáveis
 * na tela Salários — mudam todo ano e precisam ser conferidos.
 *
 * O contracheque aplica: horas extras 50% (dia útil) e 100% (folga) — art. 59 e
 * art. 7º XVI da CF; adicional noturno 20% com hora reduzida de 52min30s (art. 73);
 * DSR sobre as variáveis (Lei 605/1949, Súmula 172 do TST) e perda do DSR da semana
 * com falta injustificada; insalubridade sobre o salário mínimo (art. 192) ou
 * periculosidade de 30% do salário (art. 193); INSS progressivo; IRRF com dependentes,
 * desconto simplificado e o redutor da Lei 15.270/2025; vale-transporte até 6% do
 * salário (Lei 7.418/1985); FGTS de 8% (só informativo: é encargo da empresa).
 * Feriados (Pessoas › Feriados) entram no ponto e no VA/VT, mas ainda não no cálculo do DSR.
 */
import type { SobraComissao } from '@/lib/vendas/sobra-comissao'
import { domingosDaCompetencia, type ApuracaoMes } from './ponto'

export type FaixaInss = { ate: number | null; aliquota: number }
export type FaixaIrrf = { ate: number | null; aliquota: number; deducao: number }

export type RedutorIrrf = {
  /** Até este rendimento mensal o imposto é zerado (até a redução máxima). */
  isencaoAte: number
  reducaoMaxima: number
  /** Entre isencaoAte e reducaoAte: redução = constante − fator × rendimento. */
  reducaoAte: number
  constante: number
  fator: number
}

export type ConfigFolha = {
  salarioMinimo: number
  tabelaInss: FaixaInss[]
  /** Divisor da hora para extras/débitos (220h para 44h semanais). */
  divisorHora: number
  adicionalHoraExtra: number
  /** Hora extra em dia de descanso ou feriado (mínimo 100%). */
  adicionalHoraExtra100: number
  /** Adicional noturno urbano (mínimo 20%). */
  adicionalNoturno: number
  tabelaIrrf: FaixaIrrf[]
  deducaoDependenteIrrf: number
  descontoSimplificadoIrrf: number
  redutorIrrf: RedutorIrrf
  aliquotaFgts: number
  /** Desconto máximo do vale-transporte, em % do salário base. */
  percentualValeTransporte: number
}

/** Referência 2026 — confira os valores vigentes (salário mínimo, INSS, IRRF) a cada janeiro. */
export const CONFIG_FOLHA_PADRAO: ConfigFolha = {
  salarioMinimo: 1621,
  tabelaInss: [
    { ate: 1621, aliquota: 7.5 },
    { ate: 2902.84, aliquota: 9 },
    { ate: 4354.27, aliquota: 12 },
    { ate: 8475.55, aliquota: 14 },
  ],
  divisorHora: 220,
  adicionalHoraExtra: 50,
  adicionalHoraExtra100: 100,
  adicionalNoturno: 20,
  tabelaIrrf: [
    { ate: 2428.8, aliquota: 0, deducao: 0 },
    { ate: 2826.65, aliquota: 7.5, deducao: 182.16 },
    { ate: 3751.05, aliquota: 15, deducao: 394.16 },
    { ate: 4664.68, aliquota: 22.5, deducao: 675.49 },
    { ate: null, aliquota: 27.5, deducao: 908.73 },
  ],
  deducaoDependenteIrrf: 189.59,
  descontoSimplificadoIrrf: 607.2,
  redutorIrrf: { isencaoAte: 5000, reducaoMaxima: 312.89, reducaoAte: 7350, constante: 978.62, fator: 0.133145 },
  aliquotaFgts: 8,
  percentualValeTransporte: 6,
}

/** Mescla o que foi salvo com o padrão (configurações antigas não têm os campos novos). */
export function completarConfigFolha(salva: Partial<ConfigFolha> | null | undefined): ConfigFolha {
  const c = { ...CONFIG_FOLHA_PADRAO, ...(salva ?? {}) }
  c.redutorIrrf = { ...CONFIG_FOLHA_PADRAO.redutorIrrf, ...(salva?.redutorIrrf ?? {}) }
  if (!Array.isArray(c.tabelaIrrf) || !c.tabelaIrrf.length) c.tabelaIrrf = CONFIG_FOLHA_PADRAO.tabelaIrrf
  return c
}

export type TipoBaseSalario = 'minimo' | 'fixo'

export type AdicionalFixo = {
  descricao: string
  valor: number
  /**
   * Entra na base do INSS? Ausente (adicionais antigos) = sim.
   * Não: pago no contracheque fora da base (aqui FGTS e IRRF usam a mesma base, então também ficam de fora).
   */
  incideInss?: boolean
}

export type RegraSalario = {
  id: string
  nome: string
  /** Cargos que usam esta regra (um cargo fica em uma regra só). */
  cargoIds?: string[]
  /** Formato antigo (um cargo só): ainda lido em regras já salvas. */
  cargoId?: string | null
  base: TipoBaseSalario
  valorFixo: number | null
  regraComissaoId: string | null
  valeAlimentacaoDia: number | null
  /**
   * Formato antigo: custo do VT por dia no cargo. Não é mais usado — o VT é de cada
   * funcionário (trajeto aprovado em Pessoas › Vale-transporte).
   */
  valeTransporteDia?: number | null
  adicionais: AdicionalFixo[]
  /** Adicional de insalubridade (art. 192 da CLT), conforme laudo: % do salário mínimo. */
  insalubridade?: GrauInsalubridade
  /** Adicional de periculosidade de 30% do salário (art. 193 da CLT), conforme laudo. */
  periculosidade?: boolean
  /** Quebra de caixa (quem trabalha com caixa; valor conforme a convenção coletiva). null/ausente = não tem. */
  quebraCaixa?: QuebraCaixa | null
  ativo?: boolean
}

/** Quebra de caixa: % do salário base ou valor fixo por mês. */
export type QuebraCaixa = { tipo: 'percentual' | 'fixo'; valor: number }

/** Valor mensal da quebra de caixa (antes da proporção pelos dias de contrato). */
export function valorQuebraCaixa(q: QuebraCaixa | null | undefined, salarioBase: number): number {
  if (!q || !(q.valor > 0)) return 0
  return q.tipo === 'percentual' ? (salarioBase * q.valor) / 100 : q.valor
}

/** Salário base da regra (mínimo vigente ou valor fixo). É o único lugar onde o salário é definido. */
export function salarioDaRegra(regra: Pick<RegraSalario, 'base' | 'valorFixo'> | null | undefined, config: Pick<ConfigFolha, 'salarioMinimo'>): number {
  if (!regra) return 0
  return regra.base === 'minimo' ? config.salarioMinimo : Number(regra.valorFixo) || 0
}

export type GrauInsalubridade = 'nao' | 'minimo' | 'medio' | 'maximo'

export const GRAUS_INSALUBRIDADE: readonly { valor: GrauInsalubridade; rotulo: string; percentual: number }[] = [
  { valor: 'nao', rotulo: 'Não tem', percentual: 0 },
  { valor: 'minimo', rotulo: 'Grau mínimo (10% do salário mínimo)', percentual: 10 },
  { valor: 'medio', rotulo: 'Grau médio (20% do salário mínimo)', percentual: 20 },
  { valor: 'maximo', rotulo: 'Grau máximo (40% do salário mínimo)', percentual: 40 },
]

export type ResultadoIrrf = { base: number; imposto: number; reducao: number; valor: number; simplificado: boolean }

/** IRRF mensal: a base mais favorável (deduções legais ou desconto simplificado), a tabela e o redutor. */
export function calcularIrrf(rendimento: number, inss: number, dependentes: number, config: ConfigFolha): ResultadoIrrf {
  const baseLegal = rendimento - inss - Math.max(0, dependentes) * config.deducaoDependenteIrrf
  const baseSimplificada = rendimento - config.descontoSimplificadoIrrf
  const simplificado = baseSimplificada < baseLegal
  const base = arredondar(Math.max(0, simplificado ? baseSimplificada : baseLegal))
  const faixa = config.tabelaIrrf.find((f) => f.ate == null || base <= f.ate) ?? config.tabelaIrrf[config.tabelaIrrf.length - 1]
  const imposto = arredondar(Math.max(0, base * (faixa.aliquota / 100) - faixa.deducao))
  const r = config.redutorIrrf
  let reducao = 0
  if (rendimento <= r.isencaoAte) reducao = r.reducaoMaxima
  else if (rendimento <= r.reducaoAte) reducao = Math.max(0, r.constante - r.fator * rendimento)
  reducao = arredondar(Math.min(imposto, reducao))
  return { base, imposto, reducao, valor: arredondar(imposto - reducao), simplificado }
}

export type FaixaComissao = { ate: number | null; percentual: number }

export type RegraComissao = {
  id: string
  nome: string
  tipo: 'percentual' | 'faixas'
  percentual: number | null
  /** Faixas progressivas por valor vendido no mês: cada faixa paga o seu % sobre a parte dela. */
  faixas: FaixaComissao[]
  ativo?: boolean
}

/** Cargos da regra (aceita o formato antigo, com um cargo só). */
export function cargosDaRegra(r: Pick<RegraSalario, 'cargoIds' | 'cargoId'>): string[] {
  if (Array.isArray(r.cargoIds) && r.cargoIds.length) return r.cargoIds
  return r.cargoId ? [r.cargoId] : []
}

/** Regra de salário ativa do cargo. */
export function regraDoCargo<T extends Pick<RegraSalario, 'cargoIds' | 'cargoId' | 'ativo'>>(regras: T[], cargoId: string | null | undefined): T | null {
  if (!cargoId) return null
  return regras.find((r) => r.ativo !== false && cargosDaRegra(r).includes(cargoId)) ?? null
}

export const arredondar = (v: number) => Math.round(v * 100) / 100

export function formatarMoeda(valor: number | null | undefined): string {
  return (valor ?? 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
}

/** "1.234,56" / "1234,5" / "R$ 10" → número; vazio → null; inválido → NaN. */
export function interpretarValor(texto: string): number | null {
  const limpo = String(texto ?? '').replace(/R\$\s*/i, '').replace(/\s/g, '')
  if (!limpo) return null
  if (!/^\d{1,3}(\.\d{3})*(,\d{1,2})?$|^\d+(,\d{1,2})?$|^\d+(\.\d{1,2})?$/.test(limpo)) return NaN
  if (/^\d+\.\d{1,2}$/.test(limpo)) return Number(limpo)
  return Number(limpo.replace(/\./g, '').replace(',', '.'))
}

export function formatarValor(valor: number | null | undefined): string {
  if (valor == null || Number.isNaN(valor)) return ''
  return valor.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}

/** INSS progressivo: cada faixa paga a sua alíquota sobre a parte do salário dentro dela. */
export function calcularInss(base: number, tabela: FaixaInss[]): number {
  let anterior = 0
  let total = 0
  for (const faixa of tabela) {
    const limite = faixa.ate ?? Infinity
    if (base <= anterior) break
    const parte = Math.min(base, limite) - anterior
    total += parte * (faixa.aliquota / 100)
    anterior = limite
  }
  return arredondar(total)
}

export function calcularComissao(regra: RegraComissao | null | undefined, vendas: number): number {
  if (!regra || vendas <= 0) return 0
  if (regra.tipo === 'percentual') return arredondar(vendas * ((regra.percentual ?? 0) / 100))
  let anterior = 0
  let total = 0
  for (const f of regra.faixas) {
    const limite = f.ate ?? Infinity
    if (vendas <= anterior) break
    total += (Math.min(vendas, limite) - anterior) * (f.percentual / 100)
    anterior = limite
  }
  return arredondar(total)
}

export function descreverRegraComissao(r: RegraComissao): string {
  if (r.tipo === 'percentual') return `${(r.percentual ?? 0).toLocaleString('pt-BR')}% sobre o vendido`
  return r.faixas
    .map((f, i) => {
      const de = i === 0 ? 0 : r.faixas[i - 1].ate ?? 0
      return f.ate == null
        ? `acima de ${formatarMoeda(de)}: ${f.percentual}%`
        : `até ${formatarMoeda(f.ate)}: ${f.percentual}%`
    })
    .join(' · ')
}

export function descreverRegraSalario(
  r: RegraSalario,
  config: Pick<ConfigFolha, 'salarioMinimo'>,
  comissoes: { id: string; nome: string }[]
): string {
  const partes = [r.base === 'minimo' ? `Mínimo (${formatarMoeda(config.salarioMinimo)})` : formatarMoeda(r.valorFixo)]
  const comissao = comissoes.find((c) => c.id === r.regraComissaoId)
  if (comissao) partes.push(`Comissão ${comissao.nome}`)
  if (r.valeAlimentacaoDia) partes.push(`V.A. ${formatarMoeda(r.valeAlimentacaoDia)}/dia`)
  const grau = GRAUS_INSALUBRIDADE.find((g) => g.valor === r.insalubridade)
  if (grau && grau.percentual) partes.push(`Insalubridade ${grau.percentual}%`)
  if (r.periculosidade) partes.push('Periculosidade 30%')
  if (r.quebraCaixa && r.quebraCaixa.valor > 0) {
    partes.push(`Quebra de caixa ${r.quebraCaixa.tipo === 'percentual' ? `${r.quebraCaixa.valor.toLocaleString('pt-BR')}%` : formatarMoeda(r.quebraCaixa.valor)}`)
  }
  for (const a of r.adicionais) partes.push(`${a.descricao} ${formatarMoeda(a.valor)}${a.incideInss === false ? ' (sem INSS)' : ''}`)
  return partes.join(' + ')
}

export function validarRegraSalario(r: Omit<RegraSalario, 'id'>): Record<string, string> {
  const e: Record<string, string> = {}
  if (!r.nome.trim()) e.nome = 'Dê um nome à regra.'
  if (r.base === 'fixo' && !(Number(r.valorFixo) > 0)) e.valorFixo = 'Informe o salário fixo.'
  if (r.valeAlimentacaoDia != null && (Number.isNaN(r.valeAlimentacaoDia) || r.valeAlimentacaoDia < 0)) {
    e.valeAlimentacaoDia = 'Valor do V.A. inválido.'
  }
  if (r.valeTransporteDia != null && (Number.isNaN(r.valeTransporteDia) || r.valeTransporteDia < 0)) {
    e.valeTransporteDia = 'Valor do vale-transporte inválido.'
  }
  if (r.adicionais.some((a) => !a.descricao.trim() || !(a.valor > 0))) e.adicionais = 'Cada adicional precisa de descrição e valor.'
  if (r.quebraCaixa) {
    const v = r.quebraCaixa.valor
    if (r.quebraCaixa.tipo === 'percentual' && !(v > 0 && v <= 100)) e.quebraCaixa = 'Quebra de caixa: percentual entre 0 e 100.'
    if (r.quebraCaixa.tipo === 'fixo' && !(v > 0)) e.quebraCaixa = 'Quebra de caixa: informe o valor por mês.'
  }
  return e
}

export function validarRegraComissao(r: Omit<RegraComissao, 'id'>): Record<string, string> {
  const e: Record<string, string> = {}
  if (!r.nome.trim()) e.nome = 'Dê um nome à regra de comissão.'
  if (r.tipo === 'percentual') {
    if (!(Number(r.percentual) > 0) || Number(r.percentual) > 100) e.percentual = 'Percentual entre 0 e 100.'
  } else {
    if (!r.faixas.length) e.faixas = 'Inclua pelo menos uma faixa.'
    else if (r.faixas.some((f) => !(f.percentual >= 0) || f.percentual > 100)) e.faixas = 'Percentual das faixas entre 0 e 100.'
    else if (r.faixas.slice(0, -1).some((f) => f.ate == null)) e.faixas = 'Só a última faixa pode ficar sem limite.'
    else if (r.faixas.some((f, i) => i > 0 && f.ate != null && f.ate <= (r.faixas[i - 1].ate ?? 0))) {
      e.faixas = 'Os limites das faixas precisam ser crescentes.'
    }
  }
  return e
}

// ─── Contracheque ────────────────────────────────────────────────────────────

export type LinhaContracheque = { codigo: string; descricao: string; referencia: string; valor: number }

export type Contracheque = {
  id: string
  competencia: string
  funcionarioId: string
  funcionarioNome: string
  cargo: string
  regraSalarioId: string | null
  proventos: LinhaContracheque[]
  descontos: LinhaContracheque[]
  totalProventos: number
  totalDescontos: number
  liquido: number
  baseInss: number
  /** Base do IRRF depois das deduções (ou do desconto simplificado). */
  baseIrrf?: number
  /** FGTS do mês (depositado pela empresa; não sai do salário). */
  baseFgts?: number
  fgts?: number
  baseComissao: number
  /** Desconto de comissão trazido do mês anterior e o que passa para o seguinte. */
  sobraComissao?: SobraComissao | null
  status: 'rascunho' | 'fechado'
  avisos: string[]
  geradoEm?: string
  /** Quem fechou e quando (o fechado não se altera nem se exclui). */
  fechadoPor?: string | null
  fechadoEm?: string | null
  /** Cada reabertura fica registrada com o motivo. */
  reaberturas?: { motivo: string; por: string; em: string }[]
}

export type EntradaContracheque = {
  competencia: string
  funcionario: {
    id: string
    nome: string
    cargo?: string | null
    dataAdmissao?: string | null
    dataDesligamento?: string | null
    dependentesIrrf?: number | null
    optaValeTransporte?: boolean | null
    /** Custo por dia do trajeto aprovado pelo RH (null = ainda não aprovado). */
    valeTransporteDia?: number | null
  }
  /** Regra de salário do cargo: salário, adicionais (inclusive insalubridade/periculosidade), V.A. e comissão. */
  regra: RegraSalario | null
  comissao: RegraComissao | null
  config: ConfigFolha
  apuracao: ApuracaoMes | null
  /** Valor vendido no mês (base da comissão). */
  baseComissao: number
  /**
   * Comissão já calculada pela regra de Vendas (com produtos de % próprio e devoluções).
   * Quando vem, substitui o cálculo simples de `comissao` sobre `baseComissao`.
   */
  valorComissao?: number
  /** Desconto de comissão trazido do mês anterior (já abatido de valorComissao) e o que passa adiante. */
  sobraComissao?: SobraComissao | null
  /**
   * Prêmios do mês (Pessoas › Salários › Premiações) já apurados. Prêmio por desempenho não
   * integra a remuneração nem é base de INSS/FGTS (CLT art. 457 §§2º e 4º), mas é renda: entra no IRRF.
   */
  premios?: { descricao: string; referencia: string; valor: number }[]
  /** Premiações do cargo que não pagaram no mês, com o motivo (vão para os avisos). */
  avisosPremios?: string[]
}

function diasNoMes(competencia: string) {
  const [a, m] = competencia.split('-').map(Number)
  return new Date(Date.UTC(a, m, 0)).getUTCDate()
}

/** Dias de contrato dentro da competência (mês comercial de 30 dias). */
export function diasDeContratoNoMes(competencia: string, admissao?: string | null, desligamento?: string | null): number {
  const total = diasNoMes(competencia)
  const inicio = admissao && admissao.slice(0, 7) === competencia ? Number(admissao.slice(8, 10)) : 1
  const fim = desligamento && desligamento.slice(0, 7) === competencia ? Number(desligamento.slice(8, 10)) : total
  if (admissao && admissao.slice(0, 7) > competencia) return 0
  if (desligamento && desligamento.slice(0, 7) < competencia) return 0
  const dias = Math.max(0, fim - inicio + 1)
  return dias >= total ? 30 : Math.min(30, dias)
}

/** Dias de VA/VT no mês: dias úteis (sem os feriados de folga) − faltas + dias trabalhados em folga. */
export function diasDeBeneficio(a: Pick<ApuracaoMes, 'diasUteis' | 'faltas' | 'diasTrabalhoEmFolga'>): number {
  return Math.max(0, (a.diasUteis ?? 0) - (a.faltas ?? 0) + (a.diasTrabalhoEmFolga ?? 0))
}

/** Texto da referência no contracheque, ex.: "20 dias (21 úteis − 1 falta; 1 feriado no mês)". */
export function referenciaDiasBeneficio(a: Pick<ApuracaoMes, 'diasUteis' | 'faltas' | 'diasTrabalhoEmFolga' | 'feriadosNoMes'>): string {
  const partes = [`${a.diasUteis} úteis`]
  if (a.faltas) partes.push(`− ${a.faltas} falta${a.faltas > 1 ? 's' : ''}`)
  if (a.diasTrabalhoEmFolga) partes.push(`+ ${a.diasTrabalhoEmFolga} em folga`)
  const feriados = a.feriadosNoMes ? `; ${a.feriadosNoMes} feriado${a.feriadosNoMes > 1 ? 's' : ''} no mês` : ''
  return `${diasDeBeneficio(a)} dias (${partes.join(' ')}${feriados})`
}

export function calcularContracheque(e: EntradaContracheque): Omit<Contracheque, 'id' | 'status' | 'geradoEm'> {
  const avisos: string[] = []
  const proventos: LinhaContracheque[] = []
  const descontos: LinhaContracheque[] = []
  const { config, regra, apuracao } = e

  // O salário vem só da regra de salário do cargo (Pessoas › Salários).
  const salarioContratual = salarioDaRegra(regra, config)
  if (!regra) avisos.push('Nenhuma regra de salário para o cargo: cadastre em Pessoas › Salários (salário zero neste contracheque).')
  else if (!salarioContratual) avisos.push('A regra de salário do cargo está sem valor: confira em Pessoas › Salários.')
  if (salarioContratual > 0 && salarioContratual < config.salarioMinimo) {
    avisos.push(`Salário abaixo do mínimo nacional (${formatarMoeda(config.salarioMinimo)}) — CF art. 7º, IV. Confira (jornada parcial paga proporcional).`)
  }
  if (!apuracao) avisos.push('Funcionário sem jornada: faltas, extras, noturno e V.A. não foram calculados.')
  if (apuracao?.compensacao === 'banco_horas' && apuracao.bancoHoras) {
    const h = Math.abs(apuracao.bancoHoras) / 60
    avisos.push(
      `Banco de horas: ${apuracao.bancoHoras > 0 ? 'crédito' : 'débito'} de ${h.toFixed(2).replace('.', ',')} h no mês, ` +
        'não pago nem descontado (compensar com folgas em até 6 meses, art. 59 §5º da CLT).'
    )
  }

  // O dia (ou turno) que ainda não terminou não é marcação esquecida.
  const semMarcacao = apuracao?.dias.filter((d) => d.incompleto && !d.emAberto && !d.futuro && !d.foraDoContrato).length ?? 0
  if (semMarcacao) {
    const n = semMarcacao
    avisos.push(
      `Marcação de ponto faltando em ${n} dia${n > 1 ? 's' : ''}: as horas desse${n > 1 ? 's' : ''} dia${n > 1 ? 's' : ''} podem ter sido descontadas ou não pagas. ` +
        'Acerte em Pessoas › Controle de ponto e gere o contracheque de novo.'
    )
  }
  if (apuracao?.diasFerias) {
    avisos.push(
      `Férias: ${apuracao.diasFerias} dia${apuracao.diasFerias > 1 ? 's' : ''} neste mês, sem contar falta nem VA/VT. ` +
        'O pagamento das férias (1/3, abono, INSS e IRRF sobre elas) não é calculado aqui e o salário base saiu inteiro: confira com o contador antes de fechar.'
    )
  }
  if (apuracao?.diasFeriasComMarcacao) {
    avisos.push(`Há marcação de ponto em ${apuracao.diasFeriasComMarcacao} dia(s) de férias programadas: contaram como dia normal. Confira as férias e o ponto.`)
  }

  const dias = diasDeContratoNoMes(e.competencia, e.funcionario.dataAdmissao, e.funcionario.dataDesligamento)
  const salarioMes = arredondar((salarioContratual / 30) * dias)
  proventos.push({ codigo: '001', descricao: 'Salário base', referencia: `${dias} dias`, valor: salarioMes })

  // Insalubridade e periculosidade não se acumulam (art. 193 §2º): vale a maior.
  const grau = GRAUS_INSALUBRIDADE.find((g) => g.valor === (regra?.insalubridade ?? 'nao')) ?? GRAUS_INSALUBRIDADE[0]
  const valorInsalubridade = (config.salarioMinimo * grau.percentual) / 100
  const valorPericulosidade = regra?.periculosidade ? salarioContratual * 0.3 : 0
  let adicionalRisco = 0
  if (valorPericulosidade > 0 && valorPericulosidade >= valorInsalubridade) {
    adicionalRisco = valorPericulosidade
    proventos.push({ codigo: '050', descricao: 'Adicional de periculosidade 30%', referencia: `${dias} dias`, valor: arredondar((valorPericulosidade / 30) * dias) })
  } else if (valorInsalubridade > 0) {
    adicionalRisco = valorInsalubridade
    proventos.push({ codigo: '051', descricao: `Adicional de insalubridade ${grau.percentual}%`, referencia: `${dias} dias`, valor: arredondar((valorInsalubridade / 30) * dias) })
  }
  if (valorPericulosidade > 0 && valorInsalubridade > 0) {
    avisos.push('A regra de salário tem insalubridade e periculosidade: pago só o maior (art. 193 §2º da CLT).')
  }

  // Os adicionais de risco integram a hora para extras e noturno (Súmula 132 e OJ 47 do TST).
  const valorHora = (salarioContratual + adicionalRisco) / (config.divisorHora || 220)
  let variaveis = 0

  if (apuracao && apuracao.extras > 0) {
    const horas = apuracao.extras / 60
    const valor = arredondar(horas * valorHora * (1 + config.adicionalHoraExtra / 100))
    variaveis += valor
    proventos.push({ codigo: '010', descricao: `Horas extras ${config.adicionalHoraExtra}%`, referencia: `${horas.toFixed(2).replace('.', ',')} h`, valor })
  }
  if (apuracao && apuracao.extras100 > 0) {
    const horas = apuracao.extras100 / 60
    const valor = arredondar(horas * valorHora * (1 + config.adicionalHoraExtra100 / 100))
    variaveis += valor
    proventos.push({ codigo: '011', descricao: `Horas extras ${config.adicionalHoraExtra100}% (folga)`, referencia: `${horas.toFixed(2).replace('.', ',')} h`, valor })
  }
  if (apuracao && apuracao.noturno > 0) {
    // Hora noturna reduzida: 52min30s de relógio valem 1 hora (art. 73 §1º).
    const horas = apuracao.noturno / 52.5
    const valor = arredondar(horas * valorHora * (config.adicionalNoturno / 100))
    variaveis += valor
    proventos.push({ codigo: '015', descricao: `Adicional noturno ${config.adicionalNoturno}%`, referencia: `${horas.toFixed(2).replace('.', ',')} h`, valor })
  }

  const comissao = e.valorComissao ?? calcularComissao(e.comissao, e.baseComissao)
  if (e.comissao) {
    variaveis += comissao
    proventos.push({
      codigo: '020',
      descricao: `Comissão (${e.comissao.nome})`,
      referencia:
        formatarMoeda(e.baseComissao) +
        (e.sobraComissao && e.sobraComissao.trazido > 0 ? ` − ${formatarMoeda(e.sobraComissao.trazido)} trazidos do mês anterior` : ''),
      valor: comissao,
    })
  }

  // DSR sobre as variáveis: valor ÷ dias úteis × domingos do mês.
  const domingos = domingosDaCompetencia(e.competencia)
  const diasUteis = diasNoMes(e.competencia) - domingos
  if (variaveis > 0 && diasUteis > 0) {
    proventos.push({
      codigo: '016',
      descricao: 'DSR sobre extras, noturno e comissão',
      referencia: `${domingos} dom. / ${diasUteis} úteis`,
      valor: arredondar((variaveis / diasUteis) * domingos),
    })
  }

  // Quebra de caixa: natureza salarial (Súmula 247 do TST) → entra na base do INSS e do FGTS.
  const quebraMensal = valorQuebraCaixa(regra?.quebraCaixa, salarioContratual)
  if (quebraMensal > 0 && regra?.quebraCaixa) {
    proventos.push({
      codigo: '025',
      descricao: 'Quebra de caixa',
      referencia: regra.quebraCaixa.tipo === 'percentual' ? `${regra.quebraCaixa.valor.toLocaleString('pt-BR')}% · ${dias} dias` : `${dias} dias`,
      valor: arredondar((quebraMensal / 30) * dias),
    })
  }

  // Adicionais fixos que entram na base do INSS (os que não entram vão depois do cálculo, como o V.A.).
  for (const [i, a] of (regra?.adicionais ?? []).entries()) {
    if (a.incideInss === false) continue
    proventos.push({ codigo: `03${i}`, descricao: a.descricao, referencia: '', valor: arredondar((a.valor / 30) * dias) })
  }

  if (apuracao && apuracao.faltas > 0) {
    descontos.push({
      codigo: '101',
      descricao: 'Faltas',
      referencia: `${apuracao.faltas} dia${apuracao.faltas > 1 ? 's' : ''}`,
      valor: arredondar((salarioContratual / 30) * apuracao.faltas),
    })
  }
  if (apuracao && apuracao.semanasComFalta > 0) {
    descontos.push({
      codigo: '103',
      descricao: 'DSR perdido (falta sem justificativa na semana)',
      referencia: `${apuracao.semanasComFalta} semana${apuracao.semanasComFalta > 1 ? 's' : ''}`,
      valor: arredondar((salarioContratual / 30) * apuracao.semanasComFalta),
    })
  }
  if (apuracao && apuracao.debito > 0) {
    const horas = apuracao.debito / 60
    descontos.push({
      codigo: '102',
      descricao: 'Atrasos e saídas antecipadas',
      referencia: `${horas.toFixed(2).replace('.', ',')} h`,
      valor: arredondar(horas * valorHora),
    })
  }

  const somaProventosSalariais = proventos.reduce((s, p) => s + p.valor, 0)
  const somaDescontosSalariais = descontos.reduce((s, d) => s + d.valor, 0)
  const baseInss = arredondar(Math.max(0, somaProventosSalariais - somaDescontosSalariais))
  const inss = calcularInss(baseInss, config.tabelaInss)
  if (inss > 0) descontos.push({ codigo: '110', descricao: 'INSS', referencia: formatarMoeda(baseInss), valor: inss })

  // Prêmios: fora da base do INSS/FGTS, dentro do rendimento do IRRF.
  const premios = (e.premios ?? []).filter((p) => p.valor > 0)
  for (const [i, p] of premios.entries()) {
    proventos.push({ codigo: `06${i}`, descricao: p.descricao, referencia: p.referencia, valor: arredondar(p.valor) })
  }
  const totalPremios = arredondar(premios.reduce((s, p) => s + p.valor, 0))
  avisos.push(...(e.avisosPremios ?? []))

  const dependentes = Math.max(0, Math.floor(Number(e.funcionario.dependentesIrrf) || 0))
  const irrf = calcularIrrf(baseInss + totalPremios, inss, dependentes, config)
  if (irrf.valor > 0) {
    descontos.push({
      codigo: '111',
      descricao: 'IRRF',
      referencia: `${formatarMoeda(irrf.base)}${irrf.simplificado ? ' (simplificado)' : dependentes ? ` (${dependentes} dep.)` : ''}`,
      valor: irrf.valor,
    })
  }

  // VA e VT pelo calendário: dias úteis do mês (escala menos feriados de folga) − faltas + dias trabalhados em folga.
  const diasBeneficio = apuracao ? diasDeBeneficio(apuracao) : 0
  const refDias = apuracao ? referenciaDiasBeneficio(apuracao) : ''

  // Vale-transporte: custo do trajeto aprovado de cada funcionário (não é mais da regra do cargo).
  // A empresa paga o que passar de 6% do salário base.
  const vtDia = e.funcionario.valeTransporteDia
  if (e.funcionario.optaValeTransporte && (vtDia == null || vtDia <= 0)) {
    avisos.push('Vale-transporte sem trajeto aprovado (Pessoas › Vale-transporte): não descontado neste mês.')
  }
  if (e.funcionario.optaValeTransporte && vtDia && vtDia > 0 && apuracao) {
    const custo = diasBeneficio * vtDia
    const desconto = arredondar(Math.min(custo, (salarioMes * config.percentualValeTransporte) / 100))
    if (desconto > 0) {
      descontos.push({ codigo: '120', descricao: `Vale-transporte (até ${config.percentualValeTransporte}%)`, referencia: refDias, valor: desconto })
    }
  }

  for (const [i, a] of (regra?.adicionais ?? []).entries()) {
    if (a.incideInss !== false) continue
    proventos.push({ codigo: `03${i}`, descricao: a.descricao, referencia: 'não incide INSS', valor: arredondar((a.valor / 30) * dias) })
  }

  // V.A. não integra a base do INSS (benefício), entra depois do cálculo.
  if (regra?.valeAlimentacaoDia && apuracao && diasBeneficio > 0) {
    proventos.push({
      codigo: '040',
      descricao: 'Vale-alimentação',
      referencia: `${refDias} × ${formatarMoeda(regra.valeAlimentacaoDia)}`,
      valor: arredondar(diasBeneficio * regra.valeAlimentacaoDia),
    })
  }

  const totalProventos = arredondar(proventos.reduce((s, p) => s + p.valor, 0))
  const totalDescontos = arredondar(descontos.reduce((s, d) => s + d.valor, 0))
  return {
    competencia: e.competencia,
    funcionarioId: e.funcionario.id,
    funcionarioNome: e.funcionario.nome,
    cargo: e.funcionario.cargo ?? '',
    regraSalarioId: regra?.id ?? null,
    proventos,
    descontos,
    totalProventos,
    totalDescontos,
    liquido: arredondar(totalProventos - totalDescontos),
    baseInss,
    baseIrrf: irrf.base,
    baseFgts: baseInss,
    fgts: arredondar((baseInss * config.aliquotaFgts) / 100),
    baseComissao: e.baseComissao,
    sobraComissao: e.sobraComissao ?? null,
    avisos,
  }
}

export function validarConfigFolha(c: ConfigFolha): string {
  if (!(c.salarioMinimo > 0)) return 'Informe o salário mínimo.'
  if (!c.tabelaInss.length) return 'Inclua as faixas do INSS.'
  if (c.tabelaInss.some((f) => !(f.aliquota >= 0) || f.aliquota > 100)) return 'Alíquotas do INSS entre 0 e 100.'
  if (c.tabelaInss.some((f, i) => i > 0 && (f.ate ?? Infinity) <= (c.tabelaInss[i - 1].ate ?? 0))) {
    return 'Os limites das faixas do INSS precisam ser crescentes.'
  }
  if (!(c.adicionalHoraExtra >= 50)) return 'A hora extra tem adicional mínimo de 50% (CF art. 7º, XVI).'
  if (!(c.adicionalHoraExtra100 >= 100)) return 'A hora extra em dia de descanso tem adicional mínimo de 100%.'
  if (!(c.adicionalNoturno >= 20)) return 'O adicional noturno é de no mínimo 20% (art. 73 da CLT).'
  if (!c.tabelaIrrf.length) return 'Inclua as faixas do IRRF.'
  if (c.tabelaIrrf.some((f) => !(f.aliquota >= 0) || f.aliquota > 100 || !(f.deducao >= 0))) return 'Faixas do IRRF: alíquota entre 0 e 100 e dedução não negativa.'
  if (c.tabelaIrrf.slice(0, -1).some((f) => f.ate == null)) return 'No IRRF, só a última faixa fica sem limite.'
  if (c.tabelaIrrf.some((f, i) => i > 0 && (f.ate ?? Infinity) <= (c.tabelaIrrf[i - 1].ate ?? 0))) {
    return 'Os limites das faixas do IRRF precisam ser crescentes.'
  }
  if (!(c.deducaoDependenteIrrf >= 0) || !(c.descontoSimplificadoIrrf >= 0)) return 'Deduções do IRRF inválidas.'
  if (!(c.aliquotaFgts > 0)) return 'Informe a alíquota do FGTS.'
  if (!(c.percentualValeTransporte >= 0) || c.percentualValeTransporte > 6) return 'O desconto do vale-transporte vai de 0 a 6% (Lei 7.418/1985).'
  return ''
}
