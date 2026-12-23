/**
 * Cargas de entrega — regras puras, usadas pelo servidor e pelas telas.
 *
 * O sistema monta a carga: junta os pedidos do mesmo dia e período, põe em ordem de proximidade e
 * enche os veículos pela capacidade. Uma pessoa só mexe quando quer mudar algo.
 *
 *   montada → carregando → carregada → na_rua → encerrada
 */
import { distanciaLinhaRetaKm, type PontoMapa } from '@/lib/frete'

export type StatusCarga = 'montada' | 'carregando' | 'carregada' | 'na_rua' | 'encerrada' | 'cancelada'

export const ROTULO_STATUS_CARGA: Record<StatusCarga, string> = {
  montada: 'Montada',
  carregando: 'Carregando',
  carregada: 'Carregada',
  na_rua: 'Na rua',
  encerrada: 'Encerrada',
  cancelada: 'Cancelada',
}

/** Ainda na loja: dá para mudar a ordem, o veículo e os pedidos. */
export const CARGA_NA_LOJA: readonly StatusCarga[] = ['montada', 'carregando', 'carregada']
export const CARGA_ATIVA: readonly StatusCarga[] = [...CARGA_NA_LOJA, 'na_rua']

export type Turno = 'manha' | 'tarde' | null
export const ROTULO_TURNO: Record<'manha' | 'tarde', string> = { manha: 'Manhã', tarde: 'Tarde' }

export const MOTIVOS_NAO_ENTREGA = ['Cliente ausente', 'Endereço não encontrado', 'Cliente recusou', 'Problema na mercadoria', 'Não deu tempo', 'Outro'] as const

export type VeiculoDaFrota = { id: string; capacidadeKg: number }

export type PedidoParaCarga = {
  id: string
  pesoKg: number
  ponto: PontoMapa | null
  cidade: string
  bairro: string
}

export type LoteDeCarga = { veiculoId: string | null; pedidos: string[]; pesoKg: number; aviso: string }

const arredKg = (v: number) => Math.round(v * 10) / 10
const chaveLocal = (p: { cidade: string; bairro: string }) => `${p.cidade}|${p.bairro}`.toLowerCase()
/** Sem capacidade informada, o veículo não limita. */
const cabe = (v: VeiculoDaFrota, kg: number) => !(v.capacidadeKg > 0) || v.capacidadeKg >= kg - 1e-6

/**
 * Ordem de entrega: do ponto de saída, sempre o próximo mais perto. Pedido sem ponto no mapa entra
 * junto de outro do mesmo bairro; sem nenhum, vai para o fim, por cidade e bairro.
 */
export function ordenarRoteiro(pedidos: readonly PedidoParaCarga[], origem: PontoMapa | null): PedidoParaCarga[] {
  const comPonto = pedidos.filter((p) => p.ponto)
  const semPonto = pedidos.filter((p) => !p.ponto).sort((a, b) => chaveLocal(a).localeCompare(chaveLocal(b), 'pt-BR'))
  const rota: PedidoParaCarga[] = []
  let atual = origem ?? comPonto[0]?.ponto ?? null
  while (comPonto.length && atual) {
    let melhor = 0
    for (let i = 1; i < comPonto.length; i++) {
      if (distanciaLinhaRetaKm(atual, comPonto[i].ponto!) < distanciaLinhaRetaKm(atual, comPonto[melhor].ponto!)) melhor = i
    }
    const [proximo] = comPonto.splice(melhor, 1)
    rota.push(proximo)
    atual = proximo.ponto
  }
  for (const p of semPonto) {
    const vizinho = rota.map(chaveLocal).lastIndexOf(chaveLocal(p))
    if (vizinho >= 0) rota.splice(vizinho + 1, 0, p)
    else rota.push(p)
  }
  return rota
}

/**
 * Reparte os pedidos (já em ordem) pelos veículos: o menor que leva tudo numa viagem; se nenhum
 * leva, enche o maior e segue com o próximo. Acabaram os veículos, eles fazem outra viagem.
 */
export function dividirPorVeiculo(pedidos: readonly PedidoParaCarga[], livres: readonly VeiculoDaFrota[], todos: readonly VeiculoDaFrota[] = livres): LoteDeCarga[] {
  const soma = (l: readonly PedidoParaCarga[]) => arredKg(l.reduce((s, p) => s + p.pesoKg, 0))
  if (!pedidos.length) return []
  if (!todos.length) return [{ veiculoId: null, pedidos: pedidos.map((p) => p.id), pesoKg: soma(pedidos), aviso: '' }]
  const tamanho = (v: VeiculoDaFrota) => (v.capacidadeKg > 0 ? v.capacidadeKg : Infinity)
  const crescente = (l: readonly VeiculoDaFrota[]) => [...l].sort((a, b) => tamanho(a) - tamanho(b))
  const lotes: LoteDeCarga[] = []
  let resto = [...pedidos]
  let frota = crescente(livres)
  let outraViagem = false
  while (resto.length) {
    if (!frota.length) {
      frota = crescente(todos)
      outraViagem = true
    }
    const veiculo = frota.find((v) => cabe(v, soma(resto))) ?? frota[frota.length - 1]
    frota = frota.filter((v) => v !== veiculo)
    let corte = 0
    while (corte < resto.length && cabe(veiculo, soma(resto.slice(0, corte + 1)))) corte++
    const avisos = outraViagem ? ['Este veículo já tem outra carga no mesmo período: sai em outra viagem.'] : []
    if (!corte) {
      // Um pedido só já passa do peso: vai sozinho, com o aviso, para alguém decidir.
      corte = 1
      avisos.unshift('O peso do pedido passa da capacidade do veículo.')
    }
    const lote = resto.slice(0, corte)
    lotes.push({ veiculoId: veiculo.id, pedidos: lote.map((p) => p.id), pesoKg: soma(lote), aviso: avisos.join(' ') })
    resto = resto.slice(corte)
  }
  return lotes
}

// ─── Volumes ─────────────────────────────────────────────────────────────────

const limpar = (t: unknown) => String(t ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '')

/** Código da etiqueta do volume: pedido, parte (pedido dividido) e nº do volume. Ex.: 120-V2, 120-P1-V2. */
export function codigoDoVolume(numero: unknown, parte: number | null | undefined, volume: number): string {
  return `${numero}${parte ? `-P${parte}` : ''}-V${volume}`
}

/** Leitura de um volume: a etiqueta diz qual é; só o nº do pedido (digitado) conta o próximo que falta. */
export function lerCodigoDeVolume(codigo: unknown): { numero: string; parte: number | null; volume: number | null } | null {
  const m = /^(\d+)(?:P(\d+))?(?:V(\d+))?$/.exec(limpar(codigo))
  return m ? { numero: m[1], parte: m[2] ? Number(m[2]) : null, volume: m[3] ? Number(m[3]) : null } : null
}
