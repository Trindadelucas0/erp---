'use client'

import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { extrairMensagemApi } from '@/lib/extrair-mensagem-api'
import { clienteHttp } from '@/services/api'

export type TarefaLivreDoOperador = {
  id: string
  oQueFazer: string
  instrucoes: string | null
  minutosEstimados: number | null
  status: string
  prazoAceiteEm: string | null
  minutos: number
}

/** Tarefa livre na Minha missão: aceitar, ver as instruções e avisar que terminou. */
export function QuadroTarefaLivre({ tarefa, agora, aoMudar }: { tarefa: TarefaLivreDoOperador; agora: number; aoMudar: () => void }) {
  const [enviando, setEnviando] = useState(false)
  const [erro, setErro] = useState('')

  async function agir(acao: 'comecar' | 'recusar' | 'terminar') {
    setEnviando(true)
    setErro('')
    try {
      await clienteHttp.post(`/tarefas-livres/minha/${acao}`, { id: tarefa.id })
    } catch (e) {
      setErro(extrairMensagemApi(e, 'Não foi possível responder à tarefa.'))
    } finally {
      setEnviando(false)
      aoMudar()
    }
  }

  const oferecida = tarefa.status === 'oferecida'
  const restam = tarefa.prazoAceiteEm ? Math.max(0, Math.ceil((new Date(tarefa.prazoAceiteEm).getTime() - agora) / 1000)) : null
  const jaComecou = tarefa.minutos > 0

  return (
    <section className="space-y-3 rounded-lg border-2 border-border bg-card p-4" aria-labelledby="titulo-tarefa-livre">
      <div>
        <p className="text-sm text-muted-foreground">Tarefa livre (prioridade baixa)</p>
        <h2 id="titulo-tarefa-livre" className="text-xl font-bold">{tarefa.oQueFazer}</h2>
        {tarefa.instrucoes ? <p className="mt-1 whitespace-pre-line text-base">{tarefa.instrucoes}</p> : null}
        <p className="mt-1 text-sm text-muted-foreground" role="status">
          {tarefa.status === 'pausada'
            ? 'Pausada: chegou trabalho. Ela volta para você quando terminar.'
            : oferecida
              ? `${jaComecou ? 'Você já tinha começado esta tarefa.' : 'Não há pedidos esperando agora.'}${restam != null ? ` Responda em até ${restam} s.` : ''}`
              : `Em execução há ${tarefa.minutos} min.`}
          {tarefa.minutosEstimados ? ` Tempo estimado: ${tarefa.minutosEstimados} min.` : ''}
        </p>
      </div>
      {erro ? <p className="text-sm font-medium text-destructive" role="alert">{erro}</p> : null}
      {oferecida ? (
        <div className="grid gap-2 sm:grid-cols-2">
          <Button type="button" size="lg" name="comecar-tarefa-livre" className="min-h-14 text-base" disabled={enviando} onClick={() => void agir('comecar')}>
            {jaComecou ? 'Continuar tarefa' : 'Começar tarefa'}
          </Button>
          <Button type="button" size="lg" variant="outline" name="recusar-tarefa-livre" className="min-h-14 text-base" disabled={enviando} onClick={() => void agir('recusar')}>
            Não posso agora
          </Button>
        </div>
      ) : null}
      {tarefa.status === 'em_execucao' ? (
        <Button type="button" size="lg" name="terminar-tarefa-livre" className="min-h-14 w-full text-base" disabled={enviando} onClick={() => void agir('terminar')}>
          Terminei
        </Button>
      ) : null}
    </section>
  )
}
