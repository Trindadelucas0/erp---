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
    <nav aria-label={`Logística: ${area.rotulo}`} className="mb-6 flex flex-wrap items-center gap-x-6 border-b border-border print:hidden">
      <span className="text-sm text-muted-foreground max-sm:w-full">{area.rotulo}</span>
      {abas.map((a) => (
        <Link
          key={a.id}
          id={`aba-logistica-${a.id}`}
          href={a.href}
          aria-current={a.href === caminho ? 'page' : undefined}
          className={cn(
            '-mb-px inline-flex min-h-11 items-center border-b-[3px] px-1 text-sm transition-colors',
            a.href === caminho ? 'border-primary font-semibold text-foreground' : 'border-transparent font-medium text-muted-foreground hover:border-border hover:text-foreground'
          )}
        >
          {a.rotulo}
          {a.href === caminho ? <span className="sr-only"> (aba atual)</span> : null}
        </Link>
      ))}
    </nav>
  )
}