'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { extrairMensagemApi } from '@/lib/extrair-mensagem-api'
import { clienteHttp } from '@/services/api'

const CONSULTA_MS = 1500
const ESPERA_PARA_INICIAR_MS = 45_000
const ESPERA_TOTAL_MS = 6 * 60_000

type Situacao = { id: string; status: string; mensagem: string | null }

const esperar = (ms: number) => new Promise((r) => setTimeout(r, ms))

/**
 * "Buscar agora": antecipa a consulta automática das notas na Focus e acompanha até terminar.
 * Devolve o resultado escrito, ou o erro, para a tela mostrar.
 */
export function useBuscarNotasFocus() {
  const [buscando, setBuscando] = useState(false)
  const [andamento, setAndamento] = useState('')
  const naTela = useRef(true)

  useEffect(() => {
    naTela.current = true
    return () => {
      naTela.current = false
    }
  }, [])

  const buscar = useCallback(async (): Promise<{ mensagem?: string; erro?: string } | null> => {
    setBuscando(true)
    setAndamento('Buscando notas de compra…')
    try {
      const { data } = await clienteHttp.post<{ jobId: string }>('/focus-nfe/jobs/sincronizar', { completo: false })
      const inicio = Date.now()
      let iniciou = false
      while (naTela.current) {
        const { data: resposta } = await clienteHttp.get<{ job: Situacao }>(`/focus-nfe/jobs/${data.jobId}`)
        const { status, mensagem } = resposta.job
        if (status === 'ok') return { mensagem: mensagem ?? 'Busca concluída.' }
        if (status === 'erro') return { erro: mensagem ?? 'A busca falhou.' }
        if (status === 'rodando') iniciou = true
        if (mensagem) setAndamento(mensagem)
        const passou = Date.now() - inicio
        if (!iniciou && passou > ESPERA_PARA_INICIAR_MS) return { erro: 'A busca não iniciou. Clique em Buscar agora de novo.' }
        if (passou > ESPERA_TOTAL_MS) return { erro: 'A busca demorou demais. Clique em Buscar agora de novo.' }
        await esperar(CONSULTA_MS)
      }
      // Saiu da tela: a busca segue no servidor, sem ninguém para avisar.
      return null
    } catch (e) {
      return { erro: extrairMensagemApi(e, 'Não foi possível buscar as notas agora.') }
    } finally {
      if (naTela.current) {
        setBuscando(false)
        setAndamento('')
      }
    }
  }, [])

  return { buscar, buscando, andamento }
}
