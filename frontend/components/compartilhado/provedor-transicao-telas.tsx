'use client'

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { Loader2 } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { normalizarTempoTransicaoTelas } from '@/lib/tempo-transicao-telas'

type OpcaoNavegacao = {
  replace?: boolean
  scroll?: boolean
}

type ContextoTransicaoTelas = {
  navegando: boolean
  navegar: (destino: string, opcoes?: OpcaoNavegacao) => void
}

const ContextoTransicaoTelas = createContext<ContextoTransicaoTelas | null>(null)

function destinoInternoValido(destino: string): URL | null {
  try {
    const url = new URL(destino, window.location.href)
    if (url.origin !== window.location.origin) return null
    if (!['http:', 'https:'].includes(url.protocol)) return null
    return url
  } catch {
    return null
  }
}

function urlAtualSemHash() {
  return `${window.location.pathname}${window.location.search}`
}

export function ProvedorTransicaoTelas({ children }: { children: ReactNode }) {
  const router = useRouter()
  const [navegando, setNavegando] = useState(false)
  const navegandoRef = useRef(false)
  const temporizadorRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const verificacaoRef = useRef<ReturnType<typeof setInterval> | null>(null)
  const segurancaRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const tempoMs = normalizarTempoTransicaoTelas(
    process.env.ERP_TEMPO_TRANSICAO_TELAS_MS
  )

  const limparTemporizadores = useCallback(() => {
    if (temporizadorRef.current) clearTimeout(temporizadorRef.current)
    if (verificacaoRef.current) clearInterval(verificacaoRef.current)
    if (segurancaRef.current) clearTimeout(segurancaRef.current)
    temporizadorRef.current = null
    verificacaoRef.current = null
    segurancaRef.current = null
  }, [])

  const concluir = useCallback(() => {
    limparTemporizadores()
    navegandoRef.current = false
    setNavegando(false)
  }, [limparTemporizadores])

  const navegar = useCallback(
    (destino: string, opcoes?: OpcaoNavegacao) => {
      if (navegandoRef.current) return

      const url = destinoInternoValido(destino)
      if (!url) return

      const proximoDestino = `${url.pathname}${url.search}`
      if (proximoDestino === urlAtualSemHash()) return

      if (tempoMs <= 0) {
        if (opcoes?.replace) router.replace(proximoDestino, { scroll: opcoes.scroll })
        else router.push(proximoDestino, { scroll: opcoes?.scroll })
        return
      }

      navegandoRef.current = true
      setNavegando(true)

      temporizadorRef.current = setTimeout(() => {
        const origem = urlAtualSemHash()
        if (opcoes?.replace) router.replace(proximoDestino, { scroll: opcoes.scroll })
        else router.push(proximoDestino, { scroll: opcoes?.scroll })

        verificacaoRef.current = setInterval(() => {
          if (urlAtualSemHash() !== origem) {
            requestAnimationFrame(concluir)
          }
        }, 25)

        segurancaRef.current = setTimeout(concluir, 10_000)
      }, tempoMs)
    },
    [concluir, router, tempoMs]
  )

  useEffect(() => {
    function aoClicar(evento: MouseEvent) {
      if (
        evento.defaultPrevented ||
        evento.button !== 0 ||
        evento.metaKey ||
        evento.ctrlKey ||
        evento.shiftKey ||
        evento.altKey
      ) {
        return
      }

      const alvo = evento.target
      if (!(alvo instanceof Element)) return

      const link = alvo.closest('a[href]')
      if (!(link instanceof HTMLAnchorElement)) return
      if (link.hasAttribute('download') || link.dataset.semTransicao !== undefined) return
      if (link.target && link.target !== '_self') return

      const url = destinoInternoValido(link.href)
      if (!url || url.hash || `${url.pathname}${url.search}` === urlAtualSemHash()) return

      evento.preventDefault()
      navegar(link.href)
    }

    document.addEventListener('click', aoClicar, true)
    return () => document.removeEventListener('click', aoClicar, true)
  }, [navegar])

  useEffect(() => limparTemporizadores, [limparTemporizadores])

  const valor = useMemo(() => ({ navegando, navegar }), [navegando, navegar])

  return (
    <ContextoTransicaoTelas.Provider value={valor}>
      {children}
      {navegando && (
        <div
          className="fixed inset-0 z-[100] flex items-center justify-center bg-background/85 backdrop-blur-sm"
          role="status"
          aria-live="polite"
          aria-label="Carregando"
        >
          <div className="flex flex-col items-center gap-3 text-foreground">
            <Loader2
              className="size-8 animate-spin text-primary motion-reduce:animate-none"
              aria-hidden
            />
            <p className="text-sm font-medium">Carregando…</p>
          </div>
        </div>
      )}
    </ContextoTransicaoTelas.Provider>
  )
}

export function useRouterComTransicao() {
  const router = useRouter()
  const contexto = useContext(ContextoTransicaoTelas)

  return useMemo(() => {
    if (!contexto) return router

    return {
      ...router,
      push: (destino: string, opcoes?: { scroll?: boolean }) =>
        contexto.navegar(destino, { scroll: opcoes?.scroll }),
      replace: (destino: string, opcoes?: { scroll?: boolean }) =>
        contexto.navegar(destino, { replace: true, scroll: opcoes?.scroll }),
    }
  }, [contexto, router])
}

