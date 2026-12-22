'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { clienteHttp } from '@/services/api'
import { extrairMensagemApi } from '@/lib/extrair-mensagem-api'
import { Button } from '@/components/ui/button'

export type NotaNaFocus = {
  id: string
  chave: string
  numero: string
  nomeEmitente: string
  documentoEmitente: string
  valorTotal: number
  dataEmissao: string | null
  status: 'aguardando' | 'ignorada'
  explicacao: string
  podeDarCiencia: boolean
}

export type SituacaoDaBusca = {
  impedimento: string
  homologacao: boolean
  buscando: boolean
  ultimaEm: string | null
  proximaEm: string | null
  ultimoResumo: string
  erro: string
  intervaloMinutos: number
  cienciaAutomatica: boolean
  aguardando: number
  notas: NotaNaFocus[]
}

const CONSULTA_MS = 60_000

const hora = (iso: string | null) => {
  const d = iso ? new Date(iso) : null
  return d && !Number.isNaN(d.getTime()) ? d.toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : ''
}
const reais = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })

/**
 * Situação da busca automática de notas na Focus e as notas encontradas que ainda não entraram.
 * `versao` muda quando a tela terminou uma busca antecipada; `aoChegarNota` recarrega a lista.
 */
export function BuscaAutomaticaNotas({ versao, aoChegarNota }: { versao: number; aoChegarNota: () => void }) {
  const [situacao, setSituacao] = useState<SituacaoDaBusca | null>(null)
  const [erro, setErro] = useState('')
  const [mensagem, setMensagem] = useState('')
  const [registrandoId, setRegistrandoId] = useState<string | null>(null)
  const ultimaRef = useRef<string | null | undefined>(undefined)
  const aoChegarRef = useRef(aoChegarNota)
  aoChegarRef.current = aoChegarNota

  const consultar = useCallback(async () => {
    try {
      const { data } = await clienteHttp.get<SituacaoDaBusca>('/focus-nfe/nfe-recebidas/pendentes')
      setSituacao(data)
      setErro('')
      // O servidor buscou sozinho com a tela aberta: a lista de cima se atualiza.
      if (ultimaRef.current !== undefined && ultimaRef.current !== data.ultimaEm) aoChegarRef.current()
      ultimaRef.current = data.ultimaEm
    } catch (e) {
      setErro(extrairMensagemApi(e, 'Não foi possível ver a situação da busca automática.'))
    }
  }, [])

  useEffect(() => {
    void consultar()
    const relogio = window.setInterval(() => void consultar(), CONSULTA_MS)
    return () => window.clearInterval(relogio)
  }, [consultar, versao])

  async function registrarCiencia(nota: NotaNaFocus) {
    setRegistrandoId(nota.id)
    setErro('')
    setMensagem('')
    try {
      const { data } = await clienteHttp.post<{ mensagem: string }>(`/focus-nfe/nfe-recebidas/pendentes/${nota.id}/ciencia`)
      setMensagem(`NF ${nota.numero}: ${data.mensagem}`)
      aoChegarRef.current()
      await consultar()
    } catch (e) {
      await consultar()
      setErro(`NF ${nota.numero}: ${extrairMensagemApi(e, 'Não foi possível registrar a ciência.')}`)
    } finally {
      setRegistrandoId(null)
    }
  }

  if (!situacao) return erro ? <p role="alert" className="mb-3 text-sm text-destructive">{erro}</p> : null

  return (
    <section aria-label="Busca automática de notas" className="mb-4 space-y-2 rounded-md border border-border px-3 py-2 text-sm">
      {situacao.impedimento ? (
        <p id="busca-notas-situacao" role="status" className="text-amber-700 dark:text-amber-400">
          <strong>Busca automática parada.</strong> {situacao.impedimento} Enquanto isso, use Importar XML, no alto desta tela.
        </p>
      ) : (
        <p id="busca-notas-situacao" role="status">
          <strong>Busca automática ligada:</strong> o sistema consulta sozinho a cada {situacao.intervaloMinutos} minutos.{' '}
          {situacao.buscando
            ? 'Buscando agora…'
            : `${situacao.ultimaEm ? `Última consulta: ${hora(situacao.ultimaEm)}. ` : ''}${situacao.proximaEm ? `Próxima: ${hora(situacao.proximaEm)}. ` : ''}`}
          {!situacao.erro && situacao.ultimoResumo}
        </p>
      )}
      {situacao.homologacao && !situacao.impedimento && (
        <p className="text-amber-700 dark:text-amber-400">
          O sistema está em modo homologação. As notas daqui são reais: ao encerrar os testes, as entradas feitas são
          apagadas e as notas voltam sozinhas para Para resolver.
        </p>
      )}
      {situacao.erro && !situacao.impedimento && (
        <p role="alert" className="text-destructive">
          A última busca falhou: {situacao.erro}
        </p>
      )}
      {mensagem && <p role="status" className="text-primary">{mensagem}</p>}
      {erro && <p role="alert" className="text-destructive">{erro}</p>}

      {situacao.notas.length > 0 && (
        <details open={situacao.aguardando > 0}>
          <summary className="cursor-pointer py-1 font-medium">
            Notas encontradas que ainda não entraram: {situacao.aguardando} aguardando, {situacao.notas.length - situacao.aguardando} fora da entrada
          </summary>
          <ul className="mt-1 divide-y divide-border">
            {situacao.notas.map((n) => (
              <li key={n.id} className="flex flex-col gap-2 py-2 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <p className="font-medium">
                    NF {n.numero} · {n.nomeEmitente}
                  </p>
                  <p className="text-muted-foreground">
                    {n.dataEmissao ? `${n.dataEmissao.slice(0, 10).split('-').reverse().join('/')} · ` : ''}
                    {reais(n.valorTotal)}
                  </p>
                  <p>{n.explicacao}</p>
                </div>
                {n.podeDarCiencia && !situacao.impedimento && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    name={`registrar-ciencia-${n.numero}`}
                    aria-label={`Registrar ciência agora da NF ${n.numero} de ${n.nomeEmitente}`}
                    className="min-h-10 shrink-0"
                    disabled={registrandoId !== null}
                    onClick={() => void registrarCiencia(n)}
                  >
                    {registrandoId === n.id ? 'Registrando…' : 'Registrar ciência agora'}
                  </Button>
                )}
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  )
}
