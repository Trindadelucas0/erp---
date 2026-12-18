/**
 * Sugestão de compras na API local (regras em lib/sugestao-compras.ts):
 *
 *   POST /sugestao-compras/calcular   { filtros } → { itens, resumo, meses, diasUteis }
 *   POST /sugestao-compras/pedido     { fornecedorId, itens: [{ produtoId, quantidade }] }
 *                                      → cria o pedido de compra em rascunho
 */
import {
  FILTROS_PADRAO,
  calcularProduto,
  curvaAbc,
  diasUteisDoMes,
  mesAtual,
  ordenarItens,
  ultimosMesesFechados,
  validarFiltros,
  ORDENACOES_SUGESTAO,
  type CalculoProduto,
  type CurvaAbcd,
  type FiltrosSugestao,
} from '@/lib/sugestao-compras'
import { produtoDoItem, saldosDoProduto } from '@/lib/servidor/estoque'
import { colecao, novoId, proximoNumero, type Banco, type Registro } from '@/lib/servidor/banco-json'

export class ErroSugestao extends Error {
  constructor(mensagem: string, public status = 400) {
    super(mensagem)
  }
}

type Resposta = { corpo: unknown; status?: number }

const num = (v: unknown) => Number(String(v ?? '').replace(',', '.')) || 0
const numOuNull = (v: unknown) => (v === null || v === undefined || v === '' ? null : Number.isFinite(Number(v)) ? Number(v) : null)

/** Pedidos de compra que ainda vão chegar: só os aprovados ("enviado" ainda aguarda aprovação). */
const STATUS_A_RECEBER = new Set(['aprovado', 'parcial'])
/** Ainda não aprovados: descontam da sugestão (para não pedir duas vezes) e aparecem em coluna própria. */
const STATUS_EM_PEDIDO = new Set(['rascunho', 'enviado'])
/** Compras que valem como preço pago ao fornecedor. */
const STATUS_COM_PRECO = new Set(['aprovado', 'parcial', 'recebido'])

export type LinhaSugestao = CalculoProduto & {
  produtoId: string
  sku: string
  nome: string
  marca: string
  unidade: string
  fornecedorId: string | null
  fornecedorNome: string
  /** Código do produto no fornecedor principal. */
  codigoOriginal: string
  curva: CurvaAbcd
  vendasPorMes: Record<string, number>
  vendidoMesAtual: number
  disponivel: number
  aReceber: number
  /** Em pedido de compra ainda não aprovado (rascunho ou enviado). */
  emPedido: number
  estoqueMinimo: number | null
  estoqueMaximo: number | null
  diasEntrega: number
  origemDias: 'produto' | 'fornecedor' | 'tela'
  multiploCompra: number
  custo: number
  valorSugestao: number
  grupo: string
}

function normalizarFiltros(corpo: Record<string, unknown>): FiltrosSugestao {
  const f = { ...FILTROS_PADRAO, ...((corpo.filtros ?? corpo) as Partial<FiltrosSugestao>) }
  return {
    ...f,
    diasEntregaFornecedor: num(f.diasEntregaFornecedor),
    diasSeguranca: num(f.diasSeguranca),
    diasCicloCompra: num(f.diasCicloCompra),
    percentualCrescimento: num(f.percentualCrescimento),
    quantidadeMeses: Math.round(num(f.quantidadeMeses)),
    produtoIds: Array.isArray(f.produtoIds) ? f.produtoIds.map(String) : [],
    marcas: Array.isArray(f.marcas) ? f.marcas.map(String) : [],
    ordenacao: ORDENACOES_SUGESTAO.some((o) => o.valor === f.ordenacao) ? f.ordenacao : FILTROS_PADRAO.ordenacao,
    mesesManuais: Array.isArray(f.mesesManuais) ? f.mesesManuais.map(String).filter((m) => /^\d{4}-\d{2}$/.test(m)) : [],
  }
}

const mesDe = (data: unknown) => String(data ?? '').slice(0, 7)

/** Vendas líquidas (vendido − devolvido) e faturamento por produto e mês. */
function vendasPorProduto(banco: Banco) {
  const qtd = new Map<string, Record<string, number>>()
  const valor = new Map<string, Record<string, number>>()
  const somar = (mapa: Map<string, Record<string, number>>, id: string, mes: string, v: number) => {
    const porMes = mapa.get(id) ?? {}
    porMes[mes] = (porMes[mes] ?? 0) + v
    mapa.set(id, porMes)
  }
  for (const pedido of colecao(banco, 'pedidosVenda')) {
    if (pedido.status === 'cancelado') continue
    const mes = mesDe(pedido.data ?? pedido.createdAt)
    for (const item of (pedido.itens as Record<string, unknown>[] | undefined) ?? []) {
      const p = produtoDoItem(banco, item)
      if (!p) continue
      somar(qtd, String(p.id), mes, num(item.quantidade))
      somar(valor, String(p.id), mes, num(item.total) || num(item.quantidade) * num(item.precoUnitario))
    }
  }
  for (const d of colecao(banco, 'devolucoesVenda')) {
    if (d.status === 'cancelada') continue
    const mes = mesDe(d.data ?? d.createdAt)
    for (const item of (d.itens as Record<string, unknown>[] | undefined) ?? []) {
      const p = produtoDoItem(banco, { codigo: item.codigo })
      if (!p) continue
      somar(qtd, String(p.id), mes, -num(item.quantidade))
      somar(valor, String(p.id), mes, -num(item.total))
    }
  }
  return { qtd, valor }
}

/** Último preço unitário pago ao fornecedor pelo produto (pedido aprovado mais recente), ou null. */
export function ultimoPrecoDoFornecedor(banco: Banco, fornecedorId: unknown, produtoId: unknown): number | null {
  const quando = (p: Registro) => String(p.aprovadoEm ?? p.createdAt ?? '')
  const pedidos = colecao(banco, 'pedidosCompra')
    .filter((p) => p.fornecedorPessoaId === fornecedorId && STATUS_COM_PRECO.has(String(p.status)))
    .sort((a, b) => quando(b).localeCompare(quando(a)))
  for (const pc of pedidos) {
    const item = ((pc.itens as Record<string, unknown>[] | undefined) ?? []).find((i) => i.produtoId === produtoId && num(i.precoUnitario) > 0)
    if (item) return num(item.precoUnitario)
  }
  return null
}

/** Quantidade a receber por produto (pedidos de compra nos status dados). */
function aReceberPorProduto(banco: Banco, status: Set<string> = STATUS_A_RECEBER): Map<string, number> {
  const mapa = new Map<string, number>()
  for (const pc of colecao(banco, 'pedidosCompra')) {
    if (!status.has(String(pc.status))) continue
    for (const item of (pc.itens as Record<string, unknown>[] | undefined) ?? []) {
      const id = String(item.produtoId ?? '')
      if (!id) continue
      const falta = Math.max(0, num(item.quantidade) - num(item.qtdRecebida ?? item.quantidadeRecebida))
      mapa.set(id, (mapa.get(id) ?? 0) + falta)
    }
  }
  return mapa
}

export function calcularSugestao(banco: Banco, filtros: FiltrosSugestao, hoje = new Date()) {
  const problema = validarFiltros(filtros)
  if (problema) throw new ErroSugestao(problema)
  const diasUteis = diasUteisDoMes(hoje)
  const meses = filtros.selecaoMeses === 'manuais' ? [...filtros.mesesManuais].sort().reverse() : ultimosMesesFechados(hoje, filtros.quantidadeMeses)
  // Só meses fechados entram na média.
  const mesCorrente: string | null = null
  const periodo = new Set(meses)

  const vendas = vendasPorProduto(banco)
  const aReceber = aReceberPorProduto(banco)
  const emPedido = aReceberPorProduto(banco, STATUS_EM_PEDIDO)
  const fornecedores = colecao(banco, 'fornecedores')
  const nomeFornecedor = (id: unknown) => {
    const f = fornecedores.find((x) => x.id === id)
    return String(f?.nomeFantasia || f?.nome || '')
  }

  // Curva ABC pelo faturamento do período, entre todos os produtos.
  const faturamento: Record<string, number> = {}
  for (const [id, porMes] of vendas.valor) faturamento[id] = [...periodo].reduce((s, m) => s + (porMes[m] ?? 0), 0)
  const curva = curvaAbc(faturamento)

  const itens: LinhaSugestao[] = []
  for (const p of colecao(banco, 'produtos')) {
    const id = String(p.id)
    const marca = String(p.marca ?? '')
    const fornecedoresDoProduto = (p.fornecedores as Record<string, unknown>[] | undefined) ?? []
    const principal = fornecedoresDoProduto[0]
    // Filtros de cadastro
    if (filtros.somenteAtivos && p.ativo === false) continue
    // Bloqueado para compra nunca entra na sugestão.
    if (p.bloqueadoCompra === true) continue
    if (filtros.produtoIds.length && filtros.produtoIds.includes(id) === filtros.omitirProdutos) continue
    if (filtros.marcas.length && filtros.marcas.includes(marca) === filtros.omitirMarcas) continue
    const estoqueMinimo = numOuNull(p.estoqueMinimo)
    const estoqueMaximo = numOuNull(p.estoqueMaximo)
    if (filtros.somenteComMinimo && estoqueMinimo == null) continue

    // Dias de entrega: cadastro do produto → do fornecedor → da tela.
    const fornecedor = fornecedores.find((f) => f.id === principal?.fornecedorPessoaId)
    let diasEntrega = filtros.diasEntregaFornecedor
    let origemDias: LinhaSugestao['origemDias'] = 'tela'
    if (filtros.usarDiasDoCadastro) {
      const doProduto = numOuNull(p.prazoReposicaoDias)
      const doFornecedor = numOuNull(fornecedor?.prazoEntregaDias)
      if (doProduto != null && doProduto > 0) [diasEntrega, origemDias] = [doProduto, 'produto']
      else if (doFornecedor != null && doFornecedor > 0) [diasEntrega, origemDias] = [doFornecedor, 'fornecedor']
    }
    const multiploCompra = Math.max(1, num(p.multiploCompra) || num(principal?.fatorConversao) || 1)
    const vendasPorMes = vendas.qtd.get(id) ?? {}
    const disponivel = saldosDoProduto(banco, id).qtdDisponivel
    const calculo = calcularProduto(
      {
        vendasPorMes,
        disponivel,
        // O que já está em pedido (rascunho ou aguardando aprovação) também desconta:
        // calcular de novo não sugere a mesma compra outra vez.
        aReceber: (aReceber.get(id) ?? 0) + (emPedido.get(id) ?? 0),
        estoqueMinimo,
        estoqueMaximo,
        diasEntrega,
        multiploCompra,
        permiteFracionado: p.permiteVendaFracionada === true,
      },
      filtros,
      meses,
      diasUteis,
      mesCorrente
    )
    if (filtros.somenteComVendas && ![...periodo].some((m) => (vendasPorMes[m] ?? 0) > 0)) continue
    if (filtros.somenteComSugestao && calculo.sugestao <= 0) continue

    const custo = num(p.precoCusto)
    const fornecedorNome = principal ? String(principal.fornecedorNome ?? '') || nomeFornecedor(principal.fornecedorPessoaId) : ''
    itens.push({
      ...calculo,
      produtoId: id,
      sku: String(p.sku ?? ''),
      nome: String(p.nomeVenda ?? ''),
      marca,
      unidade: String(p.unidade ?? 'UN'),
      fornecedorId: principal ? String(principal.fornecedorPessoaId) : null,
      fornecedorNome,
      codigoOriginal: String(principal?.codigoFornecedor ?? ''),
      curva: curva[id] ?? 'D',
      vendasPorMes: Object.fromEntries(meses.map((m) => [m, Math.round((vendasPorMes[m] ?? 0) * 1000) / 1000])),
      vendidoMesAtual: vendasPorMes[mesAtual(hoje)] ?? 0,
      disponivel,
      aReceber: aReceber.get(id) ?? 0,
      emPedido: emPedido.get(id) ?? 0,
      estoqueMinimo,
      estoqueMaximo,
      diasEntrega,
      origemDias,
      multiploCompra,
      custo,
      valorSugestao: Math.round(calculo.sugestao * custo * 100) / 100,
      grupo: filtros.agrupador === 'marca' ? marca || 'Sem marca' : filtros.agrupador === 'fornecedor' ? fornecedorNome || 'Sem fornecedor' : '',
    })
  }
  // Ordem: grupo do agrupador e, dentro dele, a ordenação escolhida.
  const ordenados = ordenarItens(itens, filtros.ordenacao)
  const comSugestao = ordenados.filter((i) => i.sugestao > 0)
  return {
    itens: ordenados,
    meses,
    mesCorrente,
    diasUteis,
    resumo: {
      produtos: itens.length,
      comSugestao: comSugestao.length,
      valorTotal: Math.round(comSugestao.reduce((s, i) => s + i.valorSugestao, 0) * 100) / 100,
      emRuptura: itens.filter((i) => i.ruptura).length,
      curvaAComSugestao: comSugestao.filter((i) => i.curva === 'A').length,
    },
  }
}

/** Pedido de compra em rascunho com os itens escolhidos da sugestão. */
function gerarPedido(banco: Banco, corpo: Record<string, unknown>, usuario: Registro) {
  const fornecedor = colecao(banco, 'fornecedores').find((f) => f.id === corpo.fornecedorId)
  if (!fornecedor) throw new ErroSugestao('Escolha o fornecedor para gerar o pedido de compra.')
  const pedidos = Array.isArray(corpo.itens) ? (corpo.itens as { produtoId?: unknown; quantidade?: unknown }[]) : []
  const itens: Record<string, unknown>[] = []
  let comUltimoPreco = 0
  for (const pedido of pedidos) {
    const quantidade = num(pedido.quantidade)
    if (quantidade <= 0) continue
    const p = colecao(banco, 'produtos').find((x) => x.id === pedido.produtoId)
    if (!p) throw new ErroSugestao('Algum produto da sugestão não existe mais. Calcule de novo.', 404)
    if (p.bloqueadoCompra === true) throw new ErroSugestao(`${p.nomeVenda} está bloqueado para compra.`, 409)
    const doFornecedor = ((p.fornecedores as Record<string, unknown>[] | undefined) ?? []).find((f) => f.fornecedorPessoaId === fornecedor.id)
    // Preço: o último pago a este fornecedor; sem histórico com ele, o custo médio do produto.
    const ultimo = ultimoPrecoDoFornecedor(banco, fornecedor.id, p.id)
    const preco = ultimo ?? num(p.precoCusto)
    if (ultimo != null) comUltimoPreco++
    const total = Math.round(quantidade * preco * 100) / 100
    itens.push({
      id: novoId(),
      produtoId: p.id,
      produtoNome: p.nomeCompra || p.nomeVenda,
      produtoSku: p.sku,
      produtoMarca: p.marca ?? '',
      codigoOriginal: doFornecedor?.codigoFornecedor ?? '',
      quantidade: String(quantidade),
      unidade: p.unidade ?? 'UN',
      precoUnitario: String(preco),
      percentualDesconto: '0',
      valorDesconto: '0',
      outrasDespesas: '0',
      previsaoEntrega: null,
      origemPreco: ultimo != null ? 'historico' : 'estoque',
      total,
      totalLiquido: total,
    })
  }
  if (!itens.length) throw new ErroSugestao('Selecione pelo menos um item com quantidade para comprar.')
  const lista = colecao(banco, 'pedidosCompra')
  const numero = proximoNumero(banco, 'pedidosCompra', lista)
  const totalPedido = Math.round(itens.reduce((s, i) => s + Number(i.total), 0) * 100) / 100
  const agora = new Date().toISOString()
  const novo: Registro = {
    id: novoId(),
    numero,
    fornecedorPessoaId: fornecedor.id,
    fornecedorNome: fornecedor.nomeFantasia || fornecedor.nome,
    transportadoraPessoaId: null,
    transportadoraNome: null,
    modalidadeTransporte: String(fornecedor.modalidadeTransportePadrao ?? '9'),
    condicaoPagamento: '',
    status: 'rascunho',
    motivoCancelamento: null,
    descricao: 'Gerado pela sugestão de compras',
    observacoes: `Sugestão de compras de ${new Date().toLocaleDateString('pt-BR')} por ${usuario.nome ?? ''}.`,
    creditoFornecedorId: null,
    creditoAplicado: null,
    totalPedido,
    totalLiquido: totalPedido,
    itens,
    prazos: [],
    anexos: [],
    createdAt: agora,
    updatedAt: agora,
  }
  lista.push(novo)
  return {
    pedido: {
      id: novo.id,
      numero,
      itens: itens.length,
      total: totalPedido,
      fornecedor: novo.fornecedorNome,
      // De onde veio o preço de cada item (a tela avisa para conferir os de custo médio).
      itensComUltimoPreco: comUltimoPreco,
      itensComCustoMedio: itens.length - comUltimoPreco,
    },
  }
}

export function tratarSugestaoCompras(banco: Banco, metodo: string, segmentos: string[], corpo: Record<string, unknown>, usuario: Registro): Resposta {
  const acao = segmentos[1]
  if (metodo === 'POST' && acao === 'calcular') return { corpo: calcularSugestao(banco, normalizarFiltros(corpo)) }
  if (metodo === 'POST' && acao === 'pedido') return { corpo: gerarPedido(banco, corpo, usuario), status: 201 }
  throw new ErroSugestao('Rota da sugestão de compras não encontrada.', 404)
}
