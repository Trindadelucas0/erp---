/**
 * Painel do cliente (TV da loja) — regras puras.
 *
 * O cliente que está esperando na loja acompanha o pedido dele numa televisão: Na fila →
 * Em separação → Em conferência → Separado. Ao ficar separado, o painel toca um aviso e chama
 * o pedido. Só entram pedidos de balcão (no ato, retirada e encomenda pedidas no totem);
 * entrega não aparece, porque o cliente não está na loja.
 */

export type SituacaoPainel = 'na_fila' | 'em_separacao' | 'em_conferencia' | 'separado'

export const SITUACOES_PAINEL: readonly SituacaoPainel[] = ['na_fila', 'em_separacao', 'em_conferencia', 'separado']

export const ROTULO_SITUACAO_PAINEL: Record<SituacaoPainel, string> = {
  na_fila: 'Na fila',
  em_separacao: 'Em separação',
  em_conferencia: 'Em conferência',
  separado: 'Separado',
}

/** Pedido separado há mais tempo que isto sai do painel (ficou esquecido sem a baixa no balcão). */
export const HORAS_SEPARADO_NO_PAINEL = 12

export type PedidoPainel = {
  /** Identifica o pedido no painel (número + parte). */
  chave: string
  numero: string
  /** Pedido com mais de um tipo de entrega: qual parte é esta (ex.: "No ato"). */
  parte: string | null
  cliente: string
  situacao: SituacaoPainel
  /** Quando ficou separado. */
  separadoEm: string | null
  /** Última vez que o balcão mandou chamar de novo. */
  chamadoEm: string | null
}

const REQUISICAO_ATIVA = ['pendente', 'disponivel', 'atribuida', 'em_execucao', 'pausada']
const CONFERENCIA_ABERTA = ['pendente', 'em_andamento', 'divergente']

/**
 * Situação do pedido no painel, ou null se ele não aparece. `etapa` é a etapa da logística;
 * as ordens de separação e as missões são só as deste pedido (canceladas podem vir: são ignoradas).
 */
export function situacaoNoPainel(dados: {
  etapa: string
  requisicoes: readonly Record<string, unknown>[]
  missoes: readonly { status?: unknown; conferencia?: { status?: unknown } | null }[]
}): SituacaoPainel | null {
  if (dados.etapa === 'separado') return 'separado'
  if (dados.etapa === 'aguardando_separacao') return 'na_fila'
  if (dados.etapa !== 'em_separacao') return null

  const ordens = dados.requisicoes.filter((r) => r.status !== 'cancelada')
  const ativas = ordens.filter((r) => REQUISICAO_ATIVA.includes(String(r.status)))
  const missoes = dados.missoes.filter((m) => m.status !== 'cancelada')

  if (ativas.length) {
    const alguemPegou =
      missoes.some((m) => m.status === 'em_execucao' || m.status === 'pausada') ||
      ordens.some((r) => r.status === 'em_execucao' || r.status === 'pausada' || r.status === 'concluida' || (Number(r.qtdExecutada) || 0) > 0)
    return alguemPegou ? 'em_separacao' : 'na_fila'
  }
  // Nada mais a separar: ou falta a conferência, ou sobrou algo a resolver (falta de mercadoria).
  const aguardaConferencia = missoes.some((m) => m.status === 'concluida' && m.conferencia && CONFERENCIA_ABERTA.includes(String(m.conferencia.status)))
  return aguardaConferencia && !ordens.some((r) => r.status === 'falta') ? 'em_conferencia' : 'em_separacao'
}

/** Nome curto para a TV: as duas primeiras palavras (a tela é pública, não mostra o nome inteiro). */
export function nomeNoPainel(nome: unknown): string {
  const palavras = String(nome ?? '').trim().split(/\s+/).filter(Boolean)
  const curto = palavras.slice(0, 2).join(' ')
  return curto.length > 24 ? `${curto.slice(0, 23)}…` : curto
}

/** O pedido separado ainda aparece? Some depois de HORAS_SEPARADO_NO_PAINEL sem a baixa no balcão. */
export function separadoAindaNoPainel(separadoEm: string | null | undefined, agora = new Date()): boolean {
  if (!separadoEm) return true
  const quando = new Date(separadoEm).getTime()
  return !Number.isFinite(quando) || agora.getTime() - quando <= HORAS_SEPARADO_NO_PAINEL * 3_600_000
}

/**
 * Pedidos a chamar (som + voz) ao comparar a lista de antes com a de agora: quem acabou de
 * ficar separado e quem o balcão mandou chamar de novo. Sem lista anterior (painel recém-aberto)
 * ninguém é chamado, para não disparar todos de uma vez.
 */
export function pedidosAChamar(antes: readonly PedidoPainel[] | null, agora: readonly PedidoPainel[]): PedidoPainel[] {
  if (!antes) return []
  const anterior = new Map(antes.map((p) => [p.chave, p]))
  return agora.filter((p) => {
    if (p.situacao !== 'separado') return false
    const era = anterior.get(p.chave)
    if (!era || era.situacao !== 'separado') return true
    return !!p.chamadoEm && p.chamadoEm !== era.chamadoEm
  })
}

/** Frase falada pela TV ao chamar o pedido. */
export function fraseDeChamada(p: Pick<PedidoPainel, 'numero' | 'cliente'>): string {
  return `Pedido ${p.numero}${p.cliente ? `, ${p.cliente}` : ''}. Pronto para retirada no balcão.`
}

/** Endereço do painel na TV. */
export function linkDoPainel(origem: string, token: string): string {
  return `${origem.replace(/\/+$/, '')}/painel-pedidos/${token}`
}

export const TOKEN_PAINEL = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
