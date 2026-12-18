'use client'

import { usePathname } from 'next/navigation'
import { useSessaoDoUsuario } from '@/components/compartilhado/sessao-do-usuario'
import { CATALOGO_TELAS, chaveLiberacao, type TelaCatalogo } from '@/lib/liberacoes'
import { paginasPermitidas } from '@/lib/perfil-design-cliente'

/** Tela do catálogo que corresponde ao endereço atual (o caminho mais específico vence). */
export function telaDoCaminho(caminho: string | null): TelaCatalogo | undefined {
  if (!caminho) return undefined
  let melhor: { chave: string; tamanho: number } | undefined
  for (const p of paginasPermitidas) {
    // "Contas" abre dentro de Configurações (?aba=…): o endereço é da tela Configurações.
    if (p.caminho.includes('?')) continue
    const base = p.caminho
    if (caminho !== base && !caminho.startsWith(`${base}/`)) continue
    if (!melhor || base.length > melhor.tamanho) melhor = { chave: p.chave, tamanho: base.length }
  }
  return melhor ? CATALOGO_TELAS.find((t) => t.chave === melhor!.chave) : undefined
}

/**
 * Permissão "modulo:acao". Além da permissão do módulo, respeita o detalhe por tela:
 * se o cargo tirou aquela ação da tela onde a pessoa está, devolve false.
 */
export function usePermissao(chaveDaPermissao: string): boolean {
  const { perfil } = useSessaoDoUsuario()
  const caminho = usePathname()

  if (!perfil) return false
  if (perfil.ehAdmin) return true
  if (!perfil.permissoesEfetivas.includes(chaveDaPermissao)) return false

  const [modulo, acao] = chaveDaPermissao.split(':')
  const tela = telaDoCaminho(caminho)
  if (tela && tela.modulo === modulo && (tela.acoes as readonly string[]).includes(acao)) {
    return !(perfil.bloqueiosEfetivos ?? []).includes(chaveLiberacao(tela.chave, acao))
  }
  return true
}

/**
 * Liberação detalhada de uma tela: ação especial ("finalizar") ou bloco de campos
 * ("campo:preco-venda"). Só vale com a tela aberta e o item marcado no cargo.
 */
export function useLiberacao(tela: string, item: string): boolean {
  const { perfil } = useSessaoDoUsuario()
  if (!perfil) return false
  if (perfil.ehAdmin) return true
  if (!perfil.paginasPermitidas.some((p) => p.chave === tela)) return false
  return !(perfil.bloqueiosEfetivos ?? []).includes(chaveLiberacao(tela, item))
}
