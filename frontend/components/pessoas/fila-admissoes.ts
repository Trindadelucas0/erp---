'use client'

import { useEffect, useState } from 'react'
import { extrairMensagemApi } from '@/lib/extrair-mensagem-api'
import { clienteHttp } from '@/services/api'

export type AdmissaoResumo = {
  id: string; nome: string | null; status: string; statusAcesso: string; dataAdmissao: string; tokenExpiraEm: string | null
  cargo: { nome: string }; jornada: { nome: string } | null; email?: string | null
}

export const statusAdmissao: Record<string, string> = {
  aguardando_contratado: 'Aguardando o contratado', em_conferencia: 'Para conferir',
  concluida: 'Aprovada', cancelada: 'Cancelada',
}

export const statusAcesso: Record<string, string> = { pendente: 'Acesso pendente', liberado: 'Acesso liberado', recusado: 'Acesso recusado' }

export function useFilaAdmissoes(caminho: string) {
  const [fila, setFila] = useState<{ lista: AdmissaoResumo[]; total: number; porPagina: number }>()
  const [pagina, setPagina] = useState(1)
  const [revisao, setRevisao] = useState(0)
  const [erro, setErro] = useState('')
  useEffect(() => {
    const controle = new AbortController()
    setErro('')
    clienteHttp.get<typeof fila>(caminho, { params: { pagina }, signal: controle.signal })
      .then(({ data }) => { if (!controle.signal.aborted) setFila(data) })
      .catch((falha) => { if (!controle.signal.aborted) setErro(extrairMensagemApi(falha, 'Não foi possível carregar a fila.')) })
    return () => controle.abort()
  }, [caminho, pagina, revisao])
  return { fila, pagina, setPagina, erro, recarregar: () => setRevisao((i) => i + 1) }
}
