'use client'

/**
 * Leitura vinda do app do coletor que nenhuma tela tratou: vai para o campo com o foco
 * (ou, sem foco em campo nenhum, para o campo de leitura da tela),
 * como se o leitor tivesse digitado e dado Enter (ver lib/coletor-app.ts).
 * Fica no layout: vale para todas as telas (conferência, contagem, requisições…).
 */
import { useEffect } from 'react'
import { EVENTO_LEITURA_COLETOR, campoPrincipalDeLeitura, campoQueRecebeLeitura, escreverLeituraNoCampo, type DetalheLeituraColetor } from '@/lib/coletor-app'

export function LeituraDoColetor() {
  useEffect(() => {
    const aoLer = (e: Event) => {
      if (e.defaultPrevented) return
      const valor = String((e as CustomEvent<DetalheLeituraColetor>).detail?.valor ?? '').trim()
      // Sem campo com o foco, vai para o campo de leitura da tela (o operador não precisa tocar nele antes).
      const campo = campoQueRecebeLeitura(document.activeElement) ?? campoPrincipalDeLeitura()
      if (!valor || !campo) return
      campo.focus()
      escreverLeituraNoCampo(campo, valor)
    }
    window.addEventListener(EVENTO_LEITURA_COLETOR, aoLer)
    return () => window.removeEventListener(EVENTO_LEITURA_COLETOR, aoLer)
  }, [])
  return null
}
