'use client'

import Link from 'next/link'
import { CardPadrao } from '@/components/ui/card-padrao'

export function ConteudoDaPaginaEstruturaWms() {
  return (
    <CardPadrao titulo="Estrutura WMS">
      <p className="text-sm text-muted-foreground">
        O cadastro do depósito (Local, Rua, Prédio, Nível e Posição, mais as áreas de recebimento, expedição e avaria de cada local) fica em{' '}
        <Link href="/enderecos-wms" className="underline underline-offset-2">
          Estoque e endereços › Endereços
        </Link>
        . Use <strong>Cadastrar endereços</strong> para uma posição ou uma faixa; a prévia mostra
        o código completo antes de gravar.
      </p>
    </CardPadrao>
  )
}
