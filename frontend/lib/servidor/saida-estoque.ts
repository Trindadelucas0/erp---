/**
 * Saída da mercadoria: entregue ao cliente no balcão (no ato, retirada, encomenda) ou saiu para
 * entrega. Baixa o estoque físico e gera a nota (se ainda não há). Também desfaz a saída da entrega
 * que voltou: a mercadoria entra de novo no estoque, separada, esperando outra data.
 */
import { normalizarParametrosVendas, retiradaVencida } from '@/lib/entrega-agendada'
import { etapaDoPedido, hojeLocal, modalidadeDoPedido } from '@/lib/logistica'
import { colecao, type Banco, type Registro } from '@/lib/servidor/banco-json'
import { baixarPedido, faltaDeEstoque, itensQueSaem, movimentar } from '@/lib/servidor/estoque'
import { tirarDaExpedicao, voltarParaExpedicao } from '@/lib/servidor/estoque-enderecos'
import { separacaoPendente } from '@/lib/servidor/logistica'
import { gerarNotaDoPedido } from '@/lib/servidor/notas-fiscais'
import { idDoPedidoDeVenda, nomeDoPedido } from '@/lib/servidor/partes-pedido'

type Falha = { erro: string; status: number }

/** Saída/retirada bloqueada pelo prazo vencido (texto), ou ''. */
export function bloqueioDeRetirada(banco: Banco, pedido: Registro): string {
  if (!retiradaVencida(pedido, hojeLocal())) return ''
  const ate = String(pedido.retirarAte).split('-').reverse().join('/')
  return normalizarParametrosVendas(banco.parametrosVendas).acaoRetiradaVencida === 'devolver_credito'
    ? `O prazo de retirada do pedido nº ${pedido.numero} venceu em ${ate}: o pedido será devolvido e o valor vira crédito do cliente.`
    : `O prazo de retirada do pedido nº ${pedido.numero} venceu em ${ate}. A mercadoria está bloqueada: um supervisor precisa liberar no pedido (botão “Liberar retirada”).`
}

/** Por que a mercadoria não pode sair, ou null. */
export function impedimentoDaSaida(banco: Banco, pedido: Registro): Falha | null {
  const etapa = etapaDoPedido(pedido)
  if (pedido.saidaEstoque || pedido.estoqueBaixado) return { erro: `A saída do ${nomeDoPedido(pedido)} já foi registrada.`, status: 409 }
  if (etapa === 'aguardando_pagamento') return { erro: `O pedido nº ${pedido.numero} ainda não foi pago no caixa.`, status: 409 }
  if (etapa === 'cancelado') return { erro: `O pedido nº ${pedido.numero} está cancelado.`, status: 409 }
  if (pedido.devolvidoPorPrazo) return { erro: `O pedido nº ${pedido.numero} foi devolvido porque o prazo de retirada venceu.`, status: 409 }
  const texto = bloqueioDeRetirada(banco, pedido) || separacaoPendente(banco, pedido)
  if (texto) return { erro: texto, status: 409 }
  const faltas = faltaDeEstoque(banco, itensQueSaem(banco, pedido))
  return faltas.length ? { erro: `Sem estoque para esta saída: ${faltas.join('; ')}.`, status: 409 } : null
}

export type ResultadoSaida = { nota: unknown; avisoNota: string | null }

export function registrarSaida(
  banco: Banco,
  pedido: Registro,
  usuario: Registro,
  opcoes: { entregadorId?: unknown; recebidoPor?: unknown } = {}
): Falha | ResultadoSaida {
  const impedimento = impedimentoDaSaida(banco, pedido)
  if (impedimento) return impedimento
  const entrega = modalidadeDoPedido(pedido.prazoEntrega) === 'entregar'
  let entregador: Registro | undefined
  if (entrega && opcoes.entregadorId) {
    entregador = colecao(banco, 'funcionarios').find((f) => f.id === opcoes.entregadorId)
    if (!entregador) return { erro: 'Entregador não encontrado.', status: 404 }
  }
  const em = new Date().toISOString()
  const por = String(usuario.nome ?? '')
  baixarPedido(banco, pedido, usuario)
  // O que foi separado estava na expedição: com a saída, deixa de constar lá.
  tirarDaExpedicao(banco, pedido, usuario)
  pedido.saidaEstoque = { em, por }
  pedido.status = entrega ? 'saiu_para_entrega' : 'entregue'
  pedido.entrega = entrega
    ? { entregadorId: entregador?.id ?? null, entregadorNome: entregador?.nome ?? null, saiuEm: em }
    : { entregueEm: em, confirmadoPor: por, recebidoPor: String(opcoes.recebidoPor ?? '') || null }
  if (pedido.notaFiscal) return { nota: null, avisoNota: null }
  const r = gerarNotaDoPedido(banco, pedido, por)
  return 'nota' in r ? { nota: r.nota, avisoNota: null } : { nota: null, avisoNota: r.aviso }
}

/**
 * A entrega não aconteceu: a mercadoria volta para o estoque, já separada, e o pedido fica sem data
 * até alguém combinar outra. A nota gerada na saída continua a do pedido.
 */
export function desfazerSaidaDaEntrega(banco: Banco, pedido: Registro, usuario: Registro, tentativa: { motivo: string; detalhe: string | null; cargaNumero: number | null }) {
  const cliente = colecao(banco, 'clientes').find((c) => c.id === pedido.clienteId)
  // Devolução pedida com a mercadoria na rua e ainda sem baixa: os itens dela também estão voltando agora.
  const voltando = colecao(banco, 'devolucoesVenda').filter((d) => d.status === 'solicitada' && !d.estoqueJaVoltou && (d.parteId ? d.parteId === pedido.id : d.pedidoId === pedido.id))
  const itens = itensQueSaem(banco, pedido).map((i) => ({ ...i }))
  for (const d of voltando) {
    d.estoqueJaVoltou = true
    for (const i of (d.itens as { itemId: string; quantidade: number }[] | undefined) ?? []) {
      const junto = itens.find((x) => x.id === i.itemId)
      const original = (pedido.itens as Record<string, unknown>[] | undefined)?.find((x) => x.id === i.itemId)
      if (junto) junto.quantidade = (Number(junto.quantidade) || 0) + (Number(i.quantidade) || 0)
      else if (original) itens.push({ ...original, quantidade: Number(i.quantidade) || 0 })
    }
  }
  for (const item of itens) {
    movimentar(banco, {
      item,
      quantidade: Number(item.quantidade) || 0,
      tipoMovimento: 'venda',
      origem: `Pedido de venda nº ${pedido.numero} (voltou da entrega)`,
      origemId: idDoPedidoDeVenda(pedido),
      parceiro: { nome: String(pedido.clienteNome ?? ''), documento: (cliente?.cnpj ?? cliente?.cpf ?? null) as string | null, id: (pedido.clienteId as string) ?? null },
      motivo: `Não foi entregue: ${tentativa.motivo}`,
      usuario,
    })
  }
  voltarParaExpedicao(banco, pedido, usuario)
  const agora = new Date().toISOString()
  const tentativas = (pedido.tentativasEntrega as unknown[] | undefined) ?? []
  pedido.tentativasEntrega = [...tentativas, { em: agora, por: String(usuario.nome ?? ''), entrega: pedido.entrega ?? null, agendamento: pedido.agendamento ?? null, ...tentativa }]
  pedido.estoqueBaixado = false
  delete pedido.saidaEstoque
  pedido.entrega = null
  pedido.agendamento = null
  pedido.status = 'separado'
  pedido.avisoLogistica = `Não foi entregue: ${tentativa.motivo}${tentativa.detalhe ? ` (${tentativa.detalhe})` : ''}. Combine outra data com o cliente.`
  pedido.updatedAt = agora
}
