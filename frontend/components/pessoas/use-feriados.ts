'use client'

/**
 * Feriados do ano da competência (Pessoas › Feriados), para o ponto calcular igual ao
 * contracheque: feriado de folga não é dia previsto e não conta falta.
 */
import { useEffect, useMemo, useState } from 'react'
import { clienteHttp } from '@/services/api'
import { datasDeFolga, type Feriado } from '@/lib/rh/feriados'

export function useFeriados(competencia: string) {
  const ano = competencia.slice(0, 4)
  const [feriados, setFeriados] = useState<Feriado[]>([])

  useEffect(() => {
    let ativo = true
    clienteHttp
      .get<{ feriados: Feriado[] }>(`/feriados/${ano}`)
      .then(({ data }) => ativo && setFeriados(data.feriados ?? []))
      .catch(() => ativo && setFeriados([]))
    return () => {
      ativo = false
    }
  }, [ano])

  const folgaNoMes = useMemo(() => datasDeFolga(feriados).filter((d) => d.startsWith(competencia)), [feriados, competencia])
  return { feriados, folgaNoMes }
}
