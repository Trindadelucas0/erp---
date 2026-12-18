'use client'

import { useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import { Home, LogOut, Menu, ScanSearch, X } from 'lucide-react'
import { AvisoTarefaCritica } from '@/components/logistica/aviso-tarefa-critica'
import { ProvedorDeAtalhos } from '@/components/compartilhado/provedor-de-atalhos'
import { useSessaoDoUsuario } from '@/components/compartilhado/sessao-do-usuario'
import { AlternadorDeTema } from '@/components/layout/alternador-de-tema'
import { BotaoTrocarSenha } from '@/components/layout/botao-trocar-senha'
import { resolverTituloRota } from '@/components/layout/cabecalho'
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet'
import { CAMINHO_CONSULTA_COLETOR, CAMINHO_INICIO_COLETOR, EVENTO_LEITURA_COLETOR, aparelhoDoColetor, marcarAtividadeDoColetor, telaDoColetor, turnoVencido } from '@/lib/coletor-app'
import { clienteHttp } from '@/services/api'
import { iconeDaPagina, montarEntradasDoMenu, paginaEstaAtiva } from '@/lib/menu-grupos'
import { textoVersaoSistema } from '@/lib/versao-sistema'
import { cn } from '@/lib/utils'
import type { PaginaDoSistema } from '@/types/sessao'

/** As telas de logística que o cargo da pessoa libera, na ordem do menu do sistema. */
export function telasDeLogistica(paginas: PaginaDoSistema[]): PaginaDoSistema[] {
  const grupo = montarEntradasDoMenu(paginas).find((entrada) => entrada.tipo === 'grupo' && entrada.id === 'logistica')
  return grupo && grupo.tipo === 'grupo' ? grupo.filhos : []
}

type Props = {
  children: React.ReactNode
}

/**
 * Casca do modo coletor: barra de cima baixa, com Início e Menu, e a tela ocupando o resto.
 * Só existe a logística — nada de ponto, aprovações, pendências, empresa ou os outros módulos.
 */
export function LayoutColetor({ children }: Props) {
  const caminho = usePathname() ?? ''
  const roteador = useRouter()
  const { perfil, estaAutenticado, carregando, encerrarSessao } = useSessaoDoUsuario()
  const [menuAberto, setMenuAberto] = useState(false)
  const telas = useMemo(() => telasDeLogistica(perfil?.paginasPermitidas ?? []), [perfil?.paginasPermitidas])
  const dentro = telaDoColetor(caminho)
  const noInicio = caminho === CAMINHO_INICIO_COLETOR

  useEffect(() => {
    if (carregando) return
    if (!estaAutenticado) roteador.replace('/login')
    else if (!dentro) roteador.replace(CAMINHO_INICIO_COLETOR)
  }, [carregando, estaAutenticado, dentro, roteador])

  // Troca de turno: aparelho parado por um turno inteiro pede o login de novo (o anterior não fica logado).
  useEffect(() => {
    if (carregando || !estaAutenticado) return
    const conferir = () => {
      if (turnoVencido()) {
        marcarAtividadeDoColetor()
        encerrarSessao()
      }
    }
    conferir()
    marcarAtividadeDoColetor()
    let ultimaMarca = Date.now()
    const marcar = () => {
      if (Date.now() - ultimaMarca < 30_000) return
      ultimaMarca = Date.now()
      marcarAtividadeDoColetor()
    }
    const aoVoltar = () => {
      if (document.visibilityState === 'visible') conferir()
    }
    window.addEventListener('pointerdown', marcar, true)
    window.addEventListener('keydown', marcar, true)
    window.addEventListener(EVENTO_LEITURA_COLETOR, marcar, true)
    document.addEventListener('visibilitychange', aoVoltar)
    return () => {
      window.removeEventListener('pointerdown', marcar, true)
      window.removeEventListener('keydown', marcar, true)
      window.removeEventListener(EVENTO_LEITURA_COLETOR, marcar, true)
      document.removeEventListener('visibilitychange', aoVoltar)
    }
  }, [carregando, estaAutenticado, encerrarSessao])

  // O app avisa ao servidor a versão e quem está usando (o gestor vê em Indicadores da separação).
  useEffect(() => {
    if (carregando || !estaAutenticado) return
    const aparelho = aparelhoDoColetor()
    if (!aparelho) return
    const avisar = () => void clienteHttp.post('/coletores/presenca', aparelho).catch(() => undefined)
    avisar()
    const relogio = window.setInterval(avisar, 10 * 60 * 1000)
    return () => window.clearInterval(relogio)
  }, [carregando, estaAutenticado, perfil?.usuario.id])

  // Listas em tabela viram cartões: cada célula ganha o nome da coluna (o CSS do modo coletor faz o resto).
  useEffect(() => {
    const rotular = () => {
      for (const tabela of document.querySelectorAll<HTMLTableElement>('main table')) {
        const colunas = [...tabela.querySelectorAll('thead th')].map((th) => (th.textContent ?? '').trim())
        if (colunas.length < 3) continue
        if (tabela.dataset.cartoes !== '1') tabela.dataset.cartoes = '1'
        for (const linha of tabela.querySelectorAll('tbody tr')) {
          const celulas = linha.querySelectorAll<HTMLTableCellElement>(':scope > td')
          if (celulas.length !== colunas.length) continue
          celulas.forEach((celula, i) => {
            if (celula.dataset.rotulo !== colunas[i]) celula.dataset.rotulo = colunas[i]
          })
        }
      }
    }
    rotular()
    const observador = new MutationObserver(rotular)
    observador.observe(document.body, { childList: true, subtree: true })
    return () => observador.disconnect()
  }, [])

  const titulo = noInicio ? 'Logística' : resolverTituloRota(caminho)
  const classeBotao =
    'inline-flex h-11 min-w-11 shrink-0 items-center justify-center gap-1.5 rounded-md px-2.5 text-sm font-semibold text-foreground hover:bg-muted active:bg-muted'

  return (
    <ProvedorDeAtalhos>
      <div className="relative flex min-h-screen min-w-0 flex-col overflow-x-hidden bg-background" data-modo="coletor">
        <AvisoTarefaCritica />
        <header className="sticky top-0 z-30 flex h-12 shrink-0 items-center gap-1 border-b border-border bg-card px-1.5 print:hidden">
          {noInicio ? (
            <span className="inline-flex h-11 w-11 shrink-0 items-center justify-center text-primary" aria-hidden="true">
              <Home className="size-5" />
            </span>
          ) : (
            <Link href={CAMINHO_INICIO_COLETOR} className={classeBotao} id="coletor-inicio">
              <Home className="size-5" aria-hidden="true" />
              Início
            </Link>
          )}
          <div className="min-w-0 flex-1 px-1 text-center">
            <h1 className="truncate text-base font-semibold leading-tight">{titulo}</h1>
            {perfil ? (
              <p id="coletor-operador" className="truncate text-xs leading-tight text-muted-foreground">
                Operador: {perfil.usuario.name}
              </p>
            ) : null}
          </div>
          <button type="button" id="coletor-menu" name="abrir-menu" className={classeBotao} onClick={() => setMenuAberto(true)}>
            <Menu className="size-5" aria-hidden="true" />
            Menu
          </button>
        </header>

        <Sheet open={menuAberto} onOpenChange={setMenuAberto}>
          <SheetContent side="right" showCloseButton={false} className="h-full w-72 max-w-[88vw] gap-0 p-0 data-[side=right]:w-72">
            <SheetTitle className="sr-only">Menu do coletor</SheetTitle>
            <div className="flex h-full flex-col bg-card">
              <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border px-4 py-3">
                <div className="min-w-0">
                  <p className="truncate text-base font-semibold">{perfil?.usuario.name ?? 'Coletor'}</p>
                  {perfil?.usuario.cargo ? <p className="truncate text-sm text-muted-foreground">{perfil.usuario.cargo}</p> : null}
                </div>
                <button type="button" name="fechar-menu" className={classeBotao} onClick={() => setMenuAberto(false)}>
                  <X className="size-5" aria-hidden="true" />
                  Fechar
                </button>
              </div>
              <nav className="min-h-0 flex-1 space-y-1 overflow-y-auto p-2" aria-label="Telas da logística">
                <ItemDoMenu href={CAMINHO_INICIO_COLETOR} rotulo="Início" ativo={noInicio} aoNavegar={() => setMenuAberto(false)} Icone={Home} />
                {telas.length > 0 ? (
                  <ItemDoMenu
                    href={CAMINHO_CONSULTA_COLETOR}
                    rotulo="Consulta rápida"
                    ativo={caminho === CAMINHO_CONSULTA_COLETOR}
                    aoNavegar={() => setMenuAberto(false)}
                    Icone={ScanSearch}
                  />
                ) : null}
                {telas.map((tela) => (
                  <ItemDoMenu
                    key={tela.chave}
                    href={tela.caminho}
                    rotulo={tela.rotulo}
                    ativo={paginaEstaAtiva(caminho, tela)}
                    aoNavegar={() => setMenuAberto(false)}
                    Icone={iconeDaPagina(tela.chave)}
                  />
                ))}
              </nav>
              <div className="shrink-0 space-y-2 border-t border-border p-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm text-muted-foreground">Tema claro / escuro</span>
                  <AlternadorDeTema />
                </div>
                <BotaoTrocarSenha variante="menu" />
                <button
                  type="button"
                  name="sair"
                  className="flex h-11 w-full items-center gap-2 rounded-md px-2 text-sm font-semibold text-foreground hover:bg-muted"
                  onClick={() => {
                    setMenuAberto(false)
                    encerrarSessao()
                  }}
                >
                  <LogOut className="size-5" aria-hidden="true" />
                  Sair (trocar de operador)
                </button>
                <p className="text-xs text-muted-foreground">{textoVersaoSistema()}</p>
              </div>
            </div>
          </SheetContent>
        </Sheet>

        <main className="min-w-0 flex-1 p-2 pb-6 sm:p-3">
          <div className="mx-auto w-full min-w-0 max-w-3xl">{dentro ? children : null}</div>
        </main>
      </div>
    </ProvedorDeAtalhos>
  )
}

function ItemDoMenu({
  href,
  rotulo,
  ativo,
  aoNavegar,
  Icone,
}: {
  href: string
  rotulo: string
  ativo: boolean
  aoNavegar: () => void
  Icone: React.ComponentType<{ className?: string }>
}) {
  return (
    <Link
      href={href}
      onClick={aoNavegar}
      aria-current={ativo ? 'page' : undefined}
      className={cn(
        'flex min-h-12 items-center gap-3 rounded-md px-3 text-base font-medium',
        ativo ? 'bg-primary text-primary-foreground' : 'text-foreground hover:bg-muted'
      )}
    >
      <Icone className="size-5 shrink-0" />
      {rotulo}
    </Link>
  )
}