'use client'

import { use, useEffect, useState } from 'react'

type LinkPublico = { valor: number; parcelas: number; descricao: string; situacao: string; expiraEm: string }

const reais = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })

/**
 * Página de pagamento do SIMULADOR de link de cartão (sem login). Não cobra nada: serve para testar
 * o fluxo. Pede só os 4 últimos dígitos, que é o que o sistema confere com o cadastro do cliente.
 * Com uma empresa de pagamento de verdade, o cliente paga na página dela, não aqui.
 */
export default function PaginaPagarLink({ params }: { params: Promise<{ token: string }> }) {
  const { token } = use(params)
  const [link, setLink] = useState<LinkPublico | null>(null)
  const [falha, setFalha] = useState('')
  const [final, setFinal] = useState('')
  const [ocupado, setOcupado] = useState(false)
  const [recusa, setRecusa] = useState('')
  const [aprovado, setAprovado] = useState('')

  useEffect(() => {
    let cancelado = false
    fetch(`/api/link-cartao-publico/${encodeURIComponent(token)}`)
      .then(async (r) => {
        const corpo = await r.json().catch(() => ({}))
        if (cancelado) return
        if (!r.ok) setFalha(typeof corpo.mensagem === 'string' ? corpo.mensagem : 'Não foi possível abrir o link de pagamento.')
        else setLink(corpo.link as LinkPublico)
      })
      .catch(() => {
        if (!cancelado) setFalha('Não foi possível abrir o link de pagamento. Verifique a internet e tente de novo.')
      })
    return () => {
      cancelado = true
    }
  }, [token])

  async function pagar(e: React.FormEvent) {
    e.preventDefault()
    setOcupado(true)
    setRecusa('')
    try {
      const r = await fetch(`/api/link-cartao-publico/${encodeURIComponent(token)}/pagar`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ finalCartao: final }),
      })
      const corpo = await r.json().catch(() => ({}))
      if (r.ok) {
        setAprovado(typeof corpo.mensagem === 'string' ? corpo.mensagem : 'Pagamento aprovado.')
        if (corpo.link) setLink(corpo.link as LinkPublico)
      } else {
        setRecusa(typeof corpo.mensagem === 'string' ? corpo.mensagem : 'O pagamento não foi aprovado.')
      }
    } catch {
      setRecusa('Não foi possível enviar o pagamento. Verifique a internet e tente de novo.')
    } finally {
      setOcupado(false)
    }
  }

  const pago = !!aprovado || link?.situacao === 'paga'
  return (
    <main className="min-h-screen bg-neutral-100 px-3 py-6 text-neutral-900">
      <div className="mx-auto max-w-md space-y-4 rounded-lg border border-neutral-300 bg-white p-5">
        <h1 className="text-xl font-semibold">Pagamento com cartão de crédito</h1>
        <p role="note" className="rounded-md border border-amber-400 bg-amber-50 p-3 text-sm text-amber-900">
          Página de teste (simulador): nenhum valor é cobrado de verdade.
        </p>
        {!link && !falha ? <p role="status">Carregando…</p> : null}
        {falha ? (
          <p role="alert" className="text-red-700">
            {falha}
          </p>
        ) : null}
        {link ? (
          <>
            <dl className="space-y-1 text-sm">
              <div className="flex justify-between gap-3">
                <dt className="text-neutral-600">Referência</dt>
                <dd className="font-medium">{link.descricao}</dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-neutral-600">Valor</dt>
                <dd className="font-medium" id="pagar-link-valor">
                  {reais(link.valor)} em {link.parcelas}x no crédito
                </dd>
              </div>
            </dl>
            {pago ? (
              <p role="status" id="pagar-link-aprovado" className="rounded-md border border-emerald-500 bg-emerald-50 p-3 font-medium text-emerald-900">
                {aprovado || 'Este link já foi pago.'} Você já pode fechar esta página.
              </p>
            ) : link.situacao !== 'ativa' ? (
              <p role="alert" id="pagar-link-invalido" className="text-red-700">
                Este link não vale mais ({link.situacao === 'expirada' ? 'venceu' : 'foi cancelado'}). Peça outro ao vendedor.
              </p>
            ) : (
              <form onSubmit={(e) => void pagar(e)} className="space-y-3">
                <div className="space-y-1">
                  <label htmlFor="pagar-link-final" className="text-sm font-medium">
                    4 últimos dígitos do cartão
                  </label>
                  <input
                    id="pagar-link-final"
                    name="finalCartao"
                    inputMode="numeric"
                    autoComplete="off"
                    maxLength={4}
                    pattern="[0-9]{4}"
                    required
                    value={final}
                    onChange={(e) => setFinal(e.target.value.replace(/\D/g, '').slice(0, 4))}
                    className="h-11 w-full rounded-md border border-neutral-400 px-3 text-base"
                  />
                  <p className="text-xs text-neutral-600">No simulador não se digita o número inteiro do cartão.</p>
                </div>
                <button
                  type="submit"
                  name="pagar-link"
                  disabled={ocupado || final.length !== 4}
                  className="inline-flex min-h-11 w-full items-center justify-center rounded-md bg-neutral-900 px-4 font-semibold text-white disabled:opacity-50"
                >
                  {ocupado ? 'Enviando…' : `Pagar ${reais(link.valor)}`}
                </button>
                {recusa ? (
                  <p role="alert" id="pagar-link-recusa" className="text-red-700">
                    {recusa}
                  </p>
                ) : null}
              </form>
            )}
          </>
        ) : null}
      </div>
    </main>
  )
}
