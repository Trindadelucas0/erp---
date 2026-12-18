'use client'

import { ProtegerRota } from '@/components/compartilhado/proteger-rota'
import { RelatorioComissao } from '@/components/relatorios/visao-vendas'

export default function PaginaRelatorioComissao() {
  return (
    <ProtegerRota chaveDaPagina="comissao-vendas">
      <RelatorioComissao />
    </ProtegerRota>
  )
}
