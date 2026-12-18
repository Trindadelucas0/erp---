'use client'

/**
 * "Ponto hoje" na barra superior: as marcações do dia do usuário logado.
 * Clicar abre "Meus comprovantes de ponto". O ponto em si é registrado no
 * terminal de ponto com leitor de digital (Portaria 671/2021), não por aqui.
 */
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { useEffect, useState } from 'react'
import { Clock } from 'lucide-react'
import { clienteHttp } from '@/services/api'

type MeuPonto = {
  funcionario: { id: string; nome: string } | null
  batidas?: string[]
}

export function CartaoMeuPonto() {
  const caminho = usePathname()
  const [dados, setDados] = useState<MeuPonto | null>(null)

  // Recarrega ao trocar de tela, porque a barra superior não é remontada.
  useEffect(() => {
    let ativo = true
    clienteHttp
      .get<MeuPonto>('/meu-ponto')
      .then(({ data }) => ativo && setDados(data))
      .catch(() => ativo && setDados(null))
    return () => {
      ativo = false
    }
  }, [caminho])

  if (!dados?.funcionario) return null
  const batidas = dados.batidas ?? []
  const texto = batidas.length ? batidas.join(' · ') : 'nenhuma marcação'

  return (
    <Link
      href="/comprovante-ponto"
      aria-label={`Ponto hoje: ${texto}. Abrir meus comprovantes de ponto`}
      title="Meus comprovantes de ponto"
      className="flex h-9 shrink-0 items-center gap-1.5 rounded-md border border-border px-2 text-xs hover:bg-muted"
    >
      <Clock className="size-4 shrink-0" aria-hidden="true" />
      <span className="sm:hidden xl:inline">
        <span className="font-semibold">Ponto hoje:</span> {texto}
      </span>
    </Link>
  )
}
