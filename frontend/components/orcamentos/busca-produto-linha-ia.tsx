'use client'

/**
 * Busca de produto de uma linha da revisão do pedido lido pela IA.
 *
 * Sem nada digitado mostra as sugestões da IA; ao digitar, procura no cadastro inteiro com a mesma
 * regra da busca do orçamento (GET /produtos/busca-venda: nome, SKU, marca ou código de barras).
 * A lista fica dentro da linha (não flutua), para não ser cortada pela rolagem da janela.
 * Teclado: ↑ ↓ escolhem, Enter confirma, Esc fecha.
 */
import { useEffect, useRef, useState } from 'react'
import { Search } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { formatarEstoque } from '@/lib/orcamento-layout'
import { clienteHttp } from '@/services/api'

export type ProdutoDaLinhaIa = { id: string; sku: string; nome: string; marca: string; unidade: string; precoVenda: number }

type Opcao = ProdutoDaLinhaIa & { estoque: number | null }

type ProdutoBusca = { id: string; sku: string; nomeVenda: string; marca: string; unidade: string; estoque: number; preco: number | null }

const ESPERA_BUSCA_MS = 250
const LIMITE = 30

export const reais = (valor: number) => valor.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })

export function BuscaProdutoLinhaIa({
  idBase,
  textoCliente,
  sugeridos,
  aoEscolher,
  aoFechar,
}: {
  /** Prefixo estável dos ids e names (ex.: "ia-busca-3"). */
  idBase: string
  textoCliente: string
  sugeridos: ProdutoDaLinhaIa[]
  aoEscolher: (produto: ProdutoDaLinhaIa) => void
  aoFechar: () => void
}) {
  const [busca, setBusca] = useState('')
  const [achados, setAchados] = useState<Opcao[]>([])
  const [total, setTotal] = useState(0)
  /** Texto a que `achados` responde ('' = nenhum ainda). */
  const [respondido, setRespondido] = useState('')
  const [erro, setErro] = useState('')
  const [marcada, setMarcada] = useState(0)
  const campoRef = useRef<HTMLInputElement>(null)
  const listaRef = useRef<HTMLUListElement>(null)
  const pedidoRef = useRef(0)

  const termo = busca.trim()

  useEffect(() => {
    campoRef.current?.focus()
  }, [])

  useEffect(() => {
    if (!termo) {
      pedidoRef.current += 1
      setAchados([])
      setTotal(0)
      setRespondido('')
      setErro('')
      return
    }
    const pedido = ++pedidoRef.current
    const espera = setTimeout(() => {
      clienteHttp
        .get<{ produtos?: ProdutoBusca[]; total?: number }>('/produtos/busca-venda', { params: { q: termo, limite: LIMITE } })
        .then(({ data }) => {
          // Resposta de uma busca antiga (a pessoa continuou digitando): descarta.
          if (pedido !== pedidoRef.current) return
          const produtos = Array.isArray(data.produtos) ? data.produtos : []
          setAchados(
            produtos.map((p) => ({ id: p.id, sku: p.sku, nome: p.nomeVenda, marca: p.marca, unidade: p.unidade, precoVenda: p.preco ?? 0, estoque: p.estoque }))
          )
          setTotal(Number(data.total) || produtos.length)
          setRespondido(termo)
          setErro('')
          setMarcada(0)
        })
        .catch(() => {
          if (pedido !== pedidoRef.current) return
          setAchados([])
          setTotal(0)
          setRespondido(termo)
          setErro('Não foi possível buscar os produtos. Tente de novo.')
        })
    }, ESPERA_BUSCA_MS)
    return () => clearTimeout(espera)
  }, [termo])

  const buscando = termo !== '' && respondido !== termo
  const opcoes: Opcao[] = termo ? achados : sugeridos.map((p) => ({ ...p, estoque: null }))
  const marcadaValida = Math.min(marcada, Math.max(0, opcoes.length - 1))

  useEffect(() => {
    listaRef.current?.querySelector<HTMLElement>(`[data-posicao="${marcadaValida}"]`)?.scrollIntoView?.({ block: 'nearest' })
  }, [marcadaValida])

  function escolher(o: Opcao) {
    aoEscolher({ id: o.id, sku: o.sku, nome: o.nome, marca: o.marca, unidade: o.unidade, precoVenda: o.precoVenda })
  }

  function aoTeclar(evento: React.KeyboardEvent<HTMLInputElement>) {
    if (evento.key === 'ArrowDown' || evento.key === 'ArrowUp') {
      evento.preventDefault()
      if (!opcoes.length) return
      const passo = evento.key === 'ArrowDown' ? 1 : -1
      setMarcada((marcadaValida + passo + opcoes.length) % opcoes.length)
    } else if (evento.key === 'Enter') {
      evento.preventDefault()
      const alvo = !buscando ? opcoes[marcadaValida] : undefined
      if (alvo) escolher(alvo)
    }
    // Esc: a janela trata (fecha esta busca antes de fechar a janela).
  }

  const titulo = termo
    ? buscando
      ? 'Buscando no cadastro…'
      : total === 0
        ? 'Nenhum produto encontrado'
        : total > opcoes.length
          ? `Mostrando ${opcoes.length} de ${total} do cadastro. Continue digitando para reduzir.`
          : `${total} ${total === 1 ? 'produto encontrado' : 'produtos encontrados'} no cadastro`
    : opcoes.length
      ? 'Sugestões da IA. Digite para procurar no cadastro inteiro.'
      : 'A IA não sugeriu produto. Digite para procurar no cadastro.'

  return (
    <div className="space-y-1.5" data-busca-produto-ia>
      <label htmlFor={`${idBase}-campo`} className="sr-only">
        Buscar produto para “{textoCliente}” por código, nome, marca ou código de barras
      </label>
      <div className="flex items-center gap-2">
        <div className="relative min-w-0 flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          <input
            ref={campoRef}
            id={`${idBase}-campo`}
            name={`${idBase}-campo`}
            type="text"
            role="combobox"
            aria-expanded
            aria-controls={`${idBase}-lista`}
            aria-autocomplete="list"
            aria-activedescendant={opcoes.length ? `${idBase}-opcao-${marcadaValida}` : undefined}
            autoComplete="off"
            placeholder="Código, nome, marca ou código de barras"
            value={busca}
            onKeyDown={aoTeclar}
            onChange={(evento) => {
              setBusca(evento.target.value)
              setMarcada(0)
            }}
            className="h-10 w-full rounded-md border border-input bg-background pl-9 pr-3 text-base outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/40 md:text-sm"
          />
        </div>
        <Button type="button" variant="outline" name={`${idBase}-fechar`} onClick={aoFechar}>
          Fechar busca
        </Button>
      </div>

      <div className="overflow-hidden rounded-md border border-border bg-popover text-sm">
        <p className="border-b border-border bg-muted/50 px-3 py-1.5 text-xs text-muted-foreground" aria-live="polite">
          {titulo}
        </p>
        <ul ref={listaRef} id={`${idBase}-lista`} role="listbox" aria-label="Produtos para escolher" className="max-h-64 overflow-auto">
          {erro ? (
            <li className="px-3 py-3 text-destructive" role="alert">
              {erro}
            </li>
          ) : !buscando && termo && opcoes.length === 0 ? (
            <li className="px-3 py-3 text-muted-foreground">Nenhum produto com esse nome, código, marca ou código de barras. Confira o que foi digitado.</li>
          ) : (
            opcoes.map((o, posicao) => {
              const naMira = posicao === marcadaValida
              return (
                <li key={o.id} role="presentation">
                  <button
                    type="button"
                    role="option"
                    id={`${idBase}-opcao-${posicao}`}
                    data-posicao={posicao}
                    aria-selected={naMira}
                    name={`${idBase}-escolher-${o.sku || o.id}`}
                    // O clique não tira o foco do campo de busca.
                    onMouseDown={(evento) => evento.preventDefault()}
                    onMouseEnter={() => setMarcada(posicao)}
                    onClick={() => escolher(o)}
                    className={cn(
                      'flex w-full items-center justify-between gap-3 border-b border-border/60 px-3 py-2 text-left',
                      naMira ? 'bg-accent' : 'hover:bg-accent/60'
                    )}
                  >
                    <span className="min-w-0">
                      <span className="font-mono text-xs tabular-nums text-muted-foreground">{o.sku || '—'}</span>{' '}
                      <span>{o.nome}</span>
                      {o.marca ? <span className="text-muted-foreground"> ({o.marca})</span> : null}
                    </span>
                    <span className="shrink-0 text-right text-xs tabular-nums">
                      <span className="block">
                        {o.unidade} · {o.precoVenda > 0 ? reais(o.precoVenda) : 'Sem preço'}
                      </span>
                      {o.estoque != null ? (
                        <span className={cn('block', o.estoque > 0 ? 'text-muted-foreground' : 'font-medium text-destructive')}>
                          {o.estoque > 0 ? `Estoque: ${formatarEstoque(o.estoque)}` : 'Sem estoque'}
                        </span>
                      ) : null}
                    </span>
                  </button>
                </li>
              )
            })
          )}
        </ul>
        <p className="border-t border-border bg-muted/50 px-3 py-1.5 text-xs text-muted-foreground">↑ ↓ escolher · Enter confirmar · Esc fechar a busca</p>
      </div>
    </div>
  )
}
