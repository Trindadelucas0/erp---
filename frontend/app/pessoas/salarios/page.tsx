'use client'

import { ProtegerRota } from '@/components/compartilhado/proteger-rota'
import { SalariosRh } from '@/components/pessoas/folha-rh'

export default function PaginaSalarios() {
  return <ProtegerRota chaveDaPagina="salarios-rh"><SalariosRh /></ProtegerRota>
}
