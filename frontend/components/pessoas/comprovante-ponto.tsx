/**
 * Comprovante de Registro de Ponto do Trabalhador (Portaria 671/2021, REP-P).
 * Usado no terminal de ponto, na barra lateral (link) e na página para imprimir/salvar em PDF.
 */
import type { Comprovante } from '@/lib/rh/rep-p'

export type ComprovanteTela = Comprovante & { metodoRotulo?: string }

function cpfFormatado(cpf: string) {
  const d = cpf.replace(/\D/g, '')
  return d.length === 11 ? `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6, 9)}-${d.slice(9)}` : cpf
}

function documentoFormatado(doc: string) {
  const d = doc.replace(/\D/g, '')
  if (d.length === 14) return `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}-${d.slice(12)}`
  return cpfFormatado(d)
}

export function ComprovantePonto({ comprovante: c }: { comprovante: ComprovanteTela }) {
  const linhas: [string, string][] = [
    ['Empregador', c.empregadorRazao || 'Não configurado'],
    [c.empregadorDocumento.replace(/\D/g, '').length === 11 ? 'CPF do empregador' : 'CNPJ do empregador', documentoFormatado(c.empregadorDocumento) || '—'],
    ['Local de trabalho', c.local || '—'],
    ['Registro do programa no INPI', c.numeroInpi || 'Pendente'],
    ['Trabalhador', c.nome],
    ['CPF do trabalhador', cpfFormatado(c.cpf)],
    ['Data e hora', `${c.data.split('-').reverse().join('/')} às ${c.hora}`],
    ['NSR', String(c.nsr).padStart(9, '0')],
    ['Identificação', c.metodoRotulo ?? c.metodo],
  ]
  return (
    <section aria-labelledby={`comprovante-${c.nsr}`} className="space-y-3 rounded-md border border-border bg-background p-4 text-sm">
      <h2 id={`comprovante-${c.nsr}`} className="text-base font-semibold">
        {c.titulo}
      </h2>
      <dl className="grid grid-cols-1 gap-x-4 gap-y-1 sm:grid-cols-[auto_1fr]">
        {linhas.map(([rotulo, valor]) => (
          <div key={rotulo} className="contents">
            <dt className="text-muted-foreground">{rotulo}</dt>
            <dd className="font-medium">{valor}</dd>
          </div>
        ))}
        <dt className="text-muted-foreground">Código de verificação (SHA-256)</dt>
        <dd className="break-all font-mono text-xs">{c.hash}</dd>
      </dl>
      {c.duplicada && (
        <p className="rounded border border-amber-500/40 bg-amber-500/5 px-2 py-1 text-xs">
          Marcação repetida no mesmo minuto: fica registrada, mas não conta duas vezes na jornada.
        </p>
      )}
    </section>
  )
}
