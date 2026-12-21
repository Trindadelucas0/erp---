'use client'

import { useEffect, useState } from 'react'

/**
 * Tela larga (a partir de 1280 px, o "xl" do Tailwind): há espaço para um painel ao lado do
 * conteúdo. Nas estreitas, a tela troca o painel por uma janela ou por uma barra no rodapé.
 * Começa em false (no servidor e no primeiro desenho) e acerta logo depois de montar.
 */
export function useTelaLarga(): boolean {
  const [larga, setLarga] = useState(false)
  useEffect(() => {
    const consulta = window.matchMedia('(min-width: 1280px)')
    const conferir = () => setLarga(consulta.matches)
    conferir()
    consulta.addEventListener('change', conferir)
    return () => consulta.removeEventListener('change', conferir)
  }, [])
  return larga
}
