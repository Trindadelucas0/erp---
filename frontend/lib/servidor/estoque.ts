/**
 * Estoque na API local: todo movimento passa por aqui e fica no extrato (kardex).
 *
 *  - Venda: fechar o pedido reserva o disponível; o físico só baixa quando a mercadoria
 *    sai (entregue ao cliente no balcão ou saiu para entrega).
 *  - Devolução de venda: entrada do que voltou.
 *  - Sem saldo, a venda é recusada — a não ser que o produto permita estoque negativo
 *    ou não controle estoque.
 *  - Reservado = vendido (pedido criado) que ainda não saiu do estoque, mais o que está em
 *    orçamento com Pix ou link de cartão na mão do cliente (em aberto ou já pago, ainda sem pedido).
 *    Cancelou ou venceu o Pix/link, a reserva some sozinha.
 */
import { colecao, novoId, type Banco, type Registro } from '@/lib/servidor/banco-json'
import { idDoPedidoDeVenda, pedidosDaLogistica } from '@/lib/servidor/partes-pedido'
import { areaForaDaVenda, areasEspeciais, bloqueadoEmAreas, comProblemaAGuardar } from '@/lib/servidor/caminho-wms'
import { ehEncomenda, normalizarCodigo } from '@/lib/logistica'

export type TipoMovimento = 'venda' | 'devolucao_venda' | 'ajuste' | 'compra'

const ROTULO_TIPO: Record<TipoMovimento, string> = {
  compra: 'Compra (recebimento)',
  venda: 'Venda',
  devolucao_venda: 'Devolução de venda',
  ajuste: 'Ajuste',
}

export type MovimentoEstoque = {
  id: string
  data: string
  produtoId: string
  tipoMovimento: TipoMovimento
  /** Positivo = entrada; negativo = saída. */
  quantidade: number
  saldo: number
  precoCusto: number | null
  origem: string
  origemId: string | null
  parceiroNome: string | null
  parceiroDocumento: string | null
  pessoaId: string | null
  motivo: string | null
  usuarioId: string | null
  usuarioNome: string | null
}

const arredQtd = (v: number) => Math.round(v * 1000) / 1000

/**
 * Produto de um item (de venda, compra, devolução...): vale o vínculo gravado (id). O código só entra
 * quando o vínculo falta — dois produtos podem ter o mesmo código, e aí o código levaria o estoque e
 * o preço de um para o outro. Código repetido sem vínculo: fica com o produto ativo.
 */
export function acharProdutoDoItem(produtos: Registro[], item: Registro | { produtoId?: unknown; codigo?: unknown }): Registro | undefined {
  const peloId = item.produtoId ? produtos.find((p) => p.id === item.produtoId) : undefined
  if (peloId || !item.codigo) return peloId
  return produtos.find((p) => p.sku === item.codigo && p.ativo !== false) ?? produtos.find((p) => p.sku === item.codigo)
}

export function produtoDoItem(banco: Banco, item: { produtoId?: unknown; codigo?: unknown }): Registro | undefined {
  return acharProdutoDoItem(colecao(banco, 'produtos'), item)
}

const controla = (p: Registro) => p.controlaEstoque !== false

/**
 * Itens sem saldo suficiente (texto para a tela); lista vazia = pode.
 * Físico (padrão): o que está na prateleira — vale para a mercadoria sair.
 * Disponível: físico − reservado por outros pedidos — vale para vender (fechar o pedido).
 */
export function faltaDeEstoque(
  banco: Banco,
  itens: { produtoId?: unknown; codigo?: unknown; descricao?: unknown; quantidade?: unknown }[],
  opcoes: { disponivel?: boolean; ignorarPedidoId?: string; ignorarOrcamentoId?: string } = {}
): string[] {
  const pedido = new Map<string, number>()
  for (const i of itens) {
    const p = produtoDoItem(banco, i)
    if (!p || !controla(p) || p.permiteEstoqueNegativo === true) continue
    pedido.set(p.id, (pedido.get(p.id) ?? 0) + (Number(i.quantidade) || 0))
  }
  const faltas: string[] = []
  for (const [id, qtd] of pedido) {
    const p = colecao(banco, 'produtos').find((x) => x.id === id)!
    const fisico = Number(p.estoque) || 0
    // Disponível para vender: sem o reservado e sem o que está parado em avaria ou quarentena.
    const saldo = opcoes.disponivel ? arredQtd(fisico - reservado(banco, id, opcoes.ignorarPedidoId, opcoes.ignorarOrcamentoId) - bloqueadoEmAreas(banco, id)) : fisico
    if (qtd > saldo + 1e-9) {
      faltas.push(
        `${p.nomeVenda ?? p.sku}: precisa de ${qtd.toLocaleString('pt-BR')}, há ${saldo.toLocaleString('pt-BR')} ${opcoes.disponivel ? 'disponível (descontado o reservado)' : 'em estoque'}`
      )
    }
  }
  return faltas
}

export function movimentar(
  banco: Banco,
  mov: {
    item: { produtoId?: unknown; codigo?: unknown }
    quantidade: number
    tipoMovimento: TipoMovimento
    origem: string
    origemId?: string | null
    parceiro?: { nome?: string | null; documento?: string | null; id?: string | null }
    motivo?: string | null
    usuario?: Registro | null
  }
): MovimentoEstoque | null {
  const p = produtoDoItem(banco, mov.item)
  if (!p || !mov.quantidade) return null
  const anterior = Number(p.estoque) || 0
  const saldo = controla(p) ? arredQtd(anterior + mov.quantidade) : anterior
  if (controla(p)) {
    p.estoque = saldo
    p.updatedAt = new Date().toISOString()
  }
  const registro: MovimentoEstoque = {
    id: novoId(),
    data: new Date().toISOString(),
    produtoId: p.id,
    tipoMovimento: mov.tipoMovimento,
    quantidade: arredQtd(mov.quantidade),
    saldo,
    precoCusto: p.precoCusto != null ? Number(p.precoCusto) : null,
    origem: mov.origem,
    origemId: mov.origemId ?? null,
    parceiroNome: mov.parceiro?.nome ?? null,
    parceiroDocumento: mov.parceiro?.documento ?? null,
    pessoaId: mov.parceiro?.id ?? null,
    motivo: mov.motivo ?? null,
    usuarioId: (mov.usuario?.id as string) ?? null,
    usuarioNome: (mov.usuario?.nome as string) ?? null,
  }
  colecao(banco, 'movimentosEstoque').push(registro as unknown as Registro)
  return registro
}

/**
 * Itens do pedido que de fato saem: vendido − já devolvido (devolução antes da saída
 * diminui o que sai do estoque e o que vai na nota).
 */
export function itensQueSaem(banco: Banco, pedido: Registro): Record<string, unknown>[] {
  const devolvido = new Map<string, number>()
  for (const d of colecao(banco, 'devolucoesVenda')) {
    // A devolução é do pedido de venda; a parte (pedido dividido) acha os seus itens pelo id do item.
    if (d.pedidoId !== idDoPedidoDeVenda(pedido) || d.status === 'cancelada') continue
    for (const i of (d.itens as { itemId: string; quantidade: number }[] | undefined) ?? []) {
      devolvido.set(i.itemId, (devolvido.get(i.itemId) ?? 0) + (Number(i.quantidade) || 0))
    }
  }
  return ((pedido.itens as Record<string, unknown>[] | undefined) ?? [])
    .map((item) => {
      const vendida = Number(item.quantidade) || 0
      const sai = arredQtd(Math.max(0, vendida - (devolvido.get(String(item.id)) ?? 0)))
      if (sai === vendida) return item
      const total = Number(item.total) || 0
      return { ...item, quantidade: sai, total: vendida ? Math.round((total * sai * 100) / vendida) / 100 : 0 }
    })
    .filter((item) => (Number(item.quantidade) || 0) > 0)
}

/** Baixa (saída) dos itens de um pedido de venda (descontando o que já foi devolvido). */
export function baixarPedido(banco: Banco, pedido: Registro, usuario: Registro | null) {
  const cliente = colecao(banco, 'clientes').find((c) => c.id === pedido.clienteId)
  for (const item of itensQueSaem(banco, pedido)) {
    movimentar(banco, {
      item,
      quantidade: -(Number(item.quantidade) || 0),
      tipoMovimento: 'venda',
      origem: `Pedido de venda nº ${pedido.numero}`,
      origemId: idDoPedidoDeVenda(pedido),
      parceiro: { nome: String(pedido.clienteNome ?? ''), documento: (cliente?.cnpj ?? cliente?.cpf ?? null) as string | null, id: (pedido.clienteId as string) ?? null },
      usuario,
    })
  }
  pedido.estoqueBaixado = true
}

/** Pix ou link de cartão que o cliente ainda pode pagar, ou que já pagou e ainda não virou venda. */
function cobrancaSegura(c: Registro, agora: number): boolean {
  if (c.usadaEm) return false
  if (c.situacao === 'paga') return true
  // A mesma folga de 1 minuto do Pix: o cliente pode pagar no último instante.
  return c.situacao === 'ativa' && new Date(String(c.expiraEm)).getTime() + 60_000 > agora
}


/**
 * Itens do orçamento sem estoque disponível para vender agora (lista vazia = pode).
 * Item por encomenda não precisa de saldo; a reserva do próprio orçamento (Pix/link dele) não conta contra ele.
 */
export function faltaDeEstoqueDoOrcamento(banco: Banco, orcamento: Registro): string[] {
  return faltaDeEstoque(banco, itensQueExigemEstoque(orcamento), { disponivel: true, ignorarOrcamentoId: String(orcamento.id) })
}

/**
 * Itens do orçamento que precisam de estoque agora: todos, menos os "Por encomenda" (o tipo
 * de entrega é por item; item sem tipo próprio segue o do orçamento).
 */
export function itensQueExigemEstoque(orcamento: Registro): Record<string, unknown>[] {
  const itens = (orcamento.itens as Record<string, unknown>[] | undefined) ?? []
  return itens.filter((item) => !ehEncomenda(item.tipoEntrega || orcamento.prazoEntrega))
}

/**
 * Quantidade vendida que ainda não saiu (pedidos sem baixa de estoque), mais a dos orçamentos
 * em aberto com Pix ou link de cartão na mão do cliente.
 */
function reservado(banco: Banco, produtoId: string, ignorarPedidoId?: string, ignorarOrcamentoId?: string): number {
  let total = 0
  for (const pedido of pedidosDaLogistica(banco)) {
    if (pedido.estoqueBaixado || pedido.status === 'cancelado' || idDoPedidoDeVenda(pedido) === ignorarPedidoId || pedido.id === ignorarPedidoId) continue
    for (const item of itensQueSaem(banco, pedido)) {
      if (produtoDoItem(banco, item)?.id === produtoId) total += Number(item.quantidade) || 0
    }
  }
  // Orçamentos com Pix ou link segurando o estoque (uma passada só nas cobranças).
  const agora = Date.now()
  const seguram = new Set<string>()
  for (const c of colecao(banco, 'pixCobrancas')) if (cobrancaSegura(c, agora)) seguram.add(String(c.orcamentoId))
  for (const l of colecao(banco, 'linksCartao')) if (cobrancaSegura(l, agora)) seguram.add(String(l.orcamentoId))
  if (ignorarOrcamentoId) seguram.delete(ignorarOrcamentoId)
  if (seguram.size) {
    for (const o of colecao(banco, 'orcamentos')) {
      // Orçamento que já virou pedido não entra: a reserva dele é a do pedido, contada acima.
      if (!seguram.has(String(o.id)) || (o.status ?? 'em_aberto') !== 'em_aberto') continue
      for (const item of itensQueExigemEstoque(o)) {
        if (produtoDoItem(banco, item)?.id === produtoId) total += Number(item.quantidade) || 0
      }
    }
  }
  return arredQtd(total)
}

export function saldosDoProduto(banco: Banco, produtoId: string) {
  const p = colecao(banco, 'produtos').find((x) => x.id === produtoId)
  const fisico = Number(p?.estoque) || 0
  const qtdReservada = reservado(banco, produtoId)
  const qtdBloqueada = bloqueadoEmAreas(banco, produtoId)
  return { qtdFisica: fisico, qtdReservada, qtdBloqueada, qtdFiscal: fisico, qtdDisponivel: arredQtd(fisico - qtdReservada - qtdBloqueada) }
}

/**
 * Disponível (físico − reservado − avaria/quarentena) de vários produtos numa passada só.
 * Mesma conta de saldosDoProduto, para listas (busca de produto do orçamento).
 */
export function disponiveisDosProdutos(banco: Banco, produtoIds: Iterable<string>): Map<string, number> {
  const alvo = new Set(produtoIds)
  const fora = new Map<string, number>()
  const somar = (id: unknown, quantidade: unknown) => {
    const chave = String(id ?? '')
    if (alvo.has(chave)) fora.set(chave, (fora.get(chave) ?? 0) + (Number(quantidade) || 0))
  }
  if (alvo.size) {
    for (const pedido of pedidosDaLogistica(banco)) {
      if (pedido.estoqueBaixado || pedido.status === 'cancelado') continue
      for (const item of itensQueSaem(banco, pedido)) somar(produtoDoItem(banco, item)?.id, item.quantidade)
    }
    const agora = Date.now()
    const seguram = new Set<string>()
    for (const c of colecao(banco, 'pixCobrancas')) if (cobrancaSegura(c, agora)) seguram.add(String(c.orcamentoId))
    for (const l of colecao(banco, 'linksCartao')) if (cobrancaSegura(l, agora)) seguram.add(String(l.orcamentoId))
    if (seguram.size) {
      for (const o of colecao(banco, 'orcamentos')) {
        if (!seguram.has(String(o.id)) || (o.status ?? 'em_aberto') !== 'em_aberto') continue
        for (const item of itensQueExigemEstoque(o)) somar(produtoDoItem(banco, item)?.id, item.quantidade)
      }
    }
    const areas = areasEspeciais(banco)
    if (areas.size) {
      for (const s of colecao(banco, 'saldosEndereco')) {
        if (areaForaDaVenda(areas.get(normalizarCodigo(s.endereco)))) somar(s.produtoId, s.quantidade)
      }
    }
    for (const [id, quantidade] of comProblemaAGuardar(banco)) somar(id, quantidade)
  }
  const disponiveis = new Map<string, number>()
  for (const p of colecao(banco, 'produtos')) {
    const id = String(p.id)
    if (alvo.has(id)) disponiveis.set(id, arredQtd((Number(p.estoque) || 0) - (fora.get(id) ?? 0)))
  }
  return disponiveis
}

/** Extrato (kardex) no formato que a tela espera. */
export function kardex(banco: Banco, params: URLSearchParams) {
  const produtoId = params.get('produtoId') ?? ''
  const p = colecao(banco, 'produtos').find((x) => x.id === produtoId)
  if (!p) return null
  const de = params.get('de') || '0000-01-01'
  const ate = params.get('ate') || '9999-12-31'
  const todos = (colecao(banco, 'movimentosEstoque') as unknown as MovimentoEstoque[])
    .filter((m) => m.produtoId === produtoId)
    .sort((a, b) => a.data.localeCompare(b.data))
  const dia = (iso: string) => {
    const d = new Date(iso)
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  }
  const antes = todos.filter((m) => dia(m.data) < de)
  const noPeriodo = todos.filter((m) => dia(m.data) >= de && dia(m.data) <= ate)
  // Nada até o fim do período: o saldo era o de antes do primeiro movimento seguinte, não o de hoje.
  const depois = todos.find((m) => dia(m.data) > ate)
  const saldoFinal = noPeriodo.length
    ? noPeriodo[noPeriodo.length - 1].saldo
    : antes.length
      ? antes[antes.length - 1].saldo
      : depois
        ? arredQtd(depois.saldo - depois.quantidade)
        : Number(p.estoque) || 0
  const saldoInicial = noPeriodo.length ? arredQtd(noPeriodo[0].saldo - noPeriodo[0].quantidade) : saldoFinal
  const linhas = noPeriodo.map((m) => ({
    id: m.id,
    data: m.data,
    tipo: m.quantidade >= 0 ? 'entrada' : 'saida',
    tipoMovimento: m.tipoMovimento,
    movimento: ROTULO_TIPO[m.tipoMovimento] ?? m.tipoMovimento,
    ocorrencia: m.origem,
    parceiroNome: m.parceiroNome,
    parceiroDocumento: m.parceiroDocumento,
    motivo: m.motivo,
    qtdEntrada: m.quantidade > 0 ? m.quantidade : null,
    qtdSaida: m.quantidade < 0 ? -m.quantidade : null,
    saldo: m.saldo,
    precoCusto: m.precoCusto,
    unidade: String(p.unidade ?? 'UN'),
    dimensao: 'fisico',
    origem: m.origem,
    origemId: m.origemId,
    observacao: null,
    usuarioId: m.usuarioId,
    usuarioNome: m.usuarioNome,
    pessoaId: m.pessoaId,
  }))
  const resumo = new Map<string, { entradas: number; saidas: number }>()
  for (const m of noPeriodo) {
    const r = resumo.get(m.tipoMovimento) ?? { entradas: 0, saidas: 0 }
    if (m.quantidade > 0) r.entradas += m.quantidade
    else r.saidas -= m.quantidade
    resumo.set(m.tipoMovimento, r)
  }
  return {
    produto: {
      id: p.id,
      sku: p.sku ?? null,
      nomeVenda: p.nomeVenda ?? '',
      nomeCompra: p.nomeCompra ?? null,
      marca: p.marca ?? '',
      unidade: p.unidade ?? 'UN',
      codigoBarras: p.codigoBarras ?? null,
      ncm: p.ncm ?? null,
      codigoOrigem: p.codigoOrigem ?? null,
      multiploVenda: Number(p.multiploVenda) || 1,
      precoCusto: p.precoCusto ?? null,
      controlaEstoque: p.controlaEstoque !== false,
      permiteEstoqueNegativo: p.permiteEstoqueNegativo === true,
      bloqueadoVenda: p.bloqueadoVenda === true,
      ativo: p.ativo !== false,
      enderecosEstoque: [],
    },
    fornecedores: [],
    tipoEstoque: (params.get('tipoEstoque') as 'disponivel' | 'fisico' | 'fiscal') || 'fisico',
    periodo: { de, ate },
    saldos: saldosDoProduto(banco, p.id),
    bloqueioAtivo: null,
    saldoInicial,
    saldoFinal,
    totais: {
      entrada: arredQtd(noPeriodo.filter((m) => m.quantidade > 0).reduce((s, m) => s + m.quantidade, 0)),
      saida: arredQtd(noPeriodo.filter((m) => m.quantidade < 0).reduce((s, m) => s - m.quantidade, 0)),
    },
    linhas,
    resumoPorTipo: [...resumo.entries()].map(([tipoMovimento, r]) => ({
      tipoMovimento,
      tipoRotulo: ROTULO_TIPO[tipoMovimento as TipoMovimento] ?? tipoMovimento,
      entradas: arredQtd(r.entradas),
      saidas: arredQtd(r.saidas),
      saldo: arredQtd(r.entradas - r.saidas),
    })),
  }
}
