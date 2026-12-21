'use client'

import { useState, type ComponentProps } from 'react'
import { lerValorDigitado, textoDoValor } from '@/lib/pedido-compra-tela'

type Props = Omit<ComponentProps<'input'>, 'value' | 'onChange'> & {
  /** Valor guardado no formulário (texto com ponto decimal, ex.: "28.4"). */
  valor: string
  aoMudar: (valor: string) => void
  /** Mostra "0" em vez de campo vazio quando o valor é zero. */
  mostrarZero?: boolean
  /** Campo de dinheiro: fora do foco mostra sempre duas casas ("17,90"). */
  dinheiro?: boolean
}

function textoParado(valor: string, mostrarZero: boolean, dinheiro: boolean): string {
  const texto = textoDoValor(valor, mostrarZero)
  const numero = Number(valor)
  if (!dinheiro || texto === '' || !Number.isFinite(numero)) return texto
  return numero.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 4 })
}

/**
 * Campo numérico da tela de compra: mostra vírgula decimal, aceita "1.234,56" e guarda o texto
 * enquanto a pessoa digita (a vírgula de "10," não some). Ao sair, volta ao valor gravado.
 */
export function CampoNumeroCompra({ valor, aoMudar, mostrarZero = false, dinheiro = false, onFocus, onBlur, ...props }: Props) {
  const [texto, setTexto] = useState<string | null>(null)
  return (
    <input
      type="text"
      autoComplete="off"
      {...props}
      inputMode="decimal"
      value={texto ?? textoParado(valor, mostrarZero, dinheiro)}
      onFocus={(evento) => {
        setTexto(textoDoValor(valor, mostrarZero))
        evento.currentTarget.select()
        onFocus?.(evento)
      }}
      onChange={(evento) => {
        const digitado = evento.target.value.replace(/[^\d,.]/g, '')
        setTexto(digitado)
        aoMudar(digitado.trim() === '' ? '0' : String(lerValorDigitado(digitado)))
      }}
      onBlur={(evento) => {
        setTexto(null)
        onBlur?.(evento)
      }}
    />
  )
}
