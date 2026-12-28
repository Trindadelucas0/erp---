'use client'

/**
 * Busca de produto do orçamento: um campo só para nome, SKU, marca e código de barras. A regra
 * da busca e da ordem está no servidor (lib/servidor/busca-produto-venda).
 *
 * A lista mostra SKU, nome com o trecho encontrado em destaque, marca, estoque disponível e
 * preço de venda. Em cima dela, as marcas encontradas viram botões de filtro e há a opção
 * "Só com estoque". Teclado: ↑ ↓ escolhem, Enter adiciona e fecha a busca, Insert adiciona e a
 * busca continua aberta, Esc fecha.
 */
import { forwardRef, useEffect, useId, useImperativeHandle, useRef, useState } from 'react'
import { AlertTriangle, CheckCircle2, Search, X, XCircle } from 'lucide-react'
import { Label } from '@/components/ui/label'
import { cn } from '@/lib/utils'
import { destacarTrechos } from '@/lib/busca-cliente'
import { formatarEstoque } from '@/lib/orcamento-layout'
import type { SegmentoTextoBusca } from '@/lib/normalizar-busca'
import { clienteHttp } from '@/services/api'

export type ProdutoDaBusca = {
  id: string
  sku: string
  nomeVenda: string
  marca: string
  unidade: string
  estoque: number
  estoquePorGalpao?: { nome: string; quantidade: number }[]
  preco: number | null
  promocao: string
  codigoExato: boolean
}

type Resultado = { produtos: ProdutoDaBusca[]; total: number; marcas: { marca: string; total: number }[] }

export type BuscaProdutoOrcamentoRef = {
  /** Adiciona a linha marcada da lista. false = não há produto escolhido (o campo recebe o foco). */
  adicionarMarcado: () => boolean
}

type Props = {
  id: string
  name?: string
  rotulo?: string
  desabilitado?: boolean
  /** Produtos que já estão no orçamento (a linha avisa "Já no orçamento"). */
  idsNoOrcamento: string[]
  aoAdicionar: (produto: ProdutoDaBusca) => void | Promise<void>
}

const ESPERA_BUSCA_MS = 250
const LIMITE = 50
const COLUNAS = 'sm:grid-cols-[4.5rem_minmax(0,1fr)_7rem_8.5rem_6rem]'
const VAZIO: Resultado = { produtos: [], total: 0, marcas: [] }

const reais = (valor: number) => valor.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })

function Trechos({ partes }: { partes: SegmentoTextoBusca[] }) {
  return (
    <>
      {partes.map((p, i) =>
        p.destaque ? (
          <mark key={i} className="rounded-sm bg-yellow-300/70 font-semibold text-foreground dark:bg-yellow-500/40">
            {p.texto}
          </mark>
        ) : (
          <span key={i}>{p.texto}</span>
        )
      )}
    </>
  )
}

const Tecla = ({ children }: { children: string }) => (
  <kbd className="rounded border border-border bg-background px-1 font-mono text-[11px]">{children}</kbd>
)

/** Estoque escrito (não só por cor): "148 un.", "Restam 2 un." ou "Sem estoque". */
function Estoque({ produto }: { produto: ProdutoDaBusca }) {
  const unidade = `${produto.unidade.toLowerCase()}.`
  if (produto.estoque <= 0) {
    return (
      <span className="inline-flex items-center gap-1 font-medium text-destructive">
        <XCircle className="size-3.5 shrink-0" aria-hidden="true" />
        Sem estoque
      </span>
    )
  }
  if (produto.estoque < 3) {
    return (
      <span className="inline-flex items-center gap-1 font-medium text-amber-700 dark:text-amber-400">
        <AlertTriangle className="size-3.5 shrink-0" aria-hidden="true" />
        {produto.estoque === 1 ? 'Resta' : 'Restam'} {formatarEstoque(produto.estoque)} {unidade}
      </span>
    )
  }
  return (
    <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400">
      <CheckCircle2 className="size-3.5 shrink-0" aria-hidden="true" />
      {formatarEstoque(produto.estoque)} {unidade}
    </span>
  )
}

export const BuscaProdutoOrcamento = forwardRef<BuscaProdutoOrcamentoRef, Props>(function BuscaProdutoOrcamento(
  { id, name = 'busca-produto-orcamento', rotulo = 'Buscar produto por código, nome, marca ou código de barras', desabilitado = false, idsNoOrcamento, aoAdicionar },
  ref
) {
  const [busca, setBusca] = useState('')
  const [aberta, setAberta] = useState(false)
  const [marcada, setMarcada] = useState(0)
  const [marca, setMarca] = useState('')
  const [comEstoque, setComEstoque] = useState(false)
  const [resultado, setResultado] = useState<Resultado>(VAZIO)
  /** Texto da busca a que o resultado na tela responde ('' = nenhum ainda). */
  const [respondido, setRespondido] = useState('')
  const [erro, setErro] = useState('')
  const [adicionando, setAdicionando] = useState(false)
  const campoRef = useRef<HTMLInputElement>(null)
  const listaRef = useRef<HTMLUListElement>(null)
  const pedidoRef = useRef(0)
  const idLista = useId()
  const idEstoque = `${id}-so-com-estoque`

  const termo = busca.trim()
  const chave = `${termo}|${marca}|${comEstoque}`

  useEffect(() => {
    if (!termo) {
      pedidoRef.current += 1
      setResultado(VAZIO)
      setRespondido('')
      setErro('')
      return
    }
    const pedido = ++pedidoRef.current
    const espera = setTimeout(() => {
      clienteHttp
        .get<Resultado>('/produtos/busca-venda', { params: { q: termo, marca: marca || undefined, comEstoque: comEstoque || undefined, limite: LIMITE } })
        .then(({ data }) => {
          // Resposta de uma busca antiga (a pessoa continuou digitando): descarta.
          if (pedido !== pedidoRef.current) return
          const marcas = Array.isArray(data.marcas) ? data.marcas : []
          setResultado({ produtos: Array.isArray(data.produtos) ? data.produtos : [], total: Number(data.total) || 0, marcas })
          setRespondido(chave)
          setErro('')
          setMarcada(0)
          // A marca escolhida sumiu da busca nova: tira o filtro em vez de mostrar uma lista vazia.
          if (marca && !marcas.some((m) => m.marca.toLowerCase() === marca.toLowerCase())) setMarca('')
        })
        .catch(() => {
          if (pedido !== pedidoRef.current) return
          setResultado(VAZIO)
          setRespondido(chave)
          setErro('Não foi possível buscar os produtos. Tente de novo.')
        })
    }, ESPERA_BUSCA_MS)
    return () => clearTimeout(espera)
    // `chave` resume termo, marca e comEstoque.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chave])

  const buscando = termo !== '' && respondido !== chave
  const produtos = resultado.produtos
  const marcadaValida = Math.min(marcada, Math.max(0, produtos.length - 1))
  const noOrcamento = new Set(idsNoOrcamento)

  // Mantém a linha marcada à vista ao andar com as setas.
  useEffect(() => {
    if (!aberta) return
    listaRef.current?.querySelector<HTMLElement>(`[data-posicao="${marcadaValida}"]`)?.scrollIntoView?.({ block: 'nearest' })
  }, [aberta, marcadaValida])

  /**
   * Enter e clique adicionam e fecham a busca (o campo fica limpo e com o foco, pronto para a
   * próxima). Insert adiciona e mantém a lista aberta, para incluir vários da mesma busca.
   */
  async function adicionar(produto: ProdutoDaBusca, manterAberta = false) {
    if (adicionando) return
    setAdicionando(true)
    try {
      await aoAdicionar(produto)
    } finally {
      setAdicionando(false)
      campoRef.current?.focus()
      if (manterAberta) {
        // Texto selecionado: digitar já começa o próximo produto.
        campoRef.current?.select()
      } else {
        setAberta(false)
        setBusca('')
        setMarca('')
        setMarcada(0)
      }
    }
  }

  useImperativeHandle(ref, () => ({
    adicionarMarcado() {
      const alvo = !buscando ? produtos[marcadaValida] : undefined
      if (!alvo) {
        campoRef.current?.focus()
        return false
      }
      void adicionar(alvo)
      return true
    },
  }))

  function aoTeclar(evento: React.KeyboardEvent<HTMLInputElement>) {
    if (evento.key === 'ArrowDown' || evento.key === 'ArrowUp') {
      evento.preventDefault()
      if (!aberta) return setAberta(true)
      if (!produtos.length) return
      const passo = evento.key === 'ArrowDown' ? 1 : -1
      setMarcada((marcadaValida + passo + produtos.length) % produtos.length)
    } else if (evento.key === 'Enter' || evento.key === 'Insert') {
      // Nunca envia o formulário daqui. Enter adiciona e fecha; Insert adiciona e deixa aberta.
      evento.preventDefault()
      const alvo = aberta && !buscando ? produtos[marcadaValida] : undefined
      if (alvo) void adicionar(alvo, evento.key === 'Insert')
    } else if (evento.key === 'Escape' && aberta) {
      evento.preventDefault()
      evento.stopPropagation()
      setAberta(false)
    }
  }

  const mostrarLista = aberta && !desabilitado && termo !== ''
  const contador = buscando ? 'Buscando…' : resultado.total === 0 ? 'Nenhum' : resultado.total === 1 ? '1 encontrado' : `${resultado.total} encontrados`

  return (
    <div className="relative space-y-1.5">
      <Label htmlFor={id}>{rotulo}</Label>
      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
        <input
          ref={campoRef}
          id={id}
          name={name}
          type="text"
          role="combobox"
          aria-expanded={mostrarLista}
          aria-controls={idLista}
          aria-autocomplete="list"
          aria-activedescendant={mostrarLista && produtos.length ? `${idLista}-${marcadaValida}` : undefined}
          className="h-10 w-full rounded-md border border-input bg-background pl-9 pr-36 text-base max-sm:placeholder-shown:pr-3 outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/40 disabled:cursor-not-allowed disabled:opacity-60 md:text-sm"
          placeholder="Ex.: tubo sold fortlev, 36120 ou o código de barras"
          value={busca}
          autoComplete="off"
          disabled={desabilitado}
          onFocus={() => setAberta(true)}
          onClick={() => setAberta(true)}
          onBlur={() => setAberta(false)}
          onKeyDown={aoTeclar}
          onChange={(evento) => {
            setBusca(evento.target.value)
            setMarcada(0)
            setAberta(true)
          }}
        />
        <div className="absolute right-2 top-1/2 flex -translate-y-1/2 items-center gap-1">
          {mostrarLista ? (
            <span className="text-xs text-muted-foreground" aria-live="polite" data-contador-busca-produto>
              {contador}
            </span>
          ) : null}
          {busca && !desabilitado ? (
            <button
              type="button"
              name={`${name}-limpar`}
              aria-label="Limpar a busca de produto"
              className="flex size-7 items-center justify-center rounded text-muted-foreground hover:bg-accent hover:text-foreground"
              onMouseDown={(evento) => evento.preventDefault()}
              onClick={() => {
                setBusca('')
                setMarca('')
                setMarcada(0)
                campoRef.current?.focus()
              }}
            >
              <X className="size-4" aria-hidden="true" />
            </button>
          ) : null}
        </div>
      </div>

      {mostrarLista ? (
        <div
          className="absolute z-30 w-full overflow-hidden rounded-md border bg-popover text-sm shadow-md sm:min-w-[min(46rem,92vw)]"
          // O clique na lista não tira o foco do campo.
          onMouseDown={(evento) => evento.preventDefault()}
        >
          <div className="flex flex-wrap items-center gap-1.5 border-b px-3 py-2">
            {resultado.marcas.length ? <span className="text-xs text-muted-foreground">Marca:</span> : null}
            {resultado.marcas.map((m) => {
              const escolhida = marca.toLowerCase() === m.marca.toLowerCase()
              return (
                <button
                  key={m.marca}
                  type="button"
                  name={`filtrar-marca-${m.marca.toLowerCase().replace(/\s+/g, '-')}`}
                  aria-pressed={escolhida}
                  title={escolhida ? `Tirar o filtro da marca ${m.marca}` : `Mostrar só a marca ${m.marca}`}
                  className={cn(
                    'inline-flex h-7 items-center gap-1 rounded-md border px-2 text-xs',
                    escolhida ? 'border-primary bg-primary/10 font-semibold text-primary' : 'border-border hover:bg-accent'
                  )}
                  onClick={() => {
                    setMarca(escolhida ? '' : m.marca)
                    setMarcada(0)
                  }}
                >
                  {m.marca} <span className="tabular-nums text-muted-foreground">{m.total}</span>
                  {escolhida ? <X className="size-3" aria-hidden="true" /> : null}
                </button>
              )
            })}
            <label htmlFor={idEstoque} className="ml-auto inline-flex h-7 cursor-pointer items-center gap-1.5 text-xs">
              <input
                id={idEstoque}
                name={`${name}-so-com-estoque`}
                type="checkbox"
                className="size-4"
                checked={comEstoque}
                // Marca sem tirar o foco do campo de busca.
                onMouseDown={(evento) => evento.preventDefault()}
                onChange={(evento) => {
                  setComEstoque(evento.target.checked)
                  setMarcada(0)
                }}
              />
              Só com estoque
            </label>
          </div>

          <div className={cn('hidden gap-3 border-b bg-muted/50 px-3 py-1 text-xs text-muted-foreground sm:grid', COLUNAS)} aria-hidden="true">
            <span>SKU</span>
            <span>Produto</span>
            <span>Marca</span>
            <span>Estoque</span>
            <span className="text-right">Preço</span>
          </div>

          <ul ref={listaRef} id={idLista} role="listbox" aria-label="Produtos encontrados" className="max-h-80 overflow-auto">
            {erro ? (
              <li className="px-3 py-3 text-destructive" role="alert">
                {erro}
              </li>
            ) : buscando && !produtos.length ? (
              <li className="px-3 py-3 text-muted-foreground">Buscando produtos…</li>
            ) : produtos.length === 0 ? (
              <li className="px-3 py-3 text-muted-foreground">
                Nenhum produto com esse nome, código, marca ou código de barras.
                {marca || comEstoque ? ' Tire o filtro de marca ou de estoque para ver mais.' : ' Confira o que foi digitado.'}
              </li>
            ) : (
              produtos.map((produto, posicao) => {
                const naMira = posicao === marcadaValida
                const repetido = noOrcamento.has(produto.id)
                return (
                  <li key={produto.id} role="presentation">
                    <button
                      type="button"
                      role="option"
                      id={`${idLista}-${posicao}`}
                      data-posicao={posicao}
                      aria-selected={naMira}
                      name={`adicionar-produto-${produto.sku || produto.id}`}
                      disabled={adicionando}
                      className={cn(
                        // No celular: nome na linha de cima; SKU, marca, estoque e preço na de baixo.
                        'flex w-full flex-wrap items-center gap-x-3 gap-y-1 border-b border-border/60 px-3 py-2 text-left disabled:opacity-60 sm:grid sm:gap-3',
                        COLUNAS,
                        naMira ? 'bg-accent' : 'hover:bg-accent/60'
                      )}
                      onMouseEnter={() => setMarcada(posicao)}
                      onClick={() => void adicionar(produto)}
                    >
                      <span className="font-mono text-xs tabular-nums text-muted-foreground">
                        <Trechos partes={destacarTrechos(produto.sku || '—', busca)} />
                      </span>
                      <span className="min-w-0 max-sm:order-first max-sm:basis-full">
                        <span className="block sm:truncate">
                          <Trechos partes={destacarTrechos(produto.nomeVenda, busca)} />
                        </span>
                        {produto.codigoExato || repetido ? (
                          <span className="flex flex-wrap gap-x-2 text-xs font-medium">
                            {produto.codigoExato ? <span className="text-emerald-700 dark:text-emerald-400">Código exato</span> : null}
                            {repetido ? <span className="text-amber-700 dark:text-amber-400">Já no orçamento</span> : null}
                          </span>
                        ) : null}
                      </span>
                      <span className="truncate text-xs max-sm:max-w-28">{produto.marca ? <Trechos partes={destacarTrechos(produto.marca, busca)} /> : '—'}</span>
                      <span className="text-xs">
                        <Estoque produto={produto} />
                        {(produto.estoquePorGalpao?.length ?? 0) > 1 && (
                          <span className="block text-[11px] text-muted-foreground">
                            {produto.estoquePorGalpao!.map((g) => `${g.nome}: ${formatarEstoque(g.quantidade)}`).join(' · ')}
                          </span>
                        )}
                      </span>
                      <span className="text-right text-xs tabular-nums max-sm:ml-auto max-sm:text-sm max-sm:font-semibold">
                        {produto.preco != null ? reais(produto.preco) : <span className="text-muted-foreground">Sem preço</span>}
                        {produto.promocao ? (
                          <span className="block font-medium text-emerald-700 dark:text-emerald-400" title={`Promoção: ${produto.promocao}`}>
                            Promoção
                          </span>
                        ) : null}
                      </span>
                    </button>
                  </li>
                )
              })
            )}
          </ul>

          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-t bg-muted/50 px-3 py-1.5 text-xs text-muted-foreground">
            <span className="max-sm:hidden">
              <Tecla>↑</Tecla> <Tecla>↓</Tecla> escolher · <Tecla>Enter</Tecla> adicionar e fechar · <Tecla>Insert</Tecla> adicionar e continuar · <Tecla>Esc</Tecla> fechar
            </span>
            {!buscando && resultado.total > produtos.length ? (
              <span>
                Mostrando {produtos.length} de {resultado.total}. Continue digitando para reduzir.
              </span>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  )
})
