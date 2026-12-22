/**
 * Financeiro da venda na API local.
 *
 *  - Pago no caixa → conta a receber já paga (fica no histórico e no fluxo de caixa).
 *  - Fechado a prazo → uma conta a receber por parcela (boleto: prazos em dias;
 *    sem prazos → vence hoje).
 *  - Devolução → abate das parcelas em aberto (da última para a primeira); o que
 *    sobrar (venda já paga) vira conta a pagar do tipo "crédito" do cliente, que ele
 *    usa nas próximas compras (lib/servidor/credito-cliente.ts).
 */
import { colecao, novoId, type Banco, type Registro } from '@/lib/servidor/banco-json'
import { rotuloCartao, type ConfigCartao, type RecebiveisCartao } from '@/lib/financeiro/recebimento-cartao'
import { clientePorDocumento, documentoDoPedido } from '@/lib/servidor/credito-cliente'
import { origemDoCredito } from '@/lib/financeiro/regras-pagamento'
import { custoDaCondicaoDe } from '@/lib/servidor/condicoes-pagamento'

const arred = (v: number) => Math.round(v * 100) / 100

function hojeLocal(): string {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

function somarDias(iso: string, dias: number): string {
  const [a, m, d] = iso.split('-').map(Number)
  const data = new Date(a, m - 1, d + dias)
  return `${data.getFullYear()}-${String(data.getMonth() + 1).padStart(2, '0')}-${String(data.getDate()).padStart(2, '0')}`
}

/**
 * Próximo código de título (CR00001, CP00001...). O último número usado fica em banco.contadores:
 * excluir o último título não faz o código se repetir.
 */
export function proximoCodigo(banco: Banco, lista: Registro[], prefixo: string): string {
  const contadores = (banco.contadores ?? {}) as Record<string, number>
  const chave = `codigo:${prefixo}`
  const maior = lista.reduce((m, c) => Math.max(m, Number(String(c.codigo ?? '').replace(/\D/g, '')) || 0), 0)
  const numero = Math.max(Number(contadores[chave]) || 0, maior) + 1
  banco.contadores = { ...contadores, [chave]: numero }
  return `${prefixo}${String(numero).padStart(5, '0')}`
}

function pessoaDoCliente(banco: Banco, pedido: Registro) {
  // Pedido sem clienteId (cliente escolhido pelo CPF/CNPJ no orçamento): acha pelo documento.
  const documento = documentoDoPedido(banco, pedido)
  const c = colecao(banco, 'clientes').find((x) => x.id === pedido.clienteId) ?? clientePorDocumento(banco, documento)
  return {
    id: (pedido.clienteId as string) ?? (c?.id as string) ?? null,
    nome: String(c?.nome ?? pedido.clienteNome ?? ''),
    nomeFantasia: (c?.nomeFantasia as string) ?? null,
    documento: ((c?.cnpj ?? c?.cpf ?? null) as string | null) ?? (documento || null),
  }
}

export function plano(banco: Banco, nomeParecido: RegExp, prefixoCodigo: string) {
  const p = colecao(banco, 'planosFinanceiros').find((x) => nomeParecido.test(String(x.nome ?? '')) || String(x.codigo ?? '').startsWith(prefixoCodigo))
  return p ? { id: p.id, codigo: p.codigo, nome: p.nome } : null
}

export function novaConta(base: {
  codigo: string
  pessoa: ReturnType<typeof pessoaDoCliente>
  plano: ReturnType<typeof plano>
  numeroDocumento: string
  vencimento: string
  valor: number
  pago: boolean
  observacao: string
  origem: string
  origemId: string
}): Registro {
  const hoje = hojeLocal()
  return {
    id: novoId(),
    codigo: base.codigo,
    codigoExibicao: base.codigo,
    tipo: 'duplicata',
    pessoaId: base.pessoa.id,
    pessoa: base.pessoa,
    planoFinanceiroId: base.plano?.id ?? null,
    planoFinanceiro: base.plano,
    origem: base.origem,
    origemId: base.origemId,
    numeroDocumento: base.numeroDocumento,
    dataEmissao: hoje,
    dataCadastro: hoje,
    vencimento: base.vencimento,
    status: base.pago ? 'pago' : 'aberto',
    valorTotal: base.valor,
    valorDesconto: 0,
    valorJuros: 0,
    valorMulta: 0,
    valorLiquido: base.valor,
    saldoDevedor: base.pago ? 0 : base.valor,
    valorPagoPrincipal: base.pago ? base.valor : 0,
    totalJurosBaixas: 0,
    totalMultaBaixas: 0,
    parcelaId: null,
    observacao: base.observacao,
    parcelas: [],
    baixas: base.pago ? [{ id: novoId(), data: hoje, valor: base.valor, forma: 'caixa', observacao: 'Recebido no caixa' }] : [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  }
}

/** Falha do recebimento: lançada dentro da gravação para nada ser gravado. */
export class ErroRecebimento extends Error {
  constructor(mensagem: string, public status = 409) {
    super(mensagem)
  }
}

/** Contas do cliente referentes ao pedido (sem os recebíveis da adquirente). */
function contasDoClienteNoPedido(banco: Banco, pedido: Registro): Registro[] {
  return colecao(banco, 'contasAReceber').filter((c) => c.origem === 'pedido_venda' && c.origemId === pedido.id && !c.cartao)
}

/**
 * Venda paga com cartão: o cliente não deve mais nada (as contas dele no pedido são
 * canceladas) e a adquirente passa a dever, uma conta por parcela, já com a retenção.
 */
export function gerarRecebiveisCartao(
  banco: Banco,
  pedido: Registro,
  cartao: ConfigCartao,
  recebiveis: RecebiveisCartao,
  forma: string,
  opcoes: { cancelarContasDoCliente?: boolean } = {}
): Registro[] {
  const contas = colecao(banco, 'contasAReceber')
  const adquirente = colecao(banco, 'adquirentes').find((a) => a.id === cartao.adquirenteId)
  const pessoa = {
    id: (adquirente?.id as string) ?? null,
    nome: String(adquirente?.nome ?? cartao.adquirente?.nome ?? cartao.nomeExibicao),
    nomeFantasia: (adquirente?.nomeFantasia as string) ?? null,
    documento: (adquirente?.cnpj as string) ?? null,
  }
  const planoVenda = plano(banco, /venda de mercadoria/i, '1.1')
  const cliente = pessoaDoCliente(banco, pedido)
  const n = recebiveis.parcelas.length
  const rotulo = rotuloCartao(cartao)
  const taxaTexto = `${String(recebiveis.taxa.taxaPercentual).replace('.', ',')}%${recebiveis.taxa.valorFixo ? ` + R$ ${recebiveis.taxa.valorFixo.toFixed(2).replace('.', ',')}` : ''}`
  const criadas = recebiveis.parcelas.map((p) => {
    const conta = novaConta({
      codigo: proximoCodigo(banco, contas, 'CR'),
      pessoa,
      plano: planoVenda,
      numeroDocumento: n > 1 ? `PV ${pedido.numero} ${p.numero}/${n}` : `PV ${pedido.numero}`,
      vencimento: p.vencimento,
      valor: p.valorBruto,
      pago: false,
      observacao: `${forma === 'cartao_debito' ? 'Débito' : 'Crédito'} ${rotulo}, parcela ${p.numero}/${n} do pedido nº ${pedido.numero} (cliente ${cliente.nome}). Retenção do cartão ${taxaTexto}: R$ ${p.valorRetido.toFixed(2).replace('.', ',')}.`,
      origem: 'pedido_venda',
      origemId: String(pedido.id),
    })
    conta.valorDesconto = p.valorRetido
    conta.valorLiquido = p.valorLiquido
    conta.saldoDevedor = p.valorLiquido
    conta.cartao = {
      cartaoId: cartao.id,
      nome: cartao.nomeExibicao,
      adquirenteId: cartao.adquirenteId,
      adquirenteNome: pessoa.nome,
      forma,
      parcela: p.numero,
      totalParcelas: n,
      taxaPercentual: recebiveis.taxa.taxaPercentual,
      valorFixo: recebiveis.taxa.valorFixo,
      prazoDias: recebiveis.taxa.prazoDias,
      valorBruto: p.valorBruto,
      valorRetido: p.valorRetido,
      clienteId: cliente.id,
      clienteNome: cliente.nome,
    }
    contas.push(conta)
    return conta
  })
  // O cliente pagou: as contas dele neste pedido (pedido fechado antes) deixam de valer.
  const codigos = criadas.map((c) => c.codigo).join(', ')
  if (opcoes.cancelarContasDoCliente === false) return criadas
  for (const c of contasDoClienteNoPedido(banco, pedido)) {
    if (c.status !== 'aberto' && c.status !== 'parcial') continue
    c.status = 'cancelado'
    c.saldoDevedor = 0
    c.observacao = `${c.observacao ?? ''} Pago com cartão no caixa: o valor passa a ser recebido da adquirente (${codigos}).`.trim()
    c.updatedAt = new Date().toISOString()
  }
  pedido.parcelasPagamento = recebiveis.parcelas.map((p) => ({ numero: p.numero, dias: 0, valor: p.valorBruto, vencimento: p.vencimento }))
  return criadas
}

/** Boletos que a venda vai ter: as contas do cliente em aberto no pedido. */
export function contasParaBoleto(banco: Banco, pedido: Registro): Registro[] {
  return contasDoClienteNoPedido(banco, pedido).filter((c) => (c.status === 'aberto' || c.status === 'parcial') && !c.boleto)
}

/** Data de hoje (fuso do computador). */
export { hojeLocal as hojeLocalFinanceiro }

/**
 * Pagamento em várias formas num pedido já fechado: as contas do cliente em aberto
 * deixam de valer (cada parte do pagamento gera as suas).
 */
export function cancelarContasAbertasDoCliente(banco: Banco, pedido: Registro, motivo: string): number {
  let canceladas = 0
  for (const c of contasDoClienteNoPedido(banco, pedido)) {
    if (c.status !== 'aberto' && c.status !== 'parcial') continue
    if ((Number(c.valorPagoPrincipal) || 0) > 0) continue
    c.status = 'cancelado'
    c.saldoDevedor = 0
    c.observacao = `${c.observacao ?? ''} ${motivo}`.trim()
    c.updatedAt = new Date().toISOString()
    canceladas++
  }
  return canceladas
}

/** Gera as contas a receber de um pedido de venda (uma vez por pedido). */
export function gerarContasDaVenda(banco: Banco, pedido: Registro, opcoes: { pago: boolean; forma?: string }): Registro[] {
  const contas = colecao(banco, 'contasAReceber')
  if (contas.some((c) => c.origem === 'pedido_venda' && c.origemId === pedido.id)) return []
  return criarContasDoCliente(banco, pedido, { ...opcoes, valor: Number(pedido.total) || 0 })
}

/**
 * Contas do cliente para um valor do pedido: paga (dinheiro, Pix…) ou em aberto nas
 * datas do boleto. Usada pela venda inteira e por cada parte de um pagamento dividido.
 */
export function criarContasDoCliente(
  banco: Banco,
  pedido: Registro,
  opcoes: { pago: boolean; forma?: string; valor: number; rotuloParte?: string }
): Registro[] {
  const contas = colecao(banco, 'contasAReceber')
  const total = arred(opcoes.valor)
  if (total <= 0) return []
  const pessoa = pessoaDoCliente(banco, pedido)
  const planoVenda = plano(banco, /venda de mercadoria/i, '1.1')
  const hoje = hojeLocal()
  const criadas: Registro[] = []

  if (opcoes.pago) {
    const conta = novaConta({
      codigo: proximoCodigo(banco, contas, 'CR'),
      pessoa,
      plano: planoVenda,
      numeroDocumento: `PV ${pedido.numero}`,
      vencimento: hoje,
      valor: total,
      pago: true,
      observacao: `Venda paga no caixa${opcoes.forma ? ` (${opcoes.forma})` : ''}.${opcoes.rotuloParte ? ` ${opcoes.rotuloParte}` : ''}`,
      origem: 'pedido_venda',
      origemId: String(pedido.id),
    })
    // A forma fica gravada no título: é por ela que o Contas a receber filtra.
    if (opcoes.forma) conta.formaPagamento = opcoes.forma
    contas.push(conta)
    return [conta]
  }

  // O prazo conta de hoje (o recebimento): pelo dia do pedido, a parcela podia nascer vencida e o banco recusar.
  const prazos = ((pedido.prazosBoleto as number[] | undefined) ?? []).filter((d) => Number(d) >= 0)
  const vencimentos = prazos.length ? prazos.map((d) => somarDias(hoje, Number(d))) : [hoje]
  const parcela = arred(total / vencimentos.length)
  vencimentos.forEach((vencimento, i) => {
    // A última parcela leva a diferença de centavos.
    const valor = i === vencimentos.length - 1 ? arred(total - parcela * (vencimentos.length - 1)) : parcela
    const conta = novaConta({
      codigo: proximoCodigo(banco, contas, 'CR'),
      pessoa,
      plano: planoVenda,
      numeroDocumento: vencimentos.length > 1 ? `PV ${pedido.numero} ${i + 1}/${vencimentos.length}` : `PV ${pedido.numero}`,
      vencimento,
      valor,
      pago: false,
      observacao: `Pedido de venda nº ${pedido.numero}.${opcoes.rotuloParte ? ` ${opcoes.rotuloParte}` : ''}`,
      origem: 'pedido_venda',
      origemId: String(pedido.id),
    })
    // Venda a prazo: o cliente paga por boleto, nas datas das parcelas.
    conta.formaPagamento = opcoes.forma ?? 'boleto'
    contas.push(conta)
    criadas.push(conta)
  })
  pedido.parcelasPagamento = criadas.map((c, i) => ({
    numero: i + 1,
    dias: prazos[i] ?? 0,
    valor: c.valorTotal,
    vencimento: c.vencimento,
  }))
  return criadas
}

/**
 * Cliente pagou no caixa um pedido já fechado: as contas em aberto do pedido ficam pagas.
 * Boleto continua em aberto (o cliente paga no banco, nas datas das parcelas).
 */
export function quitarContasDaVenda(banco: Banco, pedido: Registro, forma: string): number {
  if (forma === 'boleto') return 0
  const hoje = hojeLocal()
  let quitadas = 0
  for (const conta of colecao(banco, 'contasAReceber')) {
    if (conta.origem !== 'pedido_venda' || conta.origemId !== pedido.id || conta.cartao) continue
    if (conta.status !== 'aberto' && conta.status !== 'parcial') continue
    const saldo = Number(conta.saldoDevedor) || 0
    conta.valorPagoPrincipal = arred((Number(conta.valorPagoPrincipal) || 0) + saldo)
    conta.saldoDevedor = 0
    conta.status = 'pago'
    conta.baixas = [
      ...((conta.baixas as unknown[] | undefined) ?? []),
      { id: novoId(), data: hoje, valor: saldo, forma, observacao: 'Recebido no caixa' },
    ]
    conta.observacao = `${conta.observacao ?? ''} Recebido no caixa (${forma}).`.trim()
    conta.formaPagamento = forma
    conta.updatedAt = new Date().toISOString()
    quitadas++
  }
  return quitadas
}

/**
 * Recebimento de um pedido já fechado pelo vendedor (forma única, sem cartão). O pedido fechado
 * não tem conta a receber: ela nasce aqui, paga (boleto: parcelas em aberto). Pedido antigo,
 * fechado quando a conta ainda nascia em aberto: só dá baixa nela.
 */
export function contasDoRecebimentoDoPedidoFechado(banco: Banco, pedido: Registro, forma: string): void {
  if (quitarContasDaVenda(banco, pedido, forma) > 0) return
  gerarContasDaVenda(banco, pedido, { pago: forma !== 'boleto', forma })
}

/** Abate a devolução nas parcelas em aberto; o excedente vira reembolso (conta a pagar). */
export function lancarDevolucaoNoFinanceiro(
  banco: Banco,
  devolucao: { id: string; numero: string; pedidoId: string; total: number },
  pedido: Registro
): { abatido: number; reembolso: Registro | null } {
  let restante = arred(devolucao.total)
  let abatido = 0
  const abertas = colecao(banco, 'contasAReceber')
    .filter((c) => c.origem === 'pedido_venda' && c.origemId === pedido.id && !c.cartao && (c.status === 'aberto' || c.status === 'parcial'))
    .sort((a, b) => String(b.vencimento).localeCompare(String(a.vencimento)))
  for (const conta of abertas) {
    if (restante <= 0) break
    const saldo = Number(conta.saldoDevedor) || 0
    const abate = Math.min(saldo, restante)
    conta.valorDesconto = arred((Number(conta.valorDesconto) || 0) + abate)
    conta.valorLiquido = arred((Number(conta.valorLiquido) || 0) - abate)
    const novoSaldo = arred(saldo - abate)
    conta.saldoDevedor = novoSaldo
    if (novoSaldo <= 0) conta.status = (Number(conta.valorPagoPrincipal) || 0) > 0 ? 'pago' : 'cancelado'
    conta.observacao = `${conta.observacao ?? ''} Abatido ${abate.toFixed(2).replace('.', ',')} pela devolução nº ${devolucao.numero}.`.trim()
    conta.updatedAt = new Date().toISOString()
    restante = arred(restante - abate)
    abatido = arred(abatido + abate)
  }
  let reembolso: Registro | null = null
  if (restante > 0) {
    reembolso = criarCreditoDoCliente(banco, {
      pessoa: pessoaDoCliente(banco, pedido),
      numeroDocumento: `DEV ${devolucao.numero}`,
      valor: restante,
      observacao: `Crédito do cliente pela devolução nº ${devolucao.numero} (pedido nº ${pedido.numero}). Pode ser usado como pagamento nos próximos orçamentos.`,
      origem: 'devolucao_venda',
      origemId: devolucao.id,
      // Como a venda devolvida foi paga: a regra de custo da forma decide onde o crédito entra.
      origemPagamento: origemDoCredito(pedido.pagamento as Parameters<typeof origemDoCredito>[0], custoDaCondicaoDe(banco, pedido)),
    })
  }
  return { abatido, reembolso }
}

/** Crédito do cliente: conta a pagar do tipo "crédito", que ele usa nas próximas compras. */
function criarCreditoDoCliente(
  banco: Banco,
  dados: {
    pessoa: ReturnType<typeof pessoaDoCliente>
    numeroDocumento: string
    valor: number
    observacao: string
    origem: string
    origemId: string
    origemPagamento: ReturnType<typeof origemDoCredito>
  }
): Registro {
  const contasPagar = colecao(banco, 'contasAPagar')
  const credito: Registro = {
    ...novaConta({
      codigo: proximoCodigo(banco, contasPagar, 'CP'),
      pessoa: dados.pessoa,
      plano: plano(banco, /devolu|reembolso/i, '2.9'),
      numeroDocumento: dados.numeroDocumento,
      vencimento: hojeLocal(),
      valor: dados.valor,
      pago: false,
      observacao: dados.observacao,
      origem: dados.origem,
      origemId: dados.origemId,
    }),
    // Tipo "crédito": o cliente usa nas próximas compras; ao usar, é baixado daqui.
    tipo: 'credito',
    creditoCliente: true,
    origemPagamento: dados.origemPagamento,
    numeroNota: null,
    valorImpostoRetido: 0,
    tipoTributo: null,
    codigoReceita: null,
    numeroReferencia: null,
  }
  contasPagar.push(credito)
  return credito
}

/**
 * O cliente pagou no banco um boleto com valor maior que o saldo do título (houve devolução ou
 * baixa depois de o boleto sair): o que passou é dele e vira crédito, não juros.
 */
export function creditoPorBoletoAMais(banco: Banco, titulo: Registro, valor: number, baixaId: string): Registro {
  const pedido = colecao(banco, 'pedidosVenda').find((p) => p.id === titulo.origemId)
  const daConta = titulo.pessoa as ReturnType<typeof pessoaDoCliente> | null
  return criarCreditoDoCliente(banco, {
    // O crédito é achado pelo CPF/CNPJ: título sem o documento gravado busca no cadastro.
    pessoa: daConta?.documento
      ? daConta
      : pessoaDoCliente(banco, { id: '', clienteId: titulo.pessoaId ?? daConta?.id ?? null, clienteNome: daConta?.nome ?? '' }),
    numeroDocumento: `BOL ${titulo.codigo}`,
    valor: arred(valor),
    observacao: `Crédito do cliente: o boleto do título ${titulo.codigo} foi pago com valor maior que o devido (o título tinha sido abatido depois da emissão). Pode ser usado como pagamento nos próximos orçamentos.`,
    origem: 'boleto_a_mais',
    origemId: baixaId,
    origemPagamento: origemDoCredito({ forma: 'boleto' } as Parameters<typeof origemDoCredito>[0], pedido ? custoDaCondicaoDe(banco, pedido) : null),
  })
}
