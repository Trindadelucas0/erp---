/**
 * Regras da tela de pedido de compra (sem React): leitura do que a pessoa digita, prazos de
 * pagamento escritos como "28 / 56 / 84", pedido mínimo do fornecedor e a lista do que falta
 * para concluir o pedido.
 */
import type { PrazoPagamento } from '@/components/pedidos-compra/bloco-pagamento-prazos'
import {
  calcularTotalItem,
  exigeDadosTransporte,
  parseNum,
  validarCamposObrigatoriosLancamento,
  type FormPedidoCompra,
  type ItemPedido,
} from '@/lib/pedido-compra-shared'
import { lerNumeroBr } from '@/lib/numero-brasileiro'
import { validarSomaParcelasManual } from '@/lib/parcelas-pagamento-pedido'
import { calcularVencimentoPorDias } from '@/lib/prazos-pagamento'

const arred = (v: number) => Math.round(v * 100) / 100

/**
 * Número digitado em português: "1.234,56" → 1234.56, "12,5" → 12.5, "1.234" → 1234.
 * Um ponto sozinho seguido de 1 ou 2 algarismos ("12.5") é lido como decimal (regra em lib/numero-brasileiro).
 */
export function lerValorDigitado(texto: string): number {
  return lerNumeroBr(String(texto ?? '').replace(/[^\d.,-]/g, '')) ?? 0
}

/** Texto do campo para um valor guardado ("28.4" → "28,4"; "" e "0" → ""). */
export function textoDoValor(guardado: string | number | null | undefined, mostrarZero = false): string {
  if (guardado === null || guardado === undefined || guardado === '') return ''
  const numero = typeof guardado === 'number' ? guardado : parseNum(String(guardado))
  if (numero === 0 && !mostrarZero) return ''
  return String(numero).replace('.', ',')
}

/** Prazos como a pessoa lê e digita: "28 / 56 / 84". */
export function textoDosPrazos(prazos: { dias?: string }[]): string {
  return prazos
    .map((p) => String(p.dias ?? '').trim())
    .filter((d) => d !== '')
    .join(' / ')
}

export const MAXIMO_DE_PARCELAS = 12

/** Dias digitados ("28/56/84", "28 56 84", "30, 60"): números inteiros de 0 a 9999, sem repetir, em ordem. */
export function lerPrazosDigitados(texto: string): number[] {
  const dias = String(texto ?? '')
    .split(/\D+/)
    .filter((parte) => parte !== '')
    .map((parte) => Number(parte.slice(0, 4)))
    .filter((d) => Number.isFinite(d) && d >= 0)
  return [...new Set(dias)].sort((a, b) => a - b).slice(0, MAXIMO_DE_PARCELAS)
}

/** Linhas de prazo a partir dos dias (o valor de cada parcela é calculado depois, pelo total). */
export function prazosDeDias(dias: number[], dataFaturamento: string): PrazoPagamento[] {
  if (dias.length === 0) return [{ numero: 1, dias: '', vencimento: '', valor: '' }]
  return dias.map((d, indice) => ({
    numero: indice + 1,
    dias: String(d),
    vencimento: calcularVencimentoPorDias(dataFaturamento, String(d)),
    valor: '',
  }))
}

export type TotaisDoPedido = {
  /** Soma de quantidade × preço. */
  produtos: number
  /** Desconto dos itens (positivo). */
  descontos: number
  /** Outras despesas dos itens. */
  outras: number
  /** Itens já com desconto e outras despesas. */
  itens: number
  frete: number
  credito: number
  liquido: number
}

export function totaisDoPedido(
  form: Pick<FormPedidoCompra, 'itens' | 'modalidadeTransporte' | 'valorFrete' | 'creditoFornecedorId' | 'creditoAplicado'>,
  creditoValido: boolean
): TotaisDoPedido {
  let produtos = 0
  let itens = 0
  let outras = 0
  for (const item of form.itens) {
    if (!item.produtoId) continue
    const { bruto, liquido } = calcularTotalItem(item)
    produtos += bruto
    itens += liquido
    outras += parseNum(item.outrasDespesas)
  }
  const frete = exigeDadosTransporte(form.modalidadeTransporte) ? Math.max(0, parseNum(form.valorFrete)) : 0
  const creditoDigitado = form.creditoFornecedorId ? parseNum(form.creditoAplicado) : 0
  const credito = creditoValido && creditoDigitado > 0 ? creditoDigitado : 0
  return {
    produtos: arred(produtos),
    descontos: arred(produtos + outras - itens),
    outras: arred(outras),
    itens: arred(itens),
    frete: arred(frete),
    credito: arred(credito),
    liquido: arred(itens + frete - credito),
  }
}

export type ProgressoMinimo = { minimo: number; valor: number; falta: number; percentual: number; atingido: boolean }

/** Pedido mínimo do fornecedor contra o valor dos itens (sem frete e sem crédito). null = fornecedor sem mínimo. */
export function progressoPedidoMinimo(minimo: number | null | undefined, valorItens: number): ProgressoMinimo | null {
  if (!minimo || !(minimo > 0)) return null
  const falta = arred(Math.max(0, minimo - valorItens))
  return {
    minimo,
    valor: arred(valorItens),
    falta,
    percentual: Math.max(0, Math.min(100, Math.round((valorItens / minimo) * 100))),
    atingido: falta <= 0,
  }
}

export type PendenciaDoPedido = {
  id: string
  texto: string
  /** id do campo da tela que resolve a pendência. */
  campo: string
  /** true = impede concluir; false = só aviso. */
  bloqueia: boolean
}

type DadosParaPendencias = {
  form: FormPedidoCompra
  totalLiquido: number
  creditoValido: boolean
  minimo: ProgressoMinimo | null
}

/** O que falta para concluir o pedido, na ordem dos blocos da tela. */
export function pendenciasDoPedido({ form, totalLiquido, creditoValido, minimo }: DadosParaPendencias): PendenciaDoPedido[] {
  const lista: PendenciaDoPedido[] = []
  const falta = (id: string, texto: string, campo: string) => lista.push({ id, texto, campo, bloqueia: true })

  if (!form.fornecedorPessoaId) falta('fornecedor', 'Escolha o fornecedor.', 'pedido-fornecedor')

  const itens = form.itens.filter((i) => i.produtoId)
  if (itens.length === 0) falta('itens', 'Inclua pelo menos um produto.', 'busca-produto-pedido')
  itens.forEach((item, indice) => {
    const nome = item.produtoNome || `Item ${indice + 1}`
    if (!(parseNum(item.quantidade) > 0)) falta(`quantidade-${indice}`, `${nome}: informe a quantidade.`, `quantidade-item-${indice + 1}`)
    else if (!(parseNum(item.precoUnitario) > 0)) falta(`preco-${indice}`, `${nome}: informe o preço de compra.`, `preco-item-${indice + 1}`)
    else if (calcularTotalItem(item).liquido < 0) falta(`desconto-${indice}`, `${nome}: o desconto passa do valor do item.`, `desconto-item-${indice + 1}`)
  })

  if (!form.modalidadeTransporte) falta('frete', 'Escolha o tipo de frete.', 'pedido-tipo-frete')
  else if (exigeDadosTransporte(form.modalidadeTransporte) && !form.transportadoraPessoaId) {
    falta('transportadora', 'Escolha a transportadora (frete FOB).', 'pedido-transportadora')
  }
  const erroDatas = validarCamposObrigatoriosLancamento(form)
  if (erroDatas) {
    const campo = erroDatas.includes('tipo de compra')
      ? 'pedido-tipo-compra'
      : erroDatas.includes('faturamento') && !erroDatas.includes('anterior')
        ? 'pedido-data-faturamento'
        : 'pedido-previsao-entrega'
    falta('datas', erroDatas, campo)
  }

  const comDias = form.prazos.filter((p) => String(p.dias ?? '').trim() !== '' || p.vencimento?.trim())
  if (comDias.length === 0) falta('prazos', 'Informe os prazos de pagamento.', 'pedido-prazos-dias')
  else if (form.prazos.some((p) => !p.vencimento?.trim())) {
    // Sem data de faturamento os vencimentos não têm de onde sair: a falta da data já está na lista.
    if (form.dataFaturamento || !erroDatas) falta('vencimentos', 'Informe o vencimento de cada parcela.', 'pedido-prazos-dias')
  } else if (form.rateioParcelas === 'manual') {
    const erroSoma = validarSomaParcelasManual(form.prazos, totalLiquido)
    if (erroSoma) falta('parcelas', 'A soma das parcelas é diferente do total do pedido.', 'valor-parcela-1')
  }
  if (form.creditoFornecedorId && !creditoValido) falta('credito', 'O valor do crédito usado está zerado ou passa do saldo disponível.', 'pedido-credito-valor')
  if (totalLiquido < 0) falta('total', 'O total do pedido ficou negativo: confira descontos e crédito.', 'pedido-credito-valor')

  if (minimo && !minimo.atingido && itens.length > 0) {
    lista.push({ id: 'minimo', texto: 'Abaixo do pedido mínimo do fornecedor (aviso, não impede).', campo: 'busca-produto-pedido', bloqueia: false })
  }
  if (comDias.some((p) => String(p.dias ?? '').trim() === '0')) {
    lista.push({ id: 'prazo-zero', texto: 'Prazo de 0 dia: o pagamento é antes do faturamento (aviso).', campo: 'pedido-prazos-dias', bloqueia: false })
  }
  return lista
}

export type CompraAnterior = {
  fornecedorPessoaId?: string
  precoUnitario: number
  precoCusto: number
  /** Unidades por embalagem naquela compra (sem o campo = 1). */
  itensPorEmbalagem?: number
}

/**
 * Preço sugerido ao incluir o produto: o último pago a este fornecedor; sem compra dele,
 * o custo do cadastro; sem custo, a última compra de qualquer fornecedor. O custo do cadastro é por
 * unidade e o preço do pedido é da embalagem: `itensPorEmbalagem` (a do pedido de agora) converte.
 */
export function precoSugeridoDeCompra(
  fornecedorPessoaId: string,
  precoCusto: number | null | undefined,
  historico: CompraAnterior[],
  itensPorEmbalagem = 1
): { valor: number; origem: 'historico' | 'estoque' | '' } {
  const converter = (preco: number, embalagemDoPreco = 1) => Math.round((preco / (embalagemDoPreco > 0 ? embalagemDoPreco : 1)) * itensPorEmbalagem * 10000) / 10000
  const doFornecedor = historico.find((h) => h.fornecedorPessoaId && h.fornecedorPessoaId === fornecedorPessoaId && h.precoUnitario > 0)
  if (doFornecedor) return { valor: converter(doFornecedor.precoUnitario, doFornecedor.itensPorEmbalagem), origem: 'historico' }
  if (precoCusto != null && Number.isFinite(precoCusto) && precoCusto > 0) return { valor: converter(precoCusto), origem: 'estoque' }
  const qualquer = historico.find((h) => h.precoUnitario > 0)
  if (qualquer) return { valor: converter(qualquer.precoUnitario, qualquer.itensPorEmbalagem), origem: 'historico' }
  return { valor: 0, origem: '' }
}

/** Assinatura do que seria gravado: muda quando há alteração não salva. */
export function assinaturaDoPedido(form: FormPedidoCompra): string {
  const { status: _status, motivoCancelamento: _motivo, condicaoPagamento: _condicao, itens, prazos, ...resto } = form
  const n = (texto: string) => parseNum(texto || '0')
  const linhas = itens.map((i: ItemPedido) => [i.produtoId, n(i.quantidade), n(i.precoUnitario), n(i.percentualDesconto), n(i.valorDesconto), n(i.outrasDespesas), i.previsaoEntrega])
  // No rateio igual o valor da parcela é calculado pelo total: não conta como alteração.
  const parcelas = prazos.map((p) => [p.dias ?? '', p.vencimento, form.rateioParcelas === 'manual' ? n(String(p.valor ?? '')) : 0])
  return JSON.stringify([{ ...resto, valorFrete: n(resto.valorFrete), valorFreteSugerido: n(resto.valorFreteSugerido), creditoAplicado: n(resto.creditoAplicado) }, linhas, parcelas])
}
