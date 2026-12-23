'use client'

import { useState } from 'react'
import { BarraLateral } from '@/components/layout/barra-lateral'
import { Cabecalho } from '@/components/layout/cabecalho'
import { AbasDaLogistica } from '@/components/logistica/abas-da-logistica'
import { AvisoTarefaCritica } from '@/components/logistica/aviso-tarefa-critica'
import { ProvedorDeAtalhos } from '@/components/compartilhado/provedor-de-atalhos'
import { ProvedorPendencias } from '@/components/pendencias/provedor-pendencias'
import {
  Sheet,
  SheetContent,
  SheetTitle,
} from '@/components/ui/sheet'

type Props = {
  children: React.ReactNode
}

export function LayoutPrincipal({ children }: Props) {
  const [menuAberto, setMenuAberto] = useState(false)

  return (
    <ProvedorDeAtalhos>
    <ProvedorPendencias>
    {/* relative: o que é posicionado dentro das telas (ex.: rótulos só para leitor de tela em tabelas largas)
        fica preso aqui e não deixa a página inteira deslizar de lado no celular.
        overflow-x-clip (e não hidden): corta o que passa de lado sem virar área de rolagem,
        senão os painéis "sticky" das telas não acompanham a rolagem da página. */}
    <div className="relative flex min-h-screen min-w-0 overflow-x-clip bg-background">
      <Sheet open={menuAberto} onOpenChange={setMenuAberto}>
        <SheetContent
          side="left"
          showCloseButton={false}
          className="h-full w-64 max-w-[85vw] gap-0 p-0 print:hidden data-[side=left]:w-64 sm:max-w-sm"
        >
          <SheetTitle className="sr-only">Menu de navegação</SheetTitle>
          <BarraLateral
            className="h-full w-full border-r-0"
            aoFecharMenuMobile={() => setMenuAberto(false)}
          />
        </SheetContent>
      </Sheet>

      <div className="flex min-h-screen min-w-0 flex-1 flex-col overflow-x-clip">
        <AvisoTarefaCritica />
        <Cabecalho aoAbrirMenuMobile={() => setMenuAberto(true)} />
        {/* pb-16: folga para o botão de pendências fixo no canto não cobrir o fim da página */}
        <main className="min-w-0 flex-1 p-3 pb-16 md:p-4 md:pb-16">
          <div className="mx-auto w-full min-w-0 max-w-7xl">
            <AbasDaLogistica />
            {children}
          </div>
        </main>
      </div>
    </div>
    </ProvedorPendencias>
    </ProvedorDeAtalhos>
  )
}
