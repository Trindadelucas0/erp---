import { mascaraCep, mascaraCnpj, mascaraCpf, mascaraTelefone } from '@/lib/documentos'
import { precoNaCondicao } from '@/lib/financeiro/condicoes-pagamento'
import { pontoSalvoDoCliente } from '@/lib/ponto-entrega'

export const AVISO_SEM_GRAVACAO =
  'Gravação, impressão e envio ficam para a próxima etapa.'

export const MENSAGEM_CLIENTE_EXEMPLO = [
  'Obrigado pelo seu interesse em nossos produtos.',
  'Este orçamento é válido pelo período informado acima.',
  'Em caso de dúvidas, estamos à disposição.',
].join('\n')

export type OpcaoFixa = {
  value: string
  label: string
}

export const OPCOES_STATUS_ORCAMENTO: readonly OpcaoFixa[] = [
  { value: 'em_aberto', label: 'Em aberto' },
  { value: 'expirado', label: 'Expirado' },
  { value: 'convertido', label: 'Convertido' },
  { value: 'perdido', label: 'Perdido' },
]

/** Pessoa que pode aparecer como vendedor (vem de GET /users: funcionários com acesso). */
export type VendedorOpcao = { id: string; name: string; cargo?: string | null; active?: boolean }

/** Vendedor e Administrador vendem. */
export function ehCargoVendedor(cargo?: string | null): boolean {
  return /vendedor|administrador/i.test(cargo ?? '')
}

/** Nome do vendedor pelo id (ou o próprio id, se não estiver na lista). */
export function nomeDoVendedor(id: string | null | undefined, vendedores: VendedorOpcao[]): string {
  if (!id) return '—'
  return vendedores.find((v) => v.id === id)?.name ?? id
}

export const OPCOES_CONDICAO_PAGAMENTO: readonly OpcaoFixa[] = [
  { value: 'dinheiro', label: 'Dinheiro' },
  { value: 'pix', label: 'Pix' },
  { value: 'boleto', label: 'Boleto' },
  { value: 'cartao_debito', label: 'Cartão de Débito' },
  { value: 'cartao_credito', label: 'Cartão de Crédito' },
]

export const OPCOES_TIPO_ENTREGA: readonly OpcaoFixa[] = [
  { value: 'no_ato', label: 'No ato' },
  { value: 'a_retirar', label: 'A retirar' },
  { value: 'entregar', label: 'Entregar' },
  { value: 'por_encomenda', label: 'Por encomenda' },
]

const LEGADO_TIPO_ENTREGA: readonly OpcaoFixa[] = [
  { value: 'a_combinar', label: 'A combinar (legado)' },
  { value: '7', label: '7 dias (legado)' },
  { value: '15', label: '15 dias (legado)' },
  { value: '30', label: '30 dias (legado)' },
]

export function entregaNoAto(prazoEntrega: string): boolean {
  return prazoEntrega === 'no_ato'
}

export function entregaSemEndereco(prazoEntrega: string): boolean {
  return prazoEntrega === 'no_ato' || prazoEntrega === 'a_retirar'
}

/** Pedido com item para entregar precisa de endereço (logradouro e cidade); null = ok. */
export function faltaEnderecoDeEntrega(temItemParaEntregar: boolean, endereco: unknown): string | null {
  if (!temItemParaEntregar) return null
  const e = (endereco ?? {}) as { logradouro?: unknown; cidade?: unknown }
  return String(e.logradouro ?? '').trim() && String(e.cidade ?? '').trim()
    ? null
    : 'Informe o endereço de entrega (logradouro e cidade): há item para entregar.'
}

/** Entregar e por encomenda exigem a observação interna (para a logística/compras). */
export function exigeObservacaoInterna(prazoEntrega: unknown): boolean {
  return prazoEntrega === 'entregar' || prazoEntrega === 'por_encomenda' || prazoEntrega === 'encomenda'
}

/** Mensagem de erro quando falta a observação interna obrigatória; null = ok. */
export function faltaObservacaoInterna(prazoEntrega: unknown, observacao: unknown): string | null {
  if (!exigeObservacaoInterna(prazoEntrega) || String(observacao ?? '').trim()) return null
  return `Preencha a observação interna: ela é obrigatória para ${prazoEntrega === 'entregar' ? 'entregar' : 'por encomenda'}.`
}

export function entregaSemFrete(prazoEntrega: string): boolean {
  return prazoEntrega === 'no_ato' || prazoEntrega === 'a_retirar'
}

// ─── Tipo de entrega por item ────────────────────────────────────────────────
// O campo "Tipo de entrega" do orçamento é o padrão; o item só guarda o seu quando é diferente.

type ItemComTipoEntrega = { tipoEntrega?: string | null; codigo?: string; descricao?: string }
type OrcamentoComTipos = { prazoEntrega: string; itens: readonly ItemComTipoEntrega[] }

export function rotuloTipoEntrega(valor: string): string {
  return [...OPCOES_TIPO_ENTREGA, ...LEGADO_TIPO_ENTREGA].find((o) => o.value === valor)?.label ?? valor
}

/** Tipo de entrega que vale para o item: o dele, se tiver um; senão o padrão do orçamento. */
export function tipoEntregaDoItem(item: ItemComTipoEntrega, padrao: string): string {
  const proprio = String(item.tipoEntrega ?? '')
  return OPCOES_TIPO_ENTREGA.some((o) => o.value === proprio) ? proprio : padrao
}

/** O que gravar no item: nada quando é igual ao padrão do orçamento. */
export function tipoEntregaParaGravar(tipo: string | null | undefined, padrao: string): string | undefined {
  const valor = String(tipo ?? '')
  return valor && valor !== padrao && OPCOES_TIPO_ENTREGA.some((o) => o.value === valor) ? valor : undefined
}

// Hierarquia dos tipos, na ordem de OPCOES_TIPO_ENTREGA: No ato (1) < A retirar (2) < Entregar (3) <
// Por encomenda (4). O padrão do orçamento é sempre o nível mais alto entre os itens.

const linhaComProduto = (i: ItemComTipoEntrega) => Boolean(i.codigo?.trim() || i.descricao?.trim())

/**
 * Acerta o padrão do orçamento pelo item de nível mais alto (sobe e desce sozinho) e regrava em
 * cada item só o tipo que foge do novo padrão. Sem itens, ou com padrão antigo ("A combinar"),
 * o padrão fica como está.
 */
export function padraoPelaHierarquia<T extends ItemComTipoEntrega>(orcamento: { prazoEntrega: string; itens: readonly T[] }): {
  prazoEntrega: string
  itens: T[]
} {
  const ordem = OPCOES_TIPO_ENTREGA.map((o) => o.value)
  const padrao = orcamento.prazoEntrega
  const niveis = orcamento.itens.filter(linhaComProduto).map((i) => ordem.indexOf(tipoEntregaDoItem(i, padrao)))
  const novo = niveis.length && ordem.includes(padrao) ? ordem[Math.max(...niveis)] : padrao
  return {
    prazoEntrega: novo,
    itens: orcamento.itens.map((i) => ({ ...i, tipoEntrega: linhaComProduto(i) ? tipoEntregaParaGravar(tipoEntregaDoItem(i, padrao), novo) : undefined })),
  }
}

/** Padrão trocado à mão: todos os itens passam a seguir o novo padrão. */
export function trocarPadraoDeEntrega<T extends ItemComTipoEntrega>(orcamento: { itens: readonly T[] }, novo: string): { prazoEntrega: string; itens: T[] } {
  return { prazoEntrega: novo, itens: orcamento.itens.map((i) => ({ ...i, tipoEntrega: undefined })) }
}

/** Tipos de entrega presentes no orçamento (sem itens: só o padrão), na ordem das opções. */
export function tiposDeEntregaDoOrcamento(orcamento: OrcamentoComTipos): string[] {
  const preenchidos = orcamento.itens.filter((i) => Boolean(i.codigo?.trim() || i.descricao?.trim()))
  if (!preenchidos.length) return [orcamento.prazoEntrega]
  const usados = new Set(preenchidos.map((i) => tipoEntregaDoItem(i, orcamento.prazoEntrega)))
  const ordem = OPCOES_TIPO_ENTREGA.map((o) => o.value)
  return [...usados].sort((a, b) => (ordem.indexOf(a) + 1 || 99) - (ordem.indexOf(b) + 1 || 99))
}

/** Algum item (ou o padrão, sem itens) é de um tipo que atende à regra? */
export function algumTipoDeEntrega(orcamento: OrcamentoComTipos, regra: (tipo: string) => boolean): boolean {
  return tiposDeEntregaDoOrcamento(orcamento).some(regra)
}

export type GrupoTipoEntrega = { tipo: string; rotulo: string; qtdItens: number; total: number }

/** Itens e valor (produtos + ST) de cada tipo de entrega, para o resumo abaixo da tabela. */
export function resumoPorTipoEntrega(
  orcamento: Pick<OrcamentoLayout, 'prazoEntrega' | 'itens' | 'ajusteCondicaoPercentual'>
): GrupoTipoEntrega[] {
  const grupos = new Map<string, { qtdItens: number; centavos: number }>()
  for (const item of orcamento.itens.filter(linhaPreenchida)) {
    const tipo = tipoEntregaDoItem(item, orcamento.prazoEntrega)
    const grupo = grupos.get(tipo) ?? { qtdItens: 0, centavos: 0 }
    grupo.qtdItens += 1
    grupo.centavos += centavosLinha(itemNaCondicao(item, orcamento.ajusteCondicaoPercentual)) + Math.round(item.valorSt * 100)
    grupos.set(tipo, grupo)
  }
  return tiposDeEntregaDoOrcamento(orcamento)
    .filter((tipo) => grupos.has(tipo))
    .map((tipo) => ({ tipo, rotulo: rotuloTipoEntrega(tipo), qtdItens: grupos.get(tipo)!.qtdItens, total: grupos.get(tipo)!.centavos / 100 }))
}

export function opcoesTipoEntregaOrcamento(valorAtual: string): readonly OpcaoFixa[] {
  if (!valorAtual || OPCOES_TIPO_ENTREGA.some((opcao) => opcao.value === valorAtual)) {
    return OPCOES_TIPO_ENTREGA
  }
  const legado = LEGADO_TIPO_ENTREGA.find((opcao) => opcao.value === valorAtual)
  if (legado) return [...OPCOES_TIPO_ENTREGA, legado]
  return [...OPCOES_TIPO_ENTREGA, { value: valorAtual, label: valorAtual }]
}

export const OPCOES_FRETE: readonly OpcaoFixa[] = [
  { value: 'cif', label: 'CIF - Pago por nós' },
  { value: 'fob', label: 'FOB - Pago pelo cliente' },
]

export type ItemOrcamentoLayout = {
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
  /** Tipo de entrega só deste item; vazio = o padrão do orçamento. */
  tipoEntrega?: string
}

export type OrcamentoLayout = {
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
  /** Condição cadastrada em Configurações › Financeiro › Condições de Pagamento. */
  condicaoPagamentoId?: string | null
  condicaoPagamentoNome?: string | null
  /** Formas aceitas pela condição (vazio = orçamento antigo, de uma forma só). */
  formasPagamento?: string[]
  /** Crédito: acréscimo % por quantidade de parcelas (posição 0 = 1x), copiado da condição. */
  acrescimoParcelas?: number[]
  /** Ajuste % da condição nas formas sem parcelas. */
  ajusteGeralPercentual?: number
  /** Parcelas no crédito previstas pelo vendedor (null = não definido). */
  parcelasEscolhidas?: number | null
  /** Acréscimo (+) ou desconto (−) da condição, em % sobre os produtos. */
  ajusteCondicaoPercentual?: number
  prazoEntrega: string
  /** Entrega agendada (tipo "Entregar"): data AAAA-MM-DD e período manha/tarde. */
  dataEntrega?: string
  periodoEntrega?: string
  frete: string
  mensagem: string
  descontoTotal: number
  valorFrete: number
  outrasDespesas: number
  converterEmPedido: boolean
  /**
   * Crédito do cliente (devolução) que o vendedor marcou para abater neste orçamento.
   * No recebimento entra como forma de pagamento "Crédito do cliente".
   */
  creditoUsado?: number
  /** Último cálculo de frete pela rota (veículo, distância, tempo e valor). */
  calculoFrete?: import('./frete').CalculoFreteSalvo | null
  pedidoVenda: { id: string; numero: string } | null
  historico: Array<{
    id: string
    acao: string
    descricao: string
    createdAt: string
    usuario: { id: string; name: string } | null
  }>
  itens: ItemOrcamentoLayout[]
}

export type ResumoOrcamento = {
  subtotal: number
  descontoTotal: number
  frete: number
  outrasDespesas: number
  /** Acréscimo (+) ou desconto (−) da condição de pagamento, em R$. */
  ajusteCondicao: number
  total: number
  totalSt: number
  qtdItens: number
  qtdTotal: number
}

export function itemOrcamentoVazio(id: string): ItemOrcamentoLayout {
  return {
    id,
    produtoId: null,
    codigo: '',
    descricao: '',
    marca: '',
    ncm: '',
    estoque: null,
    multiploVenda: 1,
    permiteVendaFracionada: true,
    miniatura: null,
    quantidade: 1,
    unidade: 'UN',
    precoUnitario: 0,
    percentualDesconto: 0,
    valorSt: 0,
  }
}

export function linhaPreenchida(item: ItemOrcamentoLayout): boolean {
  return Boolean(item.codigo.trim() || item.descricao.trim())
}

export function valorLiquidoUnitario(item: ItemOrcamentoLayout): number {
  const preco4 = Math.round(item.precoUnitario * 10000)
  const liquido4 = Math.round((preco4 * (100 - item.percentualDesconto)) / 100)
  return liquido4 / 10000
}

/** Item com o preço unitário já com o acréscimo/desconto da condição de pagamento. */
export function itemNaCondicao<T extends ItemOrcamentoLayout>(item: T, ajustePercentual: unknown): T {
  return Number(ajustePercentual) ? { ...item, precoUnitario: precoNaCondicao(item.precoUnitario, ajustePercentual) } : item
}

export function totalLinha(item: ItemOrcamentoLayout): number {
  return centavosLinha(item) / 100
}

export function resumirOrcamento(
  orcamento: Pick<OrcamentoLayout, 'itens' | 'descontoTotal' | 'valorFrete' | 'outrasDespesas' | 'ajusteCondicaoPercentual'>
): ResumoOrcamento {
  const pct = Number(orcamento.ajusteCondicaoPercentual) || 0
  // Acréscimo/desconto da condição embutido no preço unitário de cada item.
  const preenchidos = orcamento.itens.filter(linhaPreenchida).map((item) => itemNaCondicao(item, pct))
  const liquidoSemCondicao = orcamento.itens.reduce((soma, item) => soma + centavosLinha(item), 0)
  const subtotalCentavos = preenchidos.reduce(
    (soma, item) => soma + Math.round(item.precoUnitario * item.quantidade * 100),
    0
  )
  const liquidoCentavos = preenchidos.reduce((soma, item) => soma + centavosLinha(item), 0)
  // Desconto geral em R$ (orçamento antigo ou criado pela integração): o servidor subtrai do total, a tela também.
  const descontoGeralCentavos = Math.max(0, Math.round((Number(orcamento.descontoTotal) || 0) * 100))
  const descontoCentavos = subtotalCentavos - liquidoCentavos + descontoGeralCentavos
  const totalStCentavos = preenchidos.reduce(
    (soma, item) => soma + Math.round(item.valorSt * 100),
    0
  )
  const freteCentavos = Math.round(orcamento.valorFrete * 100)
  const outrasCentavos = Math.round(orcamento.outrasDespesas * 100)
  const qtdTotal = preenchidos.reduce((soma, item) => soma + item.quantidade, 0)
  // Quanto a condição mudou nos produtos (já está dentro dos preços e do total).
  const ajusteCentavos = liquidoCentavos - liquidoSemCondicao

  return {
    subtotal: subtotalCentavos / 100,
    descontoTotal: descontoCentavos / 100,
    frete: freteCentavos / 100,
    outrasDespesas: outrasCentavos / 100,
    ajusteCondicao: ajusteCentavos / 100,
    total: (liquidoCentavos - descontoGeralCentavos + freteCentavos + outrasCentavos + totalStCentavos) / 100,
    totalSt: totalStCentavos / 100,
    qtdItens: preenchidos.length,
    qtdTotal,
  }
}

/**
 * Opções do campo Vendedor: pessoas ativas com cargo de Vendedor/Administrador, o usuário
 * logado e o vendedor já gravado no orçamento (sempre com o nome, nunca o id).
 */
export function opcoesVendedorOrcamento(
  usuario?: { id: string; name: string } | null,
  valorAtual?: string,
  vendedores: VendedorOpcao[] = []
): OpcaoFixa[] {
  const opcoes: OpcaoFixa[] = vendedores
    .filter((v) => v.active !== false && ehCargoVendedor(v.cargo))
    .map((v) => ({ value: v.id, label: v.name }))
  if (usuario?.id && !opcoes.some((opcao) => opcao.value === usuario.id)) {
    opcoes.push({ value: usuario.id, label: usuario.name })
  }
  if (valorAtual && !opcoes.some((opcao) => opcao.value === valorAtual)) {
    opcoes.push({ value: valorAtual, label: nomeDoVendedor(valorAtual, vendedores) })
  }
  return opcoes.sort((a, b) => a.label.localeCompare(b.label, 'pt-BR'))
}

export function vendedorIdNovoOrcamento(usuario?: {
  id: string
  cargo?: string | null
} | null): string {
  // Vendedor e Administrador vendem: o orçamento já nasce no nome deles.
  if (usuario?.id && ehCargoVendedor(usuario.cargo)) return usuario.id
  return ''
}

export function avisoQuantidadeForaDoMultiplo(
  item: Pick<ItemOrcamentoLayout, 'permiteVendaFracionada' | 'multiploVenda' | 'quantidade'>
): string | null {
  if (item.permiteVendaFracionada) return null
  const multiplo = Number(item.multiploVenda)
  if (!Number.isFinite(multiplo) || multiplo <= 0) return null
  const quociente = item.quantidade / multiplo
  if (Math.abs(quociente - Math.round(quociente)) > 0.000001) {
    return `Quantidade deve ser múltipla de ${multiplo}`
  }
  return null
}

// ─── Item repetido ───────────────────────────────────────────────────────────
// O mesmo produto não pode aparecer em duas linhas do orçamento: para vender mais, aumenta a
// quantidade da linha que já existe.

type ItemComProduto = { produtoId?: string | null; descricao?: string; codigo?: string }

/** Número da linha (1, 2, …) em que o produto já está no orçamento, ou 0. */
export function linhaDoProduto(itens: readonly ItemComProduto[], produtoId: string | null | undefined): number {
  if (!produtoId) return 0
  return itens.findIndex((i) => i.produtoId === produtoId) + 1
}

/** Texto do aviso quando tentam adicionar um produto que já está no orçamento. */
export function avisoProdutoRepetido(item: ItemComProduto, linha: number): string {
  return `${item.descricao || item.codigo || 'Este produto'} já está no orçamento (linha ${linha}). Para vender mais, aumente a quantidade nessa linha.`
}

/** Produtos que aparecem em mais de uma linha (para impedir salvar), com as linhas de cada um. */
export function produtosRepetidos(itens: readonly ItemComProduto[]): { nome: string; linhas: number[] }[] {
  const porProduto = new Map<string, { nome: string; linhas: number[] }>()
  itens.forEach((i, indice) => {
    if (!i.produtoId) return
    const atual = porProduto.get(i.produtoId) ?? { nome: i.descricao || i.codigo || 'Produto', linhas: [] }
    atual.linhas.push(indice + 1)
    porProduto.set(i.produtoId, atual)
  })
  return [...porProduto.values()].filter((p) => p.linhas.length > 1)
}

/** Mensagem de erro para salvar um orçamento com produto repetido ('' = sem repetição). */
export function erroProdutosRepetidos(itens: readonly ItemComProduto[]): string {
  const repetidos = produtosRepetidos(itens)
  if (!repetidos.length) return ''
  const lista = repetidos.map((p) => `${p.nome} (linhas ${p.linhas.join(' e ')})`).join('; ')
  return `Produto repetido no orçamento: ${lista}. Deixe uma linha só para cada produto (some as quantidades e apague a repetida).`
}

/**
 * Itens da importação com IA: o produto que já está no orçamento fica de fora; o que vem
 * repetido na própria importação vira uma linha só, somando as quantidades.
 */
export function separarImportados<T extends { produtoId: string; quantidade: number }>(
  importados: readonly T[],
  jaNoOrcamento: readonly ItemComProduto[]
): { novos: T[]; jaExistentes: T[] } {
  const novos: T[] = []
  const jaExistentes: T[] = []
  for (const item of importados) {
    if (linhaDoProduto(jaNoOrcamento, item.produtoId)) {
      jaExistentes.push(item)
      continue
    }
    const mesmo = novos.find((n) => n.produtoId === item.produtoId)
    if (mesmo) mesmo.quantidade += item.quantidade
    else novos.push({ ...item })
  }
  return { novos, jaExistentes }
}

export type SituacaoEstoque = 'ok' | 'baixo' | 'sem' | 'desconhecido'

/**
 * Ponto colorido da coluna Estoque:
 * vermelho ('sem') = a quantidade passa do estoque;
 * laranja ('baixo') = cobre a quantidade, mas sobram menos de 2 unidades depois do pedido;
 * verde ('ok') = estoque ok.
 */
export function situacaoEstoque(estoque: number | null, quantidade: number): SituacaoEstoque {
  if (estoque == null) return 'desconhecido'
  if (quantidade > estoque || estoque <= 0) return 'sem'
  if (estoque - quantidade < 2) return 'baixo'
  return 'ok'
}

export function rotuloSituacaoEstoque(situacao: SituacaoEstoque, estoque: number | null, quantidade = 0): string {
  if (situacao === 'desconhecido') return 'Estoque não informado'
  const qtd = `${(estoque ?? 0).toLocaleString('pt-BR')} em estoque`
  if (situacao === 'sem') return `Passa do estoque (${qtd})`
  const sobra = Math.round(((estoque ?? 0) - quantidade) * 1000) / 1000
  if (situacao === 'baixo') return `Sobram ${sobra.toLocaleString('pt-BR')} depois do pedido (${qtd})`
  return `Estoque ok (${qtd})`
}

export function rotuloStatusOrcamento(status: string): string {
  return OPCOES_STATUS_ORCAMENTO.find((opcao) => opcao.value === status)?.label ?? status
}

export function formatarDataCivil(iso: string): string {
  const [ano, mes, dia] = iso.split('-')
  if (!ano || !mes || !dia) return iso
  return `${dia}/${mes}/${ano}`
}

export function somarDiasCivil(isoData: string, dias: number): string {
  const partes = isoData.split('-').map(Number)
  const ano = partes[0]
  const mes = partes[1]
  const dia = partes[2]
  if (!ano || !mes || !dia) return isoData
  const data = new Date(ano, mes - 1, dia)
  data.setDate(data.getDate() + dias)
  const mesStr = String(data.getMonth() + 1).padStart(2, '0')
  const diaStr = String(data.getDate()).padStart(2, '0')
  return `${data.getFullYear()}-${mesStr}-${diaStr}`
}

export function formatarQuantidade(valor: number): string {
  return valor.toLocaleString('pt-BR', { minimumFractionDigits: 3, maximumFractionDigits: 3 })
}

export function formatarPrecoUnitario(valor: number): string {
  return valor.toLocaleString('pt-BR', { minimumFractionDigits: 4, maximumFractionDigits: 4 })
}

export function formatarEstoque(valor: number | null): string {
  if (valor == null) return '—'
  return valor.toLocaleString('pt-BR', { maximumFractionDigits: 0 })
}

export const EXEMPLO_ORCAMENTO: OrcamentoLayout = {
  numero: 'ORC-000123',
  data: '2026-09-16',
  validade: '2026-09-30',
  status: 'em_aberto',
  vendedorId: '199',
  clienteCodigo: '11.838',
  clienteNome: 'B&F COMERCIO E SERVICO DE MATERIAIS DE CONSTRUCAO LTDA',
  cnpj: '12.345.678/0001-90',
  telefone: '(61) 3401-3340',
  email: 'contato@bef.com.br',
  contato: 'João Silva',
  condicaoPagamento: 'cartao_credito',
  prazoEntrega: 'no_ato',
  frete: 'cif',
  mensagem: MENSAGEM_CLIENTE_EXEMPLO,
  descontoTotal: 41.24,
  valorFrete: 0,
  outrasDespesas: 0,
  converterEmPedido: true,
  pedidoVenda: null,
  historico: [],
  itens: [
    {
      id: 'item-1',
      produtoId: null,
      codigo: '13.205',
      descricao: 'TIJOLO FURADO 19 X 19 X 11.5',
      marca: '',
      ncm: '6904.10.00',
      estoque: 1250,
      multiploVenda: 1,
      permiteVendaFracionada: true,
      miniatura: null,
      quantidade: 1,
      unidade: 'UN',
      precoUnitario: 1.49,
      percentualDesconto: 0,
      valorSt: 0,
    },
    {
      id: 'item-2',
      produtoId: null,
      codigo: '17.890',
      descricao: 'TORNEIRA LAVATÓRIO ABS CROMADO',
      marca: '',
      ncm: '8481.80.19',
      estoque: 320,
      multiploVenda: 1,
      permiteVendaFracionada: true,
      miniatura: null,
      quantidade: 5,
      unidade: 'UN',
      precoUnitario: 45,
      percentualDesconto: 5,
      valorSt: 0,
    },
    {
      id: 'item-3',
      produtoId: null,
      codigo: '22.450',
      descricao: 'VARAL DE PAREDE ALUMÍNIO 1,20M',
      marca: '',
      ncm: '7616.99.00',
      estoque: 85,
      multiploVenda: 1,
      permiteVendaFracionada: true,
      miniatura: null,
      quantidade: 2,
      unidade: 'UN',
      precoUnitario: 78,
      percentualDesconto: 0,
      valorSt: 0,
    },
    {
      id: 'item-4',
      produtoId: null,
      codigo: '33.110',
      descricao: 'VASO SANITÁRIO CERÂMICO BRANCO',
      marca: '',
      ncm: '6910.10.00',
      estoque: 42,
      multiploVenda: 1,
      permiteVendaFracionada: true,
      miniatura: null,
      quantidade: 1,
      unidade: 'UN',
      precoUnitario: 459,
      percentualDesconto: 10,
      valorSt: 0,
    },
  ],
}

export function clonarExemploOrcamento(): OrcamentoLayout {
  return {
    ...EXEMPLO_ORCAMENTO,
    itens: EXEMPLO_ORCAMENTO.itens.map((item) => ({ ...item })),
  }
}

export type ModoClienteOrcamento = 'digitar' | 'buscar'

export type DadosClienteOrcamento = {
  clienteCodigo: string
  clienteNome: string
  cnpj: string
  telefone: string
  email: string
  contato: string
}

export type ClienteCadastroOrcamento = {
  tipo?: string | null
  nome: string
  cnpj?: string | null
  cpf?: string | null
  email?: string | null
  telefone?: string | null
  cep?: string | null
  logradouro?: string | null
  numero?: string | null
  bairro?: string | null
  cidade?: string | null
  estado?: string | null
  /** Cadastro com mais de um endereço: o principal (o da nota fiscal) e os de entrega. */
  enderecos?: EnderecoCadastroCliente[] | null
}

export type EnderecoCadastroCliente = {
  tipo?: string | null
  apelido?: string | null
  cep?: string | null
  logradouro?: string | null
  numero?: string | null
  bairro?: string | null
  cidade?: string | null
  estado?: string | null
  /** Ponto do mapa guardado neste endereço por um pedido pago (lib/ponto-entrega). */
  ponto?: unknown
}

/** Um endereço do cadastro que o vendedor pode escolher para a entrega do orçamento. */
export type OpcaoEnderecoCliente = {
  chave: string
  /** "Principal" ou o apelido do endereço de entrega (sem apelido: "Entrega"). */
  nome: string
  /** O endereço em uma linha: "Rua X, 10 · Bairro · Cidade/UF". */
  linha: string
  principal: boolean
  /** Já tem ponto guardado no mapa (de um pedido pago neste endereço). */
  temPonto: boolean
  endereco: EnderecoEntregaOrcamento
}

export type EnderecoEntregaOrcamento = {
  cep: string
  logradouro: string
  numero: string
  bairro: string
  cidade: string
  uf: string
}

export const CLIENTE_ORCAMENTO_VAZIO: DadosClienteOrcamento = {
  clienteCodigo: '',
  clienteNome: '',
  cnpj: '',
  telefone: '',
  email: '',
  contato: '',
}

/** Padrão é buscar no cadastro; só abre em digitação quando o cliente foi digitado (nome sem código). */
export function modoClienteDoOrcamento(clienteCodigo: string, clienteNome = ''): ModoClienteOrcamento {
  if (clienteCodigo.trim()) return 'buscar'
  return clienteNome.trim() ? 'digitar' : 'buscar'
}

export function aplicarClienteNoOrcamento(cliente: ClienteCadastroOrcamento): DadosClienteOrcamento {
  const documento = documentoFormatado(cliente)
  return {
    clienteCodigo: documento,
    clienteNome: cliente.nome,
    cnpj: documento,
    telefone: cliente.telefone ? mascaraTelefone(cliente.telefone) : '',
    email: cliente.email?.trim() ?? '',
    contato: '',
  }
}

function enderecoDoCadastro(e: EnderecoCadastroCliente): EnderecoEntregaOrcamento {
  return {
    cep: e.cep ? mascaraCep(String(e.cep)) : '',
    logradouro: e.logradouro?.trim() ?? '',
    numero: e.numero?.trim() ?? '',
    bairro: e.bairro?.trim() ?? '',
    cidade: e.cidade?.trim() ?? '',
    uf: e.estado?.trim() ?? '',
  }
}

const enderecoTemConteudo = (e: EnderecoEntregaOrcamento) => !!(e.cep || e.logradouro || e.cidade)

function enderecoEmUmaLinha(e: EnderecoEntregaOrcamento): string {
  const rua = [e.logradouro, e.numero].filter(Boolean).join(', ')
  const local = [e.cidade, e.uf].filter(Boolean).join('/')
  return [rua, e.bairro, local].filter(Boolean).join(' · ') || e.cep
}

/**
 * Endereços do cadastro que servem para a entrega, na ordem da lista do orçamento: o principal
 * (o da nota fiscal, que também pode receber a entrega) e depois os de entrega. No cadastro com
 * um endereço só (campos simples), ele é o principal. Endereço em branco não entra.
 */
export function enderecosDoCliente(cliente: ClienteCadastroOrcamento): OpcaoEnderecoCliente[] {
  const lista = Array.isArray(cliente.enderecos) ? cliente.enderecos.filter(Boolean) : []
  const doPrincipal = lista.find((e) => e.tipo === 'principal')
  const principalDaLista = doPrincipal ? enderecoDoCadastro(doPrincipal) : null
  const principal = principalDaLista && enderecoTemConteudo(principalDaLista) ? principalDaLista : enderecoDoCadastro(cliente)
  const opcoes: OpcaoEnderecoCliente[] = []
  const temPonto = (endereco: EnderecoEntregaOrcamento) => pontoSalvoDoCliente(cliente as Record<string, unknown>, endereco) !== null
  if (enderecoTemConteudo(principal)) {
    opcoes.push({ chave: 'principal', nome: 'Principal', linha: enderecoEmUmaLinha(principal), principal: true, temPonto: temPonto(principal), endereco: principal })
  }
  lista.forEach((e, indice) => {
    if (e.tipo === 'principal') return
    const endereco = enderecoDoCadastro(e)
    if (!enderecoTemConteudo(endereco)) return
    opcoes.push({ chave: `entrega-${indice}`, nome: e.apelido?.trim() || 'Entrega', linha: enderecoEmUmaLinha(endereco), principal: false, temPonto: temPonto(endereco), endereco })
  })
  return opcoes
}

/** Endereço que entra sozinho no orçamento ao escolher o cliente: o principal do cadastro. */
export function enderecoEntregaDoCliente(
  cliente: ClienteCadastroOrcamento
): EnderecoEntregaOrcamento {
  return enderecosDoCliente(cliente).find((o) => o.principal)?.endereco ?? enderecoDoCadastro(cliente)
}

function documentoFormatado(cliente: ClienteCadastroOrcamento): string {
  const cnpj = (cliente.cnpj ?? '').replace(/\D/g, '')
  const cpf = (cliente.cpf ?? '').replace(/\D/g, '')
  if (cliente.tipo === 'PF' || (!cnpj && cpf)) return mascaraCpf(cpf)
  return mascaraCnpj(cnpj)
}

function centavosLinha(item: ItemOrcamentoLayout): number {
  if (!linhaPreenchida(item)) return 0
  // A mesma conta do servidor (totalOrcamento em app/api): quantidade × preço × desconto, arredondado
  // uma vez só ao centavo. Arredondar o unitário antes dava diferença de centavos no total cobrado.
  return Math.round(item.quantidade * item.precoUnitario * (1 - (Number(item.percentualDesconto) || 0) / 100) * 100)
}
