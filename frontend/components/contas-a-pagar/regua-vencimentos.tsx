'use client'

import { cn } from '@/lib/utils'
import { GRUPOS_VENCIMENTO, formatarMoedaBr, type GrupoVencimento, type ReguaVencimentos } from '@/lib/contas-a-pagar'

/** Cor de cada trecho de prazo: só a urgência ganha cor forte. */
export const COR_DO_GRUPO: Record<string, { fundo: string; texto: string }> = {
  vencidas: { fundo: 'bg-destructive', texto: 'text-destructive' },
  hoje: { fundo: 'bg-amber-500', texto: 'text-amber-700 dark:text-amber-400' },
  semana: { fundo: 'bg-slate-500 dark:bg-slate-400', texto: 'text-muted-foreground' },
  depois: { fundo: 'bg-foreground/20', texto: 'text-muted-foreground' },
  pagas: { fundo: 'bg-emerald-600 dark:bg-emerald-500', texto: 'text-emerald-700 dark:text-emerald-400' },
  canceladas: { fundo: 'bg-foreground/10', texto: 'text-muted-foreground' },
}
COR_DO_GRUPO.recebidos = COR_DO_GRUPO.pagas
COR_DO_GRUPO.cancelados = COR_DO_GRUPO.canceladas

type Props = {
  regua: ReguaVencimentos
  grupoAtivo: GrupoVencimento | ''
  aoEscolher: (grupo: GrupoVencimento | '') => void
  /** Há filtro aplicado: os números são só do que passou no filtro. */
  filtrado?: boolean
  carregando?: boolean
  /** Textos de quem usa a régua fora do contas a pagar. */
  rotuloTotal?: string
  unidade?: [string, string]
  nomes?: Partial<Record<GrupoVencimento, string>>
  /** Números ao lado do total, no lugar da contagem. */
  lado?: React.ReactNode
}

/**
 * Régua de vencimentos: o total a pagar e como ele se reparte por prazo.
 * O comprimento de cada trecho é o peso em dinheiro; clicar num trecho filtra a lista.
 */
export function ReguaVencimentos({ regua, grupoAtivo, aoEscolher, filtrado = false, carregando = false, rotuloTotal = 'Total a pagar', unidade = ['conta', 'contas'], nomes, lado }: Props) {
  const contagem = (n: number) => `${n} ${n === 1 ? unidade[0] : unidade[1]}`
  return (
    <section aria-label="Régua de vencimentos" className="rounded-xl border border-border/70 bg-card px-4 pb-3 pt-4 sm:px-5">
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-2">
        <div>
          <p className="text-sm text-muted-foreground">{rotuloTotal}{filtrado ? ' (com os filtros)' : ''}</p>
          <p className="font-mono text-3xl font-medium tracking-tight tabular-nums" data-testid="regua-total">
            {carregando ? '—' : formatarMoedaBr(regua.total.valor)}
          </p>
        </div>
        {lado ?? <p className="text-sm text-muted-foreground">{carregando ? 'Carregando…' : `${contagem(regua.total.quantidade)} em aberto`}</p>}
      </div>

      <div className="my-3 flex h-2.5 gap-[3px]" aria-hidden>
        {regua.total.valor > 0 ? (
          GRUPOS_VENCIMENTO.filter((g) => regua[g.id].valor > 0).map((g) => (
            <i key={g.id} className={cn('block min-w-1.5 rounded-[3px]', COR_DO_GRUPO[g.id].fundo)} style={{ flexGrow: regua[g.id].valor, flexBasis: 0 }} />
          ))
        ) : (
          <i className="block flex-1 rounded-[3px] bg-muted" />
        )}
      </div>

      <div className="grid grid-cols-2 gap-1 lg:grid-cols-4">
        {GRUPOS_VENCIMENTO.map((g) => {
          const ativo = grupoAtivo === g.id
          return (
            <button
              key={g.id}
              type="button"
              name={`trecho-${g.id}`}
              aria-pressed={ativo}
              onClick={() => aoEscolher(ativo ? '' : g.id)}
              className={cn(
                'min-w-0 rounded-lg border border-transparent px-2.5 py-2 text-left transition-colors hover:bg-muted/60 max-sm:px-1.5',
                'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary',
                ativo && 'border-border bg-muted/60'
              )}
            >
              <span className="flex items-center gap-1.5 text-[13px] font-medium text-muted-foreground">
                <i aria-hidden className={cn('size-2 shrink-0 rounded-[2px]', COR_DO_GRUPO[g.id].fundo)} />
                {nomes?.[g.id] ?? g.nome}
              </span>
              <span className="mt-0.5 block truncate font-mono text-[17px] font-medium tabular-nums max-sm:whitespace-normal max-sm:text-[15px] max-sm:tracking-tight max-[374px]:text-[13px]">{formatarMoedaBr(regua[g.id].valor)}</span>
              <span className="block text-xs text-muted-foreground">
                {contagem(regua[g.id].quantidade)}
                {ativo ? ' · filtro ativo' : ''}
              </span>
            </button>
          )
        })}
      </div>
    </section>
  )
}
