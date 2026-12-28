/**
 * Motor da entrada de compras na API local: do caminhão à prateleira.
 * As telas (Entrada de Notas, Contagens de entrada e Auditoria de entradas) falam com ele por
 * lib/servidor/entrada-notas.ts; a antiga tela Recebimento de compras não existe mais.
 *
 *   1. Importar o XML da NF-e do fornecedor.
 *   2. Ligar cada item da nota a um produto do cadastro (o sistema lembra a ligação por
 *      fornecedor e já liga sozinho por código de barras, SKU ou ligação anterior).
 *   3. Liberar para a conferência.
 *   4. Conferência às cegas: quem confere digita o que contou sem ver a quantidade da nota.
 *   5. Bateu: entra no estoque e nascem as ordens de guarda. Não bateu: o recebimento fica
 *      divergente, e alguém decide entre recontar ou aceitar a contagem (com motivo).
 *      Para aceitar é preciso escolher como fica a diferença:
 *        - resolver com o fornecedor por contato: dá entrada e deixa a pendência aberta;
 *        - nota de devolução: gera a NF de devolução do que faltou e a conta a receber do
 *          fornecedor, e só dá entrada depois de anexada a foto da nota assinada pelo motorista.
 *
 * Na entrada o sistema também, sem ninguém redigitar:
 *   - dá baixa no pedido de compra ligado (recebido parcial ou total);
 *   - cria as contas a pagar pelas duplicatas da nota (ou pela condição do pedido);
 *   - atualiza o custo do produto pelo custo médio (valor do item + IPI, ST, frete e
 *     despesas, menos desconto).
 *
 * Nem toda nota vira estoque: uso e consumo, equipamento da empresa e mercadoria que já tinha sido
 * recebida antes só geram as contas a pagar (ver entradaSemEstoque).
 *
 * Fica de fora (etapas do backend completo): fiscal/CFOP, crédito de impostos no custo,
 * CT-e e preço de venda.
 */
import { numeroRecebido } from '@/lib/numero-brasileiro'
import { conversaoDaNota, fatorDaLinha, normalizarUnidade, type ConversaoDaNota } from '@/lib/embalagem-compra'
import { colecao, novoId, proximoNumero, type Banco, type Registro } from '@/lib/servidor/banco-json'
import { planoEhDespesa, planoEhSubgrupo, type PlanoCatalogo } from '@/lib/plano-financeiro'
import { destinoDaNota, ROTULO_DESTINO, type DestinoDaNota } from '@/lib/servidor/destino-nota'
import { pagamentoPeloCfop } from '@/lib/servidor/pagamento-cfop'
import { areaDoGalpao, areaDoTipo, galpaoDoEndereco } from '@/lib/servidor/caminho-wms'
import { itensQueSaem, movimentar, produtoDoItem } from '@/lib/servidor/estoque'
import { ehEncomenda, etapaDoPedido } from '@/lib/logistica'
import { parametrosLogisticaDe } from '@/lib/servidor/parametros-logistica'
import { pedidosDaLogistica } from '@/lib/servidor/partes-pedido'
import { controlaEndereco, moverSaldo, novaRequisicao, saldoNoEndereco, separadoNaExpedicao } from '@/lib/servidor/estoque-enderecos'
import { novaConta, plano, proximoCodigo } from '@/lib/servidor/financeiro-vendas'
import { modoHomologacao } from '@/lib/servidor/homologacao'
import { gerarNotaDevolucaoCompra } from '@/lib/servidor/notas-fiscais'
import { envioIncerto, type SituacaoSefaz } from '@/lib/notas-fiscais'
import { recorrenciaDaNota, vencimentoDaRecorrencia } from '@/lib/servidor/recorrencias-financeiras'
import { gerarGuarda } from '@/lib/servidor/wms-operacoes'

export class ErroRecebimentoCompra extends Error {
  constructor(mensagem: string, public status = 400) {
    super(mensagem)
  }
}

export type StatusRecebimento = 'vinculo' | 'conferencia' | 'divergente' | 'devolucao' | 'concluido' | 'cancelado'

export const ROTULO_STATUS_RECEBIMENTO: Record<StatusRecebimento, string> = {
  vinculo: 'Ligar itens aos produtos',
  conferencia: 'Aguardando conferência',
  divergente: 'Contagem diferente da nota',
  devolucao: 'Aguardando foto da devolução assinada',
  concluido: 'Recebido',
  cancelado: 'Cancelado',
}

export type ItemRecebimento = {
  id: string
  numeroItem: number
  codigoFornecedor: string
  descricao: string
  ean: string | null
  ncm: string | null
  unidade: string
  /** Quantidade na unidade da nota. */
  quantidade: number
  valorUnitario: number
  valorTotal: number
  /** Custo de aquisição do item: valor + IPI + ST + frete + despesas − desconto. */
  custoTotal: number
  /** Parcelas do custo e tributos destacados na nota (R$ do item inteiro). Notas antigas não têm. */
  detalheCusto?: DetalheCustoDaNota
  produtoId: string | null
  /** Quantas unidades de estoque vale uma unidade da nota (ex.: caixa com 12 = 12). */
  fator: number
  /** Ligado sozinho em unidade diferente da do produto: falta alguém dizer quantas unidades há em cada uma. */
  conversaoPendente?: boolean
  /** Produto com o SKU igual ao código do fornecedor: só um palpite, espera confirmação. */
  sugestaoProdutoId?: string | null
  /** Contado na unidade de estoque; null = ainda não contado. */
  qtdContada: number | null
  /** Frete do CT-e (FOB) por unidade de estoque, posto depois da entrada (lib/servidor/frete-cte.ts). */
  freteCtePorUnidade?: number
}

export type DetalheCustoDaNota = {
  desconto: number
  frete: number
  /** Seguro e outras despesas acessórias. */
  outras: number
  ipi: number
  st: number
  /** Tributos destacados pelo fornecedor (viram crédito conforme o regime e o NCM). */
  icms: number
  pis: number
  cofins: number
  cbsIbs: number
  /** Só a CBS destacada (a Precificação ainda não usa o IBS). Notas importadas antes não têm. */
  cbs?: number
}

const LIMITE_XML = 3_000_000
const arred = (v: number) => Math.round(v * 1000) / 1000
const dinheiro = (v: number) => Math.round(v * 100) / 100
const agora = () => new Date().toISOString()
const soDigitos = (v: unknown) => String(v ?? '').replace(/\D/g, '')
const numero = (v: unknown) => Number(String(v ?? '').trim().replace(',', '.'))

// ─── XML da NF-e ─────────────────────────────────────────────────────────────

const ENTIDADES: Record<string, string> = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&apos;': "'" }
const decodificar = (t: string) => t.replace(/&(amp|lt|gt|quot|apos);/g, (e) => ENTIDADES[e] ?? e)
const padraoTag = (nome: string, global = false) =>
  new RegExp(`<(?:\\w+:)?${nome}(?:\\s[^>]*)?>([\\s\\S]*?)</(?:\\w+:)?${nome}>`, global ? 'g' : '')
const tag = (xml: string, nome: string) => {
  const m = padraoTag(nome).exec(xml)
  return m ? decodificar(m[1].trim()) : ''
}
const blocos = (xml: string, nome: string) => [...xml.matchAll(padraoTag(nome, true))].map((m) => m[1])

/** vencimento vazio = o XML não trouxe a data: quem dá a entrada preenche (ver definirVencimentos). */
export type Duplicata = { numero: string; vencimento: string; valor: number; faltouNoXml?: boolean }

export type NotaLida = {
  chaveAcesso: string
  numeroNota: string
  serie: string
  emitidaEm: string | null
  fornecedorNome: string
  fornecedorCnpj: string
  valorTotal: number
  duplicatas: Duplicata[]
  /** CNPJ ou CPF de quem a nota diz que comprou ('' = o XML não traz). */
  destinatarioDocumento: string
  destinatarioNome: string
  /** tpAmb: 1 produção, 2 homologação. finNFe: 4 devolução. tpNF: 0 entrada do próprio emitente. */
  ambiente: string
  finalidade: string
  tipoOperacao: string
  /** Formas de pagamento (tPag). 90 = sem pagamento. */
  pagamentos: string[]
  itens: Omit<ItemRecebimento, 'id' | 'produtoId' | 'fator' | 'conversaoPendente' | 'sugestaoProdutoId' | 'qtdContada'>[]
}

/** Lê o XML da NF-e (nota ou nfeProc). Lança ErroRecebimentoCompra com o que faltou. */
export function lerXmlNfe(xml: string): NotaLida {
  const texto = String(xml ?? '').trim()
  if (!texto) throw new ErroRecebimentoCompra('Escolha o arquivo XML da nota.')
  if (texto.length > LIMITE_XML) throw new ErroRecebimentoCompra('O arquivo é grande demais para ser o XML de uma nota.')
  if (!/<(?:\w+:)?infNFe[\s>]/.test(texto)) throw new ErroRecebimentoCompra('Este arquivo não é o XML de uma NF-e (não achei a nota dentro dele).')
  const chave = soDigitos(/<(?:\w+:)?infNFe[^>]*\bId="NFe(\d{44})"/.exec(texto)?.[1] ?? tag(texto, 'chNFe'))
  if (chave.length !== 44) throw new ErroRecebimentoCompra('Não achei a chave de acesso (44 números) no XML.')
  const emitente = blocos(texto, 'emit')[0] ?? ''
  const destinatario = blocos(texto, 'dest')[0] ?? ''
  const identificacao = blocos(texto, 'ide')[0] ?? ''
  const fornecedorCnpj = soDigitos(tag(emitente, 'CNPJ') || tag(emitente, 'CPF'))
  const itens = blocos(texto, 'det').map((det, i) => {
    const prod = blocos(det, 'prod')[0] ?? det
    const ean = soDigitos(tag(prod, 'cEAN'))
    const quantidade = numero(tag(prod, 'qCom'))
    return {
      numeroItem: i + 1,
      codigoFornecedor: tag(prod, 'cProd'),
      descricao: tag(prod, 'xProd'),
      ean: ean.length >= 8 ? ean : null,
      ncm: tag(prod, 'NCM') || null,
      unidade: tag(prod, 'uCom') || 'UN',
      quantidade: Number.isFinite(quantidade) ? arred(quantidade) : 0,
      valorUnitario: numero(tag(prod, 'vUnCom')) || 0,
      valorTotal: numero(tag(prod, 'vProd')) || 0,
      custoTotal: dinheiro(
        (numero(tag(prod, 'vProd')) || 0) -
          (numero(tag(prod, 'vDesc')) || 0) +
          (numero(tag(prod, 'vFrete')) || 0) +
          (numero(tag(prod, 'vSeg')) || 0) +
          (numero(tag(prod, 'vOutro')) || 0) +
          (numero(tag(det, 'vIPI')) || 0) +
          (numero(tag(det, 'vICMSST')) || 0) +
          (numero(tag(det, 'vFCPST')) || 0)
      ),
      detalheCusto: {
        desconto: dinheiro(numero(tag(prod, 'vDesc')) || 0),
        frete: dinheiro(numero(tag(prod, 'vFrete')) || 0),
        outras: dinheiro((numero(tag(prod, 'vSeg')) || 0) + (numero(tag(prod, 'vOutro')) || 0)),
        ipi: dinheiro(numero(tag(det, 'vIPI')) || 0),
        // ICMS ST cobrado na nota, com o Fundo de Combate à Pobreza do ST.
        st: dinheiro((numero(tag(det, 'vICMSST')) || 0) + (numero(tag(det, 'vFCPST')) || 0)),
        // Fornecedor do Simples destaca o crédito em vCredICMSSN.
        icms: dinheiro(numero(tag(det, 'vICMS')) || numero(tag(det, 'vCredICMSSN')) || 0),
        pis: dinheiro(numero(tag(det, 'vPIS')) || 0),
        cofins: dinheiro(numero(tag(det, 'vCOFINS')) || 0),
        cbsIbs: dinheiro((numero(tag(det, 'vCBS')) || 0) + (numero(tag(det, 'vIBS')) || 0)),
        cbs: dinheiro(numero(tag(det, 'vCBS')) || 0),
      },
    }
  })
  if (!itens.length) throw new ErroRecebimentoCompra('A nota não tem itens.')
  const semQuantidade = itens.find((i) => !(i.quantidade > 0))
  if (semQuantidade) throw new ErroRecebimentoCompra(`Item ${semQuantidade.numeroItem} (${semQuantidade.descricao}) está sem quantidade no XML.`)
  const total = blocos(texto, 'ICMSTot')[0] ?? ''
  const parcelas = blocos(blocos(texto, 'cobr')[0] ?? '', 'dup')
    .map((d) => ({ numero: tag(d, 'nDup'), vencimento: tag(d, 'dVenc').slice(0, 10), valor: dinheiro(numero(tag(d, 'vDup')) || 0) }))
    .filter((d) => d.valor > 0)
  return {
    chaveAcesso: chave,
    numeroNota: tag(texto, 'nNF'),
    serie: tag(texto, 'serie'),
    emitidaEm: tag(texto, 'dhEmi') || tag(texto, 'dEmi') || null,
    fornecedorNome: tag(emitente, 'xNome') || 'Fornecedor sem nome no XML',
    fornecedorCnpj,
    valorTotal: numero(tag(total, 'vNF')) || arred(itens.reduce((s, i) => s + i.valorTotal, 0)),
    duplicatas: parcelas.map((d) => (dataValida(d.vencimento) ? d : { ...d, vencimento: '', faltouNoXml: true })),
    destinatarioDocumento: soDigitos(tag(destinatario, 'CNPJ') || tag(destinatario, 'CPF')),
    destinatarioNome: tag(destinatario, 'xNome'),
    ambiente: tag(identificacao, 'tpAmb'),
    finalidade: tag(identificacao, 'finNFe'),
    tipoOperacao: tag(identificacao, 'tpNF'),
    pagamentos: blocos(blocos(texto, 'pag')[0] ?? '', 'detPag').map((p) => tag(p, 'tPag')).filter(Boolean),
    itens,
  }
}

type EmitenteDaNota = Record<'nome' | 'nomeFantasia' | 'ie' | 'im' | 'telefone' | 'cep' | 'logradouro' | 'numero' | 'complemento' | 'bairro' | 'cidade' | 'estado' | 'codigoIbge', string> & { simplesNacional: boolean }

/** Dados do fornecedor que vêm no XML, para cadastrá-lo sem redigitar. */
export function lerEmitente(xml: unknown): EmitenteDaNota {
  const emitente = blocos(String(xml ?? ''), 'emit')[0] ?? ''
  const endereco = blocos(emitente, 'enderEmit')[0] ?? ''
  return {
    nome: tag(emitente, 'xNome'),
    nomeFantasia: tag(emitente, 'xFant'),
    ie: tag(emitente, 'IE'),
    im: tag(emitente, 'IM'),
    telefone: soDigitos(tag(endereco, 'fone')),
    cep: soDigitos(tag(endereco, 'CEP')),
    logradouro: tag(endereco, 'xLgr'),
    numero: tag(endereco, 'nro'),
    complemento: tag(endereco, 'xCpl'),
    bairro: tag(endereco, 'xBairro'),
    cidade: tag(endereco, 'xMun'),
    estado: tag(endereco, 'UF'),
    codigoIbge: soDigitos(tag(endereco, 'cMun')),
    simplesNacional: ['1', '2', '4'].includes(tag(emitente, 'CRT')),
  }
}

/** Transportadora e volumes escritos na nota ('' e 0 = não informados). */
export function lerTransporte(xml: unknown): { transportadora: string; volumes: number } {
  const transporte = blocos(String(xml ?? ''), 'transp')[0] ?? ''
  return {
    transportadora: tag(blocos(transporte, 'transporta')[0] ?? '', 'xNome'),
    volumes: blocos(transporte, 'vol').reduce((s, v) => s + (numero(tag(v, 'qVol')) || 0), 0),
  }
}

// ─── Regras ──────────────────────────────────────────────────────────────────

const itensDe = (r: Registro) => (r.itens as ItemRecebimento[] | undefined) ?? []
/** Quantidade esperada na unidade de estoque. */
export const esperado = (i: ItemRecebimento) => arred(i.quantidade * (i.fator || 1))

export function evento(r: Registro, acao: string, texto: string, usuario: Registro) {
  const lista = (r.eventos as Record<string, unknown>[] | undefined) ?? []
  lista.push({ id: novoId(), acao, texto, usuarioId: String(usuario.id ?? ''), usuarioNome: String(usuario.nome ?? 'Sistema'), em: agora() })
  r.eventos = lista
  r.updatedAt = agora()
}

const mesmoCodigo = (a: unknown, b: unknown) => String(a ?? '').trim() !== '' && String(a).trim().toUpperCase() === String(b ?? '').trim().toUpperCase()

const vinculoLembrado = (banco: Banco, fornecedorCnpj: unknown, codigoFornecedor: string) =>
  fornecedorCnpj && codigoFornecedor
    ? colecao(banco, 'vinculosFornecedor').find((v) => v.fornecedorCnpj === fornecedorCnpj && v.codigoFornecedor === codigoFornecedor)
    : undefined

/**
 * Conversão guardada da última vez, quando dá para confiar nela. A tela antiga não perguntava a
 * embalagem e gravava 1: esse 1 só vale se alguém confirmou depois.
 */
function fatorLembrado(lembrado: Registro | undefined, produtoId: unknown, unidade: string): number | null {
  if (!lembrado || lembrado.produtoId !== produtoId) return null
  if (lembrado.unidade && normalizarUnidade(lembrado.unidade) !== normalizarUnidade(unidade)) return null
  const fator = Number(lembrado.fator) || 0
  return fator > 0 && (fator !== 1 || lembrado.conversaoConfirmada === true) ? fator : null
}

/** Conversão de uma unidade da nota: a lembrada deste fornecedor ou a do cadastro do produto. */
function conversaoDoItem(banco: Banco, produto: Registro, fornecedorId: unknown, fornecedorCnpj: unknown, item: { codigoFornecedor: string; unidade: string }): ConversaoDaNota {
  const lembrado = fatorLembrado(vinculoLembrado(banco, fornecedorCnpj, item.codigoFornecedor), produto.id, item.unidade)
  return lembrado ? { fator: lembrado, confirmar: false } : conversaoDaNota(produto, fornecedorId, item.unidade)
}

/**
 * Liga sozinho: ligação já usada com este fornecedor, código do fornecedor no cadastro do produto,
 * código de barras. O código do fornecedor igual ao SKU da loja é coincidência comum (os dois
 * usam números curtos): vira só sugestão, para a pessoa confirmar.
 */
function sugerirProduto(
  banco: Banco,
  fornecedor: { id?: unknown; cnpj: string },
  item: { codigoFornecedor: string; ean: string | null; unidade: string }
): { produtoId: string; fator: number; conversaoPendente: boolean } | { sugestaoProdutoId: string } | null {
  const produtos = colecao(banco, 'produtos').filter((p) => p.ativo !== false)
  const lembrado = vinculoLembrado(banco, fornecedor.cnpj, item.codigoFornecedor)
  const peloVinculo = lembrado ? produtos.find((p) => p.id === lembrado.produtoId) : undefined
  const peloCadastro = produtos.filter((p) =>
    ((p.fornecedores as Record<string, unknown>[] | undefined) ?? []).some((f) => fornecedor.id && f.fornecedorPessoaId === fornecedor.id && mesmoCodigo(f.codigoFornecedor, item.codigoFornecedor))
  )
  const porEan = item.ean ? produtos.find((p) => soDigitos(p.codigoBarras) === item.ean) : undefined
  const achado = peloVinculo ?? (peloCadastro.length === 1 ? peloCadastro[0] : undefined) ?? porEan
  if (achado) {
    const { fator, confirmar } = conversaoDoItem(banco, achado, fornecedor.id, fornecedor.cnpj, item)
    return { produtoId: achado.id, fator, conversaoPendente: confirmar }
  }
  const porSku = produtos.find((p) => mesmoCodigo(p.sku, item.codigoFornecedor))
  return porSku ? { sugestaoProdutoId: porSku.id } : null
}

// ─── Pedido de compra, contas a pagar e custo ───────────────────────────────

/** Só pedido aprovado recebe mercadoria ("enviado" ainda aguarda aprovação). */
const PEDIDO_ABERTO = ['aprovado', 'parcial']
type ItemPedido = Record<string, unknown> & { produtoId?: string; codigoOriginal?: string; quantidade?: unknown; qtdRecebida?: number }
const itensDoPedido = (p: Registro) => (p.itens as ItemPedido[] | undefined) ?? []
/** Unidades de estoque em cada unidade da linha do pedido (pedido em caixas: unidades por caixa). */
const fatorDoPedido = (banco: Banco, pedido: Registro, linha: ItemPedido) =>
  fatorDaLinha(linha, colecao(banco, 'produtos').find((p) => p.id === linha.produtoId), pedido.fornecedorPessoaId, pedido.descricao)
/** Quantidade recebida, na unidade da linha: 1 unidade avulsa de uma caixa com 12 é 0,083333. */
const arredEmbalagem = (v: number) => Math.round(v * 1e6) / 1e6

/** Pedidos de compra do fornecedor da nota que ainda esperam mercadoria. */
export function pedidosAbertosDoFornecedor(banco: Banco, r: Registro): Registro[] {
  if (!r.fornecedorId) return []
  return colecao(banco, 'pedidosCompra')
    .filter((p) => p.fornecedorPessoaId === r.fornecedorId && PEDIDO_ABERTO.includes(String(p.status)))
    .sort((a, b) => (Number(a.numero) || 0) - (Number(b.numero) || 0))
}

/** Liga (ou solta) o pedido de compra. Os itens ainda soltos são ligados pelo código do fornecedor no pedido. */
export function ligarPedido(banco: Banco, r: Registro, corpo: Record<string, unknown>, usuario: Registro) {
  exigirStatus(r, ['vinculo', 'conferencia', 'divergente'], 'trocar o pedido de compra')
  const id = String(corpo.pedidoCompraId ?? '').trim()
  if (!id) {
    r.pedidoCompraId = null
    r.pedidoCompraNumero = null
    evento(r, 'pedido', 'Recebimento sem pedido de compra.', usuario)
    return
  }
  const pedido = pedidosAbertosDoFornecedor(banco, r).find((p) => p.id === id)
  const semAprovacao = !pedido ? colecao(banco, 'pedidosCompra').find((p) => p.id === id && p.status === 'enviado') : undefined
  if (semAprovacao) {
    throw new ErroRecebimentoCompra(
      `O pedido de compra nº ${semAprovacao.numero} ainda aguarda aprovação. Aprove-o em Compras › Pedidos de compra para ligar à nota, ou siga com a nota sem pedido.`,
      409
    )
  }
  if (!pedido) throw new ErroRecebimentoCompra('Escolha um pedido de compra aprovado deste fornecedor que ainda espera mercadoria.')
  r.pedidoCompraId = pedido.id
  r.pedidoCompraNumero = pedido.numero
  let ligados = 0
  if (r.status === 'vinculo') {
    for (const item of itensDe(r).filter((i) => !i.produtoId && i.codigoFornecedor)) {
      const doPedido = itensDoPedido(pedido).find((p) => p.produtoId && String(p.codigoOriginal ?? '').toUpperCase() === item.codigoFornecedor.toUpperCase())
      const produto = doPedido ? colecao(banco, 'produtos').find((p) => p.id === doPedido.produtoId) : undefined
      if (!produto) continue
      const { fator, confirmar } = conversaoDoItem(banco, produto, r.fornecedorId, r.fornecedorCnpj, item)
      item.produtoId = produto.id
      item.fator = arred(fator)
      item.conversaoPendente = confirmar
      item.sugestaoProdutoId = null
      ligados++
    }
  }
  evento(r, 'pedido', `Ligado ao pedido de compra nº ${pedido.numero}.${ligados ? ` ${ligados} item(ns) ligado(s) pelo código do fornecedor no pedido.` : ''}`, usuario)
}

export type AchadoDaNegociacao = {
  categoria: 'fora_pedido' | 'preco' | 'pedido'
  severidade: 'aviso'
  mensagem: string
  produto?: string
  valorNf?: number
  valorPedido?: number
  numeroPedido?: number
}

/**
 * Compara a nota com o pedido de compra ligado: preço unitário (os dois na unidade de estoque,
 * já com o desconto do pedido) e itens que vieram na nota sem estar no pedido. São avisos: a
 * entrada não trava por eles, mas a diferença aparece antes do contas a pagar.
 */
export function achadosDaNegociacao(banco: Banco, r: Registro): AchadoDaNegociacao[] {
  const pedido = colecao(banco, 'pedidosCompra').find((p) => p.id === r.pedidoCompraId)
  if (!pedido) return []
  const numeroPedido = Number(pedido.numero) || undefined
  const achados: AchadoDaNegociacao[] = []
  if (pedido.status === 'cancelado') {
    achados.push({ categoria: 'pedido', severidade: 'aviso', numeroPedido, mensagem: `O pedido de compra nº ${pedido.numero} está cancelado. Escolha outro pedido ou siga sem pedido.` })
  }
  const produtos = colecao(banco, 'produtos')
  const moeda = (v: number) => `R$ ${v.toFixed(2).replace('.', ',')}`
  for (const item of itensDe(r)) {
    if (!item.produtoId) continue
    const nome = String(produtos.find((p) => p.id === item.produtoId)?.nomeVenda ?? item.descricao)
    const linhas = itensDoPedido(pedido).filter((p) => p.produtoId === item.produtoId)
    if (!linhas.length) {
      achados.push({ categoria: 'fora_pedido', severidade: 'aviso', produto: nome, numeroPedido, mensagem: `${nome} veio na nota e não está no pedido #${pedido.numero}.` })
      continue
    }
    const fator = Number(item.fator) > 0 ? Number(item.fator) : 1
    const precoNf = Math.round(((Number(item.valorUnitario) || 0) / fator) * 10000) / 10000
    // Preço combinado: o unitário do pedido menos o desconto da linha.
    const combinados = linhas.map((l) => {
      const cheio = numero(l.precoUnitario) || 0
      const qtd = numero(l.quantidade) || 0
      const descontoUnit = qtd > 0 && Number(l.valorDesconto) > 0 ? Number(l.valorDesconto) / qtd : (cheio * (Number(l.percentualDesconto) || 0)) / 100
      return Math.round(((cheio - descontoUnit) / fatorDoPedido(banco, pedido, l)) * 10000) / 10000
    })
    if (!precoNf || combinados.every((c) => !c)) continue
    // Mais de uma linha do produto: vale a de preço mais próximo.
    const precoPedido = combinados.reduce((melhor, c) => (Math.abs(c - precoNf) < Math.abs(melhor - precoNf) ? c : melhor))
    const diferenca = precoNf - precoPedido
    if (Math.abs(diferenca) < 0.005) continue
    const qtdEstoque = (Number(item.quantidade) || 0) * fator
    achados.push({
      categoria: 'preco',
      severidade: 'aviso',
      produto: nome,
      valorNf: precoNf,
      valorPedido: precoPedido,
      numeroPedido,
      mensagem: `${nome}: a nota cobra ${moeda(precoNf)} e o pedido #${pedido.numero} combinou ${moeda(precoPedido)} por unidade (${diferenca > 0 ? 'a mais' : 'a menos'}: ${moeda(Math.abs(diferenca) * qtdEstoque)} no item).`,
    })
  }
  return achados
}

/**
 * Soma o recebido nos itens do pedido de compra e muda a situação: parcial ou recebido.
 * A contagem é em unidades de estoque; `qtdRecebida` fica na unidade da linha (caixas).
 */
function baixarPedidoCompra(banco: Banco, r: Registro, recebido: (i: ItemRecebimento) => number = (i) => Number(i.qtdContada) || 0): string {
  const pedido = colecao(banco, 'pedidosCompra').find((p) => p.id === r.pedidoCompraId)
  if (!pedido) return ''
  // Pedido cancelado depois de ligado à nota continua cancelado: a mercadoria entra sem dar baixa nele.
  if (pedido.status === 'cancelado') {
    pedido.recebimentosAposCancelamento = [...((pedido.recebimentosAposCancelamento as unknown[] | undefined) ?? []), { id: r.id, numero: r.numero, numeroNota: r.numeroNota, em: agora() }]
    pedido.updatedAt = agora()
    return `Atenção: o pedido de compra nº ${pedido.numero} está cancelado. A mercadoria entrou, mas o pedido continua cancelado e não recebeu a baixa.`
  }
  const foraDoPedido: string[] = []
  for (const item of itensDe(r)) {
    let falta = recebido(item)
    if (falta <= 0) continue
    const linhas = itensDoPedido(pedido).filter((p) => p.produtoId === item.produtoId)
    if (!linhas.length) {
      foraDoPedido.push(item.descricao)
      continue
    }
    linhas.forEach((linha, n) => {
      const pedida = numero(linha.quantidade) || 0
      const fator = fatorDoPedido(banco, pedido, linha)
      const aberto = arred(Math.max(0, pedida - (Number(linha.qtdRecebida) || 0)) * fator)
      // O que passar do pedido fica na última linha do produto (aparece como recebido a mais).
      const parte = n === linhas.length - 1 ? falta : Math.min(falta, aberto)
      linha.qtdRecebida = arredEmbalagem((Number(linha.qtdRecebida) || 0) + parte / fator)
      falta = arred(falta - parte)
    })
  }
  const completo = itensDoPedido(pedido).every((p) => (Number(p.qtdRecebida) || 0) >= (numero(p.quantidade) || 0) - 1e-4)
  pedido.status = completo ? 'recebido' : 'parcial'
  pedido.recebimentos = [...((pedido.recebimentos as unknown[] | undefined) ?? []), { id: r.id, numero: r.numero, numeroNota: r.numeroNota, em: agora() }]
  pedido.updatedAt = agora()
  return (
    `Pedido de compra nº ${pedido.numero}: ${completo ? 'recebido por inteiro' : 'recebido em parte'}.` +
    (foraDoPedido.length ? ` Veio na nota e não estava no pedido: ${foraDoPedido.join('; ')}.` : '')
  )
}

export const hojeLocal = () => {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

function somarDias(iso: string, dias: number): string {
  const [a, m, d] = iso.slice(0, 10).split('-').map(Number)
  const data = new Date(a, m - 1, d + dias)
  return `${data.getFullYear()}-${String(data.getMonth() + 1).padStart(2, '0')}-${String(data.getDate()).padStart(2, '0')}`
}

/** Data AAAA-MM-DD que existe no calendário. */
function dataValida(v: unknown): boolean {
  const texto = String(v ?? '')
  if (!/^\d{4}-\d{2}-\d{2}$/.test(texto)) return false
  const d = new Date(`${texto}T12:00:00Z`)
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === texto
}

/** O fornecedor escreveu na nota "sem pagamento" (tPag 90) e não pôs duplicatas. */
export function declaradaSemPagamento(r: Registro): boolean {
  const pagamentos = (r.pagamentos as string[] | undefined) ?? []
  return pagamentos.length > 0 && pagamentos.every((p) => p === '90') && !((r.duplicatas as unknown[] | undefined) ?? []).length
}

/** Decide o CFOP: venda sempre tem pagamento e bonificação nunca. Nos outros, vale o que a nota declarou, a não ser que alguém tenha dito que há o que pagar. */
export function notaSemPagamento(r: Registro): boolean {
  const { tipo } = pagamentoPeloCfop(r)
  if (tipo !== 'outro') return tipo === 'bonificacao'
  return !r.pagamentoCombinado && declaradaSemPagamento(r)
}

/** Abaixo disso, "sem pagamento" costuma ser brinde ou amostra e não vale a pergunta. */
const VALOR_QUE_PEDE_CONFERENCIA = 500

/** A nota diz "sem pagamento", mas tem valor alto: alguém confirma, para não esquecer uma conta. */
export const pagamentoParaConferir = (r: Registro) =>
  pagamentoPeloCfop(r).tipo === 'outro' && notaSemPagamento(r) && !r.recorrenciaFinanceiraId && !r.semPagamentoConfirmadoPor && (Number(r.valorTotal) || 0) >= VALOR_QUE_PEDE_CONFERENCIA

export function exigirPagamentoConferido(r: Registro) {
  if (pagamentoParaConferir(r)) throw new ErroRecebimentoCompra(`A NF ${r.numeroNota} diz "sem pagamento" e vale ${reais(Number(r.valorTotal) || 0)}. Confirme se não há nada a pagar antes de continuar.`, 409)
}

/** Resposta de quem conferiu a nota "sem pagamento": não há nada a pagar, ou há pagamento combinado. Pode ser corrigida até a nota sair do preparo. */
export function confirmarPagamento(r: Registro, corpo: Record<string, unknown>, usuario: Registro) {
  exigirStatus(r, ['vinculo'], 'conferir o pagamento')
  const { tipo } = pagamentoPeloCfop(r)
  if (tipo === 'venda') throw new ErroRecebimentoCompra('O CFOP desta nota é de venda: ela sempre tem pagamento. Informe as datas e os valores das parcelas.', 409)
  if (tipo === 'bonificacao') throw new ErroRecebimentoCompra('O CFOP desta nota é de bonificação: ela não tem pagamento.', 409)
  if (!declaradaSemPagamento(r)) throw new ErroRecebimentoCompra('O pagamento desta nota já veio definido pelo fornecedor.', 409)
  if (typeof corpo.haPagamento !== 'boolean') throw new ErroRecebimentoCompra('Diga se há ou não pagamento combinado com o fornecedor.')
  if (corpo.haPagamento) {
    r.pagamentoCombinado = true
    r.semPagamentoConfirmadoPor = null
    evento(r, 'pagamento', 'A nota diz "sem pagamento", mas há pagamento combinado: falta informar as parcelas.', usuario)
  } else {
    r.pagamentoCombinado = false
    r.vencimentoInformado = null
    r.parcelasInformadas = null
    r.semPagamentoConfirmadoPor = String(usuario.nome ?? '') || 'Sistema'
    evento(r, 'pagamento', 'Confirmado: não há nada a pagar por esta nota.', usuario)
  }
}

/**
 * Parcelas a pagar: as duplicatas da nota; sem elas, as que quem dá a entrada informou (definirParcelas) ou
 * a condição do pedido de compra
 * ("30/60/90" = dias depois da emissão); sem nada, uma parcela só, com o vencimento que quem dá a
 * entrada informar. Vencimento vazio = falta preencher, e a nota não anda (exigirVencimentos).
 */
export function parcelasDaNota(banco: Banco, r: Registro): { parcelas: Duplicata[]; fonte: 'nota' | 'informada' | 'pedido' | 'sem_prazo' | 'sem_pagamento' } {
  // Bonificação: nem com parcelas escritas na nota (avisoDasParcelas conta para quem confere).
  if (pagamentoPeloCfop(r).tipo === 'bonificacao') return { parcelas: [], fonte: 'sem_pagamento' }
  const daNota = (r.duplicatas as Duplicata[] | undefined) ?? []
  if (daNota.length) return { parcelas: daNota, fonte: 'nota' }
  // Brinde, bonificação, amostra: o próprio fornecedor declarou que não há o que pagar.
  if (notaSemPagamento(r)) return { parcelas: [], fonte: 'sem_pagamento' }
  const informadas = (r.parcelasInformadas as Duplicata[] | null | undefined) ?? []
  if (informadas.length) return { parcelas: informadas, fonte: 'informada' }
  const total = dinheiro(Number(r.valorTotal) || 0)
  const pedido = colecao(banco, 'pedidosCompra').find((p) => p.id === r.pedidoCompraId)
  // Só vale condição escrita em dias ("30/60/90" ou "28"); texto vazio ou "à vista" cai na parcela única.
  const partes = String(pedido?.condicaoPagamento ?? '')
    .split('/')
    .map((d) => d.trim())
  const dias = partes.every((d) => /^\d{1,3}$/.test(d)) ? partes.map(Number) : []
  const emissao = /^\d{4}-\d{2}-\d{2}/.test(String(r.emitidaEm ?? '')) ? String(r.emitidaEm).slice(0, 10) : hojeLocal()
  if (dias.length) {
    const parte = Math.floor((total * 100) / dias.length) / 100
    return {
      fonte: 'pedido',
      parcelas: dias.map((d, i) => ({
        numero: String(i + 1).padStart(3, '0'),
        vencimento: somarDias(emissao, d),
        // A sobra dos centavos vai na última parcela.
        valor: i === dias.length - 1 ? dinheiro(total - parte * (dias.length - 1)) : parte,
      })),
    }
  }
  return { fonte: 'sem_prazo', parcelas: total > 0 ? [{ numero: '001', vencimento: String(r.vencimentoInformado ?? ''), valor: total, faltouNoXml: true }] : [] }
}

const reais = (v: number) => `R$ ${v.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

/** O que falta preencher de vencimento para a nota dar entrada; vazio quando não falta nada. */
export function faltaVencimento(banco: Banco, r: Registro): string {
  // Despesa recorrente vence no dia cadastrado na recorrência.
  if (r.recorrenciaFinanceiraId) return ''
  const { parcelas, fonte } = parcelasDaNota(banco, r)
  const faltam = parcelas.filter((p) => !p.vencimento)
  if (!faltam.length) return ''
  if (fonte === 'sem_prazo') return `Falta informar as datas e os valores das parcelas da NF ${r.numeroNota}, de ${reais(Number(r.valorTotal) || 0)}. Preencha em Entrada de Notas, no quadro “Parcelas a pagar”.`
  const quais = faltam.map((p) => `parcela ${p.numero || 'sem número'} de ${reais(p.valor)}`).join(', ')
  return `Falta o vencimento de ${faltam.length === 1 ? '1 parcela' : `${faltam.length} parcelas`} da NF ${r.numeroNota} (${quais}). Preencha em Entrada de Notas, no quadro “Vencimento das parcelas”.`
}

export function exigirVencimentos(banco: Banco, r: Registro) {
  const falta = faltaVencimento(banco, r)
  if (falta) throw new ErroRecebimentoCompra(falta, 409)
}

/** Grava o vencimento das parcelas que vieram sem data. O que veio no XML ou do pedido de compra não muda aqui. */
export function definirVencimentos(banco: Banco, r: Registro, corpo: Record<string, unknown>, usuario: Registro) {
  exigirStatus(r, ['vinculo', 'conferencia', 'divergente', 'devolucao'], 'informar o vencimento')
  const { parcelas, fonte } = parcelasDaNota(banco, r)
  const emissao = String(r.emitidaEm ?? '').slice(0, 10)
  const enviadas = Array.isArray(corpo.parcelas) ? (corpo.parcelas as Record<string, unknown>[]) : []
  const novas: { parcela: Duplicata; vencimento: string }[] = []
  for (const e of enviadas) {
    const parcela = parcelas[Number(e?.indice)]
    if (!parcela?.faltouNoXml) throw new ErroRecebimentoCompra('Só dá para informar o vencimento das parcelas que vieram sem data.')
    const vencimento = String(e.vencimento ?? '').trim()
    const qual = `Parcela ${parcela.numero || Number(e.indice) + 1}`
    if (!dataValida(vencimento)) throw new ErroRecebimentoCompra(`${qual}: preencha a data de vencimento.`)
    if (dataValida(emissao) && vencimento < emissao) throw new ErroRecebimentoCompra(`${qual}: o vencimento não pode ser antes da emissão da nota (${emissao.split('-').reverse().join('/')}).`)
    novas.push({ parcela, vencimento })
  }
  if (!novas.length) throw new ErroRecebimentoCompra('Preencha a data de vencimento.')
  for (const n of novas) {
    if (fonte === 'sem_prazo') r.vencimentoInformado = n.vencimento
    else n.parcela.vencimento = n.vencimento
  }
  r.vencimentoInformadoPor = String(usuario.nome ?? '')
  evento(r, 'vencimento', `Vencimento informado: ${novas.map((n) => `parcela ${n.parcela.numero || 'única'} de ${reais(n.parcela.valor)} em ${n.vencimento.split('-').reverse().join('/')}`).join('; ')}.`, usuario)
}

/** Dá para informar data e valor das parcelas? Só quando o XML não trouxe duplicatas. */
export const parcelasEditaveis = (banco: Banco, r: Registro) =>
  ['vinculo', 'conferencia', 'divergente', 'devolucao'].includes(String(r.status)) && !r.recorrenciaFinanceiraId && ['sem_prazo', 'informada', 'pedido'].includes(parcelasDaNota(banco, r).fonte)

const MAXIMO_DE_PARCELAS = 60

/** Grava as datas e os valores das parcelas, digitados por quem dá a entrada, quando a nota não trouxe duplicatas. */
export function definirParcelas(banco: Banco, r: Registro, corpo: Record<string, unknown>, usuario: Registro) {
  exigirStatus(r, ['vinculo', 'conferencia', 'divergente', 'devolucao'], 'informar as parcelas')
  if (!parcelasEditaveis(banco, r)) throw new ErroRecebimentoCompra('As parcelas desta nota já vêm definidas e não mudam aqui.', 409)
  const enviadas = Array.isArray(corpo.parcelas) ? (corpo.parcelas as Record<string, unknown>[]) : []
  if (!enviadas.length) throw new ErroRecebimentoCompra('Informe pelo menos uma parcela.')
  if (enviadas.length > MAXIMO_DE_PARCELAS) throw new ErroRecebimentoCompra(`Informe no máximo ${MAXIMO_DE_PARCELAS} parcelas.`)
  const emissao = String(r.emitidaEm ?? '').slice(0, 10)
  const parcelas: Duplicata[] = enviadas.map((e, i) => {
    const vencimento = String(e?.vencimento ?? '').trim()
    const valor = dinheiro(numeroRecebido(e?.valor))
    if (!(valor > 0)) throw new ErroRecebimentoCompra(`Parcela ${i + 1}: informe um valor maior que zero.`)
    if (!dataValida(vencimento)) throw new ErroRecebimentoCompra(`Parcela ${i + 1}: preencha a data de vencimento.`)
    if (dataValida(emissao) && vencimento < emissao) throw new ErroRecebimentoCompra(`Parcela ${i + 1}: o vencimento não pode ser antes da emissão da nota (${emissao.split('-').reverse().join('/')}).`)
    return { numero: String(i + 1).padStart(3, '0'), vencimento, valor }
  })
  const total = dinheiro(Number(r.valorTotal) || 0)
  const falta = dinheiro(total - parcelas.reduce((s, p) => s + p.valor, 0))
  if (falta < 0) throw new ErroRecebimentoCompra(`As parcelas somam ${reais(-falta)} a mais que a nota, que é de ${reais(total)}. Corrija os valores.`)
  if (falta > 0 && !pagamentoPeloCfop(r).comBonificacao) throw new ErroRecebimentoCompra(`As parcelas somam ${reais(falta)} a menos que a nota, que é de ${reais(total)}. Corrija os valores.`)
  r.parcelasInformadas = parcelas
  r.vencimentoInformadoPor = String(usuario.nome ?? '')
  evento(r, 'vencimento', `Parcelas informadas: ${parcelas.map((p) => `${reais(p.valor)} em ${p.vencimento.split('-').reverse().join('/')}`).join('; ')}.`, usuario)
}

/**
 * Aviso quando as parcelas da nota não fecham com o total: o que
 * falta não vira conta a pagar sozinho. Não trava: a diferença pode ser entrada já paga ou desconto.
 */
export function avisoDasParcelas(r: Record<string, unknown>): string {
  const daNota = (r.duplicatas as Duplicata[] | undefined) ?? []
  if (!daNota.length) return ''
  const soma = dinheiro(daNota.reduce((s, d) => s + d.valor, 0))
  if (pagamentoPeloCfop(r as Registro).tipo === 'bonificacao') return `O CFOP é de bonificação, e a entrada não cria conta a pagar, mas a nota traz parcelas de ${reais(soma)}. Confira com o fornecedor se há cobrança.`
  const total = dinheiro(Number(r.valorTotal) || 0)
  const falta = dinheiro(total - soma)
  if (falta < 0.05) return ''
  return `As parcelas da nota somam ${reais(soma)} e a nota é de ${reais(total)}: ${reais(falta)} não entram sozinhos no contas a pagar. Se não for entrada já paga nem desconto, lance a diferença em Contas a Pagar.`
}

/** Cria as contas a pagar da nota (uma por parcela). Não repete se já foram criadas. */
function gerarContasAPagar(banco: Banco, r: Registro): { contas: Registro[]; fonte: string } {
  const contas = colecao(banco, 'contasAPagar')
  if (contas.some((c) => c.origem === 'recebimento_compra' && c.origemId === r.id)) return { contas: [], fonte: 'ja_criadas' }
  const hoje = hojeLocal()
  // Nota casada com recorrência: sem duplicatas (ou com alguma sem data), vence no dia da recorrência; o plano é o dela.
  const recorrencia = r.recorrenciaFinanceiraId ? colecao(banco, 'recorrenciasFinanceiras').find((x) => x.id === r.recorrenciaFinanceiraId) : undefined
  const daNota = parcelasDaNota(banco, r)
  const total = dinheiro(Number(r.valorTotal) || 0)
  const emissao = /^\d{4}-\d{2}-\d{2}/.test(String(r.emitidaEm ?? '')) ? String(r.emitidaEm).slice(0, 10) : hoje
  const { parcelas, fonte }: { parcelas: Duplicata[]; fonte: string } =
    recorrencia && pagamentoPeloCfop(r).tipo !== 'bonificacao' && (daNota.fonte !== 'nota' || daNota.parcelas.some((p) => !p.vencimento))
      ? { fonte: 'recorrencia', parcelas: total > 0 ? [{ numero: '001', vencimento: vencimentoDaRecorrencia(emissao, Number(recorrencia.diaVencimento) || 1), valor: total }] : [] }
      : daNota
  const fornecedor = colecao(banco, 'fornecedores').find((f) => f.id === r.fornecedorId)
  const planoDaRecorrencia = recorrencia?.planoFinanceiroId ? colecao(banco, 'planosFinanceiros').find((p) => p.id === recorrencia.planoFinanceiroId) : undefined
  const { destino } = destinoDaNota(r)
  // Sem escolha de quem confirmou, vale o plano do cadastro do fornecedor, quando ele tem um só.
  const planosDoFornecedor = (fornecedor?.planosFinanceirosIds as string[] | undefined) ?? []
  const planoDaDespesa = r.planoFinanceiroId ?? (planosDoFornecedor.length === 1 ? planosDoFornecedor[0] : null)
  const planoCompras =
    planoDaRecorrencia ??
    (recorrencia
      ? undefined
      : destino !== 'revenda'
        ? colecao(banco, 'planosFinanceiros').find((p) => p.id === planoDaDespesa && p.ativo !== false)
        : colecao(banco, 'planosFinanceiros').find((p) => /compra de mercadoria/i.test(String(p.nome ?? ''))) ?? colecao(banco, 'planosFinanceiros').find((p) => String(p.codigo ?? '') === '2.1.1'))
  const descricaoRecorrencia = recorrencia ? String(recorrencia.descricao ?? '').trim() : ''
  const criadas: Registro[] = []
  let maior = contas.reduce((m, c) => Math.max(m, Number(String(c.codigo ?? '').replace(/\D/g, '')) || 0), 0)
  for (const p of parcelas) {
    const codigo = `CP${String(++maior).padStart(5, '0')}`
    const conta: Registro = {
      id: novoId(),
      codigo,
      codigoExibicao: codigo,
      tipo: 'duplicata',
      tipoTributo: null,
      codigoReceita: null,
      numeroReferencia: null,
      pessoaId: (r.fornecedorId as string) ?? null,
      pessoa: {
        id: (r.fornecedorId as string) ?? null,
        nome: String(fornecedor?.razaoSocial ?? fornecedor?.nome ?? r.fornecedorNome ?? ''),
        nomeFantasia: (fornecedor?.nomeFantasia as string) ?? null,
        documento: String(fornecedor?.cnpj ?? fornecedor?.cpf ?? r.fornecedorCnpj ?? ''),
      },
      planoFinanceiroId: planoCompras?.id ?? null,
      planoFinanceiro: planoCompras ? { id: planoCompras.id, codigo: planoCompras.codigo, nome: planoCompras.nome } : null,
      origem: 'recebimento_compra',
      origemId: r.id,
      numeroNota: r.numeroNota,
      numeroDocumento: `NF ${r.numeroNota}${parcelas.length > 1 ? ` ${p.numero || criadas.length + 1}/${parcelas.length}` : ''}`,
      dataEmissao: /^\d{4}-\d{2}-\d{2}/.test(String(r.emitidaEm ?? '')) ? String(r.emitidaEm).slice(0, 10) : hoje,
      dataCadastro: hoje,
      vencimento: p.vencimento,
      status: 'aberto',
      valorTotal: p.valor,
      valorDesconto: 0,
      valorJuros: 0,
      valorMulta: 0,
      valorLiquido: p.valor,
      saldoDevedor: p.valor,
      valorPagoPrincipal: 0,
      totalJurosBaixas: 0,
      totalMultaBaixas: 0,
      valorImpostoRetido: 0,
      parcelaId: null,
      observacao:
        `Gerada pela entrada da nota (entrada nº ${r.numero})${r.pedidoCompraNumero ? ` (pedido de compra nº ${r.pedidoCompraNumero})` : ''}.` +
        (!recorrencia && destino !== 'revenda' ? ` ${ROTULO_DESTINO[destino]}: não entrou no estoque.` : '') +
        (r.semEstoque === 'ja_recebida' ? ' Mercadoria já recebida antes: o estoque não foi alterado.' : '') +
        (recorrencia ? ` Despesa recorrente${descricaoRecorrencia ? ` (${descricaoRecorrencia})` : ''}: entrada automática, sem estoque.` : '') +
        (fonte === 'recorrencia'
          ? ' Vencimento pelo dia da recorrência.'
          : fonte === 'sem_prazo' || fonte === 'informada'
            ? ` A nota não trouxe parcelas: vencimento informado na entrada${r.vencimentoInformadoPor ? ` por ${r.vencimentoInformadoPor}` : ''}.`
            : fonte === 'pedido'
              ? ' Vencimento pela condição do pedido de compra.'
              : ''),
      recorrenciaFinanceiraId: recorrencia ? recorrencia.id : null,
      parcelas: [],
      baixas: [],
      ativo: true,
      createdAt: agora(),
      updatedAt: agora(),
    }
    contas.push(conta)
    criadas.push(conta)
  }
  return { contas: criadas, fonte }
}

/** Custo médio: (estoque de antes × custo de antes + recebido × custo da nota) ÷ estoque novo. */
export function custoMedio(estoqueAntes: number, custoAntes: number, recebido: number, custoDaNota: number): number {
  if (!(custoDaNota > 0) || !(recebido > 0)) return custoAntes
  if (!(estoqueAntes > 0) || !(custoAntes > 0)) return Math.round(custoDaNota * 10000) / 10000
  return Math.round(((estoqueAntes * custoAntes + recebido * custoDaNota) / (estoqueAntes + recebido)) * 10000) / 10000
}

const fornecedorPeloCnpj = (banco: Banco, cnpj: unknown) => colecao(banco, 'fornecedores').find((f) => soDigitos(cnpj) && soDigitos(f.cnpj ?? f.cpf) === soDigitos(cnpj))

/** Nota importada antes de o fornecedor ser cadastrado: liga assim que o cadastro existir. */
export function ligarFornecedor(banco: Banco, r: Registro, usuario: Registro = {} as Registro) {
  if (r.fornecedorId || r.status !== 'vinculo') return
  const fornecedor = fornecedorPeloCnpj(banco, r.fornecedorCnpj)
  if (!fornecedor) return
  r.fornecedorId = fornecedor.id
  // O fornecedor acabou de ser cadastrado: a nota pode ser de uma despesa recorrente dele.
  entradaPorRecorrencia(banco, r, usuario)
}

/**
 * Entrada automática da despesa recorrente: a nota do fornecedor chegou com o valor da
 * recorrência, na vigência. Não há mercadoria para contar nem estoque: a nota é consolidada na
 * hora e nasce a conta a pagar. Devolve true quando casou.
 *
 * Fica de fora de propósito (segue o caminho normal, com contagem): nota com algum item já
 * ligado a produto do cadastro ou com pedido de compra — isso é compra de mercadoria.
 */
export function entradaPorRecorrencia(banco: Banco, r: Registro, usuario: Registro): boolean {
  if (r.status !== 'vinculo' || r.aguardandoChegada || r.pedidoCompraId || !r.fornecedorId || r.canceladaNaSefazEm) return false
  if (itensDe(r).some((i) => i.produtoId || i.sugestaoProdutoId)) return false
  const achada = recorrenciaDaNota(banco, r)
  if (!achada) return false
  const { recorrencia, competencia } = achada
  r.recorrenciaFinanceiraId = recorrencia.id
  r.recorrenciaCompetencia = competencia
  r.status = 'concluido' satisfies StatusRecebimento
  r.entradaEm = agora()
  r.entradaAutomatica = true
  r.requisicoesGuarda = []
  r.semGuarda = []
  r.custosAtualizados = []
  const financeiro = gerarContasAPagar(banco, r)
  r.contasAPagar = financeiro.contas.map((c) => ({ id: c.id, codigo: c.codigo, vencimento: c.vencimento, valor: c.valorTotal }))
  r.fonteParcelas = financeiro.fonte
  const [ano, mes] = competencia.split('-')
  evento(
    r,
    'entrada',
    `Entrada automática: a nota casou com a recorrência${recorrencia.descricao ? ` "${recorrencia.descricao}"` : ''} de ${mes}/${ano}. Sem contagem e sem estoque. ` +
      `${financeiro.contas.length} conta(s) a pagar criada(s)${financeiro.contas.length ? ` (${financeiro.contas.map((c) => `${c.codigo}, vencimento ${String(c.vencimento).split('-').reverse().join('/')}`).join('; ')})` : ''}.` +
      (financeiro.contas.length && financeiro.fonte === 'nota' && avisoDasParcelas(r) ? ` Atenção: ${avisoDasParcelas(r)}` : ''),
    usuario
  )
  return true
}

/** Muda para que é a nota. Vale enquanto ela está em preparação. */
export function definirDestino(r: Registro, destino: DestinoDaNota, usuario: Registro) {
  exigirStatus(r, ['vinculo'], 'mudar para que é a nota')
  r.destino = destino
  r.aguardandoChegada = false
  evento(r, 'destino', `Destino da nota: ${ROTULO_DESTINO[destino]}.`, usuario)
}

/**
 * Conclui a nota sem contagem e sem mexer em estoque, custo ou guarda: só nascem as contas a pagar.
 *   destino     = uso e consumo ou equipamento da empresa;
 *   ja_recebida = mercadoria que já tinha sido recebida e contada antes de a nota chegar aqui.
 */
export function entradaSemEstoque(banco: Banco, r: Registro, motivo: 'destino' | 'ja_recebida', corpo: Record<string, unknown>, usuario: Registro) {
  exigirStatus(r, ['vinculo'], 'concluir a nota sem contagem')
  if (r.canceladaNaSefazEm) throw new ErroRecebimentoCompra(AVISO_CANCELADA_NA_SEFAZ, 409)
  const { destino, confirmado } = destinoDaNota(r)
  if (!confirmado) throw new ErroRecebimentoCompra('Confirme antes para que é esta nota.', 409)
  if (motivo === 'destino' && destino === 'revenda') throw new ErroRecebimentoCompra('Mercadoria para revenda passa pela contagem: registre a chegada.', 409)
  if (motivo === 'ja_recebida' && destino !== 'revenda') throw new ErroRecebimentoCompra('Só mercadoria para revenda passa por contagem. Use Confirmar recebimento.', 409)
  if (!r.fornecedorId) throw new ErroRecebimentoCompra('Cadastre o fornecedor antes: a conta a pagar é dele.', 409)
  exigirPagamentoConferido(r)
  exigirVencimentos(banco, r)
  const planoId = String(corpo.planoFinanceiroId ?? '').trim()
  if (destino !== 'revenda' && planoId) {
    const escolhido = colecao(banco, 'planosFinanceiros').find((p) => p.id === planoId && p.ativo !== false && planoEhDespesa(p as unknown as PlanoCatalogo) && planoEhSubgrupo(p as unknown as PlanoCatalogo))
    if (!escolhido) throw new ErroRecebimentoCompra('Escolha um plano financeiro de despesa.')
    r.planoFinanceiroId = planoId
  }
  r.status = 'concluido' satisfies StatusRecebimento
  r.entradaEm = agora()
  r.semEstoque = motivo
  r.aguardandoChegada = false
  r.requisicoesGuarda = []
  r.semGuarda = []
  r.custosAtualizados = []
  // O pedido foi ligado sozinho e pode ser outro, ainda por chegar: só baixa se a pessoa disser que é ele.
  // Item sem produto ou com a conversão por informar não tem quantidade certa para baixar.
  const baixavel = (i: ItemRecebimento) => !!i.produtoId && !i.conversaoPendente
  const foraDaBaixa = itensDe(r).filter((i) => !baixavel(i)).length
  const vaiBaixar = motivo === 'ja_recebida' && corpo.baixarPedido === true && foraDaBaixa < itensDe(r).length
  const avisoPedido = !r.pedidoCompraId
    ? ''
    : vaiBaixar
      ? `${baixarPedidoCompra(banco, r, (i) => (baixavel(i) ? esperado(i) : 0))}${foraDaBaixa ? ` ${foraDaBaixa} item(ns) sem produto ou sem conversão não baixaram o pedido.` : ''}`
      : `O pedido de compra nº ${r.pedidoCompraNumero} não recebeu baixa.`
  const financeiro = gerarContasAPagar(banco, r)
  r.contasAPagar = financeiro.contas.map((c) => ({ id: c.id, codigo: c.codigo, vencimento: c.vencimento, valor: c.valorTotal }))
  r.fonteParcelas = financeiro.fonte
  evento(
    r,
    'entrada',
    (motivo === 'ja_recebida' ? 'Mercadoria já recebida e contada antes: o estoque não foi alterado.' : `${ROTULO_DESTINO[destino]}: recebimento confirmado, sem contagem e sem estoque.`) +
      ` ${financeiro.contas.length} conta(s) a pagar criada(s).` +
      (avisoDasParcelas(r) ? ` Atenção: ${avisoDasParcelas(r)}` : '') +
      (avisoPedido ? ` ${avisoPedido}` : ''),
    usuario
  )
}

/** Nota que não é compra desta empresa: recusa com o motivo. Outro destinatário, só com confirmação. */
function conferirNotaDeCompra(banco: Banco, nota: NotaLida, aceitarOutroDestinatario: boolean) {
  if (nota.ambiente === '2' && !modoHomologacao(banco)) {
    throw new ErroRecebimentoCompra(`A nota nº ${nota.numeroNota} é de teste (emitida no ambiente de homologação da SEFAZ) e não tem valor fiscal. Peça ao fornecedor o XML da nota de verdade.`)
  }
  if (nota.finalidade === '4') {
    throw new ErroRecebimentoCompra(`A nota nº ${nota.numeroNota} é de devolução, não de compra: ela não entra pela Entrada de Notas. Devolução de cliente é registrada em Devoluções.`)
  }
  if (nota.tipoOperacao === '0') {
    throw new ErroRecebimentoCompra(`A nota nº ${nota.numeroNota} é de entrada do próprio emitente (${nota.fornecedorNome}), não uma venda para a empresa.`)
  }
  if (!nota.destinatarioDocumento || aceitarOutroDestinatario) return
  const nossos = colecao(banco, 'empresas').map((e) => soDigitos(e.cnpj)).filter(Boolean)
  if (!nossos.length || nossos.includes(nota.destinatarioDocumento)) return
  throw new ErroRecebimentoCompra(
    `A nota nº ${nota.numeroNota} foi emitida para ${nota.destinatarioNome || 'outro destinatário'} (${nota.destinatarioDocumento}), que não é nenhuma empresa cadastrada no sistema. Se a compra é mesmo da empresa, marque "Aceitar nota emitida para outro CNPJ ou CPF" e importe de novo.`,
    409
  )
}

export function importarNota(banco: Banco, xml: string, usuario: Registro, opcoes: { aceitarOutroDestinatario?: boolean } = {}): Registro {
  const nota = lerXmlNfe(xml)
  const lista = colecao(banco, 'recebimentosCompra')
  const repetida = lista.find((r) => r.chaveAcesso === nota.chaveAcesso && r.status !== 'cancelado')
  if (repetida) throw new ErroRecebimentoCompra(`Esta nota já foi importada: recebimento nº ${repetida.numero} (${ROTULO_STATUS_RECEBIMENTO[repetida.status as StatusRecebimento]}).`, 409)
  if (colecao(banco, 'notasFocusRecebidas').some((n) => n.chave === nota.chaveAcesso && n.situacao === 'cancelada')) {
    throw new ErroRecebimentoCompra(`O fornecedor cancelou a nota nº ${nota.numeroNota} na SEFAZ: ela não vale mais. Peça outra nota ao fornecedor.`, 409)
  }
  conferirNotaDeCompra(banco, nota, opcoes.aceitarOutroDestinatario === true)
  // A nota pode ser importada sem o fornecedor no cadastro; o que não anda sem ele é a entrada (ver liberar).
  const fornecedor = fornecedorPeloCnpj(banco, nota.fornecedorCnpj)
  const itens: ItemRecebimento[] = nota.itens.map((i) => {
    const s = sugerirProduto(banco, { id: fornecedor?.id, cnpj: nota.fornecedorCnpj }, i)
    if (!s || 'sugestaoProdutoId' in s) return { ...i, id: novoId(), produtoId: null, fator: 1, sugestaoProdutoId: s?.sugestaoProdutoId ?? null, qtdContada: null }
    return { ...i, id: novoId(), produtoId: s.produtoId, fator: arred(s.fator), conversaoPendente: s.conversaoPendente, qtdContada: null }
  })
  const rec: Registro = {
    id: novoId(),
    numero: proximoNumero(banco, 'recebimentosCompra', lista),
    status: 'vinculo' satisfies StatusRecebimento,
    chaveAcesso: nota.chaveAcesso,
    numeroNota: nota.numeroNota,
    serie: nota.serie,
    emitidaEm: nota.emitidaEm,
    fornecedorId: fornecedor?.id ?? null,
    fornecedorNome: nota.fornecedorNome,
    fornecedorCnpj: nota.fornecedorCnpj,
    valorTotal: nota.valorTotal,
    duplicatas: nota.duplicatas,
    pagamentos: nota.pagamentos,
    destinatarioDocumento: nota.destinatarioDocumento,
    pedidoCompraId: null,
    pedidoCompraNumero: null,
    itens,
    tentativas: 0,
    eventos: [],
    createdAt: agora(),
    updatedAt: agora(),
  }
  const ligados = itens.filter((i) => i.produtoId).length
  evento(rec, 'importar', `Nota importada com ${itens.length} item(ns); ${ligados} ligado(s) sozinho(s).`, usuario)
  lista.push(rec)
  // Despesa recorrente deste fornecedor com este valor: a entrada se consolida sozinha. Vem antes
  // do pedido de compra: o valor da recorrência é indício mais forte do que "há um pedido aberto".
  if (entradaPorRecorrencia(banco, rec, usuario)) return rec
  // Um só pedido de compra em aberto com este fornecedor: já liga.
  const abertos = pedidosAbertosDoFornecedor(banco, rec)
  if (abertos.length === 1) ligarPedido(banco, rec, { pedidoCompraId: abertos[0].id }, usuario)
  return rec
}

function exigirStatus(r: Registro, permitidos: StatusRecebimento[], acao: string) {
  if (!permitidos.includes(r.status as StatusRecebimento)) {
    throw new ErroRecebimentoCompra(`Não dá para ${acao}: o recebimento está em "${ROTULO_STATUS_RECEBIMENTO[r.status as StatusRecebimento] ?? r.status}".`, 409)
  }
}

const perguntaDaConversao = (item: ItemRecebimento, produto: Registro | undefined) =>
  `Item ${item.numeroItem} (${item.descricao}): a nota está em ${item.unidade} e o produto em ${produto?.unidade ?? 'UN'}. Informe quantos ${produto?.unidade ?? 'UN'} há em 1 ${item.unidade}.`

/**
 * Desfaz a ligação do item, aqui e onde a mesma resposta foi usada. A ligação lembrada também sai,
 * senão a próxima nota erraria de novo. Devolve em quantos outros itens a ligação foi desfeita.
 */
export function desligarItem(banco: Banco, r: Registro, itemId: string, usuario: Registro): number {
  exigirStatus(r, ['vinculo'], 'desvincular o produto')
  const item = itensDe(r).find((i) => i.id === itemId)
  if (!item) throw new ErroRecebimentoCompra('Item não encontrado.', 404)
  if (!item.produtoId) return 0
  const antes: Resposta = { produtoId: item.produtoId, fator: item.fator }
  const produto = colecao(banco, 'produtos').find((p) => p.id === item.produtoId)
  const vinculos = colecao(banco, 'vinculosFornecedor')
  const lembrado = vinculoLembrado(banco, r.fornecedorCnpj, item.codigoFornecedor)
  if (lembrado && lembrado.produtoId === item.produtoId) vinculos.splice(vinculos.indexOf(lembrado), 1)
  item.produtoId = null
  item.fator = 1
  item.conversaoPendente = false
  item.sugestaoProdutoId = null
  evento(r, 'desligar', `Item ${item.numeroItem} desligado de ${produto?.nomeVenda ?? 'um produto que não existe mais'}.`, usuario)
  return repetirResposta(banco, r, item, antes, usuario)
}

/** Liga o item ao produto. Devolve em quantos outros itens parados do mesmo fornecedor a resposta foi repetida. */
export function ligarItem(banco: Banco, r: Registro, itemId: string, corpo: Record<string, unknown>, usuario: Registro): number {
  exigirStatus(r, ['vinculo'], 'ligar o item')
  const item = itensDe(r).find((i) => i.id === itemId)
  if (!item) throw new ErroRecebimentoCompra('Item não encontrado.', 404)
  const produto = colecao(banco, 'produtos').find((p) => p.id === corpo.produtoId)
  if (!produto) throw new ErroRecebimentoCompra('Escolha o produto do cadastro.')
  const informado = corpo.fator != null && String(corpo.fator).trim() !== ''
  let fator = informado ? numero(corpo.fator) : 1
  if (!Number.isFinite(fator) || fator <= 0) throw new ErroRecebimentoCompra('Conversão: informe quantas unidades de estoque vale uma unidade da nota (maior que zero).')
  if (!informado) {
    const conversao = conversaoDoItem(banco, produto, r.fornecedorId, r.fornecedorCnpj, item)
    if (conversao.confirmar) throw new ErroRecebimentoCompra(perguntaDaConversao(item, produto))
    fator = conversao.fator
  }
  const antes: Resposta = { produtoId: item.produtoId, fator: item.fator }
  item.produtoId = produto.id
  item.fator = arred(fator)
  item.conversaoPendente = false
  item.sugestaoProdutoId = null
  // Lembra a ligação para as próximas notas deste fornecedor.
  if (r.fornecedorCnpj && item.codigoFornecedor) {
    const vinculos = colecao(banco, 'vinculosFornecedor')
    const v = vinculoLembrado(banco, r.fornecedorCnpj, item.codigoFornecedor)
    const dados = { produtoId: produto.id, fator: item.fator, unidade: item.unidade, conversaoConfirmada: informado || v?.conversaoConfirmada === true }
    if (v) Object.assign(v, dados)
    else vinculos.push({ id: novoId(), fornecedorCnpj: r.fornecedorCnpj, codigoFornecedor: item.codigoFornecedor, ...dados })
  }
  evento(r, 'ligar', `Item ${item.numeroItem} ligado a ${produto.nomeVenda ?? produto.sku} (1 ${item.unidade} = ${item.fator} ${produto.unidade ?? 'UN'}).`, usuario)
  return repetirResposta(banco, r, item, antes, usuario)
}

type Resposta = Pick<ItemRecebimento, 'produtoId' | 'fator'>

/**
 * Mesmo código e mesma unidade deste fornecedor, em nota ainda em preparação: não se pergunta duas
 * vezes. Correção também se repete: quem estava com a resposta anterior (`antes`) recebe a nova, senão
 * o erro entraria no estoque pelas outras notas.
 */
function repetirResposta(banco: Banco, r: Registro, feito: ItemRecebimento, antes: Resposta, usuario: Registro): number {
  if (!r.fornecedorCnpj || !feito.codigoFornecedor) return 0
  const ligou = !!feito.produtoId
  let repetidos = 0
  for (const outra of colecao(banco, 'recebimentosCompra').filter((o) => o.status === 'vinculo' && o.fornecedorCnpj === r.fornecedorCnpj)) {
    const iguais = itensDe(outra).filter(
      (i) =>
        i !== feito &&
        i.codigoFornecedor === feito.codigoFornecedor &&
        normalizarUnidade(i.unidade) === normalizarUnidade(feito.unidade) &&
        !(i.produtoId === feito.produtoId && i.fator === feito.fator && !i.conversaoPendente) &&
        ((ligou && (!i.produtoId || (i.produtoId === feito.produtoId && i.conversaoPendente === true))) ||
          (!!i.produtoId && i.produtoId === antes.produtoId && i.fator === antes.fator))
    )
    for (const i of iguais) Object.assign(i, { produtoId: feito.produtoId, fator: feito.fator, conversaoPendente: false, sugestaoProdutoId: null })
    if (iguais.length && outra !== r) {
      if (!ligou) outra.aguardandoChegada = false
      evento(outra, ligou ? 'ligar' : 'desligar', `${iguais.length} item(ns) ${ligou ? 'ligado(s)' : 'desligado(s)'} pela resposta dada na NF ${r.numeroNota}.`, usuario)
    }
    repetidos += iguais.length
  }
  return repetidos
}

export const AVISO_CANCELADA_NA_SEFAZ = 'O fornecedor cancelou esta nota na SEFAZ: ela não vale mais e não pode entrar no estoque. Recuse a nota e peça outra ao fornecedor.'

/** O fornecedor cancelou a nota na SEFAZ depois da importação: trava a entrada (ou avisa, se ela já aconteceu). */
export function registrarCancelamentoNaSefaz(r: Registro, usuario: Registro) {
  if (r.canceladaNaSefazEm || r.status === 'cancelado') return
  r.canceladaNaSefazEm = agora()
  evento(
    r,
    'cancelada-sefaz',
    r.status === 'concluido'
      ? 'Atenção: o fornecedor cancelou esta nota na SEFAZ depois da entrada. Confira o estoque e as contas a pagar geradas por ela.'
      : AVISO_CANCELADA_NA_SEFAZ,
    usuario
  )
}

/** O que impede a nota de sair da análise (vazio = pode liberar). */
export function travasDaLiberacao(r: Registro, banco?: Banco): string[] {
  const travas: string[] = []
  if (r.canceladaNaSefazEm) travas.push(AVISO_CANCELADA_NA_SEFAZ)
  // Toda entrada é de fornecedor cadastrado: sem ele a nota não sai da importação.
  if (!r.fornecedorId) {
    travas.push(`O fornecedor desta nota (${r.fornecedorNome}, CNPJ ${r.fornecedorCnpj || 'não informado'}) não está cadastrado. Cadastre em Fornecedores para continuar a entrada.`)
  }
  const { destino, confirmado, motivo } = destinoDaNota(r)
  if (!confirmado) travas.push(`Confirme para que é esta nota: pelo conteúdo (${motivo}), não parece mercadoria para revenda.`)
  // Uso e consumo e equipamento não entram no estoque: não há produto para ligar.
  if (destino !== 'revenda') return travas
  const soltos = itensDe(r).filter((i) => !i.produtoId)
  if (soltos.length) travas.push(`Falta ligar ${soltos.length} item(ns) a um produto: ${soltos.slice(0, 3).map((i) => i.descricao).join('; ')}.`)
  for (const item of itensDe(r).filter((i) => i.produtoId && i.conversaoPendente)) {
    travas.push(perguntaDaConversao(item, banco ? colecao(banco, 'produtos').find((p) => p.id === item.produtoId) : undefined))
  }
  return travas
}

export function liberar(r: Registro, usuario: Registro) {
  exigirStatus(r, ['vinculo'], 'liberar para a conferência')
  if (destinoDaNota(r).confirmado && destinoDaNota(r).destino !== 'revenda') throw new ErroRecebimentoCompra('Esta nota não é de mercadoria para revenda: não passa por contagem. Use Confirmar recebimento.', 409)
  const travas = travasDaLiberacao(r)
  if (travas.length) throw new ErroRecebimentoCompra(travas[0])
  r.status = 'conferencia' satisfies StatusRecebimento
  evento(r, 'liberar', 'Liberado para a conferência às cegas.', usuario)
}

export function gravarContagem(r: Registro, corpo: Record<string, unknown>, usuario: Registro) {
  exigirStatus(r, ['conferencia'], 'gravar a contagem')
  const contados = Array.isArray(corpo.itens) ? (corpo.itens as Record<string, unknown>[]) : []
  let gravados = 0
  for (const c of contados) {
    const item = itensDe(r).find((i) => i.id === c.itemId)
    if (!item) continue
    if (c.quantidade == null || String(c.quantidade).trim() === '') {
      item.qtdContada = null
      continue
    }
    const qtd = numero(c.quantidade)
    if (!Number.isFinite(qtd) || qtd < 0) throw new ErroRecebimentoCompra(`Item ${item.numeroItem} (${item.descricao}): a quantidade contada precisa ser um número (zero se não veio).`)
    item.qtdContada = arred(qtd)
    gravados++
  }
  evento(r, 'contar', `Contagem gravada de ${gravados} item(ns).`, usuario)
}

/** Quanto do produto está vendido em encomendas que ainda vão ser separadas. */
function vendidoEmEncomenda(banco: Banco, produtoId: unknown): number {
  let vendida = 0
  for (const p of pedidosDaLogistica(banco)) {
    if (!(ehEncomenda(p.prazoEntrega) || p.eraEncomenda) || etapaDoPedido(p) !== 'aguardando_separacao' || p.temSeparacao) continue
    for (const i of itensQueSaem(banco, p)) if (produtoDoItem(banco, i)?.id === produtoId) vendida = arred(vendida + (Number(i.quantidade) || 0))
  }
  return vendida
}

/**
 * A encomenda foi cancelada ou devolvida depois que a mercadoria dela foi para a expedição: de lá
 * ninguém separa outro pedido, então a sobra vai para a prateleira.
 */
export function guardarSobraDaExpedicao(banco: Banco): void {
  const levadas = colecao(banco, 'requisicoes').filter((r) => r.destinoSugerido === 'expedicao' && r.status === 'concluida' && r.produtoId && r.destinoCodigo)
  for (const chave of new Set(levadas.map((r) => `${r.produtoId}|${r.destinoCodigo}`))) {
    const [produtoId, expedicao] = chave.split('|')
    const produto = colecao(banco, 'produtos').find((p) => p.id === produtoId)
    const saldo = saldoNoEndereco(banco, produtoId, expedicao)
    if (!produto || saldo <= 0) continue
    const saindo = colecao(banco, 'requisicoes')
      .filter((r) => r.produtoId === produtoId && r.origemCodigo === expedicao && !['concluida', 'cancelada'].includes(String(r.status)))
      .reduce((s, r) => s + Math.max(0, (Number(r.quantidade) || 0) - (Number(r.baixaEndereco) || 0)), 0)
    // O que já foi separado e espera a saída também está na expedição, e não é sobra.
    const sobra = arred(saldo - saindo - separadoNaExpedicao(banco, produtoId, expedicao) - vendidoEmEncomenda(banco, produtoId))
    if (sobra > 0) gerarGuarda(banco, produto, sobra, 'encomenda que não vai mais sair', expedicao)
  }
}

/**
 * Guarda do que chegou. O que é de encomenda já vendida vai direto para a expedição (parâmetro), sem
 * passar pela prateleira; o resto segue a guarda dirigida.
 */
function guardasDaEntrada(banco: Banco, produto: Registro, quantidade: number, origem: string, area: string | null): Registro[] {
  // A encomenda vai para a expedição do galpão onde chegou.
  const expedicao = parametrosLogisticaDe(banco).destinoEncomenda === 'expedicao' ? areaDoGalpao(banco, galpaoDoEndereco(banco, area), 'expedicao') ?? areaDoTipo(banco, 'expedicao') : null
  if (!expedicao) return gerarGuarda(banco, produto, quantidade, origem, area)
  const vendida = vendidoEmEncomenda(banco, produto.id)
  // O que já está na expedição, ou a caminho dela, já atende parte das encomendas.
  const aCaminho = colecao(banco, 'requisicoes')
    .filter((r) => r.tipoOperacao === 'armazenagem' && r.produtoId === produto.id && r.destinoCodigo === expedicao && !['concluida', 'cancelada'].includes(String(r.status)))
    .reduce((s, r) => s + (Number(r.quantidade) || 0), 0)
  const direto = arred(Math.min(quantidade, Math.max(0, vendida - saldoNoEndereco(banco, String(produto.id), expedicao) - aCaminho)))
  if (direto <= 0) return gerarGuarda(banco, produto, quantidade, origem, area)
  const ordem = novaRequisicao(
    banco,
    {
      tipoOperacao: 'armazenagem',
      prioridade: 2,
      produtoId: produto.id,
      produtoNome: produto.nomeVenda ?? null,
      produtoSku: produto.sku ?? null,
      origemCodigo: area,
      destinoCodigo: expedicao,
      destinoSugerido: 'expedicao',
      quantidade: direto,
      observacao: `Levar ${direto} ${produto.unidade ?? 'UN'} para a expedição ${expedicao}: é de encomenda já vendida (${origem}).`,
    },
    `Encomenda que chegou (${origem}).`
  )
  const resto = arred(quantidade - direto)
  return resto > 0 ? [ordem, ...gerarGuarda(banco, produto, resto, origem, area)] : [ordem]
}

/** Entrada no estoque do que foi contado e ordens de guarda. Sem o vencimento das parcelas, não entra. */
function darEntrada(banco: Banco, r: Registro, usuario: Registro) {
  if (r.canceladaNaSefazEm) throw new ErroRecebimentoCompra(AVISO_CANCELADA_NA_SEFAZ, 409)
  exigirVencimentos(banco, r)
  // O recebimento do galpão escolhido na contagem; sem escolha (um galpão só), o primeiro em uso.
  const area = areaDoGalpao(banco, r.galpaoId, 'recebimento') ?? areaDoTipo(banco, 'recebimento')
  const guardas: Registro[] = []
  const semGuarda: string[] = []
  /** Decidido na primeira linha do produto: na segunda, o estoque de antes já inclui o que esta nota pôs. */
  const ficaSemGuarda = new Map<unknown, boolean>()
  const custos: { produtoNome: string; de: number | null; para: number }[] = []
  const origem = `Entrada nº ${r.numero} (NF ${r.numeroNota})`
  for (const item of itensDe(r)) {
    const qtd = Number(item.qtdContada) || 0
    const produto = colecao(banco, 'produtos').find((p) => p.id === item.produtoId)
    if (!produto || qtd <= 0) continue
    const antes = Number(produto.estoque) || 0
    if (!ficaSemGuarda.has(produto.id)) ficaSemGuarda.set(produto.id, antes > 0 && !controlaEndereco(banco, produto.id))
    // Custo médio pelo custo de aquisição da nota, na unidade de estoque.
    const custoDaNota = esperado(item) > 0 ? (Number(item.custoTotal) || Number(item.valorTotal) || 0) / esperado(item) : 0
    const custoAntes = Number(produto.precoCusto) || 0
    const custoNovo = custoMedio(antes, custoAntes, qtd, custoDaNota)
    if (custoDaNota > 0) {
      produto.ultimoCustoCompra = Math.round(custoDaNota * 10000) / 10000
      if (Math.abs(custoNovo - custoAntes) > 1e-9) {
        produto.precoCusto = custoNovo
        custos.push({ produtoNome: String(produto.nomeVenda ?? produto.sku ?? item.descricao), de: custoAntes || null, para: custoNovo })
      }
    }
    movimentar(banco, {
      item: { produtoId: produto.id },
      quantidade: qtd,
      tipoMovimento: 'compra',
      origem,
      origemId: r.id,
      parceiro: { nome: String(r.fornecedorNome ?? ''), documento: (r.fornecedorCnpj as string) ?? null, id: (r.fornecedorId as string) ?? null },
      usuario,
    })
    if (produto.controlaEstoque === false) continue
    // Produto que tem estoque antigo sem endereço não ganha guarda: mexer só no que chegou
    // faria o saldo antigo aparecer como falta na separação.
    if (ficaSemGuarda.get(produto.id)) {
      const nome = String(produto.nomeVenda ?? produto.sku ?? item.descricao)
      if (!semGuarda.includes(nome)) semGuarda.push(nome)
      continue
    }
    if (area) moverSaldo(banco, produto.id, area, qtd, `Entrada da compra (${origem})`, usuario, r.id)
    guardas.push(...guardasDaEntrada(banco, produto, qtd, origem.toLowerCase(), area))
  }
  r.status = 'concluido' satisfies StatusRecebimento
  r.entradaEm = agora()
  r.areaRecebimento = area
  r.requisicoesGuarda = guardas.map((g) => ({ id: g.id, numero: g.numero, produtoNome: g.produtoNome ?? null, destinoCodigo: g.destinoCodigo ?? null, quantidade: g.quantidade ?? null }))
  r.semGuarda = semGuarda
  r.custosAtualizados = custos
  const avisoPedido = baixarPedidoCompra(banco, r)
  const financeiro = gerarContasAPagar(banco, r)
  r.contasAPagar = financeiro.contas.map((c) => ({ id: c.id, codigo: c.codigo, vencimento: c.vencimento, valor: c.valorTotal }))
  r.fonteParcelas = financeiro.fonte
  evento(
    r,
    'entrada',
    `Entrada no estoque. ${guardas.length} ordem(ns) de guarda criada(s)${area ? ` a partir de ${area}` : ''}.` +
      (semGuarda.length ? ` Sem guarda (produto ainda sem controle por endereço): ${semGuarda.join('; ')}.` : '') +
      ` ${financeiro.contas.length} conta(s) a pagar criada(s).` +
      (financeiro.fonte === 'sem_pagamento' ? ' A nota diz "sem pagamento" (brinde ou bonificação): se o fornecedor cobrar, lance em Contas a pagar.' : '') +
      (avisoDasParcelas(r) ? ` Atenção: ${avisoDasParcelas(r)}` : '') +
      (custos.length ? ` Custo atualizado de ${custos.length} produto(s).` : '') +
      (avisoPedido ? ` ${avisoPedido}` : ''),
    usuario
  )
}

export function divergencias(r: Registro): { item: ItemRecebimento; esperado: number; contado: number; diferenca: number }[] {
  return itensDe(r)
    .map((item) => ({ item, esperado: esperado(item), contado: Number(item.qtdContada) || 0 }))
    .map((d) => ({ ...d, diferenca: arred(d.contado - d.esperado) }))
    .filter((d) => Math.abs(d.diferenca) > 1e-9)
}

export function concluirConferencia(banco: Banco, r: Registro, usuario: Registro) {
  exigirStatus(r, ['conferencia'], 'concluir a conferência')
  const faltam = itensDe(r).filter((i) => i.qtdContada == null)
  if (faltam.length) throw new ErroRecebimentoCompra(`Falta contar ${faltam.length} item(ns). Se um item não veio, digite 0.`)
  const diferentes = divergencias(r)
  if (diferentes.length) {
    r.status = 'divergente' satisfies StatusRecebimento
    evento(r, 'divergir', `Contagem diferente da nota em ${diferentes.length} item(ns).`, usuario)
    return
  }
  evento(r, 'conferir', 'Contagem bateu com a nota.', usuario)
  darEntrada(banco, r, usuario)
}

export function recontar(r: Registro, usuario: Registro) {
  exigirStatus(r, ['divergente'], 'pedir a recontagem')
  // Só os itens diferentes voltam a zero: quem reconta continua sem ver a nota.
  const ids = new Set(divergencias(r).map((d) => d.item.id))
  for (const item of itensDe(r)) if (ids.has(item.id)) item.qtdContada = null
  r.tentativas = (Number(r.tentativas) || 0) + 1
  r.status = 'conferencia' satisfies StatusRecebimento
  evento(r, 'recontar', `Recontagem pedida para ${ids.size} item(ns).`, usuario)
}

type Comprovante = { nomeArquivo: string; mimeType: string; tamanhoBytes: number; base64: string; anexadoPor: string; em: string }
type Devolucao = {
  notaId: string
  notaNumero: number
  valor: number
  contaId: string
  contaCodigo: string
  itens: { descricao: string; quantidade: number; unidade: string; valor: number }[]
  comprovante: Comprovante | null
}
const devolucaoDe = (r: Registro) => (r.devolucao as Devolucao | undefined) ?? null

/**
 * Nota de devolução do que veio a menos (na unidade e no preço da nota de compra) e a conta
 * a receber do fornecedor. O que veio a mais não está na nota: não entra na devolução.
 */
function gerarDevolucao(banco: Banco, r: Registro, usuario: Registro): Devolucao {
  const faltas = divergencias(r).filter((d) => d.diferenca < 0)
  if (!faltas.length) throw new ErroRecebimentoCompra('A nota de devolução só cobre o que veio a menos. Aqui só veio a mais do que a nota: escolha resolver com o fornecedor.')
  const fornecedor = colecao(banco, 'fornecedores').find((f) => f.id === r.fornecedorId)
  if (!fornecedor) throw new ErroRecebimentoCompra('O fornecedor deste recebimento não está mais no cadastro de Fornecedores.')
  const produtos = colecao(banco, 'produtos')
  const linhas = faltas.map((d) => {
    const produto = produtos.find((p) => p.id === d.item.produtoId)
    // Volta para a unidade da nota (ex.: faltaram 100 parafusos = 1 caixa).
    const quantidade = Math.round((-d.diferenca / (d.item.fator || 1)) * 10000) / 10000
    const parte = d.item.quantidade > 0 ? quantidade / d.item.quantidade : 0
    const valorUnitario = d.item.valorUnitario || (quantidade > 0 ? (d.item.valorTotal * parte) / quantidade : 0)
    // O que a compra custou de fato (desconto, frete, despesas, ST e IPI do item), na proporção que
    // volta. A nota leva essas mesmas parcelas, e a cobrança do fornecedor é o total da nota.
    const custo = d.item.detalheCusto
    // Nota importada antes de guardar as parcelas: só se sabe o custo total do item.
    const semDetalhe = custo ? 0 : dinheiro((Number(d.item.custoTotal) || d.item.valorTotal) - d.item.valorTotal)
    const naParte = (v: number) => dinheiro((Number(v) || 0) * parte)
    return {
      item: d.item,
      produto,
      quantidade,
      valorUnitario,
      percentual: Math.min(100, dinheiro(parte * 100)),
      valorProdutos: dinheiro(dinheiro(quantidade * valorUnitario) - naParte(custo ? custo.desconto : Math.max(0, -semDetalhe))),
      frete: naParte(custo?.frete ?? 0),
      outras: naParte(custo ? custo.outras + custo.st : Math.max(0, semDetalhe)),
      ipi: naParte(custo?.ipi ?? 0),
    }
  })
  const gerada = gerarNotaDevolucaoCompra(banco, {
    fornecedor,
    nomeNaNota: String(r.fornecedorNome ?? ''),
    chaveReferenciada: String(r.chaveAcesso),
    geradaPor: String(usuario.nome ?? ''),
    informacoes: `Devolução parcial da NF nº ${r.numeroNota} (entrada de notas nº ${r.numero}): mercadoria que não chegou ou foi recusada na conferência.`,
    itens: linhas.map((l) => ({
      produtoId: l.produto?.id ?? null,
      codigo: String(l.produto?.sku ?? l.item.codigoFornecedor ?? ''),
      descricao: l.item.descricao,
      ncm: String(l.item.ncm ?? l.produto?.ncm ?? ''),
      origem: String(l.produto?.codigoOrigem ?? '0'),
      unidade: l.item.unidade,
      quantidade: l.quantidade,
      valorUnitario: l.valorUnitario,
      valorTotal: l.valorProdutos,
      valorFrete: l.frete,
      ...(l.outras ? { outrasDespesas: l.outras } : {}),
      ...(l.ipi ? { ipiDevolvido: l.ipi, percentualDevolvido: l.percentual } : {}),
    })),
  })
  if ('aviso' in gerada) throw new ErroRecebimentoCompra(`Não deu para gerar a nota de devolução: ${gerada.aviso} Corrija e tente de novo, ou escolha resolver com o fornecedor.`)
  const valor = gerada.nota.totais.valorNota
  const contas = colecao(banco, 'contasAReceber')
  const conta = novaConta({
    codigo: proximoCodigo(banco, contas, 'CR'),
    pessoa: {
      id: fornecedor.id,
      nome: String(fornecedor.razaoSocial ?? fornecedor.nome ?? r.fornecedorNome ?? ''),
      nomeFantasia: (fornecedor.nomeFantasia as string) ?? null,
      documento: String(fornecedor.cnpj ?? fornecedor.cpf ?? r.fornecedorCnpj ?? ''),
    },
    plano: plano(banco, /devolu[cç][aã]o de compra/i, '\u0000'),
    numeroDocumento: `NF dev. ${gerada.nota.numero}`,
    // O fornecedor acerta junto com a primeira parcela da compra.
    vencimento: parcelasDaNota(banco, r).parcelas[0]?.vencimento ?? hojeLocal(),
    valor,
    pago: false,
    observacao: `Devolução ao fornecedor: NF de devolução nº ${gerada.nota.numero}, referente à NF de compra nº ${r.numeroNota} (entrada nº ${r.numero}).`,
    origem: 'devolucao_compra',
    origemId: r.id,
  })
  contas.push(conta)
  return {
    notaId: gerada.nota.id,
    notaNumero: gerada.nota.numero,
    valor,
    contaId: conta.id,
    contaCodigo: String(conta.codigo),
    itens: linhas.map((l) => ({ descricao: l.item.descricao, quantidade: l.quantidade, unidade: l.item.unidade, valor: dinheiro(l.valorProdutos + l.frete + l.outras + l.ipi) })),
    comprovante: null,
  }
}

/**
 * Aceita a contagem diferente da nota. É preciso dizer como fica a diferença:
 * "contato" (resolver com o fornecedor, entra já) ou "devolucao" (nota de devolução; a entrada
 * espera a foto da nota assinada pelo motorista).
 */
export function aceitarContagem(banco: Banco, r: Registro, corpo: Record<string, unknown>, usuario: Registro) {
  if (r.canceladaNaSefazEm) throw new ErroRecebimentoCompra(AVISO_CANCELADA_NA_SEFAZ, 409)
  exigirStatus(r, ['divergente'], 'aceitar a contagem')
  exigirVencimentos(banco, r)
  const motivo = String(corpo.motivo ?? '').trim()
  if (motivo.length < 5) throw new ErroRecebimentoCompra('Escreva o motivo para aceitar a contagem diferente da nota.')
  const resolucao = String(corpo.resolucao ?? '')
  if (resolucao !== 'contato' && resolucao !== 'devolucao') {
    throw new ErroRecebimentoCompra('Escolha como fica a diferença: resolver com o fornecedor por contato ou gerar a nota de devolução.')
  }
  const itens = divergencias(r).map((d) => ({ itemId: d.item.id, descricao: d.item.descricao, esperado: d.esperado, contado: d.contado, diferenca: d.diferenca }))
  if (resolucao === 'devolucao') {
    const devolucao = gerarDevolucao(banco, r, usuario)
    r.devolucao = devolucao
    r.divergenciaAceita = { motivo, resolucao, itens }
    r.status = 'devolucao' satisfies StatusRecebimento
    evento(
      r,
      'devolucao',
      `Diferença resolvida com nota de devolução: NF nº ${devolucao.notaNumero} e conta a receber ${devolucao.contaCodigo} do fornecedor. Motivo: ${motivo}. Falta anexar a foto da nota assinada pelo motorista para dar entrada.`,
      usuario
    )
    return
  }
  r.divergenciaAceita = { motivo, resolucao, itens }
  r.pendenciaFornecedor = { aberta: true, abertaEm: agora(), resolvidaEm: null, resolvidaPor: null, texto: null }
  evento(r, 'aceitar', `Contagem aceita com diferença, a resolver com o fornecedor por contato. Motivo: ${motivo}`, usuario)
  darEntrada(banco, r, usuario)
}

const TIPOS_COMPROVANTE = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf']
const LIMITE_COMPROVANTE = 2 * 1024 * 1024

/** Foto (ou PDF) da nota de devolução assinada pelo motorista: só com ela a mercadoria entra. */
export function anexarComprovante(banco: Banco, r: Registro, corpo: Record<string, unknown>, usuario: Registro) {
  exigirStatus(r, ['devolucao'], 'anexar a foto da devolução')
  const devolucao = devolucaoDe(r)
  if (!devolucao) throw new ErroRecebimentoCompra('Este recebimento não tem nota de devolução.')
  // Cancelada antes de o cancelamento passar a valer também aqui.
  if (colecao(banco, 'notasFiscais').find((n) => n.id === devolucao.notaId)?.status === 'cancelada') {
    throw new ErroRecebimentoCompra(`A NF de devolução nº ${devolucao.notaNumero} foi cancelada. Use "Desistir da devolução" e escolha de novo como fica a diferença.`, 409)
  }
  const mimeType = String(corpo.mimeType ?? '').toLowerCase()
  const base64 = String(corpo.base64 ?? '').replace(/^data:[^,]*,/, '').replace(/\s/g, '')
  if (!TIPOS_COMPROVANTE.includes(mimeType)) throw new ErroRecebimentoCompra('Anexe a foto da nota assinada em JPG, PNG, WEBP ou PDF.')
  if (base64.length < 100 || !/^[A-Za-z0-9+/]+=*$/.test(base64)) throw new ErroRecebimentoCompra('Anexe a foto da nota de devolução assinada pelo motorista para prosseguir.')
  const tamanhoBytes = Math.floor((base64.length * 3) / 4)
  if (tamanhoBytes > LIMITE_COMPROVANTE * 1.05) throw new ErroRecebimentoCompra('O arquivo passa de 2 MB. Tire a foto com menos resolução e tente de novo.')
  devolucao.comprovante = {
    nomeArquivo: String(corpo.nomeArquivo ?? '').trim().slice(0, 120) || 'devolucao-assinada',
    mimeType,
    tamanhoBytes,
    base64,
    anexadoPor: String(usuario.nome ?? ''),
    em: agora(),
  }
  evento(r, 'comprovante', `Foto da nota de devolução nº ${devolucao.notaNumero} assinada pelo motorista anexada.`, usuario)
  darEntrada(banco, r, usuario)
}

/** O motorista não levou a devolução: cancela a conta a receber e volta a decidir a diferença. */
export function desistirDevolucao(banco: Banco, r: Registro, corpo: Record<string, unknown>, usuario: Registro) {
  exigirStatus(r, ['devolucao'], 'desistir da devolução')
  const motivo = String(corpo.motivo ?? '').trim()
  if (motivo.length < 5) throw new ErroRecebimentoCompra('Escreva o motivo para desistir da devolução.')
  const devolucao = devolucaoDe(r)
  const conta = colecao(banco, 'contasAReceber').find((c) => c.id === devolucao?.contaId)
  if (conta && (Number(conta.valorPagoPrincipal) || 0) > 0) throw new ErroRecebimentoCompra(`A conta a receber ${conta.codigo} já tem recebimento. Estorne antes de desistir da devolução.`, 409)
  // A nota de devolução não pode ficar viva. Enviada à SEFAZ (autorizada ou em processamento):
  // o cancelamento é feito lá primeiro, pela tela Notas Fiscais; só depois se desiste aqui.
  const nota = colecao(banco, 'notasFiscais').find((n) => n.id === devolucao?.notaId)
  const naSefaz = String((nota?.sefaz as { status?: string } | null | undefined)?.status ?? '')
  if (nota && nota.status !== 'cancelada' && (naSefaz === 'autorizada' || naSefaz === 'processando')) {
    throw new ErroRecebimentoCompra(
      `A NF de devolução nº ${nota.numero} ${naSefaz === 'autorizada' ? 'já foi autorizada pela SEFAZ' : 'está em processamento na SEFAZ'}. Cancele a nota em Notas Fiscais (botão Cancelar): a conta a receber é cancelada junto e a diferença volta para ser resolvida aqui.`,
      409
    )
  }
  if (nota && nota.status !== 'cancelada' && envioIncerto(nota.sefaz as Partial<SituacaoSefaz> | null)) {
    throw new ErroRecebimentoCompra(
      `O envio da NF de devolução nº ${nota.numero} à SEFAZ ficou sem resposta: ela pode estar autorizada lá. Abra Notas Fiscais, clique em Consultar na nota e cancele-a por lá: a conta a receber é cancelada junto e a diferença volta para ser resolvida aqui.`,
      409
    )
  }
  let textoNota = devolucao?.notaNumero ? `A NF de devolução nº ${devolucao.notaNumero} já estava cancelada.` : ''
  if (nota && nota.status !== 'cancelada') {
    nota.status = 'cancelada'
    nota.motivoCancelamento = `Desistência da devolução ao fornecedor: ${motivo}`
    nota.canceladaEm = agora()
    // Nunca foi autorizada: não fica "aguardando envio".
    nota.sefaz = null
    textoNota = `NF de devolução nº ${nota.numero} cancelada junto (não tinha sido autorizada pela SEFAZ).`
  }
  if (conta) Object.assign(conta, { status: 'cancelado', saldoDevedor: 0, observacao: `${conta.observacao ?? ''} Cancelada: desistência da devolução. ${motivo}`.trim(), updatedAt: agora() })
  r.devolucoesDesistidas = [...((r.devolucoesDesistidas as unknown[] | undefined) ?? []), { ...devolucao, motivo, em: agora() }]
  r.devolucao = null
  r.divergenciaAceita = null
  r.status = 'divergente' satisfies StatusRecebimento
  evento(
    r,
    'desistir',
    `Desistência da devolução. Conta a receber ${devolucao?.contaCodigo ?? ''} cancelada. ${textoNota} Motivo: ${motivo}`,
    usuario
  )
}

export function resolverPendencia(r: Registro, corpo: Record<string, unknown>, usuario: Registro) {
  const pendencia = r.pendenciaFornecedor as { aberta?: boolean } | undefined
  if (!pendencia?.aberta) throw new ErroRecebimentoCompra('Este recebimento não tem pendência aberta com o fornecedor.', 409)
  const texto = String(corpo.texto ?? '').trim()
  if (texto.length < 5) throw new ErroRecebimentoCompra('Escreva como a diferença foi resolvida com o fornecedor.')
  r.pendenciaFornecedor = { ...pendencia, aberta: false, resolvidaEm: agora(), resolvidaPor: String(usuario.nome ?? ''), texto }
  evento(r, 'pendencia', `Pendência com o fornecedor resolvida: ${texto}`, usuario)
}

export function cancelar(r: Registro, corpo: Record<string, unknown>, usuario: Registro) {
  exigirStatus(r, ['vinculo', 'conferencia', 'divergente'], 'cancelar')
  const motivo = String(corpo.motivo ?? '').trim()
  if (motivo.length < 5) throw new ErroRecebimentoCompra('Escreva o motivo do cancelamento.')
  r.status = 'cancelado' satisfies StatusRecebimento
  r.motivoCancelamento = motivo
  evento(r, 'cancelar', `Cancelado. Motivo: ${motivo}`, usuario)
}
