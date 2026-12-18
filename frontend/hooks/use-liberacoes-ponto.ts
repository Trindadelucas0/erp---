'use client'

import { useMemo } from 'react'
import { useSessaoDoUsuario } from '@/components/compartilhado/sessao-do-usuario'
import { chaveLiberacao } from '@/lib/liberacoes'

/** O que o cargo de quem está na tela Controle de ponto libera (o servidor confere de novo em cada ação). */
export type LiberacoesPonto = {
  marcacao: boolean
  abonar: boolean
  comprovantes: boolean
  digitaisCadastrar: boolean
  digitaisExcluir: boolean
  celularLink: boolean
  celularRemover: boolean
  celularLocal: boolean
  exportar: boolean
  integridade: boolean
  configEmpregador: boolean
  configMarcacao: boolean
  configLocal: boolean
  leitor: boolean
}

const TELA = 'controle-ponto'

/** Item do catálogo (lib/liberacoes) de cada liberação; `grava` = também pede o "Alterar" da tela. */
const ITENS: Record<keyof LiberacoesPonto, { item: string; grava: boolean }> = {
  marcacao: { item: 'ajustar', grava: true },
  abonar: { item: 'abonar', grava: true },
  comprovantes: { item: 'comprovantes', grava: false },
  digitaisCadastrar: { item: 'digitais-cadastrar', grava: true },
  digitaisExcluir: { item: 'digitais-excluir', grava: true },
  celularLink: { item: 'celular-link', grava: true },
  celularRemover: { item: 'celular-remover', grava: true },
  celularLocal: { item: 'celular-local', grava: false },
  exportar: { item: 'exportar', grava: false },
  integridade: { item: 'integridade', grava: false },
  configEmpregador: { item: 'config-empregador', grava: true },
  configMarcacao: { item: 'config-marcacao', grava: true },
  configLocal: { item: 'config-local', grava: true },
  leitor: { item: 'leitor', grava: true },
}

export function useLiberacoesPonto(): LiberacoesPonto {
  const { perfil } = useSessaoDoUsuario()
  return useMemo(() => {
    const bloqueios = perfil?.bloqueiosEfetivos ?? []
    const temTela = !!perfil && (perfil.ehAdmin || perfil.paginasPermitidas.some((p) => p.chave === TELA))
    const livre = (item: string) => !!perfil && (perfil.ehAdmin || (temTela && !bloqueios.includes(chaveLiberacao(TELA, item))))
    const saida = {} as LiberacoesPonto
    for (const chave of Object.keys(ITENS) as (keyof LiberacoesPonto)[]) {
      const { item, grava } = ITENS[chave]
      saida[chave] = livre(item) && (!grava || livre('edit'))
    }
    return saida
  }, [perfil])
}
