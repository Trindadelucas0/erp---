'use client'

/** Peças comuns dos relatórios (período, indicadores, exportar CSV). */
import { classesCampo } from '@/components/ui/classes-campo'
import { Button } from '@/components/ui/button'

export function hojeIso() {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

export function inicioDoMes() {
  return `${hojeIso().slice(0, 7)}-01`
}

export const moeda = (v: number) => (Number(v) || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })

export function Periodo({
  inicio,
  fim,
  aoMudarInicio,
  aoMudarFim,
  children,
}: {
  inicio: string
  fim: string
  aoMudarInicio: (v: string) => void
  aoMudarFim: (v: string) => void
  children?: React.ReactNode
}) {
  return (
    <div className="flex flex-wrap items-end gap-3 print:hidden">
      <div className="space-y-1">
        <label htmlFor="relatorio-inicio" className="text-sm font-medium">
          De
        </label>
        <input id="relatorio-inicio" name="relatorio-inicio" type="date" className={classesCampo} value={inicio} onChange={(e) => aoMudarInicio(e.target.value)} />
      </div>
      <div className="space-y-1">
        <label htmlFor="relatorio-fim" className="text-sm font-medium">
          Até
        </label>
        <input id="relatorio-fim" name="relatorio-fim" type="date" className={classesCampo} value={fim} onChange={(e) => aoMudarFim(e.target.value)} />
      </div>
      {children}
    </div>
  )
}

export function Indicador({ rotulo, valor, detalhe, tom }: { rotulo: string; valor: string; detalhe?: string; tom?: 'bom' | 'ruim' | 'alerta' }) {
  const cor = tom === 'bom' ? 'text-emerald-700 dark:text-emerald-400' : tom === 'ruim' ? 'text-destructive' : ''
  return (
    <div className={`rounded-md border p-3 ${tom === 'alerta' ? 'border-amber-500/60 bg-amber-500/5' : 'border-border'}`}>
      <p className="text-xs text-muted-foreground">{rotulo}</p>
      <p className={`text-xl font-semibold tabular-nums max-sm:text-lg max-[374px]:text-base ${cor}`}>{valor}</p>
      {detalhe && <p className="text-xs text-muted-foreground">{detalhe}</p>}
    </div>
  )
}

/** Baixa as linhas em CSV (separador ;, para abrir direto no Excel em português). */
export function baixarCsv(nome: string, linhas: (string | number)[][]) {
  const texto = linhas
    .map((l) => l.map((c) => (typeof c === 'number' ? String(c).replace('.', ',') : `"${String(c).replace(/"/g, '""')}"`)).join(';'))
    .join('\r\n')
  const url = URL.createObjectURL(new Blob(['﻿' + texto], { type: 'text/csv;charset=utf-8' }))
  const a = document.createElement('a')
  a.href = url
  a.download = nome
  a.click()
  URL.revokeObjectURL(url)
}

export function BotaoCsv({ nome, linhas }: { nome: string; linhas: (string | number)[][] }) {
  return (
    <div className="flex gap-2 print:hidden">
      <Button type="button" variant="outline" name="exportar-csv" onClick={() => baixarCsv(nome, linhas)} disabled={linhas.length <= 1}>
        Exportar CSV
      </Button>
      <Button type="button" variant="outline" name="imprimir-relatorio" onClick={() => window.print()}>
        Imprimir
      </Button>
    </div>
  )
}
