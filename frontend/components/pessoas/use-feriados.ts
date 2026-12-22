'use client'

/**
 * Feriados do ano da competência (Pessoas › Feriados), para o ponto calcular igual ao
 * contracheque: feriado de folga não é dia previsto e não conta falta.
 */
import { useEffect, useMemo, useState } from 'react'
import { clienteHttp } from '@/services/api'
import { datasDeFolga, feriadosDoAno, type Feriado } from '@/lib/rh/feriados'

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

/**
 * Feriados de folga de vários anos (contagem das faltas do período aquisitivo de férias).
 * Enquanto carrega, ou se um ano falhar, valem os feriados nacionais; o servidor confere de novo ao gravar.
 */
export function useFolgasDesde(anoInicial: number): string[] {
  const anoFinal = new Date().getFullYear()
  const [porAno, setPorAno] = useState<Record<number, string[]>>({})

  useEffect(() => {
    let ativo = true
    for (let ano = anoInicial; ano <= anoFinal; ano++) {
      clienteHttp
        .get<{ feriados?: Feriado[] }>(`/feriados/${ano}`)
        .then(({ data }) => ativo && data.feriados && setPorAno((p) => ({ ...p, [ano]: datasDeFolga(data.feriados!) })))
        .catch(() => undefined)
    }
    return () => {
      ativo = false
    }
  }, [anoInicial, anoFinal])

  return useMemo(() => {
    const datas: string[] = []
    for (let ano = anoInicial; ano <= anoFinal; ano++) datas.push(...(porAno[ano] ?? datasDeFolga(feriadosDoAno(ano, null))))
    return datas
  }, [porAno, anoInicial, anoFinal])
}
