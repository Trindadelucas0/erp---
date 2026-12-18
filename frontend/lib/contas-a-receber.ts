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

export const OPCOES_STATUS_CONTA_RECEBER: { value: string; label: string }[] = [
  { value: '', label: 'Todos, sem cancelados' },
  { value: STATUS_TODOS_COM_CANCELADOS, label: 'Todos, com cancelados' },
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
