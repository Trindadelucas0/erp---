'use client'

import { use, useEffect, useState } from 'react'
import { Download } from 'lucide-react'
import { DocumentoOrcamento } from '@/components/orcamentos/documento-orcamento'
import type { DocumentoOrcamento as Dados } from '@/lib/orcamento-documento'

/** Página pública do orçamento (link enviado ao cliente pelo WhatsApp). */
export default function PaginaOrcamentoCliente({ params }: { params: Promise<{ token: string }> }) {
  const { token } = use(params)
  const [dados, setDados] = useState<Dados | null>(null)
  const [falha, setFalha] = useState('')
  /** Orçamento vencido, encerrado ou que já virou pedido: o cliente lê antes dos preços (sai também no PDF). */
  const [aviso, setAviso] = useState('')

  useEffect(() => {
    let cancelado = false
    fetch(`/api/orcamento-cliente/${encodeURIComponent(token)}`)
      .then(async (r) => {
        const corpo = await r.json().catch(() => ({}))
        if (cancelado) return
        if (!r.ok) setFalha(typeof corpo.mensagem === 'string' ? corpo.mensagem : 'Não foi possível abrir o orçamento.')
        else {
          setDados(corpo.documento as Dados)
          setAviso(typeof corpo.aviso === 'string' ? corpo.aviso : '')
        }
      })
      .catch(() => {
        if (!cancelado) setFalha('Não foi possível abrir o orçamento. Verifique a internet e tente de novo.')
      })
    return () => {
      cancelado = true
    }
  }, [token])

  useEffect(() => {
    if (dados) document.title = `Orçamento nº ${dados.numero}`
  }, [dados])

  return (
    <main className="min-h-screen bg-neutral-100 px-2 py-4 text-neutral-900 print:bg-white print:p-0 sm:px-6">
      <div className="mx-auto mb-3 flex max-w-[210mm] flex-wrap items-center justify-between gap-2 print:hidden">
        <p className="text-sm text-neutral-600">
          {dados ? 'Para guardar, toque em “Baixar PDF” e escolha “Salvar como PDF”.' : falha ? '' : 'Carregando orçamento…'}
        </p>
        {dados ? (
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex min-h-11 items-center gap-2 rounded-md bg-neutral-900 px-4 text-sm font-semibold text-white hover:bg-neutral-700"
          >
            <Download className="size-4" aria-hidden />
            Baixar PDF
          </button>
        ) : null}
      </div>
      {falha ? (
        <p role="alert" className="mx-auto max-w-[210mm] rounded-md border border-red-300 bg-white p-4 text-red-700">
          {falha}
        </p>
      ) : null}
      {dados && aviso ? (
        <p role="alert" className="mx-auto mb-3 max-w-[210mm] rounded-md border border-amber-400 bg-amber-50 p-4 text-sm font-semibold text-amber-900">
          {aviso}
        </p>
      ) : null}
      {dados ? (
        <div className="shadow-sm print:shadow-none">
          <DocumentoOrcamento dados={dados} />
        </div>
      ) : null}
    </main>
  )
}
