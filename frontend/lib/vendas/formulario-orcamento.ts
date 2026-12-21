/**
 * Regras de tela do formulário de orçamento (puras, sem React):
 *   - o que falta para fechar o pedido (lista do painel de resumo);
 *   - previsão dos boletos da condição escolhida;
 *   - "assinatura" do orçamento, para saber se há alteração não salva.
 */
import { formatarDataCivil, somarDiasCivil } from '@/lib/orcamento-layout'

export type PendenciaOrcamento = {
  id: string
  texto: string
  /** id do campo ou do bloco da tela onde a pendência se resolve. */
  alvo: string
  /** true = o pedido não fecha sem resolver; false = só um aviso. */
  bloqueia: boolean
}

export type DadosParaPendencias = {
  clienteNome: string
  qtdItens: number
  temCondicao: boolean
  /** Condição com boleto sem o parâmetro de boleto escolhido. */
  faltaParametroBoleto: boolean
  erroAgendamento: string | null
  erroFrete: string | null
  /** Frete FOB sem valor quando Parâmetros de vendas não permite. */
  erroFobSemFrete?: string | null
  faltaObservacao: string | null
  /** Item para entregar sem endereço (logradouro e cidade). */
  faltaEndereco?: string | null
  erroProdutosRepetidos: string | null
  /** Uma mensagem por item com quantidade fora do múltiplo de venda. */
  quantidadesInvalidas: string[]
  /** Faltas de estoque conferidas no servidor (orçamento já salvo). */
  faltasEstoque: string[]
  /** Itens cuja quantidade passa do estoque visto na tela (ainda não conferido no servidor). */
  itensAcimaDoEstoque: string[]
}

/** Pendências na ordem da tela: cliente, itens, pagamento, entrega e observações. */
export function pendenciasParaFechar(d: DadosParaPendencias): PendenciaOrcamento[] {
  const lista: PendenciaOrcamento[] = []
  const bloqueio = (id: string, texto: string, alvo: string) => lista.push({ id, texto, alvo, bloqueia: true })
  const aviso = (id: string, texto: string, alvo: string) => lista.push({ id, texto, alvo, bloqueia: false })

  if (!d.clienteNome.trim()) bloqueio('cliente', 'Escolha o cliente.', 'bloco-cliente')
  if (d.qtdItens === 0) bloqueio('itens', 'Inclua pelo menos um item.', 'busca-produto-orcamento')
  if (d.erroProdutosRepetidos) bloqueio('repetidos', d.erroProdutosRepetidos, 'bloco-itens')
  d.quantidadesInvalidas.forEach((texto, i) => bloqueio(`quantidade-${i}`, texto, 'bloco-itens'))
  if (d.faltasEstoque.length) {
    d.faltasEstoque.forEach((texto, i) => bloqueio(`estoque-${i}`, `Sem estoque: ${texto}`, 'bloco-itens'))
  } else {
    d.itensAcimaDoEstoque.forEach((nome, i) => aviso(`estoque-tela-${i}`, `${nome}: a quantidade passa do estoque.`, 'bloco-itens'))
  }
  if (!d.temCondicao) aviso('condicao', 'Escolha a condição de pagamento.', 'orcamento-condicao-pagamento')
  else if (d.faltaParametroBoleto) aviso('boleto', 'Escolha o parâmetro de boleto.', 'orcamento-parametro-boleto')
  if (d.erroAgendamento) bloqueio('agendamento', d.erroAgendamento, 'data-entrega')
  if (d.erroFrete) bloqueio('frete', d.erroFrete, 'orcamento-frete')
  else if (d.erroFobSemFrete) bloqueio('valor-frete', d.erroFobSemFrete, 'orcamento-valor-frete')
  if (d.faltaEndereco) bloqueio('endereco', d.faltaEndereco, 'orcamento-endereco-resumo')
  if (d.faltaObservacao) bloqueio('observacao', d.faltaObservacao, 'observacao-interna')
  return lista
}

export type PreviaBoletos = { quantidade: number; valorParcela: number; vencimentos: string[] }

/**
 * Previsão dos boletos: o valor dividido em partes iguais e um vencimento por prazo, contado de
 * `hoje` (AAAA-MM-DD). É só uma previsão: os boletos de verdade nascem no recebimento do pedido.
 */
export function previaBoletos(valor: number, prazos: readonly number[] | undefined, hoje: string): PreviaBoletos | null {
  const dias = (prazos ?? []).filter((p) => Number.isFinite(p) && p >= 0)
  if (!dias.length || !(valor > 0)) return null
  return {
    quantidade: dias.length,
    valorParcela: Math.round((valor / dias.length) * 100) / 100,
    vencimentos: dias.map((p) => somarDiasCivil(hoje, p)),
  }
}

/** "2 boletos de R$ 50,00 · 18/01/2027 e 15/02/2027". */
export function textoPreviaBoletos(previa: PreviaBoletos, formatarMoeda: (valor: number) => string): string {
  const datas = previa.vencimentos.map(formatarDataCivil)
  const lista = datas.length > 1 ? `${datas.slice(0, -1).join(', ')} e ${datas[datas.length - 1]}` : datas[0]
  return previa.quantidade === 1
    ? `1 boleto de ${formatarMoeda(previa.valorParcela)} · ${lista}`
    : `${previa.quantidade} boletos de cerca de ${formatarMoeda(previa.valorParcela)} · ${lista}`
}

type ItemAssinado = Record<string, unknown>

/**
 * Texto que muda só quando o usuário altera o orçamento. Estoque, miniatura e histórico ficam de
 * fora: a tela os busca sozinha depois de abrir, e isso não é alteração a salvar.
 */
export function assinaturaDoOrcamento(
  orcamento: { itens: readonly ItemAssinado[] } & Record<string, unknown>,
  endereco: unknown,
  complementares: string,
  observacoes: string
): string {
  const { itens, historico: _historico, pedidoVenda: _pedido, ...campos } = orcamento
  void _historico
  void _pedido
  return JSON.stringify([
    campos,
    itens.map(({ estoque: _estoque, miniatura: _miniatura, ...item }) => {
      void _estoque
      void _miniatura
      return item
    }),
    endereco,
    complementares,
    observacoes,
  ])
}
