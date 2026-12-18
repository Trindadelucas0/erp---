'use client'

import { useCallback, useEffect, useState } from 'react'
import { municipiosDaUf, type Municipio } from '@/lib/municipios-ibge'

export type SituacaoDaListaDeMunicipios = 'sem-uf' | 'carregando' | 'pronta' | 'falhou'

/**
 * Municípios da UF escolhida, com a situação da consulta escrita (para a tela dizer se está
 * carregando ou se falhou) e um jeito de tentar de novo. `ativo = false` não consulta nada.
 */
export function useListaDeMunicipios(uf: string, ativo = true) {
  const [lista, setLista] = useState<Municipio[]>([])
  const [situacao, setSituacao] = useState<SituacaoDaListaDeMunicipios>('sem-uf')
  const [tentativa, setTentativa] = useState(0)
  const sigla = String(uf ?? '').trim().toUpperCase()

  useEffect(() => {
    let vivo = true
    setLista([])
    if (!ativo || !/^[A-Z]{2}$/.test(sigla)) {
      setSituacao('sem-uf')
      return
    }
    setSituacao('carregando')
    void municipiosDaUf(sigla).then((m) => {
      if (!vivo) return
      setLista(m)
      setSituacao(m.length ? 'pronta' : 'falhou')
    })
    return () => {
      vivo = false
    }
  }, [sigla, ativo, tentativa])

  const tentarDeNovo = useCallback(() => setTentativa((n) => n + 1), [])
  return { lista, situacao, tentarDeNovo }
}
