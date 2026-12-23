'use client'

/** Abas da área da Logística aberta (lib/areas-logistica.ts). Só na tela da aba: na ficha aberta por ela, não. */
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { useSessaoDoUsuario } from '@/components/compartilhado/sessao-do-usuario'
import { abasPermitidas, areaDoCaminho } from '@/lib/areas-logistica'
import { cn } from '@/lib/utils'

export function AbasDaLogistica() {
  const caminho = usePathname() ?? ''
  const { perfil } = useSessaoDoUsuario()
  const area = areaDoCaminho(caminho)
  if (!area || !perfil || !area.abas.some((a) => a.href === caminho)) return null
  const abas = abasPermitidas(area, perfil.paginasPermitidas)
  if (abas.length < 2) return null
  return (
    <nav aria-label={`Logística: ${area.rotulo}`} className="mb-4 flex flex-wrap items-center gap-2 border-b border-border pb-2 print:hidden">
      <span className="mr-2 text-sm font-semibold text-muted-foreground">{area.rotulo}</span>
      {abas.map((a) => (
        <Link
          key={a.id}
          id={`aba-logistica-${a.id}`}
          href={a.href}
          aria-current={a.href === caminho ? 'page' : undefined}
          className={cn(
            'inline-flex min-h-10 items-center rounded-md px-4 py-2 text-sm font-semibold transition-colors',
            a.href === caminho ? 'bg-primary text-primary-foreground' : 'border border-border text-muted-foreground hover:bg-muted hover:text-foreground'
          )}
        >
          {a.rotulo}
          {a.href === caminho ? <span className="sr-only"> (aba atual)</span> : null}
        </Link>
      ))}
    </nav>
  )
}