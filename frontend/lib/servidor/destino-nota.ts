/**
 * Para que é a nota de compra: mercadoria para revenda, uso e consumo ou equipamento da empresa.
 *
 * Só a revenda passa por contagem e entra no estoque; as outras geram apenas as contas a pagar.
 * O sistema sugere pelo conteúdo e, quando a nota não parece revenda, espera alguém confirmar.
 */
import type { Registro } from '@/lib/servidor/banco-json'

export const DESTINOS = ['revenda', 'consumo', 'imobilizado'] as const
export type DestinoDaNota = (typeof DESTINOS)[number]

export const ROTULO_DESTINO: Record<DestinoDaNota, string> = {
  revenda: 'Mercadoria para revenda',
  consumo: 'Uso e consumo',
  imobilizado: 'Equipamento da empresa',
}

export const ehDestino = (v: unknown): v is DestinoDaNota => (DESTINOS as readonly unknown[]).includes(v)

type Item = { ncm?: string | null; produtoId?: string | null }
type Sugestao = { destino: DestinoDaNota; motivo: string }

function sugerirDestino(r: Registro): Sugestao {
  const revenda: Sugestao = { destino: 'revenda', motivo: '' }
  const itens = (r.itens as Item[] | undefined) ?? []
  // Produto do cadastro ou pedido de compra na nota: é mercadoria.
  if (r.pedidoCompraId || itens.some((i) => i.produtoId)) return revenda
  const cfops = new Set([...String(r.xml ?? '').matchAll(/<(?:\w+:)?CFOP>\s*(\d{4})/g)].map((m) => m[1]))
  const algumNcm = (...inicios: string[]) => itens.some((i) => inicios.some((n) => String(i.ncm ?? '').startsWith(n)))
  if (cfops.has('5656') || cfops.has('6656') || (itens.length === 1 && algumNcm('2710', '2711'))) return { destino: 'consumo', motivo: 'combustível ou gás' }
  if (cfops.has('5929')) return { destino: 'consumo', motivo: 'compra com cupom fiscal' }
  if (algumNcm('4901')) return { destino: 'consumo', motivo: 'livro ou impresso' }
  if (algumNcm('8471', '8473', '8528')) return { destino: 'imobilizado', motivo: 'equipamento de informática' }
  return revenda
}

/** Destino que vale para a nota. `confirmado` = alguém escolheu, ou é revenda (o caminho normal). */
export function destinoDaNota(r: Registro): Sugestao & { confirmado: boolean } {
  if (ehDestino(r.destino)) return { destino: r.destino, motivo: '', confirmado: true }
  if (r.recorrenciaFinanceiraId) return { destino: 'consumo', motivo: 'despesa recorrente', confirmado: true }
  // Só a nota ainda em preparação pergunta: as que já andaram seguiram como mercadoria.
  if (r.status !== 'vinculo') return { destino: 'revenda', motivo: '', confirmado: true }
  const sugestao = sugerirDestino(r)
  return { ...sugestao, confirmado: sugestao.destino === 'revenda' }
}
