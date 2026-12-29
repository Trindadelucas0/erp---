'use client'

/** Últimas entradas e saídas dos endereços (de um produto ou de todos), da mais nova para a mais antiga. */
import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { extrairMensagemApi } from '@/lib/extrair-mensagem-api'
import { formatarQtd } from '@/lib/missoes-separacao'
import { clienteHttp } from '@/services/api'

type Movimento = { id: string; produtoNome: string; endereco: string; delta: number; saldo: number; motivo: string; usuarioNome: string; em: string }
const POR_VEZ = 8

const dataHora = (iso: string) => new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })

export function MovimentosDeEndereco({ produtoId, versao }: { produtoId?: string; versao: number }) {
  const [movimentos, setMovimentos] = useState<Movimento[] | null>(null)
  const [erro, setErro] = useState('')
  const [quantos, setQuantos] = useState(POR_VEZ)

  useEffect(() => {
    let valida = true
    clienteHttp
      .get<{ movimentos: Movimento[] }>('/estoque-enderecos/movimentos', { params: { produtoId } })
      .then(({ data }) => {
        if (!valida) return
        setMovimentos(data.movimentos)
        setErro('')
      })
      .catch((falha) => valida && setErro(extrairMensagemApi(falha, 'Não foi possível carregar os movimentos.')))
    return () => {
      valida = false
    }
  }, [produtoId, versao])

  if (erro) return <p role="alert" className="text-sm text-destructive">{erro}</p>
  if (!movimentos) return <p className="text-sm text-muted-foreground">Carregando…</p>
  if (!movimentos.length) return <p className="text-sm text-muted-foreground">Nenhum movimento entre endereços ainda.</p>
  return (
    <div className="space-y-2">
      <ul className="divide-y divide-border">
        {movimentos.slice(0, quantos).map((m) => (
          <li key={m.id} className="flex items-start justify-between gap-3 py-2 text-sm">
            <span className="min-w-0">
              <span className="font-mono font-semibold">{m.endereco}</span>
              {produtoId ? null : <span className="block font-medium">{m.produtoNome}</span>}
              <span className="block text-muted-foreground">{m.motivo}</span>
              <span className="block text-muted-foreground">
                {dataHora(m.em)}, {m.usuarioNome}
              </span>
            </span>
            <span className="shrink-0 text-right tabular-nums">
              <span className="block font-semibold">
                {m.delta > 0 ? 'Entrou ' : 'Saiu '}
                {formatarQtd(Math.abs(m.delta))}
              </span>
              <span className="block text-muted-foreground">ficou {formatarQtd(m.saldo)}</span>
            </span>
          </li>
        ))}
      </ul>
      {movimentos.length > quantos ? (
        <Button type="button" variant="outline" className="h-11" onClick={() => setQuantos((n) => n + 20)}>
          Mostrar mais movimentos
        </Button>
      ) : null}
    </div>
  )
}
