'use client'

/**
 * "Aprovações pendentes" na barra superior, só para o Administrador.
 * Mostra quantos contratados aguardam a liberação do acesso.
 */
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { useEffect, useState } from 'react'
import { UserCheck } from 'lucide-react'
import { clienteHttp } from '@/services/api'
import { cn } from '@/lib/utils'

/** Disparado pela tela Aprovações pendentes quando uma decisão é registrada. */
export const EVENTO_APROVACOES = 'erp:aprovacoes-atualizadas'

export function BotaoAprovacoesPendentes() {
  const caminho = usePathname()
  const [total, setTotal] = useState<number | null>(null)

  useEffect(() => {
    let ativo = true
    const carregar = () =>
      clienteHttp
        .get<{ total: number }>('/aprovacoes-pendentes/resumo')
        .then(({ data }) => ativo && setTotal(data.total))
        .catch(() => ativo && setTotal(null))
    void carregar()
    window.addEventListener(EVENTO_APROVACOES, carregar)
    return () => {
      ativo = false
      window.removeEventListener(EVENTO_APROVACOES, carregar)
    }
  }, [caminho])

  const ativo = caminho === '/aprovacoes-pendentes'
  const situacao = total === null ? '' : total === 0 ? 'nenhuma' : `${total} aguardando`
  return (
    <Link
      href="/aprovacoes-pendentes"
      aria-current={ativo ? 'page' : undefined}
      aria-label={`Aprovações pendentes${situacao ? `: ${situacao}` : ''}`}
      title="Aprovações pendentes"
      className={cn(
        'flex h-9 shrink-0 items-center gap-1.5 rounded-md border px-2 text-xs font-semibold hover:bg-muted',
        total ? 'border-amber-500/60 bg-amber-500/10' : 'border-border',
        ativo && 'ring-2 ring-primary'
      )}
    >
      <UserCheck className="size-4 shrink-0" aria-hidden="true" />
      <span className="sm:hidden xl:inline">Aprovações:</span>
      {total !== null && <span>{total === 0 ? <span className="sm:hidden xl:inline">nenhuma</span> : total}</span>}
    </Link>
  )
}
