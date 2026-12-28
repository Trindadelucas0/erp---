/**
 * Saldo por endereço (WMS) na API local.
 *
 * O estoque do produto (produto.estoque) continua sendo o total físico. Este módulo guarda
 * quanto dele está em cada endereço (coleção saldosEndereco) e o histórico (movimentosEndereco).
 * O que não está em nenhum endereço aparece como "sem endereço" (ex.: recebido e ainda não
 * guardado). Produto sem nenhum saldo por endereço funciona como antes: o endereço da
 * separação é o picking do cadastro, sem controle de quantidade.
 *
 *  - Picking: o endereço fixo do produto, no cadastro dele, com mínimo e máximo.
 *  - Pulmão: a reserva. Não tem cadastro: é qualquer outra posição onde o produto tem saldo.
 *  - Separação: aloca o pedido nos endereços com saldo livre (picking, depois pulmão na ordem
 *    do caminho e, em último caso, o recebimento) e baixa do endereço a cada leitura; o que
 *    foi separado fica "em expedição" até a saída do pedido.
 *  - Reposição: quando o picking fica abaixo do mínimo, cria a ordem de reposição do pulmão.
 *  - Guardar, mover e repor (requisições concluídas) somam no destino e tiram da origem.
 *  - Inventário: a diferença entre o contado e o saldo na hora da contagem corrige o endereço.
 *
 * Rotas:
 *   GET  /estoque-enderecos?q=&produtoId=        → { linhas }
 *   GET  /estoque-enderecos/movimentos?produtoId= → { movimentos }
 *   POST /estoque-enderecos/ajuste               → { produtoId, endereco, quantidade, motivo }
 *   GET  /estoque-enderecos/ajustes-inventario   → { pendentes, decididos, podeDecidir }
 *   POST /estoque-enderecos/ajustes-inventario/:id/aprovar   → ajusta o estoque total (perda/sobra)
 *   POST /estoque-enderecos/ajustes-inventario/:id/dispensar → { motivo } não ajusta o estoque
 */
import { arredQtd, compararEnderecos } from '@/lib/missoes-separacao'
import { normalizarCodigo } from '@/lib/logistica'
import { colecao, novoId, proximoNumero, type Banco, type Registro } from '@/lib/servidor/banco-json'
import { pedidosDaLogistica } from '@/lib/servidor/partes-pedido'
import { tratarOperacoesWms } from '@/lib/servidor/wms-operacoes'
import { areaForaDaVenda, areasEspeciais, comparadorDoCaminho, enderecosForaDeUso } from '@/lib/servidor/caminho-wms'
import { movimentar } from '@/lib/servidor/estoque'
import { numeroRecebido } from '@/lib/numero-brasileiro'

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

/** Separado e ainda não saiu (fora dos endereços, na área de expedição). */
export function emExpedicao(banco: Banco, produtoId: string): number {
  const pedidos = pedidosDaLogistica(banco)
  let total = 0
  for (const r of colecao(banco, 'requisicoes')) {
    if (r.tipoOperacao !== 'separacao' || r.produtoId !== produtoId || !(Number(r.baixaEndereco) > 0)) continue
    if (r.status === 'cancelada') continue
    const pedido = pedidos.find((p) => p.id === r.pedidoVendaId)
    if (pedido?.saidaEstoque) continue
    total += Number(r.baixaEndereco) || 0
  }
  return arredQtd(total)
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

/**
 * De onde separar `quantidade` do produto: endereços com saldo livre, picking antes de pulmão,
 * na ordem do caminho, e só então o que ainda está no recebimento. O que não couber vai sem
 * endereço (endereco null) ou, para produto sem controle por endereço, no picking do cadastro.
 * `encomenda`: a mercadoria pode ter ido do recebimento direto para a expedição, e sai de lá primeiro.
 */
export function alocarSeparacao(banco: Banco, produto: Registro | undefined, quantidade: number, encomenda = false): { endereco: string | null; quantidade: number; semSaldo: boolean }[] {
  const pickings = pickingsDoProduto(produto)
  if (!produto || !controlaEndereco(banco, String(produto.id))) {
    return [{ endereco: pickings[0]?.endereco ?? null, quantidade, semSaldo: false }]
  }
  const produtoId = String(produto.id)
  const noCaminho = comparadorDoCaminho(banco)
  const areas = areasEspeciais(banco)
  const foraDeUso = enderecosForaDeUso(banco)
  // Ordem de preferência: expedição (só encomenda que foi direto para lá), picking, pulmão e recebimento.
  // Avaria e expedição comum não são lugar de separar.
  const preferencia = (endereco: string): number | null => {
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
  const pulmoes = saldosDoProdutoPorEndereco(banco, produtoId)
    .filter((s) => !mesmoEndereco(s.endereco, picking.endereco) && !s.bloqueadoAteContagem && !areas.has(normalizarCodigo(s.endereco)) && !foraDeUso.has(normalizarCodigo(s.endereco)))
    .map((s) => ({ endereco: String(s.endereco), livre: arredQtd((Number(s.quantidade) || 0) - reservadoNoEndereco(banco, produtoId, String(s.endereco))) }))
    .filter((s) => s.livre > 0)
    .sort((a, b) => noCaminho(a.endereco, b.endereco))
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

/** Varre todos os pickings com mínimo e cria as reposições que faltam. Devolve as criadas. */
export function reporPorDemanda(banco: Banco): Registro[] {
  const criadas: Registro[] = []
  for (const produto of colecao(banco, 'produtos')) {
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
      origemCodigo: null,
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

/** Diferenças de inventário esperando o supervisor (também alimenta o sino de pendências). */
export function ajustesInventarioPendentes(banco: Banco): AjusteInventario[] {
  return ajustesInventario(banco).filter((a) => a.status === 'pendente')
}

function tratarAjustesInventario(banco: Banco, metodo: string, ajusteId: string | undefined, acao: string | undefined, corpo: Record<string, unknown>, usuario: Registro, supervisor: boolean): Resposta {
  if (metodo === 'GET' && !ajusteId) {
    const todos = ajustesInventario(banco)
    const comSemEndereco = (a: AjusteInventario) => {
      const p = colecao(banco, 'produtos').find((x) => x.id === a.produtoId)
      const linha = p ? linhaDoProduto(banco, p) : null
      return { ...a, estoque: linha?.estoque ?? 0, semEndereco: linha?.semEndereco ?? 0 }
    }
    return {
      corpo: {
        pendentes: todos.filter((a) => a.status === 'pendente').map(comSemEndereco),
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
    if (acao === 'dispensar' && !motivo) throw new ErroEndereco('Informe por que o estoque não será ajustado (ex.: a mercadoria estava sem endereço).')
    if (acao === 'aprovar') {
      const produto = colecao(banco, 'produtos').find((p) => p.id === a.produtoId)
      if (!produto) throw new ErroEndereco('O produto desta contagem não existe mais.', 404)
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
        motivo: `${a.diferenca < 0 ? 'Perda' : 'Sobra'} no inventário do endereço ${a.endereco} (requisição nº ${a.requisicoes.join(', nº ')})${motivo ? `: ${motivo}` : ''}`,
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
 * Produto ainda sem picking: a posição onde ele foi guardado pela primeira vez vira o picking.
 * Área do local e posição que já é picking de outro produto não servem.
 */
function adotarPickingNaPrimeiraGuarda(banco: Banco, produtoId: string, destino: string): boolean {
  const produto = colecao(banco, 'produtos').find((p) => p.id === produtoId)
  if (!produto || pickingsDoProduto(produto).length) return false
  const cadastro = colecao(banco, 'enderecosWms').find((a) => mesmoEndereco(a.codigoCompleto, destino))
  if (!cadastro || areasEspeciais(banco).has(normalizarCodigo(destino))) return false
  if (colecao(banco, 'produtos').some((p) => p.id !== produtoId && pickingsDoProduto(p).some((c) => mesmoEndereco(c.endereco, destino)))) return false
  produto.enderecosEstoque = [{ endereco: String(cadastro.codigoCompleto), ordem: 1, minimo: null, maximo: null }]
  return true
}

// ─── Rotas ───────────────────────────────────────────────────────────────────

export function linhaDoProduto(banco: Banco, p: Registro) {
  const produtoId = String(p.id)
  const config = pickingsDoProduto(p)
  const lancados = saldosDoProdutoPorEndereco(banco, produtoId)
  const codigos = [...new Set([...config.map((c) => c.endereco.toUpperCase()), ...lancados.map((s) => String(s.endereco).toUpperCase())])].sort(compararEnderecos)
  const areas = areasEspeciais(banco)
  const foraDeUso = enderecosForaDeUso(banco)
  const enderecos = codigos.map((codigo) => {
    const c = config.find((x) => mesmoEndereco(x.endereco, codigo))
    const s = lancados.find((x) => mesmoEndereco(x.endereco, codigo))
    return {
      endereco: codigo,
      /** Área do local (recebimento, expedição ou avaria) ou null se é posição comum. */
      area: areas.get(normalizarCodigo(codigo)) ?? null,
      /** Posição bloqueada (ela ou algo acima dela): o que está nela não é vendido nem separado. */
      foraDeUso: foraDeUso.has(normalizarCodigo(codigo)),
      bloqueadoAteContagem: !!s?.bloqueadoAteContagem,
      /** Picking é o endereço do cadastro; pulmão é qualquer outra posição onde o produto está. */
      tipo: c ? ('picking' as const) : areas.has(normalizarCodigo(codigo)) ? null : ('pulmao' as const),
      minimo: c?.minimo ?? 0,
      maximo: c?.maximo ?? 0,
      quantidade: saldoNoEndereco(banco, produtoId, codigo),
      reservado: reservadoNoEndereco(banco, produtoId, codigo),
    }
  })
  const fisico = Number(p.estoque) || 0
  const enderecado = arredQtd(enderecos.reduce((s, e) => s + e.quantidade, 0))
  const expedicao = emExpedicao(banco, produtoId)
  return {
    produtoId,
    produtoNome: String(p.nomeVenda ?? p.descricao ?? ''),
    sku: (p.sku as string) ?? null,
    unidade: String(p.unidade ?? 'UN'),
    estoque: fisico,
    controlaEndereco: lancados.length > 0,
    enderecado,
    emExpedicao: expedicao,
    semEndereco: arredQtd(fisico - enderecado - expedicao),
    enderecos,
  }
}

export type LinhaSaldoProduto = ReturnType<typeof linhaDoProduto>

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
  if (metodo === 'GET' && !id) {
    const termo = normalizarCodigo(params.get('q') ?? '')
    const produtoId = params.get('produtoId')
    let produtos = colecao(banco, 'produtos').filter((p) => p.controlaEstoque !== false && p.ativo !== false)
    if (produtoId) produtos = produtos.filter((p) => p.id === produtoId)
    const linhas = produtos
      .map((p) => linhaDoProduto(banco, p))
      .filter(
        (l) =>
          !termo ||
          normalizarCodigo(l.produtoNome).includes(termo) ||
          normalizarCodigo(l.sku ?? '').includes(termo) ||
          l.enderecos.some((e) => normalizarCodigo(e.endereco).includes(termo))
      )
      .sort((a, b) => a.produtoNome.localeCompare(b.produtoNome, 'pt-BR'))
    return { corpo: { linhas } }
  }
  if (metodo === 'GET' && id === 'movimentos') {
    const produtoId = params.get('produtoId')
    const movimentos = colecao(banco, 'movimentosEndereco')
      .filter((m) => !produtoId || m.produtoId === produtoId)
      .sort((a, b) => String(b.em).localeCompare(String(a.em)))
      .slice(0, 200)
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
    const depois = arredQtd(linha.enderecado - atual + quantidade)
    const limite = arredQtd(linha.estoque - linha.emExpedicao)
    if (depois > limite + 1e-9) {
      throw new ErroEndereco(
        `Os endereços somariam ${depois} ${linha.unidade}, mais que o estoque físico disponível (${limite}). Confira a contagem ou dê entrada na nota antes.`,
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
