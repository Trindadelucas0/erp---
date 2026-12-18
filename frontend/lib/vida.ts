/**
 * Vida do cliente (Vendas) e Vida do fornecedor (Compras): tudo de uma pessoa em um lugar só.
 * O servidor monta as seções já prontas; a tela é a mesma para os dois.
 */

export type TipoDeColuna = 'texto' | 'numero' | 'moeda' | 'data'

export type ColunaDaVida = { chave: string; rotulo: string; tipo: TipoDeColuna }

export type TabelaDaVida = {
  colunas: ColunaDaVida[]
  linhas: LinhaDaVida[]
}

export type LinhaDaVida = {
  id: string
  valores: Record<string, string | number | null>
  /** Itens da linha (ex.: itens do pedido), abertos pelo botão "Ver itens". */
  itens?: TabelaDaVida
}

export type SecaoDaVida = TabelaDaVida & {
  id: string
  rotulo: string
  /** Texto quando não há linhas. */
  vazio: string
}

export type IndicadorDaVida = { rotulo: string; valor: number | string | null; tipo: TipoDeColuna; detalhe?: string; tom?: 'bom' | 'ruim' | 'alerta' }

export type PessoaDaVida = {
  id: string
  nome: string
  documento: string | null
  /** Linhas de cadastro já escritas (cidade, telefone, e-mail…). */
  dados: string[]
  ativo: boolean
}

export type VidaDaPessoa = {
  pessoa: PessoaDaVida
  indicadores: IndicadorDaVida[]
  secoes: SecaoDaVida[]
}

export type PessoaNaBusca = {
  id: string
  nome: string
  documento: string | null
  cidade: string | null
  /** Total comprado (cliente) ou fornecido (fornecedor). */
  total: number
  /** Pedidos de venda (cliente) ou pedidos de compra e entradas (fornecedor). */
  movimentos: number
  ultimaData: string | null
  /** Código do cliente (fornecedor não tem). */
  codigo?: number | null
  nomeFantasia?: string | null
  /** Por que entrou na busca (só cliente, com algo digitado): código exato, nome ou documento. */
  motivo?: 'codigo' | 'nome' | 'documento'
}

export const soDigitos = (v: unknown) => String(v ?? '').replace(/\D/g, '')
