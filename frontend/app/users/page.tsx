'use client'

import { useEffect } from 'react'
import { useRouter } from 'next/navigation'

/** Usuários agora são os funcionários com acesso ao sistema (Cadastros › Funcionários). */
export default function PaginaUsuarios() {
  const router = useRouter()
  useEffect(() => {
    router.replace('/funcionarios')
  }, [router])
  return <p className="text-sm text-muted-foreground">Usuários agora ficam em Cadastros › Funcionários. Redirecionando…</p>
}
