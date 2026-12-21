/**
 * Sugestão de compras — regras puras (tela Compras › Sugestão de compras e API).
 *
 * Como calcula, por produto (boas práticas de reposição):
 *  1. Média mensal de saídas = vendas (menos devoluções) nos meses escolhidos ÷ nº de meses
 *     (só meses fechados). Produto bloqueado para compra fica de fora.
 *  2. Ajuste de crescimento: média × (1 + % crescimento).
 *  3. Demanda diária = média ajustada ÷ 30 (dias corridos: os prazos da tela são corridos).
 *  4. Necessidade = demanda diária × (dias de entrega do fornecedor + dias de segurança + dias do ciclo).
 *  5. Estoque projetado = disponível (físico − reservado em pedidos de venda) + a receber
 *     (pedidos de compra enviados/aprovados/parciais ainda não recebidos).
 *  6. Alvo conforme o "tipo de sugestão" (média, mínimo, máximo…); sugestão = alvo − projetado
 *     (nunca negativa), arredondada para cima no múltiplo de compra.
 * Também calcula cobertura em dias, curva ABCD (faturamento do período; D = não vendeu) e
 * risco de ruptura.
 */

export const TIPOS_SUGESTAO = [
  { valor: 'media', rotulo: 'Em média de saídas' },
  { valor: 'media_ou_minimo_maior', rotulo: 'Em média de saídas ou estoque mínimo (o maior)' },
  { valor: 'media_ou_maximo_menor', rotulo: 'Em média de saídas ou estoque máximo (o menor)' },
  { valor: 'media_ou_maximo_maior', rotulo: 'Em média de saídas ou estoque máximo (o maior)' },
  { valor: 'minimo', rotulo: 'No estoque mínimo' },
  { valor: 'maximo', rotulo: 'No estoque máximo' },
  { valor: 'maximo_se_abaixo_minimo', rotulo: 'No estoque máximo, se estiver no mínimo ou abaixo' },
] as const

export type TipoSugestao = (typeof TIPOS_SUGESTAO)[number]['valor']

/** Ordem dos itens no resultado (dentro de cada grupo do agrupador). */
export const ORDENACOES_SUGESTAO = [
  { valor: 'nome', rotulo: 'Nome do produto' },
  { valor: 'curva', rotulo: 'Curva ABCD' },
  { valor: 'valor', rotulo: 'Valor da sugestão' },
  { valor: 'codigo_original', rotulo: 'Código original' },
  { valor: 'codigo_produto', rotulo: 'Código do produto' },
] as const

export type OrdenacaoSugestao = (typeof ORDENACOES_SUGESTAO)[number]['valor']

export type CurvaAbcd = 'A' | 'B' | 'C' | 'D'

type ItemOrdenavel = { grupo: string; nome: string; sku: string; codigoOriginal: string; curva: CurvaAbcd; ruptura: boolean; valorSugestao: number }

const PESO_CURVA: Record<CurvaAbcd, number> = { A: 0, B: 1, C: 2, D: 3 }
const textoCompara = (a: string, b: string) => a.localeCompare(b, 'pt-BR', { numeric: true })

/** Ordena o resultado: primeiro pelo grupo, depois pela ordenação escolhida (desempate pelo nome). */
export function ordenarItens<T extends ItemOrdenavel>(itens: T[], ordenacao: OrdenacaoSugestao): T[] {
  const criterio = (a: T, b: T): number => {
    switch (ordenacao) {
      case 'nome':
        return 0
      case 'valor':
        return b.valorSugestao - a.valorSugestao
      case 'codigo_original':
        // Sem código original vai para o fim.
        return (a.codigoOriginal ? 0 : 1) - (b.codigoOriginal ? 0 : 1) || textoCompara(a.codigoOriginal, b.codigoOriginal)
      case 'codigo_produto':
        return textoCompara(a.sku, b.sku)
      case 'curva':
      default:
        return PESO_CURVA[a.curva] - PESO_CURVA[b.curva] || Number(b.ruptura) - Number(a.ruptura) || b.valorSugestao - a.valorSugestao
    }
  }
  return [...itens].sort((a, b) => textoCompara(a.grupo, b.grupo) || criterio(a, b) || textoCompara(a.nome, b.nome))
}

/** Tipos que dependem de estoque mínimo/máximo no cadastro do produto. */
export const TIPOS_COM_MINIMO = new Set<TipoSugestao>(['media_ou_minimo_maior', 'minimo', 'maximo_se_abaixo_minimo'])
export const TIPOS_COM_MAXIMO = new Set<TipoSugestao>(['media_ou_maximo_menor', 'media_ou_maximo_maior', 'maximo', 'maximo_se_abaixo_minimo'])

export type FiltrosSugestao = {
  diasEntregaFornecedor: number
  diasSeguranca: number
  diasCicloCompra: number
  percentualCrescimento: number
  /** Usar os dias do cadastro do produto, depois do fornecedor, depois os da tela (nessa ordem). */
  usarDiasDoCadastro: boolean
  tipoSugestao: TipoSugestao
  fornecedorPedidoId: string
  /** Fornecedor principal do produto; 'sem' = produtos sem fornecedor. Vazio = todos. */
  fornecedorIds: string[]
  produtoIds: string[]
  omitirProdutos: boolean
  marcas: string[]
  omitirMarcas: boolean
  somenteComSugestao: boolean
  somenteAtivos: boolean
  somenteComVendas: boolean
  somenteComMinimo: boolean
  agrupador: 'nenhum' | 'marca' | 'fornecedor'
  ordenacao: OrdenacaoSugestao
  selecaoMeses: 'sequenciais' | 'manuais'
  /** Meses sequenciais: quantos meses fechados entram na média (o mês atual não entra). */
  quantidadeMeses: number
  /** Meses manuais: "AAAA-MM". */
  mesesManuais: string[]
}

export const FILTROS_PADRAO: FiltrosSugestao = {
  diasEntregaFornecedor: 7,
  diasSeguranca: 5,
  diasCicloCompra: 30,
  percentualCrescimento: 0,
  usarDiasDoCadastro: true,
  tipoSugestao: 'media',
  fornecedorPedidoId: '',
  fornecedorIds: [],
  produtoIds: [],
  omitirProdutos: false,
  marcas: [],
  omitirMarcas: false,
  somenteComSugestao: true,
  somenteAtivos: true,
  somenteComVendas: false,
  somenteComMinimo: false,
  agrupador: 'marca',
  ordenacao: 'curva',
  selecaoMeses: 'sequenciais',
  quantidadeMeses: 3,
  mesesManuais: [],
}

// ─── Calendário (dias úteis = segunda a sexta; feriados não entram) ─────────

const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

export function diasUteisEntre(inicio: Date, fim: Date): number {
  let n = 0
  const d = new Date(inicio.getFullYear(), inicio.getMonth(), inicio.getDate())
  const f = new Date(fim.getFullYear(), fim.getMonth(), fim.getDate())
  while (d <= f) {
    const dia = d.getDay()
    if (dia !== 0 && dia !== 6) n++
    d.setDate(d.getDate() + 1)
  }
  return n
}

/** Dias úteis do mês atual: total, já corridos (até hoje) e restantes (depois de hoje). */
export function diasUteisDoMes(hoje: Date): { doMes: number; corridos: number; restantes: number } {
  const inicio = new Date(hoje.getFullYear(), hoje.getMonth(), 1)
  const fim = new Date(hoje.getFullYear(), hoje.getMonth() + 1, 0)
  const doMes = diasUteisEntre(inicio, fim)
  const corridos = diasUteisEntre(inicio, hoje)
  return { doMes, corridos, restantes: doMes - corridos }
}

/** "AAAA-MM" dos últimos N meses fechados (o mais recente primeiro). */
export function ultimosMesesFechados(hoje: Date, quantidade: number): string[] {
  const meses: string[] = []
  for (let i = 1; i <= quantidade; i++) {
    const d = new Date(hoje.getFullYear(), hoje.getMonth() - i, 1)
    meses.push(ymd(d).slice(0, 7))
  }
  return meses
}

export function mesAtual(hoje: Date): string {
  return ymd(hoje).slice(0, 7)
}

export function rotuloMes(mes: string): string {
  const [a, m] = mes.split('-').map(Number)
  return new Date(a, m - 1, 1).toLocaleDateString('pt-BR', { month: 'short', year: 'numeric' }).replace('.', '')
}

// ─── Cálculo por produto ────────────────────────────────────────────────────

export type EntradaProduto = {
  /** Quantidade vendida (líquida de devoluções) por mês "AAAA-MM". */
  vendasPorMes: Record<string, number>
  disponivel: number
  aReceber: number
  estoqueMinimo: number | null
  estoqueMaximo: number | null
  /** Dias de entrega já resolvidos (cadastro ou tela). */
  diasEntrega: number
  /** Múltiplo de compra (caixa/embalagem); 1 = unidade. */
  multiploCompra: number
  permiteFracionado: boolean
}

export type CalculoProduto = {
  mediaMensal: number
  mediaAjustada: number
  demandaDiaria: number
  necessidade: number
  projetado: number
  alvo: number
  sugestao: number
  coberturaDias: number | null
  ruptura: boolean
  motivo: string
}

/** Dias corridos de um mês, para passar a média mensal para venda por dia. */
export const DIAS_DO_MES = 30

const arred = (v: number, casas = 3) => Math.round(v * 10 ** casas) / 10 ** casas

/** Arredonda a sugestão para cima no múltiplo de compra (e para inteiro, se não fraciona). */
export function arredondarCompra(qtd: number, multiplo: number, permiteFracionado: boolean): number {
  if (qtd <= 0) return 0
  const m = multiplo > 0 ? multiplo : 1
  const arredondada = Math.ceil(arred(qtd / m, 6)) * m
  return permiteFracionado ? arred(arredondada) : Math.ceil(arredondada)
}

export function calcularProduto(
  e: EntradaProduto,
  f: Pick<FiltrosSugestao, 'tipoSugestao' | 'percentualCrescimento' | 'diasSeguranca' | 'diasCicloCompra'>,
  meses: string[],
  diasUteis: { doMes: number; corridos: number },
  mesCorrente: string | null
): CalculoProduto {
  // Média mensal: meses fechados contam cheios; o mês atual entra projetado pelos dias úteis.
  let total = 0
  for (const m of meses) total += e.vendasPorMes[m] ?? 0
  let qtdMeses = meses.length
  if (mesCorrente) {
    const vendidoNoMes = e.vendasPorMes[mesCorrente] ?? 0
    total += diasUteis.corridos > 0 ? (vendidoNoMes / diasUteis.corridos) * diasUteis.doMes : 0
    qtdMeses += 1
  }
  const mediaMensal = qtdMeses ? total / qtdMeses : 0
  const mediaAjustada = mediaMensal * (1 + f.percentualCrescimento / 100)
  // Entrega, segurança e ciclo são dias corridos: a venda por dia também (mês de 30 dias).
  const demandaDiaria = mediaAjustada / DIAS_DO_MES
  const necessidade = demandaDiaria * (e.diasEntrega + f.diasSeguranca + f.diasCicloCompra)
  const projetado = e.disponivel + e.aReceber
  const min = e.estoqueMinimo
  const max = e.estoqueMaximo

  let alvo = necessidade
  let motivo = 'Média de saídas'
  switch (f.tipoSugestao) {
    case 'media_ou_minimo_maior':
      if (min != null && min > necessidade) [alvo, motivo] = [min, 'Estoque mínimo (maior que a média)']
      break
    case 'media_ou_maximo_menor':
      if (max != null && max < necessidade) [alvo, motivo] = [max, 'Limitado ao estoque máximo']
      break
    case 'media_ou_maximo_maior':
      if (max != null && max > necessidade) [alvo, motivo] = [max, 'Estoque máximo (maior que a média)']
      break
    case 'minimo':
      ;[alvo, motivo] = min != null ? [min, 'Estoque mínimo'] : [0, 'Sem estoque mínimo no cadastro']
      break
    case 'maximo':
      ;[alvo, motivo] = max != null ? [max, 'Estoque máximo'] : [0, 'Sem estoque máximo no cadastro']
      break
    case 'maximo_se_abaixo_minimo':
      if (min == null || max == null) [alvo, motivo] = [0, 'Sem estoque mínimo/máximo no cadastro']
      else if (projetado <= min) [alvo, motivo] = [max, 'No mínimo ou abaixo: completa até o máximo']
      else [alvo, motivo] = [0, 'Acima do mínimo']
      break
  }
  const sugestao = arredondarCompra(alvo - projetado, e.multiploCompra, e.permiteFracionado)
  return {
    mediaMensal: arred(mediaMensal),
    mediaAjustada: arred(mediaAjustada),
    demandaDiaria: arred(demandaDiaria, 4),
    necessidade: arred(necessidade),
    projetado: arred(projetado),
    alvo: arred(alvo),
    sugestao,
    coberturaDias: demandaDiaria > 0 ? Math.max(0, Math.floor(arred(projetado / demandaDiaria, 6))) : null,
    ruptura: e.disponivel <= 0 && mediaMensal > 0,
    motivo,
  }
}

/**
 * Curva ABCD pelo faturamento do período: A até 80% acumulado, B até 95%, C o resto que
 * vendeu; D = não vendeu no período (produto parado).
 */
export function curvaAbc(faturamentoPorId: Record<string, number>): Record<string, CurvaAbcd> {
  const ordenados = Object.entries(faturamentoPorId).sort((a, b) => b[1] - a[1])
  const total = ordenados.reduce((s, [, v]) => s + Math.max(0, v), 0)
  const curva: Record<string, CurvaAbcd> = {}
  let acumulado = 0
  for (const [id, valor] of ordenados) {
    if (total <= 0 || valor <= 0) {
      curva[id] = 'D'
      continue
    }
    const antes = acumulado / total
    acumulado += valor
    curva[id] = antes < 0.8 ? 'A' : antes < 0.95 ? 'B' : 'C'
  }
  return curva
}

/** Confere os filtros numéricos. Devolve o erro em texto ou ''. */
export function validarFiltros(f: FiltrosSugestao): string {
  const inteiro = (v: number, min: number, max: number) => Number.isInteger(v) && v >= min && v <= max
  const numero = (v: number, min: number, max: number) => Number.isFinite(v) && v >= min && v <= max
  if (!inteiro(f.diasEntregaFornecedor, 0, 365)) return 'Dias de entrega do fornecedor: número inteiro de 0 a 365.'
  if (!inteiro(f.diasSeguranca, 0, 365)) return 'Dias de segurança: número inteiro de 0 a 365.'
  if (!inteiro(f.diasCicloCompra, 1, 365)) return 'Dias do ciclo de compra: número inteiro de 1 a 365.'
  if (!numero(f.percentualCrescimento, -100, 500)) return '% de crescimento: de −100 a 500.'
  if (f.selecaoMeses === 'sequenciais' && !inteiro(f.quantidadeMeses, 1, 24)) return 'Meses para a média: número inteiro de 1 a 24.'
  if (f.selecaoMeses === 'manuais' && !f.mesesManuais.length) return 'Escolha pelo menos um mês para a média.'
  return ''
}

// ─── Tela: situação do item e quantidade digitada ───────────────────────────

export type SituacaoItem = 'comprar_agora' | 'neste_ciclo' | 'em_dia' | 'parado'

export const SITUACOES: { valor: SituacaoItem; rotulo: string; ajuda: string }[] = [
  { valor: 'comprar_agora', rotulo: 'Comprar agora', ajuda: 'Em ruptura ou acaba antes de a compra chegar' },
  { valor: 'neste_ciclo', rotulo: 'Comprar neste ciclo', ajuda: 'Cobertura abaixo do alvo' },
  { valor: 'em_dia', rotulo: 'Em dia', ajuda: 'O estoque cobre o período' },
  { valor: 'parado', rotulo: 'Parado com estoque', ajuda: 'Não vendeu no período e tem saldo: não comprar' },
]

/** Em qual fila o produto cai, pela urgência da compra. */
export function situacaoDoItem(i: { sugestao: number; ruptura: boolean; coberturaDias: number | null; diasEntrega: number; mediaMensal: number; disponivel: number }): SituacaoItem {
  if (i.sugestao > 0) return i.ruptura || (i.coberturaDias != null && i.coberturaDias < i.diasEntrega) ? 'comprar_agora' : 'neste_ciclo'
  return i.mediaMensal <= 0 && i.disponivel > 0 ? 'parado' : 'em_dia'
}

/**
 * Quantidade digitada no padrão brasileiro: "1.200" = mil e duzentos, "1.200,5" = 1200,5,
 * "2,5" = 2,5. Sem vírgula, o ponto só é milhar quando separa grupos de 3 dígitos
 * ("2.5" continua 2,5). Inválido ou vazio = 0.
 */
export function lerQuantidade(texto: unknown): number {
  const t = String(texto ?? '').trim()
  if (!t) return 0
  const limpo = t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : /^\d{1,3}(\.\d{3})+$/.test(t) ? t.replace(/\./g, '') : t
  const n = Number(limpo)
  return Number.isFinite(n) && n > 0 ? n : 0
}

/** A quantidade fecha caixas inteiras do múltiplo de compra? */
export function fechaNoMultiplo(quantidade: number, multiplo: number): boolean {
  if (!(multiplo > 1) || quantidade <= 0) return true
  const caixas = quantidade / multiplo
  return Math.abs(caixas - Math.round(caixas)) < 1e-6
}