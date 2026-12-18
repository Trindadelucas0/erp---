import type {
  ConferenciaMissao,
  FaltaMissao,
  MissaoRegistro,
  PedidoDaMissao,
  ReatribuicaoMissao,
} from '@/lib/missoes-separacao'

export type ItemMissaoTela = {
  requisicaoId: string
  numero: number
  produtoNome: string
  produtoSku: string | null
  unidade: string
  caixas: number[]
  endereco: string | null
  enderecoConferido: boolean
  semSaldoNoEndereco: boolean
  quantidade: number
  separada: number
  completo: boolean
  emFalta: boolean
  pedidoNumero: number | string | null
  letra: string
}

export type MissaoTela = Omit<
  MissaoRegistro,
  'pedidos' | 'itens' | 'erros' | 'unidades' | 'metaSeg' | 'tempoLiquidoSeg' | 'conferencia'
> & {
  pedidos: PedidoDaMissao[]
  itens: ItemMissaoTela[]
  erros: number
  unidades: number
  metaSeg: number
  tempoLiquidoSeg: number
  prioridadeEfetiva: number
  semSinalSeg: number | null
  pausaAberta: MissaoRegistro['pausas'][number] | null
  itemAtualId: string | null
  totalItens: number
  itensCompletos: number
  itensEmFalta: number
  unidadesSeparadas: number
  faltas: FaltaMissao[]
  reatribuicoes: ReatribuicaoMissao[]
  conferencia: Pick<ConferenciaMissao, 'status' | 'conferenteNome' | 'divergencias'> | null
  agora: string
}

export type ConferenciaTela = {
  id: string
  numero: number
  pedidos: PedidoDaMissao[]
  separadorNome: string | null
  concluidaEm: string | null
  volumes: number | null
  areaExpedicao: string | null
  status: ConferenciaMissao['status']
  conferenteNome: string | null
  itens: {
    produtoId: string
    produtoNome: string
    produtoSku: string | null
    unidade: string
    contado: number
    separado: number | null
  }[]
  divergencias: ConferenciaMissao['divergencias']
  liberacao: ConferenciaMissao['liberacao']
  conferidaPorQuemSeparou: ConferenciaMissao['conferidaPorQuemSeparou']
}

export type TarefaDoDeposito = {
  id: string
  numero: number
  tipoOperacao: string
  prioridade: number
  status: string
  produtoNome: string | null
  produtoSku: string | null
  quantidade: number | null
  origemCodigo: string | null
  destinoCodigo: string | null
  observacao: string | null
  minha: boolean
}

export type LeituraSeparacao =
  | { tipo: 'endereco' }
  | { tipo: 'produto'; soma: number; embalagem: boolean }

export type LinhaSaldoProduto = {
  produtoId: string
  produtoNome: string
  sku: string | null
  unidade: string
  estoque: number
  controlaEndereco: boolean
  enderecado: number
  emExpedicao: number
  semEndereco: number
  enderecos: {
    endereco: string
    area: string | null
    bloqueadoAteContagem: boolean
    tipo: string | null
    minimo: number
    capacidade: number
    noCadastro: boolean
    quantidade: number
    reservado: number
  }[]
}

export type AjusteInventario = {
  id: string
  produtoId: string
  produtoNome: string
  sku: string | null
  unidade: string
  endereco: string
  requisicoes: number[]
  diferenca: number
  status: 'pendente' | 'aprovado' | 'dispensado'
  contadoPor: string
  criadoEm: string
  decididoPor?: string | null
  decididoEm?: string | null
  motivo?: string | null
}

export type ParametrosCiclico = {
  diasA: number
  diasB: number
  diasC: number
  porVez: number
}

export type LinhaCiclico = {
  produtoId: string
  produtoNome: string
  sku: string | null
  endereco: string
  classe: 'A' | 'B' | 'C'
  quantidade: number
  contadoEm: string | null
  diasSemContar: number | null
  intervaloDias: number
  vencido: boolean
  bloqueado: boolean
  contagemAberta: boolean
}

export type IndicadoresWms = {
  acuraciaInventario: { percentual: number | null; contagens: number; certas: number; periodoDias: number }
  ocupacao: { percentual: number | null; ocupados: number; enderecosAtivos: number }
  semEndereco: { produtos: number; unidades: number }
  pickingsAbaixoDoMinimo: number | null
  enderecosBloqueados: number
  guarda: { abertas: number; concluidas30Dias: number; tempoMedioHoras: number | null }
  reposicoesAbertas: number
  contagensAbertas: number
  contagensVencidas: number | null
  enderecosPorClasse: Record<'A' | 'B' | 'C', number | null>
  entregasNoPrazo: { percentual: number | null; entregas: number; noPrazo: number; periodoDias: number }
}
