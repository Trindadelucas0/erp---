/**
 * Devolução de venda na API local (ver lib/devolucoes.ts):
 *
 *   POST /devolucoes-venda                       → vendedor solicita (pedido que já saiu) ou devolve
 *                                                  na hora (pedido que ainda não saiu do estoque)
 *   GET  /devolucoes-venda                       → lista (sem fotos)
 *   GET  /devolucoes-venda/:id                   → detalhe completo (com fotos)
 *   GET  /devolucoes-venda/conferencia           → para a logística: só os produtos, sem valores
 *   POST /devolucoes-venda/:id/bipar             → conferência por código de barras (soma 1)
 *   POST /devolucoes-venda/:id/qualidade         → condição + foto do item
 *   POST /devolucoes-venda/:id/receber           → baixa: nota de entrada, estoque, financeiro e "guardar"
 *   POST /devolucoes-venda/:id/cancelar          → cancela a solicitação (antes da baixa)
 */
import {
  ROTULO_STATUS_DEVOLUCAO,
  freteDisponivel,
  impedimentoDaDevolucao,
  montarDevolucao,
  rotuloCondicao,
  saldoDosItens,
  statusDaDevolucao,
  validarQualidade,
  type ConferenciaItemDevolucao,
  type ConferenciaQualidade,
  type CondicaoMercadoria,
  type DevolucaoVenda,
  type PedidoParaDevolucao,
} from '@/lib/devolucoes'
import { confereProduto, hojeLocal, normalizarCodigo } from '@/lib/logistica'
import { movimentar, produtoDoItem } from '@/lib/servidor/estoque'
import { lancarDevolucaoNoFinanceiro } from '@/lib/servidor/financeiro-vendas'
import { gerarNotaDeDevolucao } from '@/lib/servidor/notas-fiscais'
import { colecao, novoId, proximoNumero, type Banco, type Registro } from '@/lib/servidor/banco-json'
import { areaDoEndereco, areaDoGalpao, areaDoTipo, areaForaDaVenda } from '@/lib/servidor/caminho-wms'
import { sugerirEnderecoGuarda } from '@/lib/servidor/wms-operacoes'
import { ajustarSeparacaoAposDevolucao } from '@/lib/servidor/logistica'
import { ehPedidoDividido } from '@/lib/pedido-dividido'
import { acharPedidoDaLogistica, parteDoItem, pedidoPaiDe } from '@/lib/servidor/partes-pedido'

export class ErroDevolucao extends Error {
  constructor(mensagem: string, public status = 400) {
    super(mensagem)
  }
}

type Resposta = { corpo: unknown; status?: number }

const agora = () => new Date().toISOString()
const nomeDe = (u: Registro) => String(u.nome ?? u.name ?? '')

function registrar(d: DevolucaoVenda, usuario: Registro, acao: string, detalhe: string) {
  d.log = [...(d.log ?? []), { em: agora(), pessoaNome: nomeDe(usuario), acao, detalhe }]
}

/** Sem as fotos (pesadas): marca só que existem. */
export function semFotos<T extends DevolucaoVenda>(d: T): T {
  if (!d.conferencia) return d
  const conferencia: Record<string, ConferenciaItemDevolucao> = {}
  for (const [id, c] of Object.entries(d.conferencia)) {
    conferencia[id] = { ...c, qualidade: c.qualidade ? { ...c.qualidade, foto: undefined, temFoto: !!c.qualidade.foto } : null }
  }
  return { ...d, conferencia }
}

function acharDevolucao(banco: Banco, id: string): DevolucaoVenda {
  const d = (colecao(banco, 'devolucoesVenda') as unknown as DevolucaoVenda[]).find((x) => x.id === id)
  if (!d) throw new ErroDevolucao('Devolução não encontrada.', 404)
  return d
}

/** Devolução antiga só tem o código do item: acha o produto pelo item do pedido de venda. */
function completarProdutos(banco: Banco, d: DevolucaoVenda) {
  if (d.itens.every((i) => i.produtoId)) return
  const pedido = colecao(banco, 'pedidosVenda').find((p) => p.id === d.pedidoId)
  const doPedido = (pedido?.itens as { id?: string; produtoId?: string | null }[] | undefined) ?? []
  d.itens = d.itens.map((i) => {
    const produtoId = i.produtoId ?? doPedido.find((x) => x.id === i.itemId)?.produtoId
    return produtoId ? { ...i, produtoId } : i
  })
}

function exigirSolicitada(d: DevolucaoVenda) {
  const status = statusDaDevolucao(d)
  if (status !== 'solicitada') throw new ErroDevolucao(`A devolução nº ${d.numero} está "${ROTULO_STATUS_DEVOLUCAO[status]}".`, 409)
}

function conferenciaDo(d: DevolucaoVenda, itemId: string): ConferenciaItemDevolucao {
  d.conferencia = d.conferencia ?? {}
  d.conferencia[itemId] = d.conferencia[itemId] ?? { conferida: 0, qualidade: null }
  return d.conferencia[itemId]
}

/** O que falta para dar baixa (texto), ou ''. */
export function pendenciaDaBaixa(d: DevolucaoVenda): string {
  for (const item of d.itens) {
    const c = d.conferencia?.[item.itemId]
    if ((c?.conferida ?? 0) < item.quantidade) return `Falta bipar ${item.descricao}: ${c?.conferida ?? 0} de ${item.quantidade}.`
    if (!c?.qualidade) return `Falta a conferência de qualidade (condição e foto) de ${item.descricao}.`
  }
  return ''
}

/** Efeitos da devolução: nota de entrada, estoque (se já tinha saído) e financeiro. */
function aplicarEfeitos(banco: Banco, d: DevolucaoVenda, pedido: Registro, usuario: Registro, fisico: Registro = pedido) {
  const nota = gerarNotaDeDevolucao(banco, d, nomeDe(usuario))
  if ('nota' in nota) d.notaFiscal = { id: nota.nota.id, numero: nota.nota.numero }
  else d.avisoNota = nota.aviso
  // `fisico`: quem levou a mercadoria — o pedido, ou a parte dele (pedido com mais de um tipo de entrega).
  if (fisico.estoqueBaixado && !d.estoqueJaVoltou) {
    for (const item of d.itens) {
      movimentar(banco, {
        item,
        quantidade: item.quantidade,
        tipoMovimento: 'devolucao_venda',
        origem: `Devolução nº ${d.numero} (pedido nº ${d.pedidoNumero})`,
        origemId: d.id,
        parceiro: { nome: d.clienteNome, id: d.clienteId },
        motivo: d.motivo || null,
        usuario,
      })
    }
  }
  const fin = lancarDevolucaoNoFinanceiro(banco, d, pedido)
  d.abatidoNoFinanceiro = fin.abatido
  d.reembolso = fin.reembolso ? { id: String(fin.reembolso.id), codigo: fin.reembolso.codigo, valor: fin.reembolso.valorTotal } : null
}

/**
 * Parâmetros de vendas › "Devolver automaticamente e gerar crédito": devolve por inteiro o
 * pedido "A retirar" que o cliente não retirou no prazo. A mercadoria não saiu, então não
 * mexe no estoque físico (a reserva some com a devolução); a nota de entrada só sai se o
 * pedido já tinha nota. O financeiro abate as parcelas em aberto e o que já foi pago vira
 * crédito do cliente (conta a pagar do tipo crédito). Devolve o número da devolução, ou null.
 */
export function devolverPorPrazoDeRetirada(banco: Banco, pedido: Registro, hoje: string): string | null {
  const devolucoes = colecao(banco, 'devolucoesVenda') as unknown as DevolucaoVenda[]
  // Parte "A retirar" de um pedido com mais de um tipo de entrega: devolve só os itens dela;
  // a devolução e o financeiro ficam no pedido de venda.
  const venda = pedidoPaiDe(banco, pedido)
  const parteId = venda === pedido ? null : String(pedido.id)
  const doPedido = { ...pedido, id: String(venda.id) } as unknown as PedidoParaDevolucao
  const saldos = saldoDosItens(doPedido, devolucoes)
  const itens = doPedido.itens
    .map((i) => ({ itemId: i.id, quantidade: saldos[i.id]?.saldo ?? 0 }))
    .filter((i) => i.quantidade > 0)
  if (!itens.length || impedimentoDaDevolucao(venda)) return null
  // Pedido sem frete (ou com o frete já devolvido): pedir o frete seria recusado.
  const calculo = montarDevolucao(doPedido, devolucoes, { itens, devolverFrete: freteDisponivel(doPedido, devolucoes) > 0 })
  if (calculo.erros.length || !calculo.itens.length) return null
  const sistema: Registro = { id: 'sistema', nome: 'Sistema (prazo de retirada)' }
  const motivo = `Cliente não retirou a mercadoria até ${String(pedido.retirarAte).split('-').reverse().join('/')} (Parâmetros de vendas).`
  const nova: DevolucaoVenda = {
    id: novoId(),
    numero: String(proximoNumero(banco, 'devolucoes', devolucoes as unknown as Registro[])),
    data: hoje,
    status: 'concluida',
    pedidoId: String(venda.id),
    ...(parteId ? { parteId } : {}),
    pedidoNumero: String(pedido.numero),
    clienteId: (pedido.clienteId as string) ?? null,
    clienteNome: String(pedido.clienteNome ?? ''),
    itens: calculo.itens,
    devolveuFrete: calculo.valorFrete > 0,
    valorFrete: calculo.valorFrete,
    totalItens: calculo.totalItens,
    total: calculo.total,
    motivo,
    registradoPor: nomeDe(sistema),
    conferencia: {},
    log: [],
    createdAt: agora(),
  }
  registrar(nova, sistema, 'solicitar', `Devolução automática: ${motivo}`)
  devolucoes.push(nova)
  if (pedido.notaFiscal) {
    const nota = gerarNotaDeDevolucao(banco, nova, nomeDe(sistema))
    if ('nota' in nota) nova.notaFiscal = { id: nota.nota.id, numero: nota.nota.numero }
    else nova.avisoNota = nota.aviso
  }
  const fin = lancarDevolucaoNoFinanceiro(banco, nova, venda)
  nova.abatidoNoFinanceiro = fin.abatido
  nova.reembolso = fin.reembolso ? { id: String(fin.reembolso.id), codigo: fin.reembolso.codigo, valor: fin.reembolso.valorTotal } : null
  for (const aviso of ajustarSeparacaoAposDevolucao(banco, pedido, nova.itens, nova.numero, null)) registrar(nova, sistema, 'separacao', aviso)
  pedido.devolvidoPorPrazo = { em: agora(), devolucaoId: nova.id, devolucaoNumero: nova.numero, credito: nova.reembolso }
  pedido.updatedAt = agora()
  return nova.numero
}

function codigoEnderecoWms(banco: Banco, codigo: string | null): string | null {
  if (!codigo) return null
  const alvo = normalizarCodigo(codigo)
  const e = colecao(banco, 'enderecosWms').find((x) => normalizarCodigo(x.codigoCompleto ?? x.codigo) === alvo)
  return e ? String(e.id) : codigo
}

/**
 * Para onde vai a mercadoria devolvida:
 *  - perfeita: guarda dirigida (picking com espaço, pulmão do produto ou posição livre);
 *  - qualquer outra condição: área de avaria, que não conta como disponível para venda.
 */
export function destinoDaMercadoriaDevolvida(
  banco: Banco,
  produto: Registro | undefined,
  quantidade: number,
  condicao: CondicaoMercadoria | null | undefined,
  galpaoId: string | null = null
): { endereco: string | null; regra: string; motivo: string } {
  if (condicao && condicao !== 'perfeita') {
    // A avaria do galpão de onde o pedido saiu; sem essa informação, a do primeiro galpão.
    const area = areaDoGalpao(banco, galpaoId, 'avaria') ?? areaDoTipo(banco, 'avaria')
    return area
      ? { endereco: area, regra: 'avaria', motivo: `Mercadoria com problema (${rotuloCondicao(condicao)}): vai para a área de avaria e não volta à venda.` }
      : {
          endereco: null,
          regra: 'avaria_sem_area',
          motivo: `Mercadoria com problema (${rotuloCondicao(condicao)}), mas não há área de avaria em uso em Endereços (ela nasce junto com o local): deixe a mercadoria separada, cadastre o local ou desbloqueie a avaria e conclua a guarda depois.`,
        }
  }
  if (!produto) return { endereco: null, regra: 'nenhum', motivo: 'Produto sem cadastro: escolha o destino na ordem.' }
  const s = sugerirEnderecoGuarda(banco, produto, quantidade, [], galpaoId)
  return { endereco: s.endereco, regra: s.regra, motivo: s.motivo }
}

/**
 * Quem guarda refez a conferência de qualidade: se a condição mudou de "volta à venda" para
 * "com problema" (ou o contrário), troca o destino da ordem. Devolve o aviso, ou ''.
 */
export function reencaminharGuardaDaDevolucao(banco: Banco, requisicao: Registro): string {
  const condicao = (requisicao.qualidade as ConferenciaQualidade | undefined)?.condicao
  if (!condicao) return ''
  const estaNaAvaria = areaDoEndereco(banco, requisicao.destinoCodigo) === 'avaria'
  if ((condicao !== 'perfeita') === estaNaAvaria) return ''
  const produto = colecao(banco, 'produtos').find((p) => p.id === requisicao.produtoId)
  const novo = destinoDaMercadoriaDevolvida(banco, produto, Number(requisicao.quantidade) || 1, condicao, (requisicao.galpaoId as string) ?? null)
  if (!novo.endereco) {
    // Com problema e sem área de avaria: não pode ficar com o destino de venda.
    if (condicao !== 'perfeita' && !areaForaDaVenda(areaDoEndereco(banco, requisicao.destinoCodigo))) {
      requisicao.destinoCodigo = null
      requisicao.destinoEnderecoId = null
      requisicao.destinoSugerido = novo.regra
      requisicao.conferidoDestinoEm = null
      requisicao.conferidoDestinoValor = null
    }
    return novo.motivo
  }
  const anterior = requisicao.destinoCodigo ? String(requisicao.destinoCodigo) : 'sem destino'
  requisicao.destinoCodigo = novo.endereco
  requisicao.destinoEnderecoId = codigoEnderecoWms(banco, novo.endereco)
  requisicao.destinoSugerido = novo.regra
  // O destino mudou: a conferência do endereço antigo não vale mais.
  requisicao.conferidoDestinoEm = null
  requisicao.conferidoDestinoValor = null
  const aviso = `Destino trocado de ${anterior} para ${novo.endereco}. ${novo.motivo}`
  requisicao.observacao = [requisicao.observacao, aviso].filter(Boolean).join(' ')
  return aviso
}

/**
 * Na hora de concluir a guarda: mercadoria com problema só termina na área de avaria; em
 * outro lugar voltaria a ser vendida. Devolve null quando pode concluir.
 * `trocou`: a área foi cadastrada depois e a ordem ganhou destino, falta bipar o endereço.
 */
export function pendenciaDaGuardaComProblema(banco: Banco, r: Registro): { trocou: boolean; aviso: string } | null {
  const condicao = (r.qualidade as ConferenciaQualidade | undefined)?.condicao
  const naArea = () => areaForaDaVenda(areaDoEndereco(banco, r.destinoCodigo))
  if (!condicao || condicao === 'perfeita' || naArea()) return null
  const aviso = reencaminharGuardaDaDevolucao(banco, r)
  return naArea()
    ? { trocou: true, aviso: `Mercadoria com problema: leve para ${r.destinoCodigo} e confira o endereço de destino antes de concluir.` }
    : { trocou: false, aviso }
}

/** Uma requisição de guardar por item devolvido; quem deu a baixa não pode guardar. */
function gerarGuardar(banco: Banco, d: DevolucaoVenda, usuario: Registro): number[] {
  const requisicoes = colecao(banco, 'requisicoes')
  const numeros: number[] = []
  // A mercadoria volta para o galpão de onde o pedido (ou a parte dele) saiu.
  const origem = acharPedidoDaLogistica(banco, d.parteId ?? d.pedidoId)
  const galpaoId = origem?.galpaoId ? String(origem.galpaoId) : null
  for (const item of d.itens) {
    const produto = produtoDoItem(banco, item)
    const qualidade = d.conferencia?.[item.itemId]?.qualidade
    const sugestao = destinoDaMercadoriaDevolvida(banco, produto, item.quantidade, qualidade?.condicao, galpaoId)
    const destino = sugestao.endereco
    const numero = proximoNumero(banco, 'requisicoes', requisicoes)
    requisicoes.push({
      id: novoId(),
      numero,
      tipoOperacao: 'armazenagem',
      prioridade: 3,
      status: 'disponivel',
      produtoId: produto?.id ?? null,
      produtoNome: produto?.nomeVenda ?? item.descricao,
      produtoSku: produto?.sku ?? item.codigo,
      quantidade: item.quantidade,
      qtdExecutada: 0,
      origemCodigo: null,
      galpaoId,
      destinoCodigo: destino,
      destinoEnderecoId: codigoEnderecoWms(banco, destino),
      destinoSugerido: sugestao.regra,
      responsavelId: null,
      responsavelNome: null,
      devolucaoId: d.id,
      devolucaoNumero: d.numero,
      devolucaoItemId: item.itemId,
      bloqueadoParaId: usuario.id,
      bloqueadoParaNome: nomeDe(usuario),
      observacao:
        `Devolução nº ${d.numero} — ${item.descricao}. Na baixa: ${rotuloCondicao(qualidade?.condicao)}.` +
        ` ${destino ? `Destino sugerido: ${destino}. ` : ''}${sugestao.motivo}` +
        ` Não pode ser guardada por ${nomeDe(usuario)} (quem deu a baixa).`,
      eventos: [
        {
          id: novoId(),
          acao: 'criar',
          deStatus: null,
          paraStatus: 'disponivel',
          motivo: `Gerada pela baixa da devolução nº ${d.numero}.`,
          usuarioId: String(usuario.id),
          usuarioNome: nomeDe(usuario),
          createdAt: agora(),
        },
      ],
      createdAt: agora(),
      updatedAt: agora(),
    })
    numeros.push(numero)
  }
  return numeros
}

/** Requisição de guardar de uma devolução foi concluída: registra e, se for a última, conclui a devolução. */
export function aoGuardarDevolucao(banco: Banco, requisicao: Registro, usuario: Registro) {
  if (!requisicao.devolucaoId) return
  const d = (colecao(banco, 'devolucoesVenda') as unknown as DevolucaoVenda[]).find((x) => x.id === requisicao.devolucaoId)
  if (!d) return
  const q = requisicao.qualidade as ConferenciaQualidade | undefined
  registrar(d, usuario, 'guardar', `${requisicao.produtoNome} guardado em ${requisicao.destinoCodigo ?? '—'} (${rotuloCondicao(q?.condicao)}).`)
  concluirSemGuardaAberta(banco, d)
}

/** Guarda de devolução cancelada: registra e não deixa a devolução presa em "Recebida — guardando". */
export function aoCancelarGuardaDaDevolucao(banco: Banco, requisicao: Registro, usuario: Registro, motivo: string) {
  const d = (colecao(banco, 'devolucoesVenda') as unknown as DevolucaoVenda[]).find((x) => x.id === requisicao.devolucaoId)
  if (!d) return
  registrar(d, usuario, 'guarda-cancelada', `Guarda nº ${requisicao.numero} de ${requisicao.produtoNome} cancelada: ${motivo}`)
  concluirSemGuardaAberta(banco, d)
}

/** Guarda cancelada que foi reaberta: a devolução volta a esperar a guarda. */
export function aoReabrirGuardaDaDevolucao(banco: Banco, requisicao: Registro, usuario: Registro) {
  const d = (colecao(banco, 'devolucoesVenda') as unknown as DevolucaoVenda[]).find((x) => x.id === requisicao.devolucaoId)
  if (!d) return
  registrar(d, usuario, 'guarda-reaberta', `Guarda nº ${requisicao.numero} de ${requisicao.produtoNome} reaberta.`)
  if (statusDaDevolucao(d) === 'concluida') d.status = 'recebida'
}

function concluirSemGuardaAberta(banco: Banco, d: DevolucaoVenda) {
  const abertas = colecao(banco, 'requisicoes').filter(
    (r) => r.devolucaoId === d.id && !['concluida', 'cancelada'].includes(String(r.status))
  )
  if (!abertas.length && statusDaDevolucao(d) === 'recebida') d.status = 'concluida'
}

export function tratarDevolucoes(
  banco: Banco,
  metodo: string,
  segmentos: string[],
  corpo: Record<string, unknown>,
  usuario: Registro
): Resposta {
  const [, id, acao] = segmentos
  const devolucoes = colecao(banco, 'devolucoesVenda') as unknown as DevolucaoVenda[]

  if (metodo === 'GET' && !id) {
    return { corpo: { devolucoes: devolucoes.map(semFotos), total: devolucoes.length } }
  }

  // Logística: só o que volta, sem valores.
  if (metodo === 'GET' && id === 'conferencia') {
    const pendentes = devolucoes
      .filter((d) => statusDaDevolucao(d) === 'solicitada')
      .sort((a, b) => Number(a.numero) - Number(b.numero))
      .map((d) => {
        const comFotos = semFotos(d)
        completarProdutos(banco, d)
        return {
          id: d.id,
          numero: d.numero,
          data: d.data,
          pedidoNumero: d.pedidoNumero,
          clienteNome: d.clienteNome,
          solicitadaPor: d.registradoPor ?? '',
          itens: d.itens.map((i) => {
            const produto = produtoDoItem(banco, i)
            const c = comFotos.conferencia?.[i.itemId]
            return {
              itemId: i.itemId,
              codigo: i.codigo,
              descricao: i.descricao,
              unidade: i.unidade,
              quantidade: i.quantidade,
              codigoBarras: (produto?.codigoBarras as string) ?? null,
              conferida: c?.conferida ?? 0,
              qualidade: c?.qualidade ?? null,
            }
          }),
          pendencia: pendenciaDaBaixa(d),
        }
      })
    const recentes = devolucoes
      .filter((d) => ['recebida', 'concluida'].includes(statusDaDevolucao(d)) && d.recebimento)
      .sort((a, b) => String(b.recebimento?.em).localeCompare(String(a.recebimento?.em)))
      .slice(0, 10)
      .map((d) => ({
        id: d.id,
        numero: d.numero,
        clienteNome: d.clienteNome,
        status: statusDaDevolucao(d),
        recebimento: d.recebimento,
        notaFiscal: d.notaFiscal ?? null,
        avisoNota: d.avisoNota ?? null,
        requisicoesGuardar: d.requisicoesGuardar ?? [],
      }))
    return { corpo: { pendentes, recentes } }
  }

  if (metodo === 'GET') return { corpo: { devolucao: acharDevolucao(banco, id) } }

  // Vendedor: nova devolução.
  if (metodo === 'POST' && !id) {
    const pedido = colecao(banco, 'pedidosVenda').find((p) => p.id === corpo.pedidoId)
    if (!pedido) throw new ErroDevolucao('Pedido de venda não encontrado.', 404)
    const impedimento = impedimentoDaDevolucao(pedido)
    if (impedimento) throw new ErroDevolucao(impedimento, 409)
    const calculo = montarDevolucao(pedido as unknown as PedidoParaDevolucao, devolucoes, {
      itens: Array.isArray(corpo.itens) ? (corpo.itens as { itemId: string; quantidade: number }[]) : [],
      devolverFrete: corpo.devolverFrete === true,
    })
    if (calculo.erros.length) throw new ErroDevolucao(calculo.erros[0])
    // Pedido com mais de um tipo de entrega: cada parte sai (e volta) por conta própria, então a
    // devolução leva itens de uma parte só.
    let fisico = pedido
    if (ehPedidoDividido(pedido) && calculo.itens.length) {
      const partes = [...new Set(calculo.itens.map((i) => parteDoItem(banco, pedido, i.itemId)).filter((p): p is Registro => !!p))]
      if (partes.length > 1) {
        throw new ErroDevolucao(
          `O pedido nº ${pedido.numero} sai em partes (${partes.map((p) => p.parteRotulo).join(', ')}). Faça uma devolução para cada parte, com os itens dela.`,
          409
        )
      }
      if (partes[0]) fisico = partes[0]
    }
    // Mercadoria que já saiu volta pela logística; pedido que não saiu só diminui o que vai sair.
    const voltaFisica = !!fisico.estoqueBaixado && calculo.itens.length > 0
    const nova: DevolucaoVenda = {
      id: novoId(),
      numero: String(proximoNumero(banco, 'devolucoes', devolucoes as unknown as Registro[])),
      data: hojeLocal(),
      status: voltaFisica ? 'solicitada' : 'concluida',
      pedidoId: String(pedido.id),
      ...(fisico !== pedido ? { parteId: String(fisico.id) } : {}),
      pedidoNumero: String(pedido.numero),
      clienteId: (pedido.clienteId as string) ?? null,
      clienteNome: String(pedido.clienteNome ?? ''),
      itens: calculo.itens,
      devolveuFrete: calculo.valorFrete > 0,
      valorFrete: calculo.valorFrete,
      totalItens: calculo.totalItens,
      total: calculo.total,
      motivo: String(corpo.motivo ?? '').trim(),
      registradoPor: nomeDe(usuario),
      conferencia: {},
      log: [],
      createdAt: agora(),
    }
    registrar(nova, usuario, 'solicitar', voltaFisica ? 'Solicitada; o cliente entrega a mercadoria na logística.' : 'Pedido ainda não tinha saído do estoque: devolução aplicada na hora.')
    devolucoes.push(nova)
    if (!voltaFisica) {
      aplicarEfeitos(banco, nova, pedido, usuario, fisico)
      // A separação passa a pedir só o que ainda vai sair (e o já separado volta ao endereço).
      if (!ehPedidoDividido(fisico)) {
        for (const aviso of ajustarSeparacaoAposDevolucao(banco, fisico, nova.itens, nova.numero, usuario)) registrar(nova, usuario, 'separacao', aviso)
      }
    }
    return { corpo: { devolucao: semFotos(nova) }, status: 201 }
  }

  const d = acharDevolucao(banco, id)
  completarProdutos(banco, d)

  if (metodo === 'POST' && acao === 'cancelar') {
    exigirSolicitada(d)
    const motivo = String(corpo.motivo ?? '').trim()
    if (!motivo) throw new ErroDevolucao('Informe o motivo do cancelamento.')
    d.status = 'cancelada'
    d.motivoCancelamento = motivo
    registrar(d, usuario, 'cancelar', motivo)
    return { corpo: { devolucao: semFotos(d) } }
  }

  if (metodo === 'POST' && acao === 'bipar') {
    exigirSolicitada(d)
    const valor = String(corpo.valor ?? '').trim()
    if (!valor) throw new ErroDevolucao('Bipe o código de barras do produto.')
    const candidatos = d.itens.filter((i) => confereProduto(valor, produtoDoItem(banco, i)))
    if (!candidatos.length) throw new ErroDevolucao(`PRODUTO INCORRETO: o código "${valor}" não é de nenhum produto desta devolução.`, 409)
    const item = candidatos.find((i) => (d.conferencia?.[i.itemId]?.conferida ?? 0) < i.quantidade)
    if (!item) throw new ErroDevolucao(`Quantidade de ${candidatos[0].descricao} já conferida (${candidatos[0].quantidade}). Não receba a mais.`, 409)
    const c = conferenciaDo(d, item.itemId)
    c.conferida += 1
    registrar(d, usuario, 'bipar', `${item.descricao}: ${c.conferida} de ${item.quantidade}.`)
    return { corpo: { devolucao: semFotos(d), itemId: item.itemId } }
  }

  if (metodo === 'POST' && acao === 'qualidade') {
    exigirSolicitada(d)
    const item = d.itens.find((i) => i.itemId === corpo.itemId)
    if (!item) throw new ErroDevolucao('Item não pertence a esta devolução.', 404)
    const problema = validarQualidade(corpo)
    if (problema) throw new ErroDevolucao(problema)
    const c = conferenciaDo(d, item.itemId)
    c.qualidade = {
      condicao: corpo.condicao as CondicaoMercadoria,
      observacao: String(corpo.observacao ?? '').trim(),
      foto: String(corpo.foto),
      pessoaId: String(usuario.id),
      pessoaNome: nomeDe(usuario),
      em: agora(),
    }
    registrar(d, usuario, 'qualidade', `${item.descricao}: ${rotuloCondicao(c.qualidade.condicao)}${c.qualidade.observacao ? ` — ${c.qualidade.observacao}` : ''} (com foto).`)
    return { corpo: { devolucao: semFotos(d) } }
  }

  if (metodo === 'POST' && acao === 'receber') {
    exigirSolicitada(d)
    const pendencia = pendenciaDaBaixa(d)
    if (pendencia) throw new ErroDevolucao(pendencia, 409)
    const pedido = colecao(banco, 'pedidosVenda').find((p) => p.id === d.pedidoId)
    if (!pedido) throw new ErroDevolucao('Pedido de venda da devolução não encontrado.', 404)
    d.status = 'recebida'
    d.recebimento = { pessoaId: String(usuario.id), pessoaNome: nomeDe(usuario), em: agora() }
    aplicarEfeitos(banco, d, pedido, usuario, (d.parteId ? acharPedidoDaLogistica(banco, d.parteId) : null) ?? pedido)
    d.requisicoesGuardar = gerarGuardar(banco, d, usuario)
    registrar(
      d,
      usuario,
      'baixa',
      `Mercadoria recebida e conferida.${d.notaFiscal ? ` Nota de entrada nº ${d.notaFiscal.numero}.` : ''} Guardar: ${d.requisicoesGuardar.length} requisição(ões).`
    )
    return { corpo: { devolucao: semFotos(d) } }
  }

  throw new ErroDevolucao('Devolução registrada não pode ser alterada nem excluída.', 405)
}
