/**
 * Ação que a tela do orçamento termina ao abrir (fica na sessão do navegador): usada quando um
 * orçamento novo é salvo ao clicar em Imprimir/Enviar/Receber e pela lista de orçamentos, que
 * abre o orçamento já no recebimento.
 */
export const CHAVE_ACAO_APOS_SALVAR = 'erp.orcamento.acaoAposSalvar'

export type AcaoAposSalvar = 'imprimir' | 'enviar' | 'receber' | 'link-cartao' | 'fechar'

/** O que a tela faz ao abrir: 'receber-conferindo' (da lista) confere e grava antes, como o botão da tela. */
export type AcaoAoAbrir = AcaoAposSalvar | 'receber-conferindo'

/** Marca a ação para a tela do orçamento `id` concluir ao abrir. Sem armazenamento, só não marca. */
export function marcarAcaoAoAbrirOrcamento(id: string, acao: AcaoAoAbrir) {
  try {
    sessionStorage.setItem(CHAVE_ACAO_APOS_SALVAR, JSON.stringify({ id, acao }))
  } catch {
    /* storage bloqueado: o orçamento abre sem a ação */
  }
}