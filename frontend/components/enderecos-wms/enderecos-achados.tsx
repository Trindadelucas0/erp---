'use client'

/** Endereços que a busca ou o filtro de situação acharam, em todos os locais. */
import { useState } from 'react'
import { Situacao, type TomSituacao } from '@/components/estoque/pecas-estoque'
import { Button } from '@/components/ui/button'
import { ROTULO_USO, usoDaPosicao, type UsoDaPosicao } from '@/lib/mapa-enderecos'
import { formatarQtd } from '@/lib/missoes-separacao'
import type { PosicaoDoMapa } from '@/lib/servidor/wms'
import { cn } from '@/lib/utils'

const POR_VEZ = 30
const TOM: Partial<Record<UsoDaPosicao, TomSituacao>> = { repor: 'atencao', bloqueada: 'problema' }

type Props = { posicoes: PosicaoDoMapa[]; escolhida: string | null; aoEscolher: (p: PosicaoDoMapa) => void; aoLimpar: () => void }

export function EnderecosAchados({ posicoes, escolhida, aoEscolher, aoLimpar }: Props) {
  const [quantos, setQuantos] = useState(POR_VEZ)
  return (
    <section aria-label="Endereços achados" className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p role="status" className="text-sm">
          {posicoes.length ? `${posicoes.length} ${posicoes.length === 1 ? 'endereço achado' : 'endereços achados'}` : 'Nenhum endereço achado. Confira o código ou tire o filtro de situação.'}
        </p>
        <Button type="button" name="limpar-busca" variant="outline" className="h-11" onClick={aoLimpar}>
          Limpar e voltar
        </Button>
      </div>
      {posicoes.length ? (
        <div className="overflow-hidden rounded-lg border border-border bg-card">
          <table className="w-full text-sm">
            <caption className="sr-only">Endereços achados. O código abre os detalhes.</caption>
            <thead>
              <tr className="border-b border-border bg-muted text-left text-muted-foreground">
                <th className="px-3 py-2.5 font-semibold">Endereço</th>
                <th className="px-3 py-2.5 font-semibold">Produto</th>
                <th className="px-3 py-2.5 font-semibold">Situação</th>
              </tr>
            </thead>
            <tbody>
              {posicoes.slice(0, quantos).map((p) => {
                const uso = usoDaPosicao(p)
                return (
                  <tr key={p.id} className={cn('relative border-b border-border last:border-0 hover:bg-muted/60', p.id === escolhida && 'bg-primary/10')}>
                    <td className="px-3 py-1.5" data-cartao="titulo">
                      <button type="button" aria-expanded={p.id === escolhida} className="min-h-11 font-mono font-semibold after:absolute after:inset-0 focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-primary/50" onClick={() => aoEscolher(p)}>
                        {p.codigoCompleto}
                      </button>
                    </td>
                    <td className="px-3 py-1.5">{p.produtos.length ? p.produtos.map((x) => `${x.nome}: ${formatarQtd(x.quantidade)} ${x.unidade}`).join(', ') : '—'}</td>
                    <td className="px-3 py-1.5">
                      <Situacao tom={TOM[uso]}>{ROTULO_USO[uso]}</Situacao>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      ) : null}
      {posicoes.length > quantos ? (
        <Button type="button" variant="outline" className="h-11" onClick={() => setQuantos((n) => n + 100)}>
          Mostrar mais ({posicoes.length - quantos} restantes)
        </Button>
      ) : null}
    </section>
  )
}
