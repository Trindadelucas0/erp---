'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { Loader2, Search, X } from 'lucide-react'
import { clienteHttp } from '@/services/api'
import {
  CabecalhoOpcaoProduto,
  LinhaOpcaoProduto,
} from '@/components/produtos/linha-opcao-produto'
import { classesCampo } from '@/components/ui/classes-campo'
import { Label } from '@/components/ui/label'
import { extrairMensagemApi } from '@/lib/extrair-mensagem-api'
import { cn } from '@/lib/utils'

export type ProdutoBuscaEstoque = {
  id: string
  sku: string | null
  nomeVenda: string
  unidade: string
}

type Props = {
  valor: ProdutoBuscaEstoque | null
  aoSelecionar: (produto: ProdutoBuscaEstoque | null) => void
  disabled?: boolean
}

const DEBOUNCE_MS = 300

export function BuscaProdutoEstoque({ valor, aoSelecionar, disabled }: Props) {
  const [termo, setTermo] = useState('')
  const [opcoes, setOpcoes] = useState<ProdutoBuscaEstoque[]>([])
  const [aberto, setAberto] = useState(false)
  const [carregando, setCarregando] = useState(false)
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  /** Só a última busca vale: resposta atrasada não abre a lista de novo. */
  const pedidoRef = useRef(0)
  const [mensagem, setMensagem] = useState('')
  const wrapRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (valor) {
      setTermo(valor.nomeVenda)
    }
  }, [valor])

  useEffect(() => {
    function fecharFora(e: MouseEvent) {
      if (!wrapRef.current?.contains(e.target as Node)) setAberto(false)
    }
    document.addEventListener('mousedown', fecharFora)
    return () => document.removeEventListener('mousedown', fecharFora)
  }, [])

  const buscar = useCallback(async (q: string): Promise<ProdutoBuscaEstoque[]> => {
    const pedido = ++pedidoRef.current
    setMensagem('')
    if (!q.trim()) {
      setOpcoes([])
      setCarregando(false)
      return []
    }
    setCarregando(true)
    try {
      const { data } = await clienteHttp.get<{
        produtos?: Array<{
          id: string
          sku: string | null
          nomeVenda: string
          unidade: string
        }>
      }>('/produtos', {
        params: { q: q.trim(), limite: 20, pagina: 1, resumo: 'true' },
      })
      if (pedido !== pedidoRef.current) return []
      const lista = (data.produtos ?? []).map((p) => ({ id: p.id, sku: p.sku, nomeVenda: p.nomeVenda, unidade: p.unidade }))
      setOpcoes(lista)
      setAberto(true)
      if (!lista.length) setMensagem(`Nenhum produto com "${q.trim()}".`)
      return lista
    } catch (falha) {
      if (pedido === pedidoRef.current) {
        setOpcoes([])
        setMensagem(extrairMensagemApi(falha, 'Não foi possível buscar o produto.'))
      }
      return []
    } finally {
      if (pedido === pedidoRef.current) setCarregando(false)
    }
  }, [])

  function escolher(p: ProdutoBuscaEstoque) {
    aoSelecionar(p)
    setTermo(p.nomeVenda)
    setAberto(false)
  }

  /** Enter ou leitura do coletor: com um só resultado, já abre o produto. */
  async function aoEnviar(e: React.FormEvent) {
    e.preventDefault()
    if (valor) return
    if (debounceRef.current) clearTimeout(debounceRef.current)
    const lista = await buscar(termo)
    if (lista.length === 1) escolher(lista[0])
  }

  function aoDigitar(texto: string) {
    setTermo(texto)
    if (valor) aoSelecionar(null)
    if (debounceRef.current) clearTimeout(debounceRef.current)
    debounceRef.current = setTimeout(() => buscar(texto), DEBOUNCE_MS)
  }

  function limpar() {
    if (debounceRef.current) clearTimeout(debounceRef.current)
    void buscar('')
    setTermo('')
    aoSelecionar(null)
    setAberto(false)
  }

  return (
    <div ref={wrapRef} className="relative min-w-0 flex-1 space-y-1.5">
      <Label htmlFor="busca-produto-estoque">Produto</Label>
      <form className="relative" onSubmit={aoEnviar}>
        <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
        <input
          id="busca-produto-estoque"
          name="busca-produto-estoque"
          data-leitura-principal
          autoComplete="off"
          type="text"
          disabled={disabled}
          value={termo}
          onChange={(e) => aoDigitar(e.target.value)}
          onFocus={() => opcoes.length > 0 && setAberto(true)}
          placeholder="Nome, SKU ou código de barras"
          className={cn(classesCampo, 'h-11 pr-8 pl-8 max-sm:pr-11', disabled && 'opacity-50')}
        />
        {carregando && (
          <Loader2 className="absolute top-1/2 right-2.5 size-4 -translate-y-1/2 animate-spin text-muted-foreground" />
        )}
        {!carregando && termo && (
          <button
            type="button"
            aria-label="Limpar produto"
            className="absolute top-1/2 right-2.5 -translate-y-1/2 text-muted-foreground hover:text-foreground max-sm:right-0 max-sm:flex max-sm:items-center max-sm:justify-center"
            onClick={limpar}
          >
            <X className="size-4" />
          </button>
        )}
      </form>
      {mensagem ? <p role="status" className="text-sm">{mensagem}</p> : null}
      {aberto && opcoes.length > 0 && (
        <div className="absolute z-50 mt-1 max-h-60 w-full overflow-hidden rounded-md border bg-popover text-sm shadow-md">
          <CabecalhoOpcaoProduto />
          <ul className="max-h-52 overflow-auto py-1">
            {opcoes.map((p) => (
              <li key={p.id}>
                <button
                  type="button"
                  className="flex w-full items-baseline gap-2 px-3 py-2 text-left hover:bg-accent"
                  onClick={() => escolher(p)}
                >
                  <LinhaOpcaoProduto
                    sku={p.sku}
                    nome={p.nomeVenda}
                    termoBusca={termo}
                    complemento={
                      <span className="ml-1.5 text-xs font-normal text-muted-foreground">
                        · {p.unidade}
                      </span>
                    }
                  />
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  )
}
