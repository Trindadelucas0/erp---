'use client'

import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { clienteHttp } from '@/services/api'

export type FotoProdutoAberta = {
  produtoId: string | null
  descricao: string
  miniatura: string | null
}

type ProdutoFoto = { urlFotoPrincipal?: unknown; urlFotoMiniatura?: unknown; caracteristicas?: unknown }

const texto = (valor: unknown) => (typeof valor === 'string' ? valor : '')

/** Janela com a foto grande do produto de uma linha do orçamento. */
export function ModalFotoProduto({ item, aoFechar }: { item: FotoProdutoAberta | null; aoFechar: () => void }) {
  const [foto, setFoto] = useState('')
  const [caracteristicas, setCaracteristicas] = useState('')
  const [carregando, setCarregando] = useState(false)

  useEffect(() => {
    if (!item) return
    let cancelado = false
    setFoto(item.miniatura ?? '')
    setCaracteristicas('')
    if (!item.produtoId) return
    setCarregando(true)
    void clienteHttp
      .get<{ produto?: ProdutoFoto }>(`/produtos/${encodeURIComponent(item.produtoId)}`)
      .then(({ data }) => {
        if (cancelado) return
        const grande = texto(data.produto?.urlFotoPrincipal) || texto(data.produto?.urlFotoMiniatura)
        if (grande) setFoto(grande)
        setCaracteristicas(texto(data.produto?.caracteristicas).trim())
      })
      .catch(() => undefined)
      .finally(() => {
        if (!cancelado) setCarregando(false)
      })
    return () => {
      cancelado = true
    }
  }, [item])

  useEffect(() => {
    if (!item) return
    const aoTeclar = (evento: KeyboardEvent) => {
      if (evento.key === 'Escape') aoFechar()
    }
    window.addEventListener('keydown', aoTeclar)
    return () => window.removeEventListener('keydown', aoTeclar)
  }, [item, aoFechar])

  if (!item) return null

  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/70 p-4" onClick={aoFechar}>
      <div
        className="w-full max-w-3xl space-y-4 rounded-lg border bg-card p-5 shadow-xl"
        role="dialog"
        aria-modal
        aria-labelledby="titulo-foto-produto"
        onClick={(evento) => evento.stopPropagation()}
      >
        <h2 id="titulo-foto-produto" className="text-lg font-semibold">
          Foto do produto: {item.descricao}
        </h2>
        <div className="flex min-h-64 items-center justify-center rounded-md border bg-muted/30">
          {foto ? (
            <img src={foto} alt={`Foto de ${item.descricao}`} className="max-h-[55vh] w-auto max-w-full object-contain" />
          ) : (
            <p className="p-6 text-sm text-muted-foreground">
              {carregando ? 'Carregando foto…' : 'Este produto não tem foto cadastrada.'}
            </p>
          )}
        </div>
        <section aria-labelledby="titulo-caracteristicas-produto" className="space-y-1">
          <h3 id="titulo-caracteristicas-produto" className="text-sm font-semibold">
            Características
          </h3>
          <p className="max-h-48 overflow-y-auto whitespace-pre-line text-sm text-muted-foreground">
            {caracteristicas || (carregando ? 'Carregando…' : 'Nenhuma característica cadastrada para este produto.')}
          </p>
        </section>
        <div className="flex justify-end">
          <Button type="button" variant="outline" onClick={aoFechar}>
            Fechar
          </Button>
        </div>
      </div>
    </div>
  )
}
