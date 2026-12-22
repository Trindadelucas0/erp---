import {
  entregaSemFrete,
  entregaSemEndereco,
  itemOrcamentoVazio,
  linhaPreenchida,
  somarDiasCivil,
  tipoEntregaParaGravar,
  tiposDeEntregaDoOrcamento,
  type ItemOrcamentoLayout,
  type OrcamentoLayout,
} from './orcamento-layout'
import type { CalculoFreteSalvo } from './frete'
import { exigeAgendamento } from './entrega-agendada'
import type { CrmOrcamento } from './vendas/crm'

export type EnderecoOrcamento = {
  cep: string
  logradouro: string
  numero: string
  bairro: string
  cidade: string
  uf: string
  /** Ponto marcado no mapa — referência para o motorista. */
  latitude?: number | null
  longitude?: number | null
  /** Ponto de referência escrito (ex.: "portão azul, ao lado da padaria"). */
  referencia?: string
}

export type ItemOrcamentoApi = {
  id: string
  produtoId: string | null
  codigo: string
  descricao: string
  marca: string
  ncm: string
  estoque: number | null
  multiploVenda: number
  permiteVendaFracionada: boolean
  miniatura: string | null
  quantidade: number
  unidade: string
  precoUnitario: number
  percentualDesconto: number
  valorSt: number
  tipoEntrega?: string
}

export type OrcamentoApi = {
  id: string
  numero: string
  data: string
  validade: string
  status: string
  vendedorId: string
  clienteCodigo: string
  clienteNome: string
  cnpj: string
  telefone: string
  email: string
  contato: string
  parametroBoletoId?: string | null
  prazosBoleto?: number[]
  parcelasCredito?: number | null
  condicaoPagamento: string
  condicaoPagamentoId?: string | null
  condicaoPagamentoNome?: string | null
  formasPagamento?: string[]
  acrescimoParcelas?: number[]
  ajusteGeralPercentual?: number
  parcelasEscolhidas?: number | null
  ajusteCondicaoPercentual?: number
  prazoEntrega: string
  dataEntrega?: string | null
  periodoEntrega?: string | null
  frete: string
  mensagem: string
  descontoTotal: number
  valorFrete: number
  outrasDespesas: number
  converterEmPedido: boolean
  creditoUsado?: number
  calculoFrete?: CalculoFreteSalvo | null
  endereco: EnderecoOrcamento
  complementares: string
  observacoes: string
  itens: ItemOrcamentoApi[]
  total: number
  pedidoVenda?: { id: string; numero: string } | null
  historico?: Array<{
    id: string
    acao: string
    descricao: string
    createdAt: string
    usuario: { id: string; name: string } | null
  }>
  /** Negociação: contatos, etapas, preços atualizados, recebimentos cancelados. */
  crm?: Partial<CrmOrcamento> | null
}

export type OrcamentoListaApi = {
  id: string
  numero: string
  clienteNome: string
  data: string
  status: string
  total: number
}

export const ENDERECO_ORCAMENTO_VAZIO: EnderecoOrcamento = {
  cep: '',
  logradouro: '',
  numero: '',
  bairro: '',
  cidade: '',
  uf: '',
}

function dataDeHoje(): string {
  const hoje = new Date()
  const mes = String(hoje.getMonth() + 1).padStart(2, '0')
  const dia = String(hoje.getDate()).padStart(2, '0')
  return `${hoje.getFullYear()}-${mes}-${dia}`
}

export function orcamentoEmBranco(opcoes?: {
  numeroPreview?: string
  validadeOrcamentoDias?: number
  vendedorId?: string
}): OrcamentoLayout {
  const data = dataDeHoje()
  const dias = opcoes?.validadeOrcamentoDias ?? 14
  return {
    numero: opcoes?.numeroPreview ?? '',
    data,
    validade: somarDiasCivil(data, dias),
    status: 'em_aberto',
    vendedorId: opcoes?.vendedorId ?? '',
    clienteCodigo: '',
    clienteNome: '',
    cnpj: '',
    telefone: '',
    email: '',
    contato: '',
    condicaoPagamento: '',
    prazoEntrega: 'no_ato',
    frete: '',
    mensagem: '',
    descontoTotal: 0,
    valorFrete: 0,
    outrasDespesas: 0,
    converterEmPedido: false,
    calculoFrete: null,
    pedidoVenda: null,
    historico: [],
    itens: [],
  }
}

/** Número e validade que o servidor informa para o orçamento novo; o que já foi preenchido na tela fica. */
export function comNumeroEValidade(atual: OrcamentoLayout, servidor: { numero: string; validadeOrcamentoDias: number }): OrcamentoLayout {
  // Já tem número: foi salvo antes de a resposta chegar, e o número gravado é o que vale.
  if (atual.numero) return atual
  // Validade já mudada à mão (diferente da provisória) também fica.
  const validade =
    atual.validade === orcamentoEmBranco().validade ? orcamentoEmBranco({ validadeOrcamentoDias: servidor.validadeOrcamentoDias }).validade : atual.validade
  return { ...atual, numero: servidor.numero ?? '', validade }
}

const semAcento = (v: string) => v.normalize('NFD').replace(/\p{M}/gu, '').trim().toLowerCase()

/**
 * Endereço com o que a busca de CEP devolveu. CEP genérico (cidade pequena) vem sem rua e bairro:
 * o que já estava digitado fica, a não ser que fosse o endereço de outra cidade.
 */
export function enderecoDoCep(
  atual: EnderecoOrcamento,
  dados: { street?: string | null; neighborhood?: string | null; city?: string | null; state?: string | null }
): EnderecoOrcamento {
  const cidade = dados.city ?? ''
  const uf = dados.state ?? ''
  const mesmaCidade = !atual.cidade.trim() || (semAcento(atual.cidade) === semAcento(cidade) && (!atual.uf || semAcento(atual.uf) === semAcento(uf)))
  return {
    ...atual,
    logradouro: dados.street || (mesmaCidade ? atual.logradouro : ''),
    bairro: dados.neighborhood || (mesmaCidade ? atual.bairro : ''),
    cidade,
    uf,
  }
}

export function statusAoSalvar(status: string): string {
  return status === 'em_aberto' ? 'em_aberto' : status
}

export function montarCorpoOrcamento(
  orcamento: OrcamentoLayout,
  endereco: EnderecoOrcamento,
  complementares: string,
  observacoes: string,
  opcoes?: { numeroAoCriar?: string }
) {
  const numero =
    opcoes?.numeroAoCriar !== undefined ? opcoes.numeroAoCriar : orcamento.numero
  // Com tipo de entrega por item, vale o conjunto: basta um item "Entregar" para ter frete, endereço e data.
  const tipos = tiposDeEntregaDoOrcamento(orcamento)
  const semFrete = tipos.every(entregaSemFrete)
  const agendar = tipos.some(exigeAgendamento)
  const enderecoGravar = tipos.every(entregaSemEndereco)
    ? ENDERECO_ORCAMENTO_VAZIO
    : endereco
  return {
    numero,
    data: orcamento.data,
    validade: orcamento.validade,
    status: statusAoSalvar(orcamento.status),
    vendedorId: orcamento.vendedorId,
    clienteCodigo: orcamento.clienteCodigo,
    clienteNome: orcamento.clienteNome,
    cnpj: orcamento.cnpj,
    telefone: orcamento.telefone,
    email: orcamento.email,
    contato: orcamento.contato,
    condicaoPagamento: orcamento.condicaoPagamento,
    parametroBoletoId: orcamento.parametroBoletoId ?? null,
    prazosBoleto: orcamento.prazosBoleto ?? [],
    parcelasCredito: orcamento.parcelasCredito ?? null,
    condicaoPagamentoId: orcamento.condicaoPagamentoId ?? null,
    ajusteCondicaoPercentual: orcamento.ajusteCondicaoPercentual ?? 0,
    parcelasEscolhidas: orcamento.parcelasEscolhidas ?? null,
    prazoEntrega: orcamento.prazoEntrega,
    // Data e período só valem para "Entregar".
    dataEntrega: agendar ? orcamento.dataEntrega || null : null,
    periodoEntrega: agendar ? orcamento.periodoEntrega || null : null,
    frete: semFrete ? '' : orcamento.frete,
    mensagem: orcamento.mensagem,
    descontoTotal: orcamento.descontoTotal,
    valorFrete: semFrete ? 0 : orcamento.valorFrete,
    outrasDespesas: orcamento.outrasDespesas,
    converterEmPedido: orcamento.converterEmPedido,
    creditoUsado: Math.max(0, Number(orcamento.creditoUsado) || 0),
    calculoFrete: semFrete ? null : orcamento.calculoFrete ?? null,
    endereco: enderecoGravar,
    complementares,
    observacoes,
    itens: orcamento.itens.filter(linhaPreenchida).map((item) => ({
      id: item.id,
      produtoId: item.produtoId,
      codigo: item.codigo,
      descricao: item.descricao,
      marca: item.marca,
      ncm: item.ncm,
      quantidade: item.quantidade,
      unidade: item.unidade,
      precoUnitario: item.precoUnitario,
      percentualDesconto: item.percentualDesconto,
      valorSt: item.valorSt,
      // Regra de quantidade do produto: gravada para a conferência continuar valendo ao reabrir.
      multiploVenda: item.multiploVenda,
      permiteVendaFracionada: item.permiteVendaFracionada,
      // Só vai quando é diferente do padrão do orçamento.
      tipoEntrega: tipoEntregaParaGravar(item.tipoEntrega, orcamento.prazoEntrega),
    })),
  }
}

/** Histórico da tela: os registros da negociação, do mais novo para o mais antigo. */
function historicoDoOrcamento(api: OrcamentoApi): OrcamentoLayout['historico'] {
  const registros = (api.crm?.interacoes ?? []).map((i, n) => ({
    id: `negociacao-${n}`,
    acao: i.tipo,
    descricao: i.texto,
    createdAt: i.em,
    usuario: i.por ? { id: '', name: i.por } : null,
  }))
  return [...(api.historico ?? []), ...registros].sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
}

export function deOrcamentoApi(api: OrcamentoApi): {
  orcamento: OrcamentoLayout
  endereco: EnderecoOrcamento
  complementares: string
  observacoes: string
} {
  // Item gravado sem id (versão antiga): id local para a tela não misturar as linhas.
  const itens: ItemOrcamentoLayout[] = api.itens.map((item, i) => ({ ...item, id: item.id || `item-${i + 1}` }))

  return {
    orcamento: {
      numero: api.numero,
      data: api.data,
      validade: api.validade,
      status: api.status,
      vendedorId: api.vendedorId,
      clienteCodigo: api.clienteCodigo,
      clienteNome: api.clienteNome,
      cnpj: api.cnpj,
      telefone: api.telefone,
      email: api.email,
      contato: api.contato,
      condicaoPagamento: api.condicaoPagamento,
      parametroBoletoId: api.parametroBoletoId ?? null,
      prazosBoleto: api.prazosBoleto ?? [],
      parcelasCredito: api.parcelasCredito ?? null,
      condicaoPagamentoId: api.condicaoPagamentoId ?? null,
      condicaoPagamentoNome: api.condicaoPagamentoNome ?? null,
      formasPagamento: Array.isArray(api.formasPagamento) ? api.formasPagamento : [],
      acrescimoParcelas: Array.isArray(api.acrescimoParcelas) ? api.acrescimoParcelas : [],
      ajusteGeralPercentual: api.ajusteGeralPercentual,
      parcelasEscolhidas: api.parcelasEscolhidas ?? null,
      ajusteCondicaoPercentual: Number(api.ajusteCondicaoPercentual) || 0,
      prazoEntrega: api.prazoEntrega,
      dataEntrega: api.dataEntrega ?? '',
      periodoEntrega: api.periodoEntrega ?? '',
      frete: api.frete,
      mensagem: api.mensagem,
      descontoTotal: api.descontoTotal,
      valorFrete: api.valorFrete,
      outrasDespesas: api.outrasDespesas,
      converterEmPedido: api.converterEmPedido,
      creditoUsado: Number(api.creditoUsado) || 0,
      calculoFrete: api.calculoFrete ?? null,
      pedidoVenda: api.pedidoVenda ?? null,
      historico: historicoDoOrcamento(api),
      itens,
    },
    endereco: api.endereco,
    complementares: api.complementares,
    observacoes: api.observacoes,
  }
}
