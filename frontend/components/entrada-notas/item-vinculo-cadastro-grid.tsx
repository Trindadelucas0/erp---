'use client'

import { useState, type ReactNode } from 'react'
import { Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

export type ItemVinculoCadastro = {
  id: string
  nItem: number
  descricao: string | null
  gtin: string | null
  codigoProduto: string | null
  unidade?: string | null
  quantidade: number | null
  valorUnitario: number | null
  produtoId: string | null
  vinculoModo: string | null
  criticaCadastro: boolean
  codigoFornecedorVinculo?: string | null
  /** Múltiplo de compra (itens por embalagem) do vínculo produto × fornecedor da nota; 1 quando não configurado */
  itensPorEmbalagem?: number
  /** quantidade (NF) × itensPorEmbalagem — prévia da quantidade em unidade de venda */
  qtdTotalUn?: number | null
  /** Ligado sozinho em unidade diferente da do produto: falta informar a conversão */
  conversaoPendente?: boolean
  /** Produto com o SKU igual ao código do fornecedor: palpite que espera confirmação */
  sugestaoProduto?: { id: string; nomeVenda: string; sku?: string | null } | null
  /** Frete rateado no item (prévia após etapa Frete com destinatário) */
  custoFreteRateado?: number | null
  produto: {
    id: string
    nomeVenda: string
    sku: string | null
    codigoBarras?: string | null
    marca?: string | null
    unidade?: string | null
  } | null
}

export const MSG_GRAVAR_CODIGO_ORIGINAL_SEM_FORNECEDOR =
  'Não foi possível gravar o código original: o fornecedor da nota ainda não está vinculado. Use Cadastrar fornecedor no card acima e tente novamente.'

function rotuloVinculoModo(modo: string | null): string | null {
  if (modo === 'barras') return 'código de barras'
  if (modo === 'codigo_original') return 'código original'
  if (modo === 'manual') return 'manual'
  if (!modo || modo === 'desvinculado') return null
  return modo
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

function formatarDetalheEmbalagens(qtdEmbalagens: number, undPorEmbalagem: number): string {
  const n = Number.isFinite(qtdEmbalagens) ? qtdEmbalagens : 0
  const rotulo = n === 1 ? 'embalagem' : 'embalagens'
  return `(${n} ${rotulo} com ${undPorEmbalagem} und cada)`
}

function rotuloProdutoSistema(produto: NonNullable<ItemVinculoCadastro['produto']>) {
  const extras: string[] = []
  const marca = produto.marca?.trim()
  const unidade = produto.unidade?.trim()
  if (marca) extras.push(marca)
  if (unidade) extras.push(unidade)

  return (
    <>
      {produto.sku?.trim() ? (
        <span className="mr-1.5 font-mono text-xs tabular-nums text-muted-foreground">
          {produto.sku.trim()}
        </span>
      ) : null}
      {produto.nomeVenda}
      {extras.length > 0 ? (
        <span className="ml-1 text-xs text-muted-foreground">· {extras.join(' · ')}</span>
      ) : null}
    </>
  )
}

type LinhaEspelhoProps = {
  rotulo: string
  valor: ReactNode
  valorClassName?: string
  acao?: ReactNode
}

function LinhaEspelho({ rotulo, valor, valorClassName, acao }: LinhaEspelhoProps) {
  return (
    <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
      <dt className="font-medium text-foreground/80">{rotulo}</dt>
      <dd className={cn('font-mono', valorClassName)}>
        {valor}
        {acao ? <span className="ml-1.5 inline-flex align-baseline">{acao}</span> : null}
      </dd>
    </div>
  )
}

type Props = {
  item: ItemVinculoCadastro
  finalizada: boolean
  acao: boolean
  onAbrirBusca: () => void
  /** Abre a janela já no produto dado, para informar a conversão da embalagem */
  onInformarConversao?: () => void
  onConfirmarSugestao?: () => void
  onDesvincular?: () => void
  onGravarCodigoOriginal?: () => void | Promise<void>
  /** Após gravar com sucesso nesta sessão da tela */
  codigoOriginalGravado?: boolean
  /**
   * Entrada documental (uso/consumo): vínculo não obrigatório.
   * Se false, oculta Conciliar produto.
   */
  permitirAcoesVinculo?: boolean
  /** Soften “Sem vínculo” quando documental e produto não exigido */
  vinculoNaoExigido?: boolean
  /** Emitente/fornecedor da nota já vinculado no cadastro */
  fornecedorVinculado?: boolean
}

export function ItemVinculoCadastroGrid({
  item,
  finalizada,
  acao,
  onAbrirBusca,
  onInformarConversao,
  onConfirmarSugestao,
  onDesvincular,
  onGravarCodigoOriginal,
  codigoOriginalGravado = false,
  permitirAcoesVinculo = true,
  vinculoNaoExigido = false,
  fornecedorVinculado = true,
}: Props) {
  const [gravandoCodigo, setGravandoCodigo] = useState(false)
  const [erroGravarCodigo, setErroGravarCodigo] = useState<string | null>(null)
  const vinculado = Boolean(item.produtoId)
  const pendenteDocumental = !vinculado && vinculoNaoExigido
  const itensPorEmbalagem = item.itensPorEmbalagem ?? 1
  const temMultiploCompra = itensPorEmbalagem > 1

  const gtinNf = formatarGtin(item.gtin)
  const gtinSistema = vinculado ? formatarGtin(item.produto?.codigoBarras) : 'sem GTIN'
  const gtinBate =
    vinculado && gtinNf !== 'sem GTIN' && gtinNf === gtinSistema

  const codOrigNf = formatarCodigoOriginal(item.codigoProduto)
  const codOrigSistemaRaw =
    item.codigoFornecedorVinculo?.trim() ||
    (codigoOriginalGravado && item.codigoProduto ? item.codigoProduto.trim() : '')
  const codOrigSistema = vinculado ? formatarCodigoOriginal(codOrigSistemaRaw) : '—'
  const codOrigBate =
    vinculado &&
    codOrigNf !== '—' &&
    codOrigSistema !== '—' &&
    codOrigNf.toLowerCase() === codOrigSistema.toLowerCase()

  const qtdUnitTexto = formatarQtdUnit(item.quantidade, item.valorUnitario)

  const precoUnitarioSistema =
    temMultiploCompra &&
    item.valorUnitario != null &&
    Number.isFinite(item.valorUnitario)
      ? item.valorUnitario / itensPorEmbalagem
      : item.valorUnitario
  const qtdEntrada =
    temMultiploCompra && item.qtdTotalUn != null ? item.qtdTotalUn : item.quantidade
  const freteRateado =
    item.custoFreteRateado != null && Number.isFinite(item.custoFreteRateado)
      ? item.custoFreteRateado
      : null
  const fretePorUnd =
    freteRateado != null &&
    freteRateado > 0 &&
    qtdEntrada != null &&
    Number.isFinite(qtdEntrada) &&
    qtdEntrada > 0
      ? freteRateado / qtdEntrada
      : null
  const fretePorUndTexto =
    fretePorUnd != null && fretePorUnd > 0
      ? fretePorUnd.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
      : null
  const qtdEntradaValorSistema = (
    <>
      <span>{formatarQtdUnit(qtdEntrada, precoUnitarioSistema)}</span>
      {temMultiploCompra ? (
        <span className="ml-1.5 font-sans text-[11px] font-normal leading-none text-muted-foreground">
          {formatarDetalheEmbalagens(item.quantidade ?? 0, itensPorEmbalagem)}
        </span>
      ) : null}
    </>
  )
  const podeGravarOriginal =
    vinculado &&
    !finalizada &&
    Boolean(item.codigoProduto?.trim()) &&
    !codigoOriginalGravado &&
    Boolean(onGravarCodigoOriginal)

  const rotuloVinculo = rotuloVinculoModo(item.vinculoModo)
  const unidadeNfTitulo = item.unidade?.trim() || null
  const mostrarFrete = vinculado && fretePorUndTexto != null

  const estiloSistema = vinculado
    ? 'border-l-4 border-l-emerald-500 bg-emerald-50 dark:bg-emerald-950/30'
    : pendenteDocumental
      ? 'border-l-4 border-l-muted-foreground/40 bg-muted/20'
      : 'border-l-4 border-l-destructive bg-destructive/10'

  function cabecalhoNf() {
    return (
      <div className="space-y-2">
        <p className="text-xs font-bold uppercase tracking-wider text-foreground">NF</p>
        <p className="font-medium">
          #{item.nItem} {item.descricao ?? '—'}
          {unidadeNfTitulo ? (
            <span className="ml-1 text-xs font-normal text-muted-foreground">
              · {unidadeNfTitulo}
            </span>
          ) : null}
        </p>
      </div>
    )
  }

  function cabecalhoSistema() {
    return (
      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs font-bold uppercase tracking-wider text-foreground">SISTEMA</p>
          <span
            className={cn(
              'rounded-full px-2 py-0.5 text-xs font-semibold',
              vinculado
                ? 'bg-emerald-600/15 text-emerald-700 dark:text-emerald-300'
                : pendenteDocumental
                  ? 'bg-muted text-muted-foreground'
                  : 'bg-destructive/15 text-destructive'
            )}
          >
            {vinculado ? 'Vinculado' : pendenteDocumental ? 'Não exigido' : 'Sem vínculo'}
          </span>
        </div>
        {item.produto ? (
          <p className="font-medium">{rotuloProdutoSistema(item.produto)}</p>
        ) : (
          <p
            className={cn(
              'font-medium',
              pendenteDocumental ? 'text-muted-foreground' : 'text-destructive'
            )}
          >
            {pendenteDocumental ? 'Vínculo não exigido (uso/consumo)' : 'Sem vínculo'}
          </p>
        )}
      </div>
    )
  }

  function campoBarrasNf() {
    return <LinhaEspelho rotulo="Código de barras" valor={gtinNf} />
  }
  function campoBarrasSistema() {
    return (
      <LinhaEspelho
        rotulo="Código de barras"
        valor={gtinSistema}
        valorClassName={cn(
          gtinBate && 'font-semibold text-emerald-700 dark:text-emerald-300',
          gtinSistema === 'sem GTIN' && 'text-muted-foreground'
        )}
      />
    )
  }
  function campoOriginalNf() {
    return <LinhaEspelho rotulo="Código original" valor={codOrigNf} />
  }
  function campoOriginalSistema() {
    return (
      <LinhaEspelho
        rotulo="Código original"
        valor={codOrigSistema}
        valorClassName={cn(
          codOrigBate && 'font-semibold text-emerald-700 dark:text-emerald-300'
        )}
        acao={
          podeGravarOriginal ? (
            <span className="inline-flex flex-col items-start gap-0.5">
              <Button
                type="button"
                variant="link"
                className="h-auto p-0 text-xs font-normal"
                disabled={acao || gravandoCodigo}
                aria-label={gravandoCodigo ? 'Gravando código original' : 'Gravar código original'}
                onClick={async () => {
                  if (!onGravarCodigoOriginal) return
                  setErroGravarCodigo(null)
                  if (!fornecedorVinculado) {
                    setErroGravarCodigo(MSG_GRAVAR_CODIGO_ORIGINAL_SEM_FORNECEDOR)
                    return
                  }
                  setGravandoCodigo(true)
                  try {
                    await onGravarCodigoOriginal()
                  } finally {
                    setGravandoCodigo(false)
                  }
                }}
              >
                {gravandoCodigo ? (
                  <Loader2 className="size-3.5 animate-spin" aria-hidden />
                ) : (
                  'Gravar'
                )}
              </Button>
              {erroGravarCodigo ? (
                <span className="max-w-xs font-sans text-xs font-normal text-destructive">
                  {erroGravarCodigo}
                </span>
              ) : null}
            </span>
          ) : undefined
        }
      />
    )
  }
  function campoQtdNf() {
    return (
      <LinhaEspelho rotulo="Qtd × unit." valor={qtdUnitTexto} valorClassName="font-sans" />
    )
  }
  function campoQtdSistema() {
    return (
      <LinhaEspelho
        rotulo="Qtd entrada"
        valor={qtdEntradaValorSistema}
        valorClassName="font-sans text-foreground"
      />
    )
  }
  function campoFreteSistema() {
    if (!mostrarFrete) return null
    return (
      <LinhaEspelho
        rotulo="Frete por und"
        valor={fretePorUndTexto}
        valorClassName="font-sans text-foreground"
      />
    )
  }

  function rodapeSistema() {
    return (
      <div className="space-y-2">
        {vinculado && rotuloVinculo && (
          <p className="text-right text-[10px] text-muted-foreground/70">
            vínculo: {rotuloVinculo}
          </p>
        )}

        {item.criticaCadastro && !vinculoNaoExigido && (
          <p className="text-xs text-destructive">Crítica de cadastro — concilie o produto</p>
        )}

        {vinculado && !finalizada && item.conversaoPendente && (
          <p className="text-xs font-medium text-destructive">
            A nota está em {item.unidade?.trim() || 'outra unidade'} e o produto em{' '}
            {item.produto?.unidade?.trim() || 'UN'}: informe a conversão para continuar.
          </p>
        )}

        {!finalizada && permitirAcoesVinculo && !vinculado && item.sugestaoProduto && (
          <p className="text-xs text-foreground">
            Sugestão: <strong>{item.sugestaoProduto.nomeVenda}</strong> — o código do fornecedor é
            igual ao código {item.sugestaoProduto.sku} da loja. Confira se é o mesmo produto.
          </p>
        )}

        {!finalizada && permitirAcoesVinculo && (
          <div className="flex flex-wrap gap-1.5 pt-0.5">
            {!vinculado && item.sugestaoProduto && onConfirmarSugestao && (
              <Button type="button" size="sm" disabled={acao} onClick={onConfirmarSugestao}>
                É este produto
              </Button>
            )}
            {vinculado && onInformarConversao && (
              <Button
                type="button"
                size="sm"
                variant={item.conversaoPendente ? 'default' : 'outline'}
                disabled={acao}
                onClick={onInformarConversao}
              >
                {item.conversaoPendente ? 'Informar conversão' : 'Alterar conversão'}
              </Button>
            )}
            <Button
              type="button"
              size="sm"
              variant={vinculado || item.sugestaoProduto ? 'outline' : 'default'}
              disabled={acao}
              onClick={onAbrirBusca}
            >
              {vinculado ? 'Trocar produto' : 'Conciliar produto'}
            </Button>
            {vinculado && onDesvincular && (
              <Button type="button" size="sm" variant="outline" disabled={acao} onClick={onDesvincular}>
                Desvincular
              </Button>
            )}
          </div>
        )}
      </div>
    )
  }

  return (
    <article className="overflow-hidden rounded-md border text-sm">
      {/* Mobile: NF completo, depois SISTEMA (frete no final). */}
      <div className="sm:hidden">
        <section
          className="min-w-0 space-y-2 border-b bg-muted/40 p-3"
          aria-label="Produto da nota fiscal"
        >
          {cabecalhoNf()}
          <dl className="grid gap-1 text-xs text-muted-foreground">
            {campoBarrasNf()}
            {campoOriginalNf()}
            {campoQtdNf()}
          </dl>
        </section>
        <section
          className={cn('relative min-w-0 space-y-2 p-3', estiloSistema)}
          aria-label="Produto do sistema"
        >
          {cabecalhoSistema()}
          <dl className="grid gap-1 text-xs text-muted-foreground">
            {campoBarrasSistema()}
            {campoOriginalSistema()}
            {campoQtdSistema()}
            {campoFreteSistema()}
          </dl>
          {rodapeSistema()}
        </section>
      </div>

      {/* Desktop: linhas pareadas — barras/original/qtd cara a cara; frete só à direita no fim. */}
      <div className="hidden sm:grid sm:grid-cols-2 sm:grid-rows-[auto_auto_auto_auto_auto]">
        <section
          className="min-w-0 bg-muted/40 p-3 sm:row-span-5 sm:grid sm:grid-rows-subgrid sm:gap-y-1 sm:border-r"
          aria-label="Produto da nota fiscal"
        >
          {cabecalhoNf()}
          <div className="text-xs text-muted-foreground">{campoBarrasNf()}</div>
          <div className="text-xs text-muted-foreground">{campoOriginalNf()}</div>
          <div className="text-xs text-muted-foreground">{campoQtdNf()}</div>
          <div aria-hidden className="min-h-0" />
        </section>
        <section
          className={cn(
            'relative min-w-0 p-3 sm:row-span-5 sm:grid sm:grid-rows-subgrid sm:gap-y-1',
            estiloSistema
          )}
          aria-label="Produto do sistema"
        >
          {cabecalhoSistema()}
          <div className="text-xs text-muted-foreground">{campoBarrasSistema()}</div>
          <div className="text-xs text-muted-foreground">{campoOriginalSistema()}</div>
          <div className="text-xs text-muted-foreground">{campoQtdSistema()}</div>
          <div className="text-xs text-muted-foreground">{campoFreteSistema()}</div>
        </section>
      </div>
      <div className="hidden sm:grid sm:grid-cols-2">
        <div className="bg-muted/40 sm:border-r" aria-hidden />
        <div className={cn('p-3 pt-1', estiloSistema)}>{rodapeSistema()}</div>
      </div>
    </article>
  )
}
