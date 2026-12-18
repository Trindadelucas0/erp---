'use client'

import { useEffect, useState } from 'react'
import { MessageCircle } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { linkSoFuncionaNestaMaquina, textoEnvioOrcamento, type TelefoneEnvio } from '@/lib/orcamento-documento'

export type EnvioWhatsapp = { numero: string; link: string; telefones: TelefoneEnvio[] }

/** Escolha do número: abre a conversa no WhatsApp com a mensagem e o link do orçamento. */
export function ModalEnviarWhatsapp({ envio, aoFechar }: { envio: EnvioWhatsapp | null; aoFechar: () => void }) {
  const [copiado, setCopiado] = useState(false)

  useEffect(() => {
    setCopiado(false)
    if (!envio) return
    const aoTeclar = (evento: KeyboardEvent) => {
      if (evento.key === 'Escape') aoFechar()
    }
    window.addEventListener('keydown', aoTeclar)
    return () => window.removeEventListener('keydown', aoTeclar)
  }, [envio, aoFechar])

  if (!envio) return null
  const texto = textoEnvioOrcamento(envio.numero, envio.link)
  const local = linkSoFuncionaNestaMaquina(envio.link)

  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/70 p-4" onClick={aoFechar}>
      <div
        className="w-full max-w-lg space-y-4 rounded-lg border bg-card p-5 shadow-xl"
        role="dialog"
        aria-modal
        aria-labelledby="titulo-enviar-whatsapp"
        onClick={(evento) => evento.stopPropagation()}
      >
        <div>
          <h2 id="titulo-enviar-whatsapp" className="text-lg font-semibold">
            Enviar orçamento nº {envio.numero} pelo WhatsApp
          </h2>
          <p className="text-sm text-muted-foreground">
            Escolha o número. A conversa abre com a mensagem e o link do orçamento; confira e toque em enviar.
          </p>
        </div>

        {local ? (
          <p role="note" className="rounded-md border border-amber-500/60 bg-amber-500/10 p-3 text-sm">
            Atenção: o sistema está aberto em <strong>{new URL(envio.link).host}</strong>. O link só abre neste
            computador; o cliente não vai conseguir abrir até o sistema ser publicado na internet.
          </p>
        ) : null}

        {envio.telefones.length === 0 ? (
          <p role="alert" className="rounded-md border p-3 text-sm">
            Nenhum telefone válido com DDD no cadastro do cliente nem no orçamento. Informe um telefone e tente de novo.
          </p>
        ) : (
          <ul className="divide-y rounded-md border" aria-label="Números do cliente">
            {envio.telefones.map((telefone) => (
              <li key={telefone.numero} className="flex flex-wrap items-center justify-between gap-3 px-3 py-2">
                <div className="min-w-0">
                  <p className="font-medium tabular-nums">{telefone.exibicao}</p>
                  <p className="text-xs text-muted-foreground">
                    {telefone.origem} ·{' '}
                    {telefone.marcado ? (
                      <span className="font-medium text-emerald-600 dark:text-emerald-400">Tem WhatsApp (marcado no cadastro)</span>
                    ) : (
                      <span>Sem marcação de WhatsApp no cadastro</span>
                    )}
                  </p>
                </div>
                <Button
                  type="button"
                  variant={telefone.marcado ? 'default' : 'outline'}
                  className="min-h-11"
                  aria-label={`Abrir conversa no WhatsApp com ${telefone.exibicao}`}
                  onClick={() => {
                    window.open(`https://wa.me/${telefone.numero}?text=${encodeURIComponent(texto)}`, '_blank', 'noopener,noreferrer')
                    aoFechar()
                  }}
                >
                  <MessageCircle className="size-4" aria-hidden />
                  Abrir conversa
                </Button>
              </li>
            ))}
          </ul>
        )}

        <div className="space-y-1">
          <label htmlFor="link-orcamento-cliente" className="text-sm font-medium">
            Link do orçamento
          </label>
          <div className="flex gap-2">
            <input
              id="link-orcamento-cliente"
              name="link-orcamento-cliente"
              readOnly
              value={envio.link}
              onFocus={(e) => e.currentTarget.select()}
              className="h-10 min-w-0 flex-1 rounded-md border bg-background px-3 text-sm"
            />
            <Button
              type="button"
              variant="outline"
              className="h-10"
              onClick={() => {
                void navigator.clipboard?.writeText(envio.link).then(() => setCopiado(true)).catch(() => undefined)
              }}
            >
              {copiado ? 'Copiado' : 'Copiar link'}
            </Button>
          </div>
        </div>

        <div className="flex justify-end">
          <Button type="button" variant="outline" onClick={aoFechar}>
            Fechar
          </Button>
        </div>
      </div>
    </div>
  )
}
