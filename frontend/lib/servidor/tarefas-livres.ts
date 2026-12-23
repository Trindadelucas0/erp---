/**
 * Tarefas livres na API local (regras em lib/tarefas-livres.ts). Quem decide a hora de mandar é a
 * convocação (lib/servidor/convocacao.ts): ela chama `distribuirTarefasLivres` depois de entregar
 * o trabalho operacional.
 *
 *   GET    /tarefas-livres                    → { tarefas, abertas, feitas }   (supervisor)
 *   POST   /tarefas-livres                    → cria                           (supervisor)
 *   PUT    /tarefas-livres/:id                → altera                         (supervisor)
 *   DELETE /tarefas-livres/:id                → exclui o cadastro              (supervisor)
 *   GET    /tarefas-livres/minha              → { tarefa }                     (operador)
 *   POST   /tarefas-livres/minha/{comecar|recusar|terminar}                    (operador)
 */
import { estaNoTurno, hojeLocal } from '@/lib/logistica'
import {
  TAREFA_LIVRE_ABERTA,
  minutosTrabalhados,
  proximoDia,
  validarTarefaLivre,
  type CadastroTarefaLivre,
  type ExecucaoTarefaLivre,
} from '@/lib/tarefas-livres'
import { colecao, novoId, type Banco, type Registro } from '@/lib/servidor/banco-json'
import { funcoesLogisticaDe } from '@/lib/servidor/funcoes-logistica'
import { ErroLogistica, eventoRequisicao } from '@/lib/servidor/logistica'
import { parametrosLogisticaDe } from '@/lib/servidor/parametros-logistica'

type Resposta = { corpo: unknown; status?: number }
type Pessoa = { id: string; nome: string }

/** Quem não aceitou não é chamado de novo para a mesma tarefa neste tempo. */
const DESCANSO_APOS_RECUSA_MS = 30 * 60_000

const cadastros = (banco: Banco) => colecao(banco, 'tarefasLivres') as unknown as CadastroTarefaLivre[]
const execucoes = (banco: Banco) => colecao(banco, 'tarefasLivresExecucoes') as unknown as ExecucaoTarefaLivre[]
const aberta = (e: ExecucaoTarefaLivre) => TAREFA_LIVRE_ABERTA.includes(e.status)

export function tarefaLivreDe(banco: Banco, pessoaId: string): ExecucaoTarefaLivre | undefined {
  const minhas = execucoes(banco).filter((e) => e.pessoaId === pessoaId && aberta(e))
  return minhas.find((e) => e.status === 'em_execucao') ?? minhas.find((e) => e.status === 'oferecida') ?? minhas[0]
}

function novaExecucao(banco: Banco, t: Pick<CadastroTarefaLivre, 'id' | 'oQueFazer' | 'instrucoes' | 'minutosEstimados' | 'funcaoIds'>, agora: Date, requisicaoId: string | null = null) {
  execucoes(banco).push({
    id: novoId(),
    tarefaId: t.id,
    oQueFazer: t.oQueFazer,
    instrucoes: t.instrucoes,
    minutosEstimados: t.minutosEstimados,
    funcaoIds: [...t.funcaoIds],
    status: 'aguardando',
    pessoaId: null,
    pessoaNome: null,
    prazoAceiteEm: null,
    recusas: [],
    iniciadaEm: null,
    pausas: [],
    terminadaEm: null,
    criadaEm: agora.toISOString(),
    requisicaoId,
  })
}

/** Cria as execuções que já venceram e traz para cá as requisições de Limpeza, que ninguém era chamado para fazer. */
function manterExecucoes(banco: Banco, agora: Date) {
  const hoje = hojeLocal(agora)
  for (const t of cadastros(banco)) {
    if (!t.ativa || !t.proximaEm || t.proximaEm > hoje) continue
    if (!execucoes(banco).some((e) => e.tarefaId === t.id && aberta(e))) novaExecucao(banco, t, agora)
    // A próxima só é marcada quando esta terminar: tarefa atrasada não acumula.
    t.proximaEm = null
  }
  for (const r of colecao(banco, 'requisicoes')) {
    if (r.tipoOperacao !== 'limpeza') continue
    const ligada = execucoes(banco).find((e) => e.requisicaoId === r.id && aberta(e))
    if (['concluida', 'cancelada'].includes(String(r.status))) {
      if (ligada) ligada.status = 'cancelada'
    } else if (ligada && r.responsavelId && !ligada.iniciadaEm) {
      // Alguém pegou a requisição pela lista: não manda outra pessoa fazer a mesma limpeza.
      ligada.status = 'cancelada'
    } else if (!ligada && !r.responsavelId && ['pendente', 'disponivel'].includes(String(r.status))) {
      const onde = r.origemCodigo ? ` em ${r.origemCodigo}` : ''
      novaExecucao(banco, { id: `requisicao-${r.id}`, oQueFazer: `Limpeza${onde} (requisição nº ${r.numero})`, instrucoes: String(r.observacao ?? '') || null, minutosEstimados: null, funcaoIds: [] }, agora, String(r.id))
    }
  }
}

function soltar(e: ExecucaoTarefaLivre, agora: Date) {
  if (e.pessoaId) e.recusas.push({ pessoaId: e.pessoaId, em: agora.toISOString() })
  // Já começada: continua reservada a quem começou só enquanto a pessoa aceita voltar.
  e.status = 'aguardando'
  e.pessoaId = null
  e.pessoaNome = null
  e.prazoAceiteEm = null
}

function pausar(e: ExecucaoTarefaLivre, agora: Date) {
  if (e.status === 'em_execucao') e.pausas.push({ inicio: agora.toISOString(), fim: null })
  // Só ofertada e já chegou trabalho: volta à fila sem contar como recusa.
  if (e.status === 'oferecida' && !e.iniciadaEm) Object.assign(e, { status: 'aguardando', pessoaId: null, pessoaNome: null, prazoAceiteEm: null })
  else e.status = 'pausada'
}

/** Tempo fora do turno (almoço) em que a tarefa parada continua guardada para quem começou. */
const GUARDA_FORA_DO_TURNO_MS = 2 * 60 * 60_000

/** Quem estava com a tarefa foi embora: pausa e, se não voltar, ela segue para outra pessoa. */
function acompanharDono(banco: Banco, e: ExecucaoTarefaLivre, agora: Date) {
  if (!e.pessoaId) return
  const hoje = hojeLocal(agora)
  const f = colecao(banco, 'funcionarios').find((x) => x.id === e.pessoaId)
  const batidas = colecao(banco, 'registrosPonto').find((r) => r.funcionarioId === e.pessoaId && r.data === hoje)?.batidas as string[] | undefined
  const saiuDaEmpresa = !f || f.ativo === false || (!!f.dataDesligamento && String(f.dataDesligamento) <= hoje)
  const foraDoTurno = !!batidas?.length && !estaNoTurno(batidas)
  if (foraDoTurno && e.status !== 'pausada') pausar(e, agora)
  const parou = e.pausas.at(-1)
  const desde = parou && !parou.fim ? parou.inicio : e.iniciadaEm
  const deOutroDia = !!e.iniciadaEm && !!desde && hojeLocal(new Date(desde)) < hoje
  const naoVoltou = foraDoTurno && !!desde && agora.getTime() - new Date(desde).getTime() > GUARDA_FORA_DO_TURNO_MS
  if (!saiuDaEmpresa && !deOutroDia && !naoVoltou) return
  if (e.status === 'em_execucao') e.pausas.push({ inicio: agora.toISOString(), fim: null })
  Object.assign(e, { status: 'aguardando', pessoaId: null, pessoaNome: null, prazoAceiteEm: null })
}

function podeReceber(banco: Banco, e: ExecucaoTarefaLivre, pessoaId: string, agora: Date): boolean {
  if (e.recusas.some((r) => r.pessoaId === pessoaId && agora.getTime() - new Date(r.em).getTime() < DESCANSO_APOS_RECUSA_MS)) return false
  if (!e.funcaoIds.length) return true
  const pessoa = colecao(banco, 'funcionarios').find((f) => f.id === pessoaId)
  const cargo = colecao(banco, 'cargos').find((c) => c.id === pessoa?.cargoId)
  const funcoes = (cargo?.funcoes as string[] | undefined) ?? []
  return e.funcaoIds.some((id) => funcoes.includes(id))
}

/** Pessoas ocupadas com tarefa livre que o trabalho operacional não pode tirar dela (parâmetro "terminar"). */
export function ocupadosComTarefaLivre(banco: Banco): Set<string> {
  if (parametrosLogisticaDe(banco).trabalhoDuranteTarefaLivre === 'pausar') return new Set()
  return new Set(execucoes(banco).filter((e) => e.status === 'em_execucao' && e.pessoaId).map((e) => String(e.pessoaId)))
}

/**
 * Manda as tarefas livres.
 * `livres`: disponíveis e sem nenhum trabalho, na ordem de quem está parado há mais tempo.
 * `ocupados`: quem recebeu ou está com trabalho operacional.
 * `todosLivres`: ninguém do turno está trabalhando. `filaVazia`: não há trabalho que alguém do turno faça.
 */
export function distribuirTarefasLivres(
  banco: Banco,
  s: { livres: readonly Pessoa[]; ocupados: ReadonlySet<string>; todosLivres: boolean; filaVazia: boolean },
  agora: Date
) {
  manterExecucoes(banco, agora)
  const p = parametrosLogisticaDe(banco)
  const abertas = execucoes(banco).filter(aberta)
  for (const e of abertas) {
    acompanharDono(banco, e, agora)
    if (e.status === 'oferecida' && e.prazoAceiteEm && new Date(e.prazoAceiteEm).getTime() <= agora.getTime()) soltar(e, agora)
    if (e.pessoaId && e.status !== 'pausada' && s.ocupados.has(e.pessoaId)) pausar(e, agora)
  }

  // Desde quando a equipe está parada. Só grava na mudança, para a consulta não regravar o banco à toa.
  const guarda = banco as { equipeLivreDesde?: string | null }
  const calmo = s.filaVazia && (p.envioTarefaLivre === 'pessoa_livre' || s.todosLivres)
  if (!calmo) {
    if (guarda.equipeLivreDesde) guarda.equipeLivreDesde = null
    return
  }
  if (!guarda.equipeLivreDesde) guarda.equipeLivreDesde = agora.toISOString()
  const comTarefa = new Set(abertas.filter((e) => ['oferecida', 'em_execucao'].includes(e.status)).map((e) => e.pessoaId))
  const oferecer = (e: ExecucaoTarefaLivre, pessoa: Pessoa) => {
    e.status = 'oferecida'
    e.pessoaId = pessoa.id
    e.pessoaNome = pessoa.nome
    e.prazoAceiteEm = new Date(agora.getTime() + p.prazoAceitarSeg * 1000).toISOString()
    comTarefa.add(pessoa.id)
  }
  // Quem parou por causa do trabalho volta à tarefa dele assim que fica livre, sem nova espera.
  for (const e of abertas) {
    if (e.status !== 'pausada') continue
    const dono = s.livres.find((x) => x.id === e.pessoaId)
    if (dono && !comTarefa.has(dono.id)) oferecer(e, dono)
  }
  if (agora.getTime() - new Date(guarda.equipeLivreDesde).getTime() < p.esperaTarefaLivreMin * 60_000) return
  for (const e of abertas.filter((x) => x.status === 'aguardando').sort((a, b) => a.criadaEm.localeCompare(b.criadaEm))) {
    const pessoa = s.livres.find((x) => !comTarefa.has(x.id) && podeReceber(banco, e, x.id, agora))
    if (pessoa) oferecer(e, pessoa)
  }
}

const paraOperador = (e: ExecucaoTarefaLivre | undefined, agora: Date) =>
  e
    ? {
        id: e.id,
        oQueFazer: e.oQueFazer,
        instrucoes: e.instrucoes,
        minutosEstimados: e.minutosEstimados,
        status: e.status,
        prazoAceiteEm: e.prazoAceiteEm,
        iniciadaEm: e.iniciadaEm,
        minutos: minutosTrabalhados(e, agora),
      }
    : null

export function minhaTarefaLivre(banco: Banco, pessoaId: string, agora = new Date()) {
  return paraOperador(tarefaLivreDe(banco, pessoaId), agora)
}

function terminar(banco: Banco, e: ExecucaoTarefaLivre, usuario: Registro, agora: Date) {
  e.status = 'concluida'
  e.terminadaEm = agora.toISOString()
  e.prazoAceiteEm = null
  const cadastro = cadastros(banco).find((t) => t.id === e.tarefaId)
  if (cadastro) {
    cadastro.proximaEm = proximoDia(cadastro.repetir, hojeLocal(agora))
    if (!cadastro.proximaEm) cadastro.ativa = false
  }
  const r = e.requisicaoId ? colecao(banco, 'requisicoes').find((x) => x.id === e.requisicaoId) : undefined
  if (r) {
    r.responsavelId = usuario.id
    r.responsavelNome = usuario.nome ?? null
    r.iniciadoEm = r.iniciadoEm ?? e.iniciadaEm
    r.concluidoEm = e.terminadaEm
    eventoRequisicao(r, 'concluir', 'concluida', usuario, 'Feita como tarefa livre.')
  }
}

function acaoDoOperador(banco: Banco, acao: string | undefined, corpo: Record<string, unknown>, usuario: Registro, agora: Date): Resposta {
  const pessoaId = String(usuario.id)
  const e = execucoes(banco).find((x) => x.pessoaId === pessoaId && aberta(x) && (!corpo.id || x.id === corpo.id))
  if (!e) throw new ErroLogistica('Esta tarefa não está mais com você.', 409)
  if (acao === 'comecar') {
    if (e.status !== 'oferecida') throw new ErroLogistica('Esta tarefa não está esperando a sua confirmação.', 409)
    e.status = 'em_execucao'
    e.iniciadaEm = e.iniciadaEm ?? agora.toISOString()
    e.prazoAceiteEm = null
    for (const p of e.pausas) p.fim = p.fim ?? agora.toISOString()
  } else if (acao === 'recusar') {
    if (e.status !== 'oferecida') throw new ErroLogistica('Você já começou esta tarefa.', 409)
    soltar(e, agora)
  } else if (acao === 'terminar') {
    if (e.status !== 'em_execucao') throw new ErroLogistica('Comece a tarefa antes de terminar.', 409)
    terminar(banco, e, usuario, agora)
  } else throw new ErroLogistica('Ação não suportada.', 405)
  return { corpo: { tarefa: minhaTarefaLivre(banco, pessoaId, agora) } }
}

export function tratarTarefasLivres(
  banco: Banco,
  metodo: string,
  segmentos: string[],
  corpo: Record<string, unknown>,
  usuario: Registro,
  acesso: { supervisor: boolean },
  agora = new Date()
): Resposta {
  const [, id, acao] = segmentos
  if (id === 'minha') {
    if (metodo === 'GET') return { corpo: { tarefa: minhaTarefaLivre(banco, String(usuario.id), agora) } }
    if (metodo === 'POST') return acaoDoOperador(banco, acao, corpo, usuario, agora)
    throw new ErroLogistica('Ação não suportada.', 405)
  }
  if (!acesso.supervisor) throw new ErroLogistica('Só o supervisor da logística cuida das tarefas livres.', 403)
  if (metodo === 'GET' && !id) {
    const nomes = new Map(funcoesLogisticaDe(banco).map((f) => [f.id, f.nome]))
    const paraTela = (e: ExecucaoTarefaLivre) => ({ ...e, recusas: undefined, minutos: minutosTrabalhados(e, agora) })
    return {
      corpo: {
        tarefas: cadastros(banco).map((t) => ({ ...t, funcoes: t.funcaoIds.map((f) => nomes.get(f) ?? 'Função excluída') })),
        abertas: execucoes(banco).filter(aberta).map(paraTela),
        feitas: execucoes(banco)
          .filter((e) => e.status === 'concluida')
          .sort((a, b) => String(b.terminadaEm).localeCompare(String(a.terminadaEm)))
          .slice(0, 50)
          .map(paraTela),
      },
    }
  }
  const lista = cadastros(banco)
  const ler = (entrada: Record<string, unknown>) => {
    const r = validarTarefaLivre(entrada, funcoesLogisticaDe(banco).map((f) => f.id))
    if ('erro' in r) throw new ErroLogistica(r.erro)
    return r.dados
  }
  if (metodo === 'POST' && !id) {
    const nova: CadastroTarefaLivre = { id: novoId(), ...ler(corpo), proximaEm: hojeLocal(agora), criadaPor: String(usuario.nome ?? ''), criadaEm: agora.toISOString() }
    lista.push(nova)
    manterExecucoes(banco, agora)
    return { corpo: { tarefa: nova }, status: 201 }
  }
  const indice = lista.findIndex((t) => t.id === id)
  if (indice < 0) throw new ErroLogistica('Tarefa livre não encontrada.', 404)
  const atual = lista[indice]
  const pendentes = execucoes(banco).filter((e) => e.tarefaId === atual.id && aberta(e))
  if (metodo === 'PUT' || metodo === 'PATCH') {
    const dados = ler({ ...atual, ...corpo })
    const religou = dados.ativa && !atual.ativa
    Object.assign(atual, dados)
    if (!dados.ativa) for (const e of pendentes) if (!e.iniciadaEm) e.status = 'cancelada'
    if (religou && !pendentes.length) atual.proximaEm = hojeLocal(agora)
    // Quem ainda não começou já recebe o texto novo.
    for (const e of pendentes) if (!e.iniciadaEm) Object.assign(e, { oQueFazer: dados.oQueFazer, instrucoes: dados.instrucoes, minutosEstimados: dados.minutosEstimados, funcaoIds: [...dados.funcaoIds] })
    return { corpo: { tarefa: atual } }
  }
  if (metodo === 'DELETE') {
    for (const e of pendentes) e.status = 'cancelada'
    lista.splice(indice, 1)
    return { corpo: { ok: true } }
  }
  throw new ErroLogistica('Ação não suportada.', 405)
}
