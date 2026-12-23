/**
 * Chamadas da logística: o trabalho que não é missão de separação nem tarefa do depósito, mas que
 * alguém precisa fazer para o pedido andar (conferir, entregar no balcão, avisar o cliente, agendar,
 * conferir a devolução...). O sistema acha quem deve fazer e chama; ninguém procura em lista.
 *
 * A chamada nasce da situação dos pedidos (`demandas`) e se encerra sozinha quando ela muda, seja
 * quem for que resolveu e por qual tela. Assim nunca fica chamada esquecida nem feita em dobro.
 *
 *   GET  /chamadas-logistica/minha           → { chamada, outras, trabalho }  (consulta leve, sem gravar)
 *   GET  /chamadas-logistica                 → { chamadas }                   (supervisor)
 *   POST /chamadas-logistica/:id/{aceitar|adiar|passar|feito|agendar}
 *   POST /chamadas-logistica/:id/escolher { pessoaId }                        (supervisor)
 */
import { faltaDeEstoque, itensQueSaem, produtoDoItem, saldosDoProduto } from '@/lib/servidor/estoque'
import { ATIVIDADES_DO_COLETOR, type AtividadeLogistica } from '@/lib/funcoes-logistica'
import { ehEncomenda, estaNoTurno, etapaDoPedido, hojeLocal, modalidadeDoPedido } from '@/lib/logistica'
import { arredQtd, type MissaoRegistro } from '@/lib/missoes-separacao'
import { montarPerfilPessoa } from '@/lib/servidor/acessos'
import { colecao, novoId, type Banco, type Registro } from '@/lib/servidor/banco-json'
import { assumirCarga, cargasDe, motoristasNaRua, nomeDaCarga, prontaParaCarregar } from '@/lib/servidor/cargas'
import { interrupcaoPendenteDe, trabalhoAtualDe } from '@/lib/servidor/convocacao'
import { atividadesDaPessoa } from '@/lib/servidor/funcoes-logistica'
import { ErroLogistica, agendarEntrega } from '@/lib/servidor/logistica'
import { conferenciaParada, ficouIndisponivel, marcarSinal, missaoNaFilaDesde, pedidosDa, unicaPessoaTrabalhandoHoje } from '@/lib/servidor/missoes-separacao'
import { parametrosLogisticaDe } from '@/lib/servidor/parametros-logistica'
import { minhaTarefaLivre } from '@/lib/servidor/tarefas-livres'
import { idDoPedidoDeVenda, nomeDoPedido, pedidosDaLogistica } from '@/lib/servidor/partes-pedido'

type Resposta = { corpo: unknown; status?: number }

export type TipoChamada = 'balcao' | 'conferencia' | 'devolucao' | 'carregar' | 'motorista' | 'reagendar' | 'encomenda_chegou' | 'agendar_entrega' | 'notas_sem_produto' | 'falta' | 'divergencia' | 'supervisor'

export type Chamada = {
  id: string
  /** Uma chamada aberta por chave: o mesmo motivo não chama duas vezes. */
  chave: string
  tipo: TipoChamada
  refId: string | null
  titulo: string
  detalhe: string
  href: string
  status: 'aberta' | 'oferecida' | 'aceita' | 'encerrada'
  pessoaId: string | null
  pessoaNome: string | null
  criadaEm: string
  prazoEm: string | null
  aceitaEm: string | null
  /** Escritório: não chama de novo antes disto. */
  adiadaAte: string | null
  recusas: { pessoaId: string; em: string }[]
  /** Quantas vezes ninguém respondeu (o supervisor é avisado). */
  semResposta: number
  encerradaEm: string | null
}

type Demanda = {
  chave: string
  tipo: TipoChamada
  refId: string | null
  titulo: string
  detalhe: string
  href: string
  /** A pessoa certa, quando há uma só (o vendedor do pedido). */
  dono?: string | null
  /** Só chama outra pessoa depois do prazo do supervisor (o motorista já escolhido para a carga). */
  esperaDono?: boolean
  atividade?: AtividadeLogistica
  /** Quem pode fazer quando nenhuma função cobre a atividade. */
  tela: string
  /** Trabalho físico: só chama quem não está com outra coisa na mão. */
  deposito: boolean
  fora?: readonly string[]
}

const chamadas = (banco: Banco) => colecao(banco, 'chamadasLogistica') as unknown as Chamada[]
const aberta = (c: Chamada) => c.status !== 'encerrada'

/** Quem não aceitou volta para o fim da fila por este tempo. */
const DESCANSO_MS = 5 * 60_000
/** Aceitou e não fez: o sistema lembra. */
const LEMBRAR_DEPOSITO_MS = 30 * 60_000
const LEMBRAR_ESCRITORIO_MS = 2 * 60 * 60_000
/** Chamadas encerradas ficam guardadas por este tempo. */
const GUARDAR_MS = 7 * 24 * 60 * 60_000

// ─── Quem está com o sistema aberto ──────────────────────────────────────────

const vistos: Map<string, number> = ((globalThis as { __vistosLogistica?: Map<string, number> }).__vistosLogistica ??= new Map())
const VISTO_VALIDO_MS = 45_000

export const marcarVisto = (pessoaId: string, agora = Date.now()) => void vistos.set(pessoaId, agora)
const estaVendo = (pessoaId: string, agora: number) => agora - (vistos.get(pessoaId) ?? 0) <= VISTO_VALIDO_MS

type Pessoa = { id: string; nome: string; telas: Set<string>; admin: boolean }

/** Pessoas com acesso ao sistema que não estão fora do turno (quem não bate ponto conta como dentro). */
function pessoasDeHoje(banco: Banco, agora: Date): Pessoa[] {
  const hoje = hojeLocal(agora)
  const pontos = colecao(banco, 'registrosPonto').filter((r) => r.data === hoje)
  return colecao(banco, 'funcionarios').flatMap((f) => {
    if (f.ativo === false || (f.dataDesligamento && String(f.dataDesligamento) <= hoje)) return []
    if (!(f.acesso as { habilitado?: boolean } | undefined)?.habilitado) return []
    const batidas = pontos.find((r) => r.funcionarioId === f.id)?.batidas as string[] | undefined
    if (batidas?.length && !estaNoTurno(batidas)) return []
    const perfil = montarPerfilPessoa(banco, f)
    return [{ id: String(f.id), nome: String(f.nome ?? ''), telas: new Set(perfil.paginasPermitidas.map((p) => p.chave)), admin: perfil.ehAdmin }]
  })
}

// ─── O que precisa de alguém ─────────────────────────────────────────────────

/**
 * Encomendas pagas cuja mercadoria já chegou, na ordem da venda: o que chegou atende primeiro
 * quem comprou primeiro. Produto sem controle de estoque não diz quando chega: fica de fora.
 */
export function encomendasQueChegaram(banco: Banco): Registro[] {
  const esperando = pedidosDaLogistica(banco)
    .filter((p) => ehEncomenda(p.prazoEntrega) && etapaDoPedido(p) === 'aguardando_separacao' && !p.temSeparacao)
    .sort((a, b) => String(a.createdAt ?? '').localeCompare(String(b.createdAt ?? '')))
  if (!esperando.length) return []
  const precisa = new Map<string, Map<string, number>>()
  const livre = new Map<string, number>()
  const semControle = new Set<string>()
  for (const p of esperando) {
    const dele = new Map<string, number>()
    for (const i of itensQueSaem(banco, p)) {
      const produto = produtoDoItem(banco, i)
      if (!produto || produto.controlaEstoque === false) semControle.add(p.id)
      else dele.set(produto.id, arredQtd((dele.get(produto.id) ?? 0) + (Number(i.quantidade) || 0)))
    }
    precisa.set(p.id, dele)
    // O disponível já desconta estas encomendas: soma de volta para repartir pela ordem.
    for (const [id, q] of dele) livre.set(id, arredQtd((livre.get(id) ?? saldosDoProduto(banco, id).qtdDisponivel) + q))
  }
  return esperando.filter((p) => {
    const dele = [...precisa.get(p.id)!]
    if (!dele.length || semControle.has(p.id)) return false
    const chegou = dele.every(([id, q]) => (livre.get(id) ?? 0) >= q - 1e-9)
    // Mesmo incompleta, a parte dela fica guardada: a encomenda seguinte não passa na frente.
    for (const [id, q] of dele) livre.set(id, arredQtd(Math.max(0, (livre.get(id) ?? 0) - q)))
    return chegou && !faltaDeEstoque(banco, itensQueSaem(banco, p)).length
  })
}

export const encomendaComFrete = (p: Registro) => ehEncomenda(p.prazoEntrega) && Number(p.valorFrete) > 0

const linkDoPedido = (p: Registro) => `/entregas?pedido=${encodeURIComponent(String(p.numero))}`

/** Pedido parado há mais tempo que isto quando as chamadas foram ligadas não chama ninguém: fica no painel. */
const ANTES_DE_LIGAR_MS = 10 * 24 * 60 * 60_000

function ehAntigo(banco: Banco, x: Registro): boolean {
  const ligadas = (banco as { chamadasDesde?: string }).chamadasDesde
  const ultima = [x.createdAt, x.updatedAt, x.retiradaSolicitadaEm].filter(Boolean).map(String).sort().at(-1)
  return !!ligadas && !!ultima && new Date(ultima).getTime() < new Date(ligadas).getTime() - ANTES_DE_LIGAR_MS
}

/** Esperam o balcão ou uma data desde antes das chamadas existirem. */
export function pedidosAntigosParados(banco: Banco): Registro[] {
  return pedidosDaLogistica(banco).filter((x) => {
    const etapa = etapaDoPedido(x)
    const modalidade = modalidadeDoPedido(x.prazoEntrega)
    const espera = modalidade === 'entregar' ? ['aguardando_separacao', 'em_separacao', 'separado'].includes(etapa) && !(x.agendamento as { data?: string } | undefined)?.data : etapa === 'separado' && (modalidade === 'no_ato' || !!x.retiradaSolicitadaEm)
    return espera && ehAntigo(banco, x)
  })
}

function demandas(banco: Banco, agora: Date): Demanda[] {
  const p = parametrosLogisticaDe(banco)
  const lista: Demanda[] = []
  const pedidos = pedidosDaLogistica(banco)
  const missoes = colecao(banco, 'missoesSeparacao') as unknown as MissaoRegistro[]
  const requisicoes = colecao(banco, 'requisicoes')
  const cliente = (x: Registro) => String(x.clienteNome ?? '').trim() || 'Cliente'

  for (const x of pedidos) {
    if (ehAntigo(banco, x)) continue
    const etapa = etapaDoPedido(x)
    const modalidade = modalidadeDoPedido(x.prazoEntrega)
    if (etapa === 'separado' && modalidade !== 'entregar' && (modalidade === 'no_ato' || x.retiradaSolicitadaEm)) {
      const separou = p.quemEntregaNoBalcao === 'separador' ? missoes.filter((m) => m.status === 'concluida' && pedidosDa(m).some((y) => y.id === x.id)).at(-1)?.responsavelId : null
      lista.push({
        chave: `balcao:${x.id}`,
        tipo: 'balcao',
        refId: x.id,
        titulo: `Entregar no balcão: ${nomeDoPedido(x)}`,
        detalhe: `${cliente(x)} está esperando. A mercadoria já está separada.`,
        href: linkDoPedido(x),
        dono: separou ?? null,
        atividade: 'balcao',
        tela: 'entregas',
        deposito: true,
      })
    }
    if (['aguardando_separacao', 'em_separacao', 'separado'].includes(etapa) && modalidade === 'entregar' && !(x.agendamento as { data?: string } | undefined)?.data) {
      const tentativa = (x.tentativasEntrega as { motivo?: string; detalhe?: string | null }[] | undefined)?.at(-1)
      lista.push({
        chave: `agendar_entrega:${x.id}`,
        tipo: tentativa ? 'reagendar' : 'agendar_entrega',
        refId: x.id,
        titulo: tentativa ? `Remarcar a entrega: ${nomeDoPedido(x)}` : `Combinar a data da entrega: ${nomeDoPedido(x)}`,
        detalhe: tentativa
          ? `Não foi entregue: ${tentativa.motivo}${tentativa.detalhe ? ` (${tentativa.detalhe})` : ''}. Ligue para ${cliente(x)} e combine outra data.`
          : `${cliente(x)}. O pedido está pago e só sai depois que a data for marcada.`,
        href: linkDoPedido(x),
        dono: String(x.vendedorId ?? '') || null,
        tela: 'entregas',
        deposito: false,
      })
    }
  }
  // Chegou e já foi (ou está sendo) separada antes de o cliente saber: o aviso continua valendo.
  const separadasAntes = pedidos.filter((x) => ehEncomenda(x.prazoEntrega) && x.separacaoAntecipada && !x.retiradaSolicitadaEm && ['em_separacao', 'separado'].includes(etapaDoPedido(x)))
  for (const x of [...encomendasQueChegaram(banco), ...separadasAntes]) {
    const comFrete = encomendaComFrete(x)
    if (!comFrete && x.clienteAvisadoEm) continue
    lista.push({
      chave: `encomenda_chegou:${x.id}`,
      tipo: comFrete ? 'agendar_entrega' : 'encomenda_chegou',
      refId: x.id,
      titulo: `A encomenda chegou: ${nomeDoPedido(x)}`,
      detalhe: comFrete ? `Avise ${cliente(x)} e combine a data da entrega.` : `Avise ${cliente(x)} que já pode vir buscar.`,
      href: linkDoPedido(x),
      dono: String(x.vendedorId ?? '') || null,
      tela: 'entregas',
      deposito: false,
    })
  }

  for (const c of cargasDe(banco)) {
    const quantas = c.paradas.length === 1 ? '1 entrega' : `${c.paradas.length} entregas`
    if (prontaParaCarregar(banco, c, agora)) {
      lista.push({
        chave: `carregar:${c.id}`,
        tipo: 'carregar',
        refId: c.id,
        titulo: `Carregar a ${nomeDaCarga(banco, c)}`,
        detalhe: `${quantas}, tudo separado. Bipe cada volume ao colocar no veículo.`,
        href: `/separacao/carregamento?carga=${encodeURIComponent(c.id)}`,
        dono: c.carregadorId,
        atividade: 'carregamento',
        tela: 'separacao',
        deposito: true,
      })
    } else if (c.status === 'carregada') {
      lista.push({
        chave: `motorista:${c.id}`,
        tipo: 'motorista',
        refId: c.id,
        titulo: `Sair com a ${nomeDaCarga(banco, c)}`,
        detalhe: `${quantas}. O veículo está carregado e a rota está pronta.`,
        href: '/minhas-entregas',
        dono: c.motoristaId,
        esperaDono: true,
        atividade: 'entrega',
        tela: 'minhas-entregas',
        deposito: true,
      })
    }
  }

  for (const m of missoes) {
    const situacao = m.status === 'concluida' ? m.conferencia?.status : undefined
    const parada = conferenciaParada(m, agora)
    if (situacao === 'pendente' || parada) {
      const separou = String(m.responsavelId ?? '')
      lista.push({
        chave: `conferencia:${m.id}`,
        tipo: 'conferencia',
        refId: m.id,
        titulo: `Conferir a separação nº ${m.numero}`,
        detalhe: parada ? `${m.conferencia?.conferenteNome ?? 'Outra pessoa'} começou e parou. Confira de novo, do começo.` : `Separada por ${m.responsavelNome ?? 'outra pessoa'}. O pedido só anda depois de conferido.`,
        href: `/separacao/conferencia?missao=${encodeURIComponent(m.id)}`,
        atividade: 'conferencia',
        tela: 'separacao',
        deposito: true,
        fora: separou && !unicaPessoaTrabalhandoHoje(banco, separou) ? [separou] : [],
      })
    } else if (situacao === 'divergente') {
      lista.push({
        chave: `divergencia:${m.id}`,
        tipo: 'divergencia',
        refId: m.id,
        titulo: `Decidir a diferença da separação nº ${m.numero}`,
        detalhe: 'A conferência não bateu: mande recontar ou libere.',
        href: '/painel-logistica#conferencias',
        tela: 'indicadores-separacao',
        deposito: false,
      })
    }
  }

  for (const d of colecao(banco, 'devolucoesVenda')) {
    if (d.status !== 'solicitada') continue
    lista.push({
      chave: `devolucao:${d.id}`,
      tipo: 'devolucao',
      refId: String(d.id),
      titulo: `Conferir a devolução nº ${d.numero}`,
      detalhe: `${cliente(d)}. Bipe o que voltou e diga o estado da mercadoria.`,
      href: '/confirmar-devolucao',
      atividade: 'devolucao',
      tela: 'confirmar-devolucao',
      deposito: true,
    })
  }

  const emFalta = new Set(requisicoes.filter((r) => r.tipoOperacao === 'separacao' && r.status === 'falta').map((r) => String(r.pedidoVendaId)))
  for (const x of pedidos) {
    if (!emFalta.has(String(x.id))) continue
    lista.push({
      chave: `falta:${x.id}`,
      tipo: 'falta',
      refId: x.id,
      titulo: `Decidir a falta no ${nomeDoPedido(x)}`,
      detalhe: `${cliente(x)}. A separação não achou tudo e está parada esperando a sua decisão.`,
      href: '/painel-logistica#faltas',
      tela: 'indicadores-separacao',
      deposito: false,
    })
  }

  // Uma chamada só para todas: chegam muitas notas e cada uma teria a sua.
  const soltas = colecao(banco, 'recebimentosCompra').filter(
    (r) => r.status === 'vinculo' && !r.canceladaNaSefazEm && r.aguardandoChegada !== true && ((r.itens as { produtoId?: string | null }[] | undefined) ?? []).some((i) => !i.produtoId)
  ).length
  if (soltas) {
    lista.push({
      chave: 'notas_sem_produto',
      tipo: 'notas_sem_produto',
      refId: null,
      titulo: soltas === 1 ? '1 nota com item sem produto ligado' : `${soltas} notas com item sem produto ligado`,
      detalhe: 'Ligue os itens ao cadastro: a mercadoria só pode ser contada depois disso.',
      href: '/entrada-notas',
      tela: 'entrada-notas',
      deposito: false,
    })
  }

  const limite = agora.getTime() - p.avisarSupervisorMin * 60_000
  const paradas =
    missoes.filter((m) => m.status === 'aguardando' && new Date(missaoNaFilaDesde(m)).getTime() <= limite).length +
    chamadas(banco).filter((c) => aberta(c) && c.tipo !== 'supervisor' && precisaDoSupervisor(c, limite, agora.getTime() - p.repetirEscritorioMin * 60_000)).length
  if (paradas) {
    lista.push({
      chave: 'supervisor',
      tipo: 'supervisor',
      refId: null,
      titulo: paradas === 1 ? '1 trabalho que ninguém aceitou' : `${paradas} trabalhos que ninguém aceitou`,
      detalhe: `Esperando há mais de ${p.avisarSupervisorMin} min. Veja quem pode fazer.`,
      href: '/painel-logistica',
      tela: 'indicadores-separacao',
      deposito: false,
    })
  }
  return lista
}

/**
 * Trabalho do depósito: passou do prazo. Do escritório: a pessoa foi chamada de novo e não respondeu,
 * ou nem pôde ser chamada (não abriu o sistema).
 */
function precisaDoSupervisor(c: Chamada, limite: number, limiteEscritorio: number): boolean {
  if (c.status === 'aceita' || SO_SUPERVISOR.includes(c.tipo)) return false
  return DO_DEPOSITO.includes(c.tipo) ? new Date(c.criadaEm).getTime() <= limite : c.semResposta >= 2 || (c.status === 'aberta' && new Date(c.adiadaAte ?? c.criadaEm).getTime() <= limiteEscritorio)
}

const SO_SUPERVISOR: readonly TipoChamada[] = ['falta', 'divergencia', 'supervisor']
const DO_DEPOSITO: readonly TipoChamada[] = ['balcao', 'conferencia', 'devolucao', 'carregar', 'motorista']

// ─── Motor ───────────────────────────────────────────────────────────────────

/** Pessoas do depósito com uma chamada (ou sendo chamadas) e motoristas na rua: não recebem missão ao mesmo tempo. */
export function ocupadosComChamada(banco: Banco): Set<string> {
  return new Set([...motoristasNaRua(banco), ...chamadas(banco).filter((c) => c.pessoaId && DO_DEPOSITO.includes(c.tipo) && (c.status === 'aceita' || c.status === 'oferecida')).map((c) => String(c.pessoaId))])
}

function largar(c: Chamada, agora: Date) {
  if (c.pessoaId) c.recusas.push({ pessoaId: c.pessoaId, em: agora.toISOString() })
  Object.assign(c, { status: 'aberta', pessoaId: null, pessoaNome: null, prazoEm: null, aceitaEm: null })
}

/** Cria, encerra e entrega as chamadas. Roda no relógio do servidor e junto com a convocação. */
export function atualizarChamadas(banco: Banco, agora = new Date()): void {
  const t0 = agora.getTime()
  const iso = agora.toISOString()
  const p = parametrosLogisticaDe(banco)
  const guarda = banco as { chamadasDesde?: string }
  guarda.chamadasDesde ??= iso
  const lista = chamadas(banco)
  const atuais = new Map(demandas(banco, agora).map((d) => [d.chave, d]))
  for (const c of lista) {
    if (!aberta(c)) continue
    const d = atuais.get(c.chave)
    if (!d) Object.assign(c, { status: 'encerrada', encerradaEm: iso, prazoEm: null })
    else Object.assign(c, { tipo: d.tipo, titulo: d.titulo, detalhe: d.detalhe, href: d.href })
  }
  for (const d of atuais.values()) {
    if (lista.some((c) => aberta(c) && c.chave === d.chave)) continue
    lista.push({
      id: novoId(), chave: d.chave, tipo: d.tipo, refId: d.refId, titulo: d.titulo, detalhe: d.detalhe, href: d.href, status: 'aberta', pessoaId: null, pessoaNome: null,
      criadaEm: iso, prazoEm: null, aceitaEm: null, adiadaAte: null, recusas: [], semResposta: 0, encerradaEm: null,
    })
  }
  if (lista.some((c) => c.encerradaEm && t0 - new Date(c.encerradaEm).getTime() > GUARDAR_MS)) {
    banco.chamadasLogistica = lista.filter((c) => !c.encerradaEm || t0 - new Date(c.encerradaEm).getTime() <= GUARDAR_MS)
  }

  const abertas = chamadas(banco).filter(aberta)
  if (!abertas.length) return
  for (const c of abertas) {
    const deposito = DO_DEPOSITO.includes(c.tipo)
    if (c.status === 'oferecida' && c.prazoEm && new Date(c.prazoEm).getTime() <= t0) {
      c.semResposta++
      largar(c, agora)
      if (!deposito) c.adiadaAte = new Date(t0 + p.repetirEscritorioMin * 60_000).toISOString()
    } else if (c.status === 'aceita' && c.aceitaEm && t0 - new Date(c.aceitaEm).getTime() > (deposito ? LEMBRAR_DEPOSITO_MS : LEMBRAR_ESCRITORIO_MS)) {
      // Aceitou e não fez: chama de novo, sem contar como recusa.
      Object.assign(c, { status: 'aberta', pessoaId: null, pessoaNome: null, aceitaEm: null })
    }
  }

  const pessoas = pessoasDeHoje(banco, agora)
  const online = pessoas.filter((x) => estaVendo(x.id, t0) && !ficouIndisponivel(banco, x.id))
  // Uma chamada na tela por vez para cada pessoa.
  const chamados = new Set(abertas.filter((c) => c.status === 'oferecida').map((c) => c.pessoaId))
  const ocupados = ocupadosComChamada(banco)
  const ordem = (c: Chamada) => ['balcao', 'falta', 'divergencia', 'motorista', 'carregar', 'conferencia', 'devolucao'].indexOf(c.tipo) + 1 || 99
  for (const c of abertas.filter((x) => x.status === 'aberta').sort((a, b) => ordem(a) - ordem(b) || a.criadaEm.localeCompare(b.criadaEm))) {
    if (c.adiadaAte && new Date(c.adiadaAte).getTime() > t0) continue
    const d = atuais.get(c.chave)!
    const recusou = (id: string) => c.recusas.some((r) => r.pessoaId === id && t0 - new Date(r.em).getTime() < DESCANSO_MS)
    const pode = (x: Pessoa) => !d.fora?.includes(x.id) && !chamados.has(x.id) && (!d.deposito || (!recusou(x.id) && !ocupados.has(x.id) && !trabalhoAtualDe(banco, x.id, agora)))
    const esperaDono = d.esperaDono && pessoas.some((x) => x.id === d.dono) && !recusou(String(d.dono)) && t0 - new Date(c.criadaEm).getTime() < p.avisarSupervisorMin * 60_000
    const candidatos = quemFaz(banco, d, pessoas).filter((x) => online.includes(x) && pode(x) && (!esperaDono || x.id === d.dono))
    // Quem foi chamado há mais tempo primeiro: não cai sempre na mesma pessoa.
    const vez = (x: Pessoa) => chamadas(banco).filter((y) => y.pessoaId === x.id).map((y) => y.aceitaEm ?? '').sort().at(-1) ?? ''
    const pessoa = candidatos.find((x) => x.id === d.dono) ?? candidatos.sort((a, b) => vez(a).localeCompare(vez(b)))[0]
    if (!pessoa) continue
    Object.assign(c, { status: 'oferecida', pessoaId: pessoa.id, pessoaNome: pessoa.nome, adiadaAte: null, prazoEm: new Date(t0 + p.prazoAceitarSeg * 1000).toISOString() })
    chamados.add(pessoa.id)
    if (d.deposito) ocupados.add(pessoa.id)
  }
}

function quemFaz(banco: Banco, d: Demanda, pessoas: readonly Pessoa[]): Pessoa[] {
  // O vendedor é o dono da conversa com o cliente: mesmo fora do sistema, a chamada espera por ele
  // (e o supervisor fica sabendo). Sem vendedor ativo, vai para quem cuida das entregas.
  if (d.dono && !d.deposito) {
    const dono = pessoas.filter((x) => x.id === d.dono)
    const existe = colecao(banco, 'funcionarios').some((f) => f.id === d.dono && f.ativo !== false && (f.acesso as { habilitado?: boolean } | undefined)?.habilitado)
    if (existe) return dono
  }
  if (d.atividade) {
    // Quem tem a função mas não abre a tela não conseguiria fazer. O carregamento abre só pela função.
    const abre = (telas: { has: (tela: string) => boolean }) => d.tipo === 'carregar' || telas.has(d.tela)
    const daFuncao = pessoas.filter((x) => abre(x.telas) && (x.id === d.dono || atividadesDaPessoa(banco, x.id).includes(d.atividade!)))
    if (daFuncao.length) return daFuncao
    // Existe quem faça, mas não está aqui agora: espera (e o supervisor pode escolher outra pessoa).
    const existe = colecao(banco, 'funcionarios').some(
      (f) =>
        f.ativo !== false && !f.dataDesligamento && (f.acesso as { habilitado?: boolean } | undefined)?.habilitado && atividadesDaPessoa(banco, String(f.id)).includes(d.atividade!) &&
        abre(new Set(montarPerfilPessoa(banco, f).paginasPermitidas.map((p) => p.chave)))
    )
    if (existe) return []
  }
  // O Administrador vê tudo, mas só é chamado quando não há mais ninguém com a tela.
  const comTela = pessoas.filter((x) => x.telas.has(d.tela))
  const semAdmin = comTela.filter((x) => !x.admin)
  return semAdmin.length ? semAdmin : comTela
}

/** O que ninguém aceitou e quem o supervisor pode escolher (painel). */
export function chamadasParadas(banco: Banco, agora = new Date()) {
  const p = parametrosLogisticaDe(banco)
  const limite = agora.getTime() - p.avisarSupervisorMin * 60_000
  const paradas = chamadas(banco).filter((c) => aberta(c) && precisaDoSupervisor(c, limite, agora.getTime() - p.repetirEscritorioMin * 60_000))
  if (!paradas.length) return []
  const atuais = new Map(demandas(banco, agora).map((d) => [d.chave, d]))
  const pessoas = pessoasDeHoje(banco, agora)
  return paradas.flatMap((c) => {
    const d = atuais.get(c.chave)
    if (!d) return []
    // O supervisor também pode escolher quem não é chamado sozinho, desde que abra a tela.
    const certos = quemFaz(banco, d, pessoas)
    const outros = pessoas.filter((x) => (d.deposito ? !certos.length : true) && x.telas.has(d.tela) && !certos.includes(x))
    const candidatos = [...certos, ...outros].filter((x) => !d.fora?.includes(x.id))
    return [{ ...paraTela(c), criadaEm: c.criadaEm, candidatos: candidatos.map((x) => ({ id: x.id, nome: x.nome, online: estaVendo(x.id, agora.getTime()) })) }]
  })
}

export const chamadaDe = (banco: Banco, pessoaId: string) => chamadas(banco).find((c) => c.pessoaId === pessoaId && (c.status === 'aceita' || c.status === 'oferecida'))

// ─── Rotas ───────────────────────────────────────────────────────────────────

const paraTela = (c: Chamada) => ({ id: c.id, tipo: c.tipo, titulo: c.titulo, detalhe: c.detalhe, href: c.href, status: c.status, prazoEm: c.prazoEm, refId: c.refId })

/** O que a tela de qualquer pessoa consulta de tempos em tempos. Não grava no banco. */
export function minhaChamada(banco: Banco, usuario: Registro, agora = new Date()) {
  const pessoaId = String(usuario.id)
  marcarVisto(pessoaId, agora.getTime())
  const operador = atividadesDaPessoa(banco, pessoaId).some((a) => ATIVIDADES_DO_COLETOR.includes(a))
  if (operador) marcarSinal(pessoaId, agora.getTime())
  const minhas = chamadas(banco).filter((c) => c.pessoaId === pessoaId && (c.status === 'oferecida' || c.status === 'aceita'))
  const chamada = minhas.find((c) => c.status === 'oferecida')
  const missao = (colecao(banco, 'missoesSeparacao') as unknown as MissaoRegistro[]).find((m) => m.responsavelId === pessoaId && m.status === 'convocada')
  return {
    chamada: chamada ? paraTela(chamada) : null,
    aceitas: minhas.filter((c) => c.status === 'aceita').map(paraTela),
    /** Missão convocada para quem está em outra tela do sistema. */
    trabalho: missao ? { id: missao.id, titulo: `Missão de separação nº ${missao.numero}`, prazoEm: missao.prazoAceiteEm ?? null } : null,
    interrupcao: interrupcaoPendenteDe(banco, pessoaId),
    tarefaLivre: minhaTarefaLivre(banco, pessoaId, agora),
    operador,
  }
}

export function tratarChamadas(
  banco: Banco,
  metodo: string,
  segmentos: string[],
  corpo: Record<string, unknown>,
  usuario: Registro,
  acesso: { supervisor: boolean },
  agora = new Date()
): Resposta {
  const [, id, acao] = segmentos
  if (metodo === 'GET' && id === 'minha') return { corpo: minhaChamada(banco, usuario, agora) }
  if (metodo === 'GET' && !id) {
    if (!acesso.supervisor) throw new ErroLogistica('Só o supervisor da logística vê as chamadas de todos.', 403)
    return { corpo: { chamadas: chamadas(banco).filter(aberta).map((c) => ({ ...paraTela(c), pessoaNome: c.pessoaNome, criadaEm: c.criadaEm, aceitaEm: c.aceitaEm, semResposta: c.semResposta })) } }
  }
  if (metodo !== 'POST' || !id) throw new ErroLogistica('Ação não suportada.', 405)
  const c = chamadas(banco).find((x) => x.id === id)
  if (!c || !aberta(c)) throw new ErroLogistica('Isto já foi resolvido.', 409)
  if (acao === 'escolher') {
    if (!acesso.supervisor) throw new ErroLogistica('Só o supervisor da logística escolhe quem faz.', 403)
    const pessoa = chamadasParadas(banco, agora).find((x) => x.id === c.id)?.candidatos.find((x) => x.id === corpo.pessoaId)
    if (!pessoa) throw new ErroLogistica('Esta pessoa não pode fazer este trabalho agora. Escolha outra.', 409)
    const prazo = parametrosLogisticaDe(banco).prazoAceitarSeg * 1000
    Object.assign(c, { status: 'oferecida', pessoaId: pessoa.id, pessoaNome: pessoa.nome, adiadaAte: null, recusas: [], semResposta: 0, prazoEm: new Date(agora.getTime() + prazo).toISOString() })
    return { corpo: { ok: true } }
  }
  if (c.pessoaId !== usuario.id) throw new ErroLogistica('Esta chamada passou para outra pessoa.', 409)
  const minutos = parametrosLogisticaDe(banco).repetirEscritorioMin
  switch (acao) {
    case 'aceitar':
      Object.assign(c, { status: 'aceita', aceitaEm: agora.toISOString(), prazoEm: null, semResposta: 0 })
      if (c.tipo === 'motorista') assumirCarga(banco, c.refId, usuario)
      break
    case 'adiar':
      if (DO_DEPOSITO.includes(c.tipo)) throw new ErroLogistica('Este trabalho não espera: aceite ou passe para outra pessoa.', 409)
      largar(c, agora)
      c.adiadaAte = new Date(agora.getTime() + minutos * 60_000).toISOString()
      break
    case 'passar':
      if (!DO_DEPOSITO.includes(c.tipo)) throw new ErroLogistica('Só o trabalho do depósito passa para outra pessoa. Use "Lembrar depois".', 409)
      largar(c, agora)
      break
    case 'feito': {
      if (c.tipo !== 'encomenda_chegou') throw new ErroLogistica('Esta chamada se encerra sozinha quando o trabalho for feito.', 409)
      const pedido = pedidosDaLogistica(banco).find((x) => x.id === c.refId)
      if (!pedido) throw new ErroLogistica('Pedido não encontrado.', 404)
      pedido.clienteAvisadoEm = agora.toISOString()
      pedido.clienteAvisadoPor = String(usuario.nome ?? '')
      break
    }
    case 'agendar': {
      if (c.tipo !== 'agendar_entrega' && c.tipo !== 'reagendar') throw new ErroLogistica('Esta chamada não é de agendamento.', 409)
      const pedido = pedidosDaLogistica(banco).find((x) => x.id === c.refId)
      if (!pedido) throw new ErroLogistica('Pedido não encontrado.', 404)
      agendarEntrega(banco, pedido, corpo, usuario)
      break
    }
    default:
      throw new ErroLogistica('Ação não suportada.', 405)
  }
  atualizarChamadas(banco, agora)
  return { corpo: { ok: true, href: c.href, pedidoId: c.refId && pedidosDaLogistica(banco).some((x) => x.id === c.refId) ? idDoPedidoDeVenda(pedidosDaLogistica(banco).find((x) => x.id === c.refId)!) : null } }
}
