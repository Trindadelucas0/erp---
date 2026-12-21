/**
 * Ponto do mapa guardado no cadastro do cliente, por endereço (puro, sem banco).
 *
 * Quando um pedido com entrega é pago, o ponto que o vendedor marcou no mapa fica guardado
 * no cliente para aquele endereço (CEP + logradouro + número). No próximo orçamento do mesmo
 * cliente para o mesmo endereço, o marcador já cai no lugar certo e o frete sai sozinho.
 */
import { pontoValido, type PontoMapa } from './frete'

export type EnderecoDoPonto = { cep?: unknown; logradouro?: unknown; numero?: unknown; cidade?: unknown }

export type PontoEntregaSalvo = PontoMapa & {
  /** CEP + logradouro + número, normalizados. */
  chave: string
  referencia?: string
  atualizadoEm: string
}

/** No máximo esta quantidade de endereços por cliente (os mais antigos saem). */
export const MAXIMO_PONTOS_POR_CLIENTE = 30

function semAcento(texto: unknown): string {
  return String(texto ?? '')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}

/**
 * Identifica o endereço: CEP (só dígitos) + logradouro + número. Sem logradouro não há
 * endereço para reconhecer (devolve ''); sem CEP, a cidade entra para não confundir ruas iguais.
 */
export function chaveDoEndereco(e: EnderecoDoPonto | null | undefined): string {
  if (!e) return ''
  const logradouro = semAcento(e.logradouro)
  if (!logradouro) return ''
  const cep = String(e.cep ?? '').replace(/\D/g, '')
  const local = cep.length === 8 ? cep : semAcento(e.cidade)
  if (!local) return ''
  return [local, logradouro, semAcento(e.numero)].join('|')
}

function pontosDoCliente(cliente: Record<string, unknown> | null | undefined): PontoEntregaSalvo[] {
  const lista = cliente?.pontosEntrega
  return Array.isArray(lista) ? (lista as PontoEntregaSalvo[]).filter((p) => p && typeof p.chave === 'string' && pontoValido(p)) : []
}

/** Ponto guardado no cliente para este endereço, ou null. */
export function pontoSalvoDoCliente(cliente: Record<string, unknown> | null | undefined, endereco: EnderecoDoPonto | null | undefined): PontoEntregaSalvo | null {
  const chave = chaveDoEndereco(endereco)
  if (!chave) return null
  return pontosDoCliente(cliente).find((p) => p.chave === chave) ?? null
}

/**
 * Guarda (ou atualiza) no cliente o ponto do endereço de entrega. Devolve true se gravou.
 * Não grava sem ponto válido nem sem endereço reconhecível.
 */
export function guardarPontoNoCliente(
  cliente: Record<string, unknown>,
  endereco: (EnderecoDoPonto & { latitude?: unknown; longitude?: unknown; referencia?: unknown }) | null | undefined,
  agoraIso: string
): boolean {
  const chave = chaveDoEndereco(endereco)
  if (!chave || !endereco || endereco.latitude == null || endereco.longitude == null) return false
  const ponto = { latitude: Number(endereco.latitude), longitude: Number(endereco.longitude) }
  if (!pontoValido(ponto)) return false
  const referencia = String(endereco.referencia ?? '').trim()
  const outros = pontosDoCliente(cliente).filter((p) => p.chave !== chave)
  const novo: PontoEntregaSalvo = { chave, ...ponto, ...(referencia ? { referencia } : {}), atualizadoEm: agoraIso }
  cliente.pontosEntrega = [novo, ...outros].slice(0, MAXIMO_PONTOS_POR_CLIENTE)
  return true
}
