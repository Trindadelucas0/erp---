'use client'

/** Pessoas que podem ser vendedor (GET /users: funcionários com acesso ao sistema). */
import { useEffect, useState } from 'react'
import { clienteHttp } from '@/services/api'
import type { VendedorOpcao } from '@/lib/orcamento-layout'

export function useVendedores(): VendedorOpcao[] {
  const [vendedores, setVendedores] = useState<VendedorOpcao[]>([])
  useEffect(() => {
    let ativo = true
    clienteHttp
      .get<{ users?: VendedorOpcao[]; usuarios?: VendedorOpcao[] }>('/users')
      .then(({ data }) => {
        if (ativo) setVendedores(data.users ?? data.usuarios ?? [])
      })
      .catch(() => undefined)
    return () => {
      ativo = false
    }
  }, [])
  return vendedores
}
