/**
 * Deep-link Entrada de Notas → modal Novo fornecedor.
 * O pedido de abertura viaja na URL até a tela de fornecedores.
 */

export type DeepLinkNovoFornecedor = {
  documento: string
  nome?: string
  retorno?: string | null
}

export function lerDeepLinkFornecedor(): DeepLinkNovoFornecedor | null {
  if (typeof window === 'undefined') return null
  const params = new URLSearchParams(window.location.search)
  if (params.get('novo') !== '1') return null
  return {
    documento: params.get('documento') ?? '',
    nome: params.get('nome') ?? undefined,
    retorno: params.get('retorno'),
  }
}

export function caminhoNovoFornecedor(dados: DeepLinkNovoFornecedor): string {
  const params = new URLSearchParams({ novo: '1', documento: dados.documento })
  if (dados.nome) params.set('nome', dados.nome)
  if (dados.retorno) params.set('retorno', dados.retorno)
  return `/fornecedores?${params}`
}

export function limparDeepLinkFornecedor() {
  if (typeof window === 'undefined') return
  if (window.location.pathname === '/fornecedores' && window.location.search) {
    window.history.replaceState(null, '', '/fornecedores')
  }
}

export const RETORNO_RECORRENCIA_FINANCEIRA =
  '/configuracoes?aba=financeiro&secao=recorrencia'

export function retornoEntradaNotasValido(
  retorno: string | null | undefined
): string | null {
  if (!retorno) return null
  if (/^\/entrada-notas\/[a-zA-Z0-9-]+$/.test(retorno)) return retorno
  if (retorno === RETORNO_RECORRENCIA_FINANCEIRA) return retorno
  return null
}
