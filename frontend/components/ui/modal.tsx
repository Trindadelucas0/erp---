'use client'

import { useEffect, type ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { X } from 'lucide-react'
import { cn } from '@/lib/utils'

type Largura = 'sm' | 'md' | 'lg' | 'xl' | '2xl' | '3xl' | '4xl' | '5xl' | '6xl'
type AlturaMinimaConteudo = 'sm' | 'md' | 'lg'

const larguras: Record<Largura, string> = {
  sm: 'max-w-sm',
  md: 'max-w-md',
  lg: 'max-w-lg',
  xl: 'max-w-xl',
  '2xl': 'max-w-2xl',
  '3xl': 'max-w-3xl',
  '4xl': 'max-w-4xl',
  '5xl': 'max-w-5xl',
  '6xl': 'max-w-6xl',
}

const alturasMinimasConteudo: Record<AlturaMinimaConteudo, string> = {
  sm: 'min-h-[20rem]',
  md: 'min-h-[28rem]',
  lg: 'min-h-[36rem]',
}

type Props = {
  aberto: boolean
  aoFechar: () => void
  titulo: string
  /** Texto curto abaixo do título — orienta usuários iniciantes sem alterar altura do modal. */
  descricao?: string
  largura?: Largura
  children: ReactNode
  rodape?: ReactNode
  cabecalhoExtra?: ReactNode
  /**
   * Altura mínima do corpo rolável. Use `sm` | `md` | `lg` ou uma classe Tailwind (ex.: `min-h-[420px]`).
   * Combine com ModalFaixaErro e ModalPainelResumo em formulários assíncronos.
   */
  alturaMinimaConteudo?: AlturaMinimaConteudo | string
  manterPosicao?: boolean
  /** Segundo modal sobre outro (ex.: Visualizar nota sobre título). */
  camada?: 'padrao' | 'superior'
}

const modalEscapeStack: Array<() => void> = []
let escapeListenerAtivo = false

function registrarListenerEscapeGlobal() {
  if (escapeListenerAtivo) return
  escapeListenerAtivo = true
  document.addEventListener(
    'keydown',
    (evento) => {
      if (evento.key !== 'Escape') return
      const topo = modalEscapeStack[modalEscapeStack.length - 1]
      if (!topo) return
      evento.preventDefault()
      evento.stopImmediatePropagation()
      topo()
    },
    true
  )
}

export function Modal({
  aberto,
  aoFechar,
  titulo,
  descricao,
  largura = 'lg',
  children,
  rodape,
  cabecalhoExtra,
  alturaMinimaConteudo,
  manterPosicao = false,
  camada = 'padrao',
}: Props) {
  useEffect(() => {
    if (!aberto) return
    registrarListenerEscapeGlobal()
    modalEscapeStack.push(aoFechar)
    return () => {
      const idx = modalEscapeStack.lastIndexOf(aoFechar)
      if (idx >= 0) modalEscapeStack.splice(idx, 1)
    }
  }, [aberto, aoFechar])

  if (!aberto) return null

  const classeAlturaMinima =
    alturaMinimaConteudo &&
    (alturaMinimaConteudo in alturasMinimasConteudo
      ? alturasMinimasConteudo[alturaMinimaConteudo as AlturaMinimaConteudo]
      : alturaMinimaConteudo)

  return (
    <div
      data-janela=""
      className={cn(
        'fixed inset-0 flex justify-center bg-black/60 p-1.5 sm:p-4',
        camada === 'superior' ? 'z-[60]' : 'z-50',
        manterPosicao ? 'items-start sm:pt-[8vh]' : 'items-center'
      )}
    >
      <div
        className={cn(
          'flex w-full min-w-0 flex-col overflow-hidden',
          larguras[largura],
          'max-h-[calc(100dvh-0.75rem)] rounded-lg border border-border bg-card shadow-xl sm:max-h-[90vh]'
        )}
      >
        {/* Cabeçalho fixo */}
        <div className="flex shrink-0 items-start justify-between border-b border-border px-4 py-3 sm:px-6 sm:py-4">
          <div className="min-w-0 flex-1 space-y-0.5">
            <h2 className="text-base font-semibold leading-none sm:text-lg">{titulo}</h2>
            {descricao && (
              <p className="text-sm text-muted-foreground">{descricao}</p>
            )}
            {cabecalhoExtra}
          </div>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="ml-2 size-10 shrink-0 p-0 sm:ml-4 sm:size-8"
            onClick={aoFechar}
          >
            <X className="h-4 w-4" />
            <span className="sr-only">Fechar</span>
          </Button>
        </div>

        {/* Conteúdo rolável */}
        <div
          className={cn(
            'min-h-0 min-w-0 flex-1 overflow-x-hidden overflow-y-auto px-4 py-3 sm:px-6 sm:py-4',
            alturaMinimaConteudo && classeAlturaMinima
          )}
        >
          {children}
        </div>

        {/* Rodapé fixo (opcional) */}
        {rodape && (
          <div className="shrink-0 border-t border-border px-4 py-3 sm:px-6 sm:py-4">{rodape}</div>
        )}
      </div>
    </div>
  )
}
