'use client'

/**
 * Relatórios › Dashboard: vendas (dia, mês, ano), financeiro (pagar, receber, saldo),
 * compras (limite do mês, metas) e logística (separação). Dados de GET /relatorios/dashboard.
 */
import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { ProtegerRota } from '@/components/compartilhado/proteger-rota'
import { Button } from '@/components/ui/button'
import { TituloPagina } from '@/components/ui/titulo-pagina'
import { Aviso, mensagemDeErroApi } from '@/components/pessoas/comum'
import { clienteHttp } from '@/services/api'
import { formatarMoeda } from '@/lib/rh/folha'
import { cn } from '@/lib/utils'

type Vendas = { total: number; bruto: number; devolvido: number; pedidos: number; ticketMedio: number; anterior: number; variacao: number | null }
type Contas = Record<'emAberto' | 'vencidas' | 'venceHoje' | 'proximos7Dias', { valor: number; quantidade: number }>
type Dashboard = {
  geradoEm: string
  hoje: string
  vendas: { dia: Vendas; mes: Vendas; ano: Vendas & { porMes: { mes: string; total: number }[] } }
  contasAPagar: Contas
  contasAReceber: Contas
  saldoContas: { contas: { id: string; nome: string; saldo: number | null; limite: number }[]; total: number | null; disponivelComLimite: number | null }
  limiteCompras: { competencia: string; limite: number | null; comprometido: number; saldo: number | null; percentual: number | null; situacao: 'sem_limite' | 'ok' | 'alerta' | 'estourado'; pedidosNoMes: number }
  metasCompras: { definidas: number; atingidas: number; itens: { rotulo: string; meta: number | null; realizado: number | null; unidade: string; sentido: 'minimo' | 'maximo'; atingida: boolean | null }[] }
  logistica: { tempoMedioSeparacaoMin: number | null; tempoMedioEsperaMin: number | null; pedidosSeparadosMes: number; ordensConcluidasMes: number; emSeparacaoAgora: number; aguardandoSeparador: number }
}

const MESES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez']
const rotuloMes = (mes: string) => MESES[Number(mes.slice(5, 7)) - 1] ?? mes

function duracao(minutos: number | null): string {
  if (minutos == null) return '—'
  if (minutos < 1) return 'menos de 1 min'
  const h = Math.floor(minutos / 60)
  const m = Math.round(minutos % 60)
  return h ? `${h} h ${String(m).padStart(2, '0')} min` : `${m} min`
}

function Bloco({ titulo, children, link }: { titulo: string; children: React.ReactNode; link?: { href: string; rotulo: string } }) {
  return (
    <section className="space-y-3" aria-label={titulo}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-base font-semibold">{titulo}</h2>
        {link && (
          <Link href={link.href} className="text-sm font-medium text-primary underline-offset-2 hover:underline">
            {link.rotulo}
          </Link>
        )}
      </div>
      {children}
    </section>
  )
}

function Cartao({ titulo, children, className }: { titulo: string; children: React.ReactNode; className?: string }) {
  return (
    <div className={cn('space-y-2 rounded-lg border border-border bg-card p-4', className)}>
      <h3 className="text-sm font-medium text-muted-foreground">{titulo}</h3>
      {children}
    </div>
  )
}

/** Variação com seta e palavra (nunca só cor). */
function Variacao({ valor, contra }: { valor: number | null; contra: string }) {
  if (valor == null) return <p className="text-xs text-muted-foreground">Sem base de comparação ({contra}).</p>
  const alta = valor >= 0
  return (
    <p className={cn('text-xs font-medium', alta ? 'text-emerald-700 dark:text-emerald-400' : 'text-destructive')}>
      {alta ? '▲ Alta' : '▼ Queda'} de {Math.abs(valor).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}% {contra}
    </p>
  )
}

function CartaoVendas({ titulo, v, contra }: { titulo: string; v: Vendas; contra: string }) {
  return (
    <Cartao titulo={titulo}>
      <p className="text-2xl font-semibold tabular-nums">{formatarMoeda(v.total)}</p>
      <p className="text-sm text-muted-foreground">
        {v.pedidos} pedido(s) · ticket médio {formatarMoeda(v.ticketMedio)}
        {v.devolvido > 0 && ` · devoluções −${formatarMoeda(v.devolvido)}`}
      </p>
      <Variacao valor={v.variacao} contra={contra} />
    </Cartao>
  )
}

/** Evolução das vendas no ano: uma série, uma cor; valor ao passar o mouse e em tabela. */
function GraficoVendasAno({ porMes }: { porMes: { mes: string; total: number }[] }) {
  const [foco, setFoco] = useState<number | null>(null)
  const maximo = Math.max(1, ...porMes.map((m) => m.total))
  return (
    <div className="space-y-2">
      <p className="text-xs text-muted-foreground" aria-live="polite">
        {foco != null ? `${rotuloMes(porMes[foco].mes)}: ${formatarMoeda(porMes[foco].total)}` : 'Vendas por mês no ano (passe o mouse ou o foco nas barras).'}
      </p>
      <div className="flex h-32 items-end gap-[2px] border-b border-border" role="img" aria-label={`Vendas por mês: ${porMes.map((m) => `${rotuloMes(m.mes)} ${formatarMoeda(m.total)}`).join(', ')}`}>
        {porMes.map((m, i) => (
          <button
            key={m.mes}
            type="button"
            className="group flex h-full min-w-0 flex-1 items-end justify-center px-[2px] focus:outline-none"
            onMouseEnter={() => setFoco(i)}
            onMouseLeave={() => setFoco(null)}
            onFocus={() => setFoco(i)}
            onBlur={() => setFoco(null)}
            aria-label={`${rotuloMes(m.mes)}: ${formatarMoeda(m.total)}`}
          >
            <span
              className={cn('block w-full max-w-8 rounded-t bg-primary transition-opacity', foco != null && foco !== i ? 'opacity-40' : 'opacity-100')}
              style={{ height: `${m.total > 0 ? Math.max(2, (m.total / maximo) * 100) : 0}%` }}
            />
          </button>
        ))}
      </div>
      <div className="flex gap-[2px]" aria-hidden>
        {porMes.map((m) => (
          <span key={m.mes} className="flex-1 text-center text-[11px] text-muted-foreground">
            {rotuloMes(m.mes)}
          </span>
        ))}
      </div>
      <details className="text-sm">
        <summary className="cursor-pointer text-xs text-muted-foreground">Ver em tabela</summary>
        <table className="mt-2 w-full text-sm">
          <caption className="sr-only">Vendas por mês</caption>
          <tbody>
            {porMes.map((m) => (
              <tr key={m.mes} className="border-b border-border last:border-0">
                <th scope="row" className="py-1 text-left font-normal capitalize">
                  {rotuloMes(m.mes)}
                </th>
                <td className="py-1 text-right tabular-nums">{formatarMoeda(m.total)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </div>
  )
}

function CartaoContas({ titulo, c, verbo }: { titulo: string; c: Contas; verbo: string }) {
  return (
    <Cartao titulo={titulo}>
      <p className="text-2xl font-semibold tabular-nums">{formatarMoeda(c.emAberto.valor)}</p>
      <p className="text-sm text-muted-foreground">{c.emAberto.quantidade} título(s) em aberto</p>
      <dl className="space-y-1 text-sm">
        <div className="flex justify-between gap-2">
          <dt className={c.vencidas.quantidade ? 'font-semibold text-destructive' : ''}>{c.vencidas.quantidade ? '⚠ Vencidas' : 'Vencidas'}</dt>
          <dd className={cn('tabular-nums', c.vencidas.quantidade && 'font-semibold text-destructive')}>
            {formatarMoeda(c.vencidas.valor)} ({c.vencidas.quantidade})
          </dd>
        </div>
        <div className="flex justify-between gap-2">
          <dt>{verbo} hoje</dt>
          <dd className="tabular-nums">
            {formatarMoeda(c.venceHoje.valor)} ({c.venceHoje.quantidade})
          </dd>
        </div>
        <div className="flex justify-between gap-2">
          <dt>Próximos 7 dias</dt>
          <dd className="tabular-nums">
            {formatarMoeda(c.proximos7Dias.valor)} ({c.proximos7Dias.quantidade})
          </dd>
        </div>
      </dl>
    </Cartao>
  )
}

const ROTULO_SITUACAO = { sem_limite: 'Sem limite definido', ok: 'Dentro do limite', alerta: 'Perto do limite', estourado: 'Limite estourado' } as const

function Conteudo() {
  const [dados, setDados] = useState<Dashboard | null>(null)
  const [erro, setErro] = useState('')
  const [carregando, setCarregando] = useState(true)

  const carregar = useCallback(async () => {
    setCarregando(true)
    setErro('')
    try {
      const { data } = await clienteHttp.get<Dashboard>('/relatorios/dashboard')
      setDados(data)
    } catch (falha) {
      setErro(mensagemDeErroApi(falha, 'Não foi possível carregar o dashboard.'))
    } finally {
      setCarregando(false)
    }
  }, [])

  useEffect(() => {
    void carregar()
  }, [carregar])

  return (
    <div className="min-w-0 space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <TituloPagina caminho="Relatórios > Dashboard">Dashboard</TituloPagina>
        <div className="flex items-center gap-3">
          {dados && (
            <p className="text-xs text-muted-foreground">
              Atualizado às {new Date(dados.geradoEm).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}
            </p>
          )}
          <Button type="button" variant="outline" size="sm" onClick={() => void carregar()} disabled={carregando}>
            {carregando ? 'Atualizando...' : 'Atualizar'}
          </Button>
        </div>
      </div>
      {erro && <Aviso tipo="erro">{erro}</Aviso>}
      {!dados && carregando && <p className="text-sm text-muted-foreground">Carregando…</p>}

      {dados && (
        <>
          <Bloco titulo="Vendas" link={{ href: '/pedidos-venda', rotulo: 'Ver pedidos de venda' }}>
            <div className="grid gap-3 md:grid-cols-3">
              <CartaoVendas titulo="Vendas do dia" v={dados.vendas.dia} contra="em relação a ontem" />
              <CartaoVendas titulo="Vendas neste mês" v={dados.vendas.mes} contra="em relação ao mês passado até o mesmo dia" />
              <Cartao titulo="Vendas neste ano">
                <p className="text-2xl font-semibold tabular-nums">{formatarMoeda(dados.vendas.ano.total)}</p>
                <p className="text-sm text-muted-foreground">
                  {dados.vendas.ano.pedidos} pedido(s) · ticket médio {formatarMoeda(dados.vendas.ano.ticketMedio)}
                </p>
                <Variacao valor={dados.vendas.ano.variacao} contra="em relação ao ano passado até a mesma data" />
                <GraficoVendasAno porMes={dados.vendas.ano.porMes} />
              </Cartao>
            </div>
            <p className="text-xs text-muted-foreground">Vendas = pedidos de venda do período menos as devoluções já recebidas.</p>
          </Bloco>

          <Bloco titulo="Financeiro">
            <div className="grid gap-3 md:grid-cols-3">
              <div className="space-y-1">
                <CartaoContas titulo="Contas a pagar" c={dados.contasAPagar} verbo="Vence" />
                <Link href="/contas-a-pagar" className="text-sm font-medium text-primary underline-offset-2 hover:underline">
                  Abrir contas a pagar
                </Link>
              </div>
              <div className="space-y-1">
                <CartaoContas titulo="Contas a receber" c={dados.contasAReceber} verbo="Vence" />
                <Link href="/contas-a-receber" className="text-sm font-medium text-primary underline-offset-2 hover:underline">
                  Abrir contas a receber
                </Link>
              </div>
              <Cartao titulo="Saldo em contas">
                <p className={cn('text-2xl font-semibold tabular-nums', dados.saldoContas.total != null && dados.saldoContas.total < 0 && 'text-destructive')}>{dados.saldoContas.total == null ? '—' : formatarMoeda(dados.saldoContas.total)}</p>
                <ul className="space-y-1 text-sm">
                  {dados.saldoContas.contas.map((c) => (
                    <li key={c.id} className="flex justify-between gap-2">
                      <span className="min-w-0 truncate">{c.nome}</span>
                      <span className={cn('tabular-nums', c.saldo != null && c.saldo < 0 && 'text-destructive')}>{c.saldo == null ? '—' : formatarMoeda(c.saldo)}</span>
                    </li>
                  ))}
                  {!dados.saldoContas.contas.length && <li className="text-muted-foreground">Nenhuma conta cadastrada.</li>}
                </ul>
                <p className="text-xs text-muted-foreground">
                  {dados.saldoContas.disponivelComLimite == null ? 'Saldo indisponível: o cadastro ainda não registra saldo inicial.' : `Com o limite de cheque especial: ${formatarMoeda(dados.saldoContas.disponivelComLimite)} disponível.`}
                </p>
              </Cartao>
            </div>
          </Bloco>

          <Bloco titulo="Compras" link={{ href: '/configuracoes?aba=compras&secao=limites', rotulo: 'Configurar limite e metas' }}>
            <div className="grid gap-3 md:grid-cols-2">
              <Cartao titulo="Limite do mês usado">
                {dados.limiteCompras.limite == null ? (
                  <>
                    <p className="text-2xl font-semibold tabular-nums">{formatarMoeda(dados.limiteCompras.comprometido)}</p>
                    <p className="text-sm text-muted-foreground">comprometido · sem limite definido em Configurações › Compras</p>
                  </>
                ) : (
                  <>
                    <p className="text-2xl font-semibold tabular-nums">{dados.limiteCompras.percentual?.toLocaleString('pt-BR', { maximumFractionDigits: 0 })}%</p>
                    <div className="h-2 w-full overflow-hidden rounded-full bg-muted" aria-hidden>
                      <div
                        className={cn('h-full rounded-full', dados.limiteCompras.situacao === 'estourado' ? 'bg-destructive' : dados.limiteCompras.situacao === 'alerta' ? 'bg-amber-500' : 'bg-emerald-600')}
                        style={{ width: `${Math.min(100, dados.limiteCompras.percentual ?? 0)}%` }}
                      />
                    </div>
                    <p className="text-sm">
                      {formatarMoeda(dados.limiteCompras.comprometido)} de {formatarMoeda(dados.limiteCompras.limite)} · saldo{' '}
                      <strong className={(dados.limiteCompras.saldo ?? 0) < 0 ? 'text-destructive' : ''}>{formatarMoeda(dados.limiteCompras.saldo ?? 0)}</strong>
                    </p>
                  </>
                )}
                <p
                  className={cn(
                    'text-sm font-medium',
                    dados.limiteCompras.situacao === 'estourado' ? 'text-destructive' : dados.limiteCompras.situacao === 'alerta' ? 'text-amber-700' : 'text-muted-foreground'
                  )}
                >
                  {dados.limiteCompras.situacao === 'estourado' ? '⚠ ' : ''}
                  {ROTULO_SITUACAO[dados.limiteCompras.situacao]} · {dados.limiteCompras.pedidosNoMes} pedido(s) aprovado(s) no mês
                </p>
              </Cartao>
              <Cartao titulo="Metas de compras">
                {dados.metasCompras.itens.length ? (
                  <>
                    <p className="text-2xl font-semibold tabular-nums">
                      {dados.metasCompras.atingidas} de {dados.metasCompras.itens.length}
                      <span className="ml-2 text-sm font-normal text-muted-foreground">atingidas</span>
                    </p>
                    <ul className="space-y-1 text-sm">
                      {dados.metasCompras.itens.map((m) => (
                        <li key={m.rotulo} className="flex justify-between gap-2">
                          <span className="min-w-0">{m.rotulo}</span>
                          <span className={cn('shrink-0 tabular-nums', m.atingida === false ? 'font-semibold text-destructive' : m.atingida ? 'text-emerald-700 dark:text-emerald-400' : 'text-muted-foreground')}>
                            {m.atingida === true ? '✓ ' : m.atingida === false ? '✗ ' : ''}
                            {m.realizado == null ? 'sem dados' : m.unidade === 'R$' ? formatarMoeda(m.realizado) : `${m.realizado.toLocaleString('pt-BR')} ${m.unidade}`}
                            <span className="text-muted-foreground">
                              {' '}/ {m.sentido === 'minimo' ? '≥' : '≤'} {m.unidade === 'R$' ? formatarMoeda(m.meta ?? 0) : `${m.meta?.toLocaleString('pt-BR')} ${m.unidade}`}
                            </span>
                          </span>
                        </li>
                      ))}
                    </ul>
                  </>
                ) : (
                  <p className="text-sm text-muted-foreground">Nenhuma meta definida. Configure em Configurações › Compras › Metas de compras.</p>
                )}
              </Cartao>
            </div>
          </Bloco>

          <Bloco titulo="Logística" link={{ href: '/entregas', rotulo: 'Ver entregas e retiradas' }}>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <Cartao titulo="Tempo médio de separação">
                <p className="text-2xl font-semibold tabular-nums">{duracao(dados.logistica.tempoMedioSeparacaoMin)}</p>
                <p className="text-sm text-muted-foreground">Por pedido, do início ao fim da bipagem, neste mês.</p>
              </Cartao>
              <Cartao titulo="Espera até começar a separar">
                <p className="text-2xl font-semibold tabular-nums">{duracao(dados.logistica.tempoMedioEsperaMin)}</p>
                <p className="text-sm text-muted-foreground">Do pedido liberado até alguém começar, neste mês.</p>
              </Cartao>
              <Cartao titulo="Pedidos separados este mês">
                <p className="text-2xl font-semibold tabular-nums">{dados.logistica.pedidosSeparadosMes}</p>
                <p className="text-sm text-muted-foreground">{dados.logistica.ordensConcluidasMes} ordem(ns) de separação concluída(s).</p>
              </Cartao>
              <Cartao titulo="Agora">
                <p className="text-2xl font-semibold tabular-nums">{dados.logistica.emSeparacaoAgora}</p>
                <p className="text-sm text-muted-foreground">
                  pedido(s) em separação · {dados.logistica.aguardandoSeparador} aguardando{' '}
                  <Link href="/separacao" className="font-medium text-primary underline-offset-2 hover:underline">
                    ver fila
                  </Link>
                </p>
              </Cartao>
            </div>
          </Bloco>
        </>
      )}
    </div>
  )
}

export default function PaginaDashboard() {
  return (
    <ProtegerRota chaveDaPagina="dashboard">
      <Conteudo />
    </ProtegerRota>
  )
}
