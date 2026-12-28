/**
 * Motor da convocação da logística (as regras estão em lib/convocacao.ts).
 *
 * Um só lugar decide o trabalho de cada pessoa do coletor: missão de separação, contagem de
 * entrada ou tarefa do depósito. Também cuida da interrupção: trabalho crítico sem ninguém livre
 * vira um pedido para quem está em um trabalho que aceita parar; a pessoa confirma no coletor.
 *
 * Rotas:
 *   GET|PUT /regras-convocacao                       → parâmetros (Configurações › Logística)
 *   POST    /missoes-separacao/interrupcao/atender   → o operador confirma a interrupção (coletor)
 */
import {
  REGRAS_CONVOCACAO_PADRAO,
  ehCritico,
  ordenarParaPessoa,
  regraDaAtividade,
  validarRegrasConvocacao,
  type RegrasConvocacao,
  type TrabalhoNaFila,
} from '@/lib/convocacao'
import { ATIVIDADES_DO_COLETOR, ATIVIDADES_DO_DEPOSITO, ATIVIDADES_LOGISTICA, rotuloAtividade, type AtividadeLogistica } from '@/lib/funcoes-logistica'
import { MISSAO_COM_OPERADOR, prioridadeEfetiva, type MissaoRegistro } from '@/lib/missoes-separacao'
import { colecao, novoId, type Banco, type Registro } from '@/lib/servidor/banco-json'
import {
  contagemAbertaDe,
  convocarNotaPara,
  notasAguardandoContagem,
  porNaFilaDaContagem,
} from '@/lib/servidor/entrada-notas'
import { atualizarChamadas, ocupadosComChamada } from '@/lib/servidor/chamadas-logistica'
import { faltaDestino } from '@/lib/servidor/estoque-enderecos'
import { atividadesDaPessoa, podeContarEntrada } from '@/lib/servidor/funcoes-logistica'
import { trabalhaNosEnderecos } from '@/lib/servidor/caminho-wms'
import { ErroLogistica, eventoRequisicao, situacaoDosColaboradores } from '@/lib/servidor/logistica'
import {
  conferenciaParada,
  devolverMissaoSemRecusa,
  enderecosDaMissao,
  entraNaChamada,
  entregarMissao,
  manterMissoes,
  metasDe,
  missaoNaFilaDesde,
  pausarMissaoPeloSistema,
  recusouHaPouco,
  temSinalRecente,
} from '@/lib/servidor/missoes-separacao'
import { distribuirTarefasLivres, ocupadosComTarefaLivre } from '@/lib/servidor/tarefas-livres'

type Resposta = { corpo: unknown; status?: number }

// ─── Regras gravadas ─────────────────────────────────────────────────────────

export function regrasConvocacaoDe(banco: Banco): RegrasConvocacao {
  const r = validarRegrasConvocacao((banco as { regrasConvocacao?: unknown }).regrasConvocacao ?? {})
  return 'regras' in r ? r.regras : REGRAS_CONVOCACAO_PADRAO
}

export function tratarRegrasConvocacao(banco: Banco, metodo: string, corpo: Record<string, unknown>): Resposta {
  if (metodo === 'GET') {
    return {
      corpo: {
        regras: regrasConvocacaoDe(banco),
        atividades: ATIVIDADES_LOGISTICA.filter((a) => ATIVIDADES_DO_COLETOR.includes(a.valor)),
        envelhecimentoMin: metasDe(banco).envelhecimentoMin,
      },
    }
  }
  if (metodo !== 'PUT' && metodo !== 'PATCH') throw new ErroLogistica('Ação não suportada.', 405)
  const r = validarRegrasConvocacao(corpo, regrasConvocacaoDe(banco))
  if ('erro' in r) throw new ErroLogistica(r.erro)
  ;(banco as { regrasConvocacao?: RegrasConvocacao }).regrasConvocacao = r.regras
  // Desligou a interrupção: os pedidos em aberto deixam de valer.
  if (!r.regras.interrupcaoAtiva) for (const p of interrupcoes(banco)) if (p.status === 'pedida') p.status = 'cancelada'
  return { corpo: { regras: r.regras } }
}

// ─── Fila de trabalho ────────────────────────────────────────────────────────

/** Um trabalho esperando alguém, de qualquer atividade do coletor. */
type Trabalho = TrabalhoNaFila & {
  descricao: string
  missao?: MissaoRegistro
  nota?: Registro
  requisicao?: Registro
}

const missoes = (banco: Banco) => colecao(banco, 'missoesSeparacao') as unknown as MissaoRegistro[]
const TAREFA_LIVRE = ['pendente', 'disponivel']
const TAREFA_COM_A_PESSOA = ['atribuida', 'em_execucao', 'pausada']

function filaDeTrabalho(banco: Banco, agora: Date): Trabalho[] {
  const envelhece = metasDe(banco).envelhecimentoMin
  const efetiva = (prioridade: number, desde: string) => prioridadeEfetiva(prioridade, desde, envelhece, agora)
  const fila: Trabalho[] = []
  for (const m of missoes(banco)) {
    if (m.status !== 'aguardando') continue
    const desde = missaoNaFilaDesde(m)
    const prioridade = Number(m.prioridade) || 3
    fila.push({ atividade: 'separacao', id: m.id, prioridade, prioridadeEfetiva: efetiva(prioridade, desde), desde, descricao: `Missão de separação nº ${m.numero}`, missao: m })
  }
  for (const r of notasAguardandoContagem(banco)) {
    const desde = String(r.naFilaContagemDesde ?? r.updatedAt ?? r.createdAt ?? '')
    const prioridade = Number(r.prioridadeContagem) || 3
    fila.push({ atividade: 'contagem_entrada', id: String(r.id), prioridade, prioridadeEfetiva: efetiva(prioridade, desde), desde, descricao: `Contagem da NF ${r.numeroNota ?? ''}`.trim(), nota: r })
  }
  for (const r of colecao(banco, 'requisicoes')) {
    const tipo = String(r.tipoOperacao) as AtividadeLogistica
    if (!ATIVIDADES_DO_DEPOSITO.includes(tipo) || r.responsavelId || !TAREFA_LIVRE.includes(String(r.status))) continue
    // Sem destino a ordem não pode ser feita: espera alguém preencher a ficha, sem travar quem está no coletor.
    if (!r.devolucaoId && faltaDestino(banco, r)) continue
    const desde = String(r.createdAt ?? '')
    const prioridade = Number(r.prioridade) || 3
    fila.push({ atividade: tipo, id: String(r.id), prioridade, prioridadeEfetiva: efetiva(prioridade, desde), desde, descricao: `${rotuloAtividade(tipo)} nº ${r.numero ?? ''}`.trim(), requisicao: r })
  }
  return fila
}

/** A pessoa pode pegar este trabalho? (a função do cargo é conferida na ordenação) */
function podePegar(banco: Banco, pessoaId: string, t: Trabalho, agora: Date): boolean {
  if (t.missao) return !recusouHaPouco(t.missao, pessoaId, agora) && trabalhaNosEnderecos(banco, pessoaId, enderecosDaMissao(banco, t.missao))
  if (t.nota) return (!t.nota.contagemResponsavelId || t.nota.contagemResponsavelId === pessoaId) && podeContarEntrada(banco, pessoaId)
  // Quem deu a baixa de uma devolução não guarda a mercadoria dela. E cada pessoa só recebe tarefa dos locais dela.
  return t.requisicao?.bloqueadoParaId !== pessoaId && trabalhaNosEnderecos(banco, pessoaId, [t.requisicao?.origemCodigo ?? t.requisicao?.destinoCodigo])
}

function candidatosDe(banco: Banco, pessoaId: string, fila: readonly Trabalho[], regras: RegrasConvocacao, agora: Date): Trabalho[] {
  return ordenarParaPessoa(
    fila.filter((t) => podePegar(banco, pessoaId, t, agora)),
    atividadesDaPessoa(banco, pessoaId),
    regras,
    agora
  )
}

// ─── Situação de cada pessoa ─────────────────────────────────────────────────

type Pessoa = { id: string; nome: string }

/** O trabalho que a pessoa está fazendo agora (o que uma interrupção pausaria). */
type TrabalhoAtual = { atividade: AtividadeLogistica; prioridade: number; descricao: string; missao?: MissaoRegistro; requisicao?: Registro; contando?: boolean }

const conferindo = (banco: Banco, pessoaId: string, agora: Date) =>
  missoes(banco).find((m) => m.status === 'concluida' && m.conferencia?.status === 'em_andamento' && m.conferencia.conferenteId === pessoaId && !conferenciaParada(m, agora))

export function trabalhoAtualDe(banco: Banco, pessoaId: string, agora = new Date()): TrabalhoAtual | null {
  const m = missoes(banco).find((x) => x.responsavelId === pessoaId && (x.status === 'em_execucao' || x.status === 'convocada'))
  if (m) return { atividade: 'separacao', prioridade: Number(m.prioridade) || 3, descricao: `missão de separação nº ${m.numero}`, missao: m }
  if (contagemAbertaDe(banco, pessoaId)) return { atividade: 'contagem_entrada', prioridade: 3, descricao: 'contagem de entrada', contando: true }
  const conferida = conferindo(banco, pessoaId, agora)
  if (conferida) return { atividade: 'conferencia', prioridade: 3, descricao: `conferência da separação nº ${conferida.numero}`, contando: true }
  const r = colecao(banco, 'requisicoes').find(
    (x) => x.responsavelId === pessoaId && ATIVIDADES_DO_DEPOSITO.includes(String(x.tipoOperacao) as AtividadeLogistica) && ['em_execucao', 'atribuida'].includes(String(x.status))
  )
  if (r) {
    const tipo = String(r.tipoOperacao) as AtividadeLogistica
    return { atividade: tipo, prioridade: Number(r.prioridade) || 3, descricao: `${rotuloAtividade(tipo).toLowerCase()} nº ${r.numero ?? ''}`.trim(), requisicao: r }
  }
  return null
}

/** Já tem um trabalho parado esperando por ela (pausa do operador ou de uma interrupção)? */
function temTrabalhoPausado(banco: Banco, pessoaId: string): boolean {
  return (
    missoes(banco).some((m) => m.responsavelId === pessoaId && m.status === 'pausada') ||
    colecao(banco, 'requisicoes').some((r) => r.responsavelId === pessoaId && r.status === 'pausada')
  )
}

function ultimoTermino(banco: Banco, pessoaId: string): string {
  const fins = [
    ...missoes(banco).filter((m) => m.responsavelId === pessoaId && m.concluidaEm).map((m) => String(m.concluidaEm)),
    ...colecao(banco, 'contagensEntrada').filter((s) => s.operadorId === pessoaId && s.finalizadoEm).map((s) => String(s.finalizadoEm)),
  ]
  return fins.sort().at(-1) ?? ''
}

// ─── Interrupções ────────────────────────────────────────────────────────────

type Interrupcao = Registro & {
  pessoaId: string
  pessoaNome: string
  atividade: AtividadeLogistica
  trabalhoId: string
  descricao: string
  /** O que a pessoa estava fazendo quando o pedido nasceu (texto para a tela). */
  trabalhoAtual: string
  pedidaEm: string
  prazoEm: string
  status: 'pedida' | 'atendida' | 'expirada' | 'cancelada'
}

const interrupcoes = (banco: Banco) => colecao(banco, 'interrupcoesLogistica') as Interrupcao[]

/** O pedido de interrupção em aberto para a pessoa (o que o coletor mostra). */
export function interrupcaoPendenteDe(banco: Banco, pessoaId: string) {
  const p = interrupcoes(banco).find((x) => x.pessoaId === pessoaId && x.status === 'pedida')
  if (!p) return null
  return { id: String(p.id), atividade: p.atividade, descricao: p.descricao, trabalhoAtual: p.trabalhoAtual, pedidaEm: p.pedidaEm, prazoEm: p.prazoEm }
}

/**
 * `noAparelho`: quem está com o sistema aberto agora, em qualquer tela (quem executa uma tarefa
 * do depósito está na tela da tarefa, não na Minha missão). `livres`: quem está disponível e sem trabalho.
 */
function pedirInterrupcoes(banco: Banco, fila: readonly Trabalho[], noAparelho: readonly Pessoa[], livres: ReadonlySet<string>, regras: RegrasConvocacao, agora: Date) {
  const lista = interrupcoes(banco)
  const t0 = agora.getTime()
  for (const p of lista) {
    if (p.status !== 'pedida') continue
    // O trabalho já foi pego por alguém livre (ou saiu da fila): o pedido perde o sentido.
    if (!fila.some((t) => t.id === p.trabalhoId && t.atividade === p.atividade)) p.status = 'cancelada'
    else if (new Date(p.prazoEm).getTime() <= t0 || !temSinalRecente(p.pessoaId, t0)) p.status = 'expirada'
  }
  if (!regras.interrupcaoAtiva) return
  const criticos = fila.filter(ehCritico)
  for (const t of criticos) {
    if (t.nota?.contagemResponsavelId) continue
    if (lista.some((p) => p.status === 'pedida' && p.trabalhoId === t.id)) continue
    const faz = (pessoaId: string) => atividadesDaPessoa(banco, pessoaId).includes(t.atividade) && podePegar(banco, pessoaId, t, agora)
    // Há alguém livre que faz: o trabalho já está sendo oferecido a essa pessoa, ninguém para.
    if (noAparelho.some((p) => livres.has(p.id) && faz(p.id))) continue
    const candidatos = noAparelho
      .filter((p) => !livres.has(p.id) && faz(p.id))
      .filter((p) => !lista.some((x) => x.pessoaId === p.id && (x.status === 'pedida' || (x.status === 'expirada' && x.trabalhoId === t.id))))
      .filter((p) => !temTrabalhoPausado(banco, p.id))
      .map((p) => ({ pessoa: p, atual: trabalhoAtualDe(banco, p.id) }))
      .filter((c): c is { pessoa: Pessoa; atual: TrabalhoAtual } => !!c.atual && !c.atual.contando && !ehCritico(c.atual) && regraDaAtividade(regras, c.atual.atividade).podeSerInterrompida)
      // Para quem está no trabalho menos urgente.
      .sort((a, b) => b.atual.prioridade - a.atual.prioridade)
    const escolhido = candidatos[0]
    if (!escolhido) continue
    lista.push({
      id: novoId(),
      pessoaId: escolhido.pessoa.id,
      pessoaNome: escolhido.pessoa.nome,
      atividade: t.atividade,
      trabalhoId: t.id,
      descricao: t.descricao,
      trabalhoAtual: escolhido.atual.descricao,
      pedidaEm: agora.toISOString(),
      prazoEm: new Date(t0 + regras.prazoInterrupcaoSeg * 1000).toISOString(),
      status: 'pedida',
    })
  }
}

/** O operador confirmou: o trabalho dele fica pausado e o crítico passa a ser dele. */
export function atenderInterrupcao(banco: Banco, usuario: Registro, agora = new Date()): Resposta {
  const pessoa = { id: String(usuario.id), nome: String(usuario.nome ?? '') }
  const pedido = interrupcoes(banco).find((x) => x.pessoaId === pessoa.id && x.status === 'pedida')
  if (!pedido) throw new ErroLogistica('Não há tarefa crítica esperando por você.', 409)
  const fila = filaDeTrabalho(banco, agora)
  const t = fila.find((x) => x.id === pedido.trabalhoId && x.atividade === pedido.atividade)
  if (!t || !podePegar(banco, pessoa.id, t, agora)) {
    pedido.status = 'cancelada'
    throw new ErroLogistica('Esta tarefa crítica já foi atendida por outra pessoa. Continue o seu trabalho.', 409)
  }
  const motivo = `Tarefa crítica: ${t.descricao}`
  const atual = trabalhoAtualDe(banco, pessoa.id)
  if (atual?.contando) throw new ErroLogistica(`Termine a ${atual.descricao} antes de atender a tarefa crítica.`, 409)
  if (atual?.missao) {
    if (atual.missao.status === 'convocada') devolverMissaoSemRecusa(banco, atual.missao, motivo, agora)
    else pausarMissaoPeloSistema(banco, atual.missao, motivo, pedido.id as string, agora)
  } else if (atual?.requisicao && atual.requisicao.status === 'em_execucao') {
    atual.requisicao.pausadoEm = agora.toISOString()
    atual.requisicao.interrompidaPor = pedido.id
    eventoRequisicao(atual.requisicao, 'pausar', 'pausada', null, motivo)
  }
  if (t.missao) entregarMissao(banco, t.missao, pessoa, fila.flatMap((x) => (x.missao ? [x.missao] : [])), new Set(), agora, true)
  else if (t.nota) convocarNotaPara(t.nota, pessoa, agora)
  else if (t.requisicao) {
    t.requisicao.responsavelId = pessoa.id
    t.requisicao.responsavelNome = pessoa.nome
    eventoRequisicao(t.requisicao, 'convocar', 'atribuida', null, `Tarefa crítica entregue a ${pessoa.nome}${atual ? `, que parou a ${atual.descricao}` : ''}.`)
  }
  pedido.status = 'atendida'
  pedido.atendidaEm = agora.toISOString()
  return { corpo: { ok: true, atividade: t.atividade, trabalhoId: t.id, descricao: t.descricao } }
}

// ─── Convocação ──────────────────────────────────────────────────────────────

/**
 * Roda a convocação: arruma as filas, entrega a cada pessoa livre e disponível no coletor o
 * melhor trabalho para ela e, sobrando trabalho crítico sem ninguém livre, pede a interrupção.
 * Tarefa do depósito não é reservada: a pessoa vê a oferta no coletor e quem começa primeiro fica.
 */
export function convocarEquipe(banco: Banco, agora = new Date()): { missoes: number; contagens: number } {
  const t0 = agora.getTime()
  manterMissoes(banco, agora)
  atualizarChamadas(banco, agora)
  const regras = regrasConvocacaoDe(banco)
  const fila = filaDeTrabalho(banco, agora)
  const comMissao = new Set(missoes(banco).filter((m) => MISSAO_COM_OPERADOR.includes(m.status)).map((m) => String(m.responsavelId ?? '')))
  const noTurno = situacaoDosColaboradores(banco, ATIVIDADES_DO_COLETOR).filter((c) => c.noTurno)
  const presentes = noTurno.filter((c) => entraNaChamada(banco, c.id, agora))
  const emChamada = ocupadosComChamada(banco)
  const emTarefaLivre = ocupadosComTarefaLivre(banco)
  const livres = presentes
    .filter((c) => c.livre && !comMissao.has(c.id) && !contagemAbertaDe(banco, c.id) && !emChamada.has(c.id) && !emTarefaLivre.has(c.id) && !conferindo(banco, c.id, agora))
    .sort((a, b) => ultimoTermino(banco, a.id).localeCompare(ultimoTermino(banco, b.id)))
  const semTrabalho = new Set(livres.map((c) => c.id))
  // Nota convocada e não começada: se a pessoa saiu do coletor ou pegou outro trabalho, volta à fila.
  for (const t of fila) if (t.nota?.contagemResponsavelId && !semTrabalho.has(String(t.nota.contagemResponsavelId))) porNaFilaDaContagem(t.nota)
  const tomados = new Set<Trabalho>()
  const absorvidas = new Set<string>()
  const filaDeMissoes = fila.flatMap((t) => (t.missao ? [t.missao] : []))
  let nMissoes = 0
  let nContagens = 0
  for (const pessoa of livres) {
    const disponiveis = fila.filter((t) => !tomados.has(t) && !(t.missao && absorvidas.has(t.missao.id)))
    const melhor = candidatosDe(banco, pessoa.id, disponiveis, regras, agora)[0]
    // Nota convocada e ainda não começada: se agora há trabalho melhor para a pessoa, a nota volta à fila.
    for (const t of disponiveis) if (t.nota && t.nota.contagemResponsavelId === pessoa.id && t !== melhor) porNaFilaDaContagem(t.nota)
    if (!melhor) continue
    if (melhor.missao) {
      entregarMissao(banco, melhor.missao, pessoa, filaDeMissoes, absorvidas, agora)
      tomados.add(melhor)
      semTrabalho.delete(pessoa.id)
      nMissoes++
    } else if (melhor.nota) {
      if (melhor.nota.contagemResponsavelId !== pessoa.id) {
        convocarNotaPara(melhor.nota, pessoa, agora)
        nContagens++
      }
      tomados.add(melhor)
      semTrabalho.delete(pessoa.id)
    }
  }
  const sobrou = fila.filter((t) => !tomados.has(t) && !(t.missao && absorvidas.has(t.missao.id)))
  pedirInterrupcoes(banco, sobrou, noTurno.filter((c) => temSinalRecente(c.id, t0)), semTrabalho, regras, agora)

  // Sem trabalho operacional para ninguém: hora das tarefas livres.
  const temOferta = (id: string) => candidatosDe(banco, id, sobrou, regras, agora).length > 0
  const parados = livres.filter((c) => semTrabalho.has(c.id) && !temOferta(c.id))
  const semNada = new Set(parados.map((c) => c.id))
  const comNota = new Set(fila.map((t) => t.nota?.contagemResponsavelId).filter(Boolean))
  const trabalhando = noTurno.filter((c) => trabalhoAtualDe(banco, c.id, agora) || emChamada.has(c.id) || comNota.has(c.id) || (semTrabalho.has(c.id) && !semNada.has(c.id)))
  distribuirTarefasLivres(
    banco,
    {
      livres: parados,
      ocupados: new Set(trabalhando.map((c) => c.id)),
      todosLivres: !trabalhando.length,
      filaVazia: !noTurno.some((c) => temOferta(c.id)),
    },
    agora
  )
  return { missoes: nMissoes, contagens: nContagens }
}

// ─── Oferta do depósito no coletor ───────────────────────────────────────────

export type TarefaDoDeposito = {
  id: string
  numero: number
  tipoOperacao: string
  prioridade: number
  status: string
  produtoNome: string | null
  produtoSku: string | null
  quantidade: number | null
  origemCodigo: string | null
  destinoCodigo: string | null
  observacao: string | null
  /** Já está com a pessoa (atribuída, em execução ou pausada). */
  minha: boolean
}

/**
 * A tarefa do depósito que o coletor mostra: primeiro a que já é da pessoa (em execução, depois
 * a mais urgente); senão a melhor tarefa livre para ela, pela mesma ordenação da convocação.
 * Devolve também quantas tarefas livres ela pode pegar.
 */
export function proximaTarefaDoDeposito(banco: Banco, pessoaId: string, agora = new Date()): { tarefa: TarefaDoDeposito | null; fila: number } {
  const livres = candidatosDe(
    banco,
    pessoaId,
    filaDeTrabalho(banco, agora).filter((t) => t.requisicao),
    regrasConvocacaoDe(banco),
    agora
  )
  const ordemStatus = ['em_execucao', 'atribuida', 'pausada']
  const minhas = colecao(banco, 'requisicoes')
    .filter((r) => r.responsavelId === pessoaId && ATIVIDADES_DO_DEPOSITO.includes(String(r.tipoOperacao) as AtividadeLogistica) && TAREFA_COM_A_PESSOA.includes(String(r.status)))
    .sort(
      (a, b) =>
        Number(b.status === 'em_execucao') - Number(a.status === 'em_execucao') ||
        (Number(a.prioridade) || 3) - (Number(b.prioridade) || 3) ||
        ordemStatus.indexOf(String(a.status)) - ordemStatus.indexOf(String(b.status))
    )
  const r = minhas[0] ?? livres[0]?.requisicao
  if (!r) return { tarefa: null, fila: 0 }
  return {
    fila: livres.length,
    tarefa: {
      id: String(r.id),
      numero: Number(r.numero),
      tipoOperacao: String(r.tipoOperacao),
      prioridade: Number(r.prioridade) || 3,
      status: String(r.status),
      produtoNome: (r.produtoNome as string) ?? null,
      produtoSku: (r.produtoSku as string) ?? null,
      quantidade: r.quantidade != null ? Number(r.quantidade) : null,
      origemCodigo: (r.origemCodigo as string) ?? null,
      destinoCodigo: (r.destinoCodigo as string) ?? null,
      observacao: (r.observacao as string) ?? null,
      minha: r.responsavelId === pessoaId,
    },
  }
}
