'use client'

/**
 * Abas que juntam as duas telas de endereço num item só do menu:
 * Saldo por endereço (saldos e operações) e Endereços WMS (cadastro da estrutura).
 * Cada aba só aparece para quem tem acesso à tela.
 */
import Link from 'next/link'
import { useSessaoDoUsuario } from '@/components/compartilhado/sessao-do-usuario'
import { cn } from '@/lib/utils'

const ABAS = [
  { id: 'saldos', chave: 'saldos-endereco', rotulo: 'Saldos e operações', href: '/saldos-endereco' },
  { id: 'cadastro', chave: 'enderecos-wms', rotulo: 'Cadastro de endereços', href: '/enderecos-wms' },
] as const

export function AbasEnderecos({ atual }: { atual: (typeof ABAS)[number]['id'] }) {
  const { perfil } = useSessaoDoUsuario()
  const visiveis = ABAS.filter((a) => perfil?.ehAdmin || perfil?.paginasPermitidas.some((p) => p.chave === a.chave))
  if (visiveis.length < 2) return null
  return (
    <nav aria-label="Telas de endereço" className="flex flex-wrap gap-2 border-b border-border pb-2 print:hidden">
      {visiveis.map((a) => (
        <Link
          key={a.id}
          id={`aba-enderecos-${a.id}`}
          href={a.href}
          aria-current={a.id === atual ? 'page' : undefined}
          className={cn(
            'rounded-md px-4 py-2 text-sm font-semibold transition-colors',
            a.id === atual ? 'bg-primary text-primary-foreground' : 'border border-border text-muted-foreground hover:bg-muted hover:text-foreground'
          )}
        >
          {a.rotulo}
          {a.id === atual ? <span className="sr-only"> (aba atual)</span> : null}
        </Link>
      ))}
    </nav>
  )
}
