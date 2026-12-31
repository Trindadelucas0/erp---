'use client'

import { useEffect, useState } from 'react'
import { clienteHttp } from '@/services/api'

/** Guardado para todos os campos: digitar um endereço não busca a lista a cada tela. */
let guardados: { locais: string[]; em: number } | null = null
let emCurso: Promise<string[]> | null = null
/** Local que não está na lista pode ter acabado de ser cadastrado: busca de novo, no máximo a cada 5 s. */
const ESPERA_MS = 5000

function buscar(): Promise<string[]> {
  emCurso ??= clienteHttp
    .get<{ locais?: string[] }>('/locais-deposito')
    .then(({ data }) => {
      const locais = data?.locais ?? []
      guardados = { locais, em: Date.now() }
      return locais
    })
    .finally(() => {
      emCurso = null
    })
  return emCurso
}

/** Códigos dos locais do depósito; null enquanto não se sabe (ou sem conexão). `texto` é o que está digitado. */
export function useLocaisDoDeposito(texto: string, ligado: boolean): string[] | null {
  const [locais, setLocais] = useState<string[] | null>(() => guardados?.locais ?? null)
  const local = /^\s*([a-z0-9]{1,3})(?=\s*$|-)/i.exec(texto)?.[1].toUpperCase() ?? ''
  useEffect(() => {
    if (!ligado || !local) return
    if (guardados && (guardados.locais.includes(local) || Date.now() - guardados.em < ESPERA_MS)) return setLocais(guardados.locais)
    let vale = true
    buscar()
      .then((l) => vale && setLocais(l))
      // Sem conexão: a legenda continua, só não diz se o local existe.
      .catch(() => undefined)
    return () => {
      vale = false
    }
  }, [local, ligado])
  return locais
}
