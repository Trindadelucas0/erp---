'use client'

import { Suspense, useCallback, useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { useParams, useSearchParams } from 'next/navigation'
import { ProtegerRota } from '@/components/compartilhado/proteger-rota'
import { SeloCteVinculado } from '@/components/entrada-notas/cte-vinculado'
import { DiferencaDaContagem } from '@/components/entrada-notas/diferenca-da-contagem'
import { DocumentoDaNota } from '@/components/entrada-notas/documento-da-nota'
import { ItensDaNota } from '@/components/entrada-notas/itens-da-nota'
import { NegociacaoResumo } from '@/components/entrada-notas/negociacao-resumo'
import { ContagemEmAndamento, ContasDaNota, NotaConcluida, OrdensDeGuarda } from '@/components/entrada-notas/nota-depois-do-preparo'
import { CorrigirPagamento, PagamentoParaConferir, PrepararNota, Vencimentos } from '@/components/entrada-notas/preparar-nota'
import { RecusarNota } from '@/components/entrada-notas/recusar-nota'
import { TabelaResultadoContagem } from '@/components/entrada-notas/tabela-resultado-contagem'
import type { ExecutarNaNota, NotaAberta, PedidoDisponivel } from '@/components/entrada-notas/tipos-da-nota'
import { Abas } from '@/components/ui/abas'
import { Button } from '@/components/ui/button'
import { CardPadrao } from '@/components/ui/card-padrao'
import { classesCampo } from '@/components/ui/classes-campo'
import { TituloPagina } from '@/components/ui/titulo-pagina'
import { mascaraCnpj, mascaraCpf } from '@/lib/documentos'
import { dataBr, moeda, rotuloDestino } from '@/lib/entrada-notas'
import { extrairMensagemApi } from '@/lib/extrair-mensagem-api'
import { cn } from '@/lib/utils'
import { clienteHttp } from '@/services/api'

type Aba = 'agora' | 'itens' | 'pedido' | 'pagamento' | 'chegada' | 'historico'
const ABAS: { id: Aba; rotulo: string }[] = [
  { id: 'agora', rotulo: 'Agora' },
  { id: 'itens', rotulo: 'Itens' },
  { id: 'pedido', rotulo: 'Pedido e preços' },
  { id: 'pagamento', rotulo: 'Pagamento' },
  { id: 'chegada', rotulo: 'Chegada e contagem' },
  { id: 'historico', rotulo: 'Histórico' },
]
/** Links antigos continuam abrindo a aba certa. */
const ABA_ANTIGA: Record<string, Aba> = { cadastro: 'itens', negociacao: 'pedido', lancamento: 'agora' }
const abaDaUrl = (v: string | null): Aba => ABAS.find((a) => a.id === v)?.id ?? ABA_ANTIGA[v ?? ''] ?? 'agora'

type Resposta = { nota: NotaAberta; pedidosDisponiveis?: PedidoDisponivel[]; itensRepetidos?: number }

/** Etapas do caminho desta nota e em qual ela está. */
function etapasDaNota(nota: NotaAberta): { etapas: string[]; atual: number } {
  if (nota.semEstoque === 'ja_recebida') return { etapas: ['Preparar', 'Já recebida antes', 'Contas a pagar'], atual: 3 }
  if (nota.destino !== 'revenda') {
    return { etapas: ['Preparar', 'Recebimento', 'Contas a pagar'], atual: nota.situacaoCompra === 'concluido' ? 3 : nota.fila === 'receber' ? 1 : 0 }
  }
  const atual = { resolver: 0, receber: 1, conferencia: 2, diferenca: 3, guardar: 4, concluidas: 5, recusadas: 0 }[nota.fila]
  const houveDiferenca = atual === 3 || !!nota.divergenciaAceita || !!nota.devolucao
  const diferenca = houveDiferenca ? 'Diferença' : atual > 3 ? 'Sem diferença' : 'Diferença, se houver'
  return { etapas: ['Preparar', 'Chegada', 'Contagem', diferenca, 'Entrada e guarda'], atual }
}

function Etapas({ nota }: { nota: NotaAberta }) {
  if (nota.fila === 'recusadas') return null
  const { etapas, atual } = etapasDaNota(nota)
  return (
    <ol aria-label="Etapas da nota" className="flex flex-wrap gap-2 text-sm">
      {etapas.map((e, i) => {
        const feita = i < atual
        const agora = i === atual
        return (
          <li key={e} aria-current={agora ? 'step' : undefined} className={cn('rounded-md border px-3 py-1.5', agora ? 'border-primary bg-primary/10 font-medium' : feita ? 'border-border bg-muted' : 'border-border text-muted-foreground')}>
            {i + 1}. {e}
            {agora ? ' (agora)' : feita ? ' (feito)' : ''}
          </li>
        )
      })}
    </ol>
  )
}

function Resumo({ nota }: { nota: NotaAberta }) {
  const doc = nota.documentoEmitente ?? ''
  const linhas: [string, string][] = [
    ['Fornecedor', nota.fornecedor?.nome || nota.nomeEmitente || 'não informado'],
    ['CNPJ ou CPF', doc ? (doc.length === 11 ? mascaraCpf(doc) : mascaraCnpj(doc)) : 'não informado'],
    ['Emissão', dataBr(nota.dataEmissao)],
    ['Valor da nota', moeda(nota.valorTotal)],
    ['Destino', `${rotuloDestino(nota.destino)}${nota.destinoConfirmado ? '' : ' (a confirmar)'}`],
    ['Pedido de compra', nota.pedidoCompraNumero ? `nº ${nota.pedidoCompraNumero}` : 'sem pedido'],
    ...(nota.transportadora ? ([['Transportadora', nota.transportadora]] as [string, string][]) : []),
    ...(nota.volumes ? ([['Volumes', String(nota.volumes)]] as [string, string][]) : []),
    ['Frete', nota.frete.pagador],
    ...(nota.frete.pagoPelaEmpresa && !nota.frete.ctes.length ? ([['CT-e do frete', 'nenhum vinculado ainda']] as [string, string][]) : []),
    ['Série', nota.serie || 'não informada'],
    ['Chave', nota.chaveNfe],
  ]
  return (
    <CardPadrao titulo="Resumo" compacto>
      <dl className="grid gap-x-4 gap-y-2 text-sm sm:grid-cols-2 lg:grid-cols-1">
        {linhas.map(([rotulo, valor]) => (
          <div key={rotulo} className="min-w-0">
            <dt className="text-muted-foreground">{rotulo}</dt>
            <dd className="break-words font-medium">{valor}</dd>
          </div>
        ))}
        {nota.frete.ctes.map((c) => (
          <div key={c.id} className="min-w-0">
            <dt className="text-muted-foreground">CT-e do frete</dt>
            <dd className="space-y-1 break-words font-medium">
              <p>
                {c.transportadoraNome} · {moeda(c.valor)}
                {c.notas > 1 ? ` (dividido entre ${c.notas} notas)` : ''}
              </p>
              <SeloCteVinculado notaId={nota.id} cte={c} />
            </dd>
          </div>
        ))}
      </dl>
    </CardPadrao>
  )
}

function PedidoEPrecos({ nota, pedidos, ocupado, executar }: { nota: NotaAberta; pedidos: PedidoDisponivel[]; ocupado: boolean; executar: ExecutarNaNota }) {
  const podeTrocar = ['vinculo', 'conferencia', 'divergente'].includes(nota.situacaoCompra) && nota.destino === 'revenda'
  // O pedido ligado pode já não estar aberto: continua aparecendo como escolhido.
  const opcoes = nota.pedidoCompraId && !pedidos.some((p) => p.id === nota.pedidoCompraId) ? [{ id: nota.pedidoCompraId, numero: Number(nota.pedidoCompraNumero) || 0 }, ...pedidos] : pedidos
  return (
    <div className="space-y-4">
      <CardPadrao titulo="Pedido de compra">
        {podeTrocar && opcoes.length > 0 ? (
          <div className="max-w-md space-y-1 text-sm">
            <label htmlFor="pedido-compra" className="block font-medium">
              Pedido que esta nota atende
            </label>
            <select id="pedido-compra" name="pedidoCompraId" className={classesCampo} disabled={ocupado} value={nota.pedidoCompraId ?? ''} onChange={(e) => void executar('/definir-pedido', { pedidoCompraId: e.target.value }, 'Pedido de compra salvo.')}>
              <option value="">Sem pedido de compra</option>
              {opcoes.map((p) => (
                <option key={p.id} value={p.id}>
                  Pedido nº {p.numero}
                </option>
              ))}
            </select>
          </div>
        ) : (
          <p className="text-sm">{nota.pedidoCompraNumero ? `Pedido nº ${nota.pedidoCompraNumero}.` : podeTrocar ? 'Este fornecedor não tem pedido de compra aberto.' : 'Nota sem pedido de compra.'}</p>
        )}
      </CardPadrao>
      {nota.pedidoCompraId && (
        <CardPadrao titulo="Nota comparada com o pedido">
          <NegociacaoResumo etapa={nota.analise.negociacao} />
        </CardPadrao>
      )}
    </div>
  )
}

function Pagamento({ nota, ocupado, executar }: { nota: NotaAberta; ocupado: boolean; executar: ExecutarNaNota }) {
  if (nota.situacaoCompra === 'concluido') {
    return (
      <CardPadrao titulo="Contas a pagar">
        <ContasDaNota nota={nota} />
      </CardPadrao>
    )
  }
  return (
    <div className="space-y-4">
      {nota.pagamentoParaConferir && <PagamentoParaConferir nota={nota} ocupado={ocupado} executar={executar} />}
      <CorrigirPagamento nota={nota} ocupado={ocupado} executar={executar} />
      {!nota.parcelasEditaveis && (
        <CardPadrao titulo="Parcelas da nota">
          <div className="space-y-2 text-sm">
            {nota.semPagamento || !nota.parcelasEntrada.length ? (
              <p>{nota.situacaoCompra === 'cancelado' ? 'Nota recusada ou cancelada: não gera conta a pagar.' : nota.pagamentoPeloCfop.tipo === 'bonificacao' ? 'Nota de bonificação, pelo CFOP: a entrada não gera conta a pagar.' : 'A nota diz "sem pagamento": a entrada não gera conta a pagar.'}</p>
            ) : (
              <>
                <p>As contas a pagar nascem quando a nota é concluída.</p>
                <ul className="divide-y divide-border">
                  {nota.parcelasEntrada.map((p) => (
                    <li key={p.indice} className="flex flex-wrap justify-between gap-2 py-2">
                      <span>
                        Parcela {p.numero ?? p.indice + 1}: {p.vencimento ? `vence em ${dataBr(p.vencimento)}` : 'sem vencimento'}
                      </span>
                      <strong>{moeda(p.valor)}</strong>
                    </li>
                  ))}
                </ul>
              </>
            )}
            {nota.avisoParcelas && <p className="rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2">{nota.avisoParcelas}</p>}
          </div>
        </CardPadrao>
      )}
      {nota.situacaoCompra !== 'cancelado' && !nota.semPagamento && <Vencimentos nota={nota} ocupado={ocupado} executar={executar} />}
    </div>
  )
}

function ChegadaEContagem({ nota }: { nota: NotaAberta }) {
  return (
    <CardPadrao titulo="Chegada e contagem">
      <div className="space-y-4 text-sm">
        <p>
          {nota.semEstoque === 'ja_recebida'
            ? 'A mercadoria já tinha sido recebida e contada antes: esta nota não passou por contagem.'
            : nota.destino !== 'revenda'
              ? 'Esta nota não passa por contagem nem entra no estoque.'
              : nota.resultadoContagem
                ? `Contada por ${nota.contagemResponsavelNome ?? 'pessoa não registrada'}.`
                : nota.situacaoCompra === 'conferencia'
                  ? 'Contagem em andamento. O resultado aparece aqui quando terminar.'
                  : nota.situacaoCompra === 'cancelado'
                    ? 'Nota recusada ou cancelada: não houve contagem.'
                    : 'A mercadoria ainda não chegou.'}
        </p>
        {nota.resultadoContagem && !nota.semEstoque && <TabelaResultadoContagem resultado={nota.resultadoContagem} />}
        <OrdensDeGuarda nota={nota} />
      </div>
    </CardPadrao>
  )
}

function Historico({ nota }: { nota: NotaAberta }) {
  return (
    <CardPadrao titulo="Histórico">
      <ol className="divide-y divide-border text-sm">
        {[...nota.eventos].reverse().map((e) => (
          <li key={e.id} className="py-2">
            <p className="break-words">{e.texto}</p>
            <p className="text-muted-foreground">
              {new Date(e.em).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })} · {e.usuarioNome}
            </p>
          </li>
        ))}
      </ol>
    </CardPadrao>
  )
}

function ConteudoDaNota() {
  const { id } = useParams<{ id: string }>()
  const daUrl = useSearchParams()
  const [nota, setNota] = useState<NotaAberta | null>(null)
  const [pedidos, setPedidos] = useState<PedidoDisponivel[]>([])
  const [aba, setAba] = useState<Aba>(() => abaDaUrl(daUrl.get('aba')))
  const [ocupado, setOcupado] = useState(false)
  const [erro, setErro] = useState('')
  const [mensagem, setMensagem] = useState('')
  const [recusando, setRecusando] = useState(false)
  const avisos = useRef<HTMLDivElement>(null)

  const receber = useCallback((data: Resposta) => {
    setNota(data.nota)
    setPedidos(data.pedidosDisponiveis ?? [])
  }, [])

  const carregar = useCallback(async () => {
    const { data } = await clienteHttp.get<Resposta>(`/entrada-notas/${id}`)
    receber(data)
  }, [id, receber])

  const abrir = useCallback(() => {
    setErro('')
    carregar().catch((e) => setErro(extrairMensagemApi(e, 'Não foi possível abrir a nota.')))
  }, [carregar])

  useEffect(abrir, [abrir])

  // As ações ficam espalhadas pela página: a resposta precisa aparecer para quem está mais embaixo.
  useEffect(() => {
    if (mensagem || erro) avisos.current?.scrollIntoView({ block: 'nearest' })
  }, [mensagem, erro])

  const executar: ExecutarNaNota = async (caminho, corpo = {}, texto = '') => {
    setOcupado(true)
    setErro('')
    setMensagem('')
    try {
      // Caminho vazio só atualiza; caminho inteiro é ação da lista (cadastrar fornecedor).
      if (!caminho || caminho.startsWith('/entrada-notas/')) {
        if (caminho) await clienteHttp.post(caminho, corpo)
        await carregar()
        setMensagem(texto)
        return ''
      }
      const { data } = await clienteHttp.post<Resposta>(`/entrada-notas/${id}${caminho}`, corpo)
      receber(data)
      setMensagem(texto + (data.itensRepetidos ? ` O mesmo foi feito em mais ${data.itensRepetidos} item(ns) deste fornecedor.` : ''))
      return ''
    } catch (e) {
      const falha = extrairMensagemApi(e, 'Não foi possível concluir a ação.')
      setErro(falha)
      return falha
    } finally {
      setOcupado(false)
    }
  }

  if (!nota) {
    return erro ? (
      <div className="space-y-3">
        <p role="alert" className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {erro}
        </p>
        <div className="flex flex-wrap gap-2">
          <Button type="button" size="lg" onClick={abrir}>
            Tentar de novo
          </Button>
          <Button asChild size="lg" variant="outline">
            <Link href="/entrada-notas">Voltar à lista</Link>
          </Button>
        </div>
      </div>
    ) : (
      <p role="status" className="text-sm text-muted-foreground">
        Carregando nota…
      </p>
    )
  }

  const podeRecusar = ['vinculo', 'conferencia', 'divergente'].includes(nota.situacaoCompra)
  const itensPendentes = nota.pendencias.some((p) => p.tipo === 'itens' || p.tipo === 'conversao') ? nota.itens.filter((i) => !i.produtoId || i.conversaoPendente).length : 0
  const partes = { nota, ocupado, executar }

  return (
    <div className="min-w-0 space-y-4">
      <Link href="/entrada-notas" className="inline-flex min-h-10 items-center text-sm text-foreground underline">
        Voltar à lista
      </Link>
      <div className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
        <TituloPagina subtitulo={`${nota.fornecedor?.nome || nota.nomeEmitente || ''} · ${moeda(nota.valorTotal)} · emitida em ${dataBr(nota.dataEmissao)}`}>NF {nota.numeroNota}</TituloPagina>
        <div className="flex flex-wrap gap-2">
          <DocumentoDaNota id={nota.id} chave={nota.chaveNfe} aoFalhar={setErro} />
          {podeRecusar && (
            <Button type="button" variant="outline" size="lg" name="recusar-nota" disabled={ocupado} onClick={() => setRecusando(true)}>
              Recusar nota
            </Button>
          )}
        </div>
      </div>

      <Etapas nota={nota} />
      <div ref={avisos} className="scroll-mt-20 space-y-2 empty:hidden">
        {mensagem && (
          <p role="status" className="rounded-md border border-primary/40 bg-primary/10 px-3 py-2 text-sm">
            {mensagem}
          </p>
        )}
        {erro && (
          <p role="alert" className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">
            {erro}
          </p>
        )}
      </div>
      {nota.canceladaNaSefaz && nota.situacaoCompra !== 'vinculo' && nota.situacaoCompra !== 'cancelado' && (
        <p role="alert" className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">
          O fornecedor cancelou esta nota na SEFAZ.{' '}
          {nota.situacaoCompra === 'concluido' ? 'Confira o estoque e as contas a pagar gerados por ela.' : 'Não dê entrada com ela: recuse a nota.'}
        </p>
      )}

      <Abas abas={ABAS.map((a) => (a.id === 'itens' ? { ...a, contador: itensPendentes } : a))} abaAtiva={aba} aoMudar={(v) => setAba(v as Aba)} />
      <div className="grid min-w-0 gap-4 lg:grid-cols-[minmax(0,1fr)_17rem] lg:items-start">
        <div className="min-w-0">
          {aba === 'agora' &&
            (nota.situacaoCompra === 'vinculo' ? (
              <PrepararNota {...partes} irPara={(v) => setAba(v as Aba)} aoRecusar={() => setRecusando(true)} />
            ) : nota.situacaoCompra === 'conferencia' ? (
              <ContagemEmAndamento {...partes} />
            ) : nota.situacaoCompra === 'divergente' || nota.situacaoCompra === 'devolucao' ? (
              <DiferencaDaContagem key={nota.situacaoCompra} {...partes} />
            ) : nota.situacaoCompra === 'concluido' ? (
              <NotaConcluida
                {...partes}
                avisar={(texto, falha = '') => {
                  setMensagem(texto)
                  setErro(falha)
                }}
              />
            ) : (
              <CardPadrao titulo="Nota recusada ou cancelada">
                <p className="text-sm">{nota.motivoCancelamento || 'O motivo está no histórico.'}</p>
              </CardPadrao>
            ))}
          {aba === 'itens' && <ItensDaNota {...partes} />}
          {aba === 'pedido' && <PedidoEPrecos {...partes} pedidos={pedidos} />}
          {aba === 'pagamento' && <Pagamento {...partes} />}
          {aba === 'chegada' && <ChegadaEContagem nota={nota} />}
          {aba === 'historico' && <Historico nota={nota} />}
        </div>
        <Resumo nota={nota} />
      </div>
      {recusando && <RecusarNota numero={nota.numeroNota} aoFechar={() => setRecusando(false)} aoRecusar={(corpo) => executar('/manifestar', corpo, 'Nota recusada.')} />}
    </div>
  )
}

export default function PaginaDaNota() {
  return (
    <ProtegerRota chaveDaPagina="entrada-notas">
      <Suspense fallback={<p className="text-sm text-muted-foreground">Carregando nota…</p>}>
        <ConteudoDaNota />
      </Suspense>
    </ProtegerRota>
  )
}
