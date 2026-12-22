'use client'

import { useState, type ComponentProps } from 'react'
import { lerNumeroBr, textoDoNumero } from '@/lib/numero-brasileiro'

type Props = Omit<ComponentProps<'input'>, 'value' | 'onChange'> & {
  valor: number | null | undefined
  /** Vazio ou ilegível: null no campo opcional; quem não aceita vazio usa `?? 0`. */
  aoMudar: (valor: number | null) => void
}

/**
 * Campo numérico ligado direto a um número: guarda o texto enquanto a pessoa digita (a vírgula de
 * "10," não some e o campo pode ficar vazio) e, ao sair, volta ao valor gravado.
 */
export function CampoDecimal({ valor, aoMudar, onFocus, onBlur, ...props }: Props) {
  const [texto, setTexto] = useState<string | null>(null)
  return (
    <input
      {...props}
      inputMode="decimal"
      value={texto ?? textoDoNumero(valor)}
      onFocus={(evento) => {
        setTexto(textoDoNumero(valor))
        onFocus?.(evento)
      }}
      onChange={(evento) => {
        const digitado = evento.target.value.replace(/[^\d,.]/g, '')
        setTexto(digitado)
        aoMudar(lerNumeroBr(digitado))
      }}
      onBlur={(evento) => {
        setTexto(null)
        onBlur?.(evento)
      }}
    />
  )
}
