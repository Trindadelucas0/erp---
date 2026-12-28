/**
 * Partes de entrega de um pedido de venda (ver lib/pedido-dividido.ts).
 *
 * Regra para quem lê pedidos:
 *  - vendas, financeiro, comissão, relatórios → `pedidosVenda` (o pedido inteiro, uma vez);
 *  - logística, estoque, separação, saída, nota → `pedidosDaLogistica` (o pedido simples
 *    inteiro e, do pedido dividido, cada parte).
 */
import { exigeAgendamento, prazoRetirada } from '@/lib/entrega-agendada'
import { entregaSemEndereco, entregaSemFrete, OPCOES_TIPO_ENTREGA, rotuloTipoEntrega, tiposDeEntregaDoOrcamento } from '@/lib/orcamento-layout'
import { COLECAO_PARTES, ehParteDePedido, ehPedidoDividido } from '@/lib/pedido-dividido'
import { colecao, novoId, type Banco, type Registro } from '@/lib/servidor/banco-json'

type Item = Record<string, unknown>

const arred = (v: number) => Math.round(v * 100) / 100

export function partesDoPedido(banco: Banco, pedido: Registro): Registro[] {
  if (!ehPedidoDividido(pedido)) return []
  return colecao(banco, COLECAO_PARTES).filter((p) => p.pedidoPaiId === pedido.id)
}

/** O pedido de venda de uma parte (ou o próprio pedido, quando não é parte). */
export function pedidoPaiDe(banco: Banco, pedido: Registro): Registro {
  if (!ehParteDePedido(pedido)) return pedido
  return colecao(banco, 'pedidosVenda').find((p) => p.id === pedido.pedidoPaiId) ?? pedido
}

/** Id do pedido de venda (o que vale para devolução, financeiro e nota). */
export function idDoPedidoDeVenda(pedido: Registro): string {
  return String(ehParteDePedido(pedido) ? pedido.pedidoPaiId : pedido.id)
}

/** O que a logística enxerga: pedidos simples e, dos divididos, cada parte. */
export function pedidosDaLogistica(banco: Banco): Registro[] {
  const partes = colecao(banco, COLECAO_PARTES)
  const simples = colecao(banco, 'pedidosVenda')
  return partes.length ? [...simples.filter((p) => !ehPedidoDividido(p)), ...partes] : simples
}

/** Pedido simples ou parte, pelo id. Pedido dividido não vale: a logística trabalha nas partes. */
export function acharPedidoDaLogistica(banco: Banco, id: unknown): Registro | undefined {
  const pedido = colecao(banco, 'pedidosVenda').find((p) => p.id === id)
  if (pedido) return ehPedidoDividido(pedido) ? undefined : pedido
  return colecao(banco, COLECAO_PARTES).find((p) => p.id === id)
}

/** Parte que leva o item (pelo id do item); undefined em pedido simples. */
export function parteDoItem(banco: Banco, pedido: Registro, itemId: unknown): Registro | undefined {
  return partesDoPedido(banco, pedido).find((p) => ((p.itens as Item[] | undefined) ?? []).some((i) => String(i.id) === String(itemId)))
}

/** "Pedido nº 120 (Entregar)" para a parte; "Pedido nº 120" para o pedido simples. */
export function nomeDoPedido(pedido: Registro): string {
  return ehParteDePedido(pedido) ? `pedido nº ${pedido.numero} (${pedido.parteRotulo})` : `pedido nº ${pedido.numero}`
}

/** Tipos de entrega dos itens do orçamento, na ordem das opções. */
export function tiposDoOrcamento(orcamento: Registro): string[] {
  const itens = Array.isArray(orcamento.itens) ? (orcamento.itens as Item[]) : []
  return tiposDeEntregaDoOrcamento({
    prazoEntrega: String(orcamento.prazoEntrega ?? 'no_ato'),
    itens: itens.map((i) => ({ codigo: String(i.codigo ?? ''), descricao: String(i.descricao ?? ''), tipoEntrega: i.tipoEntrega ? String(i.tipoEntrega) : undefined })),
  })
}

/**
 * Divide o pedido recém-criado em partes: uma por tipo de entrega dos itens e, dentro do tipo,
 * uma por galpão de onde os itens saem (cada galpão separa e expede o seu). Com um tipo e um
 * galpão só, não faz nada (o pedido segue como sempre). `itens` do pedido já trazem
 * `tipoEntrega` e, quando a empresa tem mais de um galpão, `galpaoId`.
 * O frete vai para a parte que entrega; data e período da entrega, só para "Entregar";
 * o prazo de retirada, só para "A retirar".
 */
export function dividirPedido(banco: Banco, pedido: Registro, opcoes: { hoje: string; diasRetirada: number; nomeDoGalpao?: (galpaoId: string) => string }): Registro[] {
  const itens = (pedido.itens as Item[] | undefined) ?? []
  const padrao = String(pedido.prazoEntrega ?? 'no_ato')
  const tipoDe = (i: Item) => String(i.tipoEntrega ?? padrao)
  const ordem = OPCOES_TIPO_ENTREGA.map((o) => o.value)
  const tipos = [...new Set(itens.map(tipoDe))].sort((a, b) => (ordem.indexOf(a) + 1 || 99) - (ordem.indexOf(b) + 1 || 99))
  const galpaoDe = (i: Item) => (i.galpaoId ? String(i.galpaoId) : null)
  const galpoesDoPedido = [...new Set(itens.map(galpaoDe))]
  // Uma parte por tipo de entrega e galpão, na ordem dos tipos.
  const chaves = tipos.flatMap((tipo) => [...new Set(itens.filter((i) => tipoDe(i) === tipo).map(galpaoDe))].map((galpaoId) => ({ tipo, galpaoId })))
  if (chaves.length < 2) return []

  const frete = Number(pedido.valorFrete) || 0
  // Quem leva o frete: "Entregar"; sem ele, o primeiro tipo que tem frete (por encomenda).
  const tipoDoFrete = frete > 0 ? (tipos.includes('entregar') ? 'entregar' : tipos.find((t) => !entregaSemFrete(t)) ?? null) : null
  const parteDoFrete = chaves.find((c) => c.tipo === tipoDoFrete)
  const partes = chaves.map((chave, indice) => {
    const { tipo, galpaoId } = chave
    const daParte = itens.filter((i) => tipoDe(i) === tipo && galpaoDe(i) === galpaoId)
    const totalSt = daParte.reduce((s, i) => s + (Number(i.valorSt) || 0), 0)
    const valorFrete = chave === parteDoFrete ? frete : 0
    // Com mais de um galpão no pedido, o nome da parte diz de onde ela sai.
    const rotuloGalpao = galpoesDoPedido.length > 1 && galpaoId ? ` · ${opcoes.nomeDoGalpao?.(galpaoId) ?? 'outro galpão'}` : ''
    const parte: Registro = {
      id: novoId(),
      pedidoPaiId: pedido.id,
      parteRotulo: rotuloTipoEntrega(tipo) + rotuloGalpao,
      parteIndice: indice + 1,
      parteDe: chaves.length,
      galpaoId,
      numero: pedido.numero,
      data: pedido.data,
      clienteId: pedido.clienteId ?? null,
      clienteNome: pedido.clienteNome,
      clienteDocumento: pedido.clienteDocumento ?? null,
      orcamentoId: pedido.orcamentoId,
      orcamentoNumero: pedido.orcamentoNumero,
      vendedorId: pedido.vendedorId ?? null,
      prazoEntrega: tipo,
      dataEntrega: exigeAgendamento(tipo) ? pedido.dataEntrega ?? null : null,
      periodoEntrega: exigeAgendamento(tipo) ? pedido.periodoEntrega ?? null : null,
      retirarAte: prazoRetirada(tipo, opcoes.hoje, opcoes.diasRetirada),
      endereco: entregaSemEndereco(tipo) ? null : pedido.endereco ?? null,
      calculoFrete: valorFrete ? pedido.calculoFrete ?? null : null,
      valorFrete,
      observacoes: pedido.observacoes ?? '',
      informacaoComplementarNf: pedido.informacaoComplementarNf ?? '',
      quantidadeItens: daParte.length,
      itens: daParte,
      total: arred(daParte.reduce((s, i) => s + (Number(i.total) || 0), 0) + totalSt + valorFrete),
      totalSt,
      status: pedido.status ?? null,
      pagamento: pedido.pagamento ?? null,
      createdAt: pedido.createdAt,
    }
    return parte
  })
  colecao(banco, COLECAO_PARTES).push(...partes)
  pedido.dividido = true
  // Prazo de retirada e data da entrega passam a valer por parte.
  pedido.retirarAte = null
  return partes
}

/**
 * Pedido fechado e pago dias depois: o prazo de "A retirar" conta do pagamento, não do
 * fechamento (o cliente só pode retirar depois de pagar). Vale para o pedido e para as partes.
 */
export function renovarPrazoDeRetirada(banco: Banco, pedido: Registro, hoje: string, diasRetirada: number): void {
  const partes = partesDoPedido(banco, pedido)
  if (!partes.length) pedido.retirarAte = prazoRetirada(pedido.prazoEntrega, hoje, diasRetirada)
  for (const parte of partes) parte.retirarAte = prazoRetirada(parte.prazoEntrega, hoje, diasRetirada)
}

/** O pedido foi pago (ou voltou a orçamento): as partes acompanham. */
export function espelharNasPartes(banco: Banco, pedido: Registro, campos: Partial<Record<'status' | 'pagamento' | 'cancelamento', unknown>>): void {
  for (const parte of partesDoPedido(banco, pedido)) {
    Object.assign(parte, campos)
    parte.updatedAt = new Date().toISOString()
  }
}
