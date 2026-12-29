/**
 * Saldo por endereço (WMS) na API local.
 *
 * Estoque = soma dos lugares. Cada lugar tem o seu saldo (coleção saldosEndereco) e o seu
 * histórico (movimentosEndereco): posições, recebimento, expedição e avaria de cada galpão, e
 * "em trânsito" (entre galpões). O que é do estoque do produto e ainda não consta em lugar
 * nenhum aparece como "A endereçar"; quando todos os lugares foram contados, o supervisor
 * encerra essa sobra e o estoque passa a ser a soma dos lugares. Produto sem nenhum saldo por
 * endereço sai do picking do cadastro, sem controle de quantidade por lugar.
 *
 *  - Picking: o endereço fixo do produto, no cadastro dele, com mínimo e máximo.
 *  - Pulmão: a reserva. Não tem cadastro: é qualquer outra posição onde o produto tem saldo.
 *  - Separação: aloca o pedido nos endereços com saldo livre (picking, depois pulmão na ordem
 *    do caminho e, em último caso, o recebimento), sempre no galpão do pedido, e baixa do
 *    endereço a cada leitura; o que foi separado passa a constar na expedição do galpão até
 *    a saída do pedido.
 *  - Transferência: de um galpão ao outro, passando por "em trânsito" até o bipe da chegada.
 *  - Avaria: sai por devolução ao fornecedor, perda ou volta para a venda, com aprovação.
 *  - Reposição: quando o picking fica abaixo do mínimo, cria a ordem de reposição do pulmão.
 *  - Guardar, mover e repor (requisições concluídas) somam no destino e tiram da origem.
 *  - Inventário: a diferença entre o contado e o saldo na hora da contagem corrige o endereço.
 *
 * Rotas:
 *   GET  /estoque-enderecos?q=&produtoId=&filtro=&limite= → { linhas, total, contagens, galpoes, venda? }
 *        filtro: abaixo | sem-lugar | contagem | sem-controle; sem limite vêm todas as linhas;
 *        com produtoId vem também `venda` (físico, reservado, bloqueado e disponível)
 *   GET  /estoque-enderecos/para-resolver        → { semLugar, abaixoDoMinimo, contagensVencidas, porVez, decisoes }
 *   GET  /estoque-enderecos/movimentos?produtoId= → { movimentos }
 *   POST /estoque-enderecos/ajuste               → { produtoId, endereco, quantidade, motivo }
 *   GET  /estoque-enderecos/ajustes-inventario   → { pendentes, decididos, podeDecidir }
 *   POST /estoque-enderecos/ajustes-inventario/:id/aprovar   → ajusta o estoque total (perda/sobra)
 *   POST /estoque-enderecos/ajustes-inventario/:id/dispensar → { motivo } não ajusta o estoque
 *   POST /estoque-enderecos/encerrar-a-enderecar → { produtoId } a sobra vira diferença para o supervisor
 *   POST /estoque-enderecos/transferir           → { produtoId, origem, quantidade, galpaoId }
 *   GET  /estoque-enderecos/avaria               → { naAvaria, pendentes, decididas, tipos, podeDecidir }
 *   POST /estoque-enderecos/avaria               → { produtoId, endereco, quantidade, tipo, motivo }
 *   POST /estoque-enderecos/avaria/:id/aprovar | recusar → { motivo }
 */
import { arredQtd, compararEnderecos } from '@/lib/missoes-separacao'
import { normalizarCodigo } from '@/lib/logistica'
import { colecao, novoId, proximoNumero, type Banco, type Registro } from '@/lib/servidor/banco-json'
import { acharPedidoDaLogistica } from '@/lib/servidor/partes-pedido'
import { gerarGuarda, parametrosCiclico, planoCiclico, tratarOperacoesWms } from '@/lib/servidor/wms-operacoes'
import { areaDoGalpao, areaDoTipo, areaForaDaVenda, areasEspeciais, comparadorDoCaminho, ehEmTransito, enderecosForaDeUso, galpaoDoEndereco, galpoes, leitorDeGalpao, LUGAR_EM_TRANSITO, nomeDoGalpao } from '@/lib/servidor/caminho-wms'
import { movimentar, saldosDoProduto } from '@/lib/servidor/estoque'
import { numeroRecebido } from '@/lib/numero-brasileiro'
import { pickingAbaixoDoMinimo } from '@/lib/saldo-endereco'

export class ErroEndereco extends Error {
  constructor(mensagem: string, public status = 400) {
    super(mensagem)
  }
}

type Resposta = { corpo: unknown; status?: number }

const REQ_ATIVAS = ['pendente', 'disponivel', 'atribuida', 'em_execucao', 'pausada']

/** Picking do produto: abaixo do `minimo` o sistema repõe; a guarda e a reposição enchem até o `maximo` (0 = sem limite). */
export type PickingDoProduto = { endereco: string; minimo: number; maximo: number }

const agora = () => new Date().toISOString()
const mesmoEndereco = (a: unknown, b: unknown) => !!a && !!b && normalizarCodigo(a) === normalizarCodigo(b)

/** Pickings do cadastro do produto (normalmente um; um segundo só quando ele fica em dois galpões). */
export function pickingsDoProduto(produto: Registro | undefined): PickingDoProduto[] {
  const lista = (produto?.enderecosEstoque as Record<string, unknown>[] | undefined) ?? []
  return lista
    .map((e) => ({
      endereco: String(e.endereco ?? '').trim(),
      minimo: Math.max(0, Number(e.minimo) || 0),
      maximo: Math.max(0, Number(e.maximo) || 0),
    }))
    .filter((e) => e.endereco)
}

/**
 * Confere e arruma os pickings que vão para o cadastro do produto. Endereço novo precisa ser
 * uma posição cadastrada (área não serve) e não pode ser o picking de outro produto.
 */
export function pickingsParaGravar(banco: Banco, produto: Registro | undefined, recebido: unknown): Record<string, unknown>[] {
  if (!Array.isArray(recebido)) throw new ErroEndereco('Lista de endereços do produto inválida.')
  const jaTinha = pickingsDoProduto(produto)
  const areas = areasEspeciais(banco)
  const numero = (v: unknown, rotulo: string, endereco: string) => {
    if (v == null || v === '') return null
    const n = numeroRecebido(v)
    if (!Number.isFinite(n) || n < 0) throw new ErroEndereco(`${rotulo} do picking ${endereco}: informe um número (zero ou mais).`)
    return n || null
  }
  const lista: Record<string, unknown>[] = []
  for (const item of recebido as Record<string, unknown>[]) {
    const endereco = String(item?.endereco ?? '').trim().toUpperCase()
    if (!endereco) continue
    if (lista.some((x) => mesmoEndereco(x.endereco, endereco))) throw new ErroEndereco(`O endereço ${endereco} está repetido no produto.`)
    // O que o produto já tinha passa como está; a conferência é do endereço que entrou agora.
    if (!jaTinha.some((c) => mesmoEndereco(c.endereco, endereco))) {
      if (areas.has(normalizarCodigo(endereco))) throw new ErroEndereco(`${endereco} é uma área do local, não serve de picking. Escolha uma posição.`)
      if (!colecao(banco, 'enderecosWms').some((a) => mesmoEndereco(a.codigoCompleto, endereco))) {
        throw new ErroEndereco(`O endereço ${endereco} não existe em Endereços. Cadastre a posição antes.`)
      }
      const outro = colecao(banco, 'produtos').find((p) => p.id !== produto?.id && pickingsDoProduto(p).some((c) => mesmoEndereco(c.endereco, endereco)))
      if (outro) throw new ErroEndereco(`O endereço ${endereco} já é o picking de ${outro.nomeVenda ?? 'outro produto'}. Cada picking guarda um produto só.`, 409)
    }
    const minimo = numero(item.minimo, 'Mínimo', endereco)
    const maximo = numero(item.maximo, 'Máximo', endereco)
    if (minimo != null && maximo != null && maximo < minimo) throw new ErroEndereco(`Picking ${endereco}: o máximo não pode ser menor que o mínimo.`)
    lista.push({ endereco, ordem: lista.length + 1, minimo, maximo })
  }
  return lista
}

/** Arruma `corpo.enderecosEstoque` antes de gravar o produto. Devolve o motivo da recusa, ou ''. */
export function prepararPickingsDoProduto(banco: Banco, produto: Registro | undefined, corpo: Record<string, unknown>): string {
  if (!('enderecosEstoque' in corpo)) return ''
  try {
    corpo.enderecosEstoque = pickingsParaGravar(banco, produto, corpo.enderecosEstoque ?? [])
    return ''
  } catch (falha) {
    if (falha instanceof ErroEndereco) return falha.message
    throw falha
  }
}

function saldos(banco: Banco) {
  return colecao(banco, 'saldosEndereco')
}

export function saldosDoProdutoPorEndereco(banco: Banco, produtoId: string): Registro[] {
  return saldos(banco).filter((s) => s.produtoId === produtoId)
}

/**
 * O produto tem controle por endereço (algum saldo lançado)? Uma peça parada na avaria não
 * conta: o resto do estoque continua saindo do picking do cadastro.
 */
export function controlaEndereco(banco: Banco, produtoId: string | null | undefined): boolean {
  const lancados = produtoId ? saldosDoProdutoPorEndereco(banco, produtoId) : []
  if (!lancados.length) return false
  const areas = areasEspeciais(banco)
  return lancados.some((s) => !areaForaDaVenda(areas.get(normalizarCodigo(s.endereco))))
}

/** O endereço tem saldo lançado para o produto (mesmo que zerado)? */
export function enderecoControlado(banco: Banco, produtoId: string, endereco: string): boolean {
  return saldos(banco).some((x) => x.produtoId === produtoId && mesmoEndereco(x.endereco, endereco))
}

export function saldoNoEndereco(banco: Banco, produtoId: string, endereco: string): number {
  const s = saldos(banco).find((x) => x.produtoId === produtoId && mesmoEndereco(x.endereco, endereco))
  return Number(s?.quantidade) || 0
}

/** Quanto do endereço já está prometido a separações abertas (ainda não bipado). */
export function reservadoNoEndereco(banco: Banco, produtoId: string, endereco: string, ignorarRequisicaoId?: string): number {
  let total = 0
  for (const r of colecao(banco, 'requisicoes')) {
    if (r.tipoOperacao !== 'separacao' || r.produtoId !== produtoId || r.id === ignorarRequisicaoId) continue
    if (!REQ_ATIVAS.includes(String(r.status)) || !mesmoEndereco(r.origemCodigo, endereco)) continue
    total += Math.max(0, (Number(r.quantidade) || 0) - (Number(r.baixaEndereco) || 0))
  }
  return arredQtd(total)
}

/** O que está na expedição (área e vagas de todos os galpões): separado, esperando o cliente ou a entrega. */
export function emExpedicao(banco: Banco, produtoId: string): number {
  const areas = areasEspeciais(banco)
  return arredQtd(
    saldosDoProdutoPorEndereco(banco, produtoId)
      .filter((s) => areas.get(normalizarCodigo(s.endereco)) === 'expedicao')
      .reduce((total, s) => total + (Number(s.quantidade) || 0), 0)
  )
}

function registrarMovimento(
  banco: Banco,
  produtoId: string,
  endereco: string,
  delta: number,
  saldo: number,
  motivo: string,
  usuario: Registro | null,
  referencia: string | null
) {
  colecao(banco, 'movimentosEndereco').push({
    id: novoId(),
    produtoId,
    endereco,
    delta: arredQtd(delta),
    saldo: arredQtd(saldo),
    motivo,
    referencia,
    usuarioId: String(usuario?.id ?? 'sistema'),
    usuarioNome: String(usuario?.nome ?? 'Sistema'),
    em: agora(),
  })
}

/** Soma (ou tira) do saldo do endereço. Não deixa negativo: o que faltar fica registrado no motivo. */
export function moverSaldo(
  banco: Banco,
  produtoId: string,
  endereco: string,
  delta: number,
  motivo: string,
  usuario: Registro | null,
  referencia: string | null = null
): number {
  const lista = saldos(banco)
  let s = lista.find((x) => x.produtoId === produtoId && mesmoEndereco(x.endereco, endereco))
  if (!s) {
    s = { id: novoId(), produtoId, endereco: endereco.trim().toUpperCase(), quantidade: 0, updatedAt: agora() }
    lista.push(s)
  }
  const antes = Number(s.quantidade) || 0
  const depois = arredQtd(antes + delta)
  const final = Math.max(0, depois)
  s.quantidade = final
  s.updatedAt = agora()
  const nota = depois < 0 ? ` (o endereço tinha ${antes}; ficou zerado — conte o endereço)` : ''
  registrarMovimento(banco, produtoId, String(s.endereco), final - antes, final, motivo + nota, usuario, referencia)
  // Saiu mais do que o endereço tinha: o saldo do sistema estava errado. Nasce a contagem do endereço.
  if (depois < 0) {
    criarInventarioEndereco(
      banco,
      produtoId,
      String(s.endereco),
      `Saída maior que o saldo do endereço ${s.endereco} (tinha ${antes}, saíram ${arredQtd(-delta)}): contar o endereço.`
    )
  }
  return final
}

/** Inventário/ajuste: a quantidade contada vira o saldo do endereço. */
export function definirSaldo(banco: Banco, produtoId: string, endereco: string, quantidade: number, motivo: string, usuario: Registro | null, referencia: string | null = null) {
  const atual = saldoNoEndereco(banco, produtoId, endereco)
  return moverSaldo(banco, produtoId, endereco, quantidade - atual, motivo, usuario, referencia)
}

// ─── Expedição: o que foi separado consta lá até sair ────────────────────────

/** Expedição onde fica o que a ordem separou: a do galpão do pedido ou, sem ele, a do endereço de onde saiu. */
function expedicaoDaOrdem(banco: Banco, r: Registro): string | null {
  if (r.expedicaoCodigo) return String(r.expedicaoCodigo)
  const pedido = r.pedidoVendaId ? acharPedidoDaLogistica(banco, r.pedidoVendaId) : undefined
  const galpao = (pedido?.galpaoId as string | undefined) ?? galpaoDoEndereco(banco, r.origemCodigo)
  return areaDoGalpao(banco, galpao, 'expedicao') ?? areaDoTipo(banco, 'expedicao')
}

/**
 * A leitura da separação tirou `quantidade` do endereço: ela passa a constar na expedição do
 * galpão. Quantidade negativa desfaz a leitura.
 */
export function levarParaExpedicao(banco: Banco, r: Registro, quantidade: number, usuario: Registro | null) {
  r.baixaEndereco = arredQtd(Math.max(0, (Number(r.baixaEndereco) || 0) + quantidade))
  const expedicao = expedicaoDaOrdem(banco, r)
  if (!expedicao || !r.produtoId) return
  r.expedicaoCodigo = expedicao
  const motivo = quantidade > 0 ? 'Separado para o' : 'Leitura desfeita do'
  moverSaldo(banco, String(r.produtoId), expedicao, quantidade, `${motivo} pedido nº ${r.pedidoVendaNumero ?? '—'} (ordem nº ${r.numero})`, usuario, String(r.id))
}

const separadasNaExpedicao = (banco: Banco, pedidoId: unknown) =>
  colecao(banco, 'requisicoes').filter(
    (r) => r.tipoOperacao === 'separacao' && r.pedidoVendaId === pedidoId && r.status !== 'cancelada' && r.produtoId && r.expedicaoCodigo && Number(r.baixaEndereco) > 0
  )

/** Quanto do produto está nesta expedição já separado para pedidos, esperando a saída. */
export function separadoNaExpedicao(banco: Banco, produtoId: string, expedicao: string): number {
  return arredQtd(
    colecao(banco, 'requisicoes')
      .filter((r) => r.tipoOperacao === 'separacao' && r.produtoId === produtoId && r.status !== 'cancelada' && !r.saiuDaExpedicaoEm && mesmoEndereco(r.expedicaoCodigo, expedicao))
      .reduce((total, r) => total + (Number(r.baixaEndereco) || 0), 0)
  )
}

/** O pedido saiu (cliente levou ou foi para a entrega): a mercadoria dele deixa a expedição. */
export function tirarDaExpedicao(banco: Banco, pedido: Registro, usuario: Registro | null) {
  for (const r of separadasNaExpedicao(banco, pedido.id)) {
    if (r.saiuDaExpedicaoEm) continue
    moverSaldo(banco, String(r.produtoId), String(r.expedicaoCodigo), -(Number(r.baixaEndereco) || 0), `Saída do pedido nº ${pedido.numero}`, usuario, String(r.id))
    r.saiuDaExpedicaoEm = agora()
  }
}

/** A entrega não aconteceu: a mercadoria volta para a expedição, já separada. */
export function voltarParaExpedicao(banco: Banco, pedido: Registro, usuario: Registro | null) {
  for (const r of separadasNaExpedicao(banco, pedido.id)) {
    if (!r.saiuDaExpedicaoEm) continue
    moverSaldo(banco, String(r.produtoId), String(r.expedicaoCodigo), Number(r.baixaEndereco) || 0, `Pedido nº ${pedido.numero} voltou da entrega`, usuario, String(r.id))
    r.saiuDaExpedicaoEm = null
  }
}

/** Quem separou bipou uma vaga (ou outra área de expedição): o que estas ordens separaram passa a constar nela. */
export function levarParaVaga(banco: Banco, ordens: Registro[], vaga: string, usuario: Registro | null) {
  for (const r of ordens) {
    const atual = r.expedicaoCodigo ? String(r.expedicaoCodigo) : ''
    const quantidade = Number(r.baixaEndereco) || 0
    if (!atual || !r.produtoId || quantidade <= 0 || r.saiuDaExpedicaoEm || mesmoEndereco(atual, vaga)) continue
    moverSaldo(banco, String(r.produtoId), atual, -quantidade, `Levado para ${vaga} (ordem nº ${r.numero})`, usuario, String(r.id))
    moverSaldo(banco, String(r.produtoId), vaga, quantidade, `Veio de ${atual} (ordem nº ${r.numero})`, usuario, String(r.id))
    r.expedicaoCodigo = vaga.toUpperCase()
  }
}

/**
 * De onde separar `quantidade` do produto: endereços com saldo livre, picking antes de pulmão,
 * na ordem do caminho, e só então o que ainda está no recebimento. O que não couber vai sem
 * endereço (endereco null) ou, para produto sem controle por endereço, no picking do cadastro.
 * `encomenda`: a mercadoria pode ter ido do recebimento direto para a expedição, e sai de lá primeiro.
 * `galpaoId`: o pedido (ou a parte dele) sai deste galpão, e só os endereços dele servem.
 */
export function alocarSeparacao(
  banco: Banco,
  produto: Registro | undefined,
  quantidade: number,
  encomenda = false,
  galpaoId: string | null = null
): { endereco: string | null; quantidade: number; semSaldo: boolean }[] {
  const pickings = pickingsDoProduto(produto)
  if (!produto || !controlaEndereco(banco, String(produto.id))) {
    const doGalpao = galpaoId ? pickings.find((c) => galpaoDoEndereco(banco, c.endereco) === galpaoId) : undefined
    return [{ endereco: (doGalpao ?? pickings[0])?.endereco ?? null, quantidade, semSaldo: false }]
  }
  const produtoId = String(produto.id)
  const noCaminho = comparadorDoCaminho(banco)
  const areas = areasEspeciais(banco)
  const foraDeUso = enderecosForaDeUso(banco)
  // Ordem de preferência: expedição (só encomenda que foi direto para lá), picking, pulmão e recebimento.
  // Avaria e expedição comum não são lugar de separar.
  const galpaoDe = leitorDeGalpao(banco)
  const preferencia = (endereco: string): number | null => {
    // Em trânsito só se separa depois de chegar; de outro galpão, só por transferência.
    if (ehEmTransito(endereco) || (galpaoId && galpaoDe(endereco) !== galpaoId)) return null
    const area = areas.get(normalizarCodigo(endereco))
    if (area === 'expedicao') return encomenda ? 0 : null
    if (area === 'avaria') return null
    if (area === 'recebimento') return 3
    return pickings.some((c) => mesmoEndereco(c.endereco, endereco)) ? 1 : 2
  }
  const candidatos = saldosDoProdutoPorEndereco(banco, produtoId)
    // Endereço com falta na separação fica bloqueado até ser contado; posição bloqueada em Endereços também não sai.
    .filter((s) => !s.bloqueadoAteContagem && !foraDeUso.has(normalizarCodigo(s.endereco)))
    .map((s) => ({
      endereco: String(s.endereco),
      livre: arredQtd((Number(s.quantidade) || 0) - reservadoNoEndereco(banco, produtoId, String(s.endereco))),
      preferencia: preferencia(String(s.endereco)),
    }))
    .filter((c): c is typeof c & { preferencia: number } => c.livre > 0 && c.preferencia != null)
    .sort((a, b) => a.preferencia - b.preferencia || noCaminho(a.endereco, b.endereco))
  const partes: { endereco: string | null; quantidade: number; semSaldo: boolean }[] = []
  let falta = quantidade
  for (const c of candidatos) {
    if (falta <= 1e-9) break
    const q = arredQtd(Math.min(c.livre, falta))
    partes.push({ endereco: c.endereco, quantidade: q, semSaldo: false })
    falta = arredQtd(falta - q)
  }
  if (falta > 1e-9) partes.push({ endereco: null, quantidade: falta, semSaldo: true })
  return partes
}

/** Saldo parado em endereço bloqueado, em texto para a ordem que ficou sem endereço; ou ''. */
export function saldoForaDeUso(banco: Banco, produtoId: string): string {
  const foraDeUso = enderecosForaDeUso(banco)
  return saldosDoProdutoPorEndereco(banco, produtoId)
    .filter((s) => (Number(s.quantidade) || 0) > 0 && foraDeUso.has(normalizarCodigo(s.endereco)))
    .map((s) => `${Number(s.quantidade).toLocaleString('pt-BR')} em ${s.endereco}`)
    .join(', ')
}

/** Id do cadastro (Endereços WMS) de um código; null quando o código não está cadastrado. */
export function idDoEndereco(banco: Banco, codigo: unknown): string | null {
  if (!codigo) return null
  const ap = colecao(banco, 'enderecosWms').find((a) => mesmoEndereco(a.codigoCompleto, codigo))
  return ap ? String(ap.id) : null
}

export function novaRequisicao(banco: Banco, dados: Record<string, unknown>, motivo: string): Registro {
  const requisicoes = colecao(banco, 'requisicoes')
  const req: Registro = {
    ...dados,
    origemEnderecoId: idDoEndereco(banco, dados.origemCodigo),
    destinoEnderecoId: idDoEndereco(banco, dados.destinoCodigo),
    id: novoId(),
    numero: proximoNumero(banco, 'requisicoes', requisicoes),
    status: 'disponivel',
    qtdExecutada: 0,
    responsavelId: null,
    responsavelNome: null,
    eventos: [
      {
        id: novoId(),
        acao: 'criar',
        deStatus: null,
        paraStatus: 'disponivel',
        motivo,
        usuarioId: 'sistema',
        usuarioNome: 'Sistema',
        createdAt: agora(),
      },
    ],
    createdAt: agora(),
    updatedAt: agora(),
  }
  requisicoes.push(req)
  return req
}

/** Picking abaixo do mínimo: cria a reposição a partir do pulmão (uma por vez por endereço). */
export function talvezRepor(banco: Banco, produtoId: string, enderecoPicking: string): Registro | null {
  const produto = colecao(banco, 'produtos').find((p) => p.id === produtoId)
  const picking = pickingsDoProduto(produto).find((c) => mesmoEndereco(c.endereco, enderecoPicking))
  if (!picking || !picking.minimo) return null
  const foraDeUso = enderecosForaDeUso(banco)
  if (foraDeUso.has(normalizarCodigo(picking.endereco))) return null
  const saldo = saldoNoEndereco(banco, produtoId, picking.endereco)
  // Reposição preventiva: conta o que as separações na fila ainda vão tirar do picking.
  const prometido = reservadoNoEndereco(banco, produtoId, picking.endereco)
  const projetado = arredQtd(saldo - prometido)
  if (projetado >= picking.minimo) return null
  const aberta = colecao(banco, 'requisicoes').some(
    (r) => r.tipoOperacao === 'reposicao' && r.produtoId === produtoId && mesmoEndereco(r.destinoCodigo, picking.endereco) && REQ_ATIVAS.includes(String(r.status))
  )
  if (aberta) return null
  const alvo = picking.maximo || picking.minimo * 2
  // Só o que está livre no pulmão (sem o prometido a separações) e fora de bloqueio de contagem.
  const areas = areasEspeciais(banco)
  const noCaminho = comparadorDoCaminho(banco)
  const galpaoDe = leitorDeGalpao(banco)
  const galpaoDoPicking = galpaoDe(picking.endereco)
  const livres = saldosDoProdutoPorEndereco(banco, produtoId)
    .filter((s) => !mesmoEndereco(s.endereco, picking.endereco) && !s.bloqueadoAteContagem && !ehEmTransito(s.endereco) && !areas.has(normalizarCodigo(s.endereco)) && !foraDeUso.has(normalizarCodigo(s.endereco)))
    .map((s) => ({ endereco: String(s.endereco), livre: arredQtd((Number(s.quantidade) || 0) - reservadoNoEndereco(banco, produtoId, String(s.endereco))) }))
    .filter((s) => s.livre > 0)
    .sort((a, b) => noCaminho(a.endereco, b.endereco))
  const pulmoes = livres.filter((s) => galpaoDe(s.endereco) === galpaoDoPicking)
  // Pulmão só em outro galpão: completar o picking vira uma transferência (uma por vez).
  if (!pulmoes.length && livres.length && galpaoDoPicking) {
    const aCaminho = colecao(banco, 'requisicoes').some(
      (r) => r.transferencia && r.produtoId === produtoId && REQ_ATIVAS.includes(String(r.status)) && galpaoDe(r.destinoCodigo) === galpaoDoPicking
    )
    if (aCaminho || saldoNoEndereco(banco, produtoId, LUGAR_EM_TRANSITO) > 0) return null
    const falta = arredQtd(Math.min(livres[0].livre, Math.max(0, alvo - projetado)))
    if (falta <= 0) return null
    return criarTransferencia(banco, { produtoId, origem: livres[0].endereco, quantidade: falta, galpaoId: galpaoDoPicking }, null, `Completar o picking ${picking.endereco}, que está abaixo do mínimo (${picking.minimo}).`)
  }
  const origem = pulmoes[0]
  if (!origem) return null
  // Com máximo cadastrado, não manda mais do que cabe agora no picking.
  const cabe = picking.maximo ? Math.max(0, picking.maximo - saldo) : Infinity
  const quantidade = arredQtd(Math.min(origem.livre, Math.max(0, alvo - projetado), cabe))
  if (quantidade <= 0) return null
  // Picking que não cobre os pedidos da fila: a reposição passa na frente.
  const urgente = projetado <= 0
  return novaRequisicao(
    banco,
    {
      tipoOperacao: 'reposicao',
      prioridade: urgente ? 1 : 2,
      produtoId,
      produtoNome: produto?.nomeVenda ?? null,
      produtoSku: produto?.sku ?? null,
      origemCodigo: origem.endereco,
      destinoCodigo: picking.endereco,
      quantidade,
      observacao:
        `Reposição automática: ${picking.endereco} tem ${saldo}` +
        (prometido > 0 ? `, com ${prometido} já prometido a separações (sobra ${projetado})` : '') +
        ` e o mínimo é ${picking.minimo}.` +
        (urgente ? ' URGENTE: há separação esperando este picking.' : ''),
    },
    urgente ? 'Picking não cobre os pedidos da fila.' : 'Picking abaixo do mínimo.'
  )
}

// ─── De que galpão o pedido sai ──────────────────────────────────────────────

/** Quanto do produto dá para separar em cada galpão agora (posições e recebimento em uso, sem o prometido). */
function livrePorGalpao(banco: Banco, produtoId: string): Map<string, number> {
  const areas = areasEspeciais(banco)
  const foraDeUso = enderecosForaDeUso(banco)
  const galpaoDe = leitorDeGalpao(banco)
  const livre = new Map<string, number>()
  for (const s of saldosDoProdutoPorEndereco(banco, produtoId)) {
    const codigo = normalizarCodigo(s.endereco)
    const area = areas.get(codigo)
    const galpao = galpaoDe(s.endereco)
    if (!galpao || s.bloqueadoAteContagem || foraDeUso.has(codigo) || area === 'avaria' || area === 'expedicao') continue
    const sobra = arredQtd((Number(s.quantidade) || 0) - reservadoNoEndereco(banco, produtoId, String(s.endereco)))
    if (sobra > 0) livre.set(galpao, arredQtd((livre.get(galpao) ?? 0) + sobra))
  }
  return livre
}

/**
 * Marca em cada item do pedido o galpão de onde ele sai (`galpaoId`). O sistema tenta tirar o
 * pedido inteiro de um galpão só; se não der, usa o menor número de galpões. Item que nenhum
 * galpão atende inteiro vai para o que tem mais; sem saldo por endereço, para o galpão do
 * picking do produto ou para o primeiro. Com um galpão só na empresa, não marca nada.
 * Devolve os galpões usados, na ordem da tela Endereços.
 */
export function definirGalpaoDosItens(banco: Banco, pedido: Registro, produtoDoItem: (item: Record<string, unknown>) => Registro | undefined): string[] {
  const lista = galpoes(banco)
  if (lista.length < 2) return []
  const itens = (pedido.itens as Record<string, unknown>[] | undefined) ?? []
  const galpaoDe = leitorDeGalpao(banco)
  const opcoes = itens.map((item) => {
    const produto = produtoDoItem(item)
    const livre = produto ? livrePorGalpao(banco, String(produto.id)) : new Map<string, number>()
    const quantidade = Number(item.quantidade) || 0
    const inteiro = lista.filter((g) => (livre.get(g.id) ?? 0) >= quantidade - 1e-9).map((g) => g.id)
    const comMais = [...livre.entries()].sort((a, b) => b[1] - a[1])[0]?.[0]
    const doPicking = pickingsDoProduto(produto).map((c) => galpaoDe(c.endereco)).find((g) => !!g)
    return { item, inteiro, reserva: comMais ?? doPicking ?? lista[0].id }
  })
  // Menor número de galpões: a cada volta, o galpão que atende inteiro mais itens ainda sem dono.
  const semDono = new Set(opcoes.filter((o) => o.inteiro.length))
  while (semDono.size) {
    const melhor = lista.map((g) => ({ id: g.id, atende: [...semDono].filter((o) => o.inteiro.includes(g.id)) })).sort((a, b) => b.atende.length - a.atende.length)[0]
    for (const o of melhor.atende) {
      o.item.galpaoId = melhor.id
      semDono.delete(o)
    }
  }
  for (const o of opcoes) if (!o.inteiro.length) o.item.galpaoId = o.reserva
  const usados = lista.map((g) => g.id).filter((id) => itens.some((i) => i.galpaoId === id))
  pedido.galpaoId = usados.length === 1 ? usados[0] : null
  return usados
}

// ─── Transferência entre galpões ─────────────────────────────────────────────

/**
 * Leva mercadoria de um galpão ao outro: sai do endereço de origem, fica "em trânsito" e chega no
 * recebimento do galpão de destino, de onde é guardada. Devolve a ordem criada.
 */
export function criarTransferencia(
  banco: Banco,
  dados: { produtoId: unknown; origem: unknown; quantidade: unknown; galpaoId: unknown },
  usuario: Registro | null,
  motivo = ''
): Registro {
  const produto = colecao(banco, 'produtos').find((p) => p.id === dados.produtoId)
  if (!produto) throw new ErroEndereco('Escolha o produto.', 404)
  const produtoId = String(produto.id)
  const origem = String(dados.origem ?? '').trim().toUpperCase()
  const area = areasEspeciais(banco).get(normalizarCodigo(origem))
  if (!origem || ehEmTransito(origem) || !enderecoControlado(banco, produtoId, origem)) throw new ErroEndereco(`O produto não tem saldo em ${origem || 'nenhum endereço informado'}.`, 404)
  if (area === 'expedicao' || area === 'avaria') throw new ErroEndereco(`${origem} é área de ${area === 'avaria' ? 'avaria' : 'expedição'}: de lá a mercadoria não sai por transferência.`, 409)
  if (enderecosForaDeUso(banco).has(normalizarCodigo(origem))) throw new ErroEndereco(`${origem} está bloqueado. Desbloqueie em Endereços antes de transferir.`, 409)
  const galpaoOrigem = galpaoDoEndereco(banco, origem)
  const destino = galpoes(banco).find((g) => g.id === dados.galpaoId)
  if (!destino) throw new ErroEndereco('Escolha o galpão de destino.', 404)
  if (destino.id === galpaoOrigem) throw new ErroEndereco(`${origem} já fica no ${nomeDoGalpao(banco, destino.id)}. Dentro do mesmo galpão, use Mover.`, 409)
  const chegada = areaDoGalpao(banco, destino.id, 'recebimento')
  if (!chegada) throw new ErroEndereco(`O recebimento do ${nomeDoGalpao(banco, destino.id)} está bloqueado. Desbloqueie em Endereços.`, 409)
  const quantidade = arredQtd(numeroRecebido(dados.quantidade))
  if (!Number.isFinite(quantidade) || quantidade <= 0) throw new ErroEndereco('Informe a quantidade a transferir (maior que zero).')
  const livre = arredQtd(saldoNoEndereco(banco, produtoId, origem) - reservadoNoEndereco(banco, produtoId, origem))
  if (quantidade > livre + 1e-9) throw new ErroEndereco(`${origem} só tem ${livre} livre(s) deste produto (o resto já está prometido a separações).`, 409)
  const r = novaRequisicao(
    banco,
    {
      tipoOperacao: 'movimentacao',
      transferencia: true,
      prioridade: 2,
      produtoId,
      produtoNome: produto.nomeVenda ?? null,
      produtoSku: produto.sku ?? null,
      origemCodigo: origem,
      destinoCodigo: chegada,
      quantidade,
      observacao: [`Transferência do ${nomeDoGalpao(banco, galpaoOrigem)} para o ${nomeDoGalpao(banco, destino.id)}: bipe a saída em ${origem} e a chegada em ${chegada}.`, motivo].filter(Boolean).join(' '),
    },
    'Transferência entre galpões.'
  )
  if (usuario) r.pedidoPor = String(usuario.nome ?? usuario.id ?? '')
  return r
}

/** Transferência: a quantidade conferida saiu do endereço e fica em trânsito até o bipe da chegada. */
export function porEmTransito(banco: Banco, r: Registro, usuario: Registro) {
  if (!r.transferencia || !r.produtoId || !r.origemCodigo) return
  const delta = arredQtd((Number(r.qtdExecutada) || 0) - (Number(r.emTransito) || 0))
  if (!delta) return
  const ref = `transferência, requisição nº ${r.numero}`
  moverSaldo(banco, String(r.produtoId), String(r.origemCodigo), -delta, `Saiu para outro galpão (${ref})`, usuario, String(r.id))
  moverSaldo(banco, String(r.produtoId), LUGAR_EM_TRANSITO, delta, `Saiu de ${r.origemCodigo} (${ref})`, usuario, String(r.id))
  r.emTransito = Number(r.qtdExecutada) || 0
}

/**
 * Na chegada da transferência a pessoa bipou outro recebimento (a carga foi para outro galpão, ou
 * voltou para o de saída). Devolve o código da nova chegada, ou o motivo da recusa.
 */
export function outraChegadaDaTransferencia(banco: Banco, r: Registro, bipado: string): { codigo: string } | { problema: string } {
  const semSeparador = (v: unknown) => normalizarCodigo(v).replace(/[^A-Z0-9]/g, '')
  const cadastro = colecao(banco, 'enderecosWms').find((a) => a.area === 'recebimento' && a.codigoCompleto && semSeparador(a.codigoCompleto) === semSeparador(bipado))
  if (!cadastro) return { problema: `ENDEREÇO INCORRETO: a transferência chega em um recebimento. O esperado é ${r.destinoCodigo}.` }
  const codigo = String(cadastro.codigoCompleto)
  if (enderecosForaDeUso(banco).has(normalizarCodigo(codigo))) return { problema: `${codigo} está bloqueado. Desbloqueie em Endereços ou leve a ${r.destinoCodigo}.` }
  return { codigo }
}

/** Chegada da transferência: sai de "em trânsito", entra no recebimento bipado e ganha a ordem de guarda. */
function concluirTransferencia(banco: Banco, r: Registro, usuario: Registro) {
  const produtoId = String(r.produtoId)
  const quantidade = Number(r.emTransito) || 0
  if (quantidade <= 0 || !r.destinoCodigo) return
  const ref = `transferência, requisição nº ${r.numero}`
  moverSaldo(banco, produtoId, LUGAR_EM_TRANSITO, -quantidade, `Chegou a ${r.destinoCodigo} (${ref})`, usuario, String(r.id))
  moverSaldo(banco, produtoId, String(r.destinoCodigo), quantidade, `Veio de ${r.origemCodigo} (${ref})`, usuario, String(r.id))
  r.emTransito = 0
  const produto = colecao(banco, 'produtos').find((p) => p.id === produtoId)
  const guardas = produto ? gerarGuarda(banco, produto, quantidade, `transferência nº ${r.numero}`, String(r.destinoCodigo)) : []
  if (guardas.length) r.observacao = [r.observacao, `Chegou a ${r.destinoCodigo}. Guarda: requisição nº ${guardas.map((g) => g.numero).join(', nº ')}.`].filter(Boolean).join(' ')
}

/** Varre todos os pickings com mínimo e cria as reposições que faltam. Devolve as criadas. */
export function reporPorDemanda(banco: Banco, produtoId?: string): Registro[] {
  const criadas: Registro[] = []
  for (const produto of colecao(banco, 'produtos')) {
    if (produtoId && produto.id !== produtoId) continue
    if (!controlaEndereco(banco, String(produto.id))) continue
    for (const c of pickingsDoProduto(produto)) {
      if (!c.minimo) continue
      const r = talvezRepor(banco, String(produto.id), c.endereco)
      if (r) criadas.push(r)
    }
  }
  return criadas
}

/** Falta na separação: o endereço não recebe novas separações até ser contado. */
export function bloquearAteContagem(banco: Banco, produtoId: string, endereco: string) {
  const s = saldos(banco).find((x) => x.produtoId === produtoId && mesmoEndereco(x.endereco, endereco))
  if (s) s.bloqueadoAteContagem = true
}

/** Contagem de um endereço (falta na separação ou pedido do supervisor). */
export function criarInventarioEndereco(banco: Banco, produtoId: string, endereco: string, motivo: string): Registro {
  const produto = colecao(banco, 'produtos').find((p) => p.id === produtoId)
  const aberta = colecao(banco, 'requisicoes').find(
    (r) => r.tipoOperacao === 'inventario' && r.produtoId === produtoId && mesmoEndereco(r.origemCodigo, endereco) && REQ_ATIVAS.includes(String(r.status))
  )
  if (aberta) return aberta
  return novaRequisicao(
    banco,
    {
      tipoOperacao: 'inventario',
      prioridade: 1,
      produtoId,
      produtoNome: produto?.nomeVenda ?? null,
      produtoSku: produto?.sku ?? null,
      origemCodigo: endereco,
      destinoCodigo: null,
      // Contagem às cegas: a quantidade esperada não vai na ordem.
      quantidade: null,
      contagemCega: true,
      observacao: motivo,
    },
    motivo
  )
}

/** Devolve ao endereço o que já tinha saído dele (separação cancelada). */
export function criarDevolucaoAoEndereco(banco: Banco, r: Registro, motivo: string): Registro | null {
  const qtd = Number(r.baixaEndereco) || 0
  if (qtd <= 0 || !r.origemCodigo) return null
  return novaRequisicao(
    banco,
    {
      tipoOperacao: 'armazenagem',
      prioridade: 2,
      produtoId: r.produtoId,
      produtoNome: r.produtoNome ?? null,
      produtoSku: r.produtoSku ?? null,
      // O que foi separado está na expedição: é de lá que volta.
      origemCodigo: r.expedicaoCodigo ?? null,
      destinoCodigo: r.origemCodigo,
      quantidade: qtd,
      observacao: `Devolver ao endereço ${r.origemCodigo}: ${motivo}`,
      voltaDeSeparacaoId: r.id,
    },
    motivo
  )
}

// ─── Diferença de inventário → ajuste do estoque total, com aprovação ────────

export type AjusteInventario = {
  id: string
  produtoId: string
  produtoNome: string
  sku: string | null
  unidade: string
  endereco: string
  /** Contagens que formaram a diferença (requisições de inventário). */
  requisicoes: number[]
  /** Contado − saldo que o sistema tinha. Negativo é perda; positivo é sobra. */
  diferenca: number
  status: 'pendente' | 'aprovado' | 'dispensado'
  contadoPor: string
  criadoEm: string
  decididoPor?: string | null
  decididoEm?: string | null
  motivo?: string | null
}

const ajustesInventario = (banco: Banco) => colecao(banco, 'ajustesInventario') as unknown as AjusteInventario[]

/**
 * A contagem muda o saldo do endereço na hora. A diferença para o que o sistema tinha fica
 * aguardando o supervisor: aprovada, vira ajuste do estoque total (perda ou sobra).
 * Nova contagem do mesmo endereço antes da decisão soma na mesma pendência.
 */
function registrarDiferencaDeInventario(banco: Banco, r: Registro, usuario: Registro) {
  const diferenca = arredQtd(Number(r.divergenciaContagem) || 0)
  if (!diferenca) return
  const produtoId = String(r.produtoId)
  const lista = ajustesInventario(banco)
  const aberto = lista.find((a) => a.status === 'pendente' && a.produtoId === produtoId && mesmoEndereco(a.endereco, r.origemCodigo))
  if (aberto) {
    aberto.diferenca = arredQtd(aberto.diferenca + diferenca)
    aberto.requisicoes.push(Number(r.numero))
    aberto.contadoPor = String(usuario.nome ?? usuario.id ?? '')
    // A recontagem voltou ao saldo original: não há o que ajustar.
    if (!aberto.diferenca) lista.splice(lista.indexOf(aberto), 1)
    return
  }
  const produto = colecao(banco, 'produtos').find((p) => p.id === produtoId)
  lista.push({
    id: novoId(),
    produtoId,
    produtoNome: String(produto?.nomeVenda ?? produto?.descricao ?? r.produtoNome ?? ''),
    sku: (produto?.sku as string) ?? null,
    unidade: String(produto?.unidade ?? 'UN'),
    endereco: String(r.origemCodigo).toUpperCase(),
    requisicoes: [Number(r.numero)],
    diferenca,
    status: 'pendente',
    contadoPor: String(usuario.nome ?? usuario.id ?? ''),
    criadoEm: agora(),
  })
}

/** "A endereçar": o que é do estoque do produto e não consta em nenhum lugar. Não é endereço de verdade. */
export const LUGAR_A_ENDERECAR = 'A ENDEREÇAR'

/** Guarda aberta do que está a endereçar: enquanto ela não termina, a conta do "a endereçar" ainda vai mudar. */
function exigirSemGuardaDoAEnderecar(banco: Banco, produto: Registro, nome: string) {
  const guardaAberta = colecao(banco, 'requisicoes').some((r) => r.tipoOperacao === 'armazenagem' && r.produtoId === produto.id && REQ_ATIVAS.includes(String(r.status)) && !r.origemCodigo)
  if (guardaAberta) throw new ErroEndereco(`Há ordem de guarda aberta de ${nome}. Conclua ou cancele a guarda antes de encerrar o que falta endereçar.`, 409)
}

/**
 * Todos os lugares do produto já foram contados e ainda sobra (ou falta) no "A endereçar": a
 * diferença vai para o supervisor. Aprovada, o estoque do produto passa a ser a soma dos lugares.
 */
function encerrarAEnderecar(banco: Banco, produtoId: unknown, usuario: Registro): AjusteInventario {
  const produto = colecao(banco, 'produtos').find((p) => p.id === produtoId)
  if (!produto) throw new ErroEndereco('Escolha o produto.', 404)
  const linha = linhaDoProduto(banco, produto)
  if (Math.abs(linha.aEnderecar) < 1e-9) throw new ErroEndereco(`${linha.produtoNome} não tem nada a endereçar: o estoque já é a soma dos lugares.`, 409)
  exigirSemGuardaDoAEnderecar(banco, produto, linha.produtoNome)
  const lista = ajustesInventario(banco)
  const diferenca = arredQtd(-linha.aEnderecar)
  const aberto = lista.find((a) => a.status === 'pendente' && a.produtoId === linha.produtoId && a.endereco === LUGAR_A_ENDERECAR)
  if (aberto) {
    aberto.diferenca = diferenca
    aberto.contadoPor = String(usuario.nome ?? usuario.id ?? '')
    return aberto
  }
  const novo: AjusteInventario = {
    id: novoId(),
    produtoId: linha.produtoId,
    produtoNome: linha.produtoNome,
    sku: linha.sku,
    unidade: linha.unidade,
    endereco: LUGAR_A_ENDERECAR,
    requisicoes: [],
    diferenca,
    status: 'pendente',
    contadoPor: String(usuario.nome ?? usuario.id ?? ''),
    criadoEm: agora(),
  }
  lista.push(novo)
  return novo
}

// ─── Saída da avaria, com aprovação ──────────────────────────────────────────

export const TIPOS_SAIDA_AVARIA = ['fornecedor', 'perda', 'venda'] as const
export type TipoSaidaAvaria = (typeof TIPOS_SAIDA_AVARIA)[number]
const ROTULO_SAIDA_AVARIA: Record<TipoSaidaAvaria, string> = {
  fornecedor: 'Devolver ao fornecedor',
  perda: 'Dar baixa como perda',
  venda: 'Voltar para a venda',
}

export type SaidaAvaria = {
  id: string
  produtoId: string
  produtoNome: string
  sku: string | null
  unidade: string
  /** Área de avaria de onde sai (ex.: A-AVA). */
  endereco: string
  quantidade: number
  tipo: TipoSaidaAvaria
  motivo: string
  status: 'pendente' | 'aprovada' | 'recusada'
  pedidoPor: string
  criadoEm: string
  decididoPor?: string | null
  decididoEm?: string | null
  motivoDecisao?: string | null
  /** Ordens de guarda criadas quando a mercadoria volta para a venda. */
  guardas?: number[]
}

const saidasAvaria = (banco: Banco) => colecao(banco, 'saidasAvaria') as unknown as SaidaAvaria[]

/** Saídas da avaria esperando o supervisor (também alimenta o sino de pendências). */
export function saidasAvariaPendentes(banco: Banco): SaidaAvaria[] {
  return saidasAvaria(banco).filter((x) => x.status === 'pendente')
}

/** O que está na avaria, por produto e área, com o que já tem saída pedida. */
function mercadoriaNaAvaria(banco: Banco) {
  const areas = areasEspeciais(banco)
  const pendentes = saidasAvariaPendentes(banco)
  return saldos(banco)
    .filter((s) => areas.get(normalizarCodigo(s.endereco)) === 'avaria' && (Number(s.quantidade) || 0) > 0)
    .map((s) => {
      const produto = colecao(banco, 'produtos').find((p) => p.id === s.produtoId)
      // Conta também a volta para a venda já aprovada, enquanto a guarda não tira a mercadoria daqui.
      const comGuardaAberta = colecao(banco, 'requisicoes')
        .filter((r) => r.tipoOperacao === 'armazenagem' && r.produtoId === s.produtoId && REQ_ATIVAS.includes(String(r.status)) && mesmoEndereco(r.origemCodigo, s.endereco))
        .reduce((t, r) => t + (Number(r.quantidade) || 0), 0)
      const comSaidaPedida = arredQtd(pendentes.filter((x) => x.produtoId === s.produtoId && mesmoEndereco(x.endereco, s.endereco)).reduce((t, x) => t + x.quantidade, 0) + comGuardaAberta)
      return {
        produtoId: String(s.produtoId),
        produtoNome: String(produto?.nomeVenda ?? produto?.descricao ?? ''),
        sku: (produto?.sku as string) ?? null,
        unidade: String(produto?.unidade ?? 'UN'),
        endereco: String(s.endereco),
        quantidade: Number(s.quantidade) || 0,
        comSaidaPedida,
      }
    })
    .sort((a, b) => a.produtoNome.localeCompare(b.produtoNome, 'pt-BR') || compararEnderecos(a.endereco, b.endereco))
}

function tratarSaidasAvaria(banco: Banco, metodo: string, saidaId: string | undefined, acao: string | undefined, corpo: Record<string, unknown>, usuario: Registro, supervisor: boolean): Resposta {
  if (metodo === 'GET' && !saidaId) {
    const todas = saidasAvaria(banco)
    return {
      corpo: {
        naAvaria: mercadoriaNaAvaria(banco),
        pendentes: todas.filter((x) => x.status === 'pendente'),
        decididas: todas
          .filter((x) => x.status !== 'pendente')
          .sort((a, b) => String(b.decididoEm).localeCompare(String(a.decididoEm)))
          .slice(0, 20),
        tipos: TIPOS_SAIDA_AVARIA.map((valor) => ({ valor, rotulo: ROTULO_SAIDA_AVARIA[valor] })),
        podeDecidir: supervisor,
      },
    }
  }
  if (metodo === 'POST' && !saidaId) {
    const tipo = String(corpo.tipo ?? '') as TipoSaidaAvaria
    if (!TIPOS_SAIDA_AVARIA.includes(tipo)) throw new ErroEndereco('Escolha a saída: devolver ao fornecedor, dar baixa como perda ou voltar para a venda.')
    const linha = mercadoriaNaAvaria(banco).find((x) => x.produtoId === corpo.produtoId && mesmoEndereco(x.endereco, corpo.endereco))
    if (!linha) throw new ErroEndereco('Este produto não está nesta área de avaria.', 404)
    const quantidade = arredQtd(numeroRecebido(corpo.quantidade))
    if (!Number.isFinite(quantidade) || quantidade <= 0) throw new ErroEndereco('Informe a quantidade que sai da avaria (maior que zero).')
    const livre = arredQtd(linha.quantidade - linha.comSaidaPedida)
    if (quantidade > livre + 1e-9) throw new ErroEndereco(`Só há ${livre} ${linha.unidade} na avaria sem saída pedida.`, 409)
    const motivo = String(corpo.motivo ?? '').trim().slice(0, 300)
    if (!motivo) throw new ErroEndereco('Escreva o motivo da saída (ex.: fornecedor aceitou a troca, produto quebrado sem conserto).')
    const saida: SaidaAvaria = {
      id: novoId(),
      produtoId: linha.produtoId,
      produtoNome: linha.produtoNome,
      sku: linha.sku,
      unidade: linha.unidade,
      endereco: linha.endereco,
      quantidade,
      tipo,
      motivo,
      status: 'pendente',
      pedidoPor: String(usuario.nome ?? usuario.id ?? ''),
      criadoEm: agora(),
    }
    saidasAvaria(banco).push(saida)
    return { corpo: { saida }, status: 201 }
  }
  if (metodo === 'POST' && saidaId && (acao === 'aprovar' || acao === 'recusar')) {
    if (!supervisor) throw new ErroEndereco('Só o supervisor (ou o Administrador) decide a saída da avaria.', 403)
    const saida = saidasAvaria(banco).find((x) => x.id === saidaId)
    if (!saida) throw new ErroEndereco('Saída da avaria não encontrada.', 404)
    if (saida.status !== 'pendente') throw new ErroEndereco('Esta saída já foi decidida.', 409)
    const motivoDecisao = String(corpo.motivo ?? '').trim().slice(0, 300)
    if (acao === 'recusar' && !motivoDecisao) throw new ErroEndereco('Escreva por que a saída foi recusada.')
    if (acao === 'aprovar') {
      const produto = colecao(banco, 'produtos').find((p) => p.id === saida.produtoId)
      if (!produto) throw new ErroEndereco('O produto desta saída não existe mais.', 404)
      const naArea = saldoNoEndereco(banco, saida.produtoId, saida.endereco)
      if (saida.quantidade > naArea + 1e-9) throw new ErroEndereco(`A avaria ${saida.endereco} só tem ${naArea} ${saida.unidade} deste produto agora. Recuse e peça de novo com a quantidade certa.`, 409)
      if (saida.tipo === 'venda') {
        // Volta para a venda: a mercadoria só conta de novo depois de guardada na prateleira.
        saida.guardas = gerarGuarda(banco, produto, saida.quantidade, `saída da avaria ${saida.endereco}: volta para a venda`, saida.endereco).map((g) => Number(g.numero))
      } else {
        moverSaldo(banco, saida.produtoId, saida.endereco, -saida.quantidade, `Saída da avaria: ${ROTULO_SAIDA_AVARIA[saida.tipo].toLowerCase()}`, usuario, saida.id)
        movimentar(banco, {
          item: { produtoId: saida.produtoId },
          quantidade: -saida.quantidade,
          tipoMovimento: 'ajuste',
          origem: 'avaria',
          origemId: saida.id,
          motivo: `${saida.tipo === 'perda' ? 'Perda' : 'Devolução ao fornecedor'} (saída da avaria ${saida.endereco}): ${saida.motivo}`,
          usuario,
        })
      }
    }
    saida.status = acao === 'aprovar' ? 'aprovada' : 'recusada'
    saida.decididoPor = String(usuario.nome ?? usuario.id ?? '')
    saida.decididoEm = agora()
    saida.motivoDecisao = motivoDecisao || null
    return { corpo: { saida } }
  }
  throw new ErroEndereco('Rota de saída da avaria não encontrada.', 404)
}

/** Diferenças de inventário esperando o supervisor (também alimenta o sino de pendências). */
export function ajustesInventarioPendentes(banco: Banco): AjusteInventario[] {
  return ajustesInventario(banco).filter((a) => a.status === 'pendente')
}

function tratarAjustesInventario(banco: Banco, metodo: string, ajusteId: string | undefined, acao: string | undefined, corpo: Record<string, unknown>, usuario: Registro, supervisor: boolean): Resposta {
  if (metodo === 'GET' && !ajusteId) {
    const todos = ajustesInventario(banco)
    const comAEnderecar = (a: AjusteInventario) => {
      const p = colecao(banco, 'produtos').find((x) => x.id === a.produtoId)
      const linha = p ? linhaDoProduto(banco, p) : null
      // O pedido de baixa do "a endereçar" vale pelo que falta endereçar agora, não pelo que faltava ao pedir.
      const diferenca = a.endereco === LUGAR_A_ENDERECAR && linha ? arredQtd(-linha.aEnderecar) : a.diferenca
      return { ...a, diferenca, estoque: linha?.estoque ?? 0, aEnderecar: linha?.aEnderecar ?? 0 }
    }
    return {
      corpo: {
        pendentes: todos.filter((a) => a.status === 'pendente').map(comAEnderecar),
        decididos: todos
          .filter((a) => a.status !== 'pendente')
          .sort((a, b) => String(b.decididoEm).localeCompare(String(a.decididoEm)))
          .slice(0, 20),
        podeDecidir: supervisor,
      },
    }
  }
  if (metodo === 'POST' && ajusteId && (acao === 'aprovar' || acao === 'dispensar')) {
    if (!supervisor) throw new ErroEndereco('Só o supervisor (ou o Administrador) decide o ajuste de estoque do inventário.', 403)
    const a = ajustesInventario(banco).find((x) => x.id === ajusteId)
    if (!a) throw new ErroEndereco('Diferença de inventário não encontrada.', 404)
    if (a.status !== 'pendente') throw new ErroEndereco('Esta diferença já foi decidida.', 409)
    const motivo = String(corpo.motivo ?? '').trim().slice(0, 300)
    if (acao === 'dispensar' && !motivo) throw new ErroEndereco('Informe por que o estoque não será ajustado (ex.: a mercadoria estava em outro endereço).')
    if (acao === 'aprovar') {
      const produto = colecao(banco, 'produtos').find((p) => p.id === a.produtoId)
      if (!produto) throw new ErroEndereco('O produto desta contagem não existe mais.', 404)
      if (a.endereco === LUGAR_A_ENDERECAR) {
        // A mercadoria pode ter sido guardada depois do pedido: a baixa é só do que continua sem lugar.
        const linha = linhaDoProduto(banco, produto)
        exigirSemGuardaDoAEnderecar(banco, produto, linha.produtoNome)
        if (Math.abs(linha.aEnderecar) < 1e-9) {
          throw new ErroEndereco(`${linha.produtoNome} não tem mais nada a endereçar: a mercadoria já foi guardada. Use "Não ajustar" e diga o motivo.`, 409)
        }
        a.diferenca = arredQtd(-linha.aEnderecar)
      }
      if ((Number(produto.estoque) || 0) + a.diferenca < -1e-9) {
        throw new ErroEndereco(
          `A perda (${-a.diferenca} ${a.unidade}) é maior que o estoque total do produto (${Number(produto.estoque) || 0}). Confira a contagem antes de aprovar.`,
          409
        )
      }
      movimentar(banco, {
        item: { produtoId: a.produtoId },
        quantidade: a.diferenca,
        tipoMovimento: 'ajuste',
        origem: 'inventario',
        origemId: a.id,
        motivo: `${a.diferenca < 0 ? 'Perda' : 'Sobra'} no inventário ${a.endereco === LUGAR_A_ENDERECAR ? 'do que estava a endereçar' : `do endereço ${a.endereco}`}${a.requisicoes.length ? ` (requisição nº ${a.requisicoes.join(', nº ')})` : ''}${motivo ? `: ${motivo}` : ''}`,
        usuario,
      })
    }
    a.status = acao === 'aprovar' ? 'aprovado' : 'dispensado'
    a.decididoPor = String(usuario.nome ?? usuario.id ?? '')
    a.decididoEm = agora()
    a.motivo = motivo || null
    return { corpo: { ajuste: a } }
  }
  throw new ErroEndereco('Rota de ajuste de inventário não encontrada.', 404)
}

/**
 * Mover e repor precisam de destino, e guardar também quando tira de um endereço com saldo: sem ele a
 * mercadoria sairia da origem sem constar em lugar nenhum. Vazio = nada falta.
 */
export function faltaDestino(banco: Banco, r: Registro): string {
  if (String(r.destinoCodigo ?? '').trim()) return ''
  const tipo = String(r.tipoOperacao)
  const tiraDaOrigem =
    tipo === 'movimentacao' || tipo === 'reposicao' || (tipo === 'armazenagem' && !!r.produtoId && !!r.origemCodigo && enderecoControlado(banco, String(r.produtoId), String(r.origemCodigo)))
  return tiraDaOrigem ? 'Escolha o endereço de destino. Sem ele a mercadoria sairia da origem e não constaria em lugar nenhum.' : ''
}

/** Requisição concluída: guardar/mover/repor mexem nos saldos; inventário define o saldo. */
export function aoConcluirRequisicaoEndereco(banco: Banco, r: Registro, usuario: Registro) {
  const produtoId = r.produtoId ? String(r.produtoId) : ''
  if (!produtoId) return
  const qtd = Number(r.qtdExecutada) || 0
  const ref = `Requisição nº ${r.numero}`
  if (r.tipoOperacao === 'inventario' && r.origemCodigo) {
    // Guarda o saldo de antes: é a base do indicador de acurácia do inventário.
    // Vale o saldo da hora em que contou: separação feita entre contar e concluir não é perda.
    r.saldoAntesContagem = r.saldoNaContagem != null ? Number(r.saldoNaContagem) : saldoNoEndereco(banco, produtoId, String(r.origemCodigo))
    r.divergenciaContagem = arredQtd(qtd - Number(r.saldoAntesContagem))
    moverSaldo(banco, produtoId, String(r.origemCodigo), Number(r.divergenciaContagem), `Inventário do endereço (${ref})`, usuario, String(r.id))
    registrarDiferencaDeInventario(banco, r, usuario)
    const s = saldos(banco).find((x) => x.produtoId === produtoId && mesmoEndereco(x.endereco, r.origemCodigo))
    if (s) {
      s.bloqueadoAteContagem = false
      s.contadoEm = agora()
    }
    talvezRepor(banco, produtoId, String(r.origemCodigo))
    return
  }
  if (!['reposicao', 'movimentacao', 'armazenagem'].includes(String(r.tipoOperacao)) || qtd <= 0) return
  if (r.transferencia) return concluirTransferencia(banco, r, usuario)
  const semDestino = faltaDestino(banco, r)
  if (semDestino) throw new ErroEndereco(semDestino, 409)
  // Guarda só tira da origem quando ela é um endereço com saldo (ex.: a área de recebimento).
  if (r.origemCodigo && (r.tipoOperacao !== 'armazenagem' || enderecoControlado(banco, produtoId, String(r.origemCodigo)))) {
    moverSaldo(banco, produtoId, String(r.origemCodigo), -qtd, `Saída para ${r.destinoCodigo ?? 'outro local'} (${ref})`, usuario, String(r.id))
  }
  if (r.destinoCodigo) {
    moverSaldo(banco, produtoId, String(r.destinoCodigo), qtd, `Entrada de ${r.origemCodigo ?? 'sem endereço'} (${ref})`, usuario, String(r.id))
    if (r.tipoOperacao === 'armazenagem' && adotarPickingNaPrimeiraGuarda(banco, produtoId, String(r.destinoCodigo))) {
      r.observacao = [r.observacao, `${r.destinoCodigo} passou a ser o picking do produto (primeira guarda).`].filter(Boolean).join(' ')
    }
  }
}

/**
 * Produto ainda sem picking no galpão: a posição onde ele foi guardado pela primeira vez vira o
 * picking (um por galpão). Área do local e posição que já é picking de outro produto não servem.
 */
function adotarPickingNaPrimeiraGuarda(banco: Banco, produtoId: string, destino: string): boolean {
  const produto = colecao(banco, 'produtos').find((p) => p.id === produtoId)
  if (!produto) return false
  const galpaoDe = leitorDeGalpao(banco)
  const pickings = pickingsDoProduto(produto)
  if (pickings.some((c) => galpaoDe(c.endereco) === galpaoDe(destino))) return false
  const cadastro = colecao(banco, 'enderecosWms').find((a) => mesmoEndereco(a.codigoCompleto, destino))
  if (!cadastro || areasEspeciais(banco).has(normalizarCodigo(destino))) return false
  if (colecao(banco, 'produtos').some((p) => p.id !== produtoId && pickingsDoProduto(p).some((c) => mesmoEndereco(c.endereco, destino)))) return false
  const lista = Array.isArray(produto.enderecosEstoque) ? (produto.enderecosEstoque as Record<string, unknown>[]) : []
  produto.enderecosEstoque = [...lista, { endereco: String(cadastro.codigoCompleto), ordem: lista.length + 1, minimo: null, maximo: null }]
  return true
}

// ─── Rotas ───────────────────────────────────────────────────────────────────

export const chaveDoLugar = (produtoId: unknown, endereco: unknown) => `${produtoId}|${normalizarCodigo(endereco)}`

/** O que vale para todas as linhas, lido uma vez só (a lista tem milhares de produtos). */
export function contextoDasLinhas(banco: Banco) {
  const saldosDe = new Map<string, Registro[]>()
  for (const s of saldos(banco)) {
    const id = String(s.produtoId)
    const lista = saldosDe.get(id)
    if (lista) lista.push(s)
    else saldosDe.set(id, [s])
  }
  const reservado = new Map<string, number>()
  const reposicoes = new Map<string, number>()
  const contagens = new Map<string, number>()
  for (const r of colecao(banco, 'requisicoes')) {
    if (!r.produtoId || !REQ_ATIVAS.includes(String(r.status))) continue
    if (r.tipoOperacao === 'separacao' && r.origemCodigo) {
      const chave = chaveDoLugar(r.produtoId, r.origemCodigo)
      reservado.set(chave, (reservado.get(chave) ?? 0) + Math.max(0, (Number(r.quantidade) || 0) - (Number(r.baixaEndereco) || 0)))
    }
    if (r.tipoOperacao === 'reposicao' && r.destinoCodigo) reposicoes.set(chaveDoLugar(r.produtoId, r.destinoCodigo), Number(r.numero) || 0)
    if (r.tipoOperacao === 'inventario' && r.origemCodigo) contagens.set(chaveDoLugar(r.produtoId, r.origemCodigo), Number(r.numero) || 0)
  }
  return { saldosDe, reservado, reposicoes, contagens, areas: areasEspeciais(banco), foraDeUso: enderecosForaDeUso(banco), galpaoDe: leitorDeGalpao(banco), galpoes: galpoes(banco) }
}

export function linhaDoProduto(banco: Banco, p: Registro, contexto = contextoDasLinhas(banco)) {
  const produtoId = String(p.id)
  const config = pickingsDoProduto(p)
  // "Em trânsito" só aparece enquanto há mercadoria viajando.
  const todos = contexto.saldosDe.get(produtoId) ?? []
  const lancados = todos.filter((s) => !ehEmTransito(String(s.endereco)) || (Number(s.quantidade) || 0) > 0)
  const codigos = [...new Set([...config.map((c) => c.endereco.toUpperCase()), ...lancados.map((s) => String(s.endereco).toUpperCase())])].sort(compararEnderecos)
  const { areas, foraDeUso, galpaoDe } = contexto
  const enderecos = codigos.map((codigo) => {
    const c = config.find((x) => mesmoEndereco(x.endereco, codigo))
    const s = lancados.find((x) => mesmoEndereco(x.endereco, codigo))
    const area = ehEmTransito(codigo) ? ('transito' as const) : areas.get(normalizarCodigo(codigo)) ?? null
    return {
      endereco: codigo,
      /** Área do local (recebimento, expedição ou avaria), "transito" (entre galpões) ou null se é posição comum. */
      area,
      /** Galpão onde o endereço fica (id do local dono das áreas); null para "em trânsito". */
      galpaoId: galpaoDe(codigo),
      /** Posição bloqueada (ela ou algo acima dela): o que está nela não é vendido nem separado. */
      foraDeUso: foraDeUso.has(normalizarCodigo(codigo)),
      bloqueadoAteContagem: !!s?.bloqueadoAteContagem,
      /** Picking é o endereço do cadastro; pulmão é qualquer outra posição onde o produto está. */
      tipo: c ? ('picking' as const) : area ? null : ('pulmao' as const),
      minimo: c?.minimo ?? 0,
      maximo: c?.maximo ?? 0,
      quantidade: Number(s?.quantidade) || 0,
      reservado: arredQtd(contexto.reservado.get(chaveDoLugar(produtoId, codigo)) ?? 0),
      /** Já teve saldo lançado aqui (mesmo que hoje esteja zerado). */
      lancado: !!s,
      /** Nº da reposição e da contagem abertas para este endereço, se houver. */
      reposicaoAberta: contexto.reposicoes.get(chaveDoLugar(produtoId, codigo)) ?? null,
      contagemAberta: contexto.contagens.get(chaveDoLugar(produtoId, codigo)) ?? null,
    }
  })
  const fisico = Number(p.estoque) || 0
  const soma = (filtro: (e: (typeof enderecos)[number]) => boolean) => arredQtd(enderecos.filter(filtro).reduce((s, e) => s + e.quantidade, 0))
  const expedicao = soma((e) => e.area === 'expedicao')
  const emTransito = soma((e) => e.area === 'transito')
  const enderecado = soma((e) => e.area !== 'expedicao' && e.area !== 'transito')
  // O que conta para vender em cada galpão: posições e recebimento em uso (o reservado dos pedidos ainda não foi descontado).
  const lista = contexto.galpoes
  const porGalpao =
    lista.length > 1
      ? lista.map((g) => ({
          id: g.id,
          nome: nomeDoGalpao(banco, g.id),
          quantidade: soma((e) => e.galpaoId === g.id && !e.foraDeUso && (e.area === null || e.area === 'recebimento')),
        }))
      : []
  return {
    produtoId,
    produtoNome: String(p.nomeVenda ?? p.descricao ?? ''),
    sku: (p.sku as string) ?? null,
    unidade: String(p.unidade ?? 'UN'),
    estoque: fisico,
    controlaEndereco: todos.length > 0,
    enderecado,
    emExpedicao: expedicao,
    emTransito,
    /** "A endereçar": o que é do estoque e ainda não consta em lugar nenhum. Estoque = soma dos lugares + isto. */
    aEnderecar: arredQtd(fisico - enderecado - expedicao - emTransito),
    porGalpao,
    enderecos,
  }
}

export type LinhaSaldoProduto = ReturnType<typeof linhaDoProduto>

/** Filtros da tela Onde está. "Sem lugar" e "abaixo do mínimo" só valem para quem já tem saldo por endereço. */
const FILTROS_DA_LISTA = {
  abaixo: (l: LinhaSaldoProduto) => l.enderecos.some(pickingAbaixoDoMinimo),
  'sem-lugar': (l: LinhaSaldoProduto) => l.controlaEndereco && l.aEnderecar > 1e-9,
  contagem: (l: LinhaSaldoProduto) => l.enderecos.some((e) => e.contagemAberta != null),
  'sem-controle': (l: LinhaSaldoProduto) => !l.controlaEndereco && l.estoque > 1e-9,
} as const
export type FiltroOndeEsta = keyof typeof FILTROS_DA_LISTA

/** O que a tela Onde está mostra primeiro: o que espera uma ação de alguém. */
function paraResolver(banco: Banco) {
  const contexto = contextoDasLinhas(banco)
  let semLugar = 0
  let abaixoDoMinimo = 0
  for (const p of colecao(banco, 'produtos')) {
    if (p.controlaEstoque === false || p.ativo === false || !contexto.saldosDe.has(String(p.id))) continue
    const linha = linhaDoProduto(banco, p, contexto)
    if (FILTROS_DA_LISTA['sem-lugar'](linha)) semLugar++
    // Com a reposição já criada, falta só alguém executar: não é mais pendência daqui.
    abaixoDoMinimo += linha.enderecos.filter((e) => pickingAbaixoDoMinimo(e) && e.reposicaoAberta == null).length
  }
  return {
    semLugar,
    abaixoDoMinimo,
    contagensVencidas: planoCiclico(banco).filter((l) => l.vencido && !l.contagemAberta).length,
    porVez: parametrosCiclico(banco).porVez,
    decisoes: ajustesInventarioPendentes(banco).length + saidasAvariaPendentes(banco).length,
  }
}
export type ParaResolver = ReturnType<typeof paraResolver>

function enderecoValido(banco: Banco, produto: Registro, endereco: string): boolean {
  if (pickingsDoProduto(produto).some((c) => mesmoEndereco(c.endereco, endereco))) return true
  return colecao(banco, 'enderecosWms').some((a) => mesmoEndereco(a.codigoCompleto, endereco))
}

export function tratarEstoqueEnderecos(
  banco: Banco,
  metodo: string,
  segmentos: string[],
  params: URLSearchParams,
  corpo: Record<string, unknown>,
  usuario: Registro,
  acesso: { supervisor: boolean } = { supervisor: false }
): Resposta {
  const [, id] = segmentos
  if (id === 'ajustes-inventario') return tratarAjustesInventario(banco, metodo, segmentos[2], segmentos[3], corpo, usuario, acesso.supervisor)
  if (id === 'avaria') return tratarSaidasAvaria(banco, metodo, segmentos[2], segmentos[3], corpo, usuario, acesso.supervisor)
  if (metodo === 'POST' && id === 'encerrar-a-enderecar') return { corpo: { ajuste: encerrarAEnderecar(banco, corpo.produtoId, usuario) }, status: 201 }
  if (metodo === 'POST' && id === 'transferir') {
    const r = criarTransferencia(banco, { produtoId: corpo.produtoId, origem: corpo.origem, quantidade: corpo.quantidade, galpaoId: corpo.galpaoId }, usuario)
    return { corpo: { requisicao: { id: r.id, numero: r.numero, origemCodigo: r.origemCodigo, destinoCodigo: r.destinoCodigo, quantidade: r.quantidade } }, status: 201 }
  }
  if (metodo === 'GET' && !id) {
    const termo = normalizarCodigo(params.get('q') ?? '')
    const produtoId = params.get('produtoId')
    let produtos = colecao(banco, 'produtos').filter((p) => p.controlaEstoque !== false && p.ativo !== false)
    if (produtoId) produtos = produtos.filter((p) => p.id === produtoId)
    const contexto = contextoDasLinhas(banco)
    const barras = new Map(produtos.map((p) => [String(p.id), normalizarCodigo(p.codigoBarras ?? '')]))
    const achadas = produtos
      .map((p) => linhaDoProduto(banco, p, contexto))
      .filter(
        (l) =>
          !termo ||
          normalizarCodigo(l.produtoNome).includes(termo) ||
          normalizarCodigo(l.sku ?? '').includes(termo) ||
          barras.get(l.produtoId) === termo ||
          l.enderecos.some((e) => normalizarCodigo(e.endereco).includes(termo))
      )
      .sort((a, b) => a.produtoNome.localeCompare(b.produtoNome, 'pt-BR'))
    const filtro = FILTROS_DA_LISTA[params.get('filtro') as FiltroOndeEsta]
    const linhas = filtro ? achadas.filter(filtro) : achadas
    const limite = Math.max(0, Math.floor(Number(params.get('limite'))) || 0)
    const quantos = (chave: FiltroOndeEsta) => achadas.filter(FILTROS_DA_LISTA[chave]).length
    return {
      corpo: {
        linhas: limite ? linhas.slice(0, limite) : linhas,
        total: linhas.length,
        contagens: { todos: achadas.length, abaixo: quantos('abaixo'), 'sem-lugar': quantos('sem-lugar'), contagem: quantos('contagem'), 'sem-controle': quantos('sem-controle') },
        galpoes: contexto.galpoes.map((g) => ({ id: g.id, nome: nomeDoGalpao(banco, g.id) })),
        ...(produtoId ? { venda: saldosDoProduto(banco, produtoId) } : {}),
      },
    }
  }
  if (metodo === 'GET' && id === 'para-resolver') return { corpo: paraResolver(banco) }
  if (metodo === 'GET' && id === 'movimentos') {
    const produtoId = params.get('produtoId')
    const movimentos = colecao(banco, 'movimentosEndereco')
      .filter((m) => !produtoId || m.produtoId === produtoId)
      .sort((a, b) => String(b.em).localeCompare(String(a.em)))
      .slice(0, 200)
      .map((m) => ({ ...m, produtoNome: String(colecao(banco, 'produtos').find((p) => p.id === m.produtoId)?.nomeVenda ?? '') }))
    return { corpo: { movimentos } }
  }
  if (metodo === 'POST' && id === 'ajuste') {
    const produto = colecao(banco, 'produtos').find((p) => p.id === corpo.produtoId)
    if (!produto) throw new ErroEndereco('Escolha o produto.', 404)
    const endereco = String(corpo.endereco ?? '').trim().toUpperCase()
    if (!endereco) throw new ErroEndereco('Informe o endereço.')
    if (!enderecoValido(banco, produto, endereco)) {
      throw new ErroEndereco(`O endereço ${endereco} não existe em Estoque e endereços nem no cadastro do produto.`)
    }
    const quantidade = numeroRecebido(corpo.quantidade)
    if (!Number.isFinite(quantidade) || quantidade < 0) throw new ErroEndereco('Informe a quantidade contada (zero ou mais).')
    const motivo = String(corpo.motivo ?? '').trim()
    if (!motivo) throw new ErroEndereco('Informe o motivo do ajuste (ex.: inventário, guarda inicial).')
    const linha = linhaDoProduto(banco, produto)
    const atual = saldoNoEndereco(banco, String(produto.id), endereco)
    // Estoque = soma dos lugares: os lugares juntos nunca passam do estoque do produto.
    const depois = arredQtd(linha.enderecado + linha.emExpedicao + linha.emTransito - atual + quantidade)
    const limite = linha.estoque
    if (depois > limite + 1e-9) {
      throw new ErroEndereco(
        `Os lugares somariam ${depois} ${linha.unidade}, mais que o estoque do produto (${limite}). Confira a contagem ou dê entrada na nota antes.`,
        409
      )
    }
    definirSaldo(banco, String(produto.id), endereco, arredQtd(quantidade), motivo, usuario)
    const contado = saldos(banco).find((x) => x.produtoId === produto.id && mesmoEndereco(x.endereco, endereco))
    if (contado) contado.contadoEm = agora()
    talvezRepor(banco, String(produto.id), endereco)
    return { corpo: { linha: linhaDoProduto(banco, produto) } }
  }
  const operacao = tratarOperacoesWms(banco, metodo, id, params, corpo, usuario)
  if (operacao) return operacao
  throw new ErroEndereco('Rota de saldo por endereço não encontrada.', 404)
}
