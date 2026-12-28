/**
 * Logística na API local: requisições (separação com bipagem), distribuição automática
 * para quem está livre, totem de retirada e lista de entregas. Ver lib/logistica.ts.
 *
 * Rotas:
 *   GET    /requisicoes?fila=minha|todas&tipo=&status=   → { itens, total, resumoPorStatus }
 *   GET    /requisicoes/:id                               → { requisicao }
 *   POST   /requisicoes                                   → cria (manual)
 *   PATCH  /requisicoes/:id                               → atribui / ajusta
 *   POST   /requisicoes/:id/{iniciar|pausar|retomar|concluir|cancelar|bipar}
 *   GET    /logistica/entregas | /logistica/balcao | /logistica/colaboradores
 *   PUT    /logistica/pedidos/:id/agendamento             → { data, hora, periodo }
 *   POST   /logistica/pedidos/:id/separacao               → libera a separação agora
 *   POST   /logistica/pedidos/:id/entregue                → confirma a entrega
 *   POST   /logistica/pedidos/:id/cliente-chegou          → o cliente está no balcão para retirar
 *   GET    /logistica/pedidos                             → todos, com quem está cada um
 *   GET    /logistica/retirada?busca=                     → pedidos para o totem
 *   POST   /logistica/retirada/:pedidoId                  → cliente pediu a retirada no totem
 */
import { diaBrasilia } from '@/lib/data-brasilia'
import {
  confereEndereco,
  confereProduto,
  lerCodigoProduto,
  entregaLiberadaParaSeparar,
  estaNoTurno,
  etapaDoPedido,
  hojeLocal,
  modalidadeDoPedido,
  prioridadeDaSeparacao,
  ROTULO_ETAPA,
  validarAgendamento,
} from '@/lib/logistica'
import { ATIVIDADES_DO_DEPOSITO, rotuloAtividade, type AtividadeLogistica } from '@/lib/funcoes-logistica'
import { atividadesDaPessoa, atividadesDoCargo } from '@/lib/servidor/funcoes-logistica'
import { faltaDeEstoque, itensQueSaem, produtoDoItem, saldosDoProduto } from '@/lib/servidor/estoque'
import { itensPorSeparar, textoPorSeparar } from '@/lib/servidor/cobertura-separacao'
import { areaDoEndereco, defeitoComGuardaCancelada, galpaoDoEndereco, nomeDoGalpao } from '@/lib/servidor/caminho-wms'
import { aoCancelarGuardaDaDevolucao, aoGuardarDevolucao, aoReabrirGuardaDaDevolucao, pendenciaDaGuardaComProblema, reencaminharGuardaDaDevolucao } from '@/lib/servidor/devolucoes'
import { validarQualidade } from '@/lib/devolucoes'
import { colecao, novoId, proximoNumero, type Banco, type Registro } from '@/lib/servidor/banco-json'
import { acharPedidoDaLogistica, pedidosDaLogistica } from '@/lib/servidor/partes-pedido'
import { devolverItemAMissao, missaoDaRequisicao, separacaoTravadaNaMissao } from '@/lib/servidor/missoes-separacao'
import { convocarEquipe, proximaTarefaDoDeposito, regrasConvocacaoDe } from '@/lib/servidor/convocacao'
import {
  alocarSeparacao,
  aoConcluirRequisicaoEndereco,
  criarDevolucaoAoEndereco,
  enderecoControlado,
  faltaDestino,
  idDoEndereco,
  levarParaExpedicao,
  moverSaldo,
  outraChegadaDaTransferencia,
  porEmTransito,
  saldoForaDeUso,
  saldoNoEndereco,
  talvezRepor,
} from '@/lib/servidor/estoque-enderecos'
import { criarRestoDaGuarda, lerQuantidadeExecutada, MOVEM_SALDO, problemaDaQuantidadePedida } from '@/lib/servidor/quantidade-requisicao'
import { arredQtd } from '@/lib/missoes-separacao'
import { textosContemTodosTermos } from '@/lib/normalizar-busca'
import { formatarNumeroRequisicao, rotuloNfDaRequisicao } from '@/lib/requisicoes-wms'
import { outroDestinoDaGuarda, sugerirEnderecoGuarda } from '@/lib/servidor/wms-operacoes'
import { hojeDataCivil, retiradaVencida } from '@/lib/entrega-agendada'
import { encomendasQueChegaram } from '@/lib/servidor/chamadas-logistica'
import { chamarNoPainel, gerarTokenDoPainel, tokenDoPainel } from '@/lib/servidor/painel-cliente'
import { numeroRecebido } from '@/lib/numero-brasileiro'
import { entregasLiberadasAte } from '@/lib/parametros-logistica'
import { pedidosDaTela } from '@/lib/servidor/painel-logistica'
import { parametrosLogisticaDe } from '@/lib/servidor/parametros-logistica'

const MENSAGEM_TOTEM_RETIRADA_VENCIDA = 'O prazo para retirar este pedido venceu. Procure o balcão.'

export class ErroLogistica extends Error {
  constructor(mensagem: string, public status = 400) {
    super(mensagem)
  }
}

type Resposta = { corpo: unknown; status?: number }

const ATIVAS = ['pendente', 'disponivel', 'atribuida', 'em_execucao', 'pausada']
const OCUPANDO = ['atribuida', 'em_execucao', 'pausada']
/** Ordem parada esperando alguém decidir (falta) ou liberar (bloqueada): segura o pedido. */
const PARADAS = ['falta', 'bloqueada']

const CONFERENCIAS = ['Origem', 'Produto', 'Destino', 'Quantidade'].flatMap((e) => [`conferido${e}Em`, `conferido${e}Valor`])

const agora = () => new Date().toISOString()
const digitos = (t: unknown) => String(t ?? '').replace(/\D/g, '')


export function eventoRequisicao(req: Registro, acao: string, para: string, usuario: Registro | null, motivo: string | null = null) {
  evento(req, acao, para, usuario, motivo)
}

function evento(req: Registro, acao: string, para: string, usuario: Registro | null, motivo: string | null = null) {
  const eventos = (req.eventos as Registro[] | undefined) ?? []
  eventos.push({
    id: novoId(),
    acao,
    deStatus: (req.status as string) ?? null,
    paraStatus: para,
    motivo,
    usuarioId: String(usuario?.id ?? 'sistema'),
    usuarioNome: String(usuario?.nome ?? 'Sistema'),
    createdAt: agora(),
  })
  req.eventos = eventos
  req.status = para
  req.updatedAt = agora()
}

function enderecoDoProduto(produto: Registro | undefined): string | null {
  const lista = (produto?.enderecosEstoque as { endereco?: string }[] | undefined) ?? []
  return lista.find((e) => e.endereco?.trim())?.endereco?.trim() ?? null
}

function codigoDoEndereco(banco: Banco, id: unknown): string | null {
  if (!id) return null
  const e = colecao(banco, 'enderecosWms').find((x) => x.id === id)
  return (e?.codigoCompleto as string) ?? (e?.codigo as string) ?? null
}

/** Passos de conferência de uma requisição (o que precisa ser bipado/informado). */
function passosDa(r: Registro): Array<'origem' | 'produto' | 'quantidade' | 'destino'> {
  if (r.tipoOperacao === 'separacao') return r.origemCodigo ? ['origem', 'produto', 'quantidade'] : ['produto', 'quantidade']
  const passos: Array<'origem' | 'produto' | 'quantidade' | 'destino'> = []
  if (r.origemCodigo) passos.push('origem')
  if (r.produtoId) passos.push('produto')
  // Inventário às cegas não traz a quantidade esperada, mas a contagem é obrigatória. Ordem antiga
  // de guardar, repor ou mover sem quantidade também precisa dela: sem isso concluía sem mover nada.
  if (r.quantidade != null || r.tipoOperacao === 'inventario' || (r.produtoId && MOVEM_SALDO.includes(String(r.tipoOperacao)))) passos.push('quantidade')
  if (r.destinoCodigo) passos.push('destino')
  return passos
}

/** Formato que as telas de requisição esperam (RequisicaoWms). */
function paraTela(banco: Banco, r: Registro) {
  const produto = colecao(banco, 'produtos').find((p) => p.id === r.produtoId)
  const embalagens = [
    ...((produto?.codigosBarrasEmbalagem as unknown[] | undefined) ?? []),
    ...((produto?.embalagensMaster as { codigoBarras?: unknown }[] | undefined) ?? []).map((e) => e?.codigoBarras ?? ''),
  ]
  const separacao = r.tipoOperacao === 'separacao'
  const passos = passosDa(r)
  const qtdOk = (Number(r.qtdExecutada) || 0) >= (Number(r.quantidade) || 0) && (Number(r.quantidade) || 0) > 0
  const outrasOk = passos.every((p) =>
    p === 'origem'
      ? !!r.conferidoOrigemEm
      : p === 'destino'
        ? !!r.conferidoDestinoEm
        : p === 'produto'
          ? !!r.conferidoProdutoEm
          : !!r.conferidoQuantidadeEm || (r.qtdExecutada != null && Number(r.qtdExecutada) > 0)
  )
  return {
    destinoCodigo: null,
    nfeRecebidaId: null,
    nfeRecebidaChave: null,
    iniciadoEm: null,
    pausadoEm: null,
    concluidoEm: null,
    conferidoOrigemEm: null,
    conferidoProdutoEm: null,
    conferidoDestinoEm: null,
    conferidoQuantidadeEm: null,
    conferidoOrigemValor: null,
    conferidoProdutoValor: null,
    conferidoDestinoValor: null,
    observacao: null,
    responsavelId: null,
    responsavelNome: null,
    ...r,
    // Ordem criada só com o código (cadastro do produto, sugestão): a ficha mostra o endereço mesmo assim.
    origemEnderecoId: r.origemEnderecoId ?? idDoEndereco(banco, r.origemCodigo),
    destinoEnderecoId: r.destinoEnderecoId ?? idDoEndereco(banco, r.destinoCodigo),
    produtoNome: r.produtoNome ?? produto?.nomeVenda ?? null,
    produtoSku: r.produtoSku ?? produto?.sku ?? null,
    produtoCodigoBarras: (produto?.codigoBarras as string) ?? null,
    produtoBarrasMaster: embalagens.map((e) => String(typeof e === 'object' && e ? (e as { codigo?: unknown }).codigo ?? '' : e)).filter(Boolean),
    produtoUnidade: (produto?.unidade as string) ?? 'UN',
    controlaEstoque: produto ? produto.controlaEstoque !== false : null,
    qtdDisponivel: produto ? saldosDoProduto(banco, String(produto.id)).qtdDisponivel : null,
    qtdExecutada: Number(r.qtdExecutada) || 0,
    passosExigidos: passos,
    /** Texto do que falta quando a ordem não tem para onde levar; vazio = nada. */
    faltaDestino: ['concluida', 'cancelada'].includes(String(r.status)) ? '' : faltaDestino(banco, r),
    conferenciaOk: separacao ? qtdOk && (!r.origemCodigo || !!r.conferidoOrigemEm) : outrasOk,
    eventos: r.eventos ?? [],
    /** Guarda cancelada de devolução com problema: segue fora da venda e pode ser reaberta. */
    defeitoSemGuarda: defeitoComGuardaCancelada(banco, r),
    qualidadeAnterior: undefined,
    // A foto da conferência de qualidade não vai nas listas (pesa); só a marca de que existe.
    qualidade: r.qualidade ? { ...(r.qualidade as object), foto: undefined, temFoto: !!(r.qualidade as { foto?: string }).foto } : null,
  }
}

// ─── Distribuição automática ────────────────────────────────────────────────

/** Quem faz a atividade (ou alguma delas): o cargo tem uma função da logística que a inclui. */
function colaboradoresDaFuncao(banco: Banco, funcao: AtividadeLogistica | readonly AtividadeLogistica[]): Registro[] {
  const procuradas: readonly string[] = typeof funcao === 'string' ? [funcao] : funcao
  const cargos = colecao(banco, 'cargos')
  const hoje = hojeLocal()
  return colecao(banco, 'funcionarios').filter((f) => {
    if (f.ativo === false) return false
    if (f.dataDesligamento && String(f.dataDesligamento) <= hoje) return false
    if (!(f.acesso as { habilitado?: boolean } | undefined)?.habilitado) return false
    const cargo = cargos.find((c) => c.id === f.cargoId)
    return atividadesDoCargo(banco, cargo).some((a) => procuradas.includes(a))
  })
}

/** Situação de cada colaborador da função: no turno (ponto) e com tarefa em aberto. */
export function situacaoDosColaboradores(banco: Banco, funcao: AtividadeLogistica | readonly AtividadeLogistica[]) {
  const pessoas = colaboradoresDaFuncao(banco, funcao)
  const hoje = hojeLocal()
  const pontos = colecao(banco, 'registrosPonto').filter((r) => r.data === hoje)
  // Sem nenhuma batida hoje de ninguém da função, o ponto não é usado como filtro.
  const usaPonto = pessoas.some((p) => pontos.some((r) => r.funcionarioId === p.id))
  const requisicoes = colecao(banco, 'requisicoes')
  return pessoas.map((p) => {
    const batidas = pontos.find((r) => r.funcionarioId === p.id)?.batidas as string[] | undefined
    // Separação: ordens em aberto com a pessoa. Entrega: pedidos que saíram com ela e não voltaram confirmados.
    const tarefas =
      funcao === 'entrega'
        ? pedidosDaLogistica(banco).filter(
            (pv) => etapaDoPedido(pv) === 'saiu_para_entrega' && (pv.entrega as { entregadorId?: string } | undefined)?.entregadorId === p.id
          )
        : requisicoes.filter((r) => r.responsavelId === p.id && OCUPANDO.includes(String(r.status)))
    const noTurno = usaPonto ? estaNoTurno(batidas) : true
    return {
      id: String(p.id),
      nome: String(p.nome ?? ''),
      noTurno,
      tarefasAbertas: tarefas.length,
      livre: noTurno && tarefas.length === 0,
    }
  })
}

/**
 * Tarefa livre do depósito não é mais "pega da fila": quem recebe trabalho pela convocação (a
 * função do cargo inclui a atividade) só começa a tarefa que o sistema ofereceu a ela na Minha
 * missão. Quem está fora da convocação (supervisor, administrador) continua podendo começar qualquer uma.
 */
function exigirVezNaConvocacao(banco: Banco, r: Registro, usuario: Registro) {
  const tipo = String(r.tipoOperacao) as AtividadeLogistica
  if (r.responsavelId || !ATIVIDADES_DO_DEPOSITO.includes(tipo)) return
  const pessoaId = String(usuario.id)
  if (!atividadesDaPessoa(banco, pessoaId).includes(tipo)) return
  const vez = proximaTarefaDoDeposito(banco, pessoaId).tarefa
  if (!vez || vez.id === r.id) return
  throw new ErroLogistica(
    `Esta tarefa não é a da sua vez. O sistema entrega o trabalho pela tela Minha missão, na ordem de prioridade; a sua próxima é: ${rotuloAtividade(vez.tipoOperacao)} nº ${vez.numero}.`,
    409
  )
}

/**
 * Convocação ativa: cada pedido vira uma missão, entregue a quem está disponível no coletor
 * (tela Minha missão), com a função Separação e livre. Ver lib/servidor/missoes-separacao.ts.
 */
export function distribuirSeparacoes(banco: Banco): number {
  return convocarEquipe(banco).missoes
}

// ─── Separação do pedido ────────────────────────────────────────────────────

function separacoesDoPedido(banco: Banco, pedidoId: string) {
  return colecao(banco, 'requisicoes').filter((r) => r.tipoOperacao === 'separacao' && r.pedidoVendaId === pedidoId)
}

/**
 * Cria uma ordem de separação por item do pedido e distribui. Devolve os números criados.
 * Se parte já foi separada (a ordem de um item foi cancelada), cria só as do que falta.
 */
export function criarSeparacaoDoPedido(banco: Banco, pedido: Registro, usuario: Registro | null): number[] {
  const anteriores = separacoesDoPedido(banco, String(pedido.id))
  if (anteriores.some((r) => ATIVAS.includes(String(r.status)))) {
    throw new ErroLogistica(`O pedido nº ${pedido.numero} já está em separação.`, 409)
  }
  if (anteriores.some((r) => PARADAS.includes(String(r.status)))) throw new ErroLogistica(separacaoPendente(banco, pedido), 409)
  const etapa = etapaDoPedido(pedido)
  if (etapa === 'aguardando_pagamento') throw new ErroLogistica(`O pedido nº ${pedido.numero} ainda não foi pago.`, 409)
  const jaSeparou = anteriores.some((r) => r.status === 'concluida')
  // "Separado" com item faltando (ordem cancelada): dá para separar o que falta.
  const separadoFaltando = etapa === 'separado' && anteriores.length > 0 && itensPorSeparar(banco, pedido).length > 0
  if (!separadoFaltando && ['separado', 'saiu_para_entrega', 'entregue', 'cancelado', 'devolvido'].includes(etapa)) {
    throw new ErroLogistica(`O pedido nº ${pedido.numero} está "${ROTULO_ETAPA[etapa]}": não há o que separar.`, 409)
  }
  const itens = itensQueSaem(banco, pedido)
  if (!itens.length) throw new ErroLogistica(`O pedido nº ${pedido.numero} não tem itens para separar.`, 409)
  const faltas = faltaDeEstoque(banco, itens)
  if (faltas.length) throw new ErroLogistica(`Sem estoque físico para separar: ${faltas.join('; ')}.`, 409)

  const porSeparar = jaSeparou ? itensPorSeparar(banco, pedido) : itens
  if (!porSeparar.length) {
    // Tudo já foi separado: não há ordem nova; o pedido só anda (ou espera a conferência).
    const travada = separacaoTravadaNaMissao(banco, String(pedido.id))
    if (travada) throw new ErroLogistica(travada, 409)
    aoConcluirSeparacao(banco, anteriores[0], usuario ?? { id: 'sistema', nome: 'Sistema' })
    return []
  }
  const numeros: number[] = []
  for (const item of porSeparar) {
    const produto = produtoDoItem(banco, item)
    numeros.push(...criarOrdensDoItem(banco, pedido, item, produto, Number(item.quantidade) || 0, usuario).map((r) => Number(r.numero)))
  }
  pedido.status = 'em_separacao'
  pedido.temSeparacao = true
  pedido.avisoLogistica = null
  pedido.updatedAt = agora()
  distribuirSeparacoes(banco)
  return numeros
}

/**
 * Ordens de separação de um item do pedido: uma por endereço de onde sai (o saldo por
 * endereço decide; sem controle por endereço, sai do endereço do cadastro).
 */
export function criarOrdensDoItem(
  banco: Banco,
  pedido: Registro,
  item: Record<string, unknown>,
  produto: Registro | undefined,
  quantidade: number,
  usuario: Registro | null,
  observacaoExtra = ''
): Registro[] {
  const requisicoes = colecao(banco, 'requisicoes')
  const modalidade = modalidadeDoPedido(pedido.prazoEntrega)
  const regraPrioridade = regrasConvocacaoDe(banco).prioridadeSeparacao
  // Separada antes de o cliente vir: ninguém está esperando no balcão.
  const prioridade = pedido.separacaoAntecipada && !pedido.retiradaSolicitadaEm ? regraPrioridade.entregaDepois : prioridadeDaSeparacao(modalidade, horaParaPrioridade(pedido), regraPrioridade)
  const criadas: Registro[] = []
  const galpaoId = pedido.galpaoId ? String(pedido.galpaoId) : null
  for (const parte of alocarSeparacao(banco, produto, quantidade, !!pedido.eraEncomenda || modalidade === 'encomenda', galpaoId)) {
    const parado = parte.semSaldo && produto?.id ? saldoForaDeUso(banco, String(produto.id)) : ''
    const req: Registro = {
      id: novoId(),
      numero: proximoNumero(banco, 'requisicoes', requisicoes),
      tipoOperacao: 'separacao',
      prioridade,
      status: 'pendente',
      pedidoVendaId: pedido.id,
      pedidoVendaNumero: pedido.numero,
      clienteNome: pedido.clienteNome ?? null,
      modalidade,
      origemCodigo: parte.endereco,
      semSaldoNoEndereco: parte.semSaldo,
      produtoId: produto?.id ?? null,
      produtoNome: produto?.nomeVenda ?? item.descricao ?? null,
      produtoSku: produto?.sku ?? item.codigo ?? null,
      quantidade: parte.quantidade,
      qtdExecutada: 0,
      baixaEndereco: 0,
      responsavelId: null,
      responsavelNome: null,
      observacao:
        `Pedido nº ${pedido.numero} — ${pedido.clienteNome ?? ''} (${modalidade === 'entregar' ? 'entrega' : modalidade === 'no_ato' ? 'no ato' : 'retirada'}).` +
        (parte.semSaldo ? (galpaoId ? ` Sem saldo nos endereços do ${nomeDoGalpao(banco, galpaoId)}: procure no recebimento dele ou peça a transferência do outro galpão.` : ' Sem saldo nos endereços: procure na área de recebimento.') : '') +
        (parado ? ` Há saldo em endereço bloqueado (${parado}): desbloqueie em Endereços ou mova a mercadoria.` : '') +
        (observacaoExtra ? ` ${observacaoExtra}` : ''),
      eventos: [],
      createdAt: agora(),
      updatedAt: agora(),
    }
    evento(req, 'criar', 'disponivel', usuario)
    requisicoes.push(req)
    criadas.push(req)
  }
  // Reposição preventiva: o picking que estes pedidos vão esvaziar já pede reposição.
  if (produto?.id) for (const r of criadas) if (r.origemCodigo) talvezRepor(banco, String(produto.id), String(r.origemCodigo))
  return criadas
}

/** A entrega já pode ser separada agora? (dia e horário de Configurações › Logística) */
function entregaNaHoraDeSeparar(banco: Banco, agendamento: { data?: string } | undefined, quando: Date): boolean {
  return entregaLiberadaParaSeparar(agendamento, entregasLiberadasAte(parametrosLogisticaDe(banco), quando))
}

/** Libera a separação das entregas cujo dia e horário já chegaram (ou atrasadas). */
export function liberarEntregasDoDia(banco: Banco, quando = new Date()): number {
  let liberadas = 0
  for (const pedido of pedidosDaLogistica(banco)) {
    if (modalidadeDoPedido(pedido.prazoEntrega) !== 'entregar') continue
    if (etapaDoPedido(pedido) !== 'aguardando_separacao') continue
    if (!entregaNaHoraDeSeparar(banco, pedido.agendamento as { data?: string } | undefined, quando)) continue
    if (separacoesDoPedido(banco, String(pedido.id)).some((r) => ATIVAS.includes(String(r.status)))) continue
    try {
      criarSeparacaoDoPedido(banco, pedido, null)
      liberadas++
    } catch (e) {
      // Sem estoque físico: fica na lista de entregas com o aviso.
      pedido.avisoLogistica = e instanceof Error ? e.message : String(e)
    }
  }
  return liberadas
}

/**
 * A data e o período que o vendedor combinou no orçamento viram o agendamento da entrega
 * (a logística ainda pode reagendar). Sem data na venda, ou já agendado, nada muda.
 */
export function adotarDataDaVenda(pedido: Registro): boolean {
  if ((pedido.agendamento as { data?: string } | undefined)?.data) return false
  const data = typeof pedido.dataEntrega === 'string' ? pedido.dataEntrega : ''
  if (!/^\d{4}-\d{2}-\d{2}$/.test(data)) return false
  const periodo = pedido.periodoEntrega === 'manha' || pedido.periodoEntrega === 'tarde' ? pedido.periodoEntrega : null
  pedido.agendamento = { data, hora: null, periodo, por: 'Venda (data combinada no orçamento)', em: agora() }
  return true
}

/** Hora usada para a prioridade: a agendada; sem ela, o período da venda (manhã conta como cedo). */
function horaParaPrioridade(pedido: Registro): string | undefined {
  const ag = pedido.agendamento as { hora?: string | null; periodo?: string | null } | undefined
  if (ag?.hora) return ag.hora
  return ag?.periodo === 'manha' ? '00:00' : undefined
}

/**
 * O pedido entrou na logística (pagamento confirmado): no ato separa já; entrega separa no
 * dia agendado; retirada/encomenda espera o cliente no totem. Devolve as separações criadas.
 */
export function iniciarLogistica(banco: Banco, pedido: Registro, usuario: Registro | null): { separacoes: number[]; aviso: string | null } {
  pedido.status = 'aguardando_separacao'
  const modalidade = modalidadeDoPedido(pedido.prazoEntrega)
  try {
    if (modalidade === 'no_ato') return { separacoes: criarSeparacaoDoPedido(banco, pedido, usuario), aviso: null }
    if (modalidade === 'entregar') {
      adotarDataDaVenda(pedido)
      const agendamento = pedido.agendamento as { data?: string } | undefined
      if (entregaNaHoraDeSeparar(banco, agendamento, new Date())) return { separacoes: criarSeparacaoDoPedido(banco, pedido, usuario), aviso: null }
      return { separacoes: [], aviso: agendamento?.data ? null : 'Entrega sem data: agende em Logística › Pedidos.' }
    }
    if (modalidade === 'a_retirar' && parametrosLogisticaDe(banco).inicioRetirada === 'pagamento') {
      pedido.separacaoAntecipada = true
      return { separacoes: criarSeparacaoDoPedido(banco, pedido, usuario), aviso: null }
    }
    return { separacoes: [], aviso: 'O cliente pede a retirada no totem quando vier buscar; a separação sai nessa hora.' }
  } catch (e) {
    return { separacoes: [], aviso: e instanceof Error ? e.message : String(e) }
  }
}

/** Separação do pedido terminou? (Pedido sem separação nenhuma conta como pronto — vendas antigas.) */
export function separacaoPendente(banco: Banco, pedido: Registro): string {
  const lista = separacoesDoPedido(banco, String(pedido.id))
  const abertas = lista.filter((r) => ATIVAS.includes(String(r.status)))
  if (abertas.length) return `A separação do pedido nº ${pedido.numero} ainda não terminou (${abertas.length} item(ns) em aberto).`
  const faltas = lista.filter((r) => r.status === 'falta')
  if (faltas.length) {
    return `O pedido nº ${pedido.numero} tem ${faltas.length} item(ns) em falta na separação, aguardando decisão do supervisor (Logística › Painel).`
  }
  const bloqueadas = lista.filter((r) => r.status === 'bloqueada')
  if (bloqueadas.length) {
    return `O pedido nº ${pedido.numero} tem ordem de separação bloqueada (nº ${bloqueadas.map((r) => r.numero).join(', ')}): desbloqueie ou cancele em Painel › Todas as tarefas.`
  }
  const travada = separacaoTravadaNaMissao(banco, String(pedido.id))
  if (travada) return travada
  const falta = lista.length ? textoPorSeparar(banco, pedido) : ''
  if (falta) return `O pedido nº ${pedido.numero} não foi separado por inteiro. Falta separar: ${falta}. Use "Separar agora" ou registre a devolução do item.`
  return ''
}

/**
 * Devolução de pedido que ainda não saiu do estoque: as ordens de separação passam a pedir
 * só o que ainda vai sair. Primeiro corta o que ninguém pegou; o que já foi pego volta ao
 * endereço (ordem "Devolver ao endereço"). Pedido devolvido por inteiro fica "Devolvido".
 * Devolve os avisos em texto para o registro da devolução.
 */
export function ajustarSeparacaoAposDevolucao(
  banco: Banco,
  pedido: Registro,
  itens: { produtoId?: string | null; codigo?: string | null; descricao?: string | null; quantidade: number }[],
  devolucaoNumero: string,
  usuario: Registro | null
): string[] {
  const avisos: string[] = []
  const motivo = `devolução nº ${devolucaoNumero} do pedido nº ${pedido.numero}`
  const ordens = separacoesDoPedido(banco, String(pedido.id)).filter((r) => r.status !== 'cancelada')
  let mexeu = false
  for (const item of itens) {
    let resto = arredQtd(Number(item.quantidade) || 0)
    if (resto <= 0) continue
    const produto = produtoDoItem(banco, item)
    // Pelo código só a ordem sem vínculo: outro produto pode ter o mesmo código.
    const doProduto = ordens.filter((r) => (produto?.id && r.produtoId ? r.produtoId === produto.id : !!item.codigo && r.produtoSku === item.codigo))
    if (!doProduto.length) continue
    const nome = String(item.descricao ?? produto?.nomeVenda ?? item.codigo ?? 'item')
    // 1º: o que ainda não foi pego (ordens abertas ou em falta), começando pelas menos adiantadas.
    const abertas = doProduto
      .filter((r) => ATIVAS.includes(String(r.status)) || r.status === 'falta')
      .sort((a, b) => (Number(a.qtdExecutada) || 0) - (Number(b.qtdExecutada) || 0))
    for (const r of abertas) {
      if (resto <= 0) break
      const livre = arredQtd((Number(r.quantidade) || 0) - (Number(r.qtdExecutada) || 0))
      const corte = Math.min(livre, resto)
      if (corte <= 0) continue
      r.quantidade = arredQtd((Number(r.quantidade) || 0) - corte)
      resto = arredQtd(resto - corte)
      r.observacao = `${r.observacao ?? ''} Quantidade reduzida em ${corte} pela ${motivo}.`.trim()
      r.updatedAt = agora()
      mexeu = true
      if ((Number(r.quantidade) || 0) <= 0) evento(r, 'cancelar', 'cancelada', usuario, `Item devolvido antes de sair (${motivo}).`)
      avisos.push(`${nome}: a ordem de separação nº ${r.numero} ${r.status === 'cancelada' ? 'foi cancelada' : `passou a pedir ${r.quantidade}`}.`)
    }
    // 2º: o que já foi pego volta para o endereço de onde saiu.
    const pegas = doProduto
      .filter((r) => r.status !== 'cancelada' && (Number(r.qtdExecutada) || 0) > 0)
      .sort((a, b) => (ATIVAS.includes(String(a.status)) ? 0 : 1) - (ATIVAS.includes(String(b.status)) ? 0 : 1))
    for (const r of pegas) {
      if (resto <= 0) break
      const corte = Math.min(Number(r.qtdExecutada) || 0, resto)
      if (corte <= 0) continue
      const doEndereco = Math.min(corte, Number(r.baixaEndereco) || 0)
      const volta = doEndereco > 0 ? criarDevolucaoAoEndereco(banco, { ...r, baixaEndereco: doEndereco }, `${motivo}.`) : null
      r.baixaEndereco = arredQtd((Number(r.baixaEndereco) || 0) - doEndereco)
      r.quantidade = arredQtd((Number(r.quantidade) || 0) - corte)
      r.qtdExecutada = arredQtd((Number(r.qtdExecutada) || 0) - corte)
      resto = arredQtd(resto - corte)
      r.observacao = `${r.observacao ?? ''} ${corte} já separado(s) devolvido(s) pela ${motivo}.`.trim()
      r.updatedAt = agora()
      mexeu = true
      if ((Number(r.quantidade) || 0) <= 0 && r.status !== 'cancelada') evento(r, 'cancelar', 'cancelada', usuario, `Item devolvido antes de sair (${motivo}).`)
      avisos.push(
        volta
          ? `${nome}: ${corte} já separado(s) voltam ao endereço ${r.origemCodigo} pela ordem de guarda nº ${volta.numero}.`
          : `${nome}: ${corte} já separado(s) precisam voltar da expedição para ${r.origemCodigo ?? 'o estoque'}.`
      )
    }
  }
  // Nada mais sai deste pedido: estado final "Devolvido".
  if (!itensQueSaem(banco, pedido).length && !pedido.estoqueBaixado) {
    for (const r of separacoesDoPedido(banco, String(pedido.id))) {
      if (ATIVAS.includes(String(r.status)) || r.status === 'falta') evento(r, 'cancelar', 'cancelada', usuario, `Pedido devolvido por inteiro (${motivo}).`)
    }
    pedido.status = 'devolvido'
    pedido.devolvidoInteiro = { em: agora(), devolucaoNumero }
    pedido.avisoLogistica = null
    pedido.updatedAt = agora()
    avisos.push(
      pedido.pedidoPaiId
        ? `Itens "${pedido.parteRotulo}" do pedido nº ${pedido.numero} devolvidos por inteiro: nada mais sai do estoque nesta parte.`
        : `Pedido nº ${pedido.numero} devolvido por inteiro: nada mais sai do estoque.`
    )
  } else if (mexeu || (etapaDoPedido(pedido) === 'aguardando_separacao' && ordens.some((r) => r.status === 'concluida'))) {
    // Pode ter sobrado só o que já estava separado: o pedido anda sozinho.
    const qualquer = separacoesDoPedido(banco, String(pedido.id))[0]
    if (qualquer && ['em_separacao', 'aguardando_separacao'].includes(etapaDoPedido(pedido))) aoConcluirSeparacao(banco, qualquer, usuario ?? { id: 'sistema', nome: 'Sistema' })
  }
  if (mexeu) distribuirSeparacoes(banco)
  return avisos
}

// ─── Requisições ─────────────────────────────────────────────────────────────

function acharRequisicao(banco: Banco, id: string) {
  const r = colecao(banco, 'requisicoes').find((x) => x.id === id)
  if (!r) throw new ErroLogistica('Requisição não encontrada.', 404)
  return r
}

/** Guardar de devolução: quem deu a baixa não pode ser quem guarda. */
function exigirNaoBloqueado(r: Registro, pessoaId: unknown) {
  if (r.bloqueadoParaId && pessoaId && r.bloqueadoParaId === pessoaId) {
    throw new ErroLogistica(`${r.bloqueadoParaNome ?? 'Esta pessoa'} deu a baixa desta devolução e não pode guardar a mesma mercadoria. Outra pessoa precisa guardar.`, 403)
  }
}

function exigirResponsavel(r: Registro, usuario: Registro) {
  if (r.responsavelId !== usuario.id) {
    throw new ErroLogistica(`Só o responsável (${r.responsavelNome ?? 'sem responsável'}) pode executar esta requisição.`, 403)
  }
}

/**
 * Uma ordem de separação terminou (ou foi cancelada): o pedido fica "Separado" quando o que foi
 * separado cobre tudo o que sai. Item com a ordem cancelada volta para "aguardando separação".
 */
export function aoConcluirSeparacao(banco: Banco, r: Registro, usuario: Registro) {
  if (!r.pedidoVendaId) return
  const pedido = acharPedidoDaLogistica(banco, r.pedidoVendaId)
  if (!pedido) return
  // Ordem esquecida de pedido que já saiu, foi cancelado ou devolvido: encerrá-la não reabre o pedido.
  if (['saiu_para_entrega', 'entregue', 'cancelado', 'devolvido'].includes(etapaDoPedido(pedido))) return
  const lista = separacoesDoPedido(banco, String(pedido.id))
  if (lista.some((x) => ATIVAS.includes(String(x.status)) || PARADAS.includes(String(x.status)))) return
  // Conferência pendente ou divergente: o pedido só fica separado depois de conferido.
  if (separacaoTravadaNaMissao(banco, String(pedido.id))) return
  const separouAlgo = lista.some((x) => x.status === 'concluida')
  const falta = separouAlgo ? textoPorSeparar(banco, pedido) : ''
  if (separouAlgo && !falta) {
    pedido.status = 'separado'
    const anterior = (pedido.separacao as Record<string, unknown> | undefined) ?? {}
    pedido.separacao = { ...anterior, concluidaEm: agora(), por: String(usuario.nome ?? '') }
    pedido.avisoLogistica = null
    // O cliente está na loja esperando: a TV chama sem ninguém apertar nada.
    if (modalidadeDoPedido(pedido.prazoEntrega) !== 'entregar' && (modalidadeDoPedido(pedido.prazoEntrega) === 'no_ato' || pedido.retiradaSolicitadaEm)) chamarNoPainel(pedido, null)
  } else {
    pedido.status = 'aguardando_separacao'
    if (falta) pedido.avisoLogistica = `Falta separar: ${falta}. Use "Separar agora" ou registre a devolução do item.`
  }
  pedido.updatedAt = agora()
}

export type LeituraSeparacao = { tipo: 'endereco' } | { tipo: 'produto'; soma: number; embalagem: boolean }

/**
 * Leitura na separação. 1º o endereço (se a ordem tem); depois o produto: o código da
 * unidade soma 1 (ou a quantidade informada, para muitas unidades ou fração, ex.: 2,5 m) e o
 * código da caixa fechada soma a quantidade da caixa. Passar do pedido é recusado.
 */
export function biparRequisicao(banco: Banco, r: Registro, valor: string, usuario: Registro, quantidadeInformada?: unknown): LeituraSeparacao {
  exigirResponsavel(r, usuario)
  if (r.status !== 'em_execucao') throw new ErroLogistica('Inicie (ou retome) a separação antes de bipar.', 409)
  const quantidade = Number(r.quantidade) || 0
  const feita = Number(r.qtdExecutada) || 0
  // 1º endereço: confirma que está no lugar certo.
  if (r.origemCodigo && !r.conferidoOrigemEm) {
    if (!confereEndereco(valor, String(r.origemCodigo))) {
      throw new ErroLogistica(`ENDEREÇO INCORRETO: você bipou "${valor}", o produto fica em ${r.origemCodigo}. Vá até o endereço e bipe a etiqueta dele.`, 409)
    }
    r.conferidoOrigemEm = agora()
    r.conferidoOrigemValor = valor
    r.updatedAt = agora()
    return { tipo: 'endereco' }
  }
  // 2º produto.
  const produto = colecao(banco, 'produtos').find((p) => p.id === r.produtoId)
  const leitura = lerCodigoProduto(valor, produto)
  if (!leitura) {
    throw new ErroLogistica(`PRODUTO INCORRETO: o código "${valor}" não é de ${r.produtoNome ?? 'o produto desta ordem'}.`, 409)
  }
  if (feita >= quantidade - 1e-9) throw new ErroLogistica('QUANTIDADE A MAIS: esta ordem já está completa. Conclua a separação.', 409)
  let vezes = 1
  if (quantidadeInformada != null && String(quantidadeInformada).trim() !== '') {
    vezes = numeroRecebido(quantidadeInformada)
    if (!Number.isFinite(vezes) || vezes <= 0) throw new ErroLogistica('Quantidade da leitura inválida: informe um número maior que zero.')
  }
  const soma = arredQtd(leitura.fator * vezes)
  const falta = arredQtd(quantidade - feita)
  if (soma > falta + 1e-9) {
    throw new ErroLogistica(
      leitura.embalagem
        ? `QUANTIDADE A MAIS: a caixa tem ${leitura.fator} e faltam só ${falta}. Abra a caixa e bipe as unidades.`
        : `QUANTIDADE A MAIS: a leitura soma ${soma} e faltam só ${falta}.`,
      409
    )
  }
  r.qtdExecutada = arredQtd(feita + soma)
  r.conferidoProdutoEm = agora()
  r.conferidoProdutoValor = valor
  r.updatedAt = agora()
  // Saldo por endereço: o que foi pego sai do endereço (vai para a expedição).
  const produtoId = r.produtoId ? String(r.produtoId) : ''
  const endereco = r.origemCodigo ? String(r.origemCodigo) : ''
  if (produtoId && endereco && enderecoControlado(banco, produtoId, endereco)) {
    moverSaldo(banco, produtoId, endereco, -soma, `Separação do pedido nº ${r.pedidoVendaNumero ?? '—'} (ordem nº ${r.numero})`, usuario, String(r.id))
    levarParaExpedicao(banco, r, soma, usuario)
    talvezRepor(banco, produtoId, endereco)
  }
  return { tipo: 'produto', soma, embalagem: leitura.embalagem }
}

/** Onde a busca da lista procura: número, produto (nome, código, barras), endereços, pedido, cliente, responsável e NF. */
function textosDaBusca(r: Registro, produto: Registro | undefined): string[] {
  return [
    formatarNumeroRequisicao(Number(r.numero) || 0),
    r.produtoNome ?? produto?.nomeVenda,
    r.produtoSku ?? produto?.sku,
    produto?.codigoBarras,
    r.origemCodigo,
    r.destinoCodigo,
    r.pedidoVendaNumero && `pedido ${r.pedidoVendaNumero}`,
    r.devolucaoNumero && `devolução ${r.devolucaoNumero}`,
    r.clienteNome,
    r.responsavelNome,
    rotuloNfDaRequisicao(r.nfeRecebidaChave as string | null | undefined),
  ].map((t) => String(t ?? ''))
}

function listarRequisicoes(banco: Banco, params: URLSearchParams, usuario: Registro) {
  let lista = [...colecao(banco, 'requisicoes')]
  const fila = params.get('fila')
  const tipo = params.get('tipo') ?? params.get('tipoOperacao')
  const status = params.get('status')
  // Minha fila: as minhas e, fora da separação (que é distribuída), as disponíveis sem dono que posso pegar.
  if (fila === 'minha') {
    lista = lista.filter(
      (r) =>
        r.responsavelId === usuario.id ||
        (!r.responsavelId && r.tipoOperacao !== 'separacao' && ATIVAS.includes(String(r.status)) && r.bloqueadoParaId !== usuario.id)
    )
  }
  if (tipo) lista = lista.filter((r) => r.tipoOperacao === tipo)
  const prioridade = Number(params.get('prioridade')) || 0
  if (prioridade) lista = lista.filter((r) => (Number(r.prioridade) || 3) === prioridade)
  const q = (params.get('q') ?? '').trim()
  if (q) {
    const produtos = new Map(colecao(banco, 'produtos').map((p) => [p.id, p]))
    lista = lista.filter((r) => textosContemTodosTermos(textosDaBusca(r, produtos.get(String(r.produtoId ?? ''))), q))
  }
  // Os cartões contam a lista inteira do filtro, antes de escolher um status.
  const resumoPorStatus: Record<string, number> = { _total: lista.length }
  for (const r of lista) resumoPorStatus[String(r.status)] = (resumoPorStatus[String(r.status)] ?? 0) + 1
  if (status) lista = lista.filter((r) => r.status === status)
  // Em aberto primeiro (por prioridade), depois as encerradas mais recentes.
  const aberta = (r: Registro) => (ATIVAS.includes(String(r.status)) ? 0 : 1)
  lista.sort(
    (a, b) =>
      aberta(a) - aberta(b) ||
      (aberta(a) === 0 ? (Number(a.prioridade) || 3) - (Number(b.prioridade) || 3) : 0) ||
      (aberta(a) === 0 ? String(a.createdAt).localeCompare(String(b.createdAt)) : String(b.updatedAt).localeCompare(String(a.updatedAt)))
  )
  const total = lista.length
  const limite = Number(params.get('limite') ?? 0)
  // Página que não existe mais (a lista encolheu): fica na última, como a tela mostra.
  const pagina = Math.min(Number(params.get('pagina') ?? 0), Math.max(1, Math.ceil(total / (limite || 1))))
  if (pagina > 0 && limite > 0) lista = lista.slice((pagina - 1) * limite, pagina * limite)
  return { itens: lista.map((r) => paraTela(banco, r)), total, resumoPorStatus }
}

export function tratarRequisicoes(
  banco: Banco,
  metodo: string,
  segmentos: string[],
  params: URLSearchParams,
  corpo: Record<string, unknown>,
  usuario: Registro
): Resposta {
  const [, id, acao] = segmentos
  if (metodo === 'GET' && !id) {
    // Quem abre a fila e está livre já recebe a próxima ordem.
    liberarEntregasDoDia(banco)
    distribuirSeparacoes(banco)
    return { corpo: listarRequisicoes(banco, params, usuario) }
  }
  if (metodo === 'GET' && id === 'operadores') {
    const hoje = hojeLocal()
    const operadores = colecao(banco, 'funcionarios')
      .filter((f) => f.ativo !== false && (f.acesso as { habilitado?: boolean } | undefined)?.habilitado && !(f.dataDesligamento && String(f.dataDesligamento) <= hoje))
      .map((f) => ({ id: String(f.id), name: String(f.nome ?? '') }))
      .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'))
    return { corpo: { operadores } }
  }
  if (metodo === 'GET') return { corpo: { requisicao: paraTela(banco, acharRequisicao(banco, id)) } }

  if (metodo === 'POST' && !id) {
    const requisicoes = colecao(banco, 'requisicoes')
    const tipo = String(corpo.tipoOperacao ?? '')
    if (!tipo) throw new ErroLogistica('Informe o tipo da requisição.')
    const responsavel = colecao(banco, 'funcionarios').find((f) => f.id === corpo.responsavelId)
    const produto = colecao(banco, 'produtos').find((p) => p.id === corpo.produtoId)
    if (MOVEM_SALDO.includes(tipo) && !produto) throw new ErroLogistica('Escolha o produto que vai ser levado.')
    const problemaQtd = problemaDaQuantidadePedida(tipo, corpo.quantidade)
    if (problemaQtd) throw new ErroLogistica(problemaQtd)
    const req: Registro = {
      ...corpo,
      id: novoId(),
      numero: proximoNumero(banco, 'requisicoes', requisicoes),
      tipoOperacao: tipo,
      prioridade: Number(corpo.prioridade) || 3,
      produtoNome: produto?.nomeVenda ?? corpo.produtoNome ?? null,
      produtoSku: produto?.sku ?? null,
      origemCodigo: codigoDoEndereco(banco, corpo.origemEnderecoId) ?? corpo.origemCodigo ?? enderecoDoProduto(produto),
      destinoCodigo: codigoDoEndereco(banco, corpo.destinoEnderecoId) ?? corpo.destinoCodigo ?? null,
      quantidade: corpo.quantidade != null ? Number(corpo.quantidade) : null,
      qtdExecutada: 0,
      responsavelId: responsavel?.id ?? null,
      responsavelNome: responsavel?.nome ?? null,
      eventos: [],
      createdAt: agora(),
      updatedAt: agora(),
    }
    if (tipo !== 'armazenagem') {
      const semDestino = faltaDestino(banco, req)
      if (semDestino) throw new ErroLogistica(semDestino)
    }
    // Transferência só nasce em Onde está › Transferir; a tarefa criada à mão fica dentro do galpão.
    delete req.transferencia
    delete req.emTransito
    if (tipo === 'movimentacao' || tipo === 'reposicao') {
      const areaDaOrigem = areaDoEndereco(banco, req.origemCodigo)
      if (areaDaOrigem === 'avaria') throw new ErroLogistica(`${req.origemCodigo} é área de avaria: a mercadoria só sai de lá por uma saída aprovada, em Estoque e endereços › Inventário › Avaria.`, 409)
      if (areaDaOrigem === 'expedicao') throw new ErroLogistica(`${req.origemCodigo} é área de expedição: o que está lá já foi separado para pedidos.`, 409)
      const galpaoOrigem = galpaoDoEndereco(banco, req.origemCodigo)
      const galpaoDestino = galpaoDoEndereco(banco, req.destinoCodigo)
      if (galpaoOrigem && galpaoDestino && galpaoOrigem !== galpaoDestino) {
        throw new ErroLogistica(`${req.origemCodigo} e ${req.destinoCodigo} ficam em galpões diferentes. Use Transferir, em Estoque e endereços › Onde está.`, 409)
      }
    }
    // Guarda sem destino escolhido: o sistema sugere (picking com espaço, pulmão ou endereço livre).
    if (tipo === 'armazenagem' && !req.destinoCodigo && produto) {
      const s = sugerirEnderecoGuarda(banco, produto, Number(req.quantidade) || 1)
      if (s.endereco) {
        req.destinoCodigo = s.endereco
        req.destinoSugerido = s.regra
        req.observacao = [req.observacao, `Destino sugerido: ${s.endereco}. ${s.motivo}`].filter(Boolean).join(' ')
      }
    }
    if (responsavel && faltaDestino(banco, req)) throw new ErroLogistica(`${faltaDestino(banco, req)} Só depois dele a ordem pode ir para uma pessoa.`)
    evento(req, 'criar', responsavel ? 'atribuida' : 'disponivel', usuario)
    requisicoes.push(req)
    return { corpo: { requisicao: paraTela(banco, req) }, status: 201 }
  }

  const r = acharRequisicao(banco, id)
  const encerrada = ['concluida', 'cancelada'].includes(String(r.status))

  // Item de missão: executa e troca de responsável pela missão (tela Minha missão), não avulso.
  const missao = r.tipoOperacao === 'separacao' ? missaoDaRequisicao(banco, r) : undefined
  const mexeNaExecucao =
    (metodo === 'POST' && ['iniciar', 'pausar', 'retomar', 'bipar', 'concluir', 'atribuir'].includes(acao ?? '')) ||
    ((metodo === 'PATCH' || metodo === 'PUT') && !acao && 'responsavelId' in corpo && (corpo.responsavelId ?? null) !== (r.responsavelId ?? null))
  if (missao && mexeNaExecucao && !encerrada) {
    throw new ErroLogistica(
      `Esta ordem faz parte da missão nº ${missao.numero} (pedido nº ${missao.pedidoVendaNumero ?? '—'}). A separação é feita pela tela Separação › Minha missão, no coletor.`,
      409
    )
  }

  // "Atribuir" da ficha = PATCH do responsável.
  if (metodo === 'POST' && acao === 'atribuir') {
    corpo = { responsavelId: corpo.usuarioId ?? corpo.responsavelId ?? null }
  }
  if (((metodo === 'PATCH' || metodo === 'PUT') && !acao) || (metodo === 'POST' && acao === 'atribuir')) {
    if (encerrada) throw new ErroLogistica('Requisição encerrada não muda.', 409)
    const emAndamento = ['em_execucao', 'pausada'].includes(String(r.status))
    if ('responsavelId' in corpo && (corpo.responsavelId ?? null) !== (r.responsavelId ?? null)) {
      const pessoa = colecao(banco, 'funcionarios').find((f) => f.id === corpo.responsavelId)
      if (corpo.responsavelId && !pessoa) throw new ErroLogistica('Responsável não encontrado.', 404)
      exigirNaoBloqueado(r, pessoa?.id)
      if (emAndamento) throw new ErroLogistica('Requisição em execução: pause ou cancele antes de trocar o responsável.', 409)
      // Sem destino a pessoa não conseguiria iniciar e ficaria presa à ordem. Vale o destino que vem junto.
      if (pessoa && !r.devolucaoId && !codigoDoEndereco(banco, corpo.destinoEnderecoId) && faltaDestino(banco, r)) {
        throw new ErroLogistica(`${faltaDestino(banco, r)} Só depois dele a ordem pode ir para uma pessoa.`, 409)
      }
      r.responsavelId = pessoa?.id ?? null
      r.responsavelNome = pessoa?.nome ?? null
      evento(r, 'atribuir', pessoa ? 'atribuida' : 'disponivel', usuario)
    }
    if ('prioridade' in corpo) {
      r.prioridade = Number(corpo.prioridade) || 3
      // Quem anda na fila é a missão: ela segue a ordem mais urgente entre as abertas dela.
      if (missao) {
        const daMissao = colecao(banco, 'requisicoes').filter((x) => x.missaoId === missao.id && ATIVAS.includes(String(x.status)))
        if (daMissao.length) missao.prioridade = Math.min(...daMissao.map((x) => Number(x.prioridade) || 3))
      }
    }
    if ('observacao' in corpo) r.observacao = corpo.observacao ?? null
    // Produto, quantidade e endereços: só antes de começar; na separação vêm do pedido e não mudam.
    if (!emAndamento && r.tipoOperacao !== 'separacao') {
      // Só mexe no que mudou: a ficha manda todos os campos, e endereço sem cadastro vem vazio dela.
      const mudou = (campo: string, atual: unknown) => campo in corpo && (corpo[campo] ?? null) !== (atual ?? null)
      if (mudou('produtoId', r.produtoId)) {
        const produto = colecao(banco, 'produtos').find((p) => p.id === corpo.produtoId)
        r.produtoId = produto?.id ?? null
        r.produtoNome = produto?.nomeVenda ?? null
        r.produtoSku = produto?.sku ?? null
      }
      if ('quantidade' in corpo && (corpo.quantidade ?? null) !== (r.quantidade ?? null)) {
        const problema = problemaDaQuantidadePedida(String(r.tipoOperacao), corpo.quantidade)
        if (problema) throw new ErroLogistica(problema)
        r.quantidade = corpo.quantidade != null ? Number(corpo.quantidade) : null
      }
      for (const [campoId, campoCodigo] of [
        ['origemEnderecoId', 'origemCodigo'],
        ['destinoEnderecoId', 'destinoCodigo'],
      ]) {
        if (!mudou(campoId, r[campoId] ?? idDoEndereco(banco, r[campoCodigo]))) continue
        const codigo = codigoDoEndereco(banco, corpo[campoId])
        if (corpo[campoId] && !codigo) throw new ErroLogistica('Endereço não encontrado em Estoque e endereços.', 404)
        r[campoId] = corpo[campoId] || null
        r[campoCodigo] = codigo
        if (campoCodigo === 'destinoCodigo' && !codigo && r.tipoOperacao !== 'armazenagem') {
          const semDestino = faltaDestino(banco, r)
          if (semDestino) throw new ErroLogistica(semDestino)
        }
      }
    }
    // Já começou sem destino (ordem antiga ou guarda sem sugestão): dá para escolher e então concluir.
    if (emAndamento && !r.destinoCodigo && corpo.destinoEnderecoId && MOVEM_SALDO.includes(String(r.tipoOperacao))) {
      const codigo = codigoDoEndereco(banco, corpo.destinoEnderecoId)
      if (!codigo) throw new ErroLogistica('Endereço não encontrado em Estoque e endereços.', 404)
      r.destinoEnderecoId = corpo.destinoEnderecoId
      r.destinoCodigo = codigo
    }
    r.updatedAt = agora()
    return { corpo: { requisicao: paraTela(banco, r) } }
  }

  if (metodo !== 'POST') throw new ErroLogistica('Ação não suportada.', 405)

  switch (acao) {
    case 'iniciar': {
      if (!['pendente', 'disponivel', 'atribuida'].includes(String(r.status))) throw new ErroLogistica('Esta requisição não pode ser iniciada agora.', 409)
      exigirNaoBloqueado(r, usuario.id)
      exigirVezNaConvocacao(banco, r, usuario)
      // A guarda de devolução acha o destino na conferência de qualidade; as outras precisam dele antes.
      const semDestino = r.devolucaoId ? '' : faltaDestino(banco, r)
      if (semDestino) throw new ErroLogistica(`${semDestino} O destino é preenchido na ficha da requisição nº ${r.numero}, em Painel › Todas as tarefas.`, 409)
      if (!r.responsavelId) {
        r.responsavelId = usuario.id
        r.responsavelNome = usuario.nome ?? null
      }
      exigirResponsavel(r, usuario)
      r.iniciadoEm = agora()
      evento(r, 'iniciar', 'em_execucao', usuario)
      break
    }
    case 'pausar':
      exigirResponsavel(r, usuario)
      if (r.status !== 'em_execucao') throw new ErroLogistica('Só pausa o que está em execução.', 409)
      r.pausadoEm = agora()
      evento(r, 'pausar', 'pausada', usuario)
      break
    case 'retomar':
      exigirResponsavel(r, usuario)
      if (r.status !== 'pausada') throw new ErroLogistica('Só retoma o que está pausado.', 409)
      r.pausadoEm = null
      evento(r, 'retomar', 'em_execucao', usuario)
      break
    case 'bipar': {
      if (r.tipoOperacao !== 'separacao') throw new ErroLogistica('Bipagem é da separação de pedidos.', 400)
      const valor = String(corpo.valor ?? '').trim()
      if (!valor) throw new ErroLogistica('Bipe ou digite um código.')
      const leitura = biparRequisicao(banco, r, valor, usuario, corpo.quantidade)
      return { corpo: { requisicao: paraTela(banco, r), conferiu: leitura.tipo, leitura } }
    }
    case 'concluir': {
      exigirResponsavel(r, usuario)
      if (r.status !== 'em_execucao') throw new ErroLogistica('Só conclui o que está em execução.', 409)
      if (r.devolucaoId && !r.qualidade) {
        throw new ErroLogistica('Mercadoria de devolução: registre a conferência de qualidade (condição e foto) antes de concluir.', 409)
      }
      const comProblema = r.devolucaoId ? pendenciaDaGuardaComProblema(banco, r) : null
      if (comProblema && !comProblema.trocou) throw new ErroLogistica(comProblema.aviso, 409)
      if (comProblema) {
        // Não conclui ainda, mas grava o destino novo: a tela pede o endereço dele.
        r.updatedAt = agora()
        return { corpo: { requisicao: paraTela(banco, r), aviso: comProblema.aviso } }
      }
      const semDestino = faltaDestino(banco, r)
      if (semDestino) throw new ErroLogistica(`${semDestino} O destino é preenchido na ficha da requisição nº ${r.numero}, em Painel › Todas as tarefas.`, 409)
      if (!paraTela(banco, r).conferenciaOk) {
        throw new ErroLogistica(
          r.tipoOperacao !== 'separacao'
            ? 'Faça todas as conferências antes de concluir.'
            : r.origemCodigo && !r.conferidoOrigemEm
              ? 'Bipe o endereço e os produtos antes de concluir.'
              : `Faltam ${(Number(r.quantidade) || 0) - (Number(r.qtdExecutada) || 0)} unidade(s) para bipar.`,
          409
        )
      }
      r.concluidoEm = agora()
      evento(r, 'concluir', 'concluida', usuario)
      if (r.tipoOperacao === 'separacao') aoConcluirSeparacao(banco, r, usuario)
      else {
        aoConcluirRequisicaoEndereco(banco, r, usuario)
        // Guardou menos que o pedido: o que ficou ganha outra ordem.
        const resto = criarRestoDaGuarda(banco, r)
        if (resto) r.observacao = [r.observacao, `Guardado em parte: o restante (${resto.quantidade}) ficou na requisição nº ${resto.numero}.`].filter(Boolean).join(' ')
      }
      if (r.devolucaoId) aoGuardarDevolucao(banco, r, usuario)
      distribuirSeparacoes(banco)
      break
    }
    case 'conferir': {
      // Conferência das outras requisições (reposição, movimentação...): etapa a etapa.
      exigirResponsavel(r, usuario)
      if (r.status !== 'em_execucao') throw new ErroLogistica('Inicie a requisição antes de conferir.', 409)
      const etapa = String(corpo.etapa ?? '')
      const valor = String(corpo.valor ?? '').trim()
      if (!valor) throw new ErroLogistica('Informe o valor conferido.')
      if (etapa === 'origem' || etapa === 'destino') {
        const esperado = String((etapa === 'origem' ? r.origemCodigo : r.destinoCodigo) ?? '')
        if (!confereEndereco(valor, esperado)) {
          // Guarda: a pessoa pode levar a outra posição. O bipe do lugar novo troca o destino da ordem.
          const trocaNaGuarda = etapa === 'destino' && r.tipoOperacao === 'armazenagem' && !!r.produtoId && !!esperado && !areaDoEndereco(banco, esperado)
          // Transferência: a chegada pode ser bipada no recebimento de outro galpão (até no de saída, se a viagem não aconteceu).
          const trocaNaTransferencia = etapa === 'destino' && !!r.transferencia
          if (!trocaNaGuarda && !trocaNaTransferencia) throw new ErroLogistica(`ENDEREÇO INCORRETO: esperado ${esperado || '(sem endereço)'}.`, 409)
          const novo = trocaNaTransferencia ? outraChegadaDaTransferencia(banco, r, valor) : outroDestinoDaGuarda(banco, r, valor)
          if ('problema' in novo) throw new ErroLogistica(novo.problema, 409)
          r.destinoSugeridoCodigo = r.destinoSugeridoCodigo ?? esperado
          r.destinoCodigo = novo.codigo
          r.destinoEnderecoId = idDoEndereco(banco, novo.codigo)
          r.observacao = [r.observacao, `Destino trocado pelo bipe: de ${esperado} para ${novo.codigo}.`].filter(Boolean).join(' ')
        }
        r[etapa === 'origem' ? 'conferidoOrigemEm' : 'conferidoDestinoEm'] = agora()
        r[etapa === 'origem' ? 'conferidoOrigemValor' : 'conferidoDestinoValor'] = valor
      } else if (etapa === 'produto') {
        const produto = colecao(banco, 'produtos').find((p) => p.id === r.produtoId)
        if (!confereProduto(valor, produto)) throw new ErroLogistica('PRODUTO INCORRETO: o código não é do produto desta requisição.', 409)
        r.conferidoProdutoEm = agora()
        r.conferidoProdutoValor = valor
      } else if (etapa === 'quantidade') {
        if (Number(r.emTransito) > 0) throw new ErroLogistica(`A quantidade desta transferência (${r.emTransito}) já saiu de ${r.origemCodigo}. Agora bipe o recebimento de chegada.`, 409)
        const lida = lerQuantidadeExecutada(banco, r, valor)
        if ('problema' in lida) throw new ErroLogistica(lida.problema, 409)
        r.qtdExecutada = lida.quantidade
        // Saldo do sistema na hora da contagem: o que sair ou entrar até concluir não vira diferença.
        if (r.tipoOperacao === 'inventario' && r.produtoId && r.origemCodigo) {
          r.saldoNaContagem = saldoNoEndereco(banco, String(r.produtoId), String(r.origemCodigo))
        }
        porEmTransito(banco, r, usuario)
        r.conferidoQuantidadeEm = agora()
      } else {
        throw new ErroLogistica('Etapa de conferência desconhecida.')
      }
      r.updatedAt = agora()
      break
    }
    case 'qualidade': {
      // Guardar de devolução: quem guarda também confere a condição, com foto.
      if (!r.devolucaoId) throw new ErroLogistica('Conferência de qualidade é do guardar de devolução.', 400)
      exigirResponsavel(r, usuario)
      if (r.status !== 'em_execucao') throw new ErroLogistica('Inicie a requisição antes de conferir a qualidade.', 409)
      const problema = validarQualidade(corpo)
      if (problema) throw new ErroLogistica(problema)
      r.qualidade = {
        condicao: corpo.condicao,
        observacao: String(corpo.observacao ?? '').trim(),
        foto: String(corpo.foto),
        pessoaId: String(usuario.id),
        pessoaNome: String(usuario.nome ?? ''),
        em: agora(),
      }
      // Condição diferente da baixa: avaria vai para a área de avaria; perfeita volta à guarda dirigida.
      reencaminharGuardaDaDevolucao(banco, r)
      r.updatedAt = agora()
      break
    }
    case 'bloquear': {
      if (encerrada) throw new ErroLogistica('Requisição já encerrada.', 409)
      const motivo = String(corpo.motivo ?? '').trim()
      if (!motivo) throw new ErroLogistica('Informe o motivo do bloqueio.')
      evento(r, 'bloquear', 'bloqueada', usuario, motivo)
      break
    }
    case 'desbloquear': {
      if (r.status !== 'bloqueada') throw new ErroLogistica('Esta requisição não está bloqueada.', 409)
      // Item de missão volta no ponto em que a missão está; avulsa volta para quem estava com ela ou para a fila.
      if (r.missaoId) devolverItemAMissao(banco, r, usuario)
      else evento(r, 'desbloquear', r.responsavelId ? 'atribuida' : 'disponivel', usuario)
      distribuirSeparacoes(banco)
      break
    }
    case 'disponibilizar': {
      if (r.status !== 'pendente') throw new ErroLogistica('Só disponibiliza requisição pendente.', 409)
      evento(r, 'disponibilizar', r.responsavelId ? 'atribuida' : 'disponivel', usuario)
      distribuirSeparacoes(banco)
      break
    }
    case 'cancelar': {
      if (encerrada) throw new ErroLogistica('Requisição já encerrada.', 409)
      const motivo = String(corpo.motivo ?? '').trim()
      if (!motivo) throw new ErroLogistica('Informe o motivo do cancelamento.')
      if (Number(r.emTransito) > 0) {
        throw new ErroLogistica(`A mercadoria desta transferência já saiu de ${r.origemCodigo} e está em trânsito. Conclua bipando o recebimento onde ela chegou (pode ser o do galpão de saída).`, 409)
      }
      evento(r, 'cancelar', 'cancelada', usuario, motivo)
      if (r.tipoOperacao === 'separacao') {
        // O que já saiu do endereço precisa voltar para ele.
        criarDevolucaoAoEndereco(banco, r, `ordem de separação nº ${r.numero} cancelada (${motivo}).`)
        aoConcluirSeparacao(banco, r, usuario)
      }
      if (r.devolucaoId) aoCancelarGuardaDaDevolucao(banco, r, usuario, motivo)
      distribuirSeparacoes(banco)
      break
    }
    case 'reabrir': {
      // Só a guarda de devolução com problema: cancelada, a mercadoria fica fora da venda até ser guardada.
      if (!defeitoComGuardaCancelada(banco, r)) throw new ErroLogistica('Só reabre a guarda cancelada de uma devolução com problema.', 409)
      // Confere tudo de novo; até lá vale a condição que já se sabia.
      r.qualidadeAnterior = r.qualidade ?? r.qualidadeAnterior ?? null
      for (const campo of ['qualidade', 'responsavelId', 'responsavelNome', 'iniciadoEm', 'pausadoEm', ...CONFERENCIAS]) r[campo] = null
      r.qtdExecutada = 0
      evento(r, 'reabrir', 'disponivel', usuario)
      aoReabrirGuardaDaDevolucao(banco, r, usuario)
      break
    }
    default:
      throw new ErroLogistica('Ação de requisição não suportada.', 400)
  }
  return { corpo: { requisicao: paraTela(banco, r) } }
}

// ─── Entregas, balcão e totem ────────────────────────────────────────────────

function enderecoTexto(pedido: Registro): string {
  const e = pedido.endereco as Record<string, unknown> | null | undefined
  if (!e) return ''
  return [e.logradouro, e.numero, e.bairro, e.cidade, e.uf].filter(Boolean).join(', ')
}

export function resumoPedido(banco: Banco, p: Registro) {
  const seps = separacoesDoPedido(banco, String(p.id))
  const ativas = seps.filter((r) => ATIVAS.includes(String(r.status)))
  const etapa = etapaDoPedido(p)
  // "Separado" sem cobrir o pedido (ordem de um item cancelada antes desta conferência existir).
  const faltaSeparar = etapa === 'separado' && seps.length ? textoPorSeparar(banco, p) : ''
  return {
    id: p.id,
    numero: String(p.numero),
    // Pedido com mais de um tipo de entrega: esta linha é só uma parte dele.
    parte: p.pedidoPaiId ? { rotulo: String(p.parteRotulo ?? ''), indice: Number(p.parteIndice) || 0, de: Number(p.parteDe) || 0, pedidoId: String(p.pedidoPaiId) } : null,
    clienteNome: p.clienteNome ?? '',
    total: Number(p.total) || 0,
    modalidade: modalidadeDoPedido(p.prazoEntrega),
    etapa,
    agendamento: (p.agendamento as { data?: string; hora?: string; periodo?: string | null } | undefined) ?? null,
    endereco: enderecoTexto(p),
    quantidadeItens: ((p.itens as unknown[] | undefined) ?? []).length,
    separacao: {
      total: seps.filter((r) => r.status !== 'cancelada').length,
      concluidas: seps.filter((r) => r.status === 'concluida').length,
      responsaveis: [...new Set(ativas.map((r) => String(r.responsavelNome ?? '')).filter(Boolean))],
      semResponsavel: ativas.filter((r) => !r.responsavelId).length,
    },
    entregador: (p.entrega as { entregadorNome?: string } | undefined)?.entregadorNome ?? null,
    saidaEm: (p.saidaEstoque as { em?: string } | undefined)?.em ?? null,
    entregueEm: (p.entrega as { entregueEm?: string } | undefined)?.entregueEm ?? null,
    faltaSeparar: !!faltaSeparar,
    aviso: (p.avisoLogistica as string) ?? (faltaSeparar ? `Falta separar: ${faltaSeparar}.` : null),
  }
}

function acharPedido(banco: Banco, id: string) {
  const p = acharPedidoDaLogistica(banco, id)
  if (!p) throw new ErroLogistica('Pedido de venda não encontrado.', 404)
  return p
}

/**
 * Marca a data da entrega. A encomenda com frete vira entrega aqui: a mercadoria já chegou e, da
 * separação em diante, o caminho é o mesmo.
 */
export function agendarEntrega(banco: Banco, pedido: Registro, corpo: Record<string, unknown>, usuario: Registro) {
  const encomenda = modalidadeDoPedido(pedido.prazoEntrega) === 'encomenda' && Number(pedido.valorFrete) > 0
  if (modalidadeDoPedido(pedido.prazoEntrega) !== 'entregar' && !encomenda) throw new ErroLogistica('Só pedido com entrega tem agendamento.')
  const etapa = etapaDoPedido(pedido)
  if (['cancelado', 'devolvido'].includes(etapa)) throw new ErroLogistica('Este pedido foi cancelado ou devolvido: não há entrega para agendar.', 409)
  if (['saiu_para_entrega', 'entregue'].includes(etapa)) throw new ErroLogistica('Esta entrega já saiu.', 409)
  if (encomenda) {
    if (etapa === 'aguardando_pagamento') throw new ErroLogistica('Este pedido ainda não foi pago.', 409)
    if (faltaDeEstoque(banco, itensQueSaem(banco, pedido)).length) throw new ErroLogistica('A mercadoria desta encomenda ainda não chegou.', 409)
    const semControle = itensQueSaem(banco, pedido).some((i) => {
      const produto = produtoDoItem(banco, i)
      return !produto || produto.controlaEstoque === false
    })
    if (etapa === 'aguardando_separacao' && !pedido.temSeparacao && !semControle && !encomendasQueChegaram(banco).some((x) => x.id === pedido.id)) {
      throw new ErroLogistica('O que chegou está guardado para uma encomenda vendida antes desta.', 409)
    }
  }
  const data = String(corpo.data ?? '')
  const hora = String(corpo.hora ?? '')
  const problema = validarAgendamento(data, hora)
  if (problema) throw new ErroLogistica(problema)
  if (encomenda) {
    pedido.prazoEntrega = 'entregar'
    pedido.eraEncomenda = true
    pedido.clienteAvisadoEm = agora()
    pedido.clienteAvisadoPor = String(usuario.nome ?? '')
  }
  // Sem o período no pedido, vale o que já estava (o combinado na venda): decide a prioridade.
  const periodo = 'periodo' in corpo ? corpo.periodo : (pedido.agendamento as { periodo?: string | null } | undefined)?.periodo
  pedido.agendamento = { data, hora: hora || null, periodo: periodo === 'manha' || periodo === 'tarde' ? periodo : null, por: String(usuario.nome ?? ''), em: agora() }
  pedido.avisoLogistica = null
  liberarEntregasDoDia(banco)
}

/** O cliente chegou para retirar: o que ainda está em separação passa na frente. */
function clienteChegou(banco: Banco, pedido: Registro) {
  pedido.retiradaSolicitadaEm = pedido.retiradaSolicitadaEm ?? agora()
  const prioridade = prioridadeDaSeparacao(modalidadeDoPedido(pedido.prazoEntrega), null, regrasConvocacaoDe(banco).prioridadeSeparacao)
  for (const r of separacoesDoPedido(banco, String(pedido.id))) {
    if (!ATIVAS.includes(String(r.status)) || Number(r.prioridade) <= prioridade) continue
    r.prioridade = prioridade
    const missao = missaoDaRequisicao(banco, r)
    if (missao && Number(missao.prioridade) > prioridade) missao.prioridade = prioridade
  }
}

/** Separa com o cliente já esperando: a marca vem antes, porque é ela que decide a prioridade. */
function separarComClienteAqui(banco: Banco, pedido: Registro, usuario: Registro): number[] {
  const antes = pedido.retiradaSolicitadaEm
  pedido.retiradaSolicitadaEm = antes ?? agora()
  try {
    return criarSeparacaoDoPedido(banco, pedido, usuario)
  } catch (e) {
    if (antes === undefined) delete pedido.retiradaSolicitadaEm
    else pedido.retiradaSolicitadaEm = antes
    throw e
  }
}

export function tratarLogistica(
  banco: Banco,
  metodo: string,
  segmentos: string[],
  params: URLSearchParams,
  corpo: Record<string, unknown>,
  usuario: Registro
): Resposta {
  const [, rota, id, acao] = segmentos
  const hoje = hojeLocal()

  if (metodo === 'GET' && rota === 'entregas') {
    liberarEntregasDoDia(banco)
    distribuirSeparacoes(banco)
    const entregas = pedidosDaLogistica(banco)
      .filter((p) => modalidadeDoPedido(p.prazoEntrega) === 'entregar')
      .map((p) => resumoPedido(banco, p))
      .filter((p) => !['aguardando_pagamento', 'cancelado', 'devolvido'].includes(p.etapa) &&(p.etapa !== 'entregue' || diaBrasilia(p.entregueEm) === hoje))
      .sort((a, b) => {
        // Sem hora marcada, o período da venda ordena: manhã antes da tarde.
        const hora = (x: typeof a) => x.agendamento?.hora ?? (x.agendamento?.periodo === 'manha' ? '11:59' : x.agendamento?.periodo === 'tarde' ? '17:59' : '99:99')
        const chave = (x: typeof a) => `${x.agendamento?.data ?? '9999-99-99'} ${hora(x)}`
        return chave(a).localeCompare(chave(b))
      })
    return { corpo: { entregas, entregadores: situacaoDosColaboradores(banco, 'entrega') } }
  }

  if (metodo === 'GET' && rota === 'balcao') {
    distribuirSeparacoes(banco)
    const pedidos = pedidosDaLogistica(banco)
      .filter((p) => modalidadeDoPedido(p.prazoEntrega) !== 'entregar')
      .map((p) => resumoPedido(banco, p))
      .filter((p) => ['em_separacao', 'separado'].includes(p.etapa) || (p.etapa === 'aguardando_separacao' && (p.modalidade === 'no_ato' || p.separacao.concluidas > 0)))
      .sort((a, b) => (a.etapa === 'separado' ? 0 : 1) - (b.etapa === 'separado' ? 0 : 1) || Number(a.numero) - Number(b.numero))
    return { corpo: { pedidos } }
  }

  // Painel do cliente (TV): o link é um só para a loja; gerar outro derruba o anterior.
  if (rota === 'painel-cliente' && !id) {
    if (metodo === 'GET') return { corpo: { token: tokenDoPainel(banco) } }
    if (metodo === 'POST') return { corpo: { token: gerarTokenDoPainel(banco, usuario) }, status: 201 }
  }

  if (metodo === 'GET' && rota === 'colaboradores') {
    return { corpo: { separacao: situacaoDosColaboradores(banco, 'separacao'), entrega: situacaoDosColaboradores(banco, 'entrega') } }
  }

  if (metodo === 'GET' && rota === 'pedidos' && !id) return { corpo: pedidosDaTela(banco) }

  if (rota === 'pedidos' && id) {
    const pedido = acharPedido(banco, id)
    if ((metodo === 'PUT' || metodo === 'PATCH') && acao === 'agendamento') {
      agendarEntrega(banco, pedido, corpo, usuario)
      return { corpo: { pedido: resumoPedido(banco, pedido) } }
    }
    if (metodo === 'POST' && acao === 'separacao') {
      pedido.avisoLogistica = null
      // Mandar separar uma retirada pelo balcão quer dizer que o cliente está ali.
      const retira = ['a_retirar', 'encomenda'].includes(modalidadeDoPedido(pedido.prazoEntrega))
      const numeros = retira ? separarComClienteAqui(banco, pedido, usuario) : criarSeparacaoDoPedido(banco, pedido, usuario)
      return { corpo: { pedido: resumoPedido(banco, pedido), separacoes: numeros }, status: 201 }
    }
    if (metodo === 'POST' && acao === 'cliente-chegou') {
      if (!['a_retirar', 'encomenda'].includes(modalidadeDoPedido(pedido.prazoEntrega))) throw new ErroLogistica('Este pedido não é de retirada.', 409)
      if (pedido.devolvidoPorPrazo || retiradaVencida(pedido, hojeDataCivil())) throw new ErroLogistica('O prazo de retirada venceu: um supervisor precisa liberar no pedido (botão “Liberar retirada”).', 409)
      if (etapaDoPedido(pedido) === 'aguardando_separacao') {
        separarComClienteAqui(banco, pedido, usuario)
      } else if (['em_separacao', 'separado'].includes(etapaDoPedido(pedido))) {
        clienteChegou(banco, pedido)
        if (etapaDoPedido(pedido) === 'separado') chamarNoPainel(pedido, null)
      } else throw new ErroLogistica(`O pedido nº ${pedido.numero} está "${ROTULO_ETAPA[etapaDoPedido(pedido)]}": não há o que retirar.`, 409)
      distribuirSeparacoes(banco)
      return { corpo: { pedido: resumoPedido(banco, pedido) } }
    }
    if (metodo === 'POST' && acao === 'chamar-painel') {
      if (etapaDoPedido(pedido) !== 'separado') throw new ErroLogistica('Só dá para chamar no painel um pedido que já está separado.', 409)
      if (modalidadeDoPedido(pedido.prazoEntrega) === 'entregar') throw new ErroLogistica('Pedido de entrega não aparece no painel do cliente.', 409)
      return { corpo: { chamadoEm: chamarNoPainel(pedido, usuario) } }
    }
    if (metodo === 'POST' && acao === 'entregue') {
      if (etapaDoPedido(pedido) !== 'saiu_para_entrega') throw new ErroLogistica('Só confirma a entrega de pedido que saiu para entrega.', 409)
      pedido.status = 'entregue'
      pedido.entrega = { ...((pedido.entrega as object) ?? {}), entregueEm: agora(), confirmadoPor: String(usuario.nome ?? ''), recebidoPor: String(corpo.recebidoPor ?? '') || null }
      pedido.updatedAt = agora()
      return { corpo: { pedido: resumoPedido(banco, pedido) } }
    }
  }

  // Totem: o cliente digita o nº do pedido ou o CPF/CNPJ.
  if (rota === 'retirada') {
    if (metodo === 'GET' && !id) {
      const busca = String(params.get('busca') ?? '').trim()
      const d = digitos(busca)
      if (!d) throw new ErroLogistica('Digite o número do pedido ou o CPF/CNPJ.')
      const clientes = colecao(banco, 'clientes').filter((c) => d.length >= 11 && digitos(c.cnpj ?? c.cpf ?? c.documento) === d)
      const hoje = hojeDataCivil()
      /** Separados antes de o cliente vir: no totem ele ainda precisa avisar que chegou. */
      const separadaAntes = new Set<unknown>()
      const pedidos = pedidosDaLogistica(banco)
        .filter((p) => ['a_retirar', 'encomenda'].includes(modalidadeDoPedido(p.prazoEntrega)))
        .filter((p) => String(p.numero) === d || clientes.some((c) => c.id === p.clienteId))
        .filter((p) => !p.devolvidoPorPrazo)
        .map((p) => {
          if (!p.retiradaSolicitadaEm) separadaAntes.add(p.id)
          return { resumo: resumoPedido(banco, p), vencida: retiradaVencida(p, hoje) }
        })
        .filter(({ resumo }) => !['entregue', 'cancelado', 'devolvido'].includes(resumo.etapa))
        .map(({ resumo: p, vencida }) => ({
          id: p.id,
          numero: p.numero,
          // No totem mostra só o primeiro nome do cliente.
          cliente: String(p.clienteNome).split(' ')[0],
          quantidadeItens: p.quantidadeItens,
          etapa: p.etapa,
          podeRetirar: !vencida && (p.etapa === 'aguardando_separacao' || (['em_separacao', 'separado'].includes(p.etapa) && separadaAntes.has(p.id))),
          aviso: vencida
            ? MENSAGEM_TOTEM_RETIRADA_VENCIDA
            : p.etapa === 'aguardando_pagamento'
              ? 'Este pedido ainda não foi pago. Pague no caixa e volte aqui para retirar.'
              : '',
        }))
      return { corpo: { pedidos } }
    }
    if (metodo === 'POST' && id) {
      const pedido = acharPedido(banco, id)
      if (!['a_retirar', 'encomenda'].includes(modalidadeDoPedido(pedido.prazoEntrega))) {
        throw new ErroLogistica('Este pedido não é de retirada. Procure o balcão.', 409)
      }
      if (pedido.devolvidoPorPrazo) {
        throw new ErroLogistica('Este pedido foi devolvido porque o prazo de retirada venceu. Procure o balcão.', 409)
      }
      if (retiradaVencida(pedido, hojeDataCivil())) throw new ErroLogistica(MENSAGEM_TOTEM_RETIRADA_VENCIDA, 409)
      if (!pedido.retiradaSolicitadaEm && ['em_separacao', 'separado'].includes(etapaDoPedido(pedido))) {
        clienteChegou(banco, pedido)
        const pronto = etapaDoPedido(pedido) === 'separado'
        if (pronto) chamarNoPainel(pedido, null)
        distribuirSeparacoes(banco)
        return {
          corpo: {
            pedido: { id: pedido.id, numero: String(pedido.numero) },
            separacoes: [],
            mensagem: pronto ? `Pedido nº ${pedido.numero} já está separado. Vá ao balcão para retirar.` : `Pedido nº ${pedido.numero} está terminando de ser separado. Aguarde ser chamado no balcão.`,
          },
          status: 201,
        }
      }
      try {
        const numeros = separarComClienteAqui(banco, pedido, usuario)
        const responsaveis = [...new Set(separacoesDoPedido(banco, String(pedido.id)).map((r) => r.responsavelNome).filter(Boolean))]
        return {
          corpo: {
            pedido: { id: pedido.id, numero: String(pedido.numero) },
            separacoes: numeros,
            mensagem: responsaveis.length
              ? `Pedido nº ${pedido.numero} em separação com ${responsaveis.join(', ')}. Aguarde ser chamado no balcão.`
              : `Pedido nº ${pedido.numero} na fila de separação. Aguarde ser chamado no balcão.`,
          },
          status: 201,
        }
      } catch (e) {
        if (e instanceof ErroLogistica && e.message.startsWith('Sem estoque')) {
          throw new ErroLogistica('A mercadoria deste pedido ainda não está disponível. Procure o balcão.', 409)
        }
        throw e
      }
    }
  }

  throw new ErroLogistica('Rota de logística não encontrada.', 404)
}
