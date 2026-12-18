export type RecorrenciaFinanceiraLista = {
  id: string
  companyId: string
  fornecedorPessoaId: string
  produtoId?: string | null
  /** Do que é a despesa (ex.: "Aluguel do galpão"). */
  descricao?: string
  planoFinanceiroId?: string | null
  planoFinanceiro?: { id: string; codigo: string; nome: string } | null
  valor: number
  /** Quanto o valor da nota pode fugir do cadastrado, em %. */
  toleranciaPercentual?: number
  periodicidade: 'mensal' | 'anual' | string
  diaVencimento: number
  competenciaInicio: string
  competenciaFim: string | null
  ativo: boolean
  createdAt: string
  updatedAt: string
  fornecedor: {
    id: string
    nome: string
    nomeFantasia: string | null
    documento: string | null
  } | null
  produto?: {
    id: string
    nomeVenda: string
    sku: string | null
    unidade: string
  } | null
}

export type ItemAgendaRecorrencia = {
  recorrenciaId: string
  fornecedorNome: string
  descricao?: string
  valor: number
  diaVencimento: number
  situacao: 'chegou' | 'aguardando' | 'atrasada'
  notaId?: string | null
  numeroNota?: string | null
  valorNota?: number | null
  contaCodigo?: string | null
}

export type AgendaRecorrencia = {
  competencia: string
  itens: ItemAgendaRecorrencia[]
  totalEsperado: number
  quantidadeRegras: number
  quantidadeChegou: number
  quantidadeAtrasada?: number
}
