import { clientePrisma } from '../../compartilhado/banco-dados/cliente-prisma.js'
import { ErroDaAplicacao } from '../../compartilhado/erros/ErroDaAplicacao.js'
import { esquemaDeCriacaoDePedidoCompra } from '../pedidos-compra/esquema-pedidos-compra.js'
import { servicoDePedidosCompra } from '../pedidos-compra/servico-pedidos-compra.js'
import { servicoDeProdutos } from '../produtos/servico-produtos.js'
import {
  calcularProduto,
  curvaAbc,
  diasUteisDoMes,
  mesAtual,
  ordenarItens,
  ultimosMesesFechados,
  validarFiltros,
  type CurvaAbcd,
  type FiltrosSugestao,
} from '../../../frontend/lib/sugestao-compras.js'

const numero = (valor: unknown): number => valor == null ? 0 : Number(valor)
const mesDaData = (data: Date) => data.toISOString().slice(0, 7)
const STATUS_A_RECEBER = ['enviado', 'aprovado', 'parcial']

export type ConsultaProdutosSugestao = {
  busca?: string
  pagina?: number
  limite?: number
}

export async function listarProdutosSugestao(companyId: string, consulta: ConsultaProdutosSugestao = {}) {
  return servicoDeProdutos.listarProdutos(companyId, {
    busca: consulta.busca,
    incluirInativos: true,
    resumo: true,
    pagina: consulta.pagina,
    limite: consulta.limite,
    ordenarPor: 'nomeVenda',
    direcao: 'asc',
  })
}

export async function listarMarcasSugestao(companyId: string) {
  const registros = await clientePrisma.produto.findMany({
    where: { companyId, marca: { not: '' } },
    distinct: ['marca'],
    select: { marca: true },
    orderBy: { marca: 'asc' },
  })
  return { marcas: registros.map((registro) => registro.marca) }
}

export async function calcularSugestaoCompras(companyId: string, filtros: FiltrosSugestao, hoje = new Date()) {
  const problema = validarFiltros(filtros)
  if (problema) throw new ErroDaAplicacao(problema, 400)
  const meses = filtros.selecaoMeses === 'manuais'
    ? [...filtros.mesesManuais].sort().reverse()
    : ultimosMesesFechados(hoje, filtros.quantidadeMeses)
  const periodo = new Set(meses)
  const diasUteis = diasUteisDoMes(hoje)
  const [produtos, vendas, pedidosCompra, devolucoes] = await clientePrisma.$transaction([
    clientePrisma.produto.findMany({
      where: { companyId },
      select: {
        id: true, sku: true, nomeVenda: true, marca: true, unidade: true, ativo: true,
        bloqueadoCompra: true, estoqueMinimo: true, estoqueMaximo: true,
        prazoReposicaoDias: true, controlaEstoque: true, permiteVendaFracionada: true, precoCusto: true,
        estoqueSaldo: { select: { qtdFisica: true, qtdReservada: true, qtdBloqueada: true } },
        fornecedores: {
          orderBy: { ordem: 'asc' },
          select: { fornecedorPessoaId: true, codigoFornecedor: true, multiploEntrada: true,
            fornecedor: { select: { nome: true, nomeFantasia: true } } },
        },
      },
    }),
    clientePrisma.pedidoVenda.findMany({
      where: { companyId }, select: { data: true, itens: { select: { produtoId: true, quantidade: true, total: true } } },
    }),
    clientePrisma.pedidoCompra.findMany({
      where: { companyId, status: { in: STATUS_A_RECEBER } },
      select: { id: true, itens: { select: { produtoId: true, quantidade: true } } },
    }),
    clientePrisma.devolucaoVendaItem.findMany({
      where: { companyId, devolucao: { companyId, status: 'recebida', recebidaEm: { not: null } } },
      select: { quantidade: true, valor: true, devolucao: { select: { recebidaEm: true } },
        pedidoItem: { select: { produtoId: true, pedidoVenda: { select: { companyId: true } } } } },
    }),
  ], { isolationLevel: 'RepeatableRead' })

  const quantidadePorProduto = new Map<string, Record<string, number>>()
  const valorPorProduto = new Map<string, Record<string, number>>()
  for (const pedido of vendas) {
    const mes = mesDaData(pedido.data)
    for (const item of pedido.itens) {
      if (!item.produtoId) continue
      const qtd = quantidadePorProduto.get(item.produtoId) ?? {}
      qtd[mes] = (qtd[mes] ?? 0) + numero(item.quantidade)
      quantidadePorProduto.set(item.produtoId, qtd)
      const valor = valorPorProduto.get(item.produtoId) ?? {}
      valor[mes] = (valor[mes] ?? 0) + numero(item.total)
      valorPorProduto.set(item.produtoId, valor)
    }
  }
  for (const item of devolucoes) {
    const { produtoId, pedidoVenda } = item.pedidoItem
    const recebida = item.devolucao.recebidaEm
    if (!produtoId || pedidoVenda.companyId !== companyId || !recebida) continue
    const mes = recebida.toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' }).slice(0, 7)
    const qtd = quantidadePorProduto.get(produtoId) ?? {}
    qtd[mes] = (qtd[mes] ?? 0) - numero(item.quantidade)
    quantidadePorProduto.set(produtoId, qtd)
    const valor = valorPorProduto.get(produtoId) ?? {}
    valor[mes] = (valor[mes] ?? 0) - numero(item.valor)
    valorPorProduto.set(produtoId, valor)
  }
  const notasConsolidadas = pedidosCompra.length
    ? await clientePrisma.nfeRecebidaItem.findMany({
      where: { produtoId: { not: null }, nfeRecebida: {
        companyId, pedidoCompraId: { in: pedidosCompra.map((pedido) => pedido.id) }, statusEntrada: 'entrada_consolidada',
      } },
      select: { produtoId: true, quantidade: true, nfeRecebida: { select: { pedidoCompraId: true } } },
    }) : []
  const consolidadoPorPedidoProduto = new Map<string, number>()
  for (const item of notasConsolidadas) {
    if (!item.produtoId || !item.nfeRecebida.pedidoCompraId) continue
    const chave = `${item.nfeRecebida.pedidoCompraId}:${item.produtoId}`
    consolidadoPorPedidoProduto.set(chave, (consolidadoPorPedidoProduto.get(chave) ?? 0) + numero(item.quantidade))
  }
  const aReceber = new Map<string, number>()
  for (const pedido of pedidosCompra) {
    const solicitado = new Map<string, number>()
    for (const item of pedido.itens) solicitado.set(item.produtoId, (solicitado.get(item.produtoId) ?? 0) + numero(item.quantidade))
    for (const [produtoId, quantidade] of solicitado) {
      const pendente = Math.max(0, quantidade - (consolidadoPorPedidoProduto.get(`${pedido.id}:${produtoId}`) ?? 0))
      aReceber.set(produtoId, (aReceber.get(produtoId) ?? 0) + pendente)
    }
  }
  const faturamento: Record<string, number> = {}
  for (const [id, valores] of valorPorProduto) faturamento[id] = [...periodo].reduce((s, mes) => s + (valores[mes] ?? 0), 0)
  const curva = curvaAbc(faturamento)

  const itens = []
  for (const produto of produtos) {
    if (filtros.somenteAtivos && !produto.ativo) continue
    if (produto.bloqueadoCompra) continue
    if (filtros.produtoIds.length && filtros.produtoIds.includes(produto.id) === filtros.omitirProdutos) continue
    if (filtros.marcas.length && filtros.marcas.includes(produto.marca) === filtros.omitirMarcas) continue
    const estoqueMinimo = produto.estoqueMinimo == null ? null : numero(produto.estoqueMinimo)
    const estoqueMaximo = produto.estoqueMaximo == null ? null : numero(produto.estoqueMaximo)
    if (filtros.somenteComMinimo && estoqueMinimo == null) continue
    const principal = produto.fornecedores[0]
    const fornecedorNome = principal?.fornecedor.nomeFantasia || principal?.fornecedor.nome || ''
    const diasEntrega = filtros.usarDiasDoCadastro && produto.prazoReposicaoDias && produto.prazoReposicaoDias > 0
      ? produto.prazoReposicaoDias : filtros.diasEntregaFornecedor
    const origemDias = diasEntrega === produto.prazoReposicaoDias ? 'produto' as const : 'tela' as const
    const multiploCompra = Math.max(1, numero(principal?.multiploEntrada) || 1)
    const vendasPorMes = quantidadePorProduto.get(produto.id) ?? {}
    const disponivel = produto.controlaEstoque
      ? numero(produto.estoqueSaldo?.qtdFisica) - numero(produto.estoqueSaldo?.qtdReservada) - numero(produto.estoqueSaldo?.qtdBloqueada)
      : 0
    const calculo = calcularProduto({
      vendasPorMes, disponivel, aReceber: aReceber.get(produto.id) ?? 0,
      estoqueMinimo, estoqueMaximo, diasEntrega, multiploCompra,
      permiteFracionado: produto.permiteVendaFracionada,
    }, filtros, meses, diasUteis, null)
    if (filtros.somenteComVendas && ![...periodo].some((m) => (vendasPorMes[m] ?? 0) > 0)) continue
    if (filtros.somenteComSugestao && calculo.sugestao <= 0) continue
    const custo = numero(produto.precoCusto)
    itens.push({
      ...calculo, produtoId: produto.id, sku: produto.sku ?? '', nome: produto.nomeVenda,
      marca: produto.marca, unidade: produto.unidade,
      fornecedorId: principal?.fornecedorPessoaId ?? null, fornecedorNome,
      codigoOriginal: principal?.codigoFornecedor ?? '', curva: (curva[produto.id] ?? 'D') as CurvaAbcd,
      vendasPorMes: Object.fromEntries(meses.map((m) => [m, Math.round((vendasPorMes[m] ?? 0) * 1000) / 1000])),
      vendidoMesAtual: vendasPorMes[mesAtual(hoje)] ?? 0,
      disponivel, aReceber: aReceber.get(produto.id) ?? 0,
      estoqueMinimo, estoqueMaximo, diasEntrega, origemDias, multiploCompra, custo,
      valorSugestao: Math.round(calculo.sugestao * custo * 100) / 100,
      grupo: filtros.agrupador === 'marca' ? produto.marca || 'Sem marca' : filtros.agrupador === 'fornecedor' ? fornecedorNome || 'Sem fornecedor' : '',
    })
  }
  const ordenados = ordenarItens(itens, filtros.ordenacao)
  const comSugestao = ordenados.filter((item) => item.sugestao > 0)
  return {
    itens: ordenados, meses, mesCorrente: null, diasUteis,
    resumo: {
      produtos: itens.length, comSugestao: comSugestao.length,
      valorTotal: Math.round(comSugestao.reduce((s, item) => s + item.valorSugestao, 0) * 100) / 100,
      emRuptura: itens.filter((item) => item.ruptura).length,
      curvaAComSugestao: comSugestao.filter((item) => item.curva === 'A').length,
    },
  }
}

export async function criarPedidoDaSugestao(companyId: string, usuarioId: string, fornecedorId: string, itens: Array<{ produtoId: string; quantidade: number }>) {
  if (!itens.length) throw new ErroDaAplicacao('Marque pelo menos um item com quantidade.', 400)
  const produtos = await clientePrisma.produto.findMany({
    where: { companyId, id: { in: itens.map((item) => item.produtoId) } },
    include: { fornecedores: { where: { fornecedorPessoaId: fornecedorId } } },
  })
  if (produtos.length !== itens.length) throw new ErroDaAplicacao('Produto não encontrado nesta empresa.', 404)
  const porId = new Map(produtos.map((produto) => [produto.id, produto]))
  const dados = esquemaDeCriacaoDePedidoCompra.safeParse({
    fornecedorPessoaId: fornecedorId, modalidadeTransporte: 'CIF',
    descricao: 'Gerado pela sugestão de compras',
    itens: itens.map((item, ordem) => {
      const produto = porId.get(item.produtoId)!
      return {
        produtoId: item.produtoId, quantidade: item.quantidade, unidade: produto.unidade,
        precoUnitario: numero(produto.precoCusto), codigoOriginal: produto.fornecedores[0]?.codigoFornecedor ?? null,
        ordem,
      }
    }),
  })
  if (!dados.success) throw new ErroDaAplicacao(dados.error.issues[0]?.message ?? 'Dados inválidos para o pedido.', 400)
  const pedido = await servicoDePedidosCompra.criarPedidoCompra(dados.data, companyId, usuarioId)
  return { pedido: { id: pedido.id, numero: pedido.numero, itens: itens.length, total: pedido.totalPedido, fornecedor: pedido.fornecedorNome } }
}
