'use client'

import { use, useCallback, useEffect, useState } from 'react'
import { CardNotaPedido, type InfoNotaPedido } from '@/components/pedidos-venda/card-nota-pedido'
import { useRouterComTransicao as useRouter } from '@/components/compartilhado/provedor-transicao-telas'
import { ArrowLeft } from 'lucide-react'
import { ProtegerRota } from '@/components/compartilhado/proteger-rota'
import { Button } from '@/components/ui/button'
import { CardPadrao } from '@/components/ui/card-padrao'
import { TituloPagina } from '@/components/ui/titulo-pagina'
import { formatarMoeda } from '@/lib/pedido-compra-shared'
import { rotuloCondicaoPagamento, tituloParcelasDoPedido } from '@/lib/receber-pagamento-orcamento'
import { rotuloFormas } from '@/lib/financeiro/condicoes-pagamento'
import { clienteHttp } from '@/services/api'
import { CardEntregaPedido } from '@/components/pedidos-venda/card-entrega-pedido'
import { entregaSemEndereco } from '@/lib/orcamento-layout'
import { hojeDataCivil, retiradaVencida, textoPrazoRetirada } from '@/lib/entrega-agendada'
import { extrairMensagemApi } from '@/lib/extrair-mensagem-api'
import type { EnderecoOrcamento } from '@/lib/orcamento-api'
import type { CalculoFreteSalvo } from '@/lib/frete'

type Pedido = {
  numero: string
  data: string
  clienteNome: string
  condicaoPagamento: string
  condicaoPagamentoNome?: string | null
  formasPagamento?: string[]
  parametroBoletoNome?: string | null
  prazosBoleto?: number[]
  parcelasCredito?: number | null
  parcelasPagamento?: Array<{ numero: number; dias: number; valor: number; vencimento: string }> | null
  total: number
  totalSt: number
  orcamento: { numero: string }
  prazoEntrega?: string | null
  /** "A retirar": data limite para o cliente retirar (Parâmetros de vendas). */
  retirarAte?: string | null
  endereco?: EnderecoOrcamento | null
  calculoFrete?: CalculoFreteSalvo | null
  valorFrete?: number
  pagamento?: (NonNullable<InfoNotaPedido['pagamento']> & { forma?: string }) | null
  saidaEstoque?: InfoNotaPedido['saidaEstoque']
  notaFiscal?: InfoNotaPedido['notaFiscal']
  status?: string
  estoqueBaixado?: boolean
  retiradaSolicitadaEm?: string | null
  /** Supervisor liberou a retirada depois do prazo vencido. */
  retiradaLiberada?: { em: string; por: string } | null
  /** Devolvido sozinho porque o cliente não retirou no prazo (o valor pago virou crédito). */
  devolvidoPorPrazo?: { em: string; devolucaoNumero?: string | number; credito?: { codigo?: string; valor?: number } | null } | null
  itens: Array<{ id: string; codigo: string; descricao: string; marca: string; quantidade: number; unidade: string; precoUnitario: number; percentualDesconto: number; valorSt: number; total: number }>
}

const dataHora = (iso: string) => new Date(iso).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })

/** Pedido "A retirar" com o prazo vencido: aviso, botão do supervisor ou o registro da devolução. */
function CardRetiradaVencida({ id, pedido, aoMudar }: { id: string; pedido: Pedido; aoMudar: () => void }) {
  const [liberando, setLiberando] = useState(false)
  const [mensagem, setMensagem] = useState<{ texto: string; erro: boolean } | null>(null)
  const devolvido = pedido.devolvidoPorPrazo
  const liberada = pedido.retiradaLiberada
  const bloqueada = retiradaVencida(pedido as unknown as Record<string, unknown>, hojeDataCivil())
  if (!devolvido && !liberada && !bloqueada) return null

  async function liberar() {
    setLiberando(true)
    setMensagem(null)
    try {
      await clienteHttp.post(`/pedidos-venda/${id}/liberar-retirada`, {})
      setMensagem({ texto: 'Retirada liberada.', erro: false })
      aoMudar()
    } catch (erro) {
      setMensagem({ texto: extrairMensagemApi(erro, 'Não foi possível liberar a retirada.'), erro: true })
    } finally {
      setLiberando(false)
    }
  }

  return (
    <CardPadrao compacto titulo="Prazo de retirada">
      {devolvido ? (
        <p className="text-sm">
          Pedido devolvido automaticamente em {dataHora(devolvido.em)} porque o cliente não retirou no prazo
          {devolvido.devolucaoNumero ? ` (devolução nº ${devolvido.devolucaoNumero})` : ''}.
          {devolvido.credito?.valor
            ? ` O valor pago, ${formatarMoeda(devolvido.credito.valor)}, virou crédito do cliente (Contas a pagar${devolvido.credito.codigo ? ` ${devolvido.credito.codigo}` : ''}, tipo “Crédito do cliente”).`
            : ' Não havia valor pago para virar crédito.'}
        </p>
      ) : liberada ? (
        <p className="text-sm">
          Retirada liberada por {liberada.por || 'supervisor'} em {dataHora(liberada.em)}, depois do prazo vencido.
        </p>
      ) : (
        <div className="space-y-3">
          <p role="alert" className="text-sm font-medium text-destructive">
            Prazo de retirada vencido: a entrega está bloqueada (balcão e totem). Um supervisor precisa liberar.
          </p>
          <Button type="button" name="liberar-retirada" onClick={() => void liberar()} disabled={liberando}>
            {liberando ? 'Liberando…' : 'Liberar retirada'}
          </Button>
        </div>
      )}
      {mensagem ? (
        <p role={mensagem.erro ? 'alert' : 'status'} className={mensagem.erro ? 'mt-2 text-sm text-destructive' : 'mt-2 text-sm text-emerald-600 dark:text-emerald-400'}>
          {mensagem.texto}
        </p>
      ) : null}
    </CardPadrao>
  )
}

function Conteudo({ id }: { id: string }) {
  const router = useRouter()
  const [pedido, setPedido] = useState<Pedido | null>(null)
  const carregar = useCallback(() => {
    void clienteHttp.get<{ pedido: Pedido }>(`/pedidos-venda/${id}`).then((r) => setPedido(r.data.pedido))
  }, [id])
  useEffect(() => { carregar() }, [carregar])
  if (!pedido) return <p className="text-sm text-muted-foreground">Carregando pedido…</p>
  const retirada = textoPrazoRetirada(pedido.retirarAte, hojeDataCivil(), Boolean(pedido.saidaEstoque))
  return (
    <div className="space-y-4">
      <Button variant="ghost" onClick={() => router.push('/pedidos-venda')}><ArrowLeft className="size-4"/>Voltar</Button>
      <TituloPagina caminho="Vendas > Pedidos de venda" subtitulo={`Origem: orçamento ${pedido.orcamento.numero}`}>Pedido de venda {pedido.numero}</TituloPagina>
      <CardPadrao compacto titulo="Dados do pedido"><div className="grid gap-3 sm:grid-cols-3"><div><span className="text-xs text-muted-foreground">Cliente</span><p>{pedido.clienteNome}</p></div><div><span className="text-xs text-muted-foreground">Data</span><p>{pedido.data.split('-').reverse().join('/')}</p></div><div><span className="text-xs text-muted-foreground">Condição</span><p>{pedido.condicaoPagamentoNome ? `${pedido.condicaoPagamentoNome} (${rotuloFormas(pedido.formasPagamento ?? [])})` : rotuloCondicaoPagamento(pedido.condicaoPagamento)}{pedido.parcelasCredito ? ` · ${pedido.condicaoPagamentoNome ? 'crédito até ' : ''}${pedido.parcelasCredito}x` : ''}</p>{pedido.parametroBoletoNome ? <p className="text-sm">{pedido.parametroBoletoNome} · {pedido.prazosBoleto?.join('/')} dias</p> : null}</div>{retirada ? <div><span className="text-xs text-muted-foreground">Retirar até</span><p className={retirada.includes('vencido') ? 'font-medium text-destructive' : undefined}>{retirada}</p></div> : null}</div></CardPadrao>
      <CardRetiradaVencida id={id} pedido={pedido} aoMudar={carregar} />
      <CardNotaPedido pedido={{ ...pedido, id }} aoMudar={carregar} />
      {pedido.endereco && pedido.prazoEntrega && !entregaSemEndereco(pedido.prazoEntrega) ? (
        <CardEntregaPedido endereco={pedido.endereco} calculoFrete={pedido.calculoFrete} valorFrete={pedido.valorFrete} />
      ) : null}
      {pedido.parcelasPagamento?.length ?<CardPadrao compacto titulo={tituloParcelasDoPedido({ ...pedido, formaPaga: pedido.pagamento?.forma })}><ul className="space-y-2">{pedido.parcelasPagamento.map((p) => <li key={p.numero} className="flex flex-wrap justify-between gap-2 text-sm"><span>Parcela {p.numero} · Vencimento {p.vencimento.split('-').reverse().join('/')}</span><strong>{formatarMoeda(p.valor)}</strong></li>)}</ul></CardPadrao> : null}
      <CardPadrao compacto titulo="Itens">
        <div className="overflow-x-auto"><table className="w-full text-sm"><thead><tr className="border-b text-left text-muted-foreground"><th className="p-2">Produto</th><th className="p-2">Qtd.</th><th className="p-2">Un.</th><th className="p-2 text-right">Preço</th><th className="p-2 text-right">Desc.</th><th className="p-2 text-right">ST</th><th className="p-2 text-right">Total</th></tr></thead><tbody>{pedido.itens.map((item) => <tr key={item.id} className="border-b"><td className="p-2"><strong>{item.descricao}</strong><br/><span className="text-xs text-muted-foreground">{item.codigo}{item.marca ? ` · ${item.marca}` : ''}</span></td><td className="p-2">{item.quantidade}</td><td className="p-2">{item.unidade}</td><td className="p-2 text-right">{formatarMoeda(item.precoUnitario)}</td><td className="p-2 text-right">{item.percentualDesconto}%</td><td className="p-2 text-right">{formatarMoeda(item.valorSt)}</td><td className="p-2 text-right font-medium">{formatarMoeda(item.total)}</td></tr>)}</tbody></table></div>
        <div className="mt-4 flex justify-end gap-6 border-t pt-3"><span>Total de ST: {formatarMoeda(pedido.totalSt)}</span><strong>Total: {formatarMoeda(pedido.total)}</strong></div>
      </CardPadrao>
    </div>
  )
}

export default function PaginaPedidoVenda({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params)
  return <ProtegerRota chaveDaPagina="pedidos-venda"><Conteudo id={id}/></ProtegerRota>
}
