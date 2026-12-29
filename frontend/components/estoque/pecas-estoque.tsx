'use client'

/** Peças pequenas das telas de Estoque e endereços: aviso, situação escrita e filtros em botões. */
import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'

export type AvisoTela = { tipo: 'ok' | 'erro'; texto: string } | null

/** Resultado de uma ação, sempre escrito. Erro usa role="alert" para o leitor de tela anunciar na hora. */
export function AvisoDaTela({ aviso, className }: { aviso: AvisoTela; className?: string }) {
  if (!aviso) return null
  return (
    <p
      role={aviso.tipo === 'erro' ? 'alert' : 'status'}
      className={cn(
        'rounded-md border px-3 py-2 text-sm',
        aviso.tipo === 'erro'
          ? 'border-destructive/40 bg-destructive/10 text-destructive'
          : 'border-emerald-700/30 bg-emerald-500/10 text-emerald-800 dark:text-emerald-300',
        className
      )}
    >
      {aviso.texto}
    </p>
  )
}

export type TomSituacao = 'neutro' | 'atencao' | 'problema' | 'andamento'
const TONS: Record<TomSituacao, string> = {
  neutro: 'bg-muted text-muted-foreground',
  atencao: 'bg-amber-500/20 text-amber-900 dark:text-amber-200',
  problema: 'bg-destructive/10 text-red-800 dark:bg-destructive/25 dark:text-red-200',
  andamento: 'bg-blue-500/15 text-blue-800 dark:text-blue-200',
}

/** Situação em texto. A cor só reforça; em ordem fica neutro para o que precisa de ação aparecer. */
export function Situacao({ tom = 'neutro', children }: { tom?: TomSituacao; children: ReactNode }) {
  return <span className={cn('inline-block rounded px-2 py-0.5 text-sm font-medium', TONS[tom])}>{children}</span>
}

type Opcao<T extends string> = { valor: T; rotulo: string }

/** Filtros e modos de ver em botões; o escolhido fica marcado também para o leitor de tela. */
export function EscolhaEmBotoes<T extends string>({ nome, rotulo, mostrarRotulo, opcoes, valor, aoMudar }: { nome: string; rotulo: string; mostrarRotulo?: boolean; opcoes: readonly Opcao<T>[]; valor: T; aoMudar: (valor: T) => void }) {
  return (
    <div role="group" aria-label={rotulo} className="space-y-1.5">
      {mostrarRotulo ? <p className="text-sm font-medium" aria-hidden="true">{rotulo}</p> : null}
      <div className="flex flex-wrap gap-2">
        {opcoes.map((o) => (
          <button
            key={o.valor}
            type="button"
            name={`${nome}-${o.valor}`}
            aria-pressed={o.valor === valor}
            onClick={() => aoMudar(o.valor)}
            className={cn(
              'min-h-11 rounded-md border px-3.5 text-sm transition-colors focus-visible:ring-2 focus-visible:ring-primary/40 focus-visible:outline-none',
              o.valor === valor ? 'border-primary bg-primary/10 font-semibold text-foreground' : 'border-border bg-background font-medium hover:bg-muted'
            )}
          >
            {o.rotulo}
          </button>
        ))}
      </div>
    </div>
  )
}
