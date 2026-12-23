import {
  FORMAS_PAGAMENTO_UI,
  rotuloFormaPagamento,
  type FormaPagamentoUi,
} from '@/lib/receber-pagamento-desenvolvimento'
import { OPCOES_CONDICAO_PAGAMENTO } from '@/lib/orcamento-layout'
import { precoNaCondicao } from '@/lib/financeiro/condicoes-pagamento'
import type { CustoDaCondicao, PagamentoNegociado, RegrasPagamento } from '@/lib/financeiro/regras-pagamento'
import type { CombinadoPagamento } from '@/lib/vendas/combinado-pagamento'

export type OrcamentoRecebimento = {
  id: string
  numero: string
  data: string
  validade: string
  status: string
  vendedorId: string
  clienteNome: string
  cnpj: string
  telefone: string
  email: string
  condicaoPagamento: string
  /** Condição cadastrada: nome e formas aceitas (vazio = orçamento antigo, aceita qualquer forma). */
  condicaoPagamentoNome?: string | null
  formasPagamento?: string[]
  /** Com condição cadastrada que aceita crédito: máximo de parcelas. */
  parcelasCredito?: number | null
  /** Parcelas no crédito previstas no orçamento. */
  parcelasEscolhidas?: number | null
  /** Crédito do cliente (devoluções) disponível hoje. */
  creditoDisponivel?: number
  /** Crédito que não entra neste orçamento: veio de venda paga em forma mais cara que a negociada. */
  creditoBloqueado?: number
  /** Itens sem estoque disponível agora (texto pronto); vazio = pode receber. */
  semEstoque?: string[]
  /** Crédito que o vendedor marcou no orçamento para usar. */
  creditoUsado?: number
  /** Como o cliente disse ao vendedor que vai pagar (pedido fechado, esperando o pagamento). */
  combinadoPagamento?: CombinadoPagamento | null
  /** Forma negociada no orçamento e as regras de custo da forma (Parâmetros de vendas). */
  pagamentoNegociado?: PagamentoNegociado | null
  regrasPagamento?: RegrasPagamento
  /** Custos (para a empresa) cadastrados na condição do orçamento; null sem condição. */
  custoCondicao?: CustoDaCondicao | null
  /** % da condição que o vendedor embutiu no preço do orçamento. */
  ajusteCondicaoPercentual?: number
  descontoTotal: number
  valorFrete: number
  outrasDespesas: number
  total: number
  itens: Array<{
    id: string
    codigo: string
    descricao: string
    quantidade: number
    unidade: string
    precoUnitario: number
    percentualDesconto: number
  }>
  jaRecebido?: boolean
  /** Orçamento perdido, expirado ou cancelado: não dá para receber. */
  foraDeVenda?: boolean
}

export type OrcamentoListaReceber = {
  id: string
  numero: string
  data: string
  clienteNome: string
  /** CNPJ/CPF do cliente, como está no orçamento. */
  clienteDocumento?: string | null
  /** Código do cliente no cadastro (null: cliente digitado, sem cadastro). */
  clienteNumero?: number | null
  vendedorId: string
  condicaoPagamento: string
  condicaoPagamentoNome?: string | null
  total: number
  /** Pix deste orçamento que já está com o cliente (enviado pelo vendedor ou gerado no caixa): 'ativa' ou 'paga'. */
  pixSituacao?: string | null
  /** Link de cartão enviado ao cliente: 'ativa' ou 'paga'. */
  linkSituacao?: string | null
  /** Passou da validade: precisa ser reaberto antes de receber. */
  vencido?: boolean
  chamadoAtendente: boolean
  vendaChamadoId: string | null
}

export function rotuloCondicaoPagamento(valor: string) {
  if (!valor) return '—'
  const legados: Record<string, string> = { a_vista: 'À vista', '30_dias': '30 dias', '60_dias': '60 dias' }
  if (legados[valor]) return legados[valor]
  return OPCOES_CONDICAO_PAGAMENTO.find((item) => item.value === valor)?.label ?? valor
}

/**
 * Título do bloco de parcelas na tela do pedido de venda: só fala em boleto ou cartão
 * quando a venda é mesmo nessa forma. `formaPaga` é a forma recebida no caixa (vazio = ainda não pago).
 */
export function tituloParcelasDoPedido(pedido: {
  condicaoPagamento?: string | null
  formasPagamento?: string[] | null
  parametroBoletoNome?: string | null
  formaPaga?: string | null
}): string {
  const paga = pedido.formaPaga ?? ''
  if (paga) {
    if (paga === 'boleto') return 'Parcelas do boleto'
    if (paga === 'cartao_credito' || paga === 'cartao_debito') return 'Parcelas do cartão (a receber da adquirente)'
    // Pagamento dividido (formas juntas com "+"): as parcelas podem ser de mais de uma forma.
    if (paga.includes('+')) return 'Parcelas do pagamento'
    return 'Parcelas recebidas no caixa'
  }
  const formas = pedido.formasPagamento ?? []
  const soBoleto = pedido.condicaoPagamento === 'boleto' || Boolean(pedido.parametroBoletoNome) || (formas.length === 1 && formas[0] === 'boleto')
  return soBoleto ? 'Parcelas do boleto' : 'Parcelas a receber'
}

/**
 * Forma em que o caixa abre: a combinada no orçamento. Condição que é a própria forma
 * (cartão de crédito, boleto…) abre nela; "à vista" abre em dinheiro; condição cadastrada
 * abre na forma aceita (Pix, se aceito; senão a primeira). Prazo antigo (30 dias…) abre em Pix.
 */
export function formaPadraoDoOrcamento(condicao: string, formasAceitas: readonly string[] = []): FormaPagamentoUi {
  const valida = (f: string): f is FormaPagamentoUi => FORMAS_PAGAMENTO_UI.some((x) => x.valor === f)
  const aceitas = formasAceitas.filter(valida)
  const aceita = (f: FormaPagamentoUi) => !aceitas.length || aceitas.includes(f)
  if (valida(condicao) && aceita(condicao)) return condicao
  if (condicao === 'a_vista' && aceita('dinheiro')) return 'dinheiro'
  if (aceitas.length) return aceitas.includes('pix') ? 'pix' : aceitas[0]
  return 'pix'
}


/*
 * O valor do pedido vem do orçamento e nunca muda no caixa, em qualquer forma ou parcela.
 * O que o caixa não pode é receber em pagamento de custo maior para a empresa que o negociado
 * (lib/financeiro/regras-pagamento); para isso, o vendedor ajusta o orçamento.
 */

/** Itens com o % da condição que o vendedor embutiu no preço, como no orçamento. */
export function itensDoOrcamento(
  orcamento: Pick<OrcamentoRecebimento, 'itens' | 'ajusteCondicaoPercentual'>
): OrcamentoRecebimento['itens'] {
  const pct = Number(orcamento.ajusteCondicaoPercentual) || 0
  if (!pct) return orcamento.itens
  return orcamento.itens.map((item) => ({ ...item, precoUnitario: precoNaCondicao(item.precoUnitario, pct) }))
}

/**
 * Parcelas que o crédito oferece: condição de crédito, de 1x ao máximo dela; condição de outra
 * forma, as parcelas que as condições de crédito cadastradas cobrem (o custo decide quais
 * passam); sem condição, as do cartão.
 */
export function parcelasOferecidas(
  orcamento: Pick<OrcamentoRecebimento, 'formasPagamento' | 'parcelasCredito'> & Partial<Pick<OrcamentoRecebimento, 'custoCondicao'>>,
  doCartao: ReadonlyArray<{ numeroParcelas: number }>
): Array<{ numeroParcelas: number }> {
  const formas = orcamento.formasPagamento ?? []
  const maximo = !formas.length
    ? 0
    : formas.includes('cartao_credito')
      ? Math.floor(Number(orcamento.parcelasCredito)) || 0
      : orcamento.custoCondicao?.custoOutrasParcelas?.length ?? 0
  if (maximo) return Array.from({ length: maximo }, (_, i) => ({ numeroParcelas: i + 1 }))
  return [...doCartao]
}


export function formatarMoeda(valor: number) {
  return valor.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
}

export function totalLinhaOrcamento(item: OrcamentoRecebimento['itens'][number]) {
  const preco4 = Math.round(item.precoUnitario * 10000)
  const liquido4 = Math.round((preco4 * (100 - item.percentualDesconto)) / 100)
  return (Math.round((liquido4 * item.quantidade) / 100) / 100)
}

export function rotuloFormaParaComprovante(forma: string | null | undefined) {
  return rotuloFormaPagamento(forma)
}
