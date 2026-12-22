import { numeroOpcional } from '@/lib/numero-brasileiro'
import { diaBrasilia } from '@/lib/data-brasilia'
import { hojeLocal } from '@/lib/logistica'

/** "credito": crédito do cliente (devolução de venda já paga), usado como pagamento nas próximas compras. */
export type TipoContaPagar = 'duplicata' | 'tributos' | 'credito'
export type TipoTributo = 'darf_simples' | 'darf_normal' | 'gps'
export type PlanoFinanceiroOpcao = { id: string; nome: string; codigo?: string; descricao?: string }

/** Normaliza item de GET /planos-financeiros (catálogo pode vir com nome e/ou descricao). */
export function mapearPlanoFinanceiroOpcao(p: {
  id: string
  codigo?: string
  nome?: string
  descricao?: string
}): PlanoFinanceiroOpcao {
  return {
    id: p.id,
    nome: p.nome ?? p.descricao ?? p.codigo ?? '',
    codigo: p.codigo,
  }
}

export type ContaPagarLista = {
  id: string
  codigo: string
  codigoExibicao?: string
  tipo: TipoContaPagar | string
  tipoTributo: TipoTributo | string | null
  codigoReceita: string | null
  numeroReferencia: string | null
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
  nfeRecebidaId?: string | null
  /** nNF da chave ou documento do título — selo NFe na UI (não confundir com nDup da parcela). */
  numeroNota?: string | null
  despesaEntradaId?: string | null
  numeroDocumento: string | null
  dataEmissao: string | null
  dataCadastro: string
  vencimento: string | null
  status: string
  valorTotal: number
  valorDesconto: number
  valorJuros: number
  valorMulta: number
  valorImpostoRetido: number
  valorLiquido: number
  saldoDevedor?: number
  valorPagoPrincipal?: number
  totalJurosBaixas?: number
  totalMultaBaixas?: number
  parcelaId?: string | null
  observacao: string | null
  meioPagamento?: string | null
  linhaDigitavel?: string | null
  parcelas?: Array<{
    id: string
    numeroParcela: number
    numeroDocumento: string | null
    vencimento: string
    valor: number
    valorPago: number
    saldoDevedor: number
    status: string
    baixas?: ContaPagarBaixaItem[]
  }>
  baixas?: ContaPagarBaixaItem[]
  createdAt: string
  updatedAt: string
}

export type ContaPagarBaixaItem = {
  id: string
  pagoEm: string
  valorPrincipal: number
  valorJuros: number
  valorMulta: number
  valorDesconto: number
  canceladaEm: string | null
  valorTotalPago: number
  observacao: string | null
  createdAt: string
  usuario: { id: string; name: string } | null
  conta: { id: string; nome: string } | null
  numeroParcela?: number
  parcelaId?: string
  /** Baixa feita no caixa (venda ou crédito do cliente): não se estorna pelo histórico. */
  doCaixa?: boolean
}

export type FormContaPagar = {
  tipo: TipoContaPagar
  tipoTributo: TipoTributo | ''
  codigoReceita: string
  numeroReferencia: string
  pessoaId: string
  planoFinanceiroId: string
  numeroDocumento: string
  dataEmissao: string
  vencimento: string
  valorTotal: string
  valorDesconto: string
  valorJuros: string
  valorMulta: string
  valorImpostoRetido: string
  observacao: string
  meioPagamento: string
  linhaDigitavel: string
}

export const OPCOES_TIPO_TRIBUTO: { value: TipoTributo; label: string }[] = [
  { value: 'darf_simples', label: 'DARF Simples' },
  { value: 'darf_normal', label: 'DARF Normal' },
  { value: 'gps', label: 'GPS' },
]

export function formContaPagarVazio(agora = new Date()): FormContaPagar {
  // Data local: `toISOString` daria o dia seguinte depois das 21h.
  const iso = hojeLocal(agora)
  return {
    tipo: 'duplicata',
    tipoTributo: '',
    codigoReceita: '',
    numeroReferencia: '',
    pessoaId: '',
    planoFinanceiroId: '',
    numeroDocumento: '',
    dataEmissao: iso,
    vencimento: '',
    valorTotal: '',
    valorDesconto: '0',
    valorJuros: '0',
    valorMulta: '0',
    valorImpostoRetido: '0',
    observacao: '',
    meioPagamento: '',
    linhaDigitavel: '',
  }
}

/**
 * Valor gravado → texto do campo, com vírgula. Os campos leem o ponto como milhar: "150.75"
 * voltaria como 15.075.
 */
export function valorParaCampo(valor: number | string | null | undefined): string {
  return valor == null ? '' : String(valor).replace('.', ',')
}

export function contaParaForm(conta: ContaPagarLista): FormContaPagar {
  return {
    tipo: (conta.tipo === 'tributos' || conta.tipo === 'credito' ? conta.tipo : 'duplicata') as TipoContaPagar,
    tipoTributo: (conta.tipoTributo as TipoTributo | null) ?? '',
    codigoReceita: conta.codigoReceita ?? '',
    numeroReferencia: conta.numeroReferencia ?? '',
    pessoaId: conta.pessoaId ?? '',
    planoFinanceiroId: conta.planoFinanceiroId ?? '',
    numeroDocumento: conta.numeroDocumento ?? '',
    dataEmissao: dataCivilDoIso(conta.dataEmissao) ?? '',
    vencimento: dataCivilDoIso(conta.vencimento) ?? '',
    valorTotal: valorParaCampo(conta.valorTotal ?? null),
    valorDesconto: valorParaCampo(conta.valorDesconto ?? 0),
    valorJuros: valorParaCampo(conta.valorJuros ?? 0),
    valorMulta: valorParaCampo(conta.valorMulta ?? 0),
    valorImpostoRetido: valorParaCampo(conta.valorImpostoRetido ?? 0),
    observacao: conta.observacao ?? '',
    meioPagamento: conta.meioPagamento ?? '',
    linhaDigitavel: conta.linhaDigitavel ?? '',
  }
}

/** Conta em aberto que se corrige pela tela: lançada à mão ou criada de um CT-e ou de uma NFS-e. */
export function contaEditavel(conta: Pick<ContaPagarLista, 'status' | 'origem'>): boolean {
  return conta.status === 'aberto' && ['manual', 'cte', 'nfse'].includes(conta.origem)
}

export function rotuloOrigemContaPagar(origem: string): string {
  if (origem === 'nfe') return 'NFe'
  if (origem === 'cte') return 'CT-e'
  if (origem === 'nfse') return 'NFS-e'
  if (origem === 'manual') return 'Manual'
  if (origem === 'devolucao_venda') return 'Devolução de venda'
  if (origem === 'boleto_a_mais') return 'Boleto pago a mais'
  return origem
}

export function rotuloTipo(tipo: string): string {
  if (tipo === 'tributos') return 'Tributos'
  if (tipo === 'duplicata') return 'Duplicata'
  if (tipo === 'credito') return 'Crédito do cliente'
  return tipo
}

export function rotuloStatusContaPagar(status: string): string {
  if (status === 'aberto') return 'Aberto'
  if (status === 'parcial') return 'Parcial'
  if (status === 'pago') return 'Pago'
  if (status === 'cancelado') return 'Cancelado'
  return status
}

export type VarianteStatusContaPagar =
  | 'ativo'
  | 'inativo'
  | 'info'
  | 'pendente'
  | 'reprovado'
  | 'aguardando'
  | 'sucesso'

export function varianteStatusContaPagar(status: string): VarianteStatusContaPagar {
  if (status === 'aberto') return 'aguardando'
  if (status === 'parcial') return 'pendente'
  if (status === 'pago') return 'sucesso'
  if (status === 'cancelado') return 'inativo'
  return 'info'
}

/** Extrai YYYY-MM-DD do ISO (prefixo) — evita deslocar um dia no fuso local. */
export function dataCivilDoIso(iso: string | null | undefined): string | null {
  return diaBrasilia(iso) || null
}

export function diasAteVencimento(iso: string | null | undefined): number | null {
  if (!iso) return null
  const civil = dataCivilDoIso(iso)
  if (!civil) {
    const v = new Date(iso)
    if (Number.isNaN(v.getTime())) return null
    const hoje = new Date()
    hoje.setHours(0, 0, 0, 0)
    v.setHours(0, 0, 0, 0)
    return Math.round((v.getTime() - hoje.getTime()) / 86400000)
  }
  const [y, m, d] = civil.split('-').map(Number)
  const venc = new Date(y, m - 1, d)
  const hoje = new Date()
  hoje.setHours(0, 0, 0, 0)
  venc.setHours(0, 0, 0, 0)
  return Math.round((venc.getTime() - hoje.getTime()) / 86400000)
}

export function tituloVencido(status: string, vencimento: string | null | undefined): boolean {
  if (status === 'pago' || status === 'cancelado') return false
  const dias = diasAteVencimento(vencimento)
  return dias != null && dias < 0
}

export function formatarMoedaBr(valor: number): string {
  return valor.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
}

export function formatarDataBr(iso: string | null | undefined): string {
  if (!iso) return '—'
  const civil = dataCivilDoIso(iso)
  if (civil) {
    const [y, m, d] = civil.split('-')
    return `${d}/${m}/${y}`
  }
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return '—'
  return d.toLocaleDateString('pt-BR')
}

/** Vazio = 0; ilegível = NaN (a validação mostra o erro). */
function parseDinheiro(texto: string): number {
  return numeroOpcional(texto) ?? 0
}

export function validarFormContaPagar(form: FormContaPagar, semCadastro = false): string | null {
  // Sem fornecedor e sem plano a despesa fica sem dono e fora do relatório por plano.
  // semCadastro: conta de CT-e ou NFS-e em nome de quem não está no cadastro, que já traz o nome do documento.
  if (!form.pessoaId && form.tipo !== 'tributos' && !semCadastro) return 'Escolha o fornecedor'
  if (!form.planoFinanceiroId) return 'Escolha o plano financeiro'
  if (!form.vencimento) return 'Data de vencimento é obrigatória'
  if (form.tipo === 'tributos' && !form.tipoTributo) {
    return 'Tipo de tributo é obrigatório quando o tipo é Tributos'
  }
  const valor = parseDinheiro(form.valorTotal)
  if (!Number.isFinite(valor) || valor <= 0) return 'Informe o valor do documento'
  return null
}

export function formParaPayload(form: FormContaPagar) {
  return {
    tipo: form.tipo,
    tipoTributo: form.tipo === 'tributos' ? form.tipoTributo || null : null,
    codigoReceita: form.tipo === 'tributos' ? form.codigoReceita.trim() || null : null,
    numeroReferencia: form.tipo === 'tributos' ? form.numeroReferencia.trim() || null : null,
    pessoaId: form.pessoaId || null,
    planoFinanceiroId: form.planoFinanceiroId || null,
    numeroDocumento: form.numeroDocumento.trim() || null,
    dataEmissao: form.dataEmissao || null,
    vencimento: form.vencimento,
    valorTotal: parseDinheiro(form.valorTotal),
    valorDesconto: parseDinheiro(form.valorDesconto) || 0,
    valorJuros: parseDinheiro(form.valorJuros) || 0,
    valorMulta: parseDinheiro(form.valorMulta) || 0,
    valorImpostoRetido: parseDinheiro(form.valorImpostoRetido) || 0,
    observacao: form.observacao.trim() || null,
    meioPagamento: form.meioPagamento || null,
    linhaDigitavel: form.linhaDigitavel.replace(/\D/g, '') || null,
  }
}

// ─── Tela nova: régua de vencimentos, parcelas, repetição e boleto ──────────────────────────

export type GrupoVencimento = 'vencidas' | 'hoje' | 'semana' | 'depois'

export const GRUPOS_VENCIMENTO: { id: GrupoVencimento; nome: string }[] = [
  { id: 'vencidas', nome: 'Vencidas' },
  { id: 'hoje', nome: 'Vencem hoje' },
  { id: 'semana', nome: 'Próximos 7 dias' },
  { id: 'depois', nome: 'Depois' },
]

const DIA_MS = 86400000
const utcDoIso = (iso: string) => {
  const [a, m, d] = iso.slice(0, 10).split('-').map(Number)
  return Date.UTC(a, m - 1, d)
}
const isoDoUtc = (ms: number) => new Date(ms).toISOString().slice(0, 10)

/** Dias do vencimento até `hoje` (negativo = em atraso). null se não houver vencimento. */
export function diasDoVencimento(vencimento: string | null | undefined, hoje: string): number | null {
  const civil = dataCivilDoIso(vencimento)
  return civil ? Math.round((utcDoIso(civil) - utcDoIso(hoje)) / DIA_MS) : null
}

/** Em que trecho da régua a conta cai. Conta sem vencimento vai para "Depois". */
export function grupoDoVencimento(vencimento: string | null | undefined, hoje: string): GrupoVencimento {
  const dias = diasDoVencimento(vencimento, hoje)
  if (dias == null) return 'depois'
  if (dias < 0) return 'vencidas'
  if (dias === 0) return 'hoje'
  return dias <= 7 ? 'semana' : 'depois'
}

/** Texto curto do prazo, para ficar ao lado da data. */
export function textoDoPrazo(dias: number | null): string {
  if (dias == null) return ''
  if (dias < 0) return `${-dias} d em atraso`
  return dias === 0 ? 'vence hoje' : `em ${dias} d`
}

export const contaEmAberto = (c: { status: string }) => c.status === 'aberto' || c.status === 'parcial'
export const saldoDaConta = (c: { saldoDevedor?: number; valorTotal: number }) => Number(c.saldoDevedor ?? c.valorTotal) || 0

export type ReguaVencimentos = Record<GrupoVencimento, { quantidade: number; valor: number }> & {
  total: { quantidade: number; valor: number }
}

/** Soma o saldo das contas em aberto por trecho de prazo (em centavos, para não acumular erro). */
export function reguaDeVencimentos(
  contas: { status: string; vencimento: string | null; saldoDevedor?: number; valorTotal: number }[],
  hoje: string
): ReguaVencimentos {
  const centavos: Record<string, number> = { vencidas: 0, hoje: 0, semana: 0, depois: 0, total: 0 }
  const quantidade: Record<string, number> = { vencidas: 0, hoje: 0, semana: 0, depois: 0, total: 0 }
  for (const c of contas) {
    if (!contaEmAberto(c)) continue
    const g = grupoDoVencimento(c.vencimento, hoje)
    const v = Math.round(saldoDaConta(c) * 100)
    centavos[g] += v
    centavos.total += v
    quantidade[g] += 1
    quantidade.total += 1
  }
  const trecho = (g: string) => ({ quantidade: quantidade[g], valor: centavos[g] / 100 })
  return { vencidas: trecho('vencidas'), hoje: trecho('hoje'), semana: trecho('semana'), depois: trecho('depois'), total: trecho('total') }
}

/** Busca única da lista: código, documento, fornecedor (razão ou fantasia) e plano financeiro. */
export function contaPassaNaBusca(c: ContaPagarLista, busca: string): boolean {
  const termo = busca.trim().toLowerCase()
  if (!termo) return true
  return [c.codigoExibicao, c.codigo, c.numeroDocumento, c.pessoa?.nome, c.pessoa?.nomeFantasia, c.pessoa?.documento, c.planoFinanceiro?.nome]
    .some((v) => String(v ?? '').toLowerCase().includes(termo))
}

/** Vencimentos mês a mês a partir do primeiro, mantendo o dia (dia 31 cai no último dia do mês curto). */
export function vencimentosMensais(primeiro: string, quantidade: number): string[] {
  const [a, m, d] = primeiro.slice(0, 10).split('-').map(Number)
  const datas: string[] = []
  for (let i = 0; i < quantidade; i += 1) {
    const ultimoDia = new Date(Date.UTC(a, m - 1 + i + 1, 0)).getUTCDate()
    datas.push(isoDoUtc(Date.UTC(a, m - 1 + i, Math.min(d, ultimoDia))))
  }
  return datas
}

/** Reparte o total em N parcelas iguais; os centavos que sobram ficam na última. */
export function repartirEmParcelas(total: number, quantidade: number): number[] {
  const centavos = Math.round(total * 100)
  if (!(quantidade >= 1) || !(centavos > 0)) return []
  const base = Math.floor(centavos / quantidade)
  return Array.from({ length: quantidade }, (_, i) => (i === quantidade - 1 ? centavos - base * (quantidade - 1) : base) / 100)
}

export type RepeticaoConta = 'unica' | 'parcelar' | 'mensal'
export const MAXIMO_DE_REPETICOES = 60

/**
 * As contas que um lançamento gera. "Parcelar" divide o valor em N vencimentos mensais;
 * "mensal" repete o valor cheio por N meses (aluguel, energia, contador).
 */
export function contasDaRepeticao(
  valor: number,
  primeiroVencimento: string,
  repeticao: RepeticaoConta,
  quantidade: number
): { vencimento: string; valor: number; rotulo: string }[] {
  const n = repeticao === 'unica' ? 1 : Math.max(1, Math.min(MAXIMO_DE_REPETICOES, Math.floor(quantidade) || 1))
  const datas = vencimentosMensais(primeiroVencimento, n)
  const valores = repeticao === 'parcelar' ? repartirEmParcelas(valor, n) : datas.map(() => Math.round(valor * 100) / 100)
  return datas.map((vencimento, i) => ({ vencimento, valor: valores[i] ?? 0, rotulo: n > 1 ? `${i + 1}/${n}` : '' }))
}

export const MEIOS_PAGAMENTO: { value: string; label: string }[] = [
  { value: 'boleto', label: 'Boleto' },
  { value: 'pix', label: 'PIX' },
  { value: 'transferencia', label: 'Transferência' },
  { value: 'debito_automatico', label: 'Débito automático' },
  { value: 'dinheiro', label: 'Dinheiro' },
  { value: 'cartao', label: 'Cartão' },
]
export const rotuloMeioPagamento = (meio: string | null | undefined) =>
  MEIOS_PAGAMENTO.find((m) => m.value === meio)?.label ?? (meio || '—')

export type BoletoLido = { valor: number | null; vencimento: string | null; tipo: 'cobranca' | 'arrecadacao' }

/**
 * Lê valor e vencimento da linha digitável (47 dígitos) ou do código de barras (44) de um boleto
 * de cobrança. Conta de consumo ou tributo (48 dígitos, começa com 8) só traz o valor.
 * O fator de vencimento conta dias desde 07/10/1997 e recomeçou em 1000 no dia 22/02/2025.
 */
export function lerLinhaDigitavel(texto: string, hoje: string): BoletoLido | { erro: string } {
  const d = texto.replace(/\D/g, '')
  if (!d) return { erro: 'Cole a linha digitável do boleto.' }
  if (d[0] === '8' && (d.length === 48 || d.length === 44)) {
    const barras = d.length === 48 ? [0, 12, 24, 36].map((i) => d.slice(i, i + 11)).join('') : d
    const temValor = barras[2] === '6' || barras[2] === '8'
    const valor = temValor ? Number(barras.slice(4, 15)) / 100 : 0
    return { valor: valor > 0 ? valor : null, vencimento: null, tipo: 'arrecadacao' }
  }
  let fator: number
  let centavos: number
  if (d.length === 47) {
    fator = Number(d.slice(33, 37))
    centavos = Number(d.slice(37, 47))
  } else if (d.length === 44) {
    fator = Number(d.slice(5, 9))
    centavos = Number(d.slice(9, 19))
  } else {
    return { erro: `A linha digitável tem 47 ou 48 dígitos; esta tem ${d.length}. Confira se copiou inteira.` }
  }
  let vencimento: string | null = null
  if (fator > 0) {
    const antigo = Date.UTC(1997, 9, 7) + fator * DIA_MS
    const novo = Date.UTC(2025, 1, 22) + (fator - 1000) * DIA_MS
    const cincoAnosAtras = utcDoIso(hoje) - 5 * 365 * DIA_MS
    vencimento = isoDoUtc(fator >= 1000 && antigo < cincoAnosAtras ? novo : antigo)
  }
  return { valor: centavos > 0 ? centavos / 100 : null, vencimento, tipo: 'cobranca' }
}

/** Planilha (CSV com ponto e vírgula, para o Excel em português) das contas na tela. */
export function csvContasPagar(contas: ContaPagarLista[]): string {
  const celula = (v: unknown) => {
    let t = String(v ?? '')
    if (/^[=+\-@\t\r]/.test(t)) t = `'${t}`
    return /[;"\r\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t
  }
  const dinheiro = (v: unknown) => (Number(v) || 0).toFixed(2).replace('.', ',')
  const linhas = [
    ['Código', 'Vencimento', 'Fornecedor', 'Documento', 'Plano financeiro', 'Valor', 'A pagar', 'Situação', 'Origem'],
    ...contas.map((c) => [
      c.codigoExibicao ?? c.codigo,
      formatarDataBr(c.vencimento),
      c.pessoa?.nome ?? '',
      c.numeroDocumento ?? '',
      c.planoFinanceiro?.nome ?? '',
      dinheiro(c.valorTotal),
      dinheiro(saldoDaConta(c)),
      rotuloStatusContaPagar(c.status),
      rotuloOrigemContaPagar(c.origem),
    ]),
  ]
  return linhas.map((l) => l.map(celula).join(';')).join('\r\n')
}
