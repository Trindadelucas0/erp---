'use client'

import { useState } from 'react'
import { ChevronDown } from 'lucide-react'
import { formatarMoeda } from '@/lib/pedido-compra-shared'
import { cn } from '@/lib/utils'

export type MinhaMeta = {
  meta: number | null
  realizado: number
  percentual: number | null
  faltaPorDia: number | null
  /** Valor estimado de venda no mês, mantendo o ritmo de vendas até hoje. */
  projecao?: number | null
  /** Vendido em produtos (bruto, sem frete). */
  produtos?: number
  /** Devoluções do mês: abatem do líquido que conta para a meta. */
  devolucoes?: number
  /** Frete cobrado nos pedidos: não conta para a meta. */
  frete?: number
}

const MARCAS = [0, 25, 50, 75, 100]

/** Situação escrita (não só pela cor) para o percentual da meta. */
export function situacaoMeta(percentual: number): { texto: string; cor: string } {
  if (percentual >= 100) return { texto: 'Meta batida', cor: 'bg-emerald-600' }
  if (percentual >= 70) return { texto: 'Perto da meta', cor: 'bg-amber-500' }
  return { texto: 'Abaixo da meta', cor: 'bg-destructive' }
}

/**
 * Régua com o percentual da meta do mês do vendedor logado (CRM / Orçamentos).
 * Clicar no percentual mostra a meta, o já vendido e o que falta.
 */
export function ReguaMetaVendedor({ dados }: { dados: MinhaMeta | null }) {
  const [aberto, setAberto] = useState(false)

  if (!dados) return null
  if (dados.meta == null || dados.meta <= 0) {
    return (
      <section aria-label="Minha meta do mês" className="rounded-md border border-border p-4">
        <h2 className="text-sm font-semibold">Minha meta do mês</h2>
        <p className="text-sm text-muted-foreground">
          Nenhuma meta cadastrada para você neste mês. Ela é definida em Configurações › Vendas › Metas de Vendas.
        </p>
      </section>
    )
  }

  const percentual = dados.percentual ?? 0
  const falta = Math.max(0, Math.round((dados.meta - dados.realizado) * 100) / 100)
  const situacao = situacaoMeta(percentual)

  return (
    <section aria-label="Minha meta do mês" className="space-y-3 rounded-md border border-border p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-semibold">Minha meta do mês</h2>
        <button
          type="button"
          onClick={() => setAberto((v) => !v)}
          aria-expanded={aberto}
          aria-controls="detalhes-minha-meta"
          title="Ver meta, já vendido e quanto falta"
          className="inline-flex min-h-10 items-center gap-1.5 rounded-md border border-border px-3 text-sm hover:bg-muted"
        >
          <strong className="text-base tabular-nums">{percentual.toLocaleString('pt-BR')}%</strong>
          <span className="text-muted-foreground">da meta · {situacao.texto}</span>
          <ChevronDown className={cn('size-4 transition-transform', aberto && 'rotate-180')} aria-hidden />
        </button>
      </div>

      <div>
        <div
          className="relative h-3 overflow-hidden rounded-full bg-muted"
          role="progressbar"
          aria-label="Percentual da meta alcançado"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.min(100, percentual)}
          aria-valuetext={`${percentual.toLocaleString('pt-BR')}% da meta`}
        >
          <div className={cn('h-full rounded-full', situacao.cor)} style={{ width: `${Math.min(100, percentual)}%` }} />
          {MARCAS.slice(1, -1).map((m) => (
            <span key={m} className="absolute inset-y-0 w-px bg-background/70" style={{ left: `${m}%` }} aria-hidden />
          ))}
        </div>
        <div className="relative mt-1 h-4 text-[11px] text-muted-foreground tabular-nums" aria-hidden>
          {MARCAS.map((m) => (
            <span
              key={m}
              className={cn('absolute', m === 0 ? 'left-0' : m === 100 ? 'right-0' : '-translate-x-1/2')}
              style={m === 0 || m === 100 ? undefined : { left: `${m}%` }}
            >
              {m}%
            </span>
          ))}
        </div>
      </div>

      {aberto ? (
        <div id="detalhes-minha-meta" className="space-y-2">
          <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-md bg-muted/50 p-3">
              <dt className="text-xs text-muted-foreground">Meta do mês</dt>
              <dd className="text-lg font-semibold tabular-nums">{formatarMoeda(dados.meta)}</dd>
            </div>
            <div className="rounded-md bg-muted/50 p-3">
              <dt className="text-xs text-muted-foreground">Já vendido (líquido)</dt>
              <dd className="text-lg font-semibold tabular-nums">{formatarMoeda(dados.realizado)}</dd>
            </div>
            <div className="rounded-md bg-muted/50 p-3">
              <dt className="text-xs text-muted-foreground">Falta vender</dt>
              <dd className="text-lg font-semibold tabular-nums">{formatarMoeda(falta)}</dd>
            </div>
            <div className="rounded-md bg-muted/50 p-3">
              <dt className="text-xs text-muted-foreground">Valor estimado de venda</dt>
              <dd className="text-lg font-semibold tabular-nums">
                {dados.projecao != null ? formatarMoeda(dados.projecao) : '—'}
              </dd>
              <dd className="text-[11px] text-muted-foreground">
                {dados.projecao != null
                  ? `No ritmo atual, até o fim do mês${dados.projecao >= dados.meta ? ' (passa da meta)' : ''}.`
                  : 'Sem vendas suficientes para estimar.'}
              </dd>
            </div>
          </dl>
          <dl className="grid gap-x-6 gap-y-1 rounded-md border border-border p-3 text-sm sm:grid-cols-[auto_auto] sm:justify-start" aria-label="Como o líquido é calculado">
            <dt className="text-muted-foreground">Vendido em produtos</dt>
            <dd className="tabular-nums sm:text-right">{formatarMoeda(dados.produtos ?? dados.realizado)}</dd>
            <dt className="text-muted-foreground">Devoluções (abatem da meta)</dt>
            <dd className="tabular-nums sm:text-right">− {formatarMoeda(dados.devolucoes ?? 0)}</dd>
            <dt className="font-medium">Líquido que conta para a meta</dt>
            <dd className="font-medium tabular-nums sm:text-right">{formatarMoeda(dados.realizado)}</dd>
            <dt className="text-muted-foreground">Frete cobrado (não conta para a meta)</dt>
            <dd className="tabular-nums sm:text-right">{formatarMoeda(dados.frete ?? 0)}</dd>
          </dl>
          <p className="text-xs text-muted-foreground">
            {falta <= 0
              ? 'Meta batida! Tudo o que vender agora passa da meta.'
              : `Para bater a meta, venda em média ${formatarMoeda(dados.faltaPorDia ?? 0)} por dia até o fim do mês.`}
          </p>
        </div>
      ) : null}
    </section>
  )
}
