'use client'

/**
 * Itens do pedido de compra: busca de produto (↑ ↓ escolhem, Enter inclui) e tabela com
 * quantidade, preço e desconto editados direto na linha. Desconto em R$, outras despesas e
 * entrega do item ficam em "Detalhes", que abre só quando precisa.
 */
import { Fragment, useEffect, useId, useRef, useState } from 'react'
import { History, Search, Trash2 } from 'lucide-react'
import { CampoNumeroCompra } from '@/components/pedidos-compra/campo-numero-compra'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Label } from '@/components/ui/label'
import { classesCampoBase, classesCampoCompacto } from '@/components/ui/classes-campo'
import { cn } from '@/lib/utils'
import { formatarDataBr } from '@/lib/prazos-pagamento'
import { calcularTotalItem, formatarMoeda, parseNum, type ItemPedido, type ProdutoOpcao } from '@/lib/pedido-compra-shared'
import { fatorDaLinha } from '@/lib/embalagem-compra'
import {
  calcularPrecoUnitarioPreview,
  calcularQtdTotalUnVenda,
  obterVinculoFornecedor,
  resolverCodigoOriginal,
  sugerirQuantidadeMultiplo,
} from '@/lib/preencher-item-pedido-compra'

type Props = {
  fornecedorPessoaId: string
  itens: ItemPedido[]
  /** Descrição gravada no pedido (pedido antigo da sugestão de compras está em unidades, não em caixas). */
  descricaoPedido?: string
  /** Produtos já carregados (vínculo com o fornecedor, embalagem). */
  produtos: ProdutoOpcao[]
  produtosBusca: ProdutoOpcao[]
  carregandoBusca: boolean
  /** Estoque disponível por produto (sem a chave = ainda não consultado). */
  estoques: Record<string, number>
  somenteLeitura: boolean
  /** Texto que explica por que ainda não dá para incluir itens ('' = liberado). */
  motivoBloqueio: string
  aoBuscar: (termo: string) => void | Promise<void>
  /** Inclui o produto no pedido; devolve a mensagem para mostrar ('' = nada a dizer). */
  aoIncluir: (produto: ProdutoOpcao) => Promise<string>
  aoMudarItem: (indice: number, mudanca: Partial<ItemPedido>) => void
  aoRemover: (indices: number[]) => void
  aoAbrirHistorico: (produtoId: string) => void
  aoIrParaFornecedor: () => void
}

const numero = (v: number) => v.toLocaleString('pt-BR', { maximumFractionDigits: 3 })
const preco4 = (v: number) => v.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 4 })
const ESPERA_BUSCA_MS = 250

function PontoEstoque({ estoque, unidade }: { estoque: number | undefined; unidade: string }) {
  if (estoque === undefined) {
    return <span className="text-muted-foreground" title="Estoque ainda não consultado">—</span>
  }
  const semEstoque = estoque <= 0
  const texto = semEstoque ? 'Sem estoque' : 'Em estoque'
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap tabular-nums" title={`${texto}: ${numero(estoque)} ${unidade}`}>
      <span aria-hidden="true" className={cn('size-2.5 shrink-0 rounded-full', semEstoque ? 'bg-destructive' : 'bg-emerald-500')} />
      {numero(estoque)} {unidade.toLowerCase()}
      <span className="sr-only">({texto})</span>
    </span>
  )
}

export function ItensPedidoCompra({
  fornecedorPessoaId,
  itens,
  descricaoPedido,
  produtos,
  produtosBusca,
  carregandoBusca,
  estoques,
  somenteLeitura,
  motivoBloqueio,
  aoBuscar,
  aoIncluir,
  aoMudarItem,
  aoRemover,
  aoAbrirHistorico,
  aoIrParaFornecedor,
}: Props) {
  const [busca, setBusca] = useState('')
  const [aberta, setAberta] = useState(false)
  const [marcada, setMarcada] = useState(0)
  const [incluindo, setIncluindo] = useState(false)
  /** Termo cuja lista de resultados já chegou do servidor. */
  const [termoPronto, setTermoPronto] = useState('')
  const [enterPendente, setEnterPendente] = useState(false)
  const [aviso, setAviso] = useState('')
  const [detalhesAbertos, setDetalhesAbertos] = useState<number[]>([])
  const [selecionados, setSelecionados] = useState<number[]>([])
  const campoRef = useRef<HTMLInputElement>(null)
  const aoBuscarRef = useRef(aoBuscar)
  aoBuscarRef.current = aoBuscar
  const idLista = useId()

  const bloqueado = somenteLeitura || motivoBloqueio !== ''
  const termo = busca.trim()

  useEffect(() => {
    if (!termo) return
    let valido = true
    const espera = setTimeout(async () => {
      await aoBuscarRef.current(termo)
      if (valido) setTermoPronto(termo)
    }, ESPERA_BUSCA_MS)
    return () => {
      valido = false
      clearTimeout(espera)
    }
  }, [termo])

  // Enter dado antes de a busca responder (leitor de código de barras): inclui quando a lista deste termo chega.
  const listaPronta = termo !== '' && termoPronto === termo
  useEffect(() => {
    if (!enterPendente || !listaPronta) return
    setEnterPendente(false)
    const alvo = produtosBusca[0]
    if (alvo) void incluirRef.current(alvo)
  }, [enterPendente, listaPronta, produtosBusca])

  // Marcados e detalhes abertos são guardados pela posição: quando as linhas mudam de lugar por fora
  // (limpar, trazer de outro pedido), as marcas são desfeitas. Produto novo no fim não mexe nas posições.
  const ordemDosProdutos = itens.map((i) => i.produtoId).join('|')
  const ordemAnteriorRef = useRef(ordemDosProdutos)
  const mudancaPropriaRef = useRef(false)
  useEffect(() => {
    const anterior = ordemAnteriorRef.current
    ordemAnteriorRef.current = ordemDosProdutos
    if (mudancaPropriaRef.current) {
      mudancaPropriaRef.current = false
      return
    }
    if (ordemDosProdutos === anterior || ordemDosProdutos.startsWith(`${anterior}|`) || anterior === '') return
    setSelecionados([])
    setDetalhesAbertos([])
  }, [ordemDosProdutos])

  // F2 volta para a busca de produto de qualquer lugar da tela.
  useEffect(() => {
    if (bloqueado) return
    function aoTeclar(evento: KeyboardEvent) {
      if (evento.key !== 'F2') return
      evento.preventDefault()
      campoRef.current?.focus()
      campoRef.current?.select()
    }
    document.addEventListener('keydown', aoTeclar)
    return () => document.removeEventListener('keydown', aoTeclar)
  }, [bloqueado])

  // Enquanto a lista do termo digitado não chega, nada é mostrado (a lista antiga é de outro termo).
  const resultados = listaPronta ? produtosBusca : []
  const marcadaValida = Math.min(marcada, Math.max(0, resultados.length - 1))
  const idsNoPedido = new Set(itens.map((i) => i.produtoId))
  const mostrarLista = aberta && !bloqueado && termo !== ''

  async function incluir(produto: ProdutoOpcao) {
    if (incluindo || produto.bloqueadoCompra) return
    setIncluindo(true)
    try {
      setAviso(await aoIncluir(produto))
    } finally {
      setIncluindo(false)
    }
  }

  const incluirRef = useRef(incluir)
  incluirRef.current = incluir

  function aoTeclarBusca(evento: React.KeyboardEvent<HTMLInputElement>) {
    if (evento.key === 'ArrowDown' || evento.key === 'ArrowUp') {
      evento.preventDefault()
      if (!aberta) return setAberta(true)
      if (!resultados.length) return
      const passo = evento.key === 'ArrowDown' ? 1 : -1
      setMarcada((marcadaValida + passo + resultados.length) % resultados.length)
    } else if (evento.key === 'Enter') {
      evento.preventDefault()
      if (!termo) return
      if (!listaPronta) return setEnterPendente(true)
      const alvo = aberta ? resultados[marcadaValida] : undefined
      if (alvo) void incluir(alvo)
    } else if (evento.key === 'Escape' && aberta) {
      evento.preventDefault()
      setAberta(false)
    }
  }

  function removerMarcados() {
    mudancaPropriaRef.current = true
    aoRemover(selecionados)
    setSelecionados([])
    setDetalhesAbertos([])
  }

  function removerUm(indice: number) {
    mudancaPropriaRef.current = true
    aoRemover([indice])
    // Os índices depois do removido andam uma posição.
    const ajustar = (lista: number[]) => lista.filter((i) => i !== indice).map((i) => (i > indice ? i - 1 : i))
    setSelecionados(ajustar)
    setDetalhesAbertos(ajustar)
  }

  const linhas = itens.map((item, indice) => ({ item, indice })).filter((l) => !!l.item.produtoId)
  const todosMarcados = linhas.length > 0 && linhas.every((l) => selecionados.includes(l.indice))
  const unidadesDeVenda = linhas.reduce((soma, { item }) => {
    const produto = produtos.find((p) => p.id === item.produtoId)
    return soma + calcularQtdTotalUnVenda(parseNum(item.quantidade), fatorDaLinha(item, produto, fornecedorPessoaId, descricaoPedido))
  }, 0)

  return (
    <div className="min-w-0 space-y-3">
      {motivoBloqueio && !somenteLeitura ? (
        <div id="itens-aguardando-fornecedor" role="status" className="flex flex-wrap items-center gap-3 rounded-md border border-amber-500/50 bg-amber-500/10 px-3 py-2 text-sm print:hidden">
          <span className="min-w-0 flex-1 max-sm:basis-full">{motivoBloqueio}</span>
          <Button type="button" size="sm" variant="outline" name="ir-para-fornecedor" onClick={aoIrParaFornecedor}>
            Escolher o fornecedor
          </Button>
        </div>
      ) : null}

      {!somenteLeitura ? (
        <div className="relative space-y-1.5">
          <Label htmlFor="busca-produto-pedido">Buscar produto por código, nome, marca ou código de barras</Label>
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
            <input
              ref={campoRef}
              id="busca-produto-pedido"
              name="busca-produto-pedido"
              type="text"
              role="combobox"
              aria-expanded={mostrarLista}
              aria-controls={idLista}
              aria-autocomplete="list"
              aria-activedescendant={mostrarLista && resultados.length ? `${idLista}-${marcadaValida}` : undefined}
              autoComplete="off"
              className="h-11 w-full rounded-md border border-input bg-background pl-9 pr-3 text-base outline-none focus-visible:border-primary focus-visible:ring-2 focus-visible:ring-primary/20 disabled:cursor-not-allowed disabled:opacity-60 md:text-sm"
              placeholder="Ex.: cimento cp ii, 36120 ou o código de barras"
              value={busca}
              disabled={bloqueado}
              onFocus={() => setAberta(true)}
              onClick={() => setAberta(true)}
              onBlur={() => setAberta(false)}
              onKeyDown={aoTeclarBusca}
              onChange={(evento) => {
                setBusca(evento.target.value)
                setEnterPendente(false)
                setMarcada(0)
                setAberta(true)
              }}
            />
          </div>
          <p className="text-xs text-muted-foreground">↑ ↓ escolhem · Enter inclui · F2 volta para a busca</p>
          {mostrarLista ? (
            <ul
              id={idLista}
              role="listbox"
              aria-label="Produtos encontrados"
              className="absolute left-0 right-0 top-[4.4rem] z-30 max-h-80 overflow-y-auto rounded-md border border-border bg-popover shadow-lg"
              // O clique na lista não pode tirar o foco do campo (fecharia a lista antes do clique).
              onMouseDown={(evento) => evento.preventDefault()}
            >
              {!listaPronta || (carregandoBusca && resultados.length === 0) ? (
                <li className="px-3 py-2 text-sm text-muted-foreground">Buscando…</li>
              ) : resultados.length === 0 ? (
                <li className="px-3 py-2 text-sm text-muted-foreground">Nenhum produto encontrado. Confira o que foi digitado.</li>
              ) : (
                resultados.map((produto, posicao) => {
                  const vinculo = obterVinculoFornecedor(produto, fornecedorPessoaId)
                  const codigo = resolverCodigoOriginal(vinculo)
                  const noPedido = idsNoPedido.has(produto.id)
                  return (
                    <li key={produto.id} id={`${idLista}-${posicao}`} role="option" aria-selected={posicao === marcadaValida} aria-disabled={produto.bloqueadoCompra}>
                      <button
                        type="button"
                        tabIndex={-1}
                        disabled={produto.bloqueadoCompra || incluindo}
                        className={cn(
                          'flex w-full items-center gap-3 px-3 py-2 text-left text-sm disabled:cursor-not-allowed disabled:opacity-60',
                          posicao === marcadaValida ? 'bg-accent' : 'hover:bg-accent/60'
                        )}
                        onMouseEnter={() => setMarcada(posicao)}
                        onClick={() => void incluir(produto)}
                      >
                        <span className="w-20 shrink-0 font-mono text-xs text-muted-foreground">{produto.sku || '—'}</span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate font-medium">{produto.nomeVenda}</span>
                          <span className="block truncate text-xs text-muted-foreground">
                            {[produto.marca, codigo ? `Cód. do fornecedor ${codigo}` : vinculo ? '' : 'Sem vínculo com este fornecedor'].filter(Boolean).join(' · ')}
                          </span>
                        </span>
                        {produto.bloqueadoCompra ? (
                          <span className="shrink-0 text-xs font-medium text-destructive">Bloqueado para compra</span>
                        ) : noPedido ? (
                          <span className="shrink-0 text-xs font-medium text-amber-700 dark:text-amber-400">Já no pedido</span>
                        ) : null}
                      </button>
                    </li>
                  )
                })
              )}
            </ul>
          ) : null}
        </div>
      ) : null}

      {aviso ? (
        <p id="aviso-itens-pedido" role="status" className="rounded-md bg-amber-500/10 px-3 py-2 text-sm text-amber-800 dark:text-amber-300">
          {aviso}
        </p>
      ) : null}

      {linhas.length === 0 ? (
        <p className="rounded-md border border-dashed border-border px-3 py-6 text-center text-sm text-muted-foreground">
          {somenteLeitura ? 'Este pedido não tem itens.' : motivoBloqueio ? 'Os itens aparecem aqui depois que o fornecedor é escolhido.' : 'Nenhum item ainda. Busque o primeiro produto no campo acima.'}
        </p>
      ) : (
        <>
          <p className="text-xs text-muted-foreground" id="resumo-itens-pedido">
            {linhas.length} {linhas.length === 1 ? 'item' : 'itens'} · {numero(unidadesDeVenda)} {unidadesDeVenda === 1 ? 'unidade' : 'unidades'} de venda
          </p>
          <table className="w-full table-fixed text-sm">
            <thead>
              <tr className="border-b border-border text-left text-xs text-muted-foreground">
                {!somenteLeitura ? (
                  <th className="w-8 px-1 py-2 font-medium">
                    <Checkbox
                      aria-label="Marcar todos os itens"
                      checked={todosMarcados}
                      onCheckedChange={(valor) => setSelecionados(valor === true ? linhas.map((l) => l.indice) : [])}
                    />
                  </th>
                ) : null}
                <th className="px-2 py-2 font-medium">Produto</th>
                <th className="w-24 px-2 py-2 font-medium">Estoque</th>
                <th className="w-32 px-2 py-2 font-medium">Quantidade</th>
                <th className="w-36 px-2 py-2 text-right font-medium">Preço de compra</th>
                <th className="w-20 px-2 py-2 text-right font-medium">Desc. %</th>
                <th className="w-28 px-2 py-2 text-right font-medium">Total</th>
                <th className={cn('px-1 py-2', somenteLeitura ? 'w-12' : 'w-24')}>
                  <span className="sr-only">Ações</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {linhas.map(({ item, indice }, posicao) => {
                const linha = posicao + 1
                const produto = produtos.find((p) => p.id === item.produtoId)
                const vinculo = produto ? obterVinculoFornecedor(produto, fornecedorPessoaId) : undefined
                const fator = fatorDaLinha(item, produto, fornecedorPessoaId, descricaoPedido)
                const quantidade = parseNum(item.quantidade)
                const precoPorUn = calcularPrecoUnitarioPreview(parseNum(item.precoUnitario), fator)
                const multiplo = sugerirQuantidadeMultiplo(quantidade, vinculo?.multiploEntrada)
                const { bruto, liquido } = calcularTotalItem(item)
                const nome = item.produtoNome || produto?.nomeVenda || 'Produto'
                const codigo = resolverCodigoOriginal(vinculo) || item.codigoOriginal
                const aberto = detalhesAbertos.includes(indice)
                const temDetalhe = parseNum(item.valorDesconto) > 0 || parseNum(item.outrasDespesas) > 0
                const origem = item.origemPreco === 'historico' ? 'preço da última compra' : item.origemPreco === 'estoque' ? 'preço do custo em estoque' : ''
                return (
                  <Fragment key={item.id ?? `${item.produtoId}-${indice}`}>
                    <tr className={cn('border-b border-border align-top', aberto && 'border-b-0', selecionados.includes(indice) && 'bg-primary/5')}>
                      {!somenteLeitura ? (
                        <td className="px-1 py-2.5">
                          <Checkbox
                            aria-label={`Marcar ${nome}`}
                            checked={selecionados.includes(indice)}
                            onCheckedChange={(valor) => setSelecionados((atual) => (valor === true ? [...new Set([...atual, indice])] : atual.filter((i) => i !== indice)))}
                          />
                        </td>
                      ) : null}
                      <td className="px-2 py-2">
                        <p className="break-words font-medium">{nome}</p>
                        <p className="break-words text-xs text-muted-foreground">
                          {[item.produtoSku ? `SKU ${item.produtoSku}` : '', item.produtoMarca || produto?.marca, codigo ? `Cód. do fornecedor ${codigo}` : '', fator > 1 ? `embalagem com ${numero(fator)}` : '']
                            .filter(Boolean)
                            .join(' · ')}
                        </p>
                        <button
                          type="button"
                          name={`detalhes-item-${linha}`}
                          aria-expanded={aberto}
                          aria-controls={`detalhes-do-item-${linha}`}
                          className="mt-0.5 text-xs font-medium text-primary hover:underline print:hidden"
                          onClick={() => setDetalhesAbertos((atual) => (aberto ? atual.filter((i) => i !== indice) : [...atual, indice]))}
                        >
                          {aberto ? 'Fechar detalhes' : temDetalhe ? 'Detalhes (preenchidos)' : 'Detalhes'}
                        </button>
                      </td>
                      <td className="px-2 py-2.5">
                        <PontoEstoque estoque={estoques[item.produtoId]} unidade={produto?.unidade || item.unidade || 'un'} />
                      </td>
                      <td className="px-2 py-2">
                        {somenteLeitura ? (
                          <span className="tabular-nums">
                            {numero(quantidade)} {item.unidade?.toLowerCase()}
                          </span>
                        ) : (
                          <div className="flex items-center gap-1">
                            <CampoNumeroCompra
                              id={`quantidade-item-${linha}`}
                              name={`quantidade-item-${linha}`}
                              aria-label={`Quantidade de ${nome}`}
                              aria-invalid={!(quantidade > 0)}
                              className={cn(classesCampoCompacto, 'h-9 w-20 shrink-0 text-right tabular-nums')}
                              valor={item.quantidade}
                              aoMudar={(valor) => aoMudarItem(indice, { quantidade: valor })}
                              onKeyDown={(evento) => {
                                // ↑ ↓ vão para a quantidade do item de cima/baixo (como numa planilha).
                                if (evento.key !== 'ArrowDown' && evento.key !== 'ArrowUp') return
                                const destino = document.getElementById(`quantidade-item-${linha + (evento.key === 'ArrowDown' ? 1 : -1)}`)
                                if (!(destino instanceof HTMLInputElement)) return
                                evento.preventDefault()
                                destino.focus()
                              }}
                            />
                            <span className="truncate text-xs text-muted-foreground">{item.unidade?.toLowerCase()}</span>
                          </div>
                        )}
                        {fator > 1 ? (
                          <p className="mt-0.5 text-xs text-muted-foreground">
                            = {numero(calcularQtdTotalUnVenda(quantidade, fator))} {produto?.unidade?.toLowerCase() ?? 'un'}
                          </p>
                        ) : null}
                        {!(quantidade > 0) && !somenteLeitura ? <p className="mt-0.5 text-xs text-destructive">Informe a quantidade.</p> : null}
                        {multiplo && !somenteLeitura ? (
                          <p className="mt-0.5 text-xs text-amber-700 dark:text-amber-400">
                            Múltiplo de compra: {numero(multiplo.multiplo)}.{' '}
                            <button
                              type="button"
                              name={`ajustar-multiplo-item-${linha}`}
                              className="font-semibold underline"
                              onClick={() => aoMudarItem(indice, { quantidade: String(multiplo.quantidadeSugerida) })}
                            >
                              Ajustar para {numero(multiplo.quantidadeSugerida)}
                            </button>
                          </p>
                        ) : null}
                      </td>
                      <td className="px-2 py-2 text-right">
                        {somenteLeitura ? (
                          <span className="tabular-nums">{formatarMoeda(parseNum(item.precoUnitario))}</span>
                        ) : (
                          <CampoNumeroCompra
                            id={`preco-item-${linha}`}
                              dinheiro
                            name={`preco-item-${linha}`}
                            aria-label={`Preço de compra de ${nome}${fator > 1 ? ' (por embalagem)' : ''}`}
                            aria-invalid={!(parseNum(item.precoUnitario) > 0)}
                            className={cn(classesCampoCompacto, 'ml-auto h-9 w-28 text-right tabular-nums')}
                            valor={item.precoUnitario}
                            aoMudar={(valor) => aoMudarItem(indice, { precoUnitario: valor, origemPreco: '' })}
                          />
                        )}
                        {precoPorUn != null ? <p className="mt-0.5 text-xs text-muted-foreground">{preco4(precoPorUn)} por {produto?.unidade?.toLowerCase() ?? 'un'}</p> : null}
                        {origem && !somenteLeitura ? <p className="mt-0.5 text-xs text-muted-foreground">{origem}</p> : null}
                        {!(parseNum(item.precoUnitario) > 0) && !somenteLeitura ? <p className="mt-0.5 text-xs text-destructive">Informe o preço.</p> : null}
                      </td>
                      <td className="px-2 py-2 text-right">
                        {somenteLeitura ? (
                          <span className="tabular-nums">{parseNum(item.percentualDesconto) > 0 ? `${numero(parseNum(item.percentualDesconto))}%` : '—'}</span>
                        ) : (
                          <CampoNumeroCompra
                            id={`desconto-item-${linha}`}
                            name={`desconto-item-${linha}`}
                            aria-label={`Desconto em % de ${nome}`}
                            placeholder="0"
                            className={cn(classesCampoCompacto, 'ml-auto h-9 w-16 text-right tabular-nums')}
                            valor={item.percentualDesconto}
                            aoMudar={(valor) => aoMudarItem(indice, { percentualDesconto: String(Math.min(100, parseNum(valor))) })}
                          />
                        )}
                      </td>
                      <td className="px-2 py-2.5 text-right">
                        <p className="font-semibold tabular-nums">{formatarMoeda(liquido)}</p>
                        {Math.abs(liquido - bruto) > 0.004 ? <p className="text-xs text-muted-foreground tabular-nums line-through">{formatarMoeda(bruto)}</p> : null}
                      </td>
                      <td className="px-1 py-2">
                        <div className="flex justify-end gap-1 print:hidden">
                          <Button
                            type="button"
                            variant="outline"
                            name={`historico-item-${linha}`}
                            className="size-9 p-0"
                            title="Histórico de compras e custo"
                            aria-label={`Histórico de compras de ${nome}`}
                            onClick={() => aoAbrirHistorico(item.produtoId)}
                          >
                            <History className="size-4" aria-hidden="true" />
                          </Button>
                          {!somenteLeitura ? (
                            <Button
                              type="button"
                              variant="outline"
                              name={`remover-item-${linha}`}
                              className="size-9 p-0 hover:text-destructive"
                              title="Remover item"
                              aria-label={`Remover ${nome}`}
                              onClick={() => removerUm(indice)}
                            >
                              <Trash2 className="size-4" aria-hidden="true" />
                            </Button>
                          ) : null}
                        </div>
                      </td>
                    </tr>
                    {aberto ? (
                      <tr className="border-b border-border bg-muted/30" id={`detalhes-do-item-${linha}`}>
                        <td colSpan={somenteLeitura ? 7 : 8} className="px-3 py-3">
                          <div className="flex flex-wrap items-end gap-4">
                            <div className="space-y-1">
                              <Label htmlFor={`desconto-valor-item-${linha}`}>Desconto em R$</Label>
                              <CampoNumeroCompra
                                id={`desconto-valor-item-${linha}`}
                              dinheiro
                                name={`desconto-valor-item-${linha}`}
                                placeholder="0,00"
                                disabled={somenteLeitura}
                                className={cn(classesCampoBase, 'h-9 w-32 text-right tabular-nums')}
                                valor={item.valorDesconto}
                                aoMudar={(valor) => aoMudarItem(indice, { valorDesconto: valor })}
                              />
                            </div>
                            <div className="space-y-1">
                              <Label htmlFor={`outras-item-${linha}`}>Outras despesas (R$)</Label>
                              <CampoNumeroCompra
                                id={`outras-item-${linha}`}
                              dinheiro
                                name={`outras-item-${linha}`}
                                placeholder="0,00"
                                disabled={somenteLeitura}
                                className={cn(classesCampoBase, 'h-9 w-32 text-right tabular-nums')}
                                valor={item.outrasDespesas}
                                aoMudar={(valor) => aoMudarItem(indice, { outrasDespesas: valor })}
                              />
                            </div>
                            <div className="space-y-1">
                              <Label htmlFor={`entrega-item-${linha}`}>Entrega deste item</Label>
                              {somenteLeitura ? (
                                <p id={`entrega-item-${linha}`} className="flex h-9 items-center text-sm">
                                  {item.previsaoEntrega ? formatarDataBr(item.previsaoEntrega) : 'A do pedido'}
                                </p>
                              ) : (
                                <input
                                  id={`entrega-item-${linha}`}
                                  name={`entrega-item-${linha}`}
                                  type="date"
                                  className={cn(classesCampoBase, 'h-9 w-40')}
                                  value={item.previsaoEntrega}
                                  onChange={(evento) => aoMudarItem(indice, { previsaoEntrega: evento.target.value })}
                                />
                              )}
                            </div>
                            <p className="max-w-sm pb-1 text-xs text-muted-foreground">
                              Quando há desconto em % e em R$, vale o maior dos dois. Entrega em branco segue a previsão do pedido.
                            </p>
                          </div>
                        </td>
                      </tr>
                    ) : null}
                  </Fragment>
                )
              })}
            </tbody>
          </table>
          {selecionados.length > 0 && !somenteLeitura ? (
            <div className="flex flex-wrap items-center gap-2 rounded-md border border-primary/40 bg-primary/5 px-3 py-2 text-sm" role="status">
              <strong>
                {selecionados.length} {selecionados.length === 1 ? 'item marcado' : 'itens marcados'}:
              </strong>
              <Button type="button" size="sm" variant="outline" name="remover-itens-marcados" onClick={removerMarcados}>
                Remover os marcados
              </Button>
              <Button type="button" size="sm" variant="ghost" name="desmarcar-itens" className="ml-auto" onClick={() => setSelecionados([])}>
                Desmarcar
              </Button>
            </div>
          ) : null}
        </>
      )}
    </div>
  )
}
