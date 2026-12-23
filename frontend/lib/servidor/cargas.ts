/**
 * Cargas de entrega na API local (regras em lib/cargas.ts). O relógio monta as cargas quando a
 * separação do dia começa; as chamadas (chamadas-logistica.ts) levam o trabalho a quem carrega e ao
 * motorista. Aqui ficam a montagem e o que cada um registra.
 *
 *   GET  /cargas                                  → { cargas, veiculos, motoristas }   (tela Pedidos)
 *   GET  /cargas/minhas                           → { cargas, avulsas }                (motorista)
 *   GET  /cargas/:id                              → { carga }
 *   PUT  /cargas/:id                              → { ordem?, veiculoId?, motoristaId? }
 *   POST /cargas/:id/{tirar|ler|concluir|sair|voltei}
 *   POST /cargas/entregas/:pedidoId/{entregue|nao-entregue}
 */
import { CONFIG_FRETE_PADRAO, linkGoogleMaps, pontoValido, type ConfigFrete, type PontoMapa } from '@/lib/frete'
import {
  CARGA_ATIVA,
  CARGA_NA_LOJA,
  MOTIVOS_NAO_ENTREGA,
  codigoDoVolume,
  dividirPorVeiculo,
  lerCodigoDeVolume,
  ordenarRoteiro,
  type PedidoParaCarga,
  type StatusCarga,
  type Turno,
} from '@/lib/cargas'
import { contatoSimplesDaLista } from '@/lib/contato-endereco-cadastro'
import { etapaDoPedido, hojeLocal, modalidadeDoPedido } from '@/lib/logistica'
import { pontoSalvoDoCliente } from '@/lib/ponto-entrega'
import { colecao, novoId, proximoNumero, type Banco, type Registro } from '@/lib/servidor/banco-json'
import { faltaDeEstoque, itensQueSaem, produtoDoItem } from '@/lib/servidor/estoque'
import { atividadesDaPessoa } from '@/lib/servidor/funcoes-logistica'
import { ErroLogistica } from '@/lib/servidor/logistica'
import { parametrosLogisticaDe } from '@/lib/servidor/parametros-logistica'
import { acharPedidoDaLogistica, nomeDoPedido, pedidosDaLogistica } from '@/lib/servidor/partes-pedido'
import { desfazerSaidaDaEntrega, impedimentoDaSaida, registrarSaida } from '@/lib/servidor/saida-estoque'

type Resposta = { corpo: unknown; status?: number }

export type Parada = {
  pedidoId: string
  status: 'pendente' | 'entregue' | 'nao_entregue'
  /** Volumes já conferidos no carregamento (nº do volume). */
  lidos: number[]
  em: string | null
  motivo: string | null
}

export type Carga = {
  id: string
  numero: number
  data: string
  turno: Turno
  status: StatusCarga
  veiculoId: string | null
  motoristaId: string | null
  motoristaNome: string | null
  paradas: Parada[]
  aviso: string
  /** Alguém mudou a ordem à mão: pedido novo entra no fim, sem reordenar. */
  ordemManual: boolean
  /** Quem cuida dos pedidos escolheu: o sistema não troca. */
  veiculoManual?: boolean
  motoristaManual?: boolean
  /** Pedidos que saíram da carga com volume já dentro do veículo. */
  descarregar?: string[]
  carregadorId: string | null
  carregadorNome: string | null
  carregadaEm: string | null
  saiuEm: string | null
  encerradaEm: string | null
  criadaEm: string
}

const arredKg = (v: number) => Math.round(v * 10) / 10
export const cargasDe = (banco: Banco) => colecao(banco, 'cargas') as unknown as Carga[]
const ativa = (c: Carga) => CARGA_ATIVA.includes(c.status)
const naLoja = (c: Carga) => CARGA_NA_LOJA.includes(c.status)
const texto = (v: unknown) => String(v ?? '').trim()

// ─── O pedido visto pela carga ───────────────────────────────────────────────

const enderecoDe = (p: Registro) => (p.endereco ?? {}) as Record<string, unknown>

function pontoDoPedido(banco: Banco, p: Registro): PontoMapa | null {
  const e = enderecoDe(p)
  const marcado = { latitude: Number(e.latitude ?? NaN), longitude: Number(e.longitude ?? NaN) }
  if (e.latitude != null && e.longitude != null && pontoValido(marcado)) return marcado
  const salvo = pontoSalvoDoCliente(colecao(banco, 'clientes').find((c) => c.id === p.clienteId), e)
  return salvo ? { latitude: salvo.latitude, longitude: salvo.longitude } : null
}

export function pesoDoPedido(banco: Banco, p: Registro): number {
  return arredKg(
    itensQueSaem(banco, p).reduce((s, i) => {
      const produto = produtoDoItem(banco, i)
      return s + (Number(produto?.pesoKg ?? produto?.pesoBruto ?? produto?.peso) || 0) * (Number(i.quantidade) || 0)
    }, 0)
  )
}

export const volumesDoPedido = (p: Registro) => Math.max(1, Math.floor(Number((p.separacao as { volumes?: number } | undefined)?.volumes) || 1))

const paraRoteiro = (banco: Banco, p: Registro): PedidoParaCarga => ({
  id: String(p.id),
  pesoKg: pesoDoPedido(banco, p),
  ponto: pontoDoPedido(banco, p),
  cidade: texto(enderecoDe(p).cidade),
  bairro: texto(enderecoDe(p).bairro),
})

type Agendamento = { data?: string; hora?: string | null; periodo?: string | null } | null | undefined

/** Dia em que a entrega sai (a atrasada sai hoje) e o período. */
function quandoSai(p: Registro, hoje: string): { data: string; turno: Turno } | null {
  const a = p.agendamento as Agendamento
  if (!a?.data) return null
  const turno: Turno = a.periodo === 'manha' || a.periodo === 'tarde' ? a.periodo : a.hora ? (a.hora < '12:00' ? 'manha' : 'tarde') : null
  return { data: a.data < hoje ? hoje : a.data, turno }
}

// ─── Frota ───────────────────────────────────────────────────────────────────

export type VeiculoCadastrado = { id: string; placa: string; tipoVeiculoId: string | null; motoristaId: string | null; capacidadeKg: number | null; ativo: boolean }

export function frotaDe(banco: Banco) {
  const tipos = colecao(banco, 'tiposVeiculo')
  return (colecao(banco, 'veiculos') as unknown as VeiculoCadastrado[]).map((v) => {
    const tipo = tipos.find((t) => t.id === v.tipoVeiculoId)
    return { ...v, tipoNome: texto(tipo?.nome), capacidadeKg: Number(v.capacidadeKg) || Number(tipo?.pesoMaximoKg) || 0 }
  })
}

const pessoaDe = (banco: Banco, id: unknown) => colecao(banco, 'funcionarios').find((f) => f.id === id)

/** Quem pode dirigir: a função do cargo inclui a entrega. */
export function motoristasDe(banco: Banco) {
  return colecao(banco, 'funcionarios')
    .filter((f) => f.ativo !== false && atividadesDaPessoa(banco, String(f.id)).includes('entrega'))
    .map((f) => ({ id: String(f.id), nome: String(f.nome ?? '') }))
}

function darVeiculo(banco: Banco, c: Carga, veiculoId: string | null) {
  c.veiculoId = veiculoId
  if (c.motoristaManual) return
  const motorista = pessoaDe(banco, frotaDe(banco).find((v) => v.id === veiculoId)?.motoristaId)
  c.motoristaId = motorista && motorista.ativo !== false ? String(motorista.id) : null
  c.motoristaNome = c.motoristaId ? String(motorista!.nome ?? '') : null
}

// ─── Montagem ────────────────────────────────────────────────────────────────

const origemDaEntrega = (banco: Banco): PontoMapa | null => {
  const o = { ...CONFIG_FRETE_PADRAO, ...((banco.configFrete as Partial<ConfigFrete>) ?? {}) }.origem
  return pontoValido(o) ? o : null
}

const mesmoTurno = (a: Turno, b: Turno) => a === b || !a || !b

function reordenar(banco: Banco, c: Carga) {
  if (c.ordemManual) return
  const pedidos = c.paradas.flatMap((x) => acharPedidoDaLogistica(banco, x.pedidoId) ?? [])
  const ordem = ordenarRoteiro(pedidos.map((p) => paraRoteiro(banco, p)), origemDaEntrega(banco)).map((p) => p.id)
  c.paradas.sort((a, b) => ordem.indexOf(a.pedidoId) - ordem.indexOf(b.pedidoId))
}

const pesoDaCarga = (banco: Banco, c: Carga) =>
  arredKg(c.paradas.reduce((s, x) => {
    const p = acharPedidoDaLogistica(banco, x.pedidoId)
    return s + (p ? pesoDoPedido(banco, p) : 0)
  }, 0))

/** Volume já no veículo de um pedido que não vai mais: alguém precisa tirar. */
function marcarParaDescarregar(banco: Banco, c: Carga, saem: readonly Parada[]) {
  const numeros = saem.filter((x) => x.lidos.length || c.status === 'carregada').map((x) => String(acharPedidoDaLogistica(banco, x.pedidoId)?.numero ?? '')).filter(Boolean)
  if (numeros.length) c.descarregar = [...new Set([...(c.descarregar ?? []), ...numeros])]
}

export const avisoDeDescarregar = (c: Carga) => (c.descarregar?.length ? `Tire do veículo: ${c.descarregar.map((n) => `pedido nº ${n}`).join(', ')}. Não vai mais nesta carga.` : '')

const novaParada = (pedidoId: string): Parada => ({ pedidoId, status: 'pendente', lidos: [], em: null, motivo: null })

/** Acompanha o que mudou fora da carga: cancelado, remarcado, entregue por outra tela, dia que passou. */
function acompanhar(banco: Banco, agora: Date) {
  const hoje = hojeLocal(agora)
  for (const c of cargasDe(banco)) {
    if (!ativa(c)) continue
    if (c.status === 'na_rua') {
      for (const x of c.paradas) {
        const p = acharPedidoDaLogistica(banco, x.pedidoId)
        if (x.status !== 'pendente') continue
        if (!p || etapaDoPedido(p) === 'entregue') Object.assign(x, { status: 'entregue', em: (p?.entrega as { entregueEm?: string } | undefined)?.entregueEm ?? agora.toISOString() })
        else if (etapaDoPedido(p) === 'devolvido') Object.assign(x, { status: 'nao_entregue', motivo: 'Pedido devolvido', em: agora.toISOString() })
      }
      // O motorista esqueceu de dizer que voltou: no dia seguinte a carga se encerra sozinha.
      if (c.saiuEm && hojeLocal(new Date(c.saiuEm)) < hoje && c.paradas.every((x) => x.status !== 'pendente')) Object.assign(c, { status: 'encerrada', encerradaEm: agora.toISOString() })
      continue
    }
    if (c.data < hoje) c.data = hoje
    const antes = c.paradas
    c.paradas = antes.filter((x) => {
      const p = acharPedidoDaLogistica(banco, x.pedidoId)
      const quando = p && quandoSai(p, hoje)
      return !!p && !!quando && ['em_separacao', 'separado', 'aguardando_separacao'].includes(etapaDoPedido(p)) && quando.data === c.data && (c.status !== 'montada' || mesmoTurno(quando.turno, c.turno))
    })
    marcarParaDescarregar(banco, c, antes.filter((x) => !c.paradas.includes(x)))
    if (!c.paradas.length) Object.assign(c, { status: 'cancelada', encerradaEm: agora.toISOString() })
    // O que faltava ler saiu da carga: o que ficou já está todo no veículo.
    else if (c.status === 'carregando' && tudoLido(banco, c)) terminarCarregamento(c, { id: String(c.carregadorId ?? ''), nome: c.carregadorNome }, agora)
  }
}

/** Põe cada entrega que já está em separação numa carga. */
export function montarCargas(banco: Banco, agora = new Date()): void {
  acompanhar(banco, agora)
  const hoje = hojeLocal(agora)
  const cargas = cargasDe(banco)
  const comCarga = new Set(cargas.filter(ativa).flatMap((c) => c.paradas.map((x) => x.pedidoId)))
  const soltos = pedidosDaLogistica(banco).flatMap((p) => {
    if (modalidadeDoPedido(p.prazoEntrega) !== 'entregar' || comCarga.has(String(p.id)) || !['em_separacao', 'separado'].includes(etapaDoPedido(p))) return []
    const quando = quandoSai(p, hoje)
    return quando ? [{ p, ...quando, rota: paraRoteiro(banco, p) }] : []
  })
  const frota = frotaDe(banco).filter((v) => v.ativo !== false)
  const capacidade = (id: string | null) => frota.find((v) => v.id === id)?.capacidadeKg ?? 0

  // Carga montada antes de haver veículo cadastrado (ou com veículo desativado).
  for (const c of cargas) {
    if (c.status !== 'montada' || !frota.length || frota.some((v) => v.id === c.veiculoId) || (c.veiculoManual && !c.veiculoId)) continue
    const emUso = new Set(cargas.filter((x) => x !== c && ativa(x) && x.data === c.data && mesmoTurno(x.turno, c.turno)).map((x) => x.veiculoId))
    const [lote] = dividirPorVeiculo([{ id: c.id, pesoKg: pesoDaCarga(banco, c), ponto: null, cidade: '', bairro: '' }], frota.filter((v) => !emUso.has(v.id)), frota)
    darVeiculo(banco, c, lote.veiculoId)
    c.aviso = lote.aviso
  }
  if (!soltos.length) return

  // 1º: completa a carga do mesmo dia que ainda não começou a ser carregada.
  const sobra: typeof soltos = []
  for (const s of soltos) {
    const cabeEm = cargas
      .filter((c) => c.status === 'montada' && c.data === s.data && mesmoTurno(c.turno, s.turno) && s.p.foraDaCargaId !== c.id)
      .filter((c) => !(capacidade(c.veiculoId) > 0) || pesoDaCarga(banco, c) + s.rota.pesoKg <= capacidade(c.veiculoId) + 1e-6)
    const mesmoBairro = (c: Carga) => c.paradas.some((x) => {
      const p = acharPedidoDaLogistica(banco, x.pedidoId)
      return !!p && texto(enderecoDe(p).bairro).toLowerCase() === s.rota.bairro.toLowerCase()
    })
    const c = cabeEm.find(mesmoBairro) ?? cabeEm[0]
    if (!c) {
      sobra.push(s)
      continue
    }
    c.paradas.push(novaParada(s.rota.id))
    c.turno = c.turno ?? s.turno
    reordenar(banco, c)
  }

  // 2º: o que sobrou vira carga nova. Sem período combinado, vai com quem tem.
  for (const data of new Set(sobra.map((s) => s.data))) {
    const doDia = sobra.filter((s) => s.data === data)
    const turnos = [...new Set(doDia.map((s) => s.turno).filter((t): t is 'manha' | 'tarde' => !!t))].sort()
    const padrao = turnos[0] ?? null
    for (const turno of turnos.length ? turnos : [null]) {
      const grupo = doDia.filter((s) => (s.turno ?? padrao) === turno)
      const emUso = new Set(cargas.filter((c) => ativa(c) && c.data === data && mesmoTurno(c.turno, turno)).map((c) => c.veiculoId))
      const rota = ordenarRoteiro(grupo.map((s) => s.rota), origemDaEntrega(banco))
      for (const lote of dividirPorVeiculo(rota, frota.filter((v) => !emUso.has(v.id)), frota)) {
        const nova: Carga = {
          id: novoId(), numero: proximoNumero(banco, 'cargas', cargas as unknown as Registro[]), data, turno, status: 'montada', veiculoId: null, motoristaId: null, motoristaNome: null,
          paradas: lote.pedidos.map(novaParada), aviso: lote.aviso, ordemManual: false, carregadorId: null, carregadorNome: null, carregadaEm: null, saiuEm: null, encerradaEm: null, criadaEm: agora.toISOString(),
        }
        darVeiculo(banco, nova, lote.veiculoId)
        cargas.push(nova)
      }
    }
  }
}

// ─── O que as chamadas precisam saber ────────────────────────────────────────

/** Pedidos da carga que ainda não estão separados (ela só é carregada completa). */
export function pedidosQueFaltamSeparar(banco: Banco, c: Carga): Registro[] {
  return c.paradas.flatMap((x) => {
    const p = acharPedidoDaLogistica(banco, x.pedidoId)
    return p && etapaDoPedido(p) !== 'separado' ? [p] : []
  })
}

const veiculoNaRua = (banco: Banco, c: Carga) => !!c.veiculoId && cargasDe(banco).some((x) => x !== c && x.status === 'na_rua' && x.veiculoId === c.veiculoId)

export function prontaParaCarregar(banco: Banco, c: Carga, agora = new Date()): boolean {
  return ['montada', 'carregando'].includes(c.status) && c.data <= hojeLocal(agora) && !pedidosQueFaltamSeparar(banco, c).length && !veiculoNaRua(banco, c)
}

/** Motoristas que estão fazendo entrega: não recebem trabalho do depósito. */
export const motoristasNaRua = (banco: Banco) => cargasDe(banco).filter((c) => c.status === 'na_rua' && c.motoristaId).map((c) => String(c.motoristaId))

export function nomeDaCarga(banco: Banco, c: Carga): string {
  const v = frotaDe(banco).find((x) => x.id === c.veiculoId)
  return `carga nº ${c.numero}${v ? ` (${[v.tipoNome, v.placa].filter(Boolean).join(' ')})` : ''}`
}

/** O motorista aceitou a chamada: a carga passa a ser dele. */
export function assumirCarga(banco: Banco, cargaId: string | null, usuario: Registro) {
  const c = cargasDe(banco).find((x) => x.id === cargaId)
  if (c && naLoja(c)) Object.assign(c, { motoristaId: String(usuario.id), motoristaNome: String(usuario.nome ?? '') })
}

// ─── Para as telas ───────────────────────────────────────────────────────────

const enderecoEscrito = (p: Registro) => {
  const e = enderecoDe(p)
  return [e.logradouro, e.numero, e.complemento, e.bairro, e.cidade, e.uf].map(texto).filter(Boolean).join(', ')
}

function paradaParaTela(banco: Banco, p: Registro, contato: boolean) {
  const e = enderecoDe(p)
  const ponto = pontoDoPedido(banco, p)
  const separacao = (p.separacao ?? {}) as { areaExpedicao?: string | null }
  const parte = p.pedidoPaiId ? Number(p.parteIndice) || null : null
  const cliente = contato ? colecao(banco, 'clientes').find((c) => c.id === p.clienteId) : undefined
  const telefones = Array.isArray(cliente?.contatos) ? contatoSimplesDaLista(cliente.contatos as never[]) : null
  const enderecoTexto = enderecoEscrito(p)
  return {
    pedidoId: String(p.id),
    numero: String(p.numero),
    nome: nomeDoPedido(p),
    clienteNome: texto(p.clienteNome) || 'Cliente',
    endereco: enderecoTexto,
    bairro: texto(e.bairro),
    cidade: texto(e.cidade),
    referencia: texto(e.referencia),
    mapa: ponto ? linkGoogleMaps(ponto) : enderecoTexto ? `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(enderecoTexto)}` : null,
    telefone: contato ? texto(telefones?.telefone ?? cliente?.telefone ?? enderecoDe(p).telefone) || null : null,
    agendamento: (p.agendamento as Agendamento) ?? null,
    observacoes: texto(p.observacoes),
    volumes: volumesDoPedido(p),
    codigos: Array.from({ length: volumesDoPedido(p) }, (_, i) => codigoDoVolume(p.numero, parte, i + 1)),
    areaExpedicao: separacao.areaExpedicao ?? null,
    pesoKg: pesoDoPedido(banco, p),
    etapa: etapaDoPedido(p),
  }
}

export function cargaParaTela(banco: Banco, c: Carga, opcoes: { contato?: boolean } = {}, agora = new Date()) {
  const veiculo = frotaDe(banco).find((v) => v.id === c.veiculoId)
  const paradas = c.paradas.flatMap((x, i) => {
    const p = acharPedidoDaLogistica(banco, x.pedidoId)
    return p ? [{ ...paradaParaTela(banco, p, !!opcoes.contato), ordem: i + 1, status: x.status, lidos: x.lidos.length, motivo: x.motivo, em: x.em }] : []
  })
  const pesoKg = arredKg(paradas.reduce((s, p) => s + p.pesoKg, 0))
  const faltam = naLoja(c) ? pedidosQueFaltamSeparar(banco, c) : []
  return {
    id: c.id,
    numero: c.numero,
    data: c.data,
    turno: c.turno,
    status: c.status,
    veiculo: veiculo ? { id: veiculo.id, placa: veiculo.placa, tipo: veiculo.tipoNome, capacidadeKg: veiculo.capacidadeKg } : null,
    motoristaId: c.motoristaId,
    motoristaNome: c.motoristaNome,
    carregadorNome: c.carregadorNome,
    paradas,
    pesoKg,
    volumes: paradas.reduce((s, p) => s + p.volumes, 0),
    volumesLidos: paradas.reduce((s, p) => s + Math.min(p.lidos, p.volumes), 0),
    conferirVolumes: parametrosLogisticaDe(banco).conferirCarregamento,
    pronta: prontaParaCarregar(banco, c, agora),
    espera: faltam.length
      ? `Esperando a separação: ${faltam.map((p) => `nº ${p.numero}`).join(', ')}.`
      : naLoja(c) && veiculoNaRua(banco, c)
        ? 'O veículo está na rua com outra carga.'
        : '',
    aviso: [avisoDeDescarregar(c), veiculo && veiculo.capacidadeKg > 0 && pesoKg > veiculo.capacidadeKg ? 'O peso passa da capacidade do veículo.' : '', c.aviso.includes('outra viagem') ? c.aviso : ''].filter(Boolean).join(' '),
    carregadaEm: c.carregadaEm,
    saiuEm: c.saiuEm,
  }
}
export type CargaNaTela = ReturnType<typeof cargaParaTela>

/** Entregas que saíram com a pessoa fora de uma carga (registradas à mão em Pedidos). */
function avulsasDe(banco: Banco, pessoaId: string) {
  const naCarga = new Set(cargasDe(banco).filter((c) => c.status === 'na_rua').flatMap((c) => c.paradas.map((x) => x.pedidoId)))
  return pedidosDaLogistica(banco).filter(
    (p) => etapaDoPedido(p) === 'saiu_para_entrega' && (p.entrega as { entregadorId?: string } | undefined)?.entregadorId === pessoaId && !naCarga.has(String(p.id))
  )
}

// ─── Carregamento ────────────────────────────────────────────────────────────

const tudoLido = (banco: Banco, c: Carga) =>
  c.paradas.every((k) => {
    const pedido = acharPedidoDaLogistica(banco, k.pedidoId)
    return !pedido || k.lidos.length >= volumesDoPedido(pedido)
  })

function terminarCarregamento(c: Carga, usuario: Registro, agora: Date) {
  Object.assign(c, { status: 'carregada', carregadaEm: agora.toISOString(), carregadorId: String(usuario.id), carregadorNome: String(usuario.nome ?? '') })
}

function exigirCarregavel(banco: Banco, c: Carga, agora: Date) {
  if (!['montada', 'carregando'].includes(c.status)) throw new ErroLogistica(`A carga nº ${c.numero} já foi carregada.`, 409)
  const faltam = pedidosQueFaltamSeparar(banco, c)
  if (faltam.length) throw new ErroLogistica(`A carga nº ${c.numero} ainda espera a separação do(s) pedido(s) ${faltam.map((p) => `nº ${p.numero}`).join(', ')}.`, 409)
  if (!prontaParaCarregar(banco, c, agora)) throw new ErroLogistica(`A carga nº ${c.numero} ainda não é para carregar agora.`, 409)
}

function lerVolume(banco: Banco, c: Carga, corpo: Record<string, unknown>, usuario: Registro, agora: Date): string {
  exigirCarregavel(banco, c, agora)
  const leitura = lerCodigoDeVolume(corpo.codigo)
  if (!leitura) throw new ErroLogistica('CÓDIGO DESCONHECIDO: bipe a etiqueta do volume ou digite o número do pedido.', 409)
  const candidatas = c.paradas.flatMap((x) => {
    const p = acharPedidoDaLogistica(banco, x.pedidoId)
    return p && String(p.numero) === leitura.numero && (leitura.parte == null || Number(p.parteIndice) === leitura.parte) ? [{ x, p }] : []
  })
  if (!candidatas.length) throw new ErroLogistica(`VOLUME DE OUTRA CARGA: o pedido nº ${leitura.numero} não faz parte da carga nº ${c.numero}. Não coloque no veículo.`, 409)
  // Duas partes do mesmo pedido na carga: sem a etiqueta, conta a que ainda falta.
  const { x, p } = candidatas.find((k) => k.x.lidos.length < volumesDoPedido(k.p)) ?? candidatas[0]
  const total = volumesDoPedido(p)
  if (leitura.volume != null) {
    if (leitura.volume < 1 || leitura.volume > total) throw new ErroLogistica(`O pedido nº ${p.numero} tem ${total} volume(s): o volume ${leitura.volume} não existe.`, 409)
    if (x.lidos.includes(leitura.volume)) throw new ErroLogistica(`VOLUME REPETIDO: o volume ${leitura.volume} do pedido nº ${p.numero} já foi contado.`, 409)
    x.lidos.push(leitura.volume)
  } else {
    const quantidade = corpo.quantidade == null || corpo.quantidade === '' ? 1 : Number(corpo.quantidade)
    const faltam = Array.from({ length: total }, (_, i) => i + 1).filter((n) => !x.lidos.includes(n))
    if (!Number.isInteger(quantidade) || quantidade < 1) throw new ErroLogistica('Informe quantos volumes você colocou no veículo.')
    if (quantidade > faltam.length) throw new ErroLogistica(faltam.length ? `VOLUME A MAIS: faltam só ${faltam.length} volume(s) do pedido nº ${p.numero}.` : `O pedido nº ${p.numero} já está completo no veículo.`, 409)
    x.lidos.push(...faltam.slice(0, quantidade))
  }
  if (c.status === 'montada') Object.assign(c, { status: 'carregando', carregadorId: String(usuario.id), carregadorNome: String(usuario.nome ?? '') })
  if (tudoLido(banco, c)) terminarCarregamento(c, usuario, agora)
  return `Pedido nº ${p.numero}: ${x.lidos.length} de ${total} volume(s).`
}

// ─── Saída e entrega ─────────────────────────────────────────────────────────

function sair(banco: Banco, c: Carga, usuario: Registro, ehMotorista: boolean, agora: Date) {
  // Remarcado ou cancelado há instantes: não sai, mesmo que o relógio ainda não tenha passado.
  acompanhar(banco, agora)
  if (c.status === 'cancelada') throw new ErroLogistica(`Nenhum pedido da carga nº ${c.numero} sai hoje. ${avisoDeDescarregar(c)}`.trim(), 409)
  if (c.status !== 'carregada') throw new ErroLogistica(c.status === 'na_rua' ? 'Esta carga já saiu.' : 'A carga ainda não terminou de ser carregada.', 409)
  if (!c.motoristaId && !ehMotorista) throw new ErroLogistica('Escolha o motorista da carga antes da saída.', 409)
  if (!c.motoristaId) Object.assign(c, { motoristaId: String(usuario.id), motoristaNome: String(usuario.nome ?? '') })
  const pedidos = c.paradas.flatMap((x) => acharPedidoDaLogistica(banco, x.pedidoId) ?? [])
  // Confere tudo antes: ou a carga inteira sai, ou nada é baixado.
  const problemas = pedidos.flatMap((p) => impedimentoDaSaida(banco, p)?.erro ?? [])
  const faltas = faltaDeEstoque(banco, pedidos.flatMap((p) => itensQueSaem(banco, p)))
  if (!problemas.length && faltas.length) problemas.push(`Sem estoque para esta saída: ${faltas.join('; ')}.`)
  if (problemas.length) throw new ErroLogistica(`A carga não pode sair. ${problemas.join(' ')}`, 409)
  const avisos: string[] = c.descarregar?.length ? [avisoDeDescarregar(c)] : []
  for (const p of pedidos) {
    const r = registrarSaida(banco, p, usuario, { entregadorId: c.motoristaId })
    if ('erro' in r) throw new ErroLogistica(r.erro, r.status)
    p.entrega = { ...(p.entrega as object), cargaNumero: c.numero }
    p.updatedAt = agora.toISOString()
    if (r.avisoNota) avisos.push(`Pedido nº ${p.numero}: ${r.avisoNota}`)
  }
  Object.assign(c, { status: 'na_rua', saiuEm: agora.toISOString() })
  return avisos
}

function registrarEntrega(banco: Banco, pedido: Registro, acao: string, corpo: Record<string, unknown>, usuario: Registro, agora: Date) {
  if (etapaDoPedido(pedido) !== 'saiu_para_entrega') throw new ErroLogistica(`O ${nomeDoPedido(pedido)} não está na rua: a entrega já foi registrada.`, 409)
  const carga = cargasDe(banco).find((c) => c.status === 'na_rua' && c.paradas.some((x) => x.pedidoId === pedido.id))
  const parada = carga?.paradas.find((x) => x.pedidoId === pedido.id)
  const em = agora.toISOString()
  if (acao === 'entregue') {
    const recebidoPor = texto(corpo.recebidoPor).slice(0, 80)
    if (recebidoPor.length < 2) throw new ErroLogistica('Escreva o nome de quem recebeu.')
    if (parametrosLogisticaDe(banco).comprovanteEntrega === 'nome_foto' && !corpo.fotoId) throw new ErroLogistica('Tire a foto da entrega.')
    pedido.status = 'entregue'
    pedido.entrega = { ...((pedido.entrega as object) ?? {}), entregueEm: em, confirmadoPor: String(usuario.nome ?? ''), recebidoPor, fotoId: corpo.fotoId ?? null }
    pedido.updatedAt = em
    if (parada) Object.assign(parada, { status: 'entregue', em })
    return
  }
  const motivo = texto(corpo.motivo)
  if (!(MOTIVOS_NAO_ENTREGA as readonly string[]).includes(motivo)) throw new ErroLogistica('Escolha por que não foi entregue.')
  const detalhe = texto(corpo.detalhe).slice(0, 200) || null
  if (motivo === 'Outro' && !detalhe) throw new ErroLogistica('Escreva o que aconteceu.')
  desfazerSaidaDaEntrega(banco, pedido, usuario, { motivo, detalhe, cargaNumero: carga?.numero ?? null })
  if (parada) Object.assign(parada, { status: 'nao_entregue', motivo: detalhe ? `${motivo}: ${detalhe}` : motivo, em })
}

// ─── Rotas ───────────────────────────────────────────────────────────────────

export type AcessoCargas = {
  /** Tela Pedidos com "Alterar": vê e muda todas. */
  gestao: boolean
  /** Pode registrar a saída e a entrega pela tela Pedidos. */
  saida: boolean
  confirmar: boolean
  /** Tela Pedidos: vê todas. */
  consulta: boolean
  /** Quem carrega (separação ou a função Carregamento). */
  deposito: boolean
  /** Tela Minhas entregas com "Alterar". */
  motorista: boolean
}

const recusar = () => {
  throw new ErroLogistica('Seu cargo não tem acesso a esta ação das cargas.', 403)
}

export function tratarCargas(banco: Banco, metodo: string, segmentos: string[], corpo: Record<string, unknown>, usuario: Registro, acesso: AcessoCargas, agora = new Date()): Resposta {
  const [, id, acao, extra] = segmentos
  const pessoaId = String(usuario.id)
  const hoje = hojeLocal(agora)

  if (metodo === 'GET' && !id) {
    if (!acesso.consulta) recusar()
    const cargas = cargasDe(banco)
      .filter((c) => ativa(c) || (c.status === 'encerrada' && c.encerradaEm && hojeLocal(new Date(c.encerradaEm)) === hoje))
      .sort((a, b) => a.data.localeCompare(b.data) || a.numero - b.numero)
      .map((c) => cargaParaTela(banco, c, {}, agora))
    return { corpo: { cargas, veiculos: frotaDe(banco).filter((v) => v.ativo !== false), motoristas: motoristasDe(banco) } }
  }
  if (metodo === 'GET' && id === 'minhas') {
    const minhas = cargasDe(banco).filter((c) => c.motoristaId === pessoaId && ['carregada', 'na_rua'].includes(c.status))
    return {
      corpo: {
        cargas: minhas.map((c) => cargaParaTela(banco, c, { contato: true }, agora)),
        avulsas: avulsasDe(banco, pessoaId).map((p, i) => ({ ...paradaParaTela(banco, p, true), ordem: i + 1, status: 'pendente', lidos: 0, motivo: null, em: null })),
        pedeFoto: parametrosLogisticaDe(banco).comprovanteEntrega === 'nome_foto',
      },
    }
  }

  // Entrega de um pedido: quem saiu com ele (ou quem cuida dos pedidos, quando o celular falha).
  if (metodo === 'POST' && id === 'entregas' && acao && (extra === 'entregue' || extra === 'nao-entregue')) {
    const pedido = acharPedidoDaLogistica(banco, acao)
    if (!pedido) throw new ErroLogistica('Pedido não encontrado.', 404)
    const meu = (pedido.entrega as { entregadorId?: string } | undefined)?.entregadorId === pessoaId
    if (!(acesso.motorista && meu) && !(acesso.gestao && acesso.confirmar)) throw new ErroLogistica('Só quem saiu com esta entrega registra o resultado.', 403)
    registrarEntrega(banco, pedido, extra, corpo, usuario, agora)
    return { corpo: { ok: true } }
  }

  const c = cargasDe(banco).find((x) => x.id === id)
  if (!c) throw new ErroLogistica('Carga não encontrada.', 404)
  const minha = c.motoristaId === pessoaId
  const responder = (mais: object = {}) => ({ corpo: { ...mais, carga: cargaParaTela(banco, c, { contato: minha }, agora) } })

  if (metodo === 'GET') {
    if (!acesso.consulta && !acesso.deposito && !minha) recusar()
    return responder()
  }
  if (metodo === 'PUT' || metodo === 'PATCH') {
    if (!acesso.gestao) recusar()
    if (!naLoja(c)) throw new ErroLogistica(`A carga nº ${c.numero} já saiu: não dá mais para mudar.`, 409)
    if ('ordem' in corpo) {
      const ordem = Array.isArray(corpo.ordem) ? corpo.ordem.map(String) : []
      if (ordem.length !== c.paradas.length || c.paradas.some((x) => !ordem.includes(x.pedidoId))) throw new ErroLogistica('A carga mudou enquanto você arrumava a ordem. Confira e tente de novo.', 409)
      c.paradas.sort((a, b) => ordem.indexOf(a.pedidoId) - ordem.indexOf(b.pedidoId))
      c.ordemManual = true
    }
    if ('veiculoId' in corpo) {
      if (corpo.veiculoId && !frotaDe(banco).some((v) => v.id === corpo.veiculoId && v.ativo !== false)) throw new ErroLogistica('Veículo não encontrado.', 404)
      if ((corpo.veiculoId || null) !== c.veiculoId) {
        darVeiculo(banco, c, corpo.veiculoId ? String(corpo.veiculoId) : null)
        c.veiculoManual = true
        c.aviso = ''
      }
    }
    if ('motoristaId' in corpo) {
      const m = corpo.motoristaId ? motoristasDe(banco).find((x) => x.id === corpo.motoristaId) : null
      if (corpo.motoristaId && !m) throw new ErroLogistica('Esta pessoa não tem a função Entrega no cargo.', 409)
      Object.assign(c, { motoristaId: m?.id ?? null, motoristaNome: m?.nome ?? null, motoristaManual: true })
    }
    return responder()
  }
  if (metodo !== 'POST') throw new ErroLogistica('Ação não suportada.', 405)

  switch (acao) {
    case 'tirar': {
      if (!acesso.gestao) recusar()
      if (!naLoja(c)) throw new ErroLogistica(`A carga nº ${c.numero} já saiu: não dá mais para mudar.`, 409)
      const pedido = acharPedidoDaLogistica(banco, corpo.pedidoId)
      if (!pedido || !c.paradas.some((x) => x.pedidoId === pedido.id)) throw new ErroLogistica('Este pedido não está mais nesta carga.', 409)
      if (c.paradas.length === 1) throw new ErroLogistica('É o único pedido da carga. Para não entregar hoje, mude a data da entrega.', 409)
      marcarParaDescarregar(banco, c, c.paradas.filter((x) => x.pedidoId === pedido.id))
      c.paradas = c.paradas.filter((x) => x.pedidoId !== pedido.id)
      pedido.foraDaCargaId = c.id
      montarCargas(banco, agora)
      return responder()
    }
    case 'ler': {
      if (!acesso.deposito && !acesso.gestao) recusar()
      const mensagem = lerVolume(banco, c, corpo, usuario, agora)
      return responder({ mensagem })
    }
    case 'concluir':
      if (!acesso.deposito && !acesso.gestao) recusar()
      exigirCarregavel(banco, c, agora)
      if (parametrosLogisticaDe(banco).conferirCarregamento && !tudoLido(banco, c)) throw new ErroLogistica('Faltam volumes para conferir: a carga termina sozinha no último.', 409)
      terminarCarregamento(c, usuario, agora)
      return responder()
    case 'sair': {
      if (!(acesso.motorista && (minha || !c.motoristaId)) && !(acesso.gestao && acesso.saida)) throw new ErroLogistica(`A carga nº ${c.numero} é de ${c.motoristaNome ?? 'outra pessoa'}.`, 403)
      const avisos = sair(banco, c, usuario, acesso.motorista, agora)
      return responder({ avisos })
    }
    case 'voltei':
      if (!(acesso.motorista && minha) && !acesso.gestao) recusar()
      if (c.status !== 'na_rua') throw new ErroLogistica('Esta carga não está na rua.', 409)
      acompanhar(banco, agora)
      if (c.paradas.some((x) => x.status === 'pendente')) throw new ErroLogistica('Ainda há entrega sem resultado. Registre "Entreguei" ou "Não consegui entregar" em cada uma.', 409)
      Object.assign(c, { status: 'encerrada', encerradaEm: agora.toISOString() })
      return responder()
    default:
      throw new ErroLogistica('Ação da carga não suportada.', 405)
  }
}

// ─── Cadastro de veículos (Configurações › Logística › Veículos e frete) ─────

const PLACA = /^[A-Z]{3}\d[A-Z0-9]\d{2}$/

export function tratarVeiculos(banco: Banco, metodo: string, segmentos: string[], corpo: Record<string, unknown>): Resposta {
  const [, id] = segmentos
  const lista = colecao(banco, 'veiculos') as unknown as VeiculoCadastrado[]
  if (metodo === 'GET') return { corpo: { veiculos: frotaDe(banco), capacidades: lista.map((v) => ({ id: v.id, capacidadeKg: v.capacidadeKg })), motoristas: motoristasDe(banco), tipos: colecao(banco, 'tiposVeiculo').filter((t) => t.ativo !== false).map((t) => ({ id: t.id, nome: t.nome, pesoMaximoKg: t.pesoMaximoKg })) } }
  const atual = id ? lista.find((v) => v.id === id) : undefined
  if (id && !atual) throw new ErroLogistica('Veículo não encontrado.', 404)
  if (metodo === 'DELETE' && atual) {
    if (cargasDe(banco).some((c) => ativa(c) && c.veiculoId === atual.id)) throw new ErroLogistica('Este veículo está numa carga em andamento. Troque o veículo da carga antes.', 409)
    lista.splice(lista.indexOf(atual), 1)
    return { corpo: { ok: true } }
  }
  if (!(metodo === 'POST' && !id) && !((metodo === 'PUT' || metodo === 'PATCH') && atual)) throw new ErroLogistica('Ação não suportada.', 405)
  const e = { ...atual, ...corpo } as Record<string, unknown>
  const placa = texto(e.placa).toUpperCase().replace(/[^A-Z0-9]/g, '')
  if (!PLACA.test(placa)) throw new ErroLogistica('Placa inválida. Use o formato ABC1D23 ou ABC1234.')
  if (lista.some((v) => v !== atual && v.placa === placa)) throw new ErroLogistica('Já existe um veículo com esta placa.', 409)
  if (!colecao(banco, 'tiposVeiculo').some((t) => t.id === e.tipoVeiculoId)) throw new ErroLogistica('Escolha o tipo do veículo.')
  const motoristaId = e.motoristaId ? String(e.motoristaId) : null
  if (motoristaId && motoristaId !== atual?.motoristaId && !motoristasDe(banco).some((m) => m.id === motoristaId)) throw new ErroLogistica('O motorista precisa ter a função Entrega no cargo.', 409)
  const capacidade = e.capacidadeKg == null || e.capacidadeKg === '' ? null : Number(e.capacidadeKg)
  if (capacidade != null && !(Number.isFinite(capacidade) && capacidade > 0 && capacidade <= 100_000)) throw new ErroLogistica('Capacidade inválida: informe os quilos ou deixe vazio para usar a do tipo.')
  const dados = { placa, tipoVeiculoId: String(e.tipoVeiculoId), motoristaId, capacidadeKg: capacidade, ativo: e.ativo !== false }
  if (atual) {
    Object.assign(atual, dados)
    return { corpo: { veiculo: atual } }
  }
  const novo: VeiculoCadastrado = { id: novoId(), ...dados }
  lista.push(novo)
  return { corpo: { veiculo: novo }, status: 201 }
}
