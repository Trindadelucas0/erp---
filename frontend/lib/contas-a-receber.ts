export type TipoContaReceber = 'duplicata' | 'credito'

export type ContaReceberLista = {
  id: string
  codigo: string
  codigoExibicao?: string
  tipo: TipoContaReceber | string
  pessoaId: string | null
  pessoa: {
    id: string
    nome: string
    nomeFantasia: string | null
    documento: string | null
  } | null
  planoFinanceiroId: string | null
  planoFinanceiro: { id: string; codigo: string; nome: string } | null
  origem: string
  numeroDocumento: string | null
  dataEmissao: string | null
  dataCadastro: string
  vencimento: string | null
  status: string
  valorTotal: number
  valorDesconto: number
  valorJuros: number
  valorMulta: number
  valorComissao: number
  valorLiquido: number
  saldoDevedor?: number
  valorPagoPrincipal?: number
  totalJurosBaixas?: number
  totalMultaBaixas?: number
  parcelaId?: string | null
  observacao: string | null
  /** Parcela de venda no cartão: a conta é da adquirente; aqui fica o cliente da venda. */
  cartao?: {
    cartaoId?: string | null
    nome?: string | null
    adquirenteNome?: string | null
    forma?: string | null
    clienteId?: string | null
    clienteNome?: string | null
    parcela?: number
    totalParcelas?: number
    taxaPercentual?: number
    prazoDias?: number
    valorBruto?: number
    valorRetido?: number
  } | null
  /** Como o título é (ou foi) recebido: calculado pelo servidor (formaDoTitulo). */
  formaRecebimento?: string | null
  parcelas?: Array<{
    id: string
    numeroParcela: number
    numeroDocumento: string | null
    vencimento: string
    valor: number
    valorPago: number
    saldoDevedor: number
    status: string
    baixas?: ContaReceberBaixaItem[]
  }>
  baixas?: ContaReceberBaixaItem[]
  createdAt: string
  updatedAt: string
}

export type ContaReceberBaixaItem = {
  id: string
  pagoEm: string
  valorPrincipal: number
  valorJuros: number
  valorMulta: number
  valorDesconto: number
  valorTotalPago: number
  observacao: string | null
  createdAt: string
  usuario: { id: string; name: string } | null
  conta: { id: string; nome: string } | null
  numeroParcela?: number
  parcelaId?: string
}

export type HistoricoBaixaLista = ContaReceberBaixaItem & {
  contaReceberId: string
  codigo: string
  codigoExibicao?: string
  numeroDocumento: string | null
  pessoa: ContaReceberLista['pessoa']
  origem: string
  statusConta: string
  valorTotalTitulo: number
  valorPagoPrincipalTitulo: number
  saldoDevedorTitulo: number
  totalJurosBaixas: number
  totalMultaBaixas: number
  formaRecebimento?: string | null
  cartao?: ContaReceberLista['cartao']
  /** Preenchido quando a baixa foi estornada. */
  canceladaEm?: string | null
  /** Baixa que veio do caixa (venda): não se estorna por esta tela. */
  doCaixa?: boolean
}

export type FormContaReceber = {
  tipo: TipoContaReceber
  pessoaId: string
  planoFinanceiroId: string
  numeroDocumento: string
  dataEmissao: string
  vencimento: string
  valorTotal: string
  valorDesconto: string
  valorJuros: string
  valorMulta: string
  valorComissao: string
  observacao: string
}

export const OPCOES_TIPO_CONTA_RECEBER: { value: TipoContaReceber; label: string }[] = [
  { value: 'duplicata', label: 'Duplicata' },
  { value: 'credito', label: 'Crédito' },
]

export function formContaReceberVazio(): FormContaReceber {
  // Dia do computador (toISOString daria o dia em UTC: depois das 21h já seria "amanhã").
  const hoje = new Date()
  const iso = `${hoje.getFullYear()}-${String(hoje.getMonth() + 1).padStart(2, '0')}-${String(hoje.getDate()).padStart(2, '0')}`
  return {
    tipo: 'duplicata',
    pessoaId: '',
    planoFinanceiroId: '',
    numeroDocumento: '',
    dataEmissao: iso,
    vencimento: '',
    valorTotal: '',
    valorDesconto: '0',
    valorJuros: '0',
    valorMulta: '0',
    valorComissao: '0',
    observacao: '',
  }
}

export function contaParaForm(conta: ContaReceberLista): FormContaReceber {
  return {
    tipo: (conta.tipo === 'credito' ? 'credito' : 'duplicata') as TipoContaReceber,
    pessoaId: conta.pessoaId ?? '',
    planoFinanceiroId: conta.planoFinanceiroId ?? '',
    numeroDocumento: conta.numeroDocumento ?? '',
    dataEmissao: conta.dataEmissao ? conta.dataEmissao.slice(0, 10) : '',
    vencimento: conta.vencimento ? conta.vencimento.slice(0, 10) : '',
    valorTotal: String(conta.valorTotal ?? ''),
    valorDesconto: String(conta.valorDesconto ?? 0),
    valorJuros: String(conta.valorJuros ?? 0),
    valorMulta: String(conta.valorMulta ?? 0),
    valorComissao: String(conta.valorComissao ?? 0),
    observacao: conta.observacao ?? '',
  }
}

const ROTULO_ORIGEM: Record<string, string> = {
  manual: 'Manual',
  pedido_venda: 'Pedido de venda',
  conciliacao: 'Conciliação bancária',
}

/** Origem do título escrita para gente (nunca o nome técnico, como "pedido_venda"). */
export function rotuloOrigemContaReceber(origem: string): string {
  if (ROTULO_ORIGEM[origem]) return ROTULO_ORIGEM[origem]
  const texto = String(origem ?? '').replace(/[_-]+/g, ' ').trim()
  return texto ? texto.charAt(0).toUpperCase() + texto.slice(1) : '—'
}

// ─── Forma de recebimento ────────────────────────────────────────────────────

/** Filtro "Não informada": títulos sem forma conhecida (lançados à mão, ainda em aberto). */
export const FORMA_NAO_INFORMADA = 'sem_forma'

const ROTULO_FORMA_RECEBIMENTO: Record<string, string> = {
  cartao_credito: 'Cartão de crédito',
  cartao_debito: 'Cartão de débito',
  boleto: 'Boleto',
  pix: 'Pix',
  dinheiro: 'Dinheiro',
  credito_cliente: 'Crédito do cliente',
}

export const OPCOES_FORMA_RECEBIMENTO: { value: string; label: string }[] = [
  { value: '', label: 'Todas' },
  ...Object.entries(ROTULO_FORMA_RECEBIMENTO).map(([value, label]) => ({ value, label })),
  { value: FORMA_NAO_INFORMADA, label: 'Não informada' },
]

export function rotuloFormaRecebimento(forma: string | null | undefined): string {
  return forma ? ROTULO_FORMA_RECEBIMENTO[forma] ?? forma : '—'
}

const formaConhecida = (v: unknown): string | null => (typeof v === 'string' && ROTULO_FORMA_RECEBIMENTO[v] ? v : null)

/**
 * Como o título é (ou foi) recebido. Vem, nesta ordem: do cartão (parcela da adquirente), da
 * forma gravada no título, do boleto emitido, do texto do recebimento no caixa (títulos
 * antigos, que só guardavam a forma na observação) e da baixa. Sem nada disso: null.
 */
export function formaDoTitulo(titulo: Record<string, unknown>): string | null {
  const doCartao = formaConhecida((titulo.cartao as { forma?: unknown } | null | undefined)?.forma)
  if (doCartao) return doCartao
  if (titulo.cartao) return 'cartao_credito'
  const gravada = formaConhecida(titulo.formaPagamento)
  if (gravada) return gravada
  if (titulo.boleto) return 'boleto'
  const noTexto = [...String(titulo.observacao ?? '').matchAll(/(?:Venda paga|Recebido) no caixa \(([a-z_]+)\)/g)]
  const doTexto = formaConhecida(noTexto[noTexto.length - 1]?.[1])
  if (doTexto) return doTexto
  const baixas = (Array.isArray(titulo.baixas) ? titulo.baixas : []) as { forma?: unknown; canceladaEm?: unknown }[]
  for (const b of [...baixas].reverse()) {
    if (!b.canceladaEm && formaConhecida(b.forma)) return String(b.forma)
  }
  // Título antigo de venda a prazo (sem a forma gravada): só o boleto nascia em aberto com este texto.
  if (titulo.origem === 'pedido_venda' && titulo.status !== 'cancelado' && /^Pedido de venda nº/.test(String(titulo.observacao ?? ''))) {
    return 'boleto'
  }
  return null
}

/** Texto digitado contra texto gravado: sem acento, sem caixa e sem espaço sobrando. */
export function contemTexto(gravado: unknown, digitado: string): boolean {
  const limpar = (v: unknown) =>
    String(v ?? '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/\s+/g, ' ')
      .trim()
  const alvo = limpar(digitado)
  return !alvo || limpar(gravado).includes(alvo)
}

export function rotuloTipo(tipo: string): string {
  if (tipo === 'credito') return 'Crédito'
  if (tipo === 'duplicata') return 'Duplicata'
  return tipo
}

export function rotuloStatusContaReceber(status: string): string {
  if (status === 'aberto') return 'Aberto'
  if (status === 'parcial') return 'Parcial'
  if (status === 'pago') return 'Recebido'
  if (status === 'cancelado') return 'Cancelado'
  return status
}

export type VarianteStatusContaReceber =
  | 'ativo'
  | 'inativo'
  | 'info'
  | 'pendente'
  | 'reprovado'
  | 'aguardando'
  | 'sucesso'

export function varianteStatusContaReceber(status: string): VarianteStatusContaReceber {
  if (status === 'aberto') return 'aguardando'
  if (status === 'parcial') return 'pendente'
  if (status === 'pago') return 'sucesso'
  if (status === 'cancelado') return 'inativo'
  return 'info'
}

export function classeLinhaStatusContaReceber(status: string, vencido: boolean): string {
  if (status === 'pago') return 'bg-emerald-500/5 hover:bg-emerald-500/10'
  if (status === 'cancelado') return 'bg-muted/40 text-muted-foreground hover:bg-muted/50'
  if (status === 'parcial') return 'bg-amber-500/5 hover:bg-amber-500/10'
  if (vencido) return 'bg-destructive/5 hover:bg-destructive/10'
  return 'hover:bg-muted/40'
}

/**
 * Data sem hora ("2026-12-08" ou meia-noite UTC): devolve o dia como está escrito.
 * `new Date('2026-12-08')` é meia-noite UTC — no Brasil cairia no dia anterior.
 */
function dataCivil(iso: string): string | null {
  const m = iso.match(/^(\d{4}-\d{2}-\d{2})(?:T00:00:00(?:\.0+)?(?:Z|\+00:00))?$/)
  return m?.[1] ?? null
}

export function diasAteVencimento(iso: string | null | undefined): number | null {
  if (!iso) return null
  const civil = dataCivil(iso)
  const [ano, mes, dia] = civil ? civil.split('-').map(Number) : []
  const v = civil ? new Date(ano, mes - 1, dia) : new Date(iso)
  if (Number.isNaN(v.getTime())) return null
  const hoje = new Date()
  hoje.setHours(0, 0, 0, 0)
  v.setHours(0, 0, 0, 0)
  return Math.round((v.getTime() - hoje.getTime()) / 86400000)
}

export function tituloVencido(status: string, vencimento: string | null | undefined): boolean {
  if (status === 'pago' || status === 'cancelado') return false
  const dias = diasAteVencimento(vencimento)
  return dias != null && dias < 0
}

/** Filtro de status que traz tudo, inclusive os cancelados (o padrão esconde os cancelados). */
export const STATUS_TODOS_COM_CANCELADOS = 'todos'

/** Sem status escolhido, a lista não mostra títulos cancelados (ex.: pedido que voltou a orçamento). */
export function filtrarCanceladosDaLista<T extends { status: string }>(contas: T[], status: string): T[] {
  return status ? contas : contas.filter((c) => c.status !== 'cancelado')
}

/**
 * A conta é do cliente? A dele mesmo (pessoaId) ou a parcela de cartão de uma venda dele, que
 * fica no nome da adquirente.
 */
export function contaEhDoCliente(conta: Record<string, unknown>, clienteId: string): boolean {
  if (!clienteId) return false
  if (String(conta.pessoaId) === clienteId) return true
  return (conta.cartao as { clienteId?: unknown } | null | undefined)?.clienteId === clienteId
}

/** Filtro de status que junta aberto e parcial: tudo o que ainda falta receber. */
export const SITUACAO_EM_ABERTO = 'em_aberto'

export const OPCOES_STATUS_CONTA_RECEBER: { value: string; label: string }[] = [
  { value: '', label: 'Todos, sem cancelados' },
  { value: STATUS_TODOS_COM_CANCELADOS, label: 'Todos, com cancelados' },
  { value: SITUACAO_EM_ABERTO, label: 'Em aberto (aberto e parcial)' },
  { value: 'aberto', label: 'Aberto' },
  { value: 'parcial', label: 'Parcial' },
  { value: 'pago', label: 'Recebido' },
  { value: 'cancelado', label: 'Cancelado' },
]

export function formatarCodigoContaReceber(codigo: string): string {
  const n = Number(String(codigo).replace(/\D/g, ''))
  if (!Number.isFinite(n) || n <= 0) return codigo
  return n.toLocaleString('pt-BR')
}

export function formatarMoedaBr(valor: number): string {
  return valor.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
}

export function formatarDataBr(iso: string | null | undefined): string {
  if (!iso) return '—'
  const civil = dataCivil(iso)
  if (civil) {
    const [ano, mes, dia] = civil.split('-')
    return `${dia}/${mes}/${ano}`
  }
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return '—'
  return d.toLocaleDateString('pt-BR')
}

function parseDinheiro(texto: string): number {
  const t = texto.trim().replace(/\./g, '').replace(',', '.')
  const n = Number(t)
  return Number.isFinite(n) ? n : Number.NaN
}

export function valorLiquidoForm(form: FormContaReceber): number {
  const total = parseDinheiro(form.valorTotal)
  const desconto = parseDinheiro(form.valorDesconto) || 0
  if (!Number.isFinite(total)) return 0
  return Math.max(0, Math.round((total - desconto) * 100) / 100)
}

export function validarFormContaReceber(form: FormContaReceber): string | null {
  if (!form.vencimento) return 'Data de vencimento é obrigatória'
  const valor = parseDinheiro(form.valorTotal)
  if (!Number.isFinite(valor) || valor <= 0) return 'Informe o valor do documento'
  return null
}

export function formParaPayload(form: FormContaReceber) {
  return {
    tipo: form.tipo,
    pessoaId: form.pessoaId || null,
    planoFinanceiroId: form.planoFinanceiroId || null,
    numeroDocumento: form.numeroDocumento.trim() || null,
    dataEmissao: form.dataEmissao || null,
    vencimento: form.vencimento,
    valorTotal: parseDinheiro(form.valorTotal),
    valorDesconto: parseDinheiro(form.valorDesconto) || 0,
    valorJuros: parseDinheiro(form.valorJuros) || 0,
    valorMulta: parseDinheiro(form.valorMulta) || 0,
    valorComissao: parseDinheiro(form.valorComissao) || 0,
    observacao: form.observacao.trim() || null,
  }
}

// ─── Resumo, atalhos, ordenação, totais e planilha da aba Títulos ────────────

export type ResumoContasReceber = Record<'aReceber' | 'vencido' | 'venceEm30Dias' | 'recebidoNoMes', { valor: number; quantidade: number }>

/** Dia do computador (AAAA-MM-DD), somando dias quando pedido. */
export function diaLocalIso(maisDias = 0, base: Date = new Date()): string {
  const d = new Date(base.getFullYear(), base.getMonth(), base.getDate() + maisDias)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

export type AtalhoContaReceber = 'em_aberto' | 'vencidos' | 'vence_hoje' | 'proximos_7' | 'recebidos'

export const ATALHOS_CONTA_RECEBER: { id: AtalhoContaReceber; rotulo: string }[] = [
  { id: 'em_aberto', rotulo: 'Em aberto' },
  { id: 'vencidos', rotulo: 'Vencidos' },
  { id: 'vence_hoje', rotulo: 'Vence hoje' },
  { id: 'proximos_7', rotulo: 'Próximos 7 dias' },
  { id: 'recebidos', rotulo: 'Recebidos' },
]

/** O que cada atalho põe nos filtros de status e vencimento (os outros filtros ficam como estão). */
export function filtrosDoAtalho(atalho: AtalhoContaReceber, hoje: Date = new Date()): { status: string; vencimentoDe: string; vencimentoAte: string } {
  if (atalho === 'vencidos') return { status: SITUACAO_EM_ABERTO, vencimentoDe: '', vencimentoAte: diaLocalIso(-1, hoje) }
  if (atalho === 'vence_hoje') return { status: SITUACAO_EM_ABERTO, vencimentoDe: diaLocalIso(0, hoje), vencimentoAte: diaLocalIso(0, hoje) }
  if (atalho === 'proximos_7') return { status: SITUACAO_EM_ABERTO, vencimentoDe: diaLocalIso(0, hoje), vencimentoAte: diaLocalIso(7, hoje) }
  if (atalho === 'recebidos') return { status: 'pago', vencimentoDe: '', vencimentoAte: '' }
  return { status: SITUACAO_EM_ABERTO, vencimentoDe: '', vencimentoAte: '' }
}

/** Qual atalho corresponde aos filtros de agora (null = nenhum). */
export function atalhoAtivo(f: { status: string; vencimentoDe: string; vencimentoAte: string }, hoje: Date = new Date()): AtalhoContaReceber | null {
  for (const { id } of ATALHOS_CONTA_RECEBER) {
    const a = filtrosDoAtalho(id, hoje)
    if (a.status === f.status && a.vencimentoDe === f.vencimentoDe && a.vencimentoAte === f.vencimentoAte) return id
  }
  return null
}

export type ColunaOrdenacaoContaReceber = 'codigo' | 'dataEmissao' | 'vencimento' | 'pessoa' | 'numeroDocumento' | 'forma' | 'valorTotal' | 'valorDesconto' | 'saldo' | 'status'
export type OrdenacaoContaReceber = { coluna: ColunaOrdenacaoContaReceber; sentido: 'asc' | 'desc' }

const saldoDaConta = (c: ContaReceberLista) => Number(c.saldoDevedor ?? c.valorTotal) || 0

function valorDaColuna(c: ContaReceberLista, coluna: ColunaOrdenacaoContaReceber): string | number {
  if (coluna === 'valorTotal') return Number(c.valorTotal) || 0
  if (coluna === 'valorDesconto') return Number(c.valorDesconto) || 0
  if (coluna === 'saldo') return saldoDaConta(c)
  if (coluna === 'pessoa') return c.pessoa?.nome ?? ''
  if (coluna === 'forma') return rotuloFormaRecebimento(c.formaRecebimento)
  if (coluna === 'status') return rotuloStatusContaReceber(c.status)
  if (coluna === 'dataEmissao' || coluna === 'vencimento') return String(c[coluna] ?? '').slice(0, 10)
  return String(c[coluna] ?? '')
}

/** Lista ordenada pela coluna (sem mexer na original); empate mantém a ordem em que veio. */
export function ordenarContasReceber(contas: ContaReceberLista[], ordenacao: OrdenacaoContaReceber | null): ContaReceberLista[] {
  if (!ordenacao) return contas
  const fator = ordenacao.sentido === 'asc' ? 1 : -1
  return contas
    .map((conta, i) => ({ conta, i, v: valorDaColuna(conta, ordenacao.coluna) }))
    .sort((a, b) => {
      const comparacao =
        typeof a.v === 'number' && typeof b.v === 'number'
          ? a.v - b.v
          : String(a.v).localeCompare(String(b.v), 'pt-BR', { numeric: true, sensitivity: 'base' })
      return comparacao * fator || a.i - b.i
    })
    .map((x) => x.conta)
}

/** Total do que está filtrado: bruto, retenção/desconto e saldo. Cancelado não soma. */
export function totaisContasReceber(contas: ContaReceberLista[]) {
  const centavos = { bruto: 0, retencao: 0, saldo: 0 }
  let quantidade = 0
  for (const c of contas) {
    if (c.status === 'cancelado') continue
    quantidade++
    centavos.bruto += Math.round((Number(c.valorTotal) || 0) * 100)
    centavos.retencao += Math.round((Number(c.valorDesconto) || 0) * 100)
    centavos.saldo += Math.round(saldoDaConta(c) * 100)
  }
  return { quantidade, bruto: centavos.bruto / 100, retencao: centavos.retencao / 100, saldo: centavos.saldo / 100 }
}

/** Planilha (CSV com ponto e vírgula, como o Excel em português abre) do que está na lista. */
export function csvContasReceber(contas: ContaReceberLista[]): string {
  const numero = (v: unknown) => (Number(v) || 0).toFixed(2).replace('.', ',')
  const data = (v: string | null | undefined) => (v ? formatarDataBr(v) : '')
  const celula = (v: unknown) => {
    let texto = String(v ?? '')
    // Texto que começa com = + - @ viraria fórmula ao abrir a planilha.
    if (/^[=+\-@\t\r]/.test(texto)) texto = `'${texto}`
    return /[";\n\r]/.test(texto) ? `"${texto.replace(/"/g, '""')}"` : texto
  }
  const linhas = [
    ['Código', 'Emissão', 'Vencimento', 'Pagador', 'Cliente da venda', 'Documento', 'Forma', 'Cartão', 'Parcela', 'Bruto', 'Retenção / desconto', 'Saldo a receber', 'Tipo', 'Origem', 'Status'],
    ...contas.map((c) => [
      c.codigoExibicao ?? c.codigo,
      data(c.dataEmissao),
      data(c.vencimento),
      c.pessoa?.nome ?? '',
      c.cartao?.clienteNome ?? '',
      c.numeroDocumento ?? '',
      c.formaRecebimento ? rotuloFormaRecebimento(c.formaRecebimento) : '',
      c.cartao?.nome ?? '',
      c.cartao?.totalParcelas ? `${c.cartao.parcela ?? 1}/${c.cartao.totalParcelas}` : '',
      numero(c.valorTotal),
      numero(c.valorDesconto),
      numero(saldoDaConta(c)),
      rotuloTipo(c.tipo),
      rotuloOrigemContaReceber(c.origem),
      rotuloStatusContaReceber(c.status),
    ]),
  ]
  return linhas.map((l) => l.map(celula).join(';')).join('\r\n')
}

export const TITULOS_POR_PAGINA = 25
// ─── Aba Baixas: filtros e diferença do repasse ──────────────────────────────

export type FiltrosBaixaContaReceber = { busca: string; forma: string; cartaoId: string; vencimentoDe: string; vencimentoAte: string }

export const FILTROS_BAIXA_VAZIOS: FiltrosBaixaContaReceber = { busca: '', forma: '', cartaoId: '', vencimentoDe: '', vencimentoAte: '' }

/** O título entra na lista de baixa com estes filtros? (busca: código, documento, pagador ou cliente da venda) */
export function tituloPassaNoFiltroDeBaixa(c: ContaReceberLista, f: FiltrosBaixaContaReceber): boolean {
  const vencimento = String(c.vencimento ?? '').slice(0, 10)
  if (f.vencimentoDe && !(vencimento && vencimento >= f.vencimentoDe)) return false
  if (f.vencimentoAte && !(vencimento && vencimento <= f.vencimentoAte)) return false
  if (f.forma && (f.forma === FORMA_NAO_INFORMADA ? !!c.formaRecebimento : c.formaRecebimento !== f.forma)) return false
  if (f.cartaoId && c.cartao?.cartaoId !== f.cartaoId) return false
  if (!f.busca.trim()) return true
  return [c.codigo, c.codigoExibicao, c.numeroDocumento, c.pessoa?.nome, c.cartao?.clienteNome, c.cartao?.nome].some((v) => contemTexto(v, f.busca))
}

/**
 * Reparte uma diferença (o banco creditou menos que a soma dos títulos) em desconto, na
 * proporção do principal de cada um; o último leva os centavos que sobram. Nenhum desconto
 * passa do principal do título. Diferença zero, negativa ou maior que o total: tudo zero.
 */
export function repartirDesconto(principais: number[], diferenca: number): number[] {
  const centavos = principais.map((p) => Math.max(0, Math.round(p * 100)))
  const total = centavos.reduce((s, c) => s + c, 0)
  const alvo = Math.round(diferenca * 100)
  if (alvo <= 0 || total <= 0 || alvo > total) return principais.map(() => 0)
  let resto = alvo
  const ultimo = centavos.reduce((u, c, i) => (c > 0 ? i : u), -1)
  return centavos.map((c, i) => {
    const parte = i === ultimo ? resto : Math.min(c, Math.floor((alvo * c) / total))
    resto -= parte
    return parte / 100
  })
}