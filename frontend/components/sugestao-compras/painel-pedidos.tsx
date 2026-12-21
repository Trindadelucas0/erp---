'use client'

/**
 * Sugestão de compras: painel "Pedidos em montagem". Mostra, por fornecedor, o que está marcado
 * no resultado, e gera os pedidos de compra em rascunho (um por fornecedor).
 */
import Link from 'next/link'
import { Button } from '@/components/ui/button'
import { BotaoPrimario } from '@/components/ui/botao-primario'
import { classesCampo } from '@/components/ui/classes-campo'
import { Aviso } from '@/components/pessoas/comum'
import { formatarMoeda } from '@/lib/rh/folha'
import { cn } from '@/lib/utils'
import type { LinhaTela } from './linha-sugestao'

export type PedidoEmMontagem = {
  fornecedorId: string | null
  fornecedorNome: string
  itens: LinhaTela[]
  total: number
  /** Maior prazo de entrega entre os itens (dias corridos). */
  diasEntrega: number
  itensPeloCustoMedio: number
  itensComProblema: number
  /** Pedido mínimo do cadastro do fornecedor (R$); null = sem mínimo. */
  pedidoMinimo: number | null
}

export type PedidoCriado = { id: string; numero: number; itens: number; total: number; fornecedor: string; itensComCustoMedio?: number }

export type LimiteDoMes = { limite: number | null; comprometido: number; saldo: number | null }

const chegada = (dias: number) => {
  const d = new Date()
  d.setDate(d.getDate() + dias)
  return d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })
}

export function PainelPedidos({
  pedidos,
  fornecedoresAtivos,
  aoEscolherFornecedorDosSemFornecedor,
  aoGerar,
  gerando,
  podeGerar,
  erro,
  criados,
  limite,
  aoExportar,
  temResultado,
}: {
  pedidos: PedidoEmMontagem[]
  fornecedoresAtivos: { id: string; nome: string }[]
  aoEscolherFornecedorDosSemFornecedor: (fornecedorId: string) => void
  /** Sem argumento = todos os fornecedores prontos; com id = só aquele. */
  aoGerar: (fornecedorId?: string) => void
  gerando: boolean
  podeGerar: boolean
  erro: string
  criados: PedidoCriado[]
  limite: LimiteDoMes | null
  aoExportar: () => void
  temResultado: boolean
}) {
  const prontos = pedidos.filter((p) => p.fornecedorId && !p.itensComProblema)
  const total = pedidos.reduce((s, p) => s + p.total, 0)
  const itens = pedidos.reduce((s, p) => s + p.itens.length, 0)
  const saldo = limite?.saldo ?? 0
  const passaDoLimite = limite?.limite != null && total > saldo
  const usoDoLimite = limite?.limite ? Math.min(100, ((limite.comprometido + total) / limite.limite) * 100) : 0

  return (
    <aside aria-label="Pedidos em montagem" className="space-y-3 rounded-lg border border-border bg-card p-4 lg:sticky lg:top-4">
      <div>
        <h2 className="text-base font-semibold">Pedidos em montagem</h2>
        <p className="text-xs text-muted-foreground">Atualiza a cada item marcado ou quantidade alterada.</p>
      </div>

      {criados.length > 0 && (
        <Aviso tipo="sucesso">
          <ul className="space-y-1">
            {criados.map((p) => (
              <li key={p.id}>
                Pedido nº {p.numero} em rascunho para {p.fornecedor}: {p.itens} item(ns), {formatarMoeda(p.total)}.
                {p.itensComCustoMedio ? ` ${p.itensComCustoMedio} item(ns) sem compra anterior saíram pelo custo médio: confira o preço.` : ''}{' '}
                <Link href={`/pedidos-compra/${p.id}`} className="font-medium underline">
                  Abrir o pedido nº {p.numero}
                </Link>
              </li>
            ))}
          </ul>
        </Aviso>
      )}
      {erro && <Aviso tipo="erro">{erro}</Aviso>}

      {!pedidos.length && (
        <p className="rounded-md border border-dashed border-border px-3 py-6 text-center text-sm text-muted-foreground">
          {temResultado ? 'Nenhum item marcado com quantidade. Marque os produtos na lista para montar os pedidos.' : 'Calcule a sugestão para montar os pedidos.'}
        </p>
      )}

      {pedidos.map((p) => (
        <section key={p.fornecedorId ?? 'sem'} className="space-y-1.5 rounded-md border border-border bg-muted/30 p-3" data-testid={`pedido-em-montagem-${p.fornecedorId ?? 'sem'}`}>
          <div className="flex items-baseline justify-between gap-2">
            <h3 className="font-semibold">{p.fornecedorNome}</h3>
            <span className="whitespace-nowrap font-semibold tabular-nums">{formatarMoeda(p.total)}</span>
          </div>
          <p className="text-xs text-muted-foreground">
            {p.itens.length} item(ns){p.fornecedorId ? ` · chega por volta de ${chegada(p.diasEntrega)}` : ''}
          </p>
          {p.pedidoMinimo != null && (
            <div data-testid={`pedido-minimo-${p.fornecedorId}`}>
              <div className="my-1 h-2 overflow-hidden rounded-full bg-muted" aria-hidden="true">
                <span className={cn('block h-full', p.total >= p.pedidoMinimo ? 'bg-emerald-600' : 'bg-amber-500')} style={{ width: `${Math.min(100, (p.total / p.pedidoMinimo) * 100)}%` }} />
              </div>
              {p.total >= p.pedidoMinimo ? (
                <p className="text-xs text-emerald-700 dark:text-emerald-300">Pedido mínimo de {formatarMoeda(p.pedidoMinimo)} atingido.</p>
              ) : (
                <p className="text-xs font-medium text-amber-700 dark:text-amber-300">
                  Faltam {formatarMoeda(p.pedidoMinimo - p.total)} para o pedido mínimo de {formatarMoeda(p.pedidoMinimo)}. O pedido pode ser gerado mesmo assim.
                </p>
              )}
            </div>
          )}
          {p.itensPeloCustoMedio > 0 && <p className="text-xs text-muted-foreground">{p.itensPeloCustoMedio} item(ns) pelo custo médio: confira o preço no pedido.</p>}
          {p.itensComProblema > 0 && <p className="text-xs font-medium text-destructive">{p.itensComProblema} item(ns) com quantidade quebrada: corrija na lista para gerar.</p>}
          {p.fornecedorId ? (
            <Button type="button" variant="outline" size="sm" disabled={gerando || !podeGerar || p.itensComProblema > 0} onClick={() => aoGerar(p.fornecedorId!)}>
              Gerar só o pedido de {p.fornecedorNome}
            </Button>
          ) : (
            <div className="space-y-1">
              <label htmlFor="fornecedor-dos-sem-fornecedor" className="block text-xs font-medium">
                Comprar estes itens de
              </label>
              <select id="fornecedor-dos-sem-fornecedor" name="fornecedor-dos-sem-fornecedor" className={classesCampo} value="" onChange={(e) => e.target.value && aoEscolherFornecedorDosSemFornecedor(e.target.value)}>
                <option value="">Escolha o fornecedor…</option>
                {fornecedoresAtivos.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.nome}
                  </option>
                ))}
              </select>
              <p className="text-xs text-muted-foreground">Sem fornecedor, estes itens não entram em nenhum pedido.</p>
            </div>
          )}
        </section>
      ))}

      <div className="space-y-2 border-t border-border pt-3">
        <p className="flex items-baseline justify-between gap-2">
          <span className="text-sm">
            {itens} item(ns) em {pedidos.length} pedido(s)
          </span>
          <span className="text-lg font-semibold tabular-nums" data-testid="total-em-montagem">
            {formatarMoeda(total)}
          </span>
        </p>
        {limite && limite.limite != null && (
          <div>
            <p className="text-xs text-muted-foreground">Limite de compras do mês</p>
            <div className="my-1 h-2.5 overflow-hidden rounded-full bg-muted" aria-hidden="true">
              <span className={cn('block h-full', passaDoLimite ? 'bg-destructive' : 'bg-emerald-600')} style={{ width: `${usoDoLimite}%` }} />
            </div>
            <p className={cn('text-xs', passaDoLimite ? 'font-semibold text-destructive' : 'text-muted-foreground')}>
              {formatarMoeda(limite.comprometido)} já comprometido + {formatarMoeda(total)} desta seleção, de {formatarMoeda(limite.limite)}.{' '}
              {passaDoLimite ? `Passa do saldo de ${formatarMoeda(saldo)}: a aprovação do pedido vai conferir.` : `Sobra ${formatarMoeda(saldo - total)}.`}
            </p>
          </div>
        )}
        <BotaoPrimario type="button" className="w-full" disabled={gerando || !podeGerar || !prontos.length} onClick={() => aoGerar()}>
          {gerando ? 'Gerando...' : prontos.length > 1 ? `Gerar ${prontos.length} pedidos em rascunho` : 'Gerar pedido em rascunho'}
        </BotaoPrimario>
        {!podeGerar && <p className="text-sm text-destructive">Sem permissão para criar pedido de compra (Compras: criar).</p>}
        <Button type="button" variant="outline" className="w-full" disabled={!temResultado} onClick={aoExportar}>
          Exportar planilha (CSV)
        </Button>
        <p className="text-xs text-muted-foreground">Os pedidos saem em rascunho. Revise e envie em Compras › Pedidos de compra.</p>
      </div>
    </aside>
  )
}
