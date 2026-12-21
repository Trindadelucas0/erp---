'use client'

/**
 * Painel lateral da tela de Orçamentos: resumo do orçamento escolhido na lista, o registro de
 * contato (sem abrir janela), as ações com texto e o histórico em linha do tempo.
 */
import { FormEvent, useEffect, useRef, useState } from 'react'
import { CreditCard, FileText, RotateCcw, Send, ShoppingCart, ThumbsDown, Undo2 } from 'lucide-react'
import { BotaoPrimario } from '@/components/ui/botao-primario'
import { Button } from '@/components/ui/button'
import { classesCampo } from '@/components/ui/classes-campo'
import { formatarDataCivil } from '@/lib/orcamento-layout'
import { formatarMoeda } from '@/lib/pedido-compra-shared'
import { crmDo, rotuloMotivo, type InteracaoCrm, type SituacaoCrm } from '@/lib/vendas/crm'
import { atalhosProximoContato, prazoEmPalavras, type AguardandoPainel, type OrcamentoPainel } from '@/lib/vendas/painel-orcamentos'
import { cn } from '@/lib/utils'

const HISTORICO_RESUMIDO = 4

const ROTULO_INTERACAO: Record<InteracaoCrm['tipo'], string> = {
  contato: 'Contato',
  etapa: 'Registro',
  perda: 'Não fechou',
  reabertura: 'Reaberto',
}

const quantidadeBr = (n: number) => n.toLocaleString('pt-BR', { maximumFractionDigits: 3 })

function diaEHora(iso: string): string {
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })
}

type Props = {
  orcamento: OrcamentoPainel
  situacao: SituacaoCrm
  /** Motivo de estar na fila de hoje ('' = não está). */
  motivoNaFila: string
  aguardando: AguardandoPainel | null
  hoje: string
  mostrarVendedor: boolean
  podeFecharPedido: boolean
  podeReceber: boolean
  /** true = uma ação deste orçamento está sendo enviada. */
  ocupado: boolean
  /** Muda a cada pedido de foco no campo "O que foi conversado". */
  pedirFocoContato: number
  /** Devolve a mensagem de erro, ou '' quando salvou. */
  aoSalvarContato: (texto: string, proximoContato: string) => Promise<string>
  aoAbrir: () => void
  aoEnviar: () => void
  aoFecharPedido: () => void
  aoReceber: () => void
  aoNaoFechou: () => void
  aoReabrir: () => void
  aoCancelarRecebimento: () => void
}

export function PainelDoOrcamento(props: Props) {
  const { orcamento: o, situacao, aguardando, hoje } = props
  const crm = crmDo(o)
  const [texto, setTexto] = useState('')
  const [proximo, setProximo] = useState(crm.proximoContato ?? '')
  const [erro, setErro] = useState('')
  const [salvando, setSalvando] = useState(false)
  const [historicoInteiro, setHistoricoInteiro] = useState(false)
  const campoTexto = useRef<HTMLTextAreaElement>(null)

  // Outro orçamento escolhido (ou o mesmo, depois de salvar): o formulário recomeça.
  const proximoSalvo = crm.proximoContato ?? ''
  const totalDeRegistros = crm.interacoes.length
  useEffect(() => {
    setTexto('')
    setProximo(proximoSalvo)
    setErro('')
    setHistoricoInteiro(false)
  }, [o.id, proximoSalvo, totalDeRegistros])

  useEffect(() => {
    if (props.pedirFocoContato > 0) campoTexto.current?.focus()
  }, [props.pedirFocoContato, o.id])

  const emNegociacao = situacao === 'negociacao' && !aguardando
  const atalhos = atalhosProximoContato(hoje)

  async function salvar(evento: FormEvent) {
    evento.preventDefault()
    if (!texto.trim() && proximo === proximoSalvo) return setErro('Escreva o que foi conversado ou mude a data do próximo contato.')
    setSalvando(true)
    setErro('')
    const falha = await props.aoSalvarContato(texto.trim(), proximo)
    setSalvando(false)
    if (falha) setErro(falha)
  }

  const interacoes = [...crm.interacoes].reverse()
  const visiveis = historicoInteiro ? interacoes : interacoes.slice(0, HISTORICO_RESUMIDO)
  const situacaoEscrita = aguardando
    ? 'Aguardando recebimento'
    : props.motivoNaFila || (situacao === 'ganho' ? 'Fechado (virou pedido)' : situacao === 'perdido' ? 'Perdido' : situacao === 'vencido' ? 'Vencido, sem justificativa' : 'Em negociação')

  return (
    <div className="space-y-4" data-testid={`painel-orcamento-${o.numero}`}>
      <div>
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-base font-semibold">Orçamento {o.numero}</h2>
          <span className="rounded-md bg-muted px-2 py-0.5 text-xs font-medium" data-situacao-do-painel>
            {situacaoEscrita}
          </span>
        </div>
        <p className="text-sm text-muted-foreground">
          {o.clienteNome}
          {o.codigoCliente ? ` · cód. ${o.codigoCliente}` : ''}
          {o.cnpj ? ` · ${o.cnpj}` : ''}
        </p>
      </div>

      <dl className="divide-y divide-dashed divide-border text-sm">
        <div className="flex justify-between gap-3 py-1.5">
          <dt>Total</dt>
          <dd className="font-semibold tabular-nums">{formatarMoeda(o.total)}</dd>
        </div>
        <div className="flex justify-between gap-3 py-1.5">
          <dt>Validade</dt>
          <dd className="text-right font-medium">
            {o.validade ? `${formatarDataCivil(o.validade)}${situacao === 'negociacao' || situacao === 'vencido' ? ` · ${prazoEmPalavras(o.validade, hoje)}` : ''}` : 'Sem validade'}
          </dd>
        </div>
        {o.entrega ? (
          <div className="flex justify-between gap-3 py-1.5">
            <dt>Entrega</dt>
            <dd className="text-right font-medium">
              {o.entrega}
              {o.frete ? ` · ${o.frete}` : ''}
            </dd>
          </div>
        ) : null}
        {props.mostrarVendedor ? (
          <div className="flex justify-between gap-3 py-1.5">
            <dt>Vendedor</dt>
            <dd className="text-right font-medium">{o.vendedorNome}</dd>
          </div>
        ) : null}
        <div className="py-1.5">
          <dt className="flex justify-between gap-3">
            <span>Itens</span>
            <span className="font-medium tabular-nums">{o.qtdItens}</span>
          </dt>
          <dd className="mt-1 text-xs text-muted-foreground">
            {o.qtdItens === 0 ? (
              'Orçamento sem itens.'
            ) : (
              <ul className="space-y-0.5">
                {o.itens.map((item, indice) => (
                  <li key={indice}>
                    {quantidadeBr(item.quantidade)} {item.unidade} · {item.descricao}
                  </li>
                ))}
                {o.qtdItens > o.itens.length ? <li>e mais {o.qtdItens - o.itens.length}. Abra o orçamento para ver todos.</li> : null}
              </ul>
            )}
          </dd>
        </div>
      </dl>

      {aguardando ? (
        <div className="rounded-md border border-amber-500/50 bg-amber-500/5 p-3 text-sm" data-aguardando-recebimento={aguardando.tipo}>
          <p className="font-medium">{aguardando.tipo === 'caixa' ? `No caixa: pedido nº ${aguardando.pedidoNumero} esperando o pagamento.` : `${aguardando.descricao}.`}</p>
          <p className="text-xs text-muted-foreground">
            {diaEHora(aguardando.desde) ? `Desde ${diaEHora(aguardando.desde)}.` : ''}
            {aguardando.expiraEm && diaEHora(aguardando.expiraEm) ? ` Vale até ${diaEHora(aguardando.expiraEm)}.` : ''}
          </p>
          {!aguardando.podeCancelar && aguardando.motivoNaoCancela ? <p className="mt-1 text-xs text-destructive">Não dá para cancelar: {aguardando.motivoNaoCancela}</p> : null}
        </div>
      ) : null}

      {crm.perda ? (
        <div className="rounded-md border border-border p-3 text-sm">
          <p className="font-medium">Não fechou: {rotuloMotivo(crm.perda.motivo)}</p>
          <p className="text-muted-foreground">{crm.perda.detalhe}</p>
        </div>
      ) : null}

      {emNegociacao ? (
        <form className="space-y-2" onSubmit={salvar} noValidate aria-label={`Registrar contato do orçamento ${o.numero}`}>
          <label htmlFor="contato-texto" className="block text-sm font-semibold">
            Registrar contato
          </label>
          <textarea
            ref={campoTexto}
            id="contato-texto"
            name="contato-texto"
            rows={3}
            className={classesCampo + ' h-auto'}
            value={texto}
            onChange={(e) => setTexto(e.target.value)}
            placeholder="O que foi conversado. Ex.: pediu desconto à vista, decide na sexta"
          />
          <div className="space-y-1.5">
            <label htmlFor="contato-proximo" className="block text-xs text-muted-foreground">
              Próximo contato
            </label>
            <div className="flex flex-wrap items-center gap-1.5">
              {atalhos.map((a) => (
                <button
                  key={a.id}
                  type="button"
                  name={`proximo-contato-${a.id}`}
                  aria-pressed={proximo === a.data}
                  onClick={() => setProximo(a.data)}
                  className={cn(
                    'min-h-8 rounded-full border px-3 text-xs',
                    proximo === a.data ? 'border-primary bg-primary font-semibold text-primary-foreground' : 'border-border hover:bg-muted'
                  )}
                >
                  {a.rotulo}
                </button>
              ))}
              <input
                id="contato-proximo"
                name="contato-proximo"
                type="date"
                className={classesCampo + ' w-auto'}
                value={proximo}
                onChange={(e) => setProximo(e.target.value)}
              />
              {proximo ? (
                <button type="button" name="proximo-contato-limpar" className="min-h-8 px-2 text-xs underline" onClick={() => setProximo('')}>
                  Sem data
                </button>
              ) : null}
            </div>
          </div>
          {erro ? (
            <p role="alert" className="text-sm text-destructive">
              {erro}
            </p>
          ) : null}
          <BotaoPrimario type="submit" name="salvar-contato" className="w-full" disabled={salvando || props.ocupado}>
            {salvando ? 'Salvando…' : 'Salvar contato'}
          </BotaoPrimario>
        </form>
      ) : null}

      <div className="grid grid-cols-2 gap-2">
        <Button type="button" variant="outline" name="painel-abrir-orcamento" onClick={props.aoAbrir}>
          <FileText className="mr-1 size-4" aria-hidden />
          Abrir orçamento
        </Button>
        {emNegociacao ? (
          <Button type="button" variant="outline" name="painel-enviar-orcamento" onClick={props.aoEnviar}>
            <Send className="mr-1 size-4" aria-hidden />
            Enviar ao cliente
          </Button>
        ) : null}
        {emNegociacao && props.podeFecharPedido ? (
          <Button type="button" variant="outline" name="painel-fechar-pedido" disabled={props.ocupado} onClick={props.aoFecharPedido}>
            <ShoppingCart className="mr-1 size-4" aria-hidden />
            Fechar pedido
          </Button>
        ) : null}
        {emNegociacao && props.podeReceber ? (
          <Button type="button" variant="outline" name="painel-receber" disabled={props.ocupado} onClick={props.aoReceber} title="Pix (QR Code), cartão (TEF) ou link de cartão">
            <CreditCard className="mr-1 size-4" aria-hidden />
            Receber
          </Button>
        ) : null}
        {situacao === 'vencido' || situacao === 'perdido' ? (
          <Button type="button" variant="outline" name="painel-reabrir" disabled={props.ocupado} onClick={props.aoReabrir}>
            <RotateCcw className="mr-1 size-4" aria-hidden />
            Reabrir negociação
          </Button>
        ) : null}
        {aguardando ? (
          <Button
            type="button"
            variant="outline"
            name="painel-cancelar-recebimento"
            className="text-destructive"
            disabled={!aguardando.podeCancelar || props.ocupado}
            onClick={props.aoCancelarRecebimento}
          >
            <Undo2 className="mr-1 size-4" aria-hidden />
            Cancelar recebimento
          </Button>
        ) : null}
      </div>
      {(situacao === 'negociacao' && !aguardando) || situacao === 'vencido' ? (
        <Button type="button" variant="outline" name="painel-nao-fechou" className="w-full text-destructive" disabled={props.ocupado} onClick={props.aoNaoFechou}>
          <ThumbsDown className="mr-1 size-4" aria-hidden />
          {situacao === 'vencido' ? 'Justificar: por que não fechou' : 'Não fechou: registrar motivo'}
        </Button>
      ) : null}

      <section aria-label={`Histórico do orçamento ${o.numero}`}>
        <h3 className="text-sm font-semibold">Histórico</h3>
        {interacoes.length === 0 ? (
          <p className="mt-1 text-sm text-muted-foreground">Sem registros ainda.</p>
        ) : (
          <ol className="ml-1.5 mt-2 space-y-3 border-l-2 border-border pl-4 text-sm">
            {visiveis.map((i, indice) => (
              <li key={`${i.em}-${indice}`} className="relative">
                <span className={cn('absolute -left-[23px] top-1.5 size-2.5 rounded-full', indice === 0 ? 'bg-primary' : 'bg-muted-foreground/50')} aria-hidden />
                <p className="text-xs text-muted-foreground">
                  <span className="font-semibold text-foreground">{ROTULO_INTERACAO[i.tipo] ?? 'Registro'}</span> · {diaEHora(i.em)} · {i.por}
                </p>
                <p>{i.texto}</p>
              </li>
            ))}
          </ol>
        )}
        {interacoes.length > HISTORICO_RESUMIDO ? (
          <button type="button" name="painel-historico-inteiro" className="mt-2 min-h-8 text-xs underline" onClick={() => setHistoricoInteiro((v) => !v)}>
            {historicoInteiro ? 'Mostrar só os últimos' : `Ver os ${interacoes.length} registros`}
          </button>
        ) : null}
      </section>
    </div>
  )
}
