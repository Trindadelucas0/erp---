/** Contas do mapa de Endereços: o que cada posição é e como a rua se monta (prédios em colunas, níveis em linhas). */
import { cadeiaAteNo, type ItemEstruturaWms } from '@/lib/estrutura-wms'
import { normalizarCodigo } from '@/lib/logistica'
import { textosContemTodosTermos } from '@/lib/normalizar-busca'
import { pickingAbaixoDoMinimo } from '@/lib/saldo-endereco'
import type { PosicaoDoMapa } from '@/lib/servidor/wms'

export type UsoDaPosicao = 'livre' | 'picking' | 'pulmao' | 'repor' | 'bloqueada'
export const ROTULO_USO: Record<UsoDaPosicao, string> = { livre: 'Livre', picking: 'Picking', pulmao: 'Pulmão', repor: 'Repor', bloqueada: 'Bloqueada' }

export const posicaoBloqueada = (p: Pick<PosicaoDoMapa, 'status' | 'bloqueadoPorCima'>) => p.status === 'bloqueado' || p.bloqueadoPorCima

export function usoDaPosicao(p: PosicaoDoMapa): UsoDaPosicao {
  if (posicaoBloqueada(p)) return 'bloqueada'
  if (p.produtos.some(pickingAbaixoDoMinimo)) return 'repor'
  if (p.produtos.some((x) => x.tipo === 'picking')) return 'picking'
  return p.produtos.length ? 'pulmao' : 'livre'
}

export type ContaDeUso = { total: number; livres: number; bloqueadas: number; ocupadas: number }
export function contarUso(posicoes: readonly PosicaoDoMapa[]): ContaDeUso {
  const usos = posicoes.map(usoDaPosicao)
  const livres = usos.filter((u) => u === 'livre').length
  const bloqueadas = usos.filter((u) => u === 'bloqueada').length
  return { total: usos.length, livres, bloqueadas, ocupadas: usos.length - livres - bloqueadas }
}

export type SituacaoFiltro = 'todas' | UsoDaPosicao

/** Busca por código (inteiro ou parte), produto, SKU ou nome da rua, do prédio ou do nível. */
export function filtrarPosicoes(arvore: ItemEstruturaWms[], posicoes: readonly PosicaoDoMapa[], busca: string, situacao: SituacaoFiltro): PosicaoDoMapa[] {
  const termo = busca.trim()
  const comeco = normalizarCodigo(termo)
  const nomesDoNivel = new Map<string, string[]>()
  const nomes = (nivelId: string) => {
    const guardado = nomesDoNivel.get(nivelId)
    if (guardado) return guardado
    const lidos = cadeiaAteNo(arvore, nivelId).filter((n) => n.nome && n.nome !== n.codigo).map((n) => n.nome)
    nomesDoNivel.set(nivelId, lidos)
    return lidos
  }
  return posicoes.filter(
    (p) =>
      (situacao === 'todas' || usoDaPosicao(p) === situacao) &&
      (!termo || normalizarCodigo(p.codigoCompleto).startsWith(comeco) || textosContemTodosTermos([p.codigoCompleto, ...nomes(p.nivelId), ...p.produtos.flatMap((x) => [x.nome, x.sku ?? ''])], termo))
  )
}

export function posicoesPorNivel(posicoes: readonly PosicaoDoMapa[]): Record<string, PosicaoDoMapa[]> {
  const mapa: Record<string, PosicaoDoMapa[]> = {}
  for (const p of posicoes) (mapa[p.nivelId] ??= []).push(p)
  return mapa
}

/** Posições de tudo o que está abaixo de um item (local, rua, prédio ou nível). */
export function posicoesAbaixo(no: ItemEstruturaWms, porNivel: Record<string, PosicaoDoMapa[]>): PosicaoDoMapa[] {
  return no.nivel === 'nivel' ? porNivel[no.id] ?? [] : (no.filhos ?? []).flatMap((f) => posicoesAbaixo(f, porNivel))
}

/** Linhas do mapa da rua: o nível mais alto em cima, o chão embaixo. */
export function niveisDaRua(rua: ItemEstruturaWms): string[] {
  const codigos = new Set((rua.filhos ?? []).flatMap((predio) => (predio.filhos ?? []).map((n) => n.codigo)))
  return [...codigos].sort((a, b) => Number(b) - Number(a))
}
