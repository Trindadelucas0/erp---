'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { ChevronDown, ChevronUp, X } from 'lucide-react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import {
  classeUrgenciaPendencia,
  type ItemPendencia,
} from '@/lib/pendencias'
import { cn } from '@/lib/utils'

type Props = {
  itens: ItemPendencia[]
  total: number
  tela: string
  ocultos: Set<string>
  aoFechar: (id: string) => void
}

const CHAVE_EXPANDIDO = 'erp.pendencias.dockExpandido'

function lerExpandido(): boolean {
  try {
    return localStorage.getItem(CHAVE_EXPANDIDO) === '1'
  } catch {
    return false
  }
}

/**
 * Pendências da tela no canto inferior direito.
 * Começa recolhido (um botão pequeno) para não cobrir campos e tabelas;
 * a escolha de abrir/recolher fica salva neste navegador.
 */
export function DockPendencias({ itens, total, tela, ocultos, aoFechar }: Props) {
  const [expandido, setExpandido] = useState(false)

  useEffect(() => {
    setExpandido(lerExpandido())
  }, [])

  function alternar() {
    setExpandido((atual) => {
      const proximo = !atual
      try {
        localStorage.setItem(CHAVE_EXPANDIDO, proximo ? '1' : '0')
      } catch {
        /* armazenamento indisponível: só não lembra a escolha */
      }
      return proximo
    })
  }

  const naoOcultos = itens.filter((i) => !ocultos.has(i.id))
  const visiveis = naoOcultos.slice(0, 3)
  if (visiveis.length === 0) return null

  const restantes = Math.max(0, total - visiveis.length)
  const temVencido = naoOcultos.some((i) => i.urgencia === 'vencido')

  return (
    <div
      role="region"
      aria-label="Pendências desta tela"
      className="pointer-events-none fixed bottom-3 right-3 z-40 flex w-[min(100vw-1.5rem,20rem)] flex-col-reverse gap-2 print:hidden"
    >
      <div className="pointer-events-auto flex justify-end">
        <button
          type="button"
          onClick={alternar}
          aria-expanded={expandido}
          aria-controls="lista-pendencias-tela"
          className={cn(
            'flex items-center gap-2 rounded-full border-2 bg-card px-3 py-1.5 text-xs font-medium shadow-md hover:bg-muted',
            temVencido ? 'border-destructive/50 text-destructive' : 'border-border text-foreground'
          )}
        >
          {expandido ? <ChevronDown className="size-3.5" aria-hidden /> : <ChevronUp className="size-3.5" aria-hidden />}
          {expandido ? 'Recolher pendências' : `Pendências desta tela (${total})`}
        </button>
      </div>

      {expandido && (
        <div id="lista-pendencias-tela" className="flex flex-col-reverse gap-2 max-sm:pointer-events-auto max-sm:max-h-[55dvh] max-sm:overflow-y-auto">
          {restantes > 0 && (
            <div className="pointer-events-auto">
              <Link
                href={`/pendencias?tela=${encodeURIComponent(tela)}`}
                className="block rounded-md border-2 border-border bg-card px-3 py-2 text-center text-xs font-medium text-primary shadow-md hover:bg-muted"
              >
                Ver todas ({total})
              </Link>
            </div>
          )}
          {visiveis.map((item) => (
            <Card
              key={item.id}
              size="sm"
              className={cn(
                'pointer-events-auto animate-in fade-in slide-in-from-bottom-2 border-2 shadow-md duration-200 max-sm:shrink-0',
                classeUrgenciaPendencia(item.urgencia),
                'max-sm:bg-card'
              )}
            >
              <CardHeader className="flex flex-row items-start justify-between gap-2 space-y-0 pb-1">
                <CardTitle className="line-clamp-2 text-sm leading-snug">
                  <Link href={item.href} className="hover:underline">
                    {item.titulo}
                  </Link>
                </CardTitle>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="size-7 shrink-0"
                  aria-label="Fechar pendência nesta visita"
                  onClick={() => aoFechar(item.id)}
                >
                  <X className="size-3.5" />
                </Button>
              </CardHeader>
              <CardContent className="pt-0">
                <p className="line-clamp-2 text-xs text-muted-foreground">{item.descricao}</p>
                <Link
                  href={item.href}
                  className="mt-1.5 inline-flex min-h-10 items-center rounded-md border border-border px-3 text-sm font-medium text-primary hover:underline sm:min-h-8"
                >
                  Abrir
                </Link>
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </div>
  )
}
