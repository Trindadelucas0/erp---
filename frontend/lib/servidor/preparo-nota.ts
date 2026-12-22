/**
 * Preparo das notas de compra: em que fila cada nota está, o que falta nela e o que se resolve em
 * lote (fornecedores novos e destinos). É a parte da tela Entrada de Notas que não mexe em estoque;
 * as regras da entrada ficam em lib/servidor/recebimento-compras.ts.
 */
import { colecao, novoId, type Banco, type Registro } from '@/lib/servidor/banco-json'
import { prepararCodigoNovo } from '@/lib/servidor/codigo-produto'
import { documentoDaPessoa } from '@/lib/servidor/contas-pessoa'
import { prepararContatoEEndereco } from '@/lib/servidor/contato-endereco-pessoa'
import { destinoDaNota, ehDestino } from '@/lib/servidor/destino-nota'
import { freteNaNota } from '@/lib/servidor/frete-cte'
import { gravarPessoaDoRegistro, papeisDaPessoa, repetidoNoMesmoPapel } from '@/lib/servidor/pessoa-unica'
import {
  ErroRecebimentoCompra,
  definirDestino,
  faltaVencimento,
  hojeLocal,
  lerEmitente,
  ligarFornecedor,
  ligarItem,
  pagamentoParaConferir,
  parcelasDaNota,
  type ItemRecebimento,
} from '@/lib/servidor/recebimento-compras'
import { normalizarUnidade } from '@/lib/embalagem-compra'
import type { FilaDaNota, LinhaDaFila, PainelDeNotas, PendenciaDaNota } from '@/lib/entrada-notas'

const notas = (banco: Banco) => colecao(banco, 'recebimentosCompra')
const itensDe = (r: Registro) => (r.itens as ItemRecebimento[] | undefined) ?? []
const soDigitos = (v: unknown) => String(v ?? '').replace(/\D/g, '')
const dinheiro = (v: number) => Math.round(v * 100) / 100
const plural = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`

// ─── O que falta e a fila ────────────────────────────────────────────────────

/** O que falta para a nota em preparação andar, na ordem de resolver. */
export function pendenciasDaNota(banco: Banco, r: Registro): PendenciaDaNota[] {
  if (r.status !== 'vinculo') return []
  if (r.canceladaNaSefazEm) return [{ tipo: 'cancelada', texto: 'Cancelada pelo fornecedor', acao: 'Recusar nota' }]
  const lista: PendenciaDaNota[] = []
  const { destino, confirmado } = destinoDaNota(r)
  if (!r.fornecedorId) lista.push({ tipo: 'fornecedor', texto: 'Fornecedor novo', acao: 'Cadastrar fornecedor' })
  if (!confirmado) lista.push({ tipo: 'destino', texto: destino === 'consumo' ? 'Parece uso e consumo' : 'Parece equipamento da empresa', acao: 'Confirmar destino' })
  if (destino === 'revenda') {
    const itens = itensDe(r)
    const soltos = itens.filter((i) => !i.produtoId).length
    const conversoes = itens.filter((i) => i.produtoId && i.conversaoPendente).length
    if (soltos) lista.push({ tipo: 'itens', texto: `${soltos} de ${plural(itens.length, 'item', 'itens')} sem produto`, acao: 'Ligar itens' })
    if (conversoes) lista.push({ tipo: 'conversao', texto: plural(conversoes, 'unidade a converter', 'unidades a converter'), acao: 'Informar conversão' })
  }
  if (pagamentoParaConferir(r)) lista.push({ tipo: 'pagamento', texto: 'Nota diz "sem pagamento"', acao: 'Conferir pagamento' })
  if (faltaVencimento(banco, r)) {
    lista.push(parcelasDaNota(banco, r).fonte === 'sem_prazo' ? { tipo: 'vencimento', texto: 'Falta informar as parcelas', acao: 'Informar parcelas' } : { tipo: 'vencimento', texto: 'Sem vencimento', acao: 'Informar vencimento' })
  }
  return lista
}

const GUARDA_ENCERRADA = ['concluida', 'cancelada']

/** Ordens de guarda desta nota que a logística ainda não terminou. */
export function guardasAbertas(banco: Banco, r: Registro): number {
  const ids = new Set(((r.requisicoesGuarda as { id: string }[] | undefined) ?? []).map((g) => g.id))
  return ids.size ? colecao(banco, 'requisicoes').filter((q) => ids.has(q.id) && !GUARDA_ENCERRADA.includes(String(q.status))).length : 0
}

export function filaDaNota(banco: Banco, r: Registro, pendencias = pendenciasDaNota(banco, r)): FilaDaNota {
  switch (String(r.status)) {
    case 'vinculo':
      return pendencias.length ? 'resolver' : 'receber'
    case 'conferencia':
      return 'conferencia'
    case 'divergente':
    case 'devolucao':
      return 'diferenca'
    case 'concluido':
      if ((r.pendenciaFornecedor as { aberta?: boolean } | null | undefined)?.aberta) return 'diferenca'
      return guardasAbertas(banco, r) ? 'guardar' : 'concluidas'
    default:
      return 'recusadas'
  }
}

/** Parcelas de nota que ainda não deu entrada: a conta vence mesmo com a mercadoria parada aqui. */
const parcelasPrevistas = (banco: Banco, r: Registro) => (['concluido', 'cancelado'].includes(String(r.status)) || r.canceladaNaSefazEm ? [] : parcelasDaNota(banco, r).parcelas)

function situacaoEAcao(r: Registro, fila: FilaDaNota, pendencias: PendenciaDaNota[], revenda: boolean): { situacao: string; acao: string } {
  switch (fila) {
    case 'resolver':
      return { situacao: '', acao: pendencias[0].acao }
    case 'receber':
      return revenda ? { situacao: 'Pronta: falta registrar a chegada', acao: 'Registrar chegada' } : { situacao: 'Pronta: falta confirmar o recebimento', acao: 'Confirmar recebimento' }
    case 'conferencia':
      if (r.contagemOk) return { situacao: 'Contagem bateu: falta dar entrada', acao: 'Dar entrada' }
      return { situacao: r.contagemResponsavelNome ? `Contagem com ${r.contagemResponsavelNome}` : 'Na fila da contagem', acao: 'Ver contagem' }
    case 'diferenca':
      if (r.status === 'devolucao') return { situacao: 'Falta a foto da devolução assinada', acao: 'Anexar foto' }
      if (r.status === 'concluido') return { situacao: 'Pendência aberta com o fornecedor', acao: 'Resolver pendência' }
      return { situacao: 'Contagem diferente da nota', acao: 'Decidir diferença' }
    case 'guardar':
      return { situacao: 'Entrada feita: falta guardar', acao: 'Ver guarda' }
    case 'concluidas':
      return { situacao: r.semEstoque === 'ja_recebida' ? 'Concluída sem mexer no estoque' : revenda ? 'Entrada feita e guardada' : 'Concluída, sem estoque', acao: 'Abrir nota' }
    default:
      return { situacao: r.manifestacaoDestinatario ? 'Recusada' : 'Cancelada', acao: 'Abrir nota' }
  }
}

/** A linha sem os CT-e: eles só são procurados para as notas que vão para a tela. */
function linhaDaFila(banco: Banco, r: Registro, hoje: string): LinhaDaFila {
  const pendencias = pendenciasDaNota(banco, r)
  const fila = filaDaNota(banco, r, pendencias)
  const destino = destinoDaNota(r)
  const pedido = r.pedidoCompraId ? colecao(banco, 'pedidosCompra').find((p) => p.id === r.pedidoCompraId) : undefined
  const itens = itensDe(r)
  return {
    id: r.id,
    numeroNota: String(r.numeroNota ?? ''),
    fornecedorNome: String(r.fornecedorNome ?? ''),
    emitidaEm: String(r.emitidaEm ?? '').slice(0, 10) || null,
    valorTotal: Number(r.valorTotal) || 0,
    qtdItens: itens.length,
    primeiroItem: itens[0]?.descricao ?? '',
    fila,
    ...situacaoEAcao(r, fila, pendencias, destino.destino === 'revenda'),
    pendencias,
    destino: destino.destino,
    destinoConfirmado: destino.confirmado,
    destinoMotivo: destino.motivo,
    pedidoNumero: pedido ? String(pedido.numero ?? '') : null,
    previsaoEntrega: String(pedido?.previsaoEntrega ?? '').slice(0, 10) || null,
    venceAteHoje: parcelasPrevistas(banco, r).some((p) => p.vencimento && p.vencimento <= hoje),
    ctes: [],
  }
}

const FECHADAS: FilaDaNota[] = ['concluidas', 'recusadas']

function compararLinhas(a: LinhaDaFila, b: LinhaDaFila): number {
  // Histórico: a mais nova primeiro. Trabalho a fazer: o que vence, o que chega antes e o mais antigo.
  if (FECHADAS.includes(a.fila)) return String(b.emitidaEm ?? '').localeCompare(String(a.emitidaEm ?? ''))
  return (
    Number(b.venceAteHoje) - Number(a.venceAteHoje) ||
    (a.previsaoEntrega ?? '9999').localeCompare(b.previsaoEntrega ?? '9999') ||
    a.pendencias.length - b.pendencias.length ||
    String(a.emitidaEm ?? '').localeCompare(String(b.emitidaEm ?? ''))
  )
}

/** Tudo o que a lista da Entrada de Notas mostra: contagem de cada fila, as notas da fila aberta e os lotes. */
export function painelDeNotas(banco: Banco, params: URLSearchParams): PainelDeNotas {
  const hoje = hojeLocal()
  const de = params.get('dataDe') ?? ''
  const ate = params.get('dataAte') ?? ''
  const busca = (params.get('busca') ?? '').trim().toLowerCase()
  const digitos = soDigitos(busca)
  const limite = Math.min(500, Math.max(1, Number(params.get('limite')) || 100))
  const todas = notas(banco)
  const filtradas = todas.filter((r) => {
    const dia = String(r.emitidaEm ?? '').slice(0, 10)
    if (dia && ((de && dia < de) || (ate && dia > ate))) return false
    if (!busca) return true
    const texto = `${r.fornecedorNome ?? ''} ${r.numeroNota ?? ''} ${r.pedidoCompraNumero ?? ''} ${itensDe(r).map((i) => i.descricao).join(' ')}`.toLowerCase()
    if (texto.includes(busca)) return true
    // Chave, CNPJ ou número colado: só compara quando o que se digitou é mesmo um número.
    return digitos.length >= 3 && /^[\d./-\s]+$/.test(busca) && [r.chaveAcesso, r.fornecedorCnpj].some((v) => soDigitos(v).includes(digitos))
  })
  const linhas = filtradas.map((r) => linhaDaFila(banco, r, hoje))
  const contagens: Record<FilaDaNota, number> = { resolver: 0, receber: 0, conferencia: 0, diferenca: 0, guardar: 0, concluidas: 0, recusadas: 0 }
  for (const l of linhas) contagens[l.fila]++

  const pedida = params.get('fila') as FilaDaNota | null
  const fila: FilaDaNota = pedida && pedida in contagens ? pedida : 'resolver'
  const daFila = linhas.filter((l) => l.fila === fila).sort(compararLinhas)
  const porId = new Map(filtradas.map((r) => [r.id, r]))

  // Lotes e vencimentos olham todas as notas: não somem porque alguém filtrou a lista.
  const novos = new Map<string, PainelDeNotas['fornecedoresNovos'][number]>()
  for (const r of todas) {
    const cnpj = soDigitos(r.fornecedorCnpj)
    if (r.status !== 'vinculo' || r.fornecedorId || r.canceladaNaSefazEm || !cnpj) continue
    const atual = novos.get(cnpj)
    if (atual) {
      atual.notas++
      atual.valor = dinheiro(atual.valor + (Number(r.valorTotal) || 0))
      continue
    }
    const emitente = lerEmitente(r.xml)
    novos.set(cnpj, {
      documento: cnpj,
      nome: String(r.fornecedorNome ?? ''),
      cidade: [emitente.cidade, emitente.estado].filter(Boolean).join('/'),
      notas: 1,
      valor: Number(r.valorTotal) || 0,
      jaCadastradoComo: papeisDaPessoa(banco, cnpj),
    })
  }
  const parcelasVencendo = todas
    .flatMap((r) =>
      parcelasPrevistas(banco, r)
        .filter((p) => p.vencimento && p.vencimento <= hoje)
        .map((p) => ({ notaId: r.id, numeroNota: String(r.numeroNota ?? ''), fornecedorNome: String(r.fornecedorNome ?? ''), vencimento: p.vencimento, valor: p.valor }))
    )
    .sort((a, b) => a.vencimento.localeCompare(b.vencimento))
  return {
    fila,
    contagens,
    total: daFila.length,
    notas: daFila.slice(0, limite).map((l) => ({ ...l, ctes: freteNaNota(banco, porId.get(l.id)!).ctes })),
    fornecedoresNovos: [...novos.values()].sort((a, b) => a.nome.localeCompare(b.nome)),
    destinosParaConfirmar: todas
      .filter((r) => r.status === 'vinculo' && !r.canceladaNaSefazEm && !destinoDaNota(r).confirmado)
      .map((r) => {
        const { destino, motivo } = destinoDaNota(r)
        return { id: r.id, numeroNota: String(r.numeroNota ?? ''), fornecedorNome: String(r.fornecedorNome ?? ''), valorTotal: Number(r.valorTotal) || 0, primeiroItem: itensDe(r)[0]?.descricao ?? '', qtdItens: itensDe(r).length, destino, motivo }
      }),
    parcelasVencendo,
    hoje,
  }
}

// ─── Em lote ─────────────────────────────────────────────────────────────────

/**
 * Cadastra os fornecedores escolhidos com os dados das notas e liga as notas a eles. Quem já está no
 * cadastro com outro papel (cliente, transportadora) entra com os dados que já tem: a nota não os troca.
 */
export function cadastrarFornecedoresDasNotas(banco: Banco, corpo: Record<string, unknown>, usuario: Registro): { cadastrados: number; notasLigadas: number } {
  const documentos = Array.isArray(corpo.documentos) ? [...new Set((corpo.documentos as unknown[]).map(soDigitos).filter(Boolean))] : []
  if (!documentos.length) throw new ErroRecebimentoCompra('Escolha ao menos um fornecedor para cadastrar.')
  let cadastrados = 0
  let notasLigadas = 0
  for (const documento of documentos) {
    const doFornecedor = notas(banco).filter((r) => r.status === 'vinculo' && !r.fornecedorId && soDigitos(r.fornecedorCnpj) === documento)
    if (!doFornecedor.length) throw new ErroRecebimentoCompra('Um dos fornecedores não tem nota esperando cadastro. Atualize a tela e tente de novo.', 409)
    if (!repetidoNoMesmoPapel(banco, 'fornecedores', documento)) {
      criarFornecedor(banco, documento, doFornecedor)
      cadastrados++
    }
    for (const r of doFornecedor) {
      ligarFornecedor(banco, r, usuario)
      if (r.fornecedorId) notasLigadas++
    }
  }
  return { cadastrados, notasLigadas }
}

function criarFornecedor(banco: Banco, documento: string, dasNotas: Registro[]) {
  const pessoaFisica = documento.length === 11
  const maisNova = [...dasNotas].sort((a, b) => String(b.emitidaEm ?? '').localeCompare(String(a.emitidaEm ?? '')))[0]
  const { telefone, simplesNacional, ie, im, nome, nomeFantasia, ...endereco } = lerEmitente(maisNova.xml)
  const preenchidos = (dados: Record<string, string>) => Object.fromEntries(Object.entries(dados).filter(([, v]) => v))
  const nomeDaNota = nome || String(maisNova.fornecedorNome ?? '')
  const jaExiste = papeisDaPessoa(banco, documento).length > 0
  const destinos = dasNotas.map((r) => destinoDaNota(r).destino)
  const corpo: Record<string, unknown> = {
    ...(pessoaFisica ? { cpf: documento } : { cnpj: documento }),
    ...(jaExiste
      ? {}
      : {
          tipo: pessoaFisica ? 'PF' : 'PJ',
          nome: nomeDaNota,
          ...preenchidos({ telefone, ...endereco }),
          ...(pessoaFisica ? {} : { ...preenchidos({ nomeFantasia, ie, im }), simplesNacional }),
        }),
    tipoRevenda: destinos.includes('revenda'),
    tipoConsumo: destinos.some((d) => d !== 'revenda'),
    tipoPrestadorServico: false,
    permitirVinculoManual: true,
    exigirItensEntrada: false,
    prazosPagamento: [],
    planosFinanceirosIds: [],
    cfopsEntradaIds: [],
    paresPlanoCfopPadrao: [],
    fornecedoresVinculadosIds: [],
    observacoes: 'Cadastrado com os dados da nota de compra.',
  }
  prepararContatoEEndereco(banco, 'fornecedores', undefined, corpo)
  const agora = new Date().toISOString()
  const novo: Registro = { ...corpo, id: novoId(), ativo: true, createdAt: agora, updatedAt: agora }
  colecao(banco, 'fornecedores').push(novo)
  gravarPessoaDoRegistro(banco, 'fornecedores', novo, corpo)
  // Cadastro antigo sem nome em nenhum papel: vale o da nota.
  if (!novo.nome) novo.nome = nomeDaNota
  if (!documentoDaPessoa(novo)) throw new ErroRecebimentoCompra(`O fornecedor ${nomeDaNota} está sem CNPJ válido na nota. Cadastre em Fornecedores.`)
}

/** Confirma para que são várias notas de uma vez. */
export function confirmarDestinos(banco: Banco, corpo: Record<string, unknown>, usuario: Registro): { confirmados: number } {
  const pedidos = Array.isArray(corpo.destinos) ? (corpo.destinos as Record<string, unknown>[]) : []
  if (!pedidos.length) throw new ErroRecebimentoCompra('Escolha o destino de ao menos uma nota.')
  for (const p of pedidos) {
    const r = notas(banco).find((x) => x.id === p?.id)
    if (!r) throw new ErroRecebimentoCompra('Nota não encontrada.', 404)
    if (!ehDestino(p.destino)) throw new ErroRecebimentoCompra(`NF ${r.numeroNota}: escolha revenda, uso e consumo ou equipamento da empresa.`)
    definirDestino(r, p.destino, usuario)
  }
  return { confirmados: pedidos.length }
}

// ─── Produto novo a partir do item ───────────────────────────────────────────

/**
 * Cria o produto com os dados do item da nota e já o liga. Nasce como no cadastro de produtos: sem
 * preço, até alguém definir em Precificação.
 */
export function criarProdutoDoItem(banco: Banco, r: Registro, corpo: Record<string, unknown>, usuario: Registro): { produtoId: string; repetidos: number } {
  const item = itensDe(r).find((i) => i.id === corpo.itemId)
  if (!item) throw new ErroRecebimentoCompra('Item não encontrado.', 404)
  if (r.status !== 'vinculo') throw new ErroRecebimentoCompra('A nota já saiu do preparo: não dá mais para criar produto por ela.', 409)
  if (item.produtoId) throw new ErroRecebimentoCompra('Este item já está ligado a um produto.', 409)
  const nomeVenda = String(corpo.nomeVenda ?? '').trim().toUpperCase()
  if (nomeVenda.length < 2) throw new ErroRecebimentoCompra('Escreva o nome do produto.')
  const unidade = String(corpo.unidade ?? '').trim().toUpperCase()
  if (!unidade) throw new ErroRecebimentoCompra('Informe a unidade de estoque do produto.')
  const produtos = colecao(banco, 'produtos')
  const igual = produtos.find((p) => String(p.nomeVenda ?? '').trim().toUpperCase() === nomeVenda || (!!item.ean && soDigitos(p.codigoBarras) === item.ean))
  if (igual) throw new ErroRecebimentoCompra(`Já existe o produto ${igual.nomeVenda} (código ${igual.sku ?? 'sem código'}). Ligue o item a ele em vez de criar outro.`, 409)
  const mesmaUnidade = normalizarUnidade(unidade) === normalizarUnidade(item.unidade)
  // Confere a conversão antes de criar: sem ela o produto ficaria solto no cadastro.
  const fator = mesmaUnidade ? 1 : Number(String(corpo.itensPorEmbalagem ?? '').replace(',', '.'))
  if (!(fator > 0)) throw new ErroRecebimentoCompra(`Informe quantos ${unidade} há em 1 ${item.unidade} da nota.`)
  const ncm = soDigitos(item.ncm)
  const agora = new Date().toISOString()
  const dados: Record<string, unknown> = {
    ativo: true,
    nomeVenda,
    nomeCompra: item.descricao,
    marca: '',
    unidade,
    tipoEntrega: 'pronta_entrega',
    entregaNoAto: true,
    entregaARetirar: true,
    entregar: true,
    entregaPorEncomenda: false,
    flagDevolucao: true,
    flagComissao: true,
    controlaEstoque: true,
    permiteEstoqueNegativo: false,
    bloqueadoCompra: false,
    bloqueadoVenda: false,
    desativarAoZerarEstoque: false,
    // O código de barras da nota é o da embalagem do fornecedor: só serve se a unidade for a mesma.
    ...(item.ean && mesmaUnidade ? { codigoBarras: item.ean } : {}),
    multiploVenda: 1,
    permiteVendaFracionada: false,
    embalagensMaster: [],
    enderecosEstoque: [],
    similaresIds: [],
    fornecedores: r.fornecedorId ? [{ fornecedorPessoaId: r.fornecedorId, codigoFornecedor: item.codigoFornecedor || undefined, unidadeEntrada: item.unidade, multiplicadorEntrada: fator, ordem: 0 }] : [],
    ...(ncm && colecao(banco, 'ncms').some((n) => soDigitos(n.codigo) === ncm && n.ativo !== false) ? { ncm } : {}),
    criadoPorId: String(usuario.id ?? ''),
  }
  const recusa = prepararCodigoNovo(banco, dados)
  if (recusa) throw new ErroRecebimentoCompra(recusa, 409)
  const produto: Registro = { ...dados, id: novoId(), createdAt: agora, updatedAt: agora }
  produtos.push(produto)
  const repetidos = ligarItem(banco, r, item.id, { produtoId: produto.id, ...(mesmaUnidade ? {} : { fator }) }, usuario)
  return { produtoId: produto.id, repetidos }
}
