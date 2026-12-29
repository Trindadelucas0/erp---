'use client'

/** Entradas e saídas do estoque de um produto, da mais nova para a mais antiga. "Detalhes" abre o resto da linha. */
import Link from 'next/link'
import { Fragment, useState } from 'react'
import { Button } from '@/components/ui/button'
import { formatarDataHoraKardex, formatarMoedaKardex, type LinhaKardex } from '@/lib/estoque'
import { formatarQtd } from '@/lib/missoes-separacao'
import { cn } from '@/lib/utils'

const POR_VEZ = 50
const ORIGEM: Record<string, string> = { avaria: 'Saída da avaria', inventario: 'Contagem aprovada' }
export const documentoDoMovimento = (l: LinhaKardex) => ORIGEM[l.origem] ?? l.origem

export function MovimentosDoHistorico({ linhas }: { linhas: LinhaKardex[] }) {
  const [aberta, setAberta] = useState<string | null>(null)
  const [quantos, setQuantos] = useState(POR_VEZ)
  if (!linhas.length) return <p className="rounded-lg border border-border bg-card px-4 py-6 text-sm">Nada entrou nem saiu neste período. Escolha um período maior.</p>
  return (
    <div className="space-y-3">
      <div className="overflow-hidden rounded-lg border border-border bg-card">
        <table className="w-full text-sm">
          <caption className="sr-only">Movimentos do estoque no período, do mais novo para o mais antigo</caption>
          <thead>
            <tr className="border-b border-border bg-muted text-left text-muted-foreground">
              <th className="px-3 py-2.5 font-semibold">Quando</th>
              <th className="px-3 py-2.5 font-semibold">O que aconteceu</th>
              <th className="px-3 py-2.5 font-semibold">Documento</th>
              <th className="px-3 py-2.5 font-semibold">Quem</th>
              <th className="px-3 py-2.5 text-right font-semibold">Entrou</th>
              <th className="px-3 py-2.5 text-right font-semibold">Saiu</th>
              <th className="px-3 py-2.5 text-right font-semibold">Ficou</th>
              <th className="px-3 py-2.5 text-right font-semibold">Ver</th>
            </tr>
          </thead>
          <tbody>
            {linhas.slice(0, quantos).map((l) => (
              <Fragment key={l.id}>
                <tr className={cn('border-b border-border last:border-0', aberta === l.id && 'bg-muted/50')}>
                  <td className="px-3 py-2 whitespace-nowrap">{formatarDataHoraKardex(l.data)}</td>
                  <td className="px-3 py-2 font-semibold">{l.movimento}</td>
                  <td className="px-3 py-2">
                    {l.tipoMovimento === 'compra' && l.origemId ? (
                      <Link href={`/entrada-notas/${l.origemId}`} className="underline underline-offset-4">
                        {documentoDoMovimento(l)}
                      </Link>
                    ) : (
                      documentoDoMovimento(l)
                    )}
                  </td>
                  <td className="px-3 py-2">{l.usuarioNome || '—'}</td>
                  <td className="px-3 py-2 text-right font-semibold text-emerald-700 tabular-nums dark:text-emerald-400">{l.qtdEntrada != null ? `+${formatarQtd(l.qtdEntrada)}` : ''}</td>
                  <td className="px-3 py-2 text-right font-semibold text-red-700 tabular-nums dark:text-red-400">{l.qtdSaida != null ? `−${formatarQtd(l.qtdSaida)}` : ''}</td>
                  <td className="px-3 py-2 text-right font-semibold tabular-nums">{formatarQtd(l.saldo)}</td>
                  <td className="px-3 py-2 text-right">
                    <Button type="button" variant="outline" className="h-10" aria-expanded={aberta === l.id} aria-label={`Detalhes de ${l.movimento}, ${formatarDataHoraKardex(l.data)}`} onClick={() => setAberta(aberta === l.id ? null : l.id)}>
                      {aberta === l.id ? 'Fechar' : 'Detalhes'}
                    </Button>
                  </td>
                </tr>
                {aberta === l.id ? (
                  <tr className="border-b border-border bg-muted/50 last:border-0">
                    <td colSpan={8} className="px-3 py-3">
                      <dl className="grid gap-3 sm:grid-cols-4">
                        {[
                          ['Cliente ou fornecedor', l.parceiroNome],
                          ['CPF ou CNPJ', l.parceiroDocumento],
                          ['Motivo', l.motivo || l.observacao],
                          ['Custo', l.precoCusto == null ? null : formatarMoedaKardex(l.precoCusto)],
                        ].map(([rotulo, valor]) => (
                          <div key={rotulo}>
                            <dt className="text-muted-foreground">{rotulo}</dt>
                            <dd className="break-words">{valor || 'não informado'}</dd>
                          </div>
                        ))}
                      </dl>
                    </td>
                  </tr>
                ) : null}
              </Fragment>
            ))}
          </tbody>
        </table>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p role="status" className="text-sm text-muted-foreground">
          Mostrando {Math.min(quantos, linhas.length)} de {linhas.length} {linhas.length === 1 ? 'movimento' : 'movimentos'}
        </p>
        {linhas.length > quantos ? (
          <Button type="button" name="mostrar-mais" variant="outline" className="h-11" onClick={() => setQuantos((n) => n + POR_VEZ)}>
            Mostrar mais
          </Button>
        ) : null}
      </div>
    </div>
  )
}
