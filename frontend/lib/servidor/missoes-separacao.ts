/**
 * Missões de separação na API local (convocação ativa). Ver lib/missoes-separacao.ts.
 *
 * Rotas do operador (tela Minha missão):
 *   GET  /missoes-separacao/minha?disponivel=1        → minha missão, fila, meu dia (marca presença)
 *   POST /missoes-separacao/disponibilidade           → { disponivel }
 *   POST /missoes-separacao/:id/{aceitar|recusar|pausar|retomar|bipar|desfazer|falta|concluir}
 * Conferência (outra pessoa, às cegas):
 *   GET  /missoes-separacao/conferencias              → separações aguardando conferência
 *   GET  /missoes-separacao/:id/conferencia           → itens a conferir (sem o esperado)
 *   POST /missoes-separacao/:id/{conferencia-iniciar|conferencia-bipar|conferencia-finalizar|conferencia-recontar}
 * Supervisor (tela Indicadores da separação):
 *   POST /missoes-separacao/:id/{devolver|passar|resolver-falta|liberar-conferencia}
 *   GET  /missoes-separacao/indicadores?de=&ate=      → por operador, equipe, missões abertas, faltas, alertas
 *   GET  /missoes-separacao/metas | PUT (supervisor)  → metas de tempo, prioridade, lote e conferência
 */
import {
  BLOQUEIO_APOS_RECUSA_MS,
  LETRAS_LOTE,
  METAS_PADRAO,
  MISSAO_ATIVA,
  MISSAO_COM_OPERADOR,
  PRESENCA_VALIDA_MS,
  arredQtd,
  calcularIndicadores,
  metaDaMissaoSeg,
  prioridadeEfetiva,
  tempoLiquidoSeg,
  precisaConferir,
  validarMetas,
  type ConferenciaMissao,
  type MetasSeparacao,
  type MissaoRegistro,
  type PedidoDaMissao,
  type StatusMissao,
} from '@/lib/missoes-separacao'
import { confereEndereco, estaNoTurno, hojeLocal, lerCodigoProduto, modalidadeDoPedido, normalizarCodigo } from '@/lib/logistica'
import { LEITURAS_LEMBRADAS, LEITURAS_NA_TELA, codigosAceitosDoProduto } from '@/lib/missao-offline'
import { colecao, novoId, proximoNumero, type Banco, type Registro } from '@/lib/servidor/banco-json'
import { acharPedidoDaLogistica, pedidosDaLogistica } from '@/lib/servidor/partes-pedido'
import { comparadorDoCaminho, galpaoDoEndereco, lugaresDaExpedicao, trabalhaNosEnderecos } from '@/lib/servidor/caminho-wms'
import {
  ErroLogistica,
  type LeituraSeparacao,
  aoConcluirSeparacao,
  biparRequisicao,
  criarOrdensDoItem,
  eventoRequisicao,
  situacaoDosColaboradores,
} from '@/lib/servidor/logistica'
import { ATIVIDADES_DO_COLETOR } from '@/lib/funcoes-logistica'
import { atenderInterrupcao, convocarEquipe, interrupcaoPendenteDe, proximaTarefaDoDeposito } from '@/lib/servidor/convocacao'
import { contagemConvocadaPara } from '@/lib/servidor/entrada-notas'
import { bloquearAteContagem, criarInventarioEndereco, enderecoControlado, levarParaExpedicao, levarParaVaga, moverSaldo } from '@/lib/servidor/estoque-enderecos'
import { itensQueSaem } from '@/lib/servidor/estoque'
import { parametrosLogisticaDe } from '@/lib/servidor/parametros-logistica'
import { minhaTarefaLivre } from '@/lib/servidor/tarefas-livres'
import { numeroRecebido } from '@/lib/numero-brasileiro'

type Resposta = { corpo: unknown; status?: number }

const REQ_ATIVAS = ['pendente', 'disponivel', 'atribuida', 'em_execucao', 'pausada']
const CONFERENCIA_ABERTA = ['pendente', 'em_andamento', 'divergente']

// ─── Presença no coletor (memória do servidor) ───────────────────────────────

const presenca: Map<string, number> = ((globalThis as { __presencaSeparacao?: Map<string, number> }).__presencaSeparacao ??= new Map())
/** Último contato do coletor de cada pessoa (mesmo depois de sair da presença). */
const sinais: Map<string, number> = ((globalThis as { __sinaisSeparacao?: Map<string, number> }).__sinaisSeparacao ??= new Map())

/** Quem tocou em "Ficar indisponível", com quantas batidas de ponto tinha: bater o ponto de novo desfaz. */
const indisponiveis: Map<string, number> = ((globalThis as { __indisponiveisSeparacao?: Map<string, number> }).__indisponiveisSeparacao ??= new Map())

function batidasDeHoje(banco: Banco, pessoaId: string, agora = new Date()): string[] {
  const hoje = hojeLocal(agora)
  const registro = colecao(banco, 'registrosPonto').find((r) => r.data === hoje && r.funcionarioId === pessoaId)
  return Array.isArray(registro?.batidas) ? (registro.batidas as string[]) : []
}

export function ficouIndisponivel(banco: Banco, pessoaId: string): boolean {
  const batidas = indisponiveis.get(pessoaId)
  return batidas != null && batidas === batidasDeHoje(banco, pessoaId).length
}

/**
 * A pessoa entra na chamada? Quem tocou em "Ficar disponível", ou (conforme o parâmetro) quem bateu o
 * ponto e está com o sistema aberto: aí o sistema chama sem ela pedir.
 */
export function entraNaChamada(banco: Banco, pessoaId: string, agora = new Date()): boolean {
  if (estaPresente(pessoaId, agora.getTime())) return true
  if (parametrosLogisticaDe(banco).entradaNaChamada !== 'ponto' || !temSinalRecente(pessoaId, agora.getTime())) return false
  return estaNoTurno(batidasDeHoje(banco, pessoaId, agora)) && !ficouIndisponivel(banco, pessoaId)
}

export function marcarPresenca(pessoaId: string, agora = Date.now()) {
  indisponiveis.delete(pessoaId)
  presenca.set(pessoaId, agora)
  sinais.set(pessoaId, agora)
}

export function tirarPresenca(pessoaId: string) {
  presenca.delete(pessoaId)
}

/** O coletor falou com o servidor (qualquer consulta da tela Minha missão). */
export function marcarSinal(pessoaId: string, agora = Date.now()) {
  sinais.set(pessoaId, agora)
}

export function ultimoSinal(pessoaId: string): number | null {
  return sinais.get(pessoaId) ?? null
}

/** O aparelho da pessoa falou com o servidor há pouco (em qualquer tela, não só na Minha missão). */
export function temSinalRecente(pessoaId: string, agora = Date.now()): boolean {
  const visto = sinais.get(pessoaId)
  return visto != null && agora - visto <= PRESENCA_VALIDA_MS
}

export function estaPresente(pessoaId: string, agora = Date.now()): boolean {
  const visto = presenca.get(pessoaId)
  return visto != null && agora - visto <= PRESENCA_VALIDA_MS
}

// ─── Metas ───────────────────────────────────────────────────────────────────

export function metasDe(banco: Banco): MetasSeparacao {
  const gravadas = (banco.metasSeparacao ?? {}) as Partial<MetasSeparacao>
  const r = validarMetas(gravadas)
  return 'metas' in r ? r.metas : { ...METAS_PADRAO }
}

/** Metas como vão para a tela: o custo da hora só aparece para o supervisor. */
function metasParaTela(banco: Banco, supervisor: boolean): MetasSeparacao {
  const metas = metasDe(banco)
  return supervisor ? metas : { ...metas, custoHoraSeparacao: 0 }
}

// ─── Missões ─────────────────────────────────────────────────────────────────

const missoes = (banco: Banco) => colecao(banco, 'missoesSeparacao') as unknown as MissaoRegistro[]
const agoraIso = (agora: Date) => agora.toISOString()

function requisicoesDa(banco: Banco, m: MissaoRegistro): Registro[] {
  const todas = colecao(banco, 'requisicoes')
  return m.requisicaoIds.map((id) => todas.find((r) => r.id === id)).filter((r): r is Registro => !!r)
}

/** Pedidos da missão (lote ou um só). */
export function pedidosDa(m: MissaoRegistro): PedidoDaMissao[] {
  if (m.pedidos?.length) return m.pedidos
  return [{ id: m.pedidoVendaId, numero: m.pedidoVendaNumero, clienteNome: m.clienteNome, letra: 'A' }]
}

/**
 * Valor bruto do que a missão separou: quantidade separada × preço de tabela do item no pedido
 * (antes do desconto, sem frete). Cada missão conta só a sua parte do pedido. Devolve null quando
 * nenhum item tem preço conhecido (pedido apagado, por exemplo).
 */
export function valorBrutoDaMissao(banco: Banco, m: MissaoRegistro): number | null {
  const pedidos = pedidosDaLogistica(banco)
  let total = 0
  let achou = false
  for (const r of requisicoesDa(banco, m)) {
    if (r.status === 'cancelada') continue
    const itens = (pedidos.find((p) => p.id === r.pedidoVendaId)?.itens as Record<string, unknown>[] | undefined) ?? []
    const item = itens.find((i) => (r.produtoId && i.produtoId === r.produtoId) || (r.produtoSku && i.codigo === r.produtoSku))
    const preco = Number(item?.precoUnitario)
    if (!item || !Number.isFinite(preco)) continue
    achou = true
    total += (Number(r.qtdExecutada) || 0) * preco
  }
  return achou ? Math.round(total * 100) / 100 : null
}

/** Itens que ainda contam (não cancelados), na ordem do caminho. */
function itensDa(banco: Banco, m: MissaoRegistro): Registro[] {
  const noCaminho = comparadorDoCaminho(banco)
  return requisicoesDa(banco, m)
    .filter((r) => r.status !== 'cancelada')
    .sort((a, b) => noCaminho(a.origemCodigo as string, b.origemCodigo as string) || (Number(a.numero) || 0) - (Number(b.numero) || 0))
}

/** Item resolvido para a missão: tudo bipado, ou marcado em falta, ou já concluído. */
const itemCompleto = (r: Registro) =>
  r.status === 'falta' ||
  r.status === 'concluida' ||
  ((Number(r.qtdExecutada) || 0) >= (Number(r.quantidade) || 0) - 1e-9 && (!r.origemCodigo || !!r.conferidoOrigemEm))

export function missaoDaRequisicao(banco: Banco, r: Registro): MissaoRegistro | undefined {
  return r.missaoId ? missoes(banco).find((m) => m.id === r.missaoId) : undefined
}

/** Ordem desbloqueada: volta para a missão, com a situação e o responsável dela (missão encerrada: ganha outra). */
export function devolverItemAMissao(banco: Banco, r: Registro, usuario: Registro) {
  const m = missaoDaRequisicao(banco, r)
  const aberta = m && MISSAO_ATIVA.includes(m.status) ? m : undefined
  if (m && !aberta) m.requisicaoIds = m.requisicaoIds.filter((id) => id !== r.id)
  if (!aberta) {
    r.missaoId = null
    r.missaoNumero = null
  }
  r.responsavelId = aberta?.responsavelId ?? null
  r.responsavelNome = aberta?.responsavelNome ?? null
  const andando = aberta?.status === 'em_execucao' || aberta?.status === 'pausada'
  if (andando) r.iniciadoEm = r.iniciadoEm ?? new Date().toISOString()
  eventoRequisicao(r, 'desbloquear', andando ? String(aberta.status) : aberta?.responsavelId ? 'atribuida' : 'disponivel', usuario)
}

/**
 * A separação do pedido terminou na missão, mas ainda não pode liberar o pedido (conferência
 * pendente ou divergente)? Devolve o aviso em texto ou ''.
 */
export function separacaoTravadaNaMissao(banco: Banco, pedidoId: string): string {
  for (const m of missoes(banco)) {
    if (m.status !== 'concluida' || !m.conferencia || !CONFERENCIA_ABERTA.includes(m.conferencia.status)) continue
    if (!pedidosDa(m).some((p) => p.id === pedidoId)) continue
    return m.conferencia.status === 'divergente'
      ? `A conferência da missão nº ${m.numero} encontrou divergência: recontar ou o supervisor liberar.`
      : `O pedido aguarda a conferência da missão nº ${m.numero}.`
  }
  return ''
}

function novaMissao(banco: Banco, reqs: Registro[], agora: Date): MissaoRegistro {
  const lista = missoes(banco)
  const primeira = reqs[0]
  // Ordem antiga já em andamento com alguém: a missão nasce com essa pessoa.
  const andando = reqs.find((r) => ['em_execucao', 'pausada'].includes(String(r.status)) && r.responsavelId)
  return {
    id: novoId(),
    numero: proximoNumero(banco, 'missoesSeparacao', lista as unknown as Registro[]),
    status: andando ? (reqs.every((r) => r.status === 'pausada') ? 'pausada' : 'em_execucao') : 'aguardando',
    pedidoVendaId: (primeira.pedidoVendaId as string) ?? null,
    pedidoVendaNumero: (primeira.pedidoVendaNumero as number) ?? null,
    clienteNome: (primeira.clienteNome as string) ?? null,
    modalidade: (primeira.modalidade as string) ?? null,
    prioridade: Math.min(...reqs.map((r) => Number(r.prioridade) || 3)),
    pedidos: [
      { id: (primeira.pedidoVendaId as string) ?? null, numero: (primeira.pedidoVendaNumero as number) ?? null, clienteNome: (primeira.clienteNome as string) ?? null, letra: 'A' },
    ],
    requisicaoIds: reqs.map((r) => String(r.id)),
    responsavelId: andando ? String(andando.responsavelId) : null,
    responsavelNome: andando ? String(andando.responsavelNome ?? '') : null,
    convocadaEm: andando ? String(andando.iniciadoEm ?? andando.createdAt) : null,
    prazoAceiteEm: null,
    aceitaEm: andando ? String(andando.iniciadoEm ?? agoraIso(agora)) : null,
    concluidaEm: null,
    pausas: [],
    recusas: [],
    erros: [],
    leiturasCertas: 0,
    leiturasProduto: 0,
    leiturasDigitadas: 0,
    faltas: [],
    reatribuicoes: [],
    naFilaDesde: agoraIso(agora),
    createdAt: String(reqs.map((r) => String(r.createdAt ?? '')).sort()[0] || agoraIso(agora)),
    updatedAt: agoraIso(agora),
  }
}

/** Cria a missão de cada pedido com separação ativa que ainda não tem (pedidos novos e antigos). */
export function garantirMissoes(banco: Banco, agora = new Date()): number {
  const soltas = colecao(banco, 'requisicoes').filter(
    (r) => r.tipoOperacao === 'separacao' && !r.missaoId && REQ_ATIVAS.includes(String(r.status))
  )
  if (!soltas.length) return 0
  const grupos = new Map<string, Registro[]>()
  for (const r of soltas) {
    const chave = String(r.pedidoVendaId ?? r.id)
    grupos.set(chave, [...(grupos.get(chave) ?? []), r])
  }
  const lista = missoes(banco)
  for (const reqs of grupos.values()) {
    const m = novaMissao(banco, reqs, agora)
    const andando = !!m.responsavelId
    for (const r of reqs) {
      r.missaoId = m.id
      r.missaoNumero = m.numero
      // Atribuída no modelo antigo, sem começar: volta para a fila e vai pela convocação.
      if (!andando && r.responsavelId) {
        r.responsavelId = null
        r.responsavelNome = null
        eventoRequisicao(r, 'missao', 'disponivel', null, `Agrupada na missão nº ${m.numero}.`)
      }
    }
    lista.push(m)
  }
  return grupos.size
}

/** Missão sem itens válidos (todos cancelados) é encerrada. */
function sincronizar(banco: Banco, m: MissaoRegistro, agora: Date) {
  if (!MISSAO_ATIVA.includes(m.status)) return
  if (!itensDa(banco, m).length) {
    m.status = 'cancelada'
    m.canceladaEm = agoraIso(agora)
    m.updatedAt = m.canceladaEm
  }
}

/** Itens que voltam para a fila com a missão (o já bipado fica guardado). */
function soltarItens(banco: Banco, m: MissaoRegistro, acao: string, usuario: Registro | null, motivo: string) {
  for (const r of itensDa(banco, m)) {
    if (!['pendente', 'disponivel', 'atribuida', 'em_execucao', 'pausada'].includes(String(r.status))) continue
    r.responsavelId = null
    r.responsavelNome = null
    r.pausadoEm = null
    eventoRequisicao(r, acao, 'disponivel', usuario, motivo)
  }
}

function devolverAFila(banco: Banco, m: MissaoRegistro, motivo: string, automatica: boolean, agora: Date, usuario: Registro | null) {
  if (m.responsavelId) {
    m.recusas.push({ pessoaId: m.responsavelId, pessoaNome: m.responsavelNome ?? '', motivo, em: agoraIso(agora), automatica })
  }
  soltarItens(banco, m, automatica ? 'convocacao_expirada' : 'recusar', usuario, motivo)
  m.status = 'aguardando'
  m.ultimaSoma = null
  m.responsavelId = null
  m.responsavelNome = null
  m.convocadaEm = null
  m.prazoAceiteEm = null
  m.updatedAt = agoraIso(agora)
}

function convocar(banco: Banco, m: MissaoRegistro, pessoa: { id: string; nome: string }, agora: Date) {
  m.status = 'convocada'
  m.responsavelId = pessoa.id
  m.responsavelNome = pessoa.nome
  m.convocadaEm = agoraIso(agora)
  m.prazoAceiteEm = new Date(agora.getTime() + parametrosLogisticaDe(banco).prazoAceitarSeg * 1000).toISOString()
  m.updatedAt = m.convocadaEm
  for (const r of itensDa(banco, m)) {
    if (!['pendente', 'disponivel', 'atribuida'].includes(String(r.status))) continue
    r.responsavelId = pessoa.id
    r.responsavelNome = pessoa.nome
    eventoRequisicao(r, 'convocar', 'atribuida', null, `Missão nº ${m.numero} convocada para ${pessoa.nome} (disponível no coletor).`)
  }
}

const naFilaDesde = (m: MissaoRegistro) => String(m.naFilaDesde ?? m.createdAt)

/** Missão pequena e sem nada começado: pode entrar num lote. */
function cabeNoLote(banco: Banco, m: MissaoRegistro, metas: MetasSeparacao): boolean {
  return (
    m.status === 'aguardando' &&
    !m.aceitaEm &&
    pedidosDa(m).length === 1 &&
    !(m.faltas ?? []).length &&
    itensDa(banco, m).length <= metas.loteMaxItens &&
    itensDa(banco, m).every((r) => !(Number(r.qtdExecutada) > 0) && !r.conferidoOrigemEm)
  )
}

/** Junta outras missões pequenas da fila nesta (separação em lote: uma caixa por pedido). */
function formarLote(banco: Banco, m: MissaoRegistro, fila: MissaoRegistro[], absorvidas: Set<string>, pessoaId: string, metas: MetasSeparacao, agora: Date) {
  if (metas.loteMaxPedidos <= 1 || !cabeNoLote(banco, m, metas)) return
  const lista = missoes(banco)
  m.pedidos = pedidosDa(m).map((p) => ({ ...p }))
  for (const outra of fila) {
    if (m.pedidos.length >= Math.min(metas.loteMaxPedidos, LETRAS_LOTE.length)) break
    if (outra.id === m.id || absorvidas.has(outra.id) || !cabeNoLote(banco, outra, metas)) continue
    // Cada galpão separa e expede o seu: o lote não mistura galpões nem leva a pessoa a um local que não é dela.
    if (galpaoDaMissao(banco, outra) !== galpaoDaMissao(banco, m) || !trabalhaNosEnderecos(banco, pessoaId, enderecosDaMissao(banco, outra))) continue
    if (outra.recusas.some((r) => r.pessoaId === pessoaId && agora.getTime() - new Date(r.em).getTime() < BLOQUEIO_APOS_RECUSA_MS)) continue
    const letra = LETRAS_LOTE[m.pedidos.length]
    const [p] = pedidosDa(outra)
    m.pedidos.push({ ...p, letra })
    for (const r of requisicoesDa(banco, outra)) {
      r.missaoId = m.id
      r.missaoNumero = m.numero
      eventoRequisicao(r, 'lote', String(r.status), null, `Separação em lote: missão nº ${m.numero}, caixa ${letra}.`)
    }
    m.requisicaoIds.push(...outra.requisicaoIds)
    m.prioridade = Math.min(m.prioridade, outra.prioridade)
    absorvidas.add(outra.id)
    const i = lista.findIndex((x) => x.id === outra.id)
    if (i >= 0) lista.splice(i, 1)
  }
}

// ─── O que o motor da convocação usa (lib/servidor/convocacao.ts) ─────────────

/** Arruma as missões antes de convocar: cria as que faltam, encerra as vazias e expira os aceites. */
export function manterMissoes(banco: Banco, agora = new Date()) {
  garantirMissoes(banco, agora)
  for (const m of missoes(banco)) {
    sincronizar(banco, m, agora)
    if (m.status === 'convocada' && m.prazoAceiteEm && new Date(m.prazoAceiteEm).getTime() <= agora.getTime()) {
      devolverAFila(banco, m, 'Não aceitou dentro do prazo.', true, agora, null)
    }
  }
}

export const missaoNaFilaDesde = (m: MissaoRegistro) => naFilaDesde(m)

/** A pessoa recusou esta missão há pouco: ela não volta para a mesma pessoa agora. */
export function recusouHaPouco(m: MissaoRegistro, pessoaId: string, agora: Date): boolean {
  return m.recusas.some((r) => r.pessoaId === pessoaId && agora.getTime() - new Date(r.em).getTime() < BLOQUEIO_APOS_RECUSA_MS)
}

function aceitar(banco: Banco, m: MissaoRegistro, usuario: Registro | null, iso: string) {
  m.status = 'em_execucao'
  m.aceitaEm = iso
  for (const r of itensDa(banco, m)) {
    if (!['pendente', 'disponivel', 'atribuida'].includes(String(r.status))) continue
    r.iniciadoEm = r.iniciadoEm ?? iso
    eventoRequisicao(r, 'iniciar', 'em_execucao', usuario, `Missão nº ${m.numero} aceita.`)
  }
}

/**
 * Entrega a missão da fila à pessoa (juntando pedidos pequenos em lote, se a meta permitir).
 * `aceitaNaHora`: a pessoa já confirmou no coletor (interrupção), então a missão começa aceita.
 */
export function entregarMissao(
  banco: Banco,
  m: MissaoRegistro,
  pessoa: { id: string; nome: string },
  fila: MissaoRegistro[],
  absorvidas: Set<string>,
  agora: Date,
  aceitaNaHora = false
) {
  formarLote(banco, m, fila, absorvidas, pessoa.id, metasDe(banco), agora)
  convocar(banco, m, pessoa, agora)
  if (aceitaNaHora) aceitar(banco, m, null, agoraIso(agora))
}

/** Pausa feita pelo sistema (interrupção por tarefa crítica): a missão continua da pessoa. */
export function pausarMissaoPeloSistema(banco: Banco, m: MissaoRegistro, motivo: string, interrupcaoId: string, agora: Date) {
  const iso = agoraIso(agora)
  m.status = 'pausada'
  m.interrompidaPor = interrupcaoId
  m.pausas.push({ inicio: iso, fim: null, motivo, observacao: 'Pausa pedida pelo sistema.' })
  m.updatedAt = iso
  for (const r of itensDa(banco, m)) {
    if (r.status !== 'em_execucao') continue
    r.pausadoEm = iso
    eventoRequisicao(r, 'pausar', 'pausada', null, motivo)
  }
}

/** A missão convocada e ainda não aceita volta à fila sem contar como recusa da pessoa. */
export function devolverMissaoSemRecusa(banco: Banco, m: MissaoRegistro, motivo: string, agora: Date) {
  soltarItens(banco, m, 'convocacao_expirada', null, motivo)
  m.status = 'aguardando'
  m.responsavelId = null
  m.responsavelNome = null
  m.convocadaEm = null
  m.prazoAceiteEm = null
  m.updatedAt = agoraIso(agora)
}

// ─── Visão da missão para o coletor e para o painel ──────────────────────────

export function missaoParaTela(banco: Banco, m: MissaoRegistro, agora = new Date()) {
  const metas = metasDe(banco)
  const itens = itensDa(banco, m)
  const produtos = colecao(banco, 'produtos')
  const pedidos = pedidosDa(m)
  const linhas = itens.map((r) => {
    const produto = produtos.find((p) => p.id === r.produtoId)
    const pedido = pedidos.find((p) => p.id === r.pedidoVendaId) ?? pedidos[0]
    const caixas = ((produto?.embalagensMaster as { codigoBarras?: unknown; quantidade?: unknown }[] | undefined) ?? [])
      .filter((e) => e?.codigoBarras && Number(e.quantidade) > 0)
      .map((e) => Number(e.quantidade))
    return {
      requisicaoId: String(r.id),
      numero: Number(r.numero) || 0,
      produtoNome: String(r.produtoNome ?? produto?.nomeVenda ?? 'Produto'),
      // Separação às cegas: o código de barras não vai para a tela do coletor.
      produtoSku: (r.produtoSku as string) ?? null,
      /** Miniatura da foto do cadastro: ajuda a não pegar o produto parecido. */
      fotoUrl: (produto?.urlFotoMiniatura as string | null | undefined) ?? null,
      unidade: String(produto?.unidade ?? 'UN'),
      caixas,
      // Impressões dos códigos aceitos: o coletor confere a leitura sem a rede (lib/missao-offline).
      codigos: codigosAceitosDoProduto(m.id, produto),
      endereco: (r.origemCodigo as string) ?? null,
      enderecoConferido: !!r.conferidoOrigemEm,
      semSaldoNoEndereco: !!r.semSaldoNoEndereco,
      quantidade: Number(r.quantidade) || 0,
      separada: Number(r.qtdExecutada) || 0,
      completo: itemCompleto(r),
      emFalta: r.status === 'falta',
      pedidoNumero: pedido?.numero ?? null,
      letra: pedido?.letra ?? 'A',
    }
  })
  const unidades = arredQtd(linhas.reduce((s, l) => s + l.quantidade, 0))
  const metaSeg = metaDaMissaoSeg(metas, linhas.length, unidades)
  const pausaAberta = m.pausas.find((p) => !p.fim) ?? null
  const sinal = m.responsavelId ? ultimoSinal(m.responsavelId) : null
  return {
    id: m.id,
    numero: m.numero,
    status: m.status,
    /** Mistura das impressões dos códigos (ver `codigos` em cada item). */
    sal: m.id,
    /** Leituras já recebidas (as mais recentes): o coletor não soma de novo as que ainda tem na fila. */
    leiturasRecebidas: (m.leiturasRecebidas ?? []).slice(-LEITURAS_NA_TELA).map((l) => l.id),
    /** Leitura de produto que ainda dá para desfazer (só a última, com a missão em execução). */
    desfazer: m.status === 'em_execucao' && m.ultimaSoma ? { requisicaoId: m.ultimaSoma.requisicaoId, soma: m.ultimaSoma.soma } : null,
    pedidoVendaNumero: m.pedidoVendaNumero,
    clienteNome: m.clienteNome,
    pedidos,
    modalidade: m.modalidade,
    prioridade: m.prioridade,
    prioridadeEfetiva: m.status === 'aguardando' ? prioridadeEfetiva(m.prioridade, naFilaDesde(m), metas.envelhecimentoMin, agora) : m.prioridade,
    naFilaDesde: m.status === 'aguardando' ? naFilaDesde(m) : null,
    responsavelId: m.responsavelId,
    responsavelNome: m.responsavelNome,
    semSinalSeg: sinal != null && MISSAO_COM_OPERADOR.includes(m.status) ? Math.max(0, Math.round((agora.getTime() - sinal) / 1000)) : null,
    convocadaEm: m.convocadaEm,
    prazoAceiteEm: m.prazoAceiteEm,
    aceitaEm: m.aceitaEm,
    concluidaEm: m.concluidaEm,
    pausas: m.pausas,
    pausaAberta,
    metaSeg,
    tempoLiquidoSeg: tempoLiquidoSeg(m, agora),
    itens: linhas,
    itemAtualId: linhas.find((l) => !l.completo)?.requisicaoId ?? null,
    totalItens: linhas.length,
    itensCompletos: linhas.filter((l) => l.completo).length,
    itensEmFalta: linhas.filter((l) => l.emFalta).length,
    unidades,
    unidadesSeparadas: arredQtd(linhas.reduce((s, l) => s + Math.min(l.separada, l.quantidade), 0)),
    erros: m.erros.length,
    leiturasCertas: m.leiturasCertas,
    faltas: m.faltas ?? [],
    reatribuicoes: m.reatribuicoes ?? [],
    volumes: m.volumes ?? null,
    areaExpedicao: m.areaExpedicao ?? null,
    conferencia: m.conferencia ? { status: m.conferencia.status, conferenteNome: m.conferencia.conferenteNome, divergencias: m.conferencia.divergencias } : null,
    agora: agoraIso(agora),
  }
}

export type MissaoTela = ReturnType<typeof missaoParaTela>

// ─── Ações do operador ───────────────────────────────────────────────────────

function acharMissao(banco: Banco, id: string): MissaoRegistro {
  const m = missoes(banco).find((x) => x.id === id)
  if (!m) throw new ErroLogistica('Missão não encontrada.', 404)
  return m
}

function exigirDono(m: MissaoRegistro, usuario: Registro) {
  if (m.responsavelId !== usuario.id) {
    throw new ErroLogistica(`Esta missão está com ${m.responsavelNome ?? 'outra pessoa'}.`, 403)
  }
}

/** A missão da pessoa: a que está andando vem antes da pausada (uma interrupção deixa as duas). */
function minhaMissao(banco: Banco, usuarioId: string) {
  const minhas = missoes(banco).filter((m) => m.responsavelId === usuarioId && MISSAO_COM_OPERADOR.includes(m.status))
  return minhas.find((m) => m.status !== 'pausada') ?? minhas[0]
}

function texto(v: unknown) {
  return String(v ?? '').trim()
}

function tipoDoErro(mensagem: string): 'endereco' | 'produto' | 'quantidade' | null {
  if (mensagem.startsWith('ENDEREÇO INCORRETO')) return 'endereco'
  if (mensagem.startsWith('PRODUTO INCORRETO')) return 'produto'
  if (mensagem.startsWith('QUANTIDADE A MAIS')) return 'quantidade'
  return null
}

/** Uma requisição de cada pedido da missão (para liberar cada pedido). */
function umaPorPedido(itens: Registro[]): Registro[] {
  const vistos = new Set<string>()
  return itens.filter((r) => {
    const chave = String(r.pedidoVendaId ?? r.id)
    if (vistos.has(chave)) return false
    vistos.add(chave)
    return true
  })
}

function avisarFaltaNoPedido(banco: Banco, pedidoId: unknown) {
  const pedido = acharPedidoDaLogistica(banco, pedidoId)
  if (!pedido) return
  const faltas = colecao(banco, 'requisicoes').filter((r) => r.tipoOperacao === 'separacao' && r.pedidoVendaId === pedidoId && r.status === 'falta')
  pedido.avisoLogistica = faltas.length
    ? `Falta na separação: ${faltas.map((r) => `${r.produtoNome} (${arredQtd((Number(r.quantidade) || 0) - (Number(r.qtdExecutada) || 0))})`).join(', ')}. Aguardando o supervisor.`
    : null
  pedido.updatedAt = new Date().toISOString()
}

/** Volumes por pedido: número (um pedido) ou { pedidoId: número } (lote). */
function lerVolumes(m: MissaoRegistro, valor: unknown): Record<string, number> {
  const pedidos = pedidosDa(m)
  const bruto = typeof valor === 'object' && valor ? (valor as Record<string, unknown>) : { [String(pedidos[0].id)]: valor }
  const r: Record<string, number> = {}
  for (const p of pedidos) {
    const v = Number(bruto[String(p.id)])
    if (!Number.isInteger(v) || v < 1 || v > 999) {
      throw new ErroLogistica(pedidos.length > 1 ? `Informe os volumes da caixa ${p.letra} (pedido nº ${p.numero}): de 1 a 999.` : 'Informe quantos volumes ficaram (de 1 a 999).')
    }
    r[String(p.id)] = v
  }
  return r
}

/** Endereços de onde a missão separa (para saber em que locais a pessoa vai trabalhar). */
export function enderecosDaMissao(banco: Banco, m: MissaoRegistro): unknown[] {
  return itensDa(banco, m).map((r) => r.origemCodigo)
}

/** Galpão de onde a missão sai: o do pedido (ou da parte dele) ou, sem ele, o do primeiro endereço de onde separa. */
function galpaoDaMissao(banco: Banco, m: MissaoRegistro): string | null {
  for (const p of pedidosDa(m)) {
    const pedido = acharPedidoDaLogistica(banco, p.id)
    if (pedido?.galpaoId) return String(pedido.galpaoId)
  }
  for (const codigo of enderecosDaMissao(banco, m)) {
    const galpao = galpaoDoEndereco(banco, codigo)
    if (galpao) return galpao
  }
  return null
}

/**
 * Onde a separação pronta ficou: a etiqueta da expedição do galpão da missão (a área ou uma vaga
 * dela, de Endereços). Sem nenhum local cadastrado, o campo é texto livre e opcional.
 */
function lerArea(banco: Banco, m: MissaoRegistro, valor: unknown): string | null {
  const area = normalizarCodigo(valor).slice(0, 30)
  const lugares = lugaresDaExpedicao(banco, galpaoDaMissao(banco, m))
  if (!lugares.length) return area || null
  if (!area) throw new ErroLogistica(`Bipe a etiqueta da expedição onde deixou a separação (${lugares.join(', ')}).`)
  const certa = lugares.find((a) => confereEndereco(area, a))
  if (!certa) throw new ErroLogistica(`ÁREA INCORRETA: "${area}" não é da expedição deste galpão. Use: ${lugares.join(', ')}.`, 409)
  return certa
}

/** Começou a conferir e largou: outra pessoa pode assumir, do zero. */
const CONFERENCIA_PARADA_MS = 30 * 60_000
export function conferenciaParada(m: MissaoRegistro, agora: Date): boolean {
  const c = m.conferencia
  return m.status === 'concluida' && c?.status === 'em_andamento' && agora.getTime() - new Date(String(c.atualizadaEm ?? c.iniciadaEm)).getTime() > CONFERENCIA_PARADA_MS
}

function novaConferencia(): ConferenciaMissao {
  return { status: 'pendente', conferenteId: null, conferenteNome: null, iniciadaEm: null, finalizadaEm: null, contado: {}, divergencias: [], liberacao: null }
}

function liberarPedidos(banco: Banco, m: MissaoRegistro, usuario: Registro) {
  for (const r of umaPorPedido(itensDa(banco, m))) aoConcluirSeparacao(banco, r, usuario)
}

function acaoDaMissao(banco: Banco, m: MissaoRegistro, acao: string, corpo: Record<string, unknown>, usuario: Registro, agora: Date): Resposta {
  const iso = agoraIso(agora)
  switch (acao) {
    case 'aceitar': {
      exigirDono(m, usuario)
      if (m.status !== 'convocada') throw new ErroLogistica('Esta missão não está aguardando o seu aceite.', 409)
      aceitar(banco, m, usuario, iso)
      break
    }
    case 'recusar': {
      exigirDono(m, usuario)
      if (m.status !== 'convocada') throw new ErroLogistica('Só recusa a missão antes de aceitar.', 409)
      const motivo = texto(corpo.motivo)
      if (!motivo) throw new ErroLogistica('Escolha o motivo da recusa.')
      devolverAFila(banco, m, motivo, false, agora, usuario)
      convocarEquipe(banco, agora)
      return { corpo: { missao: null, recusada: true } }
    }
    case 'pausar': {
      exigirDono(m, usuario)
      if (m.status !== 'em_execucao') throw new ErroLogistica('Só pausa a missão em execução.', 409)
      const motivo = texto(corpo.motivo)
      if (!motivo) throw new ErroLogistica('Escolha o motivo da pausa.')
      m.status = 'pausada'
      m.pausas.push({ inicio: iso, fim: null, motivo, observacao: texto(corpo.observacao) || null })
      for (const r of itensDa(banco, m)) {
        if (r.status !== 'em_execucao') continue
        r.pausadoEm = iso
        eventoRequisicao(r, 'pausar', 'pausada', usuario, motivo)
      }
      break
    }
    case 'retomar': {
      exigirDono(m, usuario)
      if (m.status !== 'pausada') throw new ErroLogistica('Só retoma a missão pausada.', 409)
      if (missoes(banco).some((x) => x.id !== m.id && x.responsavelId === m.responsavelId && (x.status === 'em_execucao' || x.status === 'convocada'))) {
        throw new ErroLogistica('Termine a missão crítica antes de retomar esta.', 409)
      }
      m.status = 'em_execucao'
      m.interrompidaPor = null
      const aberta = m.pausas.find((p) => !p.fim)
      if (aberta) aberta.fim = iso
      for (const r of itensDa(banco, m)) {
        if (r.status !== 'pausada') continue
        r.pausadoEm = null
        eventoRequisicao(r, 'retomar', 'em_execucao', usuario)
      }
      break
    }
    case 'bipar': {
      exigirDono(m, usuario)
      // Reenvio do coletor (a resposta se perdeu na rede): devolve o que já foi decidido, sem somar de novo.
      const leituraId = texto(corpo.leituraId).slice(0, 64)
      const jaRecebida = leituraId ? (m.leiturasRecebidas ?? []).find((l) => l.id === leituraId) : undefined
      if (jaRecebida) {
        const missao = missaoParaTela(banco, m, agora)
        return jaRecebida.mensagem
          ? { corpo: { mensagem: jaRecebida.mensagem, missao, repetida: true }, status: 409 }
          : { corpo: { missao, leitura: jaRecebida.leitura, repetida: true } }
      }
      const lembrar = (dados: { leitura?: LeituraSeparacao; mensagem?: string }) => {
        if (!leituraId) return
        m.leiturasRecebidas = [...(m.leiturasRecebidas ?? []), { id: leituraId, em: iso, ...dados }].slice(-LEITURAS_LEMBRADAS)
      }
      if (m.status !== 'em_execucao') throw new ErroLogistica(m.status === 'pausada' ? 'Missão pausada: retome para continuar.' : 'Aceite a missão antes de bipar.', 409)
      const valor = texto(corpo.valor)
      if (!valor) throw new ErroLogistica('Bipe ou digite um código.')
      const itens = itensDa(banco, m)
      const pedido = texto(corpo.requisicaoId)
      const alvo = (pedido && itens.find((r) => r.id === pedido && !itemCompleto(r))) || itens.find((r) => !itemCompleto(r))
      if (!alvo) throw new ErroLogistica('Todos os itens já foram separados. Conclua a missão.', 409)
      try {
        const baixaAntes = Number(alvo.baixaEndereco) || 0
        const leitura = biparRequisicao(banco, alvo, valor, usuario, corpo.quantidade)
        m.leiturasCertas = (Number(m.leiturasCertas) || 0) + 1
        if (leitura.tipo === 'produto') {
          m.ultimaSoma = { requisicaoId: String(alvo.id), soma: leitura.soma, em: iso, baixou: (Number(alvo.baixaEndereco) || 0) > baixaAntes }
          m.leiturasProduto = (Number(m.leiturasProduto) || 0) + 1
          if (corpo.digitado === true) m.leiturasDigitadas = (Number(m.leiturasDigitadas) || 0) + 1
        }
        m.updatedAt = iso
        lembrar({ leitura })
        return { corpo: { missao: missaoParaTela(banco, m, agora), leitura } }
      } catch (e) {
        if (!(e instanceof ErroLogistica)) throw e
        const tipo = tipoDoErro(e.message)
        if (!tipo) throw e
        // O erro de leitura fica gravado (indicador de precisão): responde sem desfazer.
        m.erros.push({ em: iso, tipo, valor, requisicaoId: String(alvo.id) })
        m.updatedAt = iso
        lembrar({ mensagem: e.message })
        return { corpo: { mensagem: e.message, missao: missaoParaTela(banco, m, agora) }, status: 409 }
      }
    }
    case 'desfazer': {
      // Desfaz a última leitura de produto: a unidade volta para o endereço e sai da conta do item.
      exigirDono(m, usuario)
      if (m.status !== 'em_execucao') throw new ErroLogistica('Só desfaz a leitura com a missão em execução.', 409)
      const ultima = m.ultimaSoma
      const r = ultima ? itensDa(banco, m).find((x) => x.id === ultima.requisicaoId) : undefined
      if (!ultima || !r) throw new ErroLogistica('Não há leitura para desfazer.', 409)
      const feita = Number(r.qtdExecutada) || 0
      if (r.status !== 'em_execucao' || feita < ultima.soma - 1e-9) throw new ErroLogistica('Esta leitura não pode mais ser desfeita.', 409)
      r.qtdExecutada = arredQtd(feita - ultima.soma)
      r.updatedAt = iso
      if (ultima.baixou && r.produtoId && r.origemCodigo) {
        moverSaldo(banco, String(r.produtoId), String(r.origemCodigo), ultima.soma, `Leitura desfeita na separação (ordem nº ${r.numero})`, usuario, String(r.id))
        levarParaExpedicao(banco, r, -ultima.soma, usuario)
      }
      eventoRequisicao(r, 'desfazer-leitura', 'em_execucao', usuario, `Leitura de ${ultima.soma} desfeita pelo operador.`)
      m.ultimaSoma = null
      m.estornos = (Number(m.estornos) || 0) + 1
      break
    }
    case 'falta': {
      exigirDono(m, usuario)
      if (m.status !== 'em_execucao') throw new ErroLogistica('Retome a missão para informar a falta.', 409)
      m.ultimaSoma = null
      const motivo = texto(corpo.motivo)
      if (!motivo) throw new ErroLogistica('Escolha o motivo da falta.')
      const r = itensDa(banco, m).find((x) => x.id === texto(corpo.requisicaoId))
      if (!r) throw new ErroLogistica('Item não encontrado nesta missão.', 404)
      if (itemCompleto(r)) throw new ErroLogistica('Este item já está completo.', 409)
      const separada = Number(r.qtdExecutada) || 0
      const pedida = Number(r.quantidade) || 0
      r.qtdFalta = arredQtd(pedida - separada)
      eventoRequisicao(r, 'falta', 'falta', usuario, `${motivo} — faltaram ${r.qtdFalta} de ${pedida}.`)
      let inventarioId: string | null = null
      if (r.origemCodigo && r.produtoId) {
        if (enderecoControlado(banco, String(r.produtoId), String(r.origemCodigo))) bloquearAteContagem(banco, String(r.produtoId), String(r.origemCodigo))
        inventarioId = String(
          criarInventarioEndereco(banco, String(r.produtoId), String(r.origemCodigo), `Contagem por falta na separação (missão nº ${m.numero}, ${motivo}).`).id
        )
      }
      m.faltas = [
        ...(m.faltas ?? []),
        {
          requisicaoId: String(r.id),
          produtoNome: String(r.produtoNome ?? ''),
          endereco: (r.origemCodigo as string) ?? null,
          pedida,
          separada,
          motivo,
          em: iso,
          pessoaNome: String(usuario.nome ?? ''),
          inventarioRequisicaoId: inventarioId,
          resolucao: null,
        },
      ]
      avisarFaltaNoPedido(banco, r.pedidoVendaId)
      break
    }
    case 'concluir': {
      exigirDono(m, usuario)
      if (m.status !== 'em_execucao') throw new ErroLogistica('Só conclui a missão em execução.', 409)
      const metas = metasDe(banco)
      const itens = itensDa(banco, m)
      const faltando = itens.filter((r) => !itemCompleto(r))
      if (faltando.length) {
        throw new ErroLogistica(`Faltam ${faltando.length} item(ns) para separar: ${faltando.map((r) => r.produtoNome).join(', ')}.`, 409)
      }
      const volumes = lerVolumes(m, corpo.volumes)
      const area = lerArea(banco, m, corpo.areaExpedicao)
      // A mercadoria separada passa a constar no lugar bipado (a área ou a vaga).
      if (area && lugaresDaExpedicao(banco).includes(area)) levarParaVaga(banco, itens, area, usuario)
      m.ultimaSoma = null
      for (const r of itens) {
        if (r.status === 'concluida' || r.status === 'falta') continue
        r.concluidoEm = iso
        eventoRequisicao(r, 'concluir', 'concluida', usuario, `Missão nº ${m.numero} concluída.`)
      }
      const unidades = arredQtd(itens.reduce((s, r) => s + (Number(r.qtdExecutada) || 0), 0))
      m.status = 'concluida'
      m.concluidaEm = iso
      m.itens = itens.filter((r) => r.status !== 'falta' || Number(r.qtdExecutada) > 0).length
      m.unidades = unidades
      m.metaSeg = metaDaMissaoSeg(metas, m.itens, unidades)
      m.tempoLiquidoSeg = tempoLiquidoSeg(m, agora)
      m.valorBruto = valorBrutoDaMissao(banco, m)
      // Missão trocada de mãos não entra no "% no prazo" (a meta é da missão inteira).
      m.noPrazo = m.tempoLiquidoSeg != null && !(m.reatribuicoes ?? []).length ? m.tempoLiquidoSeg <= m.metaSeg : null
      m.volumes = Object.values(volumes).reduce((s, v) => s + v, 0)
      m.areaExpedicao = area
      m.updatedAt = iso
      for (const p of pedidosDa(m)) {
        const pedido = acharPedidoDaLogistica(banco, p.id)
        if (!pedido) continue
        pedido.separacao = {
          ...((pedido.separacao as Record<string, unknown> | undefined) ?? {}),
          missaoNumero: m.numero,
          volumes: volumes[String(p.id)],
          areaExpedicao: area,
          caixa: pedidosDa(m).length > 1 ? p.letra : null,
        }
      }
      const daMissao = pedidosDa(m).flatMap((p) => acharPedidoDaLogistica(banco, p.id) ?? [])
      if (precisaConferir(metas, daMissao.map((p) => ({ entrega: modalidadeDoPedido(p.prazoEntrega) === 'entregar', total: Number(p.total) || 0 })))) m.conferencia = novaConferencia()
      else liberarPedidos(banco, m, usuario)
      const resumo = missaoParaTela(banco, m, agora)
      convocarEquipe(banco, agora)
      return { corpo: { missao: null, concluida: resumo } }
    }
    default:
      throw new ErroLogistica('Ação da missão não suportada.', 400)
  }
  m.updatedAt = iso
  return { corpo: { missao: missaoParaTela(banco, m, agora) } }
}

// ─── Supervisor ──────────────────────────────────────────────────────────────

function operadorDaSeparacao(banco: Banco, pessoaId: string) {
  return situacaoDosColaboradores(banco, 'separacao').find((c) => c.id === pessoaId)
}

/** Tira a missão de quem está com ela; o que já foi bipado fica e o tempo dele é guardado. */
function tirarDoOperador(banco: Banco, m: MissaoRegistro, para: string | null, motivo: string, usuario: Registro, agora: Date) {
  const iso = agoraIso(agora)
  const aberta = m.pausas.find((p) => !p.fim)
  if (aberta) aberta.fim = iso
  // tempoLiquidoSeg já inclui o tempo anterior: guarda o total até agora.
  m.tempoAnteriorSeg = tempoLiquidoSeg(m, agora) ?? (Number(m.tempoAnteriorSeg) || 0)
  m.reatribuicoes = [...(m.reatribuicoes ?? []), { de: m.responsavelNome, para, motivo, por: String(usuario.nome ?? ''), em: iso }]
  soltarItens(banco, m, 'devolver', usuario, `Supervisor: ${motivo}`)
  m.status = 'aguardando'
  // O "Desfazer" é da leitura de quem saiu: quem recebe a missão não pode apagá-la.
  m.ultimaSoma = null
  m.responsavelId = null
  m.responsavelNome = null
  m.convocadaEm = null
  m.prazoAceiteEm = null
  m.aceitaEm = null
  m.pausas = []
  m.naFilaDesde = iso
  m.updatedAt = iso
}

function acaoDoSupervisor(banco: Banco, m: MissaoRegistro, acao: string, corpo: Record<string, unknown>, usuario: Registro, agora: Date): Resposta {
  const iso = agoraIso(agora)
  const motivo = texto(corpo.motivo)
  switch (acao) {
    case 'devolver': {
      if (!MISSAO_COM_OPERADOR.includes(m.status)) throw new ErroLogistica('Só devolve à fila a missão que está com alguém.', 409)
      if (!motivo) throw new ErroLogistica('Informe o motivo (ex.: operador saiu do turno, coletor quebrou).')
      tirarDoOperador(banco, m, null, motivo, usuario, agora)
      convocarEquipe(banco, agora)
      break
    }
    case 'passar': {
      if (!MISSAO_ATIVA.includes(m.status)) throw new ErroLogistica('Só passa missão aberta.', 409)
      if (!motivo) throw new ErroLogistica('Informe o motivo da troca.')
      const pessoa = operadorDaSeparacao(banco, texto(corpo.pessoaId))
      if (!pessoa) throw new ErroLogistica('Escolha um operador com a função Separação de pedidos e acesso ao sistema.', 404)
      if (pessoa.id === m.responsavelId) throw new ErroLogistica('A missão já está com essa pessoa.', 409)
      if (minhaMissao(banco, pessoa.id)) throw new ErroLogistica(`${pessoa.nome} já está com outra missão.`, 409)
      if (MISSAO_COM_OPERADOR.includes(m.status)) tirarDoOperador(banco, m, pessoa.nome, motivo, usuario, agora)
      else m.reatribuicoes = [...(m.reatribuicoes ?? []), { de: null, para: pessoa.nome, motivo, por: String(usuario.nome ?? ''), em: iso }]
      convocar(banco, m, pessoa, agora)
      break
    }
    case 'resolver-falta': {
      const falta = (m.faltas ?? []).find((f) => f.requisicaoId === texto(corpo.requisicaoId) && !f.resolucao)
      if (!falta) throw new ErroLogistica('Falta não encontrada ou já resolvida.', 404)
      const r = colecao(banco, 'requisicoes').find((x) => x.id === falta.requisicaoId)
      if (!r || r.status !== 'falta') throw new ErroLogistica('Este item não está mais em falta.', 409)
      const pedido = acharPedidoDaLogistica(banco, r.pedidoVendaId)
      const tipo = texto(corpo.tipo)
      if (tipo === 'separar_de_novo') {
        if (!pedido) throw new ErroLogistica('Pedido do item não encontrado.', 404)
        const restante = arredQtd((Number(r.quantidade) || 0) - (Number(r.qtdExecutada) || 0))
        const produto = colecao(banco, 'produtos').find((p) => p.id === r.produtoId)
        r.qtdReseparada = restante
        eventoRequisicao(r, 'resolver_falta', 'concluida', usuario, `Faltante (${restante}) vai numa nova separação.`)
        criarOrdensDoItem(banco, pedido, { descricao: r.produtoNome, codigo: r.produtoSku }, produto, restante, usuario, `Reseparação da falta da missão nº ${m.numero}.`)
      } else if (tipo === 'liberar_com_separado') {
        if (pedido) {
          // Só libera com menos se a venda foi reduzida (devolução do item que faltou).
          const precisa = itensQueSaem(banco, pedido)
            .filter((i) => i.produtoId === r.produtoId || (!!r.produtoSku && i.codigo === r.produtoSku))
            .reduce((s, i) => s + (Number(i.quantidade) || 0), 0)
          const coberto = colecao(banco, 'requisicoes')
            .filter((x) => x.tipoOperacao === 'separacao' && x.pedidoVendaId === pedido.id && x.produtoId === r.produtoId && x.status !== 'cancelada')
            .reduce((s, x) => s + (REQ_ATIVAS.includes(String(x.status)) ? Number(x.quantidade) || 0 : Number(x.qtdExecutada) || 0), 0)
          if (coberto + 1e-9 < precisa) {
            throw new ErroLogistica(
              `O pedido ainda vende ${arredQtd(precisa)} de ${r.produtoNome} e foram separadas ${arredQtd(coberto)}. Registre a devolução do que faltou (Vendas › Devolução de vendas) ou mande separar de novo.`,
              409
            )
          }
        }
        eventoRequisicao(r, 'resolver_falta', 'concluida', usuario, 'Liberado com o que foi separado (venda ajustada).')
        r.liberadaComFalta = true
      } else {
        throw new ErroLogistica('Escolha: separar de novo ou liberar com o separado.')
      }
      falta.resolucao = { tipo: tipo as 'separar_de_novo' | 'liberar_com_separado', por: String(usuario.nome ?? ''), em: iso, observacao: texto(corpo.observacao) || null }
      avisarFaltaNoPedido(banco, r.pedidoVendaId)
      if (m.status === 'concluida' && (!m.conferencia || !CONFERENCIA_ABERTA.includes(m.conferencia.status))) aoConcluirSeparacao(banco, r, usuario)
      convocarEquipe(banco, agora)
      break
    }
    case 'liberar-conferencia': {
      const c = m.conferencia
      if (!c || c.status !== 'divergente') throw new ErroLogistica('Só libera conferência com divergência.', 409)
      if (!motivo) throw new ErroLogistica('Informe o motivo para liberar com divergência.')
      c.status = 'liberada_com_divergencia'
      c.liberacao = { por: String(usuario.nome ?? ''), motivo, em: iso }
      liberarPedidos(banco, m, usuario)
      break
    }
    default:
      throw new ErroLogistica('Ação de supervisor não suportada.', 400)
  }
  m.updatedAt = iso
  return { corpo: { missao: missaoParaTela(banco, m, agora) } }
}

// ─── Conferência às cegas ────────────────────────────────────────────────────

/** Produtos da missão e quanto foi separado de cada um (o esperado não vai para o conferente). */
function separadoPorProduto(banco: Banco, m: MissaoRegistro) {
  const mapa = new Map<string, { produtoId: string; produtoNome: string; produtoSku: string | null; unidade: string; separado: number }>()
  const produtos = colecao(banco, 'produtos')
  for (const r of itensDa(banco, m)) {
    if (!r.produtoId) continue
    const id = String(r.produtoId)
    const p = produtos.find((x) => x.id === id)
    const atual = mapa.get(id) ?? { produtoId: id, produtoNome: String(r.produtoNome ?? p?.nomeVenda ?? ''), produtoSku: (r.produtoSku as string) ?? null, unidade: String(p?.unidade ?? 'UN'), separado: 0 }
    atual.separado = arredQtd(atual.separado + (Number(r.qtdExecutada) || 0))
    mapa.set(id, atual)
  }
  return [...mapa.values()].filter((x) => x.separado > 0)
}

function conferenciaParaTela(banco: Banco, m: MissaoRegistro) {
  const c = m.conferencia ?? novaConferencia()
  const revelar = c.status !== 'pendente' && c.status !== 'em_andamento'
  return {
    id: m.id,
    numero: m.numero,
    pedidos: pedidosDa(m),
    separadorNome: m.responsavelNome,
    concluidaEm: m.concluidaEm,
    volumes: m.volumes ?? null,
    areaExpedicao: m.areaExpedicao ?? null,
    status: c.status,
    conferenteNome: c.conferenteNome,
    itens: separadoPorProduto(banco, m).map((x) => ({
      produtoId: x.produtoId,
      produtoNome: x.produtoNome,
      produtoSku: x.produtoSku,
      unidade: x.unidade,
      contado: c.contado[x.produtoId] ?? 0,
      // Às cegas: o separado só aparece depois de finalizar (para ver a divergência).
      separado: revelar ? x.separado : null,
    })),
    divergencias: c.divergencias,
    liberacao: c.liberacao,
    conferidaPorQuemSeparou: c.conferidaPorQuemSeparou ?? null,
  }
}

export type ConferenciaTela = ReturnType<typeof conferenciaParaTela>

/**
 * Quem separou só confere a própria separação quando é a única pessoa do depósito trabalhando no
 * dia: ninguém mais da equipe bateu ponto hoje. Sem ponto de ninguém no dia, vale o tamanho da
 * equipe (uma pessoa só cadastrada com função de depósito).
 */
export function unicaPessoaTrabalhandoHoje(banco: Banco, usuarioId: string): boolean {
  const hoje = hojeLocal()
  const outros = situacaoDosColaboradores(banco, ATIVIDADES_DO_COLETOR).filter((p) => p.id !== usuarioId)
  if (!outros.length) return true
  const comBatida = new Set(
    colecao(banco, 'registrosPonto')
      .filter((r) => r.data === hoje && Array.isArray(r.batidas) && (r.batidas as unknown[]).length > 0)
      .map((r) => String(r.funcionarioId))
  )
  // Ninguém bateu ponto hoje: o ponto não está em uso e não dá para afirmar que os outros faltaram.
  if (!comBatida.size) return false
  return !outros.some((p) => comBatida.has(p.id))
}

const MOTIVO_CONFERE_SOZINHO = 'Única pessoa do depósito trabalhando no dia'

/** Barra quem separou, a não ser que esteja sozinho no dia. Devolve true quando liberou por isso. */
function exigirOutroConferente(banco: Banco, m: MissaoRegistro, usuario: Registro): boolean {
  if (m.responsavelId !== usuario.id) return false
  if (unicaPessoaTrabalhandoHoje(banco, String(usuario.id))) return true
  throw new ErroLogistica(
    'Quem separou não confere a própria separação. Chame outra pessoa. (Só é liberado quando você é a única pessoa do depósito trabalhando no dia.)',
    403
  )
}

function acaoDaConferencia(banco: Banco, m: MissaoRegistro, acao: string, corpo: Record<string, unknown>, usuario: Registro, agora: Date): Resposta {
  const iso = agoraIso(agora)
  const c = m.conferencia
  if (m.status !== 'concluida' || !c) throw new ErroLogistica('Esta missão não está aguardando conferência.', 409)
  const souConferente = c.conferenteId === usuario.id
  switch (acao) {
    case 'conferencia-iniciar': {
      if (exigirOutroConferente(banco, m, usuario)) c.conferidaPorQuemSeparou = { motivo: MOTIVO_CONFERE_SOZINHO, em: iso }
      const assumiu = c.status === 'em_andamento' && !souConferente && conferenciaParada(m, agora)
      if (assumiu) Object.assign(c, { contado: {}, iniciadaEm: iso })
      else if (c.status === 'em_andamento' && !souConferente) throw new ErroLogistica(`${c.conferenteNome} já está conferindo.`, 409)
      if (!['pendente', 'em_andamento'].includes(c.status)) throw new ErroLogistica('Use "Recontar" para conferir de novo.', 409)
      c.status = 'em_andamento'
      c.conferenteId = String(usuario.id)
      c.conferenteNome = String(usuario.nome ?? '')
      c.iniciadaEm = c.iniciadaEm ?? iso
      c.atualizadaEm = iso
      break
    }
    case 'conferencia-bipar': {
      if (c.status !== 'em_andamento' || !souConferente) throw new ErroLogistica('Inicie a conferência antes de bipar.', 409)
      const valor = texto(corpo.valor)
      if (!valor) throw new ErroLogistica('Bipe ou digite um código.')
      const produtos = colecao(banco, 'produtos')
      const candidatos = separadoPorProduto(banco, m)
      let achado: { produtoId: string; fator: number } | null = null
      for (const x of candidatos) {
        const leitura = lerCodigoProduto(valor, produtos.find((p) => p.id === x.produtoId))
        if (leitura) {
          achado = { produtoId: x.produtoId, fator: leitura.fator }
          break
        }
      }
      if (!achado) throw new ErroLogistica(`PRODUTO FORA DA SEPARAÇÃO: o código "${valor}" não é de nenhum item desta missão. Separe à parte e avise o supervisor.`, 409)
      let vezes = 1
      if (corpo.quantidade != null && texto(corpo.quantidade) !== '') {
        vezes = numeroRecebido(corpo.quantidade)
        if (!Number.isFinite(vezes) || vezes <= 0) throw new ErroLogistica('Quantidade da leitura inválida.')
      }
      c.contado = { ...c.contado, [achado.produtoId]: arredQtd((c.contado[achado.produtoId] ?? 0) + achado.fator * vezes) }
      c.atualizadaEm = iso
      break
    }
    case 'conferencia-finalizar': {
      if (c.status !== 'em_andamento' || !souConferente) throw new ErroLogistica('Só quem está conferindo finaliza.', 409)
      c.divergencias = separadoPorProduto(banco, m)
        .map((x) => ({ produtoId: x.produtoId, produtoNome: x.produtoNome, separado: x.separado, conferido: c.contado[x.produtoId] ?? 0 }))
        .filter((d) => Math.abs(d.separado - d.conferido) > 1e-9)
      c.finalizadaEm = iso
      if (c.divergencias.length) {
        c.status = 'divergente'
      } else {
        c.status = 'aprovada'
        liberarPedidos(banco, m, usuario)
      }
      break
    }
    case 'conferencia-recontar': {
      if (c.status !== 'divergente' && !(c.status === 'em_andamento' && souConferente)) throw new ErroLogistica('Só reconta conferência divergente ou a sua em andamento.', 409)
      if (exigirOutroConferente(banco, m, usuario)) c.conferidaPorQuemSeparou = { motivo: MOTIVO_CONFERE_SOZINHO, em: iso }
      c.status = 'em_andamento'
      c.conferenteId = String(usuario.id)
      c.conferenteNome = String(usuario.nome ?? '')
      c.atualizadaEm = iso
      c.contado = {}
      c.divergencias = []
      c.finalizadaEm = null
      break
    }
    default:
      throw new ErroLogistica('Ação de conferência não suportada.', 400)
  }
  m.updatedAt = iso
  return { corpo: { conferencia: conferenciaParaTela(banco, m) } }
}

// ─── Painel ──────────────────────────────────────────────────────────────────

/** Faltas esperando decisão. Ordem cancelada (à mão ou pela devolução do item) não precisa mais dela. */
function faltasAbertas(banco: Banco, m: MissaoRegistro) {
  return (m.faltas ?? []).filter((f) => !f.resolucao && colecao(banco, 'requisicoes').some((r) => r.id === f.requisicaoId && r.status === 'falta'))
}

function alertasDoPainel(banco: Banco, lista: MissaoRegistro[], metas: MetasSeparacao, agora: Date) {
  const alertas: { tipo: string; texto: string }[] = []
  const fila = lista.filter((m) => m.status === 'aguardando')
  const operadores = situacaoDosColaboradores(banco, 'separacao')
  const disponiveis = operadores.filter((c) => estaPresente(c.id, agora.getTime()))
  if (fila.length && !disponiveis.length) {
    alertas.push({ tipo: 'sem_operador', texto: `${fila.length} missão(ões) na fila e ninguém disponível no coletor.` })
  }
  for (const m of fila) {
    const min = (agora.getTime() - new Date(naFilaDesde(m)).getTime()) / 60_000
    if (min >= metas.esperaMaxMin) {
      alertas.push({ tipo: 'fila_parada', texto: `Missão nº ${m.numero} (pedido nº ${m.pedidoVendaNumero ?? '—'}) está na fila há ${Math.floor(min)} min.` })
    }
  }
  for (const m of lista.filter((x) => x.status === 'em_execucao' && x.responsavelId)) {
    const sinal = ultimoSinal(String(m.responsavelId))
    const min = sinal == null ? null : (agora.getTime() - sinal) / 60_000
    if (min == null || min >= metas.semSinalMin) {
      alertas.push({
        tipo: 'sem_sinal',
        texto: `${m.responsavelNome}: coletor sem sinal ${min == null ? 'desde que o servidor reiniciou' : `há ${Math.floor(min)} min`} com a missão nº ${m.numero} aberta. Devolva à fila ou passe para outra pessoa se ele saiu.`,
      })
    }
  }
  const faltas = lista.flatMap((m) => faltasAbertas(banco, m))
  if (faltas.length) alertas.push({ tipo: 'faltas', texto: `${faltas.length} item(ns) em falta aguardando sua decisão (abaixo).` })
  const divergentes = lista.filter((m) => m.conferencia?.status === 'divergente')
  if (divergentes.length) alertas.push({ tipo: 'divergencia', texto: `${divergentes.length} conferência(s) com divergência (abaixo).` })
  return alertas
}

// ─── Rotas ───────────────────────────────────────────────────────────────────

function periodo(params: URLSearchParams, hoje: string) {
  const de = /^\d{4}-\d{2}-\d{2}$/.test(params.get('de') ?? '') ? String(params.get('de')) : hoje
  const ate = /^\d{4}-\d{2}-\d{2}$/.test(params.get('ate') ?? '') ? String(params.get('ate')) : hoje
  return de <= ate ? { de, ate } : { de: ate, ate: de }
}

const ACOES_SUPERVISOR = ['devolver', 'passar', 'resolver-falta', 'liberar-conferencia']

export function tratarMissoesSeparacao(
  banco: Banco,
  metodo: string,
  segmentos: string[],
  params: URLSearchParams,
  corpo: Record<string, unknown>,
  usuario: Registro,
  acesso: { supervisor: boolean; verEquipe: boolean },
  agora = new Date()
): Resposta {
  const podeSupervisionar = acesso.supervisor
  const podeVerEquipe = acesso.verEquipe || acesso.supervisor
  const [, id, acao] = segmentos
  const usuarioId = String(usuario.id)
  const hoje = hojeLocal(agora)

  if (metodo === 'GET' && id === 'minha') {
    // Operador do coletor: quem tem alguma atividade do coletor na função do cargo (não só separação).
    const operadores = situacaoDosColaboradores(banco, ATIVIDADES_DO_COLETOR)
    const euOperador = operadores.find((c) => c.id === usuarioId)
    if (euOperador) marcarSinal(usuarioId, agora.getTime())
    if (params.get('disponivel') === '1' && euOperador) marcarPresenca(usuarioId, agora.getTime())
    convocarEquipe(banco, agora)
    const minha = minhaMissao(banco, usuarioId)
    const lista = missoes(banco)
    const contagem = contagemConvocadaPara(banco, usuarioId)
    const deposito = proximaTarefaDoDeposito(banco, usuarioId, agora)
    // Missão pausada por uma interrupção cede a tela ao trabalho crítico que a pessoa foi atender.
    const tarefaAndando = !!deposito.tarefa?.minha && deposito.tarefa.status !== 'pausada'
    const cedeu = !!minha && minha.status === 'pausada' && !!minha.interrompidaPor && (tarefaAndando || !!contagem)
    const m = cedeu ? undefined : minha
    return {
      corpo: {
        proximaTarefa: m ? null : deposito.tarefa,
        tarefasNaFila: m ? 0 : deposito.fila,
        contagemEntrada: contagem,
        interrupcao: interrupcaoPendenteDe(banco, usuarioId),
        missaoPausada: cedeu && minha ? { numero: minha.numero, motivo: minha.pausas.find((p) => !p.fim)?.motivo ?? null } : null,
        operador: !!euOperador,
        noTurno: euOperador?.noTurno ?? false,
        disponivel: entraNaChamada(banco, usuarioId, agora),
        tarefaLivre: minhaTarefaLivre(banco, usuarioId, agora),
        missao: m ? missaoParaTela(banco, m, agora) : null,
        fila: lista.filter((x) => x.status === 'aguardando').length,
        conferenciasPendentes: lista.filter((x) => x.status === 'concluida' && x.conferencia && ['pendente', 'divergente'].includes(x.conferencia.status) && x.responsavelId !== usuarioId).length,
        meuDia: calcularIndicadores(lista, { de: hoje, ate: hoje }, usuarioId),
        metas: metasParaTela(banco, podeSupervisionar),
        areasExpedicao: lugaresDaExpedicao(banco, m ? galpaoDaMissao(banco, m) : null),
      },
    }
  }

  // Consulta leve que o aviso de tarefa crítica faz de qualquer tela (quem executa uma tarefa não está na Minha missão).
  if (metodo === 'GET' && id === 'chamado') {
    if (situacaoDosColaboradores(banco, ATIVIDADES_DO_COLETOR).some((c) => c.id === usuarioId)) marcarSinal(usuarioId, agora.getTime())
    convocarEquipe(banco, agora)
    return { corpo: { interrupcao: interrupcaoPendenteDe(banco, usuarioId) } }
  }

  if (metodo === 'POST' && id === 'interrupcao' && acao === 'atender') {
    const r = atenderInterrupcao(banco, usuario, agora)
    convocarEquipe(banco, agora)
    return r
  }

  if (metodo === 'POST' && id === 'disponibilidade') {
    if (corpo.disponivel === true) {
      if (!situacaoDosColaboradores(banco, ATIVIDADES_DO_COLETOR).some((c) => c.id === usuarioId)) {
        throw new ErroLogistica('Seu cargo não tem função da logística com atividade no coletor. Peça ao gestor para incluir em Pessoas › Cargos.', 403)
      }
      marcarPresenca(usuarioId, agora.getTime())
      convocarEquipe(banco, agora)
    } else {
      tirarPresenca(usuarioId)
      indisponiveis.set(usuarioId, batidasDeHoje(banco, usuarioId, agora).length)
      const m = minhaMissao(banco, usuarioId)
      if (m?.status === 'convocada') devolverAFila(banco, m, 'Ficou indisponível.', true, agora, usuario)
      convocarEquipe(banco, agora)
    }
    const m = minhaMissao(banco, usuarioId)
    return { corpo: { disponivel: entraNaChamada(banco, usuarioId, agora), missao: m ? missaoParaTela(banco, m, agora) : null } }
  }

  if (id === 'metas') {
    if (metodo === 'GET') return { corpo: { metas: metasParaTela(banco, podeSupervisionar) } }
    if (metodo !== 'PUT' && metodo !== 'PATCH') throw new ErroLogistica('Ação não suportada.', 405)
    if (!podeSupervisionar) throw new ErroLogistica('Só o supervisor da separação muda as metas.', 403)
    const novas = corpo as Partial<MetasSeparacao>
    const soExige = typeof novas.exigirConferencia === 'boolean' && novas.conferencia === undefined
    const r = validarMetas({ ...metasDe(banco), ...novas, ...(soExige ? { conferencia: novas.exigirConferencia ? 'todos' : 'desligada' } : {}) })
    if ('erro' in r) throw new ErroLogistica(r.erro)
    banco.metasSeparacao = r.metas
    return { corpo: { metas: r.metas } }
  }

  if (metodo === 'GET' && id === 'conferencias') {
    const sozinho = unicaPessoaTrabalhandoHoje(banco, usuarioId)
    const lista = missoes(banco)
      .filter((m) => m.status === 'concluida' && m.conferencia && CONFERENCIA_ABERTA.includes(m.conferencia.status))
      .sort((a, b) => String(a.concluidaEm).localeCompare(String(b.concluidaEm)))
      .map((m) => {
        const t = conferenciaParaTela(banco, m)
        const souSeparador = m.responsavelId === usuarioId
        return { ...t, itens: undefined, quantidadeItens: t.itens.length, souSeparador, podeConferirSozinho: souSeparador && sozinho }
      })
    return { corpo: { conferencias: lista, exigirConferencia: metasDe(banco).exigirConferencia } }
  }

  if (metodo === 'GET' && id === 'indicadores') {
    convocarEquipe(banco, agora)
    const metas = metasDe(banco)
    const p = periodo(params, hoje)
    const lista = missoes(banco)
    const pessoas = situacaoDosColaboradores(banco, 'separacao')
    // Também quem já executou no período e mudou de cargo.
    const nomes = new Map(pessoas.map((x) => [x.id, x.nome]))
    for (const m of lista) if (m.responsavelId && !nomes.has(m.responsavelId)) nomes.set(m.responsavelId, m.responsavelNome ?? '')
    const visiveis = [...nomes.entries()].filter(([pid]) => podeVerEquipe || pid === usuarioId)
    const comMissao = MISSAO_COM_OPERADOR as readonly StatusMissao[]
    // Valor da missão: o gravado na conclusão; nas antigas, calculado do pedido (uma vez por consulta).
    const valores = new Map<string, number | null>()
    const valorDe = (m: MissaoRegistro) => {
      if (m.valorBruto != null) return Number(m.valorBruto)
      if (!valores.has(m.id)) valores.set(m.id, valorBrutoDaMissao(banco, m))
      return valores.get(m.id) ?? null
    }
    // O custo da hora (e o custo do picking) é informação do supervisor.
    const opcoes = { valorDe, custoHora: podeSupervisionar ? metas.custoHoraSeparacao : 0 }
    return {
      corpo: {
        periodo: p,
        supervisor: podeSupervisionar,
        operadores: visiveis
          .map(([pid, nome]) => {
            const situacao = pessoas.find((x) => x.id === pid)
            const atual = lista.find((m) => m.responsavelId === pid && comMissao.includes(m.status))
            const sinal = ultimoSinal(pid)
            return {
              pessoaId: pid,
              nome,
              ehOperador: !!situacao,
              disponivel: estaPresente(pid, agora.getTime()),
              noTurno: situacao?.noTurno ?? false,
              ultimoSinalSeg: sinal == null ? null : Math.max(0, Math.round((agora.getTime() - sinal) / 1000)),
              missaoAtual: atual ? { numero: atual.numero, status: atual.status } : null,
              ...calcularIndicadores(lista, p, pid, opcoes),
            }
          })
          .sort((a, b) => b.itens - a.itens || a.nome.localeCompare(b.nome, 'pt-BR')),
        equipe: podeVerEquipe ? calcularIndicadores(lista, p, undefined, opcoes) : null,
        ativas: podeSupervisionar
          ? lista
              .filter((m) => MISSAO_ATIVA.includes(m.status))
              .map((m) => missaoParaTela(banco, m, agora))
              .sort((a, b) => a.prioridadeEfetiva - b.prioridadeEfetiva || String(a.naFilaDesde ?? '').localeCompare(String(b.naFilaDesde ?? '')))
          : [],
        faltas: podeSupervisionar
          ? lista.flatMap((m) =>
              faltasAbertas(banco, m).map((f) => {
                  const inv = f.inventarioRequisicaoId ? colecao(banco, 'requisicoes').find((r) => r.id === f.inventarioRequisicaoId) : null
                  return { ...f, missaoId: m.id, missaoNumero: m.numero, pedidoNumero: colecao(banco, 'requisicoes').find((r) => r.id === f.requisicaoId)?.pedidoVendaNumero ?? null, inventario: inv ? { numero: inv.numero, status: inv.status } : null }
              })
            )
          : [],
        conferencias: podeSupervisionar
          ? lista.filter((m) => m.status === 'concluida' && m.conferencia && CONFERENCIA_ABERTA.includes(m.conferencia.status)).map((m) => conferenciaParaTela(banco, m))
          : [],
        alertas: podeSupervisionar ? alertasDoPainel(banco, lista, metas, agora) : [],
        operadoresDaFuncao: podeSupervisionar ? pessoas.map((x) => ({ id: x.id, nome: x.nome, ocupado: !!lista.find((m) => m.responsavelId === x.id && comMissao.includes(m.status)) })) : [],
        metas: metasParaTela(banco, podeSupervisionar),
      },
    }
  }

  if (metodo === 'GET' && id && acao === 'conferencia') {
    const m = acharMissao(banco, id)
    if (!m.conferencia) throw new ErroLogistica('Esta missão não tem conferência.', 404)
    return { corpo: { conferencia: conferenciaParaTela(banco, m) } }
  }

  if (metodo === 'POST' && id && acao) {
    const m = acharMissao(banco, id)
    if (ACOES_SUPERVISOR.includes(acao)) {
      if (!podeSupervisionar) throw new ErroLogistica('Só o supervisor da separação faz isso (tela Painel da logística).', 403)
      return acaoDoSupervisor(banco, m, acao, corpo, usuario, agora)
    }
    if (acao.startsWith('conferencia-')) return acaoDaConferencia(banco, m, acao, corpo, usuario, agora)
    return acaoDaMissao(banco, m, acao, corpo, usuario, agora)
  }

  throw new ErroLogistica('Rota de missões não encontrada.', 404)
}
