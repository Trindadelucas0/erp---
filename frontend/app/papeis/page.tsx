'use client'

import { useEffect } from 'react'
import { useRouter } from 'next/navigation'

/** Papéis agora são os cargos (Pessoas › Cargos, seção Acesso ao sistema). */
export default function PaginaPapeis() {
  const router = useRouter()
  useEffect(() => {
    router.replace('/pessoas/cargos')
  }, [router])
  return <p className="text-sm text-muted-foreground">Papéis agora são os cargos em Pessoas › Cargos. Redirecionando…</p>
}
