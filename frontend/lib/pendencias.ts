/**
 * Tipos e helpers de Pendências no frontend (espelho do backend).
 */

export type UrgenciaPendencia = 'vencido' | 'hoje' | 'semana' | 'fila'

export const SETORES_PENDENCIA = [
  { valor: 'financeiro', rotulo: 'Financeiro' },
  { valor: 'vendas', rotulo: 'Vendas' },
  { valor: 'compras', rotulo: 'Compras' },
  { valor: 'logistica', rotulo: 'Logística' },
  { valor: 'rh', rotulo: 'Pessoas (RH)' },
  { valor: 'fiscal', rotulo: 'Fiscal' },
] as const

export type SetorPendencia = (typeof SETORES_PENDENCIA)[number]['valor']

export type ItemPendencia = {
  id: string
  /** Setor que trata o item (a tela Pendências agrupa e filtra por ele). */
  setor?: SetorPendencia
  tipo: string
  urgencia: UrgenciaPendencia
  titulo: string
  descricao: string
  href: string
}

export type ResumoPendencias = {
  total: number
  porTipo: Record<string, number>
  porSetor?: Record<string, number>
}

export type ListaPendencias = {
  itens: ItemPendencia[]
  total: number
  pagina: number
  limite: number
  /** Quantos itens a pessoa tem em cada setor (sem o filtro de setor). */
  porSetor?: Record<string, number>
}

export const ROTULO_TIPO_PENDENCIA: Record<string, string> = {
  conta_pagar_vencida: 'Contas a pagar vencidas',
  conta_pagar_a_vencer: 'Contas a pagar a vencer',
  conta_receber_vencida: 'Contas a receber vencidas',
  conta_receber_a_vencer: 'Contas a receber a vencer',
  credito_fornecedor: 'Crédito de fornecedor',
  pendencia_fornecedor: 'Pendência de fornecedor',
  pedido_anexo: 'Documento do pedido',
  pedido_aprovar: 'Pedido para aprovar',
  cliente_aprovacao: 'Cliente aguardando aprovação',
  retirada_vencida: 'Retirada vencida',
  pedido_sem_pagamento: 'Pedido sem pagamento perto do prazo',
  admissao_conferir: 'Admissão para conferir',
  separacao_falta: 'Falta na separação',
  conferencia_divergente: 'Conferência com divergência',
  entrega_sem_data: 'Entrega paga sem data',
  ajuste_inventario: 'Diferença de inventário',
  saida_avaria: 'Saída da avaria',
  pedido_compra_atrasado: 'Pedido de compra atrasado',
  recebimento_liberar: 'Nota de compra para liberar',
  nota_servico: 'Nota de serviço para conferir',
  frete_vencimento: 'Frete (CT-e) sem vencimento',
  frete_conferir: 'Frete (CT-e) para conferir',
  recebimento_conferir: 'Nota de compra aguardando contagem',
  recebimento_baixar: 'Contagem conferida aguardando a baixa',
  recebimento_divergente: 'Contagem divergente da nota',
  recebimento_foto_devolucao: 'Devolução ao fornecedor sem a foto assinada',
  devolucao_conferir: 'Devolução de venda para conferir',
  guarda_parada: 'Guarda parada',
  picking_minimo: 'Picking abaixo do mínimo',
  contagem_ciclica: 'Contagem cíclica vencida',
  nota_rejeitada: 'Nota fiscal rejeitada',
  nota_erro_envio: 'Nota fiscal não enviada',
  cliente_assinatura: 'Cliente aguardando assinatura',
  contagem_sessao: 'Contagem em andamento',
  contagem_baixar: 'Contagem para baixar',
  divergencia_bloquear: 'Divergência para bloquear',
  estoque_bloqueado: 'Estoque bloqueado',
  recorrencia_aguardando: 'Recorrência aguardando nota',
  problema_entrada: 'Nota com problema',
  fila_entrada_analise: 'Em análise',
  fila_entrada_chegada: 'Aguardando chegada',
  fila_entrada_problemas: 'Com problemas',
  fila_entrada_bloqueio: 'Entradas com estoque bloqueado',
}

/** Rotas sem dock de pendências. */
export function rotaSemDockPendencias(pathname: string | null): boolean {
  if (!pathname) return true
  if (pathname === '/login' || pathname.startsWith('/login/')) return true
  if (pathname.startsWith('/portal-fornecedor')) return true
  if (pathname.startsWith('/assinatura')) return true
  if (pathname === '/pendencias' || pathname.startsWith('/pendencias/')) return true
  return false
}

export function classeUrgenciaPendencia(urgencia: UrgenciaPendencia): string {
  if (urgencia === 'vencido') return 'border-destructive/40 bg-destructive/5'
  if (urgencia === 'hoje') return 'border-amber-500/40 bg-amber-500/5'
  if (urgencia === 'semana') return 'border-primary/30 bg-primary/5'
  return 'border-border bg-card'
}
