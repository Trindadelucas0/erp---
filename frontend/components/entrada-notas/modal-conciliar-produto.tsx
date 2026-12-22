'use client'

import { useEffect, useRef, useState } from 'react'
import { Loader2 } from 'lucide-react'
import { CriarProdutoDoItem, type ProdutoNovo } from '@/components/entrada-notas/criar-produto-do-item'
import type { ItemDaNota } from '@/components/entrada-notas/tipos-da-nota'
import { CampoBuscaLista } from '@/components/compartilhado/campo-busca-lista'
import { Button } from '@/components/ui/button'
import { InputPadrao } from '@/components/ui/input-padrao'
import { Modal } from '@/components/ui/modal'
import { TextoDestaqueBusca } from '@/components/ui/texto-destaque-busca'
import { conversaoDaNota, normalizarUnidade } from '@/lib/embalagem-compra'
import { lerNumeroBr, textoDoNumero } from '@/lib/numero-brasileiro'
import { cn } from '@/lib/utils'

export type ProdutoBuscaConciliar = {
  id: string
  nomeVenda: string
  sku?: string | null
  marca?: string | null
  unidade?: string | null
  caracteristicas?: string | null
  nomeCompra?: string | null
  /** Fornecedores do cadastro (de onde sai a conversão sugerida) */
  fornecedores?: unknown
}

type Props = {
  aberto: boolean
  item: ItemDaNota | null
  fornecedorId?: string | null
  /** Abre direto na conversão deste produto (confirmar sugestão, alterar conversão) */
  produtoInicial?: ProdutoBuscaConciliar | null
  /** Conversão em uso (ao alterar) */
  fatorInicial?: number | null
  buscaProduto: string
  buscaMarca: string
  produtos: ProdutoBuscaConciliar[]
  carregando: boolean
  acao: boolean
  erroBusca?: string | null
  onBuscaProdutoChange: (valor: string) => void
  onBuscaMarcaChange: (valor: string) => void
  /** Sem conversão = mesma unidade: o servidor usa 1 (ou a lembrada) */
  onVincular: (produtoId: string, itensPorEmbalagem?: number) => void | Promise<void>
  /** Cria o produto com os dados da nota e liga o item a ele */
  onCriar: (produto: ProdutoNovo) => void
  onFechar: () => void
}

function normalizarGtin(gtin: string | null | undefined): string | null {
  const limpo = (gtin ?? '').replace(/\D/g, '')
  if (!limpo || /^0+$/.test(limpo)) return null
  return limpo
}

function formatarGtin(gtin: string | null | undefined): string {
  return normalizarGtin(gtin) ?? 'sem GTIN'
}

function formatarCodigoOriginal(valor: string | null | undefined): string {
  const limpo = (valor ?? '').trim()
  return limpo || '—'
}

function formatarValorUnitario(valor: number | null | undefined): string {
  if (valor == null) return '—'
  return valor.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
}

function formatarQtdUnit(quantidade: number | null, valorUnitario: number | null): string {
  const qtd = quantidade ?? '—'
  return `${qtd} × ${formatarValorUnitario(valorUnitario)}`
}

/** Etapa da conversão: "1 CX = quantos UN?", com a conta da entrada na hora. */
function ConversaoDaEmbalagem({
  item,
  produto,
  sugerido,
  acao,
  onConfirmar,
  onVoltar,
}: {
  item: ItemDaNota
  produto: ProdutoBuscaConciliar
  sugerido: number | null
  acao: boolean
  onConfirmar: (fator: number) => void
  onVoltar: () => void
}) {
  const [texto, setTexto] = useState(sugerido ? textoDoNumero(sugerido) : '')
  const unidadeNota = item.unidade?.trim() || 'UN'
  const unidadeProduto = produto.unidade?.trim() || 'UN'
  const fator = lerNumeroBr(texto)
  const valido = fator != null && fator > 0
  const quantidade = Number(item.quantidade) || 0
  return (
    <form
      className="space-y-3 rounded-md border p-3 text-sm"
      aria-label="Conversão da embalagem"
      onSubmit={(e) => {
        e.preventDefault()
        e.stopPropagation()
        if (valido && !acao) onConfirmar(fator)
      }}
    >
      <p>
        Produto: <strong>{produto.nomeVenda}</strong>
        {produto.sku ? <span className="text-muted-foreground"> · código {produto.sku}</span> : null}
      </p>
      <InputPadrao
        id="conversao-itens-por-embalagem"
        name="conversao-itens-por-embalagem"
        rotulo={`Quantos ${unidadeProduto} há em 1 ${unidadeNota} da nota?`}
        inputMode="decimal"
        autoFocus
        value={texto}
        onChange={(e) => setTexto(e.target.value)}
      />
      {valido ? (
        <p role="status">
          Vão entrar <strong>{(Math.round(quantidade * fator * 1000) / 1000).toLocaleString('pt-BR')} {unidadeProduto}</strong>
          {item.valorUnitario != null
            ? `, a ${(item.valorUnitario / fator).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 4 })} cada`
            : ''}
          .
        </p>
      ) : (
        <p className={cn(texto.trim() ? 'text-destructive' : 'text-muted-foreground')} role={texto.trim() ? 'alert' : undefined}>
          Informe um número maior que zero. Se for a mesma coisa, use 1.
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" size="lg" disabled={acao || !valido}>
          Confirmar produto e conversão
        </Button>
        <Button type="button" size="lg" variant="outline" disabled={acao} onClick={onVoltar}>
          Escolher outro produto
        </Button>
      </div>
    </form>
  )
}

const COLUNAS_DESKTOP =
  'sm:grid sm:grid-cols-[4.75rem_minmax(0,1fr)_7.5rem_3.25rem_auto] sm:items-start sm:gap-x-3'

export function ModalConciliarProduto({
  aberto,
  item,
  fornecedorId,
  produtoInicial,
  fatorInicial,
  buscaProduto,
  buscaMarca,
  produtos,
  carregando,
  acao,
  erroBusca,
  onBuscaProdutoChange,
  onBuscaMarcaChange,
  onVincular,
  onCriar,
  onFechar,
}: Props) {
  const produtoTrim = buscaProduto.trim()
  const marcaTrim = buscaMarca.trim()
  const temBusca = produtoTrim.length >= 2 || marcaTrim.length >= 2
  const campoProdutoRef = useRef<HTMLInputElement>(null)
  const [escolhido, setEscolhido] = useState<ProdutoBuscaConciliar | null>(produtoInicial ?? null)
  const [criando, setCriando] = useState(false)

  useEffect(() => {
    setEscolhido(aberto ? produtoInicial ?? null : null)
    setCriando(false)
  }, [aberto, produtoInicial])

  function escolher(produto: ProdutoBuscaConciliar) {
    // Mesma unidade: não há o que converter.
    if (normalizarUnidade(item?.unidade || 'UN') === normalizarUnidade(produto.unidade || 'UN')) void onVincular(produto.id)
    else setEscolhido(produto)
  }

  function sugestaoDeConversao(produto: ProdutoBuscaConciliar): number | null {
    if (fatorInicial && produto.id === produtoInicial?.id) return fatorInicial
    const lembrada = item?.conversaoLembrada
    if (lembrada && lembrada.produtoId === produto.id && lembrada.fator !== 1) return lembrada.fator
    const doCadastro = conversaoDaNota(produto, fornecedorId, item?.unidade)
    return doCadastro.confirmar && doCadastro.fator === 1 ? null : doCadastro.fator
  }

  useEffect(() => {
    if (!aberto) return
    const timer = window.setTimeout(() => campoProdutoRef.current?.focus(), 50)
    return () => window.clearTimeout(timer)
  }, [aberto])

  return (
    <Modal
      aberto={aberto}
      aoFechar={onFechar}
      titulo="Ligar item a um produto da loja"
      descricao="Procure primeiro: se o produto já existe, ligar evita cadastro repetido."
      largura="4xl"
      alturaMinimaConteudo="md"
      manterPosicao
      rodape={
        <div className="flex justify-end">
          <Button type="button" variant="outline" onClick={onFechar}>
            Cancelar
          </Button>
        </div>
      }
    >
      <div className="space-y-4">
        {item ? (
          <section
            className="rounded-md border bg-muted/40 px-3 py-2.5 text-sm"
            aria-label="Produto da nota fiscal"
          >
            <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
              Item da NF
            </p>
            <p className="mt-1 break-words font-medium">
              #{item.nItem} {item.descricao ?? '—'}
              {item.unidade?.trim() ? (
                <span className="ml-1 text-xs font-normal text-muted-foreground">
                  · {item.unidade.trim()}
                </span>
              ) : null}
            </p>
            <dl className="mt-2 grid gap-1 text-xs text-muted-foreground sm:grid-cols-3">
              <div>
                <dt className="inline font-medium text-foreground/80">Barras </dt>
                <dd className="inline font-mono">{formatarGtin(item.gtin)}</dd>
              </div>
              <div>
                <dt className="inline font-medium text-foreground/80">Original </dt>
                <dd className="inline font-mono">{formatarCodigoOriginal(item.codigoProduto)}</dd>
              </div>
              <div>
                <dt className="inline font-medium text-foreground/80">Qtd × unit. </dt>
                <dd className="inline font-sans">
                  {formatarQtdUnit(item.quantidade, item.valorUnitario)}
                </dd>
              </div>
            </dl>
          </section>
        ) : null}

        {item && criando ? <CriarProdutoDoItem key={item.id} item={item} ocupado={acao} aoCriar={onCriar} aoVoltar={() => setCriando(false)} /> : null}

        {item && escolhido && !criando ? (
          <ConversaoDaEmbalagem
            key={escolhido.id}
            item={item}
            produto={escolhido}
            sugerido={sugestaoDeConversao(escolhido)}
            acao={acao}
            onConfirmar={(fator) => void onVincular(escolhido.id, fator)}
            onVoltar={() => setEscolhido(null)}
          />
        ) : null}

        <div className={cn('grid gap-3 sm:grid-cols-2', (escolhido || criando) && 'hidden')}>
          <CampoBuscaLista
            ref={campoProdutoRef}
            nomeCampo="conciliar-produto-q"
            rotulo="Nome, código ou código de barras"
            value={buscaProduto}
            onChange={(e) => onBuscaProdutoChange(e.target.value)}
            placeholder="Ex.: argamassa ac3"
            className="h-10"
          />
          <CampoBuscaLista
            nomeCampo="conciliar-produto-marca"
            rotulo="Marca"
            value={buscaMarca}
            onChange={(e) => onBuscaMarcaChange(e.target.value)}
            placeholder="Marca do cadastro…"
            className="h-10"
          />
        </div>

        {erroBusca ? (
          <p className="text-sm text-destructive" role="alert">
            {erroBusca}
          </p>
        ) : null}

        <div className={cn('space-y-1', (escolhido || criando) && 'hidden')}>
          {produtos.length > 0 ? (
            <div
              className={cn(
                'hidden border-b border-border px-2 py-1.5 text-[10px] font-medium uppercase tracking-wide text-muted-foreground',
                COLUNAS_DESKTOP
              )}
            >
              <span>Código</span>
              <span>Nome</span>
              <span>Marca</span>
              <span>Un.</span>
              <span className="sr-only">Ação</span>
            </div>
          ) : null}

          <ul className="space-y-1" aria-busy={carregando} aria-label="Resultados da busca">
            {produtos.map((produto) => {
              const caracteristicas = produto.caracteristicas?.trim() || ''
              const nomeCompra = produto.nomeCompra?.trim() || ''
              const mostrarNomeCompra =
                Boolean(nomeCompra) &&
                nomeCompra.toLocaleLowerCase() !== produto.nomeVenda.toLocaleLowerCase()
              const sku = produto.sku?.trim() || ''
              const marca = produto.marca?.trim() || ''
              const unidade = produto.unidade?.trim() || ''

              return (
                <li
                  key={produto.id}
                  className={cn(
                    'rounded-md px-2 py-2 hover:bg-muted',
                    'flex flex-col gap-2 sm:flex-row sm:items-start',
                    COLUNAS_DESKTOP
                  )}
                >
                  <span className="break-words font-mono text-xs tabular-nums text-muted-foreground">
                    {sku ? (
                      produtoTrim ? (
                        <TextoDestaqueBusca texto={sku} termo={produtoTrim} />
                      ) : (
                        sku
                      )
                    ) : (
                      '—'
                    )}
                  </span>
                  <span className="min-w-0 break-words">
                    {produtoTrim ? (
                      <TextoDestaqueBusca texto={produto.nomeVenda} termo={produtoTrim} />
                    ) : (
                      produto.nomeVenda
                    )}
                    {caracteristicas ? (
                      <span className="mt-0.5 block break-words text-xs text-muted-foreground">
                        {produtoTrim ? (
                          <TextoDestaqueBusca texto={caracteristicas} termo={produtoTrim} />
                        ) : (
                          caracteristicas
                        )}
                      </span>
                    ) : null}
                    {mostrarNomeCompra ? (
                      <span className="mt-0.5 block break-words text-xs text-muted-foreground">
                        Compra:{' '}
                        {produtoTrim ? (
                          <TextoDestaqueBusca texto={nomeCompra} termo={produtoTrim} />
                        ) : (
                          nomeCompra
                        )}
                      </span>
                    ) : null}
                  </span>
                  <span className="min-w-0 break-words text-sm">
                    {marca ? (
                      marcaTrim ? (
                        <TextoDestaqueBusca texto={marca} termo={marcaTrim} />
                      ) : (
                        marca
                      )
                    ) : (
                      <span className="text-muted-foreground">—</span>
                    )}
                  </span>
                  <span className="text-xs text-muted-foreground">{unidade || '—'}</span>
                  <Button
                    type="button"
                    size="lg"
                    className="self-start sm:justify-self-end"
                    aria-label={`Ligar ao produto ${produto.nomeVenda}`}
                    disabled={acao}
                    onClick={() => escolher(produto)}
                  >
                    Ligar
                  </Button>
                </li>
              )
            })}
            {!carregando && produtos.length === 0 && (
              <li className="px-2 py-3 text-sm text-muted-foreground">
                {!temBusca
                  ? 'Digite pelo menos 2 caracteres no produto ou na marca.'
                  : 'Nenhum produto encontrado. Tente com menos palavras antes de criar um novo.'}
              </li>
            )}
            {carregando && produtos.length === 0 && (
              <li className="flex items-center gap-2 px-2 py-3 text-sm text-muted-foreground">
                <Loader2 className="size-4 animate-spin" aria-hidden />
                Buscando…
              </li>
            )}
          </ul>
          {carregando && produtos.length > 0 ? (
            <p className="flex items-center gap-2 px-2 text-xs text-muted-foreground" aria-live="polite">
              <Loader2 className="size-3.5 animate-spin" aria-hidden />
              Atualizando lista…
            </p>
          ) : null}
          {temBusca && !carregando ? (
            <div className="flex flex-wrap items-center gap-2 border-t border-border pt-3 text-sm">
              <span>Procurou e o produto não existe na loja?</span>
              <Button type="button" size="lg" variant="outline" name="abrir-criar-produto" disabled={acao} onClick={() => setCriando(true)}>
                Criar produto com os dados da nota
              </Button>
            </div>
          ) : null}
        </div>
      </div>
    </Modal>
  )
}
