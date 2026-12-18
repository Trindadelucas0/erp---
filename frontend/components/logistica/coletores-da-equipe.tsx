'use client'

import { useCallback, useEffect, useState } from 'react'
import { clienteHttp } from '@/services/api'

type Coletor = {
  id: string
  modelo: string
  android: string
  versao: string
  operadorNome: string
  vistoEm: string | null
  emUso: boolean
  desatualizado: boolean
}
type Resposta = { coletores: Coletor[]; versaoPublicada: { codigo: number; nome: string } | null }

function quando(iso: string | null) {
  if (!iso) return 'nunca'
  return new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })
}

/** Aparelhos com o app do coletor: quem usa, versão do app e quando foi visto. */
export function ColetoresDaEquipe() {
  const [dados, setDados] = useState<Resposta | null>(null)
  const [erro, setErro] = useState('')

  const carregar = useCallback(async () => {
    try {
      const { data } = await clienteHttp.get<Resposta>('/coletores')
      setDados(data)
      setErro('')
    } catch {
      setErro('Não foi possível carregar a lista de coletores.')
    }
  }, [])

  useEffect(() => {
    void carregar()
  }, [carregar])

  return (
    <section className="space-y-2 rounded-lg border-2 border-border bg-card p-3" aria-labelledby="titulo-coletores">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="titulo-coletores" className="font-semibold">
          Coletores (aplicativo)
        </h2>
        <button type="button" name="atualizar-coletores" className="min-h-9 rounded-md border border-border px-3 text-sm font-medium" onClick={() => void carregar()}>
          Atualizar lista
        </button>
      </div>
      <p className="text-sm text-muted-foreground">
        Versão publicada do aplicativo: <strong>{dados?.versaoPublicada?.nome ?? '—'}</strong>. Cada aparelho se atualiza sozinho ao abrir e a cada 30 minutos.
      </p>
      {erro ? (
        <p role="alert" className="text-sm text-destructive">
          {erro}
        </p>
      ) : null}
      {dados && dados.coletores.length === 0 ? <p className="text-sm">Nenhum aparelho com o aplicativo (versão 1.4 ou mais nova) entrou no sistema ainda.</p> : null}
      {dados && dados.coletores.length > 0 ? (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[36rem] text-left text-sm">
            <thead>
              <tr className="border-b border-border text-muted-foreground">
                <th className="py-2 pr-3 font-medium">Aparelho</th>
                <th className="py-2 pr-3 font-medium">Último operador</th>
                <th className="py-2 pr-3 font-medium">Versão do app</th>
                <th className="py-2 pr-3 font-medium">Situação</th>
                <th className="py-2 font-medium">Visto por último</th>
              </tr>
            </thead>
            <tbody>
              {dados.coletores.map((c) => (
                <tr key={c.id} className="border-b border-border last:border-0">
                  <td className="py-2 pr-3">
                    {c.modelo}
                    <span className="block text-xs text-muted-foreground">
                      Android {c.android || '—'} · {c.id.slice(0, 8)}
                    </span>
                  </td>
                  <td className="py-2 pr-3">{c.operadorNome || '—'}</td>
                  <td className="py-2 pr-3">
                    {c.versao}
                    {c.desatualizado ? <strong className="block text-destructive">Desatualizado</strong> : <span className="block text-xs text-muted-foreground">Em dia</span>}
                  </td>
                  <td className="py-2 pr-3">{c.emUso ? <strong>Em uso agora</strong> : 'Parado'}</td>
                  <td className="py-2">{quando(c.vistoEm)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </section>
  )
}