'use client'

import Link from 'next/link'
import { ScanSearch } from 'lucide-react'
import { CAMINHO_CONSULTA_COLETOR } from '@/lib/coletor-app'
import { useSessaoDoUsuario } from '@/components/compartilhado/sessao-do-usuario'
import { telasDeLogistica, temLogistica } from '@/components/layout/layout-coletor'
import { iconeDaPagina, PAGINA_MINHA_MISSAO } from '@/lib/menu-grupos'

/** Primeira tela do modo coletor: as tarefas de logística do cargo, em botões grandes. */
export default function PaginaInicioDoColetor() {
  const { perfil, carregando } = useSessaoDoUsuario()
  if (carregando || !perfil) return <p className="p-2 text-base text-muted-foreground">Carregando…</p>

  const telas = telasDeLogistica(perfil.paginasPermitidas)
  const comLogistica = temLogistica(perfil.paginasPermitidas)
  const missao = telas.find((tela) => tela.chave === PAGINA_MINHA_MISSAO.chave)
  const outras = telas.filter((tela) => tela.chave !== PAGINA_MINHA_MISSAO.chave)
  const IconeMissao = iconeDaPagina(PAGINA_MINHA_MISSAO.chave)
  const primeiroNome = perfil.usuario.name.trim().split(/\s+/)[0]

  return (
    <div className="space-y-3">
      <p className="px-1 pt-1 text-lg font-semibold">Olá, {primeiroNome}</p>

      {missao ? (
        <Link
          href={missao.caminho}
          id="coletor-minha-missao"
          className="flex min-h-24 items-center gap-4 rounded-xl bg-primary px-4 py-4 text-primary-foreground shadow-sm active:opacity-90"
        >
          <IconeMissao className="size-10 shrink-0" />
          <span className="min-w-0">
            <span className="block text-xl font-bold leading-tight">Minha missão</span>
            <span className="block text-sm opacity-90">Separar, guardar e repor com o leitor</span>
          </span>
        </Link>
      ) : null}

      {comLogistica ? (
        <Link
          href={CAMINHO_CONSULTA_COLETOR}
          id="coletor-consulta"
          className="flex min-h-16 items-center gap-3 rounded-xl border-2 border-primary bg-card px-4 py-3 text-foreground shadow-sm active:bg-muted"
        >
          <ScanSearch className="size-8 shrink-0 text-primary" />
          <span className="min-w-0">
            <span className="block text-lg font-bold leading-tight">Consulta rápida</span>
            <span className="block text-sm text-muted-foreground">Bipe um produto ou endereço e veja o saldo</span>
          </span>
        </Link>
      ) : null}

      {outras.length > 0 ? (
        <ul className="grid grid-cols-2 gap-2" aria-label="Telas da logística">
          {outras.map((tela) => {
            const Icone = iconeDaPagina(tela.chave)
            return (
              <li key={tela.chave}>
                <Link
                  href={tela.caminho}
                  className="flex h-full min-h-24 flex-col items-start justify-between gap-2 rounded-xl border border-border bg-card p-3 text-foreground shadow-sm active:bg-muted"
                >
                  <Icone className="size-7 shrink-0 text-primary" />
                  <span className="text-base font-semibold leading-tight">{tela.rotulo}</span>
                </Link>
              </li>
            )
          })}
        </ul>
      ) : null}

      {!comLogistica ? (
        <p role="status" className="rounded-xl border border-border bg-card p-4 text-base">
          O seu cargo não tem nenhuma tela de logística liberada. Peça a liberação a quem cuida dos cargos.
        </p>
      ) : null}
    </div>
  )
}