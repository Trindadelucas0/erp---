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
import { tituloParcelasDoPedido } from '@/lib/receber-pagamento-orcamento'
import { clienteHttp } from '@/services/api'
import { CardEntregaPedido } from '@/components/pedidos-venda/card-entrega-pedido'
import { entregaSemEndereco } from '@/lib/orcamento-layout'
import { hojeDataCivil, retiradaVencida } from '@/lib/entrega-agendada'
import { extrairMensagemApi } from '@/lib/extrair-mensagem-api'
import type { EnderecoOrcamento } from '@/lib/orcamento-api'
import type { CalculoFreteSalvo } from '@/lib/frete'
import { AndamentoPedido, BlocosPedido, DevolucoesPedido, HistoricoPedido, ItensPedido, ResumoPedido, Selo, tomDaEtapa } from '@/components/pedidos-venda/detalhe-pedido'
import type { DetalhePedidoVenda } from '@/lib/servidor/pedido-venda-detalhe'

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
  const [detalhe, setDetalhe] = useState<DetalhePedidoVenda | null>(null)
  const [falha, setFalha] = useState('')
  const carregar = useCallback(() => {
    setFalha('')
    void Promise.all([
      clienteHttp.get<{ pedido: Pedido }>(`/pedidos-venda/${id}`),
      clienteHttp.get<{ detalhe: DetalhePedidoVenda }>(`/pedidos-venda/${id}/detalhe`),
    ])
      .then(([p, d]) => {
        setPedido(p.data.pedido)
        setDetalhe(d.data.detalhe)
      })
      .catch((erro) => setFalha(extrairMensagemApi(erro, 'Não foi possível carregar o pedido.')))
  }, [id])
  useEffect(() => { carregar() }, [carregar])
  const voltar = <Button variant="ghost" onClick={() => router.push('/pedidos-venda')}><ArrowLeft className="size-4"/>Voltar</Button>
  if (falha) return <div className="space-y-4">{voltar}<p role="alert" className="text-sm font-medium text-destructive">{falha}</p></div>
  if (!pedido || !detalhe) return <p className="text-sm text-muted-foreground">Carregando pedido…</p>
  const parteARetirar = detalhe.partes.find((p) => p.paraNota.prazoEntrega === 'a_retirar')
  return (
    <div className="space-y-4">
      {voltar}
      <TituloPagina
        caminho="Vendas > Pedidos de venda"
        subtitulo={`Origem: orçamento ${pedido.orcamento.numero}${detalhe.criadoEm ? ` · Vendido em ${dataHora(detalhe.criadoEm)}` : ''}`}
        aoLadoDoTitulo={<span id="pedido-situacao"><Selo tom={tomDaEtapa(detalhe.etapa)}>{detalhe.etapaRotulo}</Selo></span>}
      >
        Pedido de venda {pedido.numero}
      </TituloPagina>
      <ResumoPedido d={detalhe} />
      <AndamentoPedido d={detalhe} />
      {/* Pedido com mais de um tipo de entrega: o prazo de retirada é da parte "A retirar". */}
      <CardRetiradaVencida id={id} pedido={parteARetirar ? { ...pedido, ...parteARetirar.paraNota, numero: pedido.numero, status: parteARetirar.paraNota.status ?? undefined } : pedido} aoMudar={carregar} />
      <BlocosPedido d={detalhe} />
      {detalhe.partes.length ? (
        <>
          <CardPadrao compacto titulo="Tipos de entrega deste pedido">
            <p className="mb-3 text-sm text-muted-foreground">Um pagamento só. Cada tipo de entrega é separado, sai do estoque e tem a sua nota fiscal por conta própria.</p>
            <ul className="space-y-2" aria-label="Tipos de entrega deste pedido">
              {detalhe.partes.map((p) => (
                <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 rounded-md border px-3 py-2 text-sm">
                  <span>
                    <strong>{p.rotulo}</strong> · {p.quantidadeItens} {p.quantidadeItens === 1 ? 'item' : 'itens'} · {formatarMoeda(p.total)}
                    <span className="block text-muted-foreground">
                      {p.material}
                      {p.agendadaPara ? ` · Entrega em ${p.agendadaPara.split('-').reverse().join('/')}` : ''}
                      {p.retirarAte ? ` · Retirar até ${p.retirarAte.split('-').reverse().join('/')}` : ''}
                      {p.notaNumero ? ` · Nota nº ${p.notaNumero}` : ` · Nota sai ${p.notaQuando}`}
                    </span>
                    {p.aviso ? <span className="block text-amber-700">Aviso da logística: {p.aviso}</span> : null}
                  </span>
                  <Selo tom={tomDaEtapa(p.etapa)}>{p.etapaRotulo}</Selo>
                </li>
              ))}
            </ul>
          </CardPadrao>
          {detalhe.partes.map((p) => (
            <CardNotaPedido key={p.id} parte={p.rotulo} pedido={p.paraNota} aoMudar={carregar} />
          ))}
        </>
      ) : (
        <CardNotaPedido pedido={{ ...pedido, id }} aoMudar={carregar} />
      )}
      {pedido.endereco && pedido.prazoEntrega && !entregaSemEndereco(pedido.prazoEntrega) ? (
        <CardEntregaPedido endereco={pedido.endereco} calculoFrete={pedido.calculoFrete} valorFrete={pedido.valorFrete} />
      ) : null}
      {pedido.parcelasPagamento?.length ?<CardPadrao compacto titulo={tituloParcelasDoPedido({ ...pedido, formaPaga: pedido.pagamento?.forma })}><ul className="space-y-2">{pedido.parcelasPagamento.map((p) => <li key={p.numero} className="flex flex-wrap justify-between gap-2 text-sm"><span>Parcela {p.numero} · Vencimento {p.vencimento.split('-').reverse().join('/')}</span><strong>{formatarMoeda(p.valor)}</strong></li>)}</ul></CardPadrao> : null}
      <ItensPedido d={detalhe} />
      <DevolucoesPedido d={detalhe} />
      <HistoricoPedido d={detalhe} />
    </div>
  )
}

export default function PaginaPedidoVenda({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params)
  return <ProtegerRota chaveDaPagina="pedidos-venda"><Conteudo id={id}/></ProtegerRota>
}
