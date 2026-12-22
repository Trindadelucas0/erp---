/**
 * Painel de Orçamentos (Vendas › Orçamentos): resumo de cada orçamento para a lista e as regras
 * da fila "Para fazer hoje" (o que está atrasado, o que é de hoje e o que vem nos próximos dias).
 * Sem acesso a banco: serve à tela e ao servidor.
 */
import { diaBrasilia } from '@/lib/data-brasilia'
import { crmDo, proximoContatoAgendado, situacaoCrm, type CrmOrcamento, type SituacaoCrm } from '@/lib/vendas/crm'

export type ItemResumoPainel = { descricao: string; quantidade: number; unidade: string }

/** Orçamento como a lista precisa: sem os itens completos nem os dados de pagamento. */
export type OrcamentoPainel = {
  id: string
  numero: string
  clienteNome: string
  /** CPF ou CNPJ do cliente (o campo guarda os dois). */
  cnpj: string | null
  /** Código do cliente no cadastro; null quando o cliente foi digitado. */
  codigoCliente: number | null
  data: string
  validade: string | null
  status: string
  total: number
  vendedorId: string
  vendedorNome: string
  qtdItens: number
  /** Os primeiros itens, para o resumo do painel lateral. */
  itens: ItemResumoPainel[]
  /** Tipo de entrega por extenso ('' quando não informado). */
  entrega: string
  /** FOB, CIF ou ''. */
  frete: string
  crm: Partial<CrmOrcamento> | null
}

/** Onde o recebimento do orçamento está parado (o mesmo de GET /orcamentos/aguardando-recebimento). */
export type AguardandoPainel = {
  orcamentoId: string
  tipo: 'caixa' | 'pix' | 'link'
  descricao: string
  desde: string
  expiraEm: string
  pedidoNumero: string
  podeCancelar: boolean
  motivoNaoCancela: string
}

// ─── Período dos encerrados ──────────────────────────────────────────────────

export const PERIODOS_PAINEL = [
  { valor: 'mes', rotulo: 'Este mês' },
  { valor: '3meses', rotulo: 'Últimos 3 meses' },
  { valor: 'ano', rotulo: 'Este ano' },
  { valor: 'tudo', rotulo: 'Tudo' },
] as const
export type PeriodoPainel = (typeof PERIODOS_PAINEL)[number]['valor']

export function ehPeriodoPainel(valor: unknown): valor is PeriodoPainel {
  return PERIODOS_PAINEL.some((p) => p.valor === valor)
}

/** Primeiro dia (AAAA-MM-DD) do período; '' = sem limite. */
export function inicioDoPeriodo(periodo: PeriodoPainel, hoje: string): string {
  const ano = Number(hoje.slice(0, 4))
  const mes = Number(hoje.slice(5, 7))
  if (periodo === 'tudo') return ''
  if (periodo === 'ano') return `${ano}-01-01`
  if (periodo === '3meses') {
    const inicio = new Date(Date.UTC(ano, mes - 3, 1))
    return inicio.toISOString().slice(0, 10)
  }
  return `${hoje.slice(0, 7)}-01`
}

/**
 * Data que diz em que período o orçamento encerrado conta: o perdido, no dia da perda;
 * o fechado, na data do orçamento (a mesma regra dos indicadores do mês).
 */
export function dataDeEncerramento(o: { status: string; data: string; crm?: Partial<CrmOrcamento> | null }): string {
  if (o.status === 'perdido') return diaBrasilia(o.crm?.perda?.em ?? o.data)
  return String(o.data ?? '').slice(0, 10)
}

// ─── Datas em palavras ───────────────────────────────────────────────────────

/** Dias corridos de `hoje` até `data` (negativo = já passou). */
export function diasAte(data: string, hoje: string): number {
  return Math.round((Date.parse(`${data.slice(0, 10)}T12:00:00Z`) - Date.parse(`${hoje.slice(0, 10)}T12:00:00Z`)) / 86_400_000)
}

/** "vence hoje", "vence amanhã", "vence em 3 dias", "venceu ontem", "venceu há 3 dias". */
export function prazoEmPalavras(data: string, hoje: string, verbo: { futuro: string; passado: string } = { futuro: 'vence', passado: 'venceu' }): string {
  const dias = diasAte(data, hoje)
  if (dias === 0) return `${verbo.futuro} hoje`
  if (dias === 1) return `${verbo.futuro} amanhã`
  if (dias > 1) return `${verbo.futuro} em ${dias} dias`
  if (dias === -1) return `${verbo.passado} ontem`
  return `${verbo.passado} há ${-dias} dias`
}

/** Soma dias corridos a uma data AAAA-MM-DD. */
export function somarDias(data: string, dias: number): string {
  const d = new Date(`${data.slice(0, 10)}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() + dias)
  return d.toISOString().slice(0, 10)
}

/** Atalhos do campo "Próximo contato". Semana que vem = a próxima segunda-feira. */
export function atalhosProximoContato(hoje: string): { id: string; rotulo: string; data: string }[] {
  const diaDaSemana = new Date(`${hoje}T12:00:00Z`).getUTCDay()
  const ateSegunda = ((8 - diaDaSemana) % 7) || 7
  return [
    { id: 'amanha', rotulo: 'Amanhã', data: somarDias(hoje, 1) },
    { id: '3dias', rotulo: 'Em 3 dias', data: somarDias(hoje, 3) },
    { id: 'semana', rotulo: 'Semana que vem', data: somarDias(hoje, ateSegunda) },
  ]
}

// ─── Fila "Para fazer hoje" ──────────────────────────────────────────────────

export type GrupoFila = 'atrasados' | 'hoje' | 'proximos'
export type MotivoFila =
  | 'vencido'
  | 'contato_atrasado'
  | 'recebimento_enviado'
  | 'contato_hoje'
  | 'vence_hoje'
  | 'contato_proximo'
  | 'vence_proximo'
/** O que fazer com o orçamento: é o botão principal da linha. */
export type AcaoFila = 'contato' | 'justificar' | 'fechar' | 'acompanhar'

export type ItemFila = { grupo: GrupoFila; motivo: MotivoFila; texto: string; acao: AcaoFila; ordem: number }

export const ROTULO_GRUPO_FILA: Record<GrupoFila, { titulo: string; ajuda: string }> = {
  atrasados: { titulo: 'Atrasados', ajuda: 'o que já deveria ter sido feito' },
  hoje: { titulo: 'Hoje', ajuda: 'contatos agendados, validades de hoje e pagamentos enviados ao cliente' },
  proximos: { titulo: 'Próximos dias', ajuda: 'para se antecipar' },
}

/** Quantos dias à frente entram em "Próximos dias". */
export const DIAS_A_FRENTE_NA_FILA = 3

type OrcamentoDaFila = { status: string; validade?: string | null; crm?: Partial<CrmOrcamento> | null }

/**
 * Por que o orçamento está na fila de hoje (null = não está). Um motivo por orçamento, o mais
 * urgente: vencido sem justificar, contato atrasado, pagamento enviado ao cliente (Pix ou link),
 * contato de hoje, validade de hoje e, por fim, contato ou validade nos próximos dias.
 */
export function itemDaFila(o: OrcamentoDaFila, hoje: string, aguardando: Pick<AguardandoPainel, 'tipo' | 'expiraEm'> | null): ItemFila | null {
  const situacao = situacaoCrm(o, hoje)
  if (situacao === 'ganho' || situacao === 'perdido') return null
  const validade = o.validade ? o.validade.slice(0, 10) : ''

  if (situacao === 'vencido') {
    const dias = validade ? -diasAte(validade, hoje) : 0
    const quando = dias > 1 ? `há ${dias} dias` : dias === 1 ? 'ontem' : ''
    return { grupo: 'atrasados', motivo: 'vencido', texto: `Vencido${quando ? ` ${quando}` : ''}, sem justificativa`, acao: 'justificar', ordem: -dias }
  }

  // Pix ou link de cartão nas mãos do cliente: é só acompanhar (o que está no caixa não entra na fila).
  if (aguardando && aguardando.tipo !== 'caixa') {
    const hora = horaCurta(aguardando.expiraEm)
    const nome = aguardando.tipo === 'pix' ? 'Pix enviado' : 'Link de cartão enviado'
    return { grupo: 'hoje', motivo: 'recebimento_enviado', texto: hora ? `${nome} · vale até ${hora}` : nome, acao: 'acompanhar', ordem: 2 }
  }
  if (aguardando) return null

  const proximo = proximoContatoAgendado(o, hoje)
  if (proximo && proximo < hoje) {
    const dias = -diasAte(proximo, hoje)
    return { grupo: 'atrasados', motivo: 'contato_atrasado', texto: `Contato atrasado ${dias === 1 ? 'desde ontem' : `há ${dias} dias`}`, acao: 'contato', ordem: -dias }
  }
  if (proximo === hoje) return { grupo: 'hoje', motivo: 'contato_hoje', texto: 'Contato agendado para hoje', acao: 'contato', ordem: 0 }
  if (validade === hoje) return { grupo: 'hoje', motivo: 'vence_hoje', texto: 'Vence hoje', acao: 'fechar', ordem: 1 }

  const diasContato = proximo ? diasAte(proximo, hoje) : Infinity
  const diasValidade = validade ? diasAte(validade, hoje) : Infinity
  if (diasContato <= DIAS_A_FRENTE_NA_FILA && diasContato <= diasValidade) {
    return { grupo: 'proximos', motivo: 'contato_proximo', texto: diasContato === 1 ? 'Contato amanhã' : `Contato em ${diasContato} dias`, acao: 'contato', ordem: diasContato }
  }
  if (diasValidade <= DIAS_A_FRENTE_NA_FILA) {
    return { grupo: 'proximos', motivo: 'vence_proximo', texto: diasValidade === 1 ? 'Vence amanhã' : `Vence em ${diasValidade} dias`, acao: 'contato', ordem: diasValidade }
  }
  return null
}

function horaCurta(iso: string): string {
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
}

// ─── Último contato e resumo do mês ──────────────────────────────────────────

/** Última conversa registrada com o cliente (não conta mudança de etapa, perda ou reabertura). */
export function ultimoContato(o: OrcamentoDaFila): { em: string; por: string; texto: string } | null {
  const contatos = crmDo(o).interacoes.filter((i) => i.tipo === 'contato')
  return contatos.length ? contatos[contatos.length - 1] : null
}

export type ResumoDoMes = {
  negociacao: number
  valorNegociacao: number
  ganhos: number
  valorGanhos: number
  perdidos: number
  valorPerdidos: number
  /** fechados ÷ (fechados + perdidos), em %; null sem encerrados no mês. */
  conversao: number | null
  /** Motivo de perda mais comum no mês. */
  principalMotivo: { motivo: string; quantidade: number } | null
}

type OrcamentoDoResumo = OrcamentoDaFila & { data: string; total: number }

/** Números do mês corrente: o que está em negociação e o que fechou ou se perdeu no mês. */
export function resumoDoMes(orcamentos: readonly OrcamentoDoResumo[], hoje: string): ResumoDoMes {
  const mes = hoje.slice(0, 7)
  const resumo: ResumoDoMes = { negociacao: 0, valorNegociacao: 0, ganhos: 0, valorGanhos: 0, perdidos: 0, valorPerdidos: 0, conversao: null, principalMotivo: null }
  const motivos = new Map<string, number>()
  for (const o of orcamentos) {
    const situacao: SituacaoCrm = situacaoCrm(o, hoje)
    const total = Number(o.total) || 0
    if (situacao === 'negociacao') {
      resumo.negociacao += 1
      resumo.valorNegociacao += total
    } else if (situacao === 'ganho' && dataDeEncerramento(o).startsWith(mes)) {
      resumo.ganhos += 1
      resumo.valorGanhos += total
    } else if (situacao === 'perdido' && dataDeEncerramento(o).startsWith(mes)) {
      resumo.perdidos += 1
      resumo.valorPerdidos += total
      const motivo = o.crm?.perda?.motivo
      if (motivo) motivos.set(motivo, (motivos.get(motivo) ?? 0) + 1)
    }
  }
  const encerrados = resumo.ganhos + resumo.perdidos
  resumo.conversao = encerrados ? Math.round((resumo.ganhos / encerrados) * 100) : null
  for (const [motivo, quantidade] of motivos) {
    if (!resumo.principalMotivo || quantidade > resumo.principalMotivo.quantidade) resumo.principalMotivo = { motivo, quantidade }
  }
  return resumo
}

/**
 * Frase que liga a carteira à meta: quanto do que está em negociação precisa fechar para bater a meta.
 * '' quando não há meta ou nada em negociação.
 */
export function carteiraContraMeta(meta: number | null, realizado: number, valorNegociacao: number): string {
  if (!meta || meta <= 0) return ''
  const falta = meta - realizado
  if (falta <= 0) return 'Meta já batida: o que fechar agora passa da meta.'
  if (valorNegociacao <= 0) return ''
  const parte = Math.ceil((falta / valorNegociacao) * 100)
  if (parte > 100) return 'Mesmo fechando tudo, ainda falta para a meta: é preciso abrir novos orçamentos.'
  return `Fechando ${parte}% disso, a meta é batida.`
}
