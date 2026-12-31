'use client'

import { Fragment } from 'react'
import { useLocaisDoDeposito } from '@/hooks/use-locais-do-deposito'
import { lerEnderecoDigitado } from '@/lib/legenda-endereco'
import { cn } from '@/lib/utils'

type Props = {
  /** O que está escrito no campo. */
  texto: string
  /** Campo que também busca produto: a legenda só aparece quando o texto parece endereço. */
  misto?: boolean
  /** Corrige o campo quando o local foi escrito de outro jeito. Sem isto, só avisa (campo de bipe). */
  aoTrocar?: (texto: string) => void
  /** Locais que a tela já carregou; sem eles, a legenda busca. */
  locais?: string[] | null
  className?: string
}

/** Legenda embaixo do campo de endereço do depósito: "Local G1 · Rua 01", a cada tecla. */
export function LegendaEndereco({ texto, misto, aoTrocar, locais, className }: Props) {
  // Na busca de produto só o hífen indica endereço: antes dele não pergunta nada ao servidor.
  const buscados = useLocaisDoDeposito(misto && !texto.includes('-') ? '' : texto, locais === undefined)
  const legenda = lerEnderecoDigitado(texto, { locais: locais === undefined ? buscados : locais, misto })
  if (!legenda) return null
  return (
    <div data-legenda-endereco="" className={cn('w-full space-y-1.5 text-sm', className)}>
      <p>
        {legenda.partes.map((p, i) => (
          <Fragment key={p.rotulo}>
            {i ? ' · ' : ''}
            {p.rotulo}
            {p.valor ? (
              <>
                {' '}
                <strong>{p.valor}</strong>
              </>
            ) : null}
          </Fragment>
        ))}
      </p>
      {legenda.problema ? (
        <p role="status" className="font-medium text-destructive">
          {legenda.problema}
        </p>
      ) : null}
      {legenda.troca && aoTrocar ? (
        <button
          type="button"
          name="trocar-local"
          className="min-h-11 rounded-md border border-border bg-background px-3 font-semibold text-foreground hover:bg-accent"
          // O campo continua com o foco: a pessoa segue digitando.
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => aoTrocar(legenda.troca)}
        >
          Trocar por {legenda.troca}
        </button>
      ) : null}
    </div>
  )
}
