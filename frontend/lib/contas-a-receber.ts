import { numeroOpcional } from '@/lib/numero-brasileiro'
import { type GrupoVencimento, contaEmAberto, dataCivilDoIso, grupoDoVencimento, saldoDaConta as saldoEmAberto, valorParaCampo } from '@/lib/contas-a-pagar'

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
  /** Pedido de venda que gerou o título (origem 'pedido_venda'). */
  origemId?: string | null
  /** Boleto emitido no banco para este título. */
  boleto?: { status?: string; linhaDigitavel?: string | null; nossoNumero?: string | null } | null
  /** Vezes em que o cliente foi cobrado por este título. */
  contatosCobranca?: ContatoCobranca[]
  createdAt: string
  updatedAt: string
}

export type ContatoCobranca = {
  id: string
  data: string
  meio: 'whatsapp' | 'telefone' | 'outro' | string
  observacao: string | null
  usuario: { id: string; name: string } | null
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
    valorTotal: valorParaCampo(conta.valorTotal ?? null),
    valorDesconto: valorParaCampo(conta.valorDesconto ?? 0),
    valorJuros: valorParaCampo(conta.valorJuros ?? 0),
    valorMulta: valorParaCampo(conta.valorMulta ?? 0),
    valorComissao: valorParaCampo(conta.valorComissao ?? 0),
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

/** Filtro de status que traz tudo, inclusive os cancelados (o padrão esconde os cancelados). */
export const STATUS_TODOS_COM_CANCELADOS = 'todos'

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

/** Vazio = 0; ilegível = NaN (a validação mostra o erro). */
function parseDinheiro(texto: string): number {
  return numeroOpcional(texto) ?? 0
}

export function valorLiquidoForm(form: FormContaReceber): number {
  const total = parseDinheiro(form.valorTotal)
  const desconto = parseDinheiro(form.valorDesconto) || 0
  if (!Number.isFinite(total)) return 0
  return Math.max(0, Math.round((total - desconto) * 100) / 100)
}

/** O plano só é exigido quando a empresa tem planos de receita cadastrados para escolher. */
export function validarFormContaReceber(form: FormContaReceber, opcoes: { exigirPlano?: boolean } = {}): string | null {
  if (!form.pessoaId) return 'Escolha o cliente'
  const valor = parseDinheiro(form.valorTotal)
  if (!Number.isFinite(valor) || valor <= 0) return 'Informe o valor'
  if (!form.vencimento) return 'Informe o vencimento'
  if (opcoes.exigirPlano && !form.planoFinanceiroId) return 'Escolha o plano financeiro'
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

// ─── Resumo e planilha ────────────

export type ResumoContasReceber = Record<'aReceber' | 'vencido' | 'venceEm30Dias' | 'recebidoNoMes', { valor: number; quantidade: number }>

/** Dia do computador (AAAA-MM-DD), somando dias quando pedido. */
export function diaLocalIso(maisDias = 0, base: Date = new Date()): string {
  const d = new Date(base.getFullYear(), base.getMonth(), base.getDate() + maisDias)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

const saldoDaConta = (c: ContaReceberLista) => Number(c.saldoDevedor ?? c.valorTotal) || 0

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

// ─── Diferença do repasse de cartão ──────────────────────────────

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

// ─── Tela nova: clientes × cartões, repasses, quem paga e cobrança ───────────

/** Quem paga o título: o cliente, ou a adquirente com o cartão (parcela de venda no cartão). */
export function nomeDoPagador(c: ContaReceberLista): string {
  if (!c.cartao) return c.pessoa?.nome ?? 'Sem cliente'
  return [c.pessoa?.nome ?? c.cartao.adquirenteNome, c.cartao.nome].filter(Boolean).join(' · ') || 'Cartão'
}

export const chaveDoPagador = (c: ContaReceberLista) =>
  c.cartao ? `cartao:${c.cartao.cartaoId ?? c.pessoaId ?? nomeDoPagador(c)}` : `pessoa:${c.pessoaId ?? ''}`

const emCentavos = (v: unknown) => Math.round((Number(v) || 0) * 100)

/** Quanto entrou de fato pelo título (recebimentos não estornados, com juros e descontos). */
function recebidoDoTitulo(c: ContaReceberLista): number | null {
  const validas = ((c.baixas ?? []) as (Partial<ContaReceberBaixaItem> & { valor?: number; cancelada?: boolean; canceladaEm?: string | null })[]).filter((b) => !b.canceladaEm && b.cancelada !== true)
  if (!validas.length) return null
  return validas.reduce((s, b) => s + emCentavos(b.valorTotalPago ?? b.valor), 0) / 100
}

/**
 * O que a linha mostra de valor: o saldo enquanto falta receber; no título quitado, o que entrou
 * de fato (ou o líquido, quando não há recebimento registrado).
 */
export function valorDaLinha(c: ContaReceberLista): number {
  if (contaEmAberto(c)) return saldoEmAberto(c)
  return (c.status === 'pago' ? recebidoDoTitulo(c) : null) ?? (Number(c.valorLiquido ?? c.valorTotal) || 0)
}

/** Soma em centavos (para não acumular erro) do que as linhas mostram. */
export const somaDasLinhas = (titulos: ContaReceberLista[]) => titulos.reduce((s, c) => s + emCentavos(valorDaLinha(c)), 0) / 100

/** Busca única: código, documento, pagador, cliente da venda, cartão e plano financeiro. */
export function tituloPassaNaBusca(c: ContaReceberLista, busca: string): boolean {
  if (!busca.trim()) return true
  return [c.codigoExibicao, c.codigo, c.numeroDocumento, c.pessoa?.nome, c.pessoa?.nomeFantasia, c.pessoa?.documento, c.cartao?.clienteNome, c.cartao?.nome, c.planoFinanceiro?.nome]
    .some((v) => contemTexto(v, busca))
}

export type GrupoDoTitulo = GrupoVencimento | 'recebidos' | 'cancelados'

export function grupoDoTitulo(c: ContaReceberLista, hoje: string): GrupoDoTitulo {
  return c.status === 'pago' ? 'recebidos' : c.status === 'cancelado' ? 'cancelados' : grupoDoVencimento(c.vencimento, hoje)
}

/** Quanto falta receber de clientes e de cartões (este já líquido da taxa). */
export function aReceberPorOrigem(titulos: ContaReceberLista[]): { clientes: number; cartoes: number } {
  let clientes = 0, cartoes = 0
  for (const c of titulos) {
    if (!contaEmAberto(c)) continue
    if (c.cartao) cartoes += emCentavos(saldoEmAberto(c))
    else clientes += emCentavos(saldoEmAberto(c))
  }
  return { clientes: clientes / 100, cartoes: cartoes / 100 }
}

/** Parcelas de cartão do mesmo dia e do mesmo cartão entram juntas no banco: é o repasse. */
export type RepasseDeCartao = { chave: string; nome: string; vencimento: string | null; titulos: ContaReceberLista[] }
export type ItemDaLista = { tipo: 'titulo'; titulo: ContaReceberLista } | { tipo: 'repasse'; repasse: RepasseDeCartao }

/**
 * Junta as parcelas de cartão em aberto num repasse por dia e cartão (na posição da primeira);
 * o resto continua linha a linha. Repasse de uma parcela só fica como título comum.
 */
export function itensDaLista(titulos: ContaReceberLista[]): ItemDaLista[] {
  const repasses = new Map<string, RepasseDeCartao>()
  const itens: ItemDaLista[] = []
  for (const titulo of titulos) {
    if (!titulo.cartao || !contaEmAberto(titulo)) {
      itens.push({ tipo: 'titulo', titulo })
      continue
    }
    const chave = `${dataCivilDoIso(titulo.vencimento) ?? ''}|${chaveDoPagador(titulo)}`
    let repasse = repasses.get(chave)
    if (!repasse) {
      repasse = { chave, nome: nomeDoPagador(titulo), vencimento: titulo.vencimento, titulos: [] }
      repasses.set(chave, repasse)
      itens.push({ tipo: 'repasse', repasse })
    }
    repasse.titulos.push(titulo)
  }
  return itens.map((item) => (item.tipo === 'repasse' && item.repasse.titulos.length === 1 ? { tipo: 'titulo', titulo: item.repasse.titulos[0] } : item))
}

/** Do repasse: quanto foi vendido, quanto a adquirente retém e quanto deve entrar na conta. */
export function totaisDoRepasse(titulos: ContaReceberLista[]): { bruto: number; taxa: number; liquido: number } {
  let bruto = 0, taxa = 0, liquido = 0
  for (const c of titulos) {
    bruto += emCentavos(c.valorTotal)
    taxa += emCentavos(c.valorDesconto)
    liquido += emCentavos(saldoEmAberto(c))
  }
  return { bruto: bruto / 100, taxa: taxa / 100, liquido: liquido / 100 }
}

export type ResumoDoPagador = {
  chave: string
  nome: string
  cartao: boolean
  pessoaId: string | null
  titulos: ContaReceberLista[]
  total: number
  vencido: number
  quantidadeVencida: number
  /** Dias de atraso do título vencido mais antigo (0 = nada vencido). */
  diasDoMaisAntigo: number
}

/** Títulos agrupados por quem paga; primeiro quem mais deve em atraso, depois quem mais deve. */
export function resumoPorPagador(titulos: ContaReceberLista[], hoje: string): ResumoDoPagador[] {
  const mapa = new Map<string, ResumoDoPagador & { centavos: number; centavosVencidos: number }>()
  const hojeMs = Date.parse(`${hoje}T00:00:00Z`)
  for (const c of titulos) {
    const chave = chaveDoPagador(c)
    let r = mapa.get(chave)
    if (!r) {
      r = { chave, nome: nomeDoPagador(c), cartao: !!c.cartao, pessoaId: c.pessoaId, titulos: [], total: 0, vencido: 0, quantidadeVencida: 0, diasDoMaisAntigo: 0, centavos: 0, centavosVencidos: 0 }
      mapa.set(chave, r)
    }
    r.titulos.push(c)
    r.centavos += emCentavos(valorDaLinha(c))
    if (contaEmAberto(c) && grupoDoVencimento(c.vencimento, hoje) === 'vencidas') {
      r.centavosVencidos += emCentavos(saldoEmAberto(c))
      r.quantidadeVencida += 1
      const dias = Math.round((hojeMs - Date.parse(`${dataCivilDoIso(c.vencimento)}T00:00:00Z`)) / 86400000)
      if (dias > r.diasDoMaisAntigo) r.diasDoMaisAntigo = dias
    }
  }
  return [...mapa.values()]
    .map(({ centavos, centavosVencidos, ...r }) => ({ ...r, total: centavos / 100, vencido: centavosVencidos / 100 }))
    .sort((a, b) => b.vencido - a.vencido || b.total - a.total || a.nome.localeCompare(b.nome, 'pt-BR'))
}

/** Títulos de um cliente que já venceram e ainda não foram recebidos, do mais antigo ao mais novo. */
export function titulosVencidosDoCliente(titulos: ContaReceberLista[], pessoaId: string, hoje: string): ContaReceberLista[] {
  return titulos
    .filter((c) => !c.cartao && c.pessoaId === pessoaId && contaEmAberto(c) && grupoDoVencimento(c.vencimento, hoje) === 'vencidas')
    .sort((a, b) => String(a.vencimento).localeCompare(String(b.vencimento)))
}

/** Mensagem pronta de cobrança (o usuário pode ajustar antes de enviar). */
export function mensagemDeCobranca(vencidos: ContaReceberLista[], empresa?: string | null): string {
  const linhas = vencidos.map((c) => `• ${c.numeroDocumento || c.codigoExibicao || c.codigo} — venceu em ${formatarDataBr(c.vencimento)} — ${formatarMoedaBr(saldoEmAberto(c))}`)
  const total = vencidos.reduce((s, c) => s + emCentavos(saldoEmAberto(c)), 0) / 100
  return [
    `Olá! Aqui é do financeiro${empresa?.trim() ? ` da ${empresa.trim()}` : ''}.`,
    vencidos.length === 1 ? 'Consta em aberto no seu cadastro:' : 'Constam em aberto no seu cadastro:',
    ...linhas,
    ...(vencidos.length > 1 ? [`Total vencido: ${formatarMoedaBr(total)}`] : []),
    'Pode nos avisar quando for pagar, ou se já pagou? Obrigado!',
  ].join('\n')
}

export const rotuloMeioDeContato = (meio: string) => (meio === 'whatsapp' ? 'WhatsApp' : meio === 'telefone' ? 'telefone' : 'outro meio')
