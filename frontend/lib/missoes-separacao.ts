/**
 * Missão de separação — regras puras, usadas pelo servidor e pelas telas.
 *
 *  - Uma missão = um pedido inteiro (todas as ordens de separação dele), com os itens na
 *    ordem do caminho no depósito (endereço crescente).
 *  - Convocação ativa: a missão vai para um operador disponível no coletor, que aceita ou
 *    recusa dentro do prazo; sem resposta, volta para a fila.
 *  - Tempo: conta do aceite à conclusão, descontando as pausas. A meta é base + por item
 *    (linha) + por unidade, configurável.
 *  - Indicadores por operador: itens/hora, unidades/hora, % no prazo, precisão das leituras.
 */
import { hojeLocal } from '@/lib/logistica'

export type StatusMissao = 'aguardando' | 'convocada' | 'em_execucao' | 'pausada' | 'concluida' | 'cancelada'

export const ROTULO_STATUS_MISSAO: Record<StatusMissao, string> = {
  aguardando: 'Na fila',
  convocada: 'Convocada (aguardando aceite)',
  em_execucao: 'Em execução',
  pausada: 'Pausada',
  concluida: 'Concluída',
  cancelada: 'Cancelada',
}

export const MISSAO_ATIVA: readonly StatusMissao[] = ['aguardando', 'convocada', 'em_execucao', 'pausada']
/** Status em que a missão está com alguém (a pessoa não recebe outra). */
export const MISSAO_COM_OPERADOR: readonly StatusMissao[] = ['convocada', 'em_execucao', 'pausada']

export type PausaMissao = { inicio: string; fim: string | null; motivo: string; observacao: string | null }
export type ErroLeitura = { em: string; tipo: 'endereco' | 'produto' | 'quantidade'; valor: string; requisicaoId: string }
export type RecusaMissao = { pessoaId: string; pessoaNome: string; motivo: string; em: string; automatica: boolean }

export type ModoConferencia = 'todos' | 'entregas' | 'acima_valor' | 'desligada'
export const MODOS_CONFERENCIA: { valor: ModoConferencia; rotulo: string }[] = [
  { valor: 'todos', rotulo: 'Todos os pedidos' },
  { valor: 'entregas', rotulo: 'Só entregas' },
  { valor: 'acima_valor', rotulo: 'Só acima de um valor' },
  { valor: 'desligada', rotulo: 'Desligada' },
]

export type MetasSeparacao = {
  /** Tempo fixo da missão (deslocamento até a área, pegar carrinho), em segundos. */
  tempoBaseSeg: number
  /** Tempo por item (linha do pedido), em segundos. */
  tempoPorItemSeg: number
  /** Tempo por unidade bipada, em segundos. */
  tempoPorUnidadeSeg: number
  /** Prazo para o operador aceitar a convocação, em segundos. */
  prazoAceiteSeg: number
  /** A cada tantos minutos na fila a missão sobe um nível de prioridade (0 = não sobe). */
  envelhecimentoMin: number
  /** Missão na fila há mais que isto vira alerta no painel, em minutos. */
  esperaMaxMin: number
  /** Coletor sem sinal há mais que isto, com missão aberta, vira alerta, em minutos. */
  semSinalMin: number
  /** Separação em lote: até quantos pedidos pequenos vão juntos numa missão (1 = desligado). */
  loteMaxPedidos: number
  /** Pedido "pequeno" para o lote: até quantos itens (linhas). */
  loteMaxItens: number
  /** Quais pedidos outra pessoa confere antes de liberar. */
  conferencia: ModoConferencia
  /** Com `acima_valor`: confere o pedido a partir deste total, em R$. */
  conferenciaAcimaDe: number
  /** Há alguma conferência ligada (acompanha `conferencia`). */
  exigirConferencia: boolean
  /** Áreas de expedição (etiquetas) onde o operador deixa a separação; vazio = texto livre. */
  areasExpedicao: string[]
  /** Custo de uma hora de quem separa, em R$ (0 = não informado). Dá o custo do picking. */
  custoHoraSeparacao: number
}

/** Limite do custo da hora da separação, em R$. */
export const CUSTO_HORA_MAX = 1000

export const METAS_PADRAO: MetasSeparacao = {
  tempoBaseSeg: 60,
  tempoPorItemSeg: 45,
  tempoPorUnidadeSeg: 3,
  prazoAceiteSeg: 90,
  envelhecimentoMin: 15,
  esperaMaxMin: 10,
  semSinalMin: 3,
  loteMaxPedidos: 1,
  loteMaxItens: 3,
  conferencia: 'desligada',
  conferenciaAcimaDe: 0,
  exigirConferencia: false,
  areasExpedicao: [],
  custoHoraSeparacao: 0,
}

/** Campos numéricos das metas: rótulo, mínimo, máximo e unidade (para validar e montar o formulário). */
export const CAMPOS_NUMERICOS_METAS: { campo: keyof MetasSeparacao; rotulo: string; min: number; max: number; unidade: string }[] = [
  { campo: 'tempoBaseSeg', rotulo: 'Tempo base da missão', min: 0, max: 3600, unidade: 's' },
  { campo: 'tempoPorItemSeg', rotulo: 'Tempo por item/linha', min: 1, max: 3600, unidade: 's' },
  { campo: 'tempoPorUnidadeSeg', rotulo: 'Tempo por unidade', min: 0, max: 600, unidade: 's' },
  { campo: 'prazoAceiteSeg', rotulo: 'Prazo para aceitar a convocação', min: 15, max: 1800, unidade: 's' },
  { campo: 'envelhecimentoMin', rotulo: 'Subir prioridade a cada (0 = não sobe)', min: 0, max: 240, unidade: 'min' },
  { campo: 'esperaMaxMin', rotulo: 'Alerta de missão parada na fila', min: 1, max: 240, unidade: 'min' },
  { campo: 'semSinalMin', rotulo: 'Alerta de coletor sem sinal', min: 1, max: 60, unidade: 'min' },
  { campo: 'loteMaxPedidos', rotulo: 'Pedidos por missão em lote (1 = desligado)', min: 1, max: 6, unidade: 'pedidos' },
  { campo: 'loteMaxItens', rotulo: 'Itens de um pedido pequeno (lote)', min: 1, max: 20, unidade: 'itens' },
]

export const MOTIVOS_PAUSA = ['Banheiro', 'Refeição', 'Problema no coletor', 'Chamado pelo supervisor', 'Produto avariado', 'Outro'] as const
export const MOTIVOS_RECUSA = ['Em outra tarefa', 'Saindo do turno', 'Problema no coletor', 'Não tenho acesso à área', 'Outro'] as const
export const MOTIVOS_FALTA = ['Não encontrei no endereço', 'Quantidade menor que a pedida', 'Produto avariado', 'Endereço bloqueado/inacessível'] as const

/** Letras das caixas/sacolas de cada pedido numa missão em lote. */
export const LETRAS_LOTE = ['A', 'B', 'C', 'D', 'E', 'F'] as const

/** Leitura feita com leitor (rajada rápida de teclas) ou digitada à mão? */
export function leituraFoiDigitada(intervalosMs: readonly number[], colado: boolean): boolean {
  if (colado) return true
  if (intervalosMs.length < 3) return true
  const media = intervalosMs.reduce((s, x) => s + x, 0) / intervalosMs.length
  return media > 40
}

/** Prioridade efetiva: sobe um nível a cada `envelhecimentoMin` na fila (nunca abaixo de 1). */
export function prioridadeEfetiva(prioridade: number, desdeIso: string | null | undefined, envelhecimentoMin: number, agora: Date = new Date()): number {
  const base = Number(prioridade) || 3
  const desde = desdeIso ? new Date(desdeIso).getTime() : NaN
  if (!envelhecimentoMin || !Number.isFinite(desde)) return base
  const minutos = Math.max(0, (agora.getTime() - desde) / 60_000)
  return Math.max(1, base - Math.floor(minutos / envelhecimentoMin))
}

/** Quantidade com até 3 casas, sem lixo de ponto flutuante. */
export function arredQtd(v: number): number {
  return Math.round(v * 1000) / 1000
}

export function formatarQtd(v: number | null | undefined): string {
  if (v == null || !Number.isFinite(v)) return '—'
  return v.toLocaleString('pt-BR', { maximumFractionDigits: 3 })
}

/** Presença no coletor: quem chamou a fila há menos que isto está disponível. */
export const PRESENCA_VALIDA_MS = 20_000
/** Quem recusou (ou deixou expirar) não recebe a mesma missão por este tempo. */
export const BLOQUEIO_APOS_RECUSA_MS = 5 * 60_000

export function validarMetas(m: Partial<MetasSeparacao>): { erro: string } | { metas: MetasSeparacao } {
  const metas: MetasSeparacao = { ...METAS_PADRAO, ...m }
  for (const { campo, rotulo, min, max, unidade } of CAMPOS_NUMERICOS_METAS) {
    const v = Number(metas[campo])
    if (!Number.isFinite(v) || v < min || v > max) return { erro: `${rotulo}: informe de ${min} a ${max} ${unidade}.` }
    ;(metas as Record<string, unknown>)[campo] = Math.round(v)
  }
  // Gravação antiga (ou tela antiga) só diz se exige: vale para todos os pedidos.
  if (m.conferencia === undefined) metas.conferencia = metas.exigirConferencia === true ? 'todos' : 'desligada'
  if (!MODOS_CONFERENCIA.some((x) => x.valor === metas.conferencia)) return { erro: 'Conferência da separação: escolha uma das opções.' }
  metas.exigirConferencia = metas.conferencia !== 'desligada'
  const acimaDe = Number(metas.conferenciaAcimaDe ?? 0)
  if (!Number.isFinite(acimaDe) || acimaDe < 0 || acimaDe > 10_000_000) return { erro: 'Conferir acima de: informe um valor em reais.' }
  if (metas.conferencia === 'acima_valor' && !acimaDe) return { erro: 'Conferir acima de: informe o valor do pedido.' }
  metas.conferenciaAcimaDe = Math.round(acimaDe * 100) / 100
  const custo = Number(metas.custoHoraSeparacao ?? 0)
  if (!Number.isFinite(custo) || custo < 0 || custo > CUSTO_HORA_MAX) return { erro: `Custo da hora da separação: informe de 0 a ${CUSTO_HORA_MAX} reais.` }
  metas.custoHoraSeparacao = Math.round(custo * 100) / 100
  const areas = Array.isArray(metas.areasExpedicao)
    ? metas.areasExpedicao
    : String(metas.areasExpedicao ?? '').split(/[,;\n]/)
  metas.areasExpedicao = [...new Set(areas.map((a) => String(a).trim().toUpperCase()).filter(Boolean))].slice(0, 50)
  return { metas }
}

/** Algum pedido da missão precisa ser conferido por outra pessoa? */
export function precisaConferir(metas: MetasSeparacao, pedidos: readonly { entrega: boolean; total: number }[]): boolean {
  if (metas.conferencia === 'entregas') return pedidos.some((p) => p.entrega)
  if (metas.conferencia === 'acima_valor') return pedidos.some((p) => p.total >= metas.conferenciaAcimaDe)
  return metas.conferencia === 'todos'
}

/** Meta de tempo da missão, em segundos. */
export function metaDaMissaoSeg(metas: MetasSeparacao, itens: number, unidades: number): number {
  return Math.round(metas.tempoBaseSeg + metas.tempoPorItemSeg * itens + metas.tempoPorUnidadeSeg * unidades)
}

/** Ordem do caminho: endereço crescente (A-01-02 antes de A-01-10); itens sem endereço por último. */
export function compararEnderecos(a: string | null | undefined, b: string | null | undefined): number {
  if (!a && !b) return 0
  if (!a) return 1
  if (!b) return -1
  return a.localeCompare(b, 'pt-BR', { numeric: true, sensitivity: 'base' })
}

const ms = (iso: string | null | undefined) => (iso ? new Date(iso).getTime() : NaN)

/** Segundos parados em pausa (a pausa aberta conta até `agora`). */
export function segundosPausados(pausas: readonly PausaMissao[] | null | undefined, agora: Date = new Date()): number {
  let total = 0
  for (const p of pausas ?? []) {
    const ini = ms(p.inicio)
    const fim = p.fim ? ms(p.fim) : agora.getTime()
    if (Number.isFinite(ini) && Number.isFinite(fim) && fim > ini) total += (fim - ini) / 1000
  }
  return Math.round(total)
}

/** Tempo líquido da missão (aceite → conclusão, sem as pausas), em segundos. */
export function tempoLiquidoSeg(
  m: { aceitaEm?: string | null; concluidaEm?: string | null; pausas?: readonly PausaMissao[] | null; tempoAnteriorSeg?: number | null },
  agora: Date = new Date()
): number | null {
  // Missão trocada de mãos: soma o tempo de quem estava com ela antes.
  const anterior = Math.max(0, Number(m.tempoAnteriorSeg) || 0)
  const ini = ms(m.aceitaEm)
  if (!Number.isFinite(ini)) return anterior > 0 ? anterior : null
  const fim = m.concluidaEm ? ms(m.concluidaEm) : agora.getTime()
  if (!Number.isFinite(fim) || fim < ini) return null
  return anterior + Math.max(0, Math.round((fim - ini) / 1000) - segundosPausados(m.pausas, m.concluidaEm ? new Date(m.concluidaEm) : agora))
}

/** "1 h 05 min", "12 min 05 s", "40 s". */
export function formatarDuracao(seg: number | null | undefined): string {
  if (seg == null || !Number.isFinite(seg)) return '—'
  const s = Math.max(0, Math.round(seg))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const r = s % 60
  if (h) return `${h} h ${String(m).padStart(2, '0')} min`
  if (m) return `${m} min ${String(r).padStart(2, '0')} s`
  return `${r} s`
}

/** Pedido dentro da missão (em lote há vários; cada um vai numa caixa com uma letra). */
export type PedidoDaMissao = { id: string | null; numero: number | string | null; clienteNome: string | null; letra: string }

/** Item que o operador não achou (falta na separação), aguardando decisão do supervisor. */
export type FaltaMissao = {
  requisicaoId: string
  produtoNome: string
  endereco: string | null
  pedida: number
  separada: number
  motivo: string
  em: string
  pessoaNome: string
  /** Requisição de inventário criada para contar o endereço. */
  inventarioRequisicaoId: string | null
  resolucao: null | { tipo: 'separar_de_novo' | 'liberar_com_separado'; por: string; em: string; observacao: string | null }
}

/** Troca de operador feita pelo supervisor (devolver à fila ou passar para outra pessoa). */
export type ReatribuicaoMissao = { de: string | null; para: string | null; motivo: string; por: string; em: string }

export type StatusConferencia = 'pendente' | 'em_andamento' | 'aprovada' | 'divergente' | 'liberada_com_divergencia'

/** Conferência às cegas por outra pessoa, depois da separação. */
export type ConferenciaMissao = {
  status: StatusConferencia
  conferenteId: string | null
  conferenteNome: string | null
  iniciadaEm: string | null
  /** Última leitura do conferente. */
  atualizadaEm?: string | null
  finalizadaEm: string | null
  /** Contado por produto (às cegas: a tela do conferente não mostra o esperado). */
  contado: Record<string, number>
  divergencias: { produtoId: string; produtoNome: string; separado: number; conferido: number }[]
  liberacao: null | { por: string; motivo: string; em: string }
  /** Preenchido quando quem separou conferiu por ser a única pessoa trabalhando no dia. */
  conferidaPorQuemSeparou?: { motivo: string; em: string } | null
}

export const ROTULO_STATUS_CONFERENCIA: Record<StatusConferencia, string> = {
  pendente: 'Aguardando conferência',
  em_andamento: 'Em conferência',
  aprovada: 'Conferida',
  divergente: 'Divergente — recontar ou liberar',
  liberada_com_divergencia: 'Liberada com divergência',
}

/** Missão como fica gravada (coleção missoesSeparacao). */
export type MissaoRegistro = {
  id: string
  numero: number
  status: StatusMissao
  pedidoVendaId: string | null
  pedidoVendaNumero: number | string | null
  clienteNome: string | null
  modalidade: string | null
  prioridade: number
  /** Pedidos da missão (lote). Sem o campo, é só o pedido de pedidoVendaId. */
  pedidos?: PedidoDaMissao[]
  requisicaoIds: string[]
  /** Leituras de produto certas (a de endereço não entra na precisão). */
  leiturasProduto?: number
  /** Leituras digitadas à mão (sem leitor). */
  leiturasDigitadas?: number
  /** Leituras enviadas pelo coletor com id próprio: um reenvio (rede caiu) não soma duas vezes. */
  leiturasRecebidas?: {
    id: string
    em: string
    leitura?: { tipo: 'endereco' } | { tipo: 'produto'; soma: number; embalagem: boolean }
    mensagem?: string
  }[]
  /** Última leitura de produto aceita: o operador pode desfazê-la (bipou a mais, pegou o errado). */
  ultimaSoma?: { requisicaoId: string; soma: number; em: string; baixou: boolean } | null
  /** Leituras desfeitas pelo operador. */
  estornos?: number
  faltas?: FaltaMissao[]
  reatribuicoes?: ReatribuicaoMissao[]
  /** Tempo de operadores anteriores (antes de o supervisor trocar), em segundos. */
  tempoAnteriorSeg?: number
  /** Desde quando está na fila (a prioridade sobe com a espera). */
  naFilaDesde?: string
  /** Pausada pelo sistema para a pessoa atender uma tarefa crítica (id do pedido de interrupção). */
  interrompidaPor?: string | null
  volumes?: number | null
  areaExpedicao?: string | null
  conferencia?: ConferenciaMissao | null
  responsavelId: string | null
  responsavelNome: string | null
  convocadaEm: string | null
  prazoAceiteEm: string | null
  aceitaEm: string | null
  concluidaEm: string | null
  canceladaEm?: string | null
  pausas: PausaMissao[]
  recusas: RecusaMissao[]
  erros: ErroLeitura[]
  /** Leituras certas (endereço conferido ou unidade bipada). */
  leiturasCertas: number
  /** Itens e unidades da missão quando concluída (para os indicadores). */
  itens?: number
  unidades?: number
  metaSeg?: number | null
  tempoLiquidoSeg?: number | null
  noPrazo?: boolean | null
  /** Valor bruto do que a missão separou (quantidade × preço de tabela do item, sem desconto nem frete). */
  valorBruto?: number | null
  createdAt: string
  updatedAt: string
}

export type IndicadoresSeparacao = {
  missoes: number
  itens: number
  unidades: number
  tempoLiquidoSeg: number
  tempoPausaSeg: number
  itensPorHora: number | null
  unidadesPorHora: number | null
  /** % das missões concluídas dentro da meta. */
  noPrazoPct: number | null
  /** % de leituras de produto certas (erro de produto ou de quantidade derruba). */
  precisaoPct: number | null
  erros: number
  /** Endereço errado bipado (fica à parte da precisão de produto). */
  errosEndereco: number
  /** % das leituras de produto feitas digitando, sem leitor. */
  digitadasPct: number | null
  faltas: number
  /** Conferências com divergência nas missões desta pessoa. */
  divergenciasConferencia: number
  recusas: number
  expiradas: number
  /** Tempo médio entre a convocação e o aceite. */
  tempoMedioAceiteSeg: number | null
  /** Valor bruto separado (R$), só das missões com valor conhecido. */
  valorBruto: number
  /** Missões concluídas sem valor conhecido (pedido apagado ou item sem preço): ficam fora do R$/hora. */
  missoesSemValor: number
  /** Valor bruto ÷ tempo líquido das missões com valor (R$ por hora). */
  valorPorHora: number | null
  /** Custo do picking no período (custo da hora × tempo das missões com valor), em R$. Sem custo informado, null. */
  custoPicking: number | null
  /** Custo do picking como % do valor bruto separado. */
  custoPickingPct: number | null
}

const arred1 = (v: number) => Math.round(v * 10) / 10
const arred2 = (v: number) => Math.round(v * 100) / 100

/** De onde vem o valor de cada missão e o custo da hora (para o R$/hora e o custo do picking). */
export type OpcoesIndicadores = {
  /** Valor bruto da missão; sem isto, usa o gravado na conclusão (`valorBruto`). */
  valorDe?: (m: MissaoRegistro) => number | null
  /** Custo de uma hora de separação, em R$ (0 ou ausente = não calcula o custo). */
  custoHora?: number
}

/** Data local (AAAA-MM-DD) de um instante ISO. */
export function dataLocalDe(iso: string | null | undefined): string {
  if (!iso) return ''
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? '' : hojeLocal(d)
}

/**
 * Indicadores de um conjunto de missões no período [de, ate] (datas locais).
 * `pessoaId` filtra quem executou (e, nas recusas, quem recusou).
 */
export function calcularIndicadores(
  missoes: readonly MissaoRegistro[],
  periodo: { de: string; ate: string },
  pessoaId?: string,
  opcoes: OpcoesIndicadores = {}
): IndicadoresSeparacao {
  const valorDe = opcoes.valorDe ?? ((m: MissaoRegistro) => (m.valorBruto == null ? null : Number(m.valorBruto)))
  let valor = 0
  let tempoComValor = 0
  let semValor = 0
  const dentro = (iso: string | null | undefined) => {
    const d = dataLocalDe(iso)
    return !!d && d >= periodo.de && d <= periodo.ate
  }
  const concluidas = missoes.filter((m) => m.status === 'concluida' && dentro(m.concluidaEm) && (!pessoaId || m.responsavelId === pessoaId))
  let itens = 0
  let unidades = 0
  let tempo = 0
  let pausa = 0
  let comMeta = 0
  let noPrazo = 0
  let erros = 0
  let errosEndereco = 0
  let certas = 0
  let digitadas = 0
  let faltas = 0
  let divergencias = 0
  const aceites: number[] = []
  for (const m of concluidas) {
    itens += Number(m.itens) || 0
    unidades += Number(m.unidades) || 0
    tempo += Number(m.tempoLiquidoSeg) || 0
    // O R$/hora divide o valor só pelo tempo das missões que têm valor, para não distorcer.
    const v = valorDe(m)
    if (v != null && Number.isFinite(v)) {
      valor += v
      tempoComValor += Number(m.tempoLiquidoSeg) || 0
    } else {
      semValor++
    }
    pausa += segundosPausados(m.pausas, new Date(m.concluidaEm ?? Date.now()))
    if (m.noPrazo != null) {
      comMeta++
      if (m.noPrazo) noPrazo++
    }
    const lista = m.erros ?? []
    if (m.leiturasProduto != null) {
      // Missões novas: a precisão é só das leituras de produto.
      errosEndereco += lista.filter((e) => e.tipo === 'endereco').length
      erros += lista.filter((e) => e.tipo !== 'endereco').length
      certas += Number(m.leiturasProduto) || 0
    } else {
      erros += lista.length
      certas += Number(m.leiturasCertas) || 0
    }
    digitadas += Number(m.leiturasDigitadas) || 0
    faltas += (m.faltas ?? []).length
    if (m.conferencia && ['divergente', 'liberada_com_divergencia'].includes(m.conferencia.status)) divergencias++
    const a = ms(m.aceitaEm) - ms(m.convocadaEm)
    if (Number.isFinite(a) && a >= 0) aceites.push(a / 1000)
  }
  let recusas = 0
  let expiradas = 0
  for (const m of missoes) {
    for (const r of m.recusas ?? []) {
      if (!dentro(r.em) || (pessoaId && r.pessoaId !== pessoaId)) continue
      if (r.automatica) expiradas++
      else recusas++
    }
  }
  const horas = tempo / 3600
  const leituras = certas + erros
  const horasComValor = tempoComValor / 3600
  const custoHora = Number(opcoes.custoHora) || 0
  const custoPicking = custoHora > 0 && horasComValor > 0 ? arred2(custoHora * horasComValor) : null
  return {
    valorBruto: arred2(valor),
    missoesSemValor: semValor,
    valorPorHora: horasComValor > 0 ? arred2(valor / horasComValor) : null,
    custoPicking,
    custoPickingPct: custoPicking != null && valor > 0 ? arred2((custoPicking / valor) * 100) : null,
    missoes: concluidas.length,
    itens,
    unidades,
    tempoLiquidoSeg: tempo,
    tempoPausaSeg: pausa,
    itensPorHora: horas > 0 ? arred1(itens / horas) : null,
    unidadesPorHora: horas > 0 ? arred1(unidades / horas) : null,
    noPrazoPct: comMeta ? arred1((noPrazo / comMeta) * 100) : null,
    precisaoPct: leituras ? arred1((certas / leituras) * 100) : null,
    erros,
    errosEndereco,
    digitadasPct: certas ? arred1((Math.min(digitadas, certas) / certas) * 100) : null,
    faltas,
    divergenciasConferencia: divergencias,
    recusas,
    expiradas,
    tempoMedioAceiteSeg: aceites.length ? Math.round(aceites.reduce((s, x) => s + x, 0) / aceites.length) : null,
  }
}
