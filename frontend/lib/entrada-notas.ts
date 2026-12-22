/** O que o servidor e as telas da Entrada de Notas dividem: filas, pendências e rótulos. */

export type FilaDaNota = 'resolver' | 'receber' | 'conferencia' | 'diferenca' | 'guardar' | 'concluidas' | 'recusadas'
export type TipoDePendencia = 'cancelada' | 'fornecedor' | 'destino' | 'itens' | 'conversao' | 'pagamento' | 'vencimento'
export type Destino = 'revenda' | 'consumo' | 'imobilizado'

export type PendenciaDaNota = { tipo: TipoDePendencia; texto: string; acao: string }

export const FILAS: { id: FilaDaNota; rotulo: string; vazia: string }[] = [
  { id: 'resolver', rotulo: 'Para resolver', vazia: 'Nada para resolver. As notas novas aparecem aqui sozinhas.' },
  { id: 'receber', rotulo: 'Prontas para receber', vazia: 'Nenhuma nota esperando a chegada.' },
  { id: 'conferencia', rotulo: 'Conferência', vazia: 'Nenhuma nota em contagem.' },
  { id: 'diferenca', rotulo: 'Com diferença', vazia: 'Nenhuma diferença para resolver.' },
  { id: 'guardar', rotulo: 'Para guardar', vazia: 'Nenhuma mercadoria esperando para ser guardada.' },
  { id: 'concluidas', rotulo: 'Concluídas', vazia: 'Nenhuma nota concluída.' },
  { id: 'recusadas', rotulo: 'Recusadas e canceladas', vazia: 'Nenhuma nota recusada ou cancelada.' },
]

export const DESTINOS_NA_TELA: { id: Destino; rotulo: string; explicacao: string }[] = [
  { id: 'revenda', rotulo: 'Revenda', explicacao: 'Passa pela contagem e entra no estoque.' },
  { id: 'consumo', rotulo: 'Uso e consumo', explicacao: 'Só gera as contas a pagar.' },
  { id: 'imobilizado', rotulo: 'Equipamento da empresa', explicacao: 'Só gera as contas a pagar.' },
]

export const rotuloDestino = (d: Destino) => DESTINOS_NA_TELA.find((x) => x.id === d)?.rotulo ?? d

/** Endereços antigos (`?painel=`) continuam abrindo a fila certa. */
const PAINEL_ANTIGO: Record<string, FilaDaNota> = {
  analise: 'resolver',
  aguardando_chegada: 'receber',
  contagem: 'conferencia',
  pronta_consolidar: 'conferencia',
  consolidada: 'concluidas',
  problemas: 'diferenca',
  cancelada: 'recusadas',
}

export function filaDaUrl(valor: string | null): FilaDaNota | null {
  const texto = (valor ?? '').trim().toLowerCase()
  return FILAS.find((f) => f.id === texto)?.id ?? PAINEL_ANTIGO[texto] ?? null
}

export type CteVinculado = { id: string; numero: string; transportadoraNome: string; valor: number; notas: number }
/** Quem paga o frete e os CT-e vinculados à nota. `notas` = quantas notas o CT-e cobre. */
export type FreteDaNota = { pagador: string; pagoPelaEmpresa: boolean; ctes: CteVinculado[] }

export type LinhaDaFila = {
  id: string
  numeroNota: string
  fornecedorNome: string
  emitidaEm: string | null
  valorTotal: number
  qtdItens: number
  primeiroItem: string
  fila: FilaDaNota
  situacao: string
  acao: string
  pendencias: PendenciaDaNota[]
  destino: Destino
  destinoConfirmado: boolean
  destinoMotivo: string
  pedidoNumero: string | null
  previsaoEntrega: string | null
  venceAteHoje: boolean
  ctes: CteVinculado[]
}

export type PainelDeNotas = {
  fila: FilaDaNota
  contagens: Record<FilaDaNota, number>
  total: number
  notas: LinhaDaFila[]
  fornecedoresNovos: { documento: string; nome: string; cidade: string; notas: number; valor: number; jaCadastradoComo: string[] }[]
  destinosParaConfirmar: { id: string; numeroNota: string; fornecedorNome: string; valorTotal: number; primeiroItem: string; qtdItens: number; destino: Destino; motivo: string }[]
  parcelasVencendo: { notaId: string; numeroNota: string; fornecedorNome: string; vencimento: string; valor: number }[]
  hoje: string
}

export const moeda = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
export const dataBr = (iso: string | null | undefined) => (/^\d{4}-\d{2}-\d{2}/.test(iso ?? '') ? iso!.slice(0, 10).split('-').reverse().join('/') : 'sem data')
