/**
 * Sugestão de compras na API local (regras em lib/sugestao-compras.ts):
 *
 *   POST /sugestao-compras/calcular   { filtros } → { itens, resumo, meses, diasUteis }
 *   POST /sugestao-compras/pedido     { fornecedorId, itens: [{ produtoId, quantidade }] }
 *                                      → cria o pedido de compra em rascunho
 */
import { mesBrasilia } from '@/lib/data-brasilia'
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
import { DESCRICAO_PEDIDO_DA_SUGESTAO, fatorDaLinha, unidadesPorEmbalagem, vinculoDoFornecedor } from '@/lib/embalagem-compra'
import { disponiveisDosProdutos, produtoDoItem } from '@/lib/servidor/estoque'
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
  permiteFracionado: boolean
  /** Preço usado na conta: o último pago ao fornecedor principal; sem histórico, o custo médio. */
  custo: number
  /** Custo médio do cadastro: preço de quem não tem compra anterior do produto. */
  custoMedio: number
  origemPreco: 'historico' | 'estoque'
  valorSugestao: number
  grupo: string
  /** Fornecedores do cadastro do produto (o principal primeiro), com prazo e último preço pago. */
  fornecedores: { id: string; nome: string; diasEntrega: number | null; ultimoPreco: number | null }[]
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
    fornecedorIds: Array.isArray(f.fornecedorIds) ? f.fornecedorIds.map(String) : [],
    produtoIds: Array.isArray(f.produtoIds) ? f.produtoIds.map(String) : [],
    marcas: Array.isArray(f.marcas) ? f.marcas.map(String) : [],
    ordenacao: ORDENACOES_SUGESTAO.some((o) => o.valor === f.ordenacao) ? f.ordenacao : FILTROS_PADRAO.ordenacao,
    mesesManuais: Array.isArray(f.mesesManuais) ? f.mesesManuais.map(String).filter((m) => /^\d{4}-\d{2}$/.test(m)) : [],
  }
}

const mesDe = mesBrasilia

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

const arred4 = (v: number) => Math.round(v * 10000) / 10000

/** Unidades de estoque em cada unidade da linha (o pedido é em caixas; a sugestão, em unidades). */
function fatorDoItem(produtos: Map<string, Registro>, pedido: Registro, item: Record<string, unknown>): number {
  return fatorDaLinha(item, produtos.get(String(item.produtoId ?? '')), pedido.fornecedorPessoaId, pedido.descricao)
}
const produtosPorId = (banco: Banco) => new Map(colecao(banco, 'produtos').map((p) => [String(p.id), p]))

/** Último preço pago ao fornecedor por unidade de estoque (pedido aprovado mais recente), ou null. */
export function ultimoPrecoDoFornecedor(banco: Banco, fornecedorId: unknown, produtoId: unknown): number | null {
  const quando = (p: Registro) => String(p.aprovadoEm ?? p.createdAt ?? '')
  const pedidos = colecao(banco, 'pedidosCompra')
    .filter((p) => p.fornecedorPessoaId === fornecedorId && STATUS_COM_PRECO.has(String(p.status)))
    .sort((a, b) => quando(b).localeCompare(quando(a)))
  const produtos = produtosPorId(banco)
  for (const pc of pedidos) {
    const item = ((pc.itens as Record<string, unknown>[] | undefined) ?? []).find((i) => i.produtoId === produtoId && num(i.precoUnitario) > 0)
    if (item) return arred4(num(item.precoUnitario) / fatorDoItem(produtos, pc, item))
  }
  return null
}

/** Unidades de estoque a receber por produto (pedidos de compra nos status dados). */
function aReceberPorProduto(banco: Banco, status: Set<string> = STATUS_A_RECEBER): Map<string, number> {
  const mapa = new Map<string, number>()
  const produtos = produtosPorId(banco)
  for (const pc of colecao(banco, 'pedidosCompra')) {
    if (!status.has(String(pc.status))) continue
    for (const item of (pc.itens as Record<string, unknown>[] | undefined) ?? []) {
      const id = String(item.produtoId ?? '')
      if (!id) continue
      const falta = Math.max(0, num(item.quantidade) - num(item.qtdRecebida ?? item.quantidadeRecebida))
      mapa.set(id, Math.round(((mapa.get(id) ?? 0) + falta * fatorDoItem(produtos, pc, item)) * 1000) / 1000)
    }
  }
  return mapa
}

/** Último preço por unidade de estoque, por fornecedor e produto, numa passada só (chave "fornecedor|produto"). */
function ultimosPrecos(banco: Banco): Map<string, number> {
  const quando = (p: Registro) => String(p.aprovadoEm ?? p.createdAt ?? '')
  const mapa = new Map<string, number>()
  const produtos = produtosPorId(banco)
  const pedidos = colecao(banco, 'pedidosCompra')
    .filter((p) => STATUS_COM_PRECO.has(String(p.status)))
    .sort((a, b) => quando(b).localeCompare(quando(a)))
  for (const pc of pedidos) {
    for (const item of (pc.itens as Record<string, unknown>[] | undefined) ?? []) {
      const chave = `${pc.fornecedorPessoaId}|${item.produtoId}`
      if (!mapa.has(chave) && num(item.precoUnitario) > 0) mapa.set(chave, arred4(num(item.precoUnitario) / fatorDoItem(produtos, pc, item)))
    }
  }
  return mapa
}

/**
 * `paraSimular`: a tela recalcula ciclo e crescimento sem nova consulta, então precisa também
 * dos produtos que hoje não têm sugestão ("somente com sugestão" vira filtro da tela). Só fica
 * de fora o que não tem o que mostrar: sem venda no período, sem estoque e sem sugestão.
 */
export function calcularSugestao(banco: Banco, filtros: FiltrosSugestao, hoje = new Date(), paraSimular = false) {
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
  const fornecedorPorId = new Map(colecao(banco, 'fornecedores').map((f) => [String(f.id), f]))
  const nomeFornecedor = (id: unknown) => {
    const f = fornecedorPorId.get(String(id))
    return String(f?.nomeFantasia || f?.nome || '')
  }
  const precos = ultimosPrecos(banco)
  const disponiveis = disponiveisDosProdutos(banco, colecao(banco, 'produtos').map((p) => String(p.id)))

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
    if (filtros.fornecedorIds.length && !filtros.fornecedorIds.includes(principal?.fornecedorPessoaId ? String(principal.fornecedorPessoaId) : 'sem')) continue
    const estoqueMinimo = numOuNull(p.estoqueMinimo)
    const estoqueMaximo = numOuNull(p.estoqueMaximo)
    if (filtros.somenteComMinimo && estoqueMinimo == null) continue

    // Dias de entrega: cadastro do produto → do fornecedor → da tela.
    const fornecedor = fornecedorPorId.get(String(principal?.fornecedorPessoaId ?? ''))
    let diasEntrega = filtros.diasEntregaFornecedor
    let origemDias: LinhaSugestao['origemDias'] = 'tela'
    if (filtros.usarDiasDoCadastro) {
      const doProduto = numOuNull(p.prazoReposicaoDias)
      const doFornecedor = numOuNull(fornecedor?.prazoEntregaDias)
      if (doProduto != null && doProduto > 0) [diasEntrega, origemDias] = [doProduto, 'produto']
      else if (doFornecedor != null && doFornecedor > 0) [diasEntrega, origemDias] = [doFornecedor, 'fornecedor']
    }
    // Arredonda para fechar a embalagem do fornecedor (caixa com 12, vendida de 2 em 2 = 24 unidades).
    const multiploCompra = Math.max(1, num(p.multiploCompra) || unidadesPorEmbalagem(p, principal?.fornecedorPessoaId) * (num(principal?.multiploEntrada) || 1))
    const vendasPorMes = vendas.qtd.get(id) ?? {}
    const disponivel = disponiveis.get(id) ?? 0
    const permiteFracionado = p.permiteVendaFracionada === true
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
        permiteFracionado,
      },
      filtros,
      meses,
      diasUteis,
      mesCorrente
    )
    if (filtros.somenteComVendas && ![...periodo].some((m) => (vendasPorMes[m] ?? 0) > 0)) continue
    if (paraSimular) {
      if (calculo.sugestao <= 0 && calculo.mediaMensal <= 0 && disponivel <= 0) continue
    } else if (filtros.somenteComSugestao && calculo.sugestao <= 0) continue

    // Mesmo preço que o pedido vai usar: o último pago ao fornecedor principal; sem histórico, o custo médio.
    const ultimoPago = principal ? precos.get(`${principal.fornecedorPessoaId}|${id}`) : undefined
    const custo = ultimoPago ?? num(p.precoCusto)
    const fornecedorNome = principal ? String(principal.fornecedorNome ?? '') || nomeFornecedor(principal.fornecedorPessoaId) : ''
    const fornecedoresDaLinha = fornecedoresDoProduto
      .filter((f) => f.fornecedorPessoaId && fornecedorPorId.get(String(f.fornecedorPessoaId))?.ativo !== false)
      .map((f) => {
        const cadastro = fornecedorPorId.get(String(f.fornecedorPessoaId))
        const prazo = numOuNull(cadastro?.prazoEntregaDias)
        return {
          id: String(f.fornecedorPessoaId),
          nome: String(f.fornecedorNome ?? '') || nomeFornecedor(f.fornecedorPessoaId),
          diasEntrega: prazo != null && prazo > 0 ? prazo : null,
          ultimoPreco: precos.get(`${f.fornecedorPessoaId}|${id}`) ?? null,
        }
      })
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
      permiteFracionado,
      custo,
      custoMedio: num(p.precoCusto),
      origemPreco: ultimoPago != null ? 'historico' : 'estoque',
      fornecedores: fornecedoresDaLinha,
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
  const nomeDoFornecedor = String(fornecedor.nomeFantasia || fornecedor.nome || '')
  if (fornecedor.ativo === false) throw new ErroSugestao(`${nomeDoFornecedor} está inativo: escolha outro fornecedor.`, 409)
  // O mesmo produto duas vezes vira uma linha só, com as quantidades somadas.
  const porProduto = new Map<string, number>()
  for (const pedido of Array.isArray(corpo.itens) ? (corpo.itens as { produtoId?: unknown; quantidade?: unknown }[]) : []) {
    const quantidade = num(pedido.quantidade)
    if (quantidade > 0) porProduto.set(String(pedido.produtoId), (porProduto.get(String(pedido.produtoId)) ?? 0) + quantidade)
  }
  const itens: Record<string, unknown>[] = []
  let comUltimoPreco = 0
  for (const [produtoId, quantidade] of porProduto) {
    const p = colecao(banco, 'produtos').find((x) => String(x.id) === produtoId)
    if (!p) throw new ErroSugestao('Algum produto da sugestão não existe mais. Calcule de novo.', 404)
    if (p.bloqueadoCompra === true) throw new ErroSugestao(`${p.nomeVenda} está bloqueado para compra.`, 409)
    if (p.permiteVendaFracionada !== true && !Number.isInteger(quantidade)) {
      throw new ErroSugestao(`${p.nomeVenda} não aceita quantidade quebrada (${String(quantidade).replace('.', ',')}). Informe um número inteiro.`)
    }
    const doFornecedor = vinculoDoFornecedor(p, fornecedor.id)
    // A sugestão conta em unidades e o fornecedor vende em caixas: fechando caixas inteiras, o
    // pedido sai em caixas. Quantidade quebrada fica em unidades, como a pessoa pediu.
    const porCaixa = unidadesPorEmbalagem(p, fornecedor.id)
    const caixas = Math.round((quantidade / porCaixa) * 1e6) / 1e6
    const emCaixas = porCaixa !== 1 && Number.isInteger(caixas)
    const fator = emCaixas ? porCaixa : 1
    // Preço: o último pago a este fornecedor; sem histórico com ele, o custo médio do produto.
    const ultimo = ultimoPrecoDoFornecedor(banco, fornecedor.id, p.id)
    const preco = arred4((ultimo ?? num(p.precoCusto)) * fator)
    if (ultimo != null) comUltimoPreco++
    const qtdPedida = emCaixas ? caixas : quantidade
    const total = Math.round(qtdPedida * preco * 100) / 100
    itens.push({
      id: novoId(),
      produtoId: p.id,
      produtoNome: p.nomeCompra || p.nomeVenda,
      produtoSku: p.sku,
      produtoMarca: p.marca ?? '',
      codigoOriginal: doFornecedor?.codigoFornecedor ?? '',
      quantidade: String(qtdPedida),
      unidade: String((emCaixas && doFornecedor?.unidadeEntrada) || p.unidade || 'UN'),
      itensPorEmbalagem: fator,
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
  if (!itens.length) throw new ErroSugestao(`Selecione pelo menos um item com quantidade para comprar de ${nomeDoFornecedor}.`)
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
    descricao: DESCRICAO_PEDIDO_DA_SUGESTAO,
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

/** Ações que só leem (a rota não precisa gravar o banco). */
export const ACOES_DE_LEITURA_DA_SUGESTAO = new Set(['calcular', 'opcoes', 'buscar-produtos'])

/** Listas pequenas para os filtros da tela: fornecedores ativos e marcas dos produtos. */
function opcoesDosFiltros(banco: Banco) {
  const texto = (a: string, b: string) => a.localeCompare(b, 'pt-BR', { numeric: true })
  const produtos = colecao(banco, 'produtos')
  return {
    fornecedores: colecao(banco, 'fornecedores')
      .filter((f) => f.ativo !== false)
      .map((f) => ({ id: String(f.id), nome: String(f.nomeFantasia || f.nome || ''), pedidoMinimo: num(f.pedidoMinimo) > 0 ? num(f.pedidoMinimo) : null }))
      .sort((a, b) => texto(a.nome, b.nome)),
    marcas: [...new Set(produtos.map((p) => String(p.marca ?? '')).filter(Boolean))].sort(texto),
  }
}

/** Busca de produto para o filtro (nome, código ou código de barras), no máximo 30. */
function buscarProdutos(banco: Banco, corpo: Record<string, unknown>) {
  const termo = String(corpo.busca ?? '').trim().toLowerCase()
  if (termo.length < 2) return { produtos: [] }
  const produtos = colecao(banco, 'produtos')
    .filter((p) => p.bloqueadoCompra !== true && [p.sku, p.nomeVenda, p.nomeCompra, p.codigoBarras].some((v) => String(v ?? '').toLowerCase().includes(termo)))
    .slice(0, 30)
    .map((p) => ({ id: String(p.id), rotulo: `${p.sku ?? ''} · ${p.nomeVenda ?? ''}${p.ativo === false ? ' (inativo)' : ''}` }))
  return { produtos }
}

export function tratarSugestaoCompras(banco: Banco, metodo: string, segmentos: string[], corpo: Record<string, unknown>, usuario: Registro): Resposta {
  const acao = segmentos[1]
  if (metodo === 'POST' && acao === 'calcular') return { corpo: calcularSugestao(banco, normalizarFiltros(corpo), new Date(), corpo.paraSimular === true) }
  if (metodo === 'POST' && acao === 'opcoes') return { corpo: opcoesDosFiltros(banco) }
  if (metodo === 'POST' && acao === 'buscar-produtos') return { corpo: buscarProdutos(banco, corpo) }
  if (metodo === 'POST' && acao === 'pedido') {
    // Vários fornecedores de uma vez: ou todos os pedidos são criados, ou nenhum.
    if (Array.isArray(corpo.pedidos)) {
      if (!corpo.pedidos.length) throw new ErroSugestao('Selecione pelo menos um item com quantidade para comprar.')
      return { corpo: { pedidos: (corpo.pedidos as Record<string, unknown>[]).map((p) => gerarPedido(banco, p, usuario).pedido) }, status: 201 }
    }
    return { corpo: gerarPedido(banco, corpo, usuario), status: 201 }
  }
  throw new ErroSugestao('Rota da sugestão de compras não encontrada.', 404)
}
