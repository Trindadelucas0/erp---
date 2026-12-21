'use client'

/**
 * Sugestão de compras: uma linha do resultado (produto), com a barra do estoque no tempo,
 * a quantidade a comprar e o detalhe da conta. Regras em lib/sugestao-compras.ts.
 */
import { Button } from '@/components/ui/button'
import { classesCampo } from '@/components/ui/classes-campo'
import { formatarMoeda } from '@/lib/rh/folha'
import { fechaNoMultiplo, rotuloMes, type CurvaAbcd, type SituacaoItem } from '@/lib/sugestao-compras'
import { cn } from '@/lib/utils'

export type FornecedorDaLinha = { id: string; nome: string; diasEntrega: number | null; ultimoPreco: number | null }

/** Linha como o servidor devolve (POST /sugestao-compras/calcular). */
export type LinhaServidor = {
  produtoId: string
  sku: string
  nome: string
  marca: string
  unidade: string
  fornecedorId: string | null
  fornecedorNome: string
  codigoOriginal: string
  curva: CurvaAbcd
  vendasPorMes: Record<string, number>
  mediaMensal: number
  mediaAjustada: number
  demandaDiaria: number
  disponivel: number
  aReceber: number
  emPedido?: number
  estoqueMinimo: number | null
  estoqueMaximo: number | null
  diasEntrega: number
  origemDias: 'produto' | 'fornecedor' | 'tela'
  multiploCompra: number
  permiteFracionado?: boolean
  necessidade: number
  projetado: number
  alvo: number
  sugestao: number
  coberturaDias: number | null
  ruptura: boolean
  motivo: string
  custo: number
  custoMedio?: number
  origemPreco?: 'historico' | 'estoque'
  fornecedores?: FornecedorDaLinha[]
}

/** Linha pronta para a tela: conta refeita com o ciclo/crescimento da simulação e escolhas do usuário. */
export type LinhaTela = LinhaServidor & {
  situacao: SituacaoItem
  /** Quantidade que vai para o pedido (a digitada ou a sugerida). */
  quantidade: number
  alterada: boolean
  marcado: boolean
  fornecedorEscolhido: string | null
  fornecedorEscolhidoNome: string
  preco: number
  precoDoHistorico: boolean
  valor: number
  /** Número do pedido de compra já gerado com este item nesta consulta. */
  pedidoGerado?: number
}

export const qtd = (n: number | null | undefined) => (n == null ? '—' : n.toLocaleString('pt-BR', { maximumFractionDigits: 2 }))
export const textoDaQuantidade = (n: number) => String(Math.round(n * 1000) / 1000).replace('.', ',')

const ROTULO_ORIGEM_DIAS = { produto: 'do cadastro do produto', fornecedor: 'do cadastro do fornecedor', tela: 'informado na tela' } as const

const ETIQUETA: Record<SituacaoItem, { texto: string; classe: string }> = {
  comprar_agora: { texto: 'Acaba antes de chegar', classe: 'bg-amber-500/15 text-amber-700 dark:text-amber-300' },
  neste_ciclo: { texto: 'Comprar neste ciclo', classe: 'bg-amber-500/15 text-amber-700 dark:text-amber-300' },
  em_dia: { texto: 'Em dia', classe: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300' },
  parado: { texto: 'Parado com estoque', classe: 'bg-muted text-muted-foreground' },
}

function Etiqueta({ children, className }: { children: React.ReactNode; className?: string }) {
  return <span className={cn('inline-block rounded-md px-2 py-0.5 text-xs font-semibold', className)}>{children}</span>
}

/** Barra do estoque no tempo: até quando dura, quando a compra chega e o alvo de cobertura. */
function BarraEstoque({ linha, alvoDias }: { linha: LinhaTela; alvoDias: number }) {
  const cobertura = linha.coberturaDias
  if (cobertura == null) {
    return <p className="text-xs text-muted-foreground">Sem venda no período: não dá para estimar quanto tempo o estoque dura.</p>
  }
  const horizonte = Math.max(45, Math.round(alvoDias * 1.4))
  const pct = (dias: number) => `${Math.min(100, Math.max(0, (dias / horizonte) * 100))}%`
  const semEstoque = Math.max(0, linha.diasEntrega - cobertura)
  let frase: string
  let classeFrase = 'text-muted-foreground'
  if (linha.sugestao <= 0) frase = `Dura ${cobertura} dias · não precisa comprar`
  else if (semEstoque > 0) {
    frase = cobertura <= 0 ? `Sem estoque hoje · ${semEstoque} dia(s) sem vender até chegar` : `Dura ${cobertura} dia(s) · ${semEstoque} dia(s) sem estoque até chegar`
    classeFrase = cobertura <= 0 ? 'text-destructive' : 'text-amber-700 dark:text-amber-300'
  } else frase = `Dura ${cobertura} dias · faltam ${Math.max(0, alvoDias - cobertura)} dias para o alvo`
  return (
    <div>
      <div className="relative mb-1 mt-5 h-3.5 rounded-full bg-muted" aria-hidden="true">
        <span className="absolute inset-y-0 left-0 rounded-full bg-emerald-600" style={{ width: pct(cobertura) }} />
        {semEstoque > 0 && <span className="absolute inset-y-0 bg-destructive/80" style={{ left: pct(cobertura), width: pct(semEstoque) }} />}
        <span className="absolute -top-5 -translate-x-1/2 whitespace-nowrap text-[11px] text-foreground" style={{ left: pct(linha.diasEntrega) }}>
          chega em {linha.diasEntrega} d
        </span>
        <span className="absolute -top-1 bottom-[-4px] w-0.5 bg-foreground" style={{ left: pct(linha.diasEntrega) }} />
        <span className="absolute -top-1 bottom-[-4px] w-0.5 bg-muted-foreground/60" style={{ left: pct(alvoDias) }} />
      </div>
      <p className={cn('text-xs', classeFrase)}>
        {frase}
        <span className="text-muted-foreground"> · alvo {alvoDias} d</span>
      </p>
    </div>
  )
}

export function LinhaSugestao({
  linha,
  meses,
  diasSeguranca,
  diasCiclo,
  textoQuantidade,
  aberto,
  aoAbrir,
  aoMarcar,
  aoMudarQuantidade,
  aoVoltarAoSugerido,
  fornecedoresAtivos,
  aoTrocarFornecedor,
}: {
  linha: LinhaTela
  meses: string[]
  diasSeguranca: number
  diasCiclo: number
  textoQuantidade: string
  aberto: boolean
  aoAbrir: () => void
  aoMarcar: (marcado: boolean) => void
  aoMudarQuantidade: (texto: string) => void
  aoVoltarAoSugerido: () => void
  fornecedoresAtivos: { id: string; nome: string }[]
  aoTrocarFornecedor: (fornecedorId: string) => void
}) {
  const i = linha
  const alvoDias = i.diasEntrega + diasSeguranca + diasCiclo
  const m = i.multiploCompra > 1 ? i.multiploCompra : 1
  const gerado = i.pedidoGerado != null
  const fecha = fechaNoMultiplo(i.quantidade, i.multiploCompra)
  const quebrada = !i.permiteFracionado && !Number.isInteger(i.quantidade)
  const passo = (sentido: 1 | -1) => {
    const caixas = i.quantidade / m
    const proxima = sentido > 0 ? (Math.floor(caixas + 1e-6) + 1) * m : Math.max(0, (Math.ceil(caixas - 1e-6) - 1) * m)
    aoMudarQuantidade(textoDaQuantidade(proxima))
  }
  const irParaProxima = (campo: HTMLInputElement) => {
    const campos = Array.from(document.querySelectorAll<HTMLInputElement>('input[data-quantidade-compra]'))
    campos[campos.indexOf(campo) + 1]?.focus()
  }
  const etiqueta = i.ruptura && i.sugestao > 0 ? { texto: 'Ruptura', classe: 'bg-destructive/15 text-destructive' } : ETIQUETA[i.situacao]
  // Opções de fornecedor: os do cadastro do produto; sem nenhum, todos os fornecedores ativos.
  const opcoesFornecedor = i.fornecedores?.length ? i.fornecedores.map((f) => ({ id: f.id, nome: f.nome })) : fornecedoresAtivos
  const mesesEmOrdem = [...meses].reverse()
  const maiorVenda = Math.max(1, ...mesesEmOrdem.map((mes) => i.vendasPorMes[mes] ?? 0))

  return (
    <li className={cn('border-b border-border last:border-0', gerado && 'opacity-70')} data-testid={`linha-${i.sku}`}>
      <div className="grid items-center gap-x-4 gap-y-2 px-4 py-3 lg:grid-cols-[1.5rem_minmax(0,1fr)_minmax(0,18rem)_10.5rem_8rem]">
        <div>
          <label htmlFor={`marcar-${i.produtoId}`} className="sr-only">
            Incluir {i.nome} no pedido
          </label>
          <input id={`marcar-${i.produtoId}`} name={`marcar-${i.sku}`} type="checkbox" className="size-4" checked={i.marcado && !gerado} disabled={gerado} onChange={(e) => aoMarcar(e.target.checked)} />
        </div>

        <div className="min-w-0">
          <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="font-medium">{i.nome}</span>
            <Etiqueta className={etiqueta.classe}>{etiqueta.texto}</Etiqueta>
            <Etiqueta className="bg-muted text-muted-foreground">Curva {i.curva}</Etiqueta>
            {gerado && <Etiqueta className="bg-emerald-500/15 text-emerald-700 dark:text-emerald-300">Em pedido nº {i.pedidoGerado}</Etiqueta>}
          </p>
          <p className="text-xs text-muted-foreground">
            {i.sku} · vende {qtd(i.mediaAjustada)}/mês · estoque {qtd(i.disponivel)} · a receber {qtd(i.aReceber)}
            {(i.emPedido ?? 0) > 0 ? ` · em pedido não aprovado ${qtd(i.emPedido)}` : ''}
          </p>
          <Button type="button" variant="outline" size="sm" className="mt-1.5" aria-expanded={aberto} aria-controls={`detalhe-${i.produtoId}`} onClick={aoAbrir}>
            {aberto ? 'Fechar detalhes' : 'Ver detalhes'}
          </Button>
        </div>

        <BarraEstoque linha={i} alvoDias={alvoDias} />

        <div>
          <div className="flex items-stretch">
            <button type="button" className="w-9 rounded-l-md border border-border bg-muted text-lg leading-none disabled:opacity-50" aria-label={`Diminuir ${m} de ${i.nome}`} disabled={gerado || i.quantidade <= 0} onClick={() => passo(-1)}>
              −
            </button>
            <label htmlFor={`comprar-${i.produtoId}`} className="sr-only">
              Quantidade a comprar de {i.nome}
            </label>
            <input
              id={`comprar-${i.produtoId}`}
              name={`comprar-${i.sku}`}
              data-quantidade-compra
              inputMode="decimal"
              autoComplete="off"
              disabled={gerado}
              value={textoQuantidade}
              onChange={(e) => aoMudarQuantidade(e.target.value.replace(/[^\d,.]/g, ''))}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault()
                  irParaProxima(e.currentTarget)
                }
              }}
              className={cn(classesCampo, 'w-full min-w-0 rounded-none border-x-0 text-center font-semibold', i.alterada && 'border-amber-500')}
            />
            <button type="button" className="w-9 rounded-r-md border border-border bg-muted text-lg leading-none disabled:opacity-50" aria-label={`Aumentar ${m} de ${i.nome}`} disabled={gerado} onClick={() => passo(1)}>
              +
            </button>
          </div>
          <p className="mt-1 text-xs text-muted-foreground">
            {m > 1 ? (fecha ? `${qtd(i.quantidade / m)} caixa(s) de ${qtd(m)} ${i.unidade}` : `caixa de ${qtd(m)} ${i.unidade}`) : i.unidade}
          </p>
          {quebrada && <p className="text-xs font-medium text-destructive">Este produto não aceita quantidade quebrada.</p>}
          {!fecha && !quebrada && !gerado && (
            <p className="text-xs text-amber-700 dark:text-amber-300">
              Não fecha caixa de {qtd(m)}.{' '}
              <button type="button" className="font-medium underline" onClick={() => aoMudarQuantidade(textoDaQuantidade(Math.ceil(i.quantidade / m - 1e-6) * m))}>
                Ajustar para {qtd(Math.ceil(i.quantidade / m - 1e-6) * m)}
              </button>
            </p>
          )}
          {i.alterada && !gerado && (
            <p className="text-xs text-amber-700 dark:text-amber-300">
              Alterado · sugerido {qtd(i.sugestao)}.{' '}
              <button type="button" className="font-medium underline" onClick={aoVoltarAoSugerido}>
                Voltar ao sugerido
              </button>
            </p>
          )}
        </div>

        <div className="lg:text-right">
          <p className="font-semibold tabular-nums">{i.quantidade > 0 ? formatarMoeda(i.valor) : '—'}</p>
          <p className="text-xs text-muted-foreground">{i.preco > 0 ? `${formatarMoeda(i.preco)} ${i.precoDoHistorico ? 'último pago' : 'custo médio'}` : 'Sem custo no cadastro'}</p>
        </div>
      </div>

      {aberto && (
        <div id={`detalhe-${i.produtoId}`} className="grid gap-6 border-t border-border bg-muted/30 px-4 py-4 lg:grid-cols-[14rem_minmax(0,1fr)_16rem] lg:pl-14">
          <div>
            <p className="mb-1 text-xs text-muted-foreground">Vendas por mês (quantidade)</p>
            <ul className="flex h-28 items-end gap-2">
              {mesesEmOrdem.map((mes) => {
                const v = i.vendasPorMes[mes] ?? 0
                return (
                  <li key={mes} className="flex h-full flex-1 flex-col items-center justify-end text-[11px]">
                    <span>{qtd(v)}</span>
                    <span className="w-full rounded-t bg-primary/70" style={{ height: `${Math.max(2, (Math.max(0, v) / maiorVenda) * 70)}%` }} aria-hidden="true" />
                    <span className="text-muted-foreground">{rotuloMes(mes).split(' ')[0]}</span>
                  </li>
                )
              })}
            </ul>
          </div>

          <div className="space-y-1 text-sm">
            <p className="text-xs text-muted-foreground">Como chegamos a {qtd(i.sugestao)}</p>
            <dl className="space-y-1">
            {(
              [
                ['Média de vendas', `${qtd(i.mediaMensal)} por mês${i.mediaAjustada !== i.mediaMensal ? ` (com crescimento: ${qtd(i.mediaAjustada)})` : ''} · ${qtd(i.demandaDiaria)} por dia`],
                [`Cobrir ${i.diasEntrega} de entrega + ${diasSeguranca} de segurança + ${diasCiclo} de ciclo`, `${alvoDias} dias → ${qtd(i.necessidade)} ${i.unidade}`],
                [`Alvo (${i.motivo})`, `${qtd(i.alvo)} ${i.unidade}`],
                [`Já tem: estoque ${qtd(i.disponivel)} + a receber ${qtd(i.aReceber)} + em pedido ${qtd(i.emPedido ?? 0)}`, `${qtd(i.projetado)} ${i.unidade}`],
                [m > 1 ? `Falta, arredondado na caixa de ${qtd(m)}` : 'Falta', `${qtd(i.sugestao)} ${i.unidade}`],
              ] as const
            ).map(([rotulo, valor]) => (
              <div key={rotulo} className="flex justify-between gap-4 border-b border-dashed border-border pb-1">
                <dt>{rotulo}</dt>
                <dd className="whitespace-nowrap font-semibold tabular-nums">{valor}</dd>
              </div>
            ))}
            </dl>
            <p className="pt-1 text-xs text-muted-foreground">
              Estoque mínimo {qtd(i.estoqueMinimo)} · máximo {qtd(i.estoqueMaximo)} · prazo de entrega {ROTULO_ORIGEM_DIAS[i.origemDias]}
              {i.codigoOriginal ? ` · código no fornecedor ${i.codigoOriginal}` : ''} · marca {i.marca || 'não informada'}
            </p>
          </div>

          <div className="space-y-2 text-sm">
            <label htmlFor={`fornecedor-${i.produtoId}`} className="block text-xs text-muted-foreground">
              Comprar de
            </label>
            <select id={`fornecedor-${i.produtoId}`} name={`fornecedor-${i.sku}`} className={classesCampo} value={i.fornecedorEscolhido ?? ''} disabled={gerado} onChange={(e) => aoTrocarFornecedor(e.target.value)}>
              {!i.fornecedorEscolhido && <option value="">Escolha o fornecedor…</option>}
              {opcoesFornecedor.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.nome}
                </option>
              ))}
            </select>
            {(i.fornecedores?.length ?? 0) > 0 ? (
              <ul className="space-y-1 text-xs text-muted-foreground">
                {i.fornecedores!.map((f) => (
                  <li key={f.id} className="flex justify-between gap-2">
                    <span>
                      {f.nome}
                      {f.diasEntrega ? ` · ${f.diasEntrega} dias` : ''}
                    </span>
                    <span className="whitespace-nowrap tabular-nums">{f.ultimoPreco != null ? `${formatarMoeda(f.ultimoPreco)} último pago` : 'sem compra anterior'}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-xs text-muted-foreground">Este produto não tem fornecedor no cadastro. Escolha um para ele entrar em um pedido.</p>
            )}
          </div>
        </div>
      )}
    </li>
  )
}
