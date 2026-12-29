'use client'

/** As três áreas prontas do local, com o que há em cada uma e para onde ir. */
import Link from 'next/link'
import { Situacao } from '@/components/estoque/pecas-estoque'
import { Button } from '@/components/ui/button'
import { AREAS_DO_LOCAL, ROTULO_AREA } from '@/lib/endereco-wms'
import { situacaoWms, type AreaWms, type ItemEstruturaWms } from '@/lib/estrutura-wms'

type Props = {
  local: ItemEstruturaWms
  /** Local dono das áreas, quando este usa as de um vizinho. */
  dono: ItemEstruturaWms | undefined
  produtosPorArea: Map<string, number>
  veSaldos: boolean
  podeCriar: boolean
  aoNovaVaga: (area: AreaWms) => void
  aoVerNaLista: () => void
}
const LIGACAO = 'inline-flex min-h-9 items-center text-sm font-semibold underline underline-offset-4'

export function AreasDoLocal({ local, dono, produtosPorArea, veSaldos, podeCriar, aoNovaVaga, aoVerNaLista }: Props) {
  const areas = local.areas ?? []
  return (
    <section aria-labelledby="titulo-areas" className="space-y-3">
      <h2 id="titulo-areas" className="text-lg font-semibold">
        Áreas do local {local.codigo}
      </h2>
      {dono ? <p className="text-sm">Recebimento, expedição e avaria: usa as áreas do local {dono.codigo}.</p> : null}
      <ul className="grid gap-3 sm:grid-cols-3">
        {AREAS_DO_LOCAL.flatMap((tipo) => areas.filter((a) => a.area === tipo && !a.vaga))
          .map((a) => {
            const vagas = areas.filter((v) => v.vaga && v.area === a.area)
            const produtos = [a, ...vagas].reduce((soma, x) => soma + (produtosPorArea.get(x.id) ?? 0), 0)
            const quantos = produtos === 0 ? 'vazio' : `${produtos} ${produtos === 1 ? 'produto' : 'produtos'}`
            const texto = {
              recebimento: produtos ? `${quantos} esperando guardar` : 'nada esperando guardar',
              expedicao: `${produtos ? `${quantos} para sair` : 'nada para sair'}, ${vagas.length} ${vagas.length === 1 ? 'vaga' : 'vagas'}`,
              avaria: produtos ? `${quantos} fora da venda` : 'nada fora da venda',
            }[a.area]
            return (
              <li key={a.id} className="space-y-1 rounded-lg border border-border bg-card p-4">
                <p className="flex flex-wrap justify-between gap-2">
                  <span className="font-semibold">{ROTULO_AREA[a.area]}</span>
                  <span className="font-mono">{a.codigoCompleto}</span>
                </p>
                <p className="text-sm text-muted-foreground">{texto}</p>
                {situacaoWms(a) === 'bloqueado' ? <Situacao tom="problema">Bloqueado</Situacao> : null}
                <div className="flex flex-wrap gap-x-4">
                  {a.area === 'expedicao' ? (
                    <>
                      {vagas.length ? (
                        <Button type="button" variant="link" className="h-9 px-0 font-semibold text-foreground underline" onClick={aoVerNaLista}>
                          Ver vagas
                        </Button>
                      ) : null}
                      {podeCriar ? (
                        <Button type="button" name="nova-vaga-expedicao" variant="link" className="h-9 px-0 font-semibold text-foreground underline" onClick={() => aoNovaVaga(a)}>
                          Nova vaga
                        </Button>
                      ) : null}
                    </>
                  ) : veSaldos && produtos ? (
                    <Link href={a.area === 'avaria' ? '/saldos-endereco/inventario#avaria' : `/saldos-endereco?q=${encodeURIComponent(a.codigoCompleto)}`} className={LIGACAO}>
                      {a.area === 'avaria' ? 'Ver avaria' : 'Ver produtos'}
                    </Link>
                  ) : null}
                </div>
              </li>
            )
          })}
      </ul>
    </section>
  )
}
