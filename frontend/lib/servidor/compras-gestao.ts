/**
 * Limite e metas de compras na API local (regras em lib/compras-gestao.ts):
 *
 *   GET /configuracoes-compras                              → { config }
 *   PUT /configuracoes-compras                              → grava a configuração
 *   GET /configuracoes-compras/acompanhamento?competencia=  → limite x comprometido e metas x realizado
 *
 * A trava fica na aprovação do pedido de compra (conferirAprovacaoPedido).
 */
import { diaBrasilia, mesBrasilia } from '@/lib/data-brasilia'
import {
  CONFIG_COMPRAS_PADRAO,
  DEFINICAO_METAS,
  limiteGeralDoMes,
  metaAtingida,
  prazoMedioCondicao,
  usoDoLimite,
  validarConfigCompras,
  type ConfigCompras,
  type UsoLimite,
} from '@/lib/compras-gestao'
import { calcularProposta, mesesAntes, validarParametrosAutomacao, type DadosAutomacao, type ParametrosAutomacao } from '@/lib/compras-automacao'
import { fatorDaLinha } from '@/lib/embalagem-compra'
import { produtoDoItem } from '@/lib/servidor/estoque'
import { colecao, type Banco, type Registro } from '@/lib/servidor/banco-json'

export class ErroCompras extends Error {
  constructor(mensagem: string, public status = 400) {
    super(mensagem)
  }
}

type Resposta = { corpo: unknown; status?: number }

const num = (v: unknown) => Number(String(v ?? '').replace(',', '.')) || 0
const arred = (v: number) => Math.round(v * 100) / 100
const formatarMoeda = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })

/**
 * Pedidos que comprometem o orçamento: aprovados em diante, não cancelados.
 * "Enviado" ainda aguarda aprovação (pode ser recusado), então não consome o limite do mês.
 */
export const STATUS_COMPROMETIDO = new Set(['aprovado', 'parcial', 'recebido'])

export function configCompras(banco: Banco): ConfigCompras {
  const salva = banco.configCompras as Partial<ConfigCompras> | undefined
  return { ...CONFIG_COMPRAS_PADRAO, ...(salva ?? {}), metas: { ...CONFIG_COMPRAS_PADRAO.metas, ...(salva?.metas ?? {}) } }
}

export function mesAtualLocal(d = new Date()): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
}

/** Mês em que o pedido comprometeu o orçamento: o da aprovação (antigos: o da criação). */
function competenciaDoPedido(p: Registro): string {
  return mesBrasilia(p.aprovadoEm ?? p.createdAt)
}

/** Bruto e líquido do item: bruto = quantidade × preço; líquido = bruto − desconto (o maior entre valor e %) + outras despesas. */
function totaisDoItem(item: Record<string, unknown>): { bruto: number; liquido: number } {
  const bruto = arred(num(item.quantidade) * num(item.precoUnitario))
  let desconto = num(item.valorDesconto)
  const percentual = num(item.percentualDesconto)
  if (percentual > 0) desconto = Math.max(desconto, arred(bruto * (percentual / 100)))
  return { bruto, liquido: arred(bruto - desconto + num(item.outrasDespesas)) }
}

/** Total líquido do pedido: soma dos itens + frete − crédito do fornecedor. */
function totalLiquidoCalculado(pedido: Registro): number {
  const itens = Array.isArray(pedido.itens) ? (pedido.itens as Record<string, unknown>[]) : []
  const soma = itens.reduce((s, item) => s + totaisDoItem(item).liquido, 0)
  return arred(soma + num(pedido.valorFrete) - num(pedido.creditoAplicado))
}

/**
 * Completa o pedido de compra como a tela mostra: nomes do fornecedor, da transportadora e dos produtos
 * (quando faltam) e os totais calculados aqui, sem confiar no valor vindo da tela.
 * totalPedido = soma dos itens; totalLiquido = totalPedido + frete − crédito do fornecedor.
 */
export function completarPedidoCompra(banco: Banco, pedido: Registro): void {
  const nomeDe = (r: Registro | undefined) => String(r?.nomeFantasia || r?.nome || r?.razaoSocial || '')
  if (!pedido.fornecedorNome && pedido.fornecedorPessoaId) {
    pedido.fornecedorNome = nomeDe(colecao(banco, 'fornecedores').find((f) => f.id === pedido.fornecedorPessoaId)) || null
  }
  if (!pedido.transportadoraNome && pedido.transportadoraPessoaId) {
    pedido.transportadoraNome = nomeDe(colecao(banco, 'transportadoras').find((t) => t.id === pedido.transportadoraPessoaId)) || null
  }
  if (!Array.isArray(pedido.itens)) return
  let soma = 0
  for (const item of pedido.itens as Record<string, unknown>[]) {
    const produto = produtoDoItem(banco, item)
    if (produto) {
      if (!item.produtoNome) item.produtoNome = produto.nomeCompra || produto.nomeVenda || ''
      if (!item.produtoSku) item.produtoSku = produto.sku ?? null
      if (!item.produtoMarca) item.produtoMarca = produto.marca ?? ''
      // Fica guardado: mudar a embalagem no cadastro depois não muda o que já foi pedido.
      item.itensPorEmbalagem = fatorDaLinha(item, produto, pedido.fornecedorPessoaId, pedido.descricao)
    }
    const { bruto, liquido } = totaisDoItem(item)
    item.total = bruto
    item.totalLiquido = liquido
    soma += liquido
  }
  pedido.totalPedido = arred(soma)
  pedido.totalLiquido = totalLiquidoCalculado(pedido)
}

/** Total que compromete o limite. Pedido antigo, gravado sem total, é calculado pelos itens. */
function totalDoPedido(p: Registro): number {
  if (p.totalLiquido == null && p.totalPedido == null) return totalLiquidoCalculado(p)
  return num(p.totalLiquido) || num(p.totalPedido)
}

function pedidosDoMes(banco: Banco, competencia: string, ignorarId?: string): Registro[] {
  return colecao(banco, 'pedidosCompra').filter(
    (p) => p.id !== ignorarId && STATUS_COMPROMETIDO.has(String(p.status)) && competenciaDoPedido(p) === competencia
  )
}

function porMarca(pedidos: Registro[]): Map<string, number> {
  const mapa = new Map<string, number>()
  for (const p of pedidos) {
    for (const item of (p.itens as Record<string, unknown>[] | undefined) ?? []) {
      const marca = String(item.produtoMarca ?? '').trim()
      if (!marca) continue
      const valor = item.totalLiquido == null && item.total == null ? totaisDoItem(item).liquido : num(item.totalLiquido) || num(item.total)
      mapa.set(marca.toLowerCase(), (mapa.get(marca.toLowerCase()) ?? 0) + valor)
    }
  }
  return mapa
}

function porFornecedor(pedidos: Registro[]): Map<string, number> {
  const mapa = new Map<string, number>()
  for (const p of pedidos) mapa.set(String(p.fornecedorPessoaId), (mapa.get(String(p.fornecedorPessoaId)) ?? 0) + totalDoPedido(p))
  return mapa
}

// ─── Indicadores das metas ──────────────────────────────────────────────────

function indicadores(banco: Banco, competencia: string, pedidos: Registro[]) {
  const totalCompras = pedidos.reduce((s, p) => s + totalDoPedido(p), 0)

  // Prazo médio ponderado pelo valor.
  let somaPrazo = 0
  let pesoPrazo = 0
  for (const p of pedidos) {
    const prazos = Array.isArray(p.prazos) && p.prazos.length ? (p.prazos as Record<string, unknown>[]).map((x) => num(x.dias ?? x.prazo)) : null
    const prazo = prazos?.length ? prazos.reduce((s, d) => s + d, 0) / prazos.length : prazoMedioCondicao(p.condicaoPagamento)
    if (prazo == null) continue
    somaPrazo += prazo * totalDoPedido(p)
    pesoPrazo += totalDoPedido(p)
  }

  // Desconto médio sobre o valor cheio.
  let bruto = 0
  let desconto = 0
  for (const p of pedidos) {
    for (const item of (p.itens as Record<string, unknown>[] | undefined) ?? []) {
      const valorCheio = num(item.quantidade) * num(item.precoUnitario)
      bruto += valorCheio
      desconto += num(item.valorDesconto) || (valorCheio * num(item.percentualDesconto)) / 100
    }
  }

  // Estoque e custo das vendas (CMV) para giro e cobertura.
  const produtos = colecao(banco, 'produtos')
  const valorEstoque = produtos.reduce((s, p) => s + Math.max(0, num(p.estoque)) * num(p.precoCusto), 0)
  const hoje = new Date()
  const limite12 = diaBrasilia(new Date(hoje.getFullYear() - 1, hoje.getMonth(), hoje.getDate(), 12))
  const limite90 = diaBrasilia(new Date(hoje.getTime() - 90 * 86400000))
  let cmv12 = 0
  let cmv90 = 0
  let faturamentoMes = 0
  for (const pedido of colecao(banco, 'pedidosVenda')) {
    if (pedido.status === 'cancelado') continue
    const data = diaBrasilia(pedido.data ?? pedido.createdAt)
    if (data.slice(0, 7) === competencia) faturamentoMes += num(pedido.total)
    for (const item of (pedido.itens as Record<string, unknown>[] | undefined) ?? []) {
      const custo = num(produtoDoItem(banco, item)?.precoCusto) * num(item.quantidade)
      if (data >= limite12) cmv12 += custo
      if (data >= limite90) cmv90 += custo
    }
  }

  const fornecedores = porFornecedor(pedidos)
  const maior = [...fornecedores.values()].reduce((m, v) => Math.max(m, v), 0)

  const realizado: Record<string, number | null> = {
    prazoMedioPagamentoMin: pesoPrazo > 0 ? arred(somaPrazo / pesoPrazo) : null,
    descontoMedioMin: bruto > 0 ? arred((desconto / bruto) * 100) : null,
    giroEstoqueMin: valorEstoque > 0 ? arred(cmv12 / valorEstoque) : null,
    coberturaEstoqueMax: cmv90 > 0 ? Math.round(valorEstoque / (cmv90 / 90)) : null,
    concentracaoFornecedorMax: totalCompras > 0 ? arred((maior / totalCompras) * 100) : null,
    comprasSobreVendasMax: faturamentoMes > 0 ? arred((totalCompras / faturamentoMes) * 100) : null,
  }
  return { realizado, totalCompras: arred(totalCompras), faturamentoMes: arred(faturamentoMes), valorEstoque: arred(valorEstoque) }
}

export function acompanhamento(banco: Banco, competencia: string) {
  const config = configCompras(banco)
  const pedidos = pedidosDoMes(banco, competencia)
  const fornecedores = porFornecedor(pedidos)
  const marcas = porMarca(pedidos)
  const ind = indicadores(banco, competencia, pedidos)
  return {
    competencia,
    pedidosNoMes: pedidos.length,
    totalCompras: ind.totalCompras,
    faturamentoMes: ind.faturamentoMes,
    valorEstoque: ind.valorEstoque,
    geral: usoDoLimite(limiteGeralDoMes(config, competencia), ind.totalCompras, config.alertaPercentual),
    fornecedores: config.limitesFornecedor.map((l) => ({
      ...l,
      ...usoDoLimite(l.valorMensal, fornecedores.get(l.fornecedorId) ?? 0, config.alertaPercentual),
    })),
    marcas: config.limitesMarca.map((l) => ({ ...l, ...usoDoLimite(l.valorMensal, marcas.get(l.marca.toLowerCase()) ?? 0, config.alertaPercentual) })),
    metas: DEFINICAO_METAS.map((d) => ({
      ...d,
      meta: config.metas[d.chave],
      realizado: ind.realizado[d.chave],
      atingida: metaAtingida(d.sentido, config.metas[d.chave], ind.realizado[d.chave]),
    })),
    volumeFornecedores: config.metasVolumeFornecedor.map((m) => {
      const realizado = arred(fornecedores.get(m.fornecedorId) ?? 0)
      return { ...m, realizado, percentual: m.valorMensal > 0 ? arred((realizado / m.valorMensal) * 100) : null, falta: arred(Math.max(0, m.valorMensal - realizado)) }
    }),
  }
}

// ─── Trava na aprovação do pedido de compra ─────────────────────────────────

/**
 * Confere o pedido contra o limite do mês (geral, do fornecedor e das marcas) e a alçada.
 * Devolve o erro (para recusar) ou o aviso (para informar), conforme a política.
 */
export function conferirAprovacaoPedido(banco: Banco, pedido: Registro, ehAdmin: boolean): { erro?: string; status?: number; aviso?: string } {
  recalcularSeNecessario(banco)
  const config = configCompras(banco)
  const competencia = mesAtualLocal()
  const valor = totalDoPedido(pedido)

  // O crédito do fornecedor abate o que se paga, não o tamanho da compra: a alçada olha o valor cheio.
  const valorDaCompra = arred(valor + num(pedido.creditoAplicado))
  if (config.alcadaAprovacao != null && valorDaCompra > config.alcadaAprovacao + 0.005 && !ehAdmin) {
    return { erro: `Pedido de ${formatarMoeda(valorDaCompra)} passa da alçada de ${formatarMoeda(config.alcadaAprovacao)}: só o Administrador aprova.`, status: 403 }
  }

  const outros = pedidosDoMes(banco, competencia, String(pedido.id))
  const estouros: string[] = []
  const conferir = (rotulo: string, limite: number | null, jaComprometido: number, deste: number) => {
    if (limite == null || deste <= 0) return
    const total = jaComprometido + deste
    if (total > limite + 0.005) {
      estouros.push(`${rotulo}: limite ${formatarMoeda(limite)}, já comprometido ${formatarMoeda(jaComprometido)}, este pedido ${formatarMoeda(deste)} (passa ${formatarMoeda(total - limite)})`)
    }
  }
  conferir('Limite geral do mês', limiteGeralDoMes(config, competencia), outros.reduce((s, p) => s + totalDoPedido(p), 0), valor)
  const doFornecedor = config.limitesFornecedor.find((l) => l.fornecedorId === pedido.fornecedorPessoaId)
  if (doFornecedor) conferir(`Limite de ${doFornecedor.fornecedorNome}`, doFornecedor.valorMensal, porFornecedor(outros).get(doFornecedor.fornecedorId) ?? 0, valor)
  if (config.limitesMarca.length) {
    const marcasOutros = porMarca(outros)
    const marcasDeste = porMarca([pedido])
    for (const l of config.limitesMarca) conferir(`Limite da marca ${l.marca}`, l.valorMensal, marcasOutros.get(l.marca.toLowerCase()) ?? 0, marcasDeste.get(l.marca.toLowerCase()) ?? 0)
  }
  if (!estouros.length) return {}
  const texto = estouros.join('; ')
  if (config.politica === 'bloquear') return { erro: `Pedido bloqueado pelo limite de compras. ${texto}.`, status: 409 }
  if (config.politica === 'exigir_aprovacao' && !ehAdmin) return { erro: `Este pedido estoura o limite de compras e precisa da aprovação do Administrador. ${texto}.`, status: 403 }
  return { aviso: `Atenção: limite de compras estourado. ${texto}.` }
}

// ─── Cálculo automático pelo histórico ──────────────────────────────────────

function prazoDoPedidoCompra(p: Registro): number | null {
  const prazos = Array.isArray(p.prazos) && p.prazos.length ? (p.prazos as Record<string, unknown>[]).map((x) => num(x.dias ?? x.prazo)) : null
  return prazos?.length ? prazos.reduce((s, d) => s + d, 0) / prazos.length : prazoMedioCondicao(p.condicaoPagamento)
}

/** Monta o histórico (vendas a custo, compras, prazos, descontos) e a fotografia de hoje. */
export function dadosAutomacao(banco: Banco, mesAtual: string, mesesHistorico: number): DadosAutomacao {
  const meses12 = new Set(mesesAntes(mesAtual, 24))
  const historico = new Set(mesesAntes(mesAtual, mesesHistorico))
  const cmvPorMes: Record<string, number> = {}
  const faturamentoPorMes: Record<string, number> = {}
  const cmvPorMarca: Record<string, number> = {}
  const somar = (mapa: Record<string, number>, chave: string, v: number) => (mapa[chave] = (mapa[chave] ?? 0) + v)

  let somaPrazoRec = 0
  let pesoPrazoRec = 0
  for (const pedido of colecao(banco, 'pedidosVenda')) {
    if (pedido.status === 'cancelado') continue
    const mes = mesBrasilia(pedido.data ?? pedido.createdAt)
    if (!meses12.has(mes)) continue
    somar(faturamentoPorMes, mes, num(pedido.total))
    for (const item of (pedido.itens as Record<string, unknown>[] | undefined) ?? []) {
      const produto = produtoDoItem(banco, item)
      const cmv = num(produto?.precoCusto) * num(item.quantidade)
      somar(cmvPorMes, mes, cmv)
      if (historico.has(mes)) somar(cmvPorMarca, String(produto?.marca || 'Sem marca'), cmv)
    }
    if (historico.has(mes)) {
      const prazos = ((pedido.prazosBoleto as unknown[] | undefined) ?? []).map(num)
      const prazo = String(pedido.condicaoPagamento ?? '').includes('boleto') && prazos.length ? prazos.reduce((s, d) => s + d, 0) / prazos.length : 0
      somaPrazoRec += prazo * num(pedido.total)
      pesoPrazoRec += num(pedido.total)
    }
  }
  // Devolução tira da venda e do custo.
  for (const d of colecao(banco, 'devolucoesVenda')) {
    if (d.status === 'cancelada') continue
    const mes = mesBrasilia(d.data ?? d.createdAt)
    if (!meses12.has(mes)) continue
    somar(faturamentoPorMes, mes, -num(d.total))
    for (const item of (d.itens as Record<string, unknown>[] | undefined) ?? []) {
      somar(cmvPorMes, mes, -num(produtoDoItem(banco, { codigo: item.codigo })?.precoCusto) * num(item.quantidade))
    }
  }

  const comprasPorMes: Record<string, number> = {}
  const porFornecedorHist = new Map<string, { fornecedorId: string; fornecedorNome: string; valor: number }>()
  let somaPrazoPag = 0
  let pesoPrazoPag = 0
  let bruto = 0
  let desconto = 0
  let aReceber = 0
  for (const p of colecao(banco, 'pedidosCompra')) {
    const status = String(p.status)
    if (status === 'aprovado') aReceber += totalDoPedido(p)
    if (status === 'parcial') {
      for (const item of (p.itens as Record<string, unknown>[] | undefined) ?? []) {
        aReceber += Math.max(0, num(item.quantidade) - num(item.qtdRecebida ?? item.quantidadeRecebida)) * num(item.precoUnitario)
      }
    }
    if (!STATUS_COMPROMETIDO.has(status)) continue
    const mes = competenciaDoPedido(p)
    somar(comprasPorMes, mes, totalDoPedido(p))
    if (!historico.has(mes)) continue
    const f = porFornecedorHist.get(String(p.fornecedorPessoaId)) ?? { fornecedorId: String(p.fornecedorPessoaId), fornecedorNome: String(p.fornecedorNome ?? ''), valor: 0 }
    f.valor += totalDoPedido(p)
    porFornecedorHist.set(f.fornecedorId, f)
    const prazo = prazoDoPedidoCompra(p)
    if (prazo != null) {
      somaPrazoPag += prazo * totalDoPedido(p)
      pesoPrazoPag += totalDoPedido(p)
    }
    for (const item of (p.itens as Record<string, unknown>[] | undefined) ?? []) {
      const cheio = num(item.quantidade) * num(item.precoUnitario)
      bruto += cheio
      desconto += num(item.valorDesconto) || (cheio * num(item.percentualDesconto)) / 100
    }
  }
  const comprasPorFornecedor = [...porFornecedorHist.values()]
  const totalHist = comprasPorFornecedor.reduce((s, f) => s + f.valor, 0)
  const maior = comprasPorFornecedor.reduce((m, f) => Math.max(m, f.valor), 0)

  return {
    cmvPorMes,
    faturamentoPorMes,
    comprasPorMes,
    cmvPorMarca,
    comprasPorFornecedor,
    prazoMedioPagamento: pesoPrazoPag > 0 ? arred(somaPrazoPag / pesoPrazoPag) : null,
    prazoMedioRecebimento: pesoPrazoRec > 0 ? arred(somaPrazoRec / pesoPrazoRec) : null,
    descontoMedio: bruto > 0 ? arred((desconto / bruto) * 100) : null,
    concentracaoMaior: totalHist > 0 ? arred((maior / totalHist) * 100) : null,
    valorEstoqueHoje: arred(colecao(banco, 'produtos').reduce((s, p) => s + Math.max(0, num(p.estoque)) * num(p.precoCusto), 0)),
    aReceber: arred(aReceber),
  }
}

export function propostaAutomatica(banco: Banco, parametros: ParametrosAutomacao, mesAtual = mesAtualLocal()) {
  return calcularProposta(dadosAutomacao(banco, mesAtual, parametros.mesesHistorico), parametros, mesAtual)
}

/** Aplica a proposta na configuração (mantém política, alçada, alerta e limites por fornecedor). */
function aplicarProposta(config: ConfigCompras, proposta: ReturnType<typeof calcularProposta>): ConfigCompras {
  return {
    ...config,
    limiteMensalPadrao: proposta.limiteMensalPadrao,
    limitesPorMes: proposta.limitesPorMes,
    limitesMarca: proposta.limitesMarca,
    metas: proposta.metas,
    metasVolumeFornecedor: proposta.metasVolumeFornecedor,
  }
}

/** Com o cálculo automático ligado: recalcula no primeiro uso de cada mês. Devolve se recalculou. */
export function recalcularSeNecessario(banco: Banco): boolean {
  const config = configCompras(banco)
  const mes = mesAtualLocal()
  if (!config.automacao?.ativo || config.automacao.ultimoCalculo === mes) return false
  const proposta = propostaAutomatica(banco, config.automacao.parametros, mes)
  banco.configCompras = {
    ...aplicarProposta(config, proposta),
    automacao: { ...config.automacao, ultimoCalculo: mes, calculadoEm: new Date().toISOString() },
  }
  return true
}

export function tratarConfigCompras(banco: Banco, metodo: string, segmentos: string[], params: URLSearchParams, corpo: Record<string, unknown>): Resposta {
  const [, acao] = segmentos
  recalcularSeNecessario(banco)
  if (metodo === 'GET' && !acao) return { corpo: { config: configCompras(banco) } }
  if (metodo === 'POST' && acao === 'proposta') {
    const { parametros, erro } = validarParametrosAutomacao((corpo.parametros ?? corpo) as Partial<ParametrosAutomacao>)
    if (erro) throw new ErroCompras(erro)
    return { corpo: { proposta: propostaAutomatica(banco, parametros), parametros } }
  }
  if (metodo === 'POST' && acao === 'aplicar-proposta') {
    // Gera e grava de uma vez (e liga/desliga o recálculo mensal).
    const { parametros, erro } = validarParametrosAutomacao((corpo.parametros ?? {}) as Partial<ParametrosAutomacao>)
    if (erro) throw new ErroCompras(erro)
    const mes = mesAtualLocal()
    const proposta = propostaAutomatica(banco, parametros, mes)
    banco.configCompras = {
      ...aplicarProposta(configCompras(banco), proposta),
      automacao: { ativo: corpo.recalcularTodoMes === true, parametros, ultimoCalculo: mes, calculadoEm: new Date().toISOString() },
    }
    return { corpo: { config: configCompras(banco), proposta } }
  }
  if (metodo === 'GET' && acao === 'acompanhamento') {
    const competencia = params.get('competencia') ?? mesAtualLocal()
    if (!/^\d{4}-\d{2}$/.test(competencia)) throw new ErroCompras('Mês inválido (use AAAA-MM).')
    return { corpo: acompanhamento(banco, competencia) }
  }
  if ((metodo === 'PUT' || metodo === 'PATCH') && !acao) {
    const { config, erro } = validarConfigCompras(corpo)
    if (erro) throw new ErroCompras(erro)
    banco.configCompras = config
    return { corpo: { config } }
  }
  throw new ErroCompras('Rota não encontrada.', 404)
}
