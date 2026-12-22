/** A nota aberta, como o servidor devolve (paraDetalhe em lib/servidor/entrada-notas.ts). Só o que a tela usa. */
import type { ItemVinculoCadastro } from '@/components/entrada-notas/item-vinculo-cadastro-grid'
import type { ResultadoEtapaNegociacao } from '@/components/entrada-notas/negociacao-resumo'
import type { ResultadoContagem } from '@/components/entrada-notas/tabela-resultado-contagem'
import type { ParcelaEntrada } from '@/components/entrada-notas/vencimentos-da-nota'
import type { Destino, FilaDaNota, FreteDaNota, PendenciaDaNota } from '@/lib/entrada-notas'

export type ItemDaNota = ItemVinculoCadastro & {
  ncm: string | null
  conversaoLembrada?: { produtoId: string; fator: number } | null
}

export type NotaAberta = {
  id: string
  chaveNfe: string
  numeroNota: string
  serie: string
  nomeEmitente: string | null
  documentoEmitente: string | null
  valorTotal: number
  dataEmissao: string | null
  fila: FilaDaNota
  pendencias: PendenciaDaNota[]
  destino: Destino
  destinoConfirmado: boolean
  destinoMotivo: string
  canceladaNaSefaz: boolean
  /** Frete por conta da empresa (FOB) e o CT-e ainda não chegou: só segue com motivo. */
  faltaCte: boolean
  frete: FreteDaNota
  pagamentoParaConferir: boolean
  semPagamento: boolean
  /** A nota veio escrita "sem pagamento", mesmo que alguém já tenha dito que há o que pagar. */
  declaradaSemPagamento: boolean
  avisoParcelas: string
  /** O que o CFOP diz: venda sempre tem pagamento; bonificação nunca. */
  pagamentoPeloCfop: { tipo: 'venda' | 'bonificacao' | 'outro'; comBonificacao: boolean }
  /** A nota não trouxe parcelas: quem dá a entrada informa datas e valores. */
  parcelasEditaveis: boolean
  semEstoque: 'destino' | 'ja_recebida' | null
  guardasAbertas: number
  transportadora: string
  volumes: number
  motivoCancelamento: string
  planosDespesa: { id: string; codigo: string; nome: string }[]
  /** Situação no motor de compras. */
  situacaoCompra: 'vinculo' | 'conferencia' | 'divergente' | 'devolucao' | 'concluido' | 'cancelado'
  statusEntrada: string
  recorrenciaFinanceira: { valor: number; diaVencimento: number; descricao: string } | null
  pedidoCompraId: string | null
  pedidoCompraNumero: string | null
  contagemResponsavelNome: string | null
  resultadoContagem: ResultadoContagem | null
  fornecedor: { id: string; nome: string } | null
  analise: { negociacao: ResultadoEtapaNegociacao }
  itens: ItemDaNota[]
  parcelasEntrada: ParcelaEntrada[]
  contasPagar: { id: string; codigo: string; status: string; valorTotal: number }[]
  estoqueLancado: boolean
  podeDevolver: boolean
  divergenciaAceita: { motivo?: string } | null
  anexoDivergencia: { id: string; nomeArquivo: string } | null
  devolucao: {
    notaNumero: string | number
    valor: number
    contaCodigo: string
    canceladaEm?: string | null
    itens: { descricao: string; quantidade: number; unidade: string; valor: number }[]
  } | null
  pendenciaFornecedor: { aberta: boolean; texto?: string; resolvidaPor?: string } | null
  requisicoesGuarda: { id: string; numero: number; produtoNome?: string; quantidade?: number; destinoCodigo?: string }[]
  semGuarda: string[]
  eventos: { id: string; texto: string; usuarioNome: string; em: string }[]
}

export type PedidoDisponivel = { id: string; numero: number }

/** Faz uma ação na nota e atualiza a tela. Devolve o erro escrito, ou vazio se deu certo. */
export type ExecutarNaNota = (caminho: string, corpo?: Record<string, unknown>, mensagem?: string) => Promise<string>
