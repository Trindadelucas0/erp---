'use client'

import { ProtegerRota } from '@/components/compartilhado/proteger-rota'
import { ContrachequesRh } from '@/components/pessoas/folha-rh'

export default function PaginaContracheques() {
  return <ProtegerRota chaveDaPagina="contracheques-rh"><ContrachequesRh /></ProtegerRota>
}
