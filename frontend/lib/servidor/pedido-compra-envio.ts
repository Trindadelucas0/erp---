/**
 * Pedido de compra: duplicar, mandar ao fornecedor e decidir sobre o documento que ele devolveu.
 *
 *   POST /pedidos-compra/:id/copiar                                   → pedido novo em rascunho
 *   GET  /pedidos-compra/:id/mensagem-fornecedor                      → texto e telefone para o WhatsApp
 *   POST /pedidos-compra/:id/enviar-fornecedor                        → o mesmo, e anota que foi enviado
 *   POST /pedidos-compra/:id/voltar-para-rascunho                     → volta para mudar o pedido
 *   POST /pedidos-compra/:id/anexos-fornecedor/:anexoId/aprovar
 *   POST /pedidos-compra/:id/anexos-fornecedor/:anexoId/solicitar-ajuste → { motivo }
 *
 * O sistema não manda nada sozinho: abre o WhatsApp com o texto pronto e quem envia é a pessoa.
 */
import { colecao, novoId, proximoNumero, type Banco, type Registro } from '@/lib/servidor/banco-json'
import { fatorDaLinha } from '@/lib/embalagem-compra'
import { anexoDoPedido, comAnexosDoPedido, documentosDoPedido } from '@/lib/servidor/anexos'
import { completarPedidoCompra } from '@/lib/servidor/compras-gestao'
import { produtoDoItem } from '@/lib/servidor/estoque'
import { telefonesDoCadastro } from '@/lib/servidor/orcamento-documento'
import type { AvisoWhatsappPortal } from '@/lib/whatsapp-portal'
import { rotuloStatusUi } from '@/lib/status-pedido-compra'

type Resposta = { corpo: unknown; status?: number }
const falha = (mensagem: string, status = 400): Resposta => ({ corpo: { mensagem }, status })
const num = (v: unknown) => Number(String(v ?? '').replace(',', '.')) || 0
const moeda = (v: unknown) => num(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
const itensDe = (pedido: Registro) => (Array.isArray(pedido.itens) ? (pedido.itens as Record<string, unknown>[]) : [])

const ACOES_POST = new Set(['copiar', 'enviar-fornecedor', 'voltar-para-rascunho'])

/** A rota é daqui? Diz também se só lê o banco. */
export function ehRotaDeEnvioPedidoCompra(metodo: string, segmentos: string[]): 'leitura' | 'gravacao' | null {
  const [recurso, id, acao, anexoId, decisao] = segmentos
  if (recurso !== 'pedidos-compra' || !id) return null
  if (metodo === 'GET') return acao === 'mensagem-fornecedor' && !anexoId ? 'leitura' : null
  if (metodo !== 'POST') return null
  if (ACOES_POST.has(acao ?? '') && !anexoId) return 'gravacao'
  return acao === 'anexos-fornecedor' && anexoId && (decisao === 'aprovar' || decisao === 'solicitar-ajuste') ? 'gravacao' : null
}

/** Pedido novo em rascunho com o mesmo conteúdo. Datas, crédito, recebimento, documentos e aprovação não vão junto. */
function copiar(banco: Banco, origem: Registro): Registro {
  const agora = new Date().toISOString()
  const itens = itensDe(origem).map((item) => ({
    id: novoId(),
    produtoId: item.produtoId,
    produtoNome: item.produtoNome,
    produtoSku: item.produtoSku,
    produtoMarca: item.produtoMarca,
    codigoOriginal: item.codigoOriginal ?? null,
    quantidade: item.quantidade,
    unidade: item.unidade,
    precoUnitario: item.precoUnitario,
    percentualDesconto: item.percentualDesconto ?? null,
    valorDesconto: item.valorDesconto ?? null,
    outrasDespesas: item.outrasDespesas ?? null,
    previsaoEntrega: null,
    itensPorEmbalagem: fatorDaLinha(item, produtoDoItem(banco, item), origem.fornecedorPessoaId, origem.descricao),
    ordem: item.ordem,
  }))
  const pedidos = colecao(banco, 'pedidosCompra')
  const novo: Registro = {
    id: novoId(),
    numero: proximoNumero(banco, 'pedidosCompra', pedidos),
    status: 'rascunho',
    ativo: true,
    createdAt: agora,
    updatedAt: agora,
    itens,
    prazosPagamento: Array.isArray(origem.prazosPagamento) ? (origem.prazosPagamento as Registro[]).map((p) => ({ ...p, vencimento: '' })) : null,
    dataFaturamento: null,
    previsaoEntrega: null,
    creditoFornecedorId: null,
    creditoAplicado: null,
  }
  for (const campo of [
    'fornecedorPessoaId',
    'fornecedorNome',
    'transportadoraPessoaId',
    'transportadoraNome',
    'modalidadeTransporte',
    'condicaoPagamento',
    'tipoCompra',
    'rateioParcelas',
    'valorFrete',
    'valorFreteSugerido',
    'observacoes',
    'observacoesInternas',
  ]) {
    if (campo in origem) novo[campo] = origem[campo]
  }
  completarPedidoCompra(banco, novo)
  pedidos.push(novo)
  return novo
}

function textoDoPedido(pedido: Registro): string {
  const itens = itensDe(pedido)
  // Link do WhatsApp tem tamanho limitado: pedido grande vai resumido, e o completo sai pelo Imprimir.
  const linhas = itens.slice(0, 30).map((i) => {
    const codigo = i.codigoOriginal ? ` (cód. ${i.codigoOriginal})` : ''
    return `- ${num(i.quantidade).toLocaleString('pt-BR')} ${i.unidade ?? ''} ${i.produtoNome ?? ''}${codigo}: ${moeda(i.precoUnitario)}`
  })
  if (itens.length > 30) linhas.push(`... e mais ${itens.length - 30} itens.`)
  const entrega = String(pedido.previsaoEntrega ?? '').slice(0, 10).split('-').reverse().join('/')
  return [
    `Olá! Segue o nosso pedido de compra nº ${pedido.numero}:`,
    ...linhas,
    num(pedido.valorFrete) > 0 ? `Frete: ${moeda(pedido.valorFrete)}` : '',
    `Total: ${moeda(pedido.totalLiquido)}`,
    entrega ? `Entrega prevista: ${entrega}` : '',
    pedido.observacoes ? `Observações: ${pedido.observacoes}` : '',
    'Pode confirmar e nos mandar o seu documento do pedido, por favor?',
  ]
    .filter(Boolean)
    .join('\n')
}

function avisoAoFornecedor(banco: Banco, pedido: Registro, texto: string): AvisoWhatsappPortal {
  const fornecedor = colecao(banco, 'fornecedores').find((f) => f.id === pedido.fornecedorPessoaId)
  // Os marcados como WhatsApp vêm primeiro; um número só, para não abrir várias janelas.
  const [telefone] = telefonesDoCadastro(fornecedor)
  if (!telefone) {
    return { avisoWhatsappDisponivel: false, mensagemAviso: 'O fornecedor está sem telefone com DDD no cadastro. Complete em Cadastros › Fornecedores, ou imprima o pedido e envie de outra forma.' }
  }
  return {
    avisoWhatsappDisponivel: true,
    telefonesWhatsapp: [{ id: telefone.numero, valor: telefone.numero, valorFormatado: telefone.exibicao, whatsapp: true }],
    textoWhatsapp: texto,
  }
}

export function tratarEnvioPedidoCompra(banco: Banco, metodo: string, segmentos: string[], corpo: Record<string, unknown>, usuario: Registro): Resposta {
  const [, id, acao, anexoId, decisao] = segmentos
  const pedido = colecao(banco, 'pedidosCompra').find((p) => p.id === id)
  if (!pedido) return falha('Pedido de compra não encontrado.', 404)
  const agora = new Date().toISOString()
  const situacao = rotuloStatusUi(String(pedido.status)).toLowerCase()

  if (acao === 'copiar') return { corpo: { pedido: copiar(banco, pedido) }, status: 201 }

  if (metodo === 'GET') return { corpo: avisoAoFornecedor(banco, pedido, textoDoPedido(pedido)) }

  if (acao === 'enviar-fornecedor') {
    if (!['enviado', 'aprovado'].includes(String(pedido.status))) return falha(`O pedido de compra nº ${pedido.numero} está ${situacao}: conclua o pedido antes de enviar ao fornecedor.`, 409)
    const aviso = avisoAoFornecedor(banco, pedido, textoDoPedido(pedido))
    if (aviso.avisoWhatsappDisponivel) {
      pedido.enviadoFornecedorEm = agora
      pedido.enviadoFornecedorPor = String(usuario.nome ?? '')
      pedido.updatedAt = agora
    }
    return { corpo: { ...aviso, enviadoFornecedorEm: pedido.enviadoFornecedorEm ?? null } }
  }

  if (acao === 'voltar-para-rascunho') {
    if (pedido.status !== 'enviado') return falha(`O pedido de compra nº ${pedido.numero} está ${situacao} e não pode voltar para rascunho.`, 409)
    pedido.status = 'rascunho'
    pedido.enviadoFornecedorEm = null
    pedido.updatedAt = agora
    // O pedido vai mudar: o documento aprovado era do pedido de antes e precisa ser conferido de novo.
    for (const anexo of documentosDoPedido(banco, id)) if (anexo.statusConferencia === 'aprovado') anexo.statusConferencia = 'pendente'
    return { corpo: { pedido: comAnexosDoPedido(banco, pedido) } }
  }

  // Decisão sobre o documento do fornecedor.
  if (pedido.status === 'cancelado') return falha('O pedido de compra está cancelado: os documentos ficam só para consulta.', 409)
  const anexo = anexoDoPedido(banco, id, String(anexoId))
  if (!anexo) return falha('Documento não encontrado.', 404)
  if (decisao === 'aprovar') {
    Object.assign(anexo, { statusConferencia: 'aprovado', motivoAjuste: null, conferidoEm: agora, conferidoPor: String(usuario.nome ?? '') })
    // Sem aviso ao fornecedor: aprovar o documento é decisão interna.
    return { corpo: { avisoWhatsappDisponivel: false, mensagemAviso: '' } }
  }
  const motivo = String(corpo.motivo ?? '').trim().slice(0, 1000)
  if (motivo.length < 3) return falha('Descreva o motivo da divergência.')
  Object.assign(anexo, { statusConferencia: 'ajuste_solicitado', motivoAjuste: motivo, conferidoEm: agora, conferidoPor: String(usuario.nome ?? '') })
  return { corpo: avisoAoFornecedor(banco, pedido, `Olá! No documento do pedido de compra nº ${pedido.numero} encontramos uma divergência: ${motivo}\nPode corrigir e nos mandar de novo, por favor?`) }
}
