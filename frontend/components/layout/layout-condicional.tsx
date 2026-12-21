'use client'

import { useEffect, useState } from 'react'
import dynamic from 'next/dynamic'
import { usePathname } from 'next/navigation'
import { TabelasEmCartoes } from '@/components/layout/tabelas-em-cartoes'
import { aplicarModoColetorDoEndereco, modoColetor } from '@/lib/coletor-app'

const LayoutPrincipal = dynamic(
  () =>
    import('@/components/layout/layout-principal').then((mod) => ({
      default: mod.LayoutPrincipal,
    })),
  { ssr: false }
)

/** Casca do coletor: só a logística, feita para celular (app Android ou ?coletor=1). */
const LayoutColetor = dynamic(
  () =>
    import('@/components/layout/layout-coletor').then((mod) => ({
      default: mod.LayoutColetor,
    })),
  { ssr: false }
)

const ROTAS_SEM_LAYOUT = ['/login']
const PREFIXOS_SEM_LAYOUT = ['/portal-fornecedor', '/terminal-ponto', '/ponto-celular', '/comprovante-ponto', '/admissao/', '/orcamento-cliente/', '/painel-pedidos/','/pagar-link/']

type Props = {
  children: React.ReactNode
}

export function LayoutCondicional({ children }: Props) {
  const caminho = usePathname()
  // null = ainda não sabe (só o navegador sabe se está no app do coletor).
  const [coletor, setColetor] = useState<boolean | null>(null)
  useEffect(() => {
    aplicarModoColetorDoEndereco()
    setColetor(modoColetor())
  }, [])
  const semLayout =
    Boolean(caminho) &&
    (ROTAS_SEM_LAYOUT.includes(caminho) ||
      PREFIXOS_SEM_LAYOUT.some((prefixo) => caminho.startsWith(prefixo)))

  if (semLayout) {
    return (
      <>
        <TabelasEmCartoes />
        {children}
      </>
    )
  }

  if (coletor === null) return null
  if (coletor) return <LayoutColetor>{children}</LayoutColetor>

  return (
    <>
      <TabelasEmCartoes />
      <LayoutPrincipal>{children}</LayoutPrincipal>
    </>
  )
}
