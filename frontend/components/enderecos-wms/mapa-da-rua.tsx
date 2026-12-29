'use client'

/** A rua vista de frente: cada coluna é um prédio, cada linha um nível (o chão embaixo) e cada botão uma posição. */
import type { ItemEstruturaWms } from '@/lib/estrutura-wms'
import { niveisDaRua, ROTULO_USO, usoDaPosicao, type UsoDaPosicao } from '@/lib/mapa-enderecos'
import type { PosicaoDoMapa } from '@/lib/servidor/wms'
import { cn } from '@/lib/utils'

const VISUAL: Record<UsoDaPosicao, string> = {
  livre: 'border-dashed border-foreground/30 text-muted-foreground hover:bg-muted',
  picking: 'border-transparent bg-muted hover:bg-muted-foreground/25',
  pulmao: 'border-transparent bg-muted hover:bg-muted-foreground/25',
  repor: 'border-amber-600 bg-amber-500/20 text-amber-950 hover:bg-amber-500/35 dark:text-amber-100',
  bloqueada: 'border-destructive bg-destructive/10 text-red-900 hover:bg-destructive/20 dark:text-red-200',
}

type Props = { rua: ItemEstruturaWms; porNivel: Record<string, PosicaoDoMapa[]>; escolhida: string | null; aoEscolher: (p: PosicaoDoMapa) => void }

export function MapaDaRua({ rua, porNivel, escolhida, aoEscolher }: Props) {
  const predios = rua.filhos ?? []
  const niveis = niveisDaRua(rua)
  if (!niveis.length) return <p className="rounded-lg border border-border bg-card px-4 py-6 text-sm">A rua {rua.codigo} ainda não tem posições. Use “Cadastrar mais na rua {rua.codigo}”.</p>
  return (
    <div className="overflow-x-auto pb-2">
      <table data-sem-cartoes className="border-separate border-spacing-x-1 border-spacing-y-1.5 text-sm">
        <caption className="sr-only">Rua {rua.codigo} vista de frente: prédios nas colunas, níveis nas linhas</caption>
        <thead>
          <tr>
            <td />
            {predios.map((p) => (
              <th key={p.id} scope="col" className="px-1 font-semibold whitespace-nowrap text-muted-foreground">
                Prédio {p.codigo}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {niveis.map((codigo) => (
            <tr key={codigo}>
              <th scope="row" className="sticky left-0 z-10 bg-background pr-2 text-left font-semibold whitespace-nowrap text-muted-foreground">
                Nível {codigo}
                {Number(codigo) === 1 ? <span className="block font-normal">chão</span> : null}
              </th>
              {predios.map((predio) => {
                const nivel = (predio.filhos ?? []).find((n) => n.codigo === codigo)
                const posicoes = nivel ? porNivel[nivel.id] ?? [] : []
                return (
                  <td key={predio.id} className={cn('rounded-md border border-border p-1 align-middle', !posicoes.length && 'border-dashed text-center text-muted-foreground')}>
                    {posicoes.length ? (
                      <div className="flex gap-1">
                        {posicoes.map((p) => {
                          const uso = usoDaPosicao(p)
                          return (
                            <button
                              key={p.id}
                              type="button"
                              name={`posicao-${p.codigoCompleto}`}
                              aria-pressed={p.id === escolhida}
                              aria-label={`${p.codigoCompleto}, ${ROTULO_USO[uso]}${p.produtos.length ? `, ${p.produtos.map((x) => x.nome).join(', ')}` : ''}`}
                              onClick={() => aoEscolher(p)}
                              className={cn(
                                'min-h-14 min-w-15 flex-1 rounded border px-0.5 py-1 text-center transition-colors focus-visible:ring-2 focus-visible:ring-primary focus-visible:outline-none',
                                VISUAL[uso],
                                p.id === escolhida && 'outline-3 -outline-offset-1 outline-primary'
                              )}
                            >
                              <span className="block font-mono font-semibold">{p.codigo}</span>
                              <span className="block text-xs tracking-tight">{ROTULO_USO[uso]}</span>
                            </button>
                          )
                        })}
                      </div>
                    ) : (
                      <span className="px-2 text-xs">sem posição</span>
                    )}
                  </td>
                )
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
