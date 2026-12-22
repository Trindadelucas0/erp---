/**
 * Dados de apoio da tela de pedido de compra na API local:
 *
 *   GET   /pedidos-compra/fornecedor/:id/contexto?pedidoId=  → resumo do fornecedor para o pedido
 *   GET   /pedidos-compra/produto/:id/historico               → últimas compras aprovadas do produto
 *   GET   /pedidos-compra/estoque?ids=a,b                     → { estoques: { [produtoId]: disponível } }
 *   POST  /pedidos-compra/pendencias-fornecedor               → registra pendência do fornecedor
 *   PATCH /pedidos-compra/pendencias-fornecedor/:id           → { resolvido: true }
 *   POST  /pedidos-compra/creditos-fornecedor                 → registra crédito do fornecedor
 *
 * O saldo de um crédito é calculado: valor do crédito menos o que os pedidos não cancelados já
 * usam dele (o pedido aberto na tela fica de fora, para poder mudar o valor que ele mesmo usa).
 */
import { colecao, novoId, type Banco, type Registro } from '@/lib/servidor/banco-json'
import { fatorDaLinha } from '@/lib/embalagem-compra'
import { disponiveisDosProdutos } from '@/lib/servidor/estoque'

export class ErroApoioPedidoCompra extends Error {
  constructor(mensagem: string, public status = 400) {
    super(mensagem)
  }
}

type Resposta = { corpo: unknown; status?: number }

const num = (v: unknown) => Number(String(v ?? '').replace(',', '.')) || 0
const arred = (v: number) => Math.round(v * 100) / 100

const STATUS_EM_ABERTO = new Set(['rascunho', 'enviado', 'aprovado', 'parcial'])
const STATUS_COM_ENTRADA = new Set(['parcial', 'recebido'])
const STATUS_COM_PRECO = new Set(['aprovado', 'parcial', 'recebido'])
const TIPOS_PENDENCIA = new Set(['produto_quebrado', 'defeito_fabrica', 'credito_pendente'])

/** Rotas deste arquivo que só leem (a rota não precisa gravar o banco). */
export function ehRotaDeApoioPedidoCompra(metodo: string, segmentos: string[]): 'leitura' | 'gravacao' | null {
  if (segmentos[0] !== 'pedidos-compra') return null
  if (metodo === 'GET') {
    if (segmentos[1] === 'fornecedor' && segmentos[3] === 'contexto') return 'leitura'
    if (segmentos[1] === 'produto' && segmentos[3] === 'historico') return 'leitura'
    if (segmentos[1] === 'estoque' && segmentos.length === 2) return 'leitura'
    return null
  }
  if (segmentos[1] === 'pendencias-fornecedor' || segmentos[1] === 'creditos-fornecedor') return 'gravacao'
  return null
}

const nomeDe = (r: Registro | undefined) => String(r?.nomeFantasia || r?.nome || r?.razaoSocial || '')

/** Quanto os pedidos não cancelados já usam de cada crédito (sem contar o pedido aberto na tela). */
function usoDosCreditos(banco: Banco, ignorarPedidoId: string): Map<string, number> {
  const uso = new Map<string, number>()
  for (const p of colecao(banco, 'pedidosCompra')) {
    if (p.status === 'cancelado' || !p.creditoFornecedorId || String(p.id) === ignorarPedidoId) continue
    const id = String(p.creditoFornecedorId)
    uso.set(id, (uso.get(id) ?? 0) + num(p.creditoAplicado))
  }
  return uso
}

/** Créditos do fornecedor que ainda têm saldo. */
export function creditosDoFornecedor(banco: Banco, fornecedorId: string, ignorarPedidoId = '') {
  const uso = usoDosCreditos(banco, ignorarPedidoId)
  return colecao(banco, 'creditosFornecedor')
    .filter((c) => String(c.fornecedorPessoaId) === fornecedorId)
    .map((c) => ({
      id: String(c.id),
      saldo: arred(num(c.valor) - (uso.get(String(c.id)) ?? 0)),
      origem: c.origem ? String(c.origem) : null,
      vencimento: c.vencimento ? String(c.vencimento) : null,
    }))
    .filter((c) => c.saldo > 0.004)
}

function contextoDoFornecedor(banco: Banco, fornecedorId: string, pedidoId: string) {
  const fornecedor = colecao(banco, 'fornecedores').find((f) => String(f.id) === fornecedorId)
  if (!fornecedor) throw new ErroApoioPedidoCompra('Fornecedor não encontrado.', 404)
  const quando = (p: Registro) => String(p.aprovadoEm ?? p.updatedAt ?? p.createdAt ?? '')
  const pedidos = colecao(banco, 'pedidosCompra').filter((p) => String(p.fornecedorPessoaId) === fornecedorId && String(p.id) !== pedidoId)
  const resumo = (p: Registro) => ({
    id: String(p.id),
    numero: Number(p.numero) || 0,
    descricao: p.descricao ? String(p.descricao) : null,
    status: String(p.status ?? ''),
    totalLiquido: num(p.totalLiquido) || num(p.totalPedido),
    data: quando(p),
    itens: Array.isArray(p.itens) ? p.itens.length : 0,
  })
  const prazos = (Array.isArray(fornecedor.prazosPagamento) ? fornecedor.prazosPagamento : [])
    .filter((d) => d !== null && d !== undefined && d !== '')
    .map((d) => Math.round(num(d)))
    .filter((d) => d >= 0)
  const pedidoMinimo = num(fornecedor.pedidoMinimo)
  const prazoEntrega = num(fornecedor.prazoEntregaDias)
  return {
    fornecedor: {
      id: fornecedorId,
      nome: nomeDe(fornecedor),
      razaoSocial: String(fornecedor.razaoSocial || fornecedor.nome || ''),
      documento: String(fornecedor.cnpj || fornecedor.cpf || ''),
      cidade: [fornecedor.cidade, fornecedor.estado].filter(Boolean).join('/'),
      telefone: String(fornecedor.celular || fornecedor.telefone || ''),
    },
    pedidoMinimo: pedidoMinimo > 0 ? arred(pedidoMinimo) : null,
    prazoEntregaDias: prazoEntrega > 0 ? Math.round(prazoEntrega) : null,
    prazosPagamentoFornecedor: prazos,
    modalidadeTransportePadrao: fornecedor.modalidadeTransportePadrao ? String(fornecedor.modalidadeTransportePadrao) : null,
    pedidosAbertos: pedidos
      .filter((p) => STATUS_EM_ABERTO.has(String(p.status)))
      .sort((a, b) => (Number(b.numero) || 0) - (Number(a.numero) || 0))
      .map(resumo),
    ultimasEntradas: pedidos
      .filter((p) => STATUS_COM_ENTRADA.has(String(p.status)))
      .sort((a, b) => quando(b).localeCompare(quando(a)))
      .slice(0, 10)
      .map(resumo),
    creditos: creditosDoFornecedor(banco, fornecedorId, pedidoId),
    pendencias: colecao(banco, 'pendenciasFornecedor')
      .filter((p) => String(p.fornecedorPessoaId) === fornecedorId && p.resolvido !== true)
      .map((p) => ({ id: String(p.id), tipo: String(p.tipo ?? ''), descricao: String(p.descricao ?? '') })),
    historicoComprasProduto: [],
  }
}

/** Últimas compras aprovadas do produto, da mais nova para a mais antiga. */
function historicoDoProduto(banco: Banco, produtoId: string) {
  const quando = (p: Registro) => String(p.aprovadoEm ?? p.createdAt ?? '')
  const historico: Record<string, unknown>[] = []
  const produto = colecao(banco, 'produtos').find((p) => String(p.id) === produtoId)
  const pedidos = colecao(banco, 'pedidosCompra')
    .filter((p) => STATUS_COM_PRECO.has(String(p.status)))
    .sort((a, b) => quando(b).localeCompare(quando(a)))
  for (const p of pedidos) {
    for (const item of (p.itens as Record<string, unknown>[] | undefined) ?? []) {
      if (String(item.produtoId) !== produtoId) continue
      const quantidade = num(item.quantidade)
      const preco = num(item.precoUnitario)
      if (quantidade <= 0 || preco <= 0) continue
      const liquido = item.totalLiquido == null ? quantidade * preco : num(item.totalLiquido)
      historico.push({
        pedidoNumero: Number(p.numero) || 0,
        fornecedorPessoaId: String(p.fornecedorPessoaId ?? ''),
        fornecedorNome: String(p.fornecedorNome ?? ''),
        data: quando(p),
        quantidade,
        precoUnitario: preco,
        // Preço e quantidade são por embalagem; com isto a tela converte para a embalagem de hoje.
        itensPorEmbalagem: fatorDaLinha(item, produto, p.fornecedorPessoaId, p.descricao),
        precoCusto: Math.round((liquido / quantidade) * 10000) / 10000,
        status: String(p.status ?? ''),
      })
    }
    if (historico.length >= 30) break
  }
  return { historico }
}

function registrarPendencia(banco: Banco, corpo: Record<string, unknown>, usuario: Registro) {
  const fornecedor = colecao(banco, 'fornecedores').find((f) => f.id === corpo.fornecedorPessoaId)
  if (!fornecedor) throw new ErroApoioPedidoCompra('Escolha o fornecedor da pendência.')
  const descricao = String(corpo.descricao ?? '').trim()
  if (descricao.length < 3) throw new ErroApoioPedidoCompra('Informe a descrição da pendência (mínimo 3 caracteres).')
  const tipo = String(corpo.tipo ?? '')
  if (!TIPOS_PENDENCIA.has(tipo)) throw new ErroApoioPedidoCompra('Escolha o tipo da pendência.')
  const agora = new Date().toISOString()
  const pendencia: Registro = {
    id: novoId(),
    fornecedorPessoaId: fornecedor.id,
    tipo,
    descricao,
    produtoId: corpo.produtoId ? String(corpo.produtoId) : null,
    resolvido: false,
    criadoPor: String(usuario.nome ?? ''),
    createdAt: agora,
    updatedAt: agora,
  }
  colecao(banco, 'pendenciasFornecedor').push(pendencia)
  return { pendencia }
}

function resolverPendencia(banco: Banco, id: string, corpo: Record<string, unknown>, usuario: Registro) {
  const pendencia = colecao(banco, 'pendenciasFornecedor').find((p) => String(p.id) === id)
  if (!pendencia) throw new ErroApoioPedidoCompra('Pendência não encontrada.', 404)
  pendencia.resolvido = corpo.resolvido !== false
  pendencia.resolvidoPor = pendencia.resolvido ? String(usuario.nome ?? '') : null
  pendencia.updatedAt = new Date().toISOString()
  return { pendencia }
}

function registrarCredito(banco: Banco, corpo: Record<string, unknown>, usuario: Registro) {
  const fornecedor = colecao(banco, 'fornecedores').find((f) => f.id === corpo.fornecedorPessoaId)
  if (!fornecedor) throw new ErroApoioPedidoCompra('Escolha o fornecedor do crédito.')
  const valor = arred(num(corpo.valor))
  if (valor <= 0) throw new ErroApoioPedidoCompra('Informe um valor de crédito maior que zero.')
  const agora = new Date().toISOString()
  const credito: Registro = {
    id: novoId(),
    fornecedorPessoaId: fornecedor.id,
    valor,
    origem: String(corpo.origem ?? '').trim() || null,
    vencimento: corpo.vencimento ? String(corpo.vencimento) : null,
    criadoPor: String(usuario.nome ?? ''),
    createdAt: agora,
    updatedAt: agora,
  }
  colecao(banco, 'creditosFornecedor').push(credito)
  return { credito }
}

/**
 * Recusa do crédito usado num pedido de compra ('' = pode gravar): o crédito tem de ser do
 * fornecedor do pedido e o valor usado não pode passar do saldo.
 */
export function recusaDoCreditoNoPedido(banco: Banco, pedido: Registro): string {
  if (!pedido.creditoFornecedorId || pedido.status === 'cancelado') return ''
  const usado = num(pedido.creditoAplicado)
  if (usado <= 0) return ''
  const credito = creditosDoFornecedor(banco, String(pedido.fornecedorPessoaId ?? ''), String(pedido.id ?? '')).find(
    (c) => c.id === String(pedido.creditoFornecedorId)
  )
  if (!credito) return 'O crédito escolhido não é deste fornecedor ou não tem mais saldo. Tire o crédito do pedido e salve de novo.'
  if (usado > credito.saldo + 0.004) {
    return `O crédito usado (${usado.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}) passa do saldo disponível (${credito.saldo.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}).`
  }
  return ''
}

export function tratarApoioPedidoCompra(
  banco: Banco,
  metodo: string,
  segmentos: string[],
  corpo: Record<string, unknown>,
  params: URLSearchParams,
  usuario: Registro
): Resposta {
  if (metodo === 'GET' && segmentos[1] === 'fornecedor') {
    return { corpo: contextoDoFornecedor(banco, String(segmentos[2] ?? ''), params.get('pedidoId') ?? '') }
  }
  if (metodo === 'GET' && segmentos[1] === 'produto') return { corpo: historicoDoProduto(banco, String(segmentos[2] ?? '')) }
  if (metodo === 'GET' && segmentos[1] === 'estoque') {
    const ids = (params.get('ids') ?? '').split(',').map((id) => id.trim()).filter(Boolean)
    return { corpo: { estoques: Object.fromEntries(disponiveisDosProdutos(banco, ids)) } }
  }
  if (segmentos[1] === 'pendencias-fornecedor') {
    if (metodo === 'POST' && !segmentos[2]) return { corpo: registrarPendencia(banco, corpo, usuario), status: 201 }
    if ((metodo === 'PATCH' || metodo === 'PUT') && segmentos[2]) return { corpo: resolverPendencia(banco, segmentos[2], corpo, usuario) }
  }
  if (segmentos[1] === 'creditos-fornecedor' && metodo === 'POST' && !segmentos[2]) {
    return { corpo: registrarCredito(banco, corpo, usuario), status: 201 }
  }
  throw new ErroApoioPedidoCompra('Esta ação não existe para o pedido de compra. Nada foi gravado.', 404)
}
