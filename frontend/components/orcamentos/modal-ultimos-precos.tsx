'use client'

import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { formatarMoeda } from '@/lib/pedido-compra-shared'
import { clienteHttp } from '@/services/api'

export type ProdutoUltimosPrecos = { produtoId: string | null; codigo: string; descricao: string; precoAtual: number }

type Venda = {
  pedidoId: string
  pedidoNumero: string
  data: string
  quantidade: number
  unidade: string
  precoUnitario: number
  percentualDesconto: number
  precoLiquido: number
  condicao: string
  vendedorNome: string
}

function dataBr(iso: string): string {
  const [a, m, d] = iso.split('-')
  return a && m && d ? `${d}/${m}/${a}` : '—'
}

/** Últimas vendas de um produto ao cliente do orçamento: só consulta, não altera o orçamento. */
export function ModalUltimosPrecos({
  produto,
  documentoCliente,
  codigoCliente,
  clienteNome,
  aoFechar,
}: {
  produto: ProdutoUltimosPrecos | null
  /** CPF/CNPJ do cliente do orçamento. */
  documentoCliente: string
  /** Código do cliente no orçamento (id do cadastro ou o documento digitado). */
  codigoCliente: string
  clienteNome: string
  aoFechar: () => void
}) {
  const [vendas, setVendas] = useState<Venda[] | null>(null)
  const [total, setTotal] = useState(0)
  const [soMinhas, setSoMinhas] = useState(false)
  const [erro, setErro] = useState('')
  const temCliente = Boolean(documentoCliente.trim() || codigoCliente.trim())

  useEffect(() => {
    if (!produto) return
    let vivo = true
    setVendas(null)
    setErro('')
    if (!temCliente) return
    const params: Record<string, string> = { documento: documentoCliente, cliente: codigoCliente, codigo: produto.codigo }
    if (produto.produtoId) params.produtoId = produto.produtoId
    clienteHttp
      .get<{ vendas: Venda[]; total: number; soMinhasVendas: boolean }>('/orcamentos/ultimos-precos', { params })
      .then((r) => {
        if (!vivo) return
        setVendas(r.data.vendas ?? [])
        setTotal(r.data.total ?? 0)
        setSoMinhas(!!r.data.soMinhasVendas)
      })
      .catch((e: unknown) => {
        if (!vivo) return
        const mensagem = (e as { response?: { data?: { mensagem?: string } } })?.response?.data?.mensagem
        setErro(mensagem || 'Não foi possível consultar os últimos preços.')
      })
    return () => {
      vivo = false
    }
  }, [produto, documentoCliente, codigoCliente, temCliente])

  useEffect(() => {
    if (!produto) return
    const aoTeclar = (e: KeyboardEvent) => {
      if (e.key === 'Escape') aoFechar()
    }
    window.addEventListener('keydown', aoTeclar)
    return () => window.removeEventListener('keydown', aoTeclar)
  }, [produto, aoFechar])

  if (!produto) return null

  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/70 p-2 sm:p-4 print:hidden">
      <div
        id="ultimos-precos"
        role="dialog"
        aria-modal
        aria-labelledby="ultimos-precos-titulo"
        className="flex max-h-[calc(100dvh-1rem)] w-full max-w-3xl flex-col gap-3 rounded-lg border bg-card p-4 shadow-xl sm:p-5"
      >
        <div>
          <h2 id="ultimos-precos-titulo" className="text-lg font-semibold">
            Últimos preços para este cliente
          </h2>
          <p className="text-sm text-muted-foreground">
            {produto.codigo ? `${produto.codigo} · ` : ''}
            {produto.descricao}
          </p>
          <p className="text-sm text-muted-foreground">
            Cliente: {clienteNome || '—'} · Preço neste orçamento: <strong className="text-foreground">{formatarMoeda(produto.precoAtual)}</strong>
          </p>
        </div>

        {!temCliente ? (
          <p id="ultimos-precos-sem-cliente" role="status" className="rounded-md border p-3 text-sm">
            Escolha o cliente do orçamento para ver os preços que ele já pagou neste produto.
          </p>
        ) : erro ? (
          <p id="ultimos-precos-erro" role="alert" className="rounded-md border border-destructive/40 p-3 text-sm text-destructive">
            {erro}
          </p>
        ) : vendas === null ? (
          <p role="status" className="p-3 text-sm text-muted-foreground">
            Consultando…
          </p>
        ) : vendas.length === 0 ? (
          <p id="ultimos-precos-vazio" role="status" className="rounded-md border p-3 text-sm">
            Este cliente ainda não comprou este produto{soMinhas ? ' em vendas suas' : ''}.
          </p>
        ) : (
          <div className="min-h-0 overflow-auto rounded-md border">
            <table id="ultimos-precos-tabela" className="w-full min-w-[34rem] text-sm">
              <thead className="sticky top-0 bg-muted text-left text-xs">
                <tr>
                  <th className="px-2 py-2 font-medium">Data</th>
                  <th className="px-2 py-2 font-medium">Pedido</th>
                  <th className="px-2 py-2 text-right font-medium">Qtd.</th>
                  <th className="px-2 py-2 text-right font-medium">Preço unit.</th>
                  <th className="px-2 py-2 text-right font-medium">Desc.</th>
                  <th className="px-2 py-2 text-right font-medium">Preço final</th>
                  <th className="px-2 py-2 font-medium">Vendedor</th>
                </tr>
              </thead>
              <tbody>
                {vendas.map((v, i) => (
                  <tr key={`${v.pedidoId}-${i}`} className="border-t">
                    <td className="px-2 py-2 tabular-nums">{dataBr(v.data)}</td>
                    <td className="px-2 py-2 tabular-nums">nº {v.pedidoNumero}</td>
                    <td className="px-2 py-2 text-right tabular-nums">
                      {v.quantidade.toLocaleString('pt-BR')} {v.unidade}
                    </td>
                    <td className="px-2 py-2 text-right tabular-nums">{formatarMoeda(v.precoUnitario)}</td>
                    <td className="px-2 py-2 text-right tabular-nums">{v.percentualDesconto ? `${v.percentualDesconto.toLocaleString('pt-BR')}%` : '—'}</td>
                    <td className="px-2 py-2 text-right font-semibold tabular-nums">{formatarMoeda(v.precoLiquido)}</td>
                    <td className="px-2 py-2">{v.vendedorNome}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {vendas && vendas.length > 0 ? (
          <p className="text-xs text-muted-foreground">
            {total > vendas.length ? `Mostrando as ${vendas.length} vendas mais recentes de ${total}. ` : ''}
            Preço final = preço unitário já com o desconto do item. Pedidos cancelados não entram.
            {soMinhas ? ' Aparecem só as vendas feitas por você.' : ''}
          </p>
        ) : null}

        <div className="flex justify-end">
          <Button type="button" variant="outline" name="ultimos-precos-fechar" className="min-h-10" onClick={aoFechar}>
            Fechar
          </Button>
        </div>
      </div>
    </div>
  )
}
