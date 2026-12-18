'use client'

/** Botão "Trocar senha" (barra do topo e menu lateral): abre a janela em que a pessoa troca a própria senha. */
import { useCallback, useState } from 'react'
import { createPortal } from 'react-dom'
import { KeyRound } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { ModalTrocarSenha } from '@/components/layout/modal-trocar-senha'
import { cn } from '@/lib/utils'

type Props = {
  /** `topo`: botão com borda, texto some em telas estreitas (fica o ícone com rótulo para leitor de tela). `menu`: linha do menu lateral. */
  variante: 'topo' | 'menu'
  className?: string
}

export function BotaoTrocarSenha({ variante, className }: Props) {
  const [aberto, setAberto] = useState(false)
  const fechar = useCallback(() => setAberto(false), [])

  return (
    <>
      <Button
        type="button"
        variant={variante === 'topo' ? 'outline' : 'ghost'}
        size="sm"
        name={`trocar-senha-${variante}`}
        aria-label="Trocar senha"
        title="Trocar a minha senha"
        className={cn(variante === 'menu' && 'w-full justify-start gap-2 px-0 text-muted-foreground hover:text-foreground', variante === 'topo' && 'gap-2', className)}
        onClick={() => setAberto(true)}
      >
        <KeyRound className="size-4" aria-hidden="true" />
        <span className={cn(variante === 'topo' && 'hidden xl:inline')}>Trocar senha</span>
      </Button>
      {/* No corpo da página: o menu lateral se move ao abrir, e a janela precisa cobrir a tela toda. */}
      {aberto && createPortal(<ModalTrocarSenha aberto aoFechar={fechar} />, document.body)}
    </>
  )
}
