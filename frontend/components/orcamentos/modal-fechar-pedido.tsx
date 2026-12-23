'use client'

/**
 * Fechar pedido: o vendedor confirma e marca como o cliente vai pagar (uma forma ou mais). O
 * pedido chega ao caixa com o combinado e o recebimento já preenchido. As formas que o caixa não
 * poderia receber aparecem bloqueadas, com o motivo. Serve à lista e à tela do orçamento.
 */
import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react'
import { ICONE_DA_FORMA } from '@/components/receber-pagamento/icone-da-forma'
import { BotaoPrimario } from '@/components/ui/botao-primario'
import { Button } from '@/components/ui/button'
import { classesCampo } from '@/components/ui/classes-campo'
import { Modal } from '@/components/ui/modal'
import { useLiberacao } from '@/hooks/use-permissao'
import { extrairMensagemApi } from '@/lib/extrair-mensagem-api'
import { normalizarRegrasPagamento } from '@/lib/financeiro/regras-pagamento'
import type { ConfigCartao } from '@/lib/financeiro/recebimento-cartao'
import { numeroOpcional, numeroRecebido } from '@/lib/numero-brasileiro'
import { FORMA_CREDITO_CLIENTE, type FormaParteUi } from '@/lib/receber-pagamento-desenvolvimento'
import { formatarMoeda, parcelasOferecidas, type OrcamentoRecebimento } from '@/lib/receber-pagamento-orcamento'
import { cn } from '@/lib/utils'
import {
  FORMAS_COMBINADAS,
  MAXIMO_FORMAS_COMBINADAS,
  TAMANHO_MAXIMO_RECADO,
  bloqueioCurto,
  conferirCombinado,
  recusaDoCombinado,
  rotuloCombinado,
  type CombinadoPagamento,
  type ContextoDoCombinado,
} from '@/lib/vendas/combinado-pagamento'
import { clienteHttp } from '@/services/api'

type ParteDaTela = { forma: FormaParteUi; valor: string; numeroParcelas: number; trocoPara: string; /** Valor digitado: não é mais recalculado sozinho. */ digitado: boolean }

const arred = (v: number) => Math.round(v * 100) / 100
const reaisBr = (v: number) => v.toFixed(2).replace('.', ',')

/** A última forma ainda não digitada fica com o que falta para o total (nunca acima do saldo, no crédito). */
function comRestante(partes: ParteDaTela[], total: number, credito: number): ParteDaTela[] {
  const alvo = partes.map((p) => !p.digitado).lastIndexOf(true)
  if (alvo < 0) return partes
  const outras = partes.reduce((s, p, i) => (i === alvo ? s : s + (numeroRecebido(p.valor) || 0)), 0)
  const resto = arred(total - outras)
  const valor = partes[alvo].forma === FORMA_CREDITO_CLIENTE ? Math.min(resto, credito) : resto
  return partes.map((p, i) => (i === alvo ? { ...p, valor: valor > 0 ? reaisBr(valor) : '' } : p))
}

function parteNova(forma: FormaParteUi): ParteDaTela {
  return { forma, valor: '', numeroParcelas: 1, trocoPara: '', digitado: false }
}

function contextoDe(orc: OrcamentoRecebimento, podeUsarCredito: boolean): ContextoDoCombinado {
  const saldo = orc.creditoDisponivel ?? 0
  return {
    total: orc.total,
    regras: normalizarRegrasPagamento(orc.regrasPagamento),
    formasAceitas: orc.formasPagamento ?? [],
    negociado: orc.pagamentoNegociado ?? null,
    custos: orc.custoCondicao ?? null,
    parcelasMaximas: Number(orc.parcelasCredito) || 0,
    creditoDisponivel: podeUsarCredito ? saldo : Math.min(saldo, orc.creditoUsado ?? 0),
  }
}

/** O que já vem marcado: o crédito escolhido no orçamento e a forma negociada, quando é uma só. */
function partesIniciais(orc: OrcamentoRecebimento, ctx: ContextoDoCombinado): ParteDaTela[] {
  const partes: ParteDaTela[] = []
  const credito = arred(Math.min(orc.creditoUsado ?? 0, ctx.creditoDisponivel, orc.total))
  if (credito > 0) partes.push({ ...parteNova(FORMA_CREDITO_CLIENTE), valor: reaisBr(credito), digitado: true })
  const negociada = FORMAS_COMBINADAS.find((f) => f === ctx.negociado?.forma)
  if (negociada && credito < orc.total - 0.005 && !bloqueioCurto(ctx, negociada)) {
    partes.push({ ...parteNova(negociada), numeroParcelas: ctx.negociado?.parcelas ?? 1 })
  }
  return comRestante(partes, orc.total, ctx.creditoDisponivel)
}

export function ModalFecharPedido({
  orcamentoId,
  aoFechar,
  aoConfirmar,
}: {
  /** Orçamento já gravado; null = popup fechado. */
  orcamentoId: string | null
  aoFechar: () => void
  /** Fecha o pedido. Devolve o erro para mostrar aqui, ou '' se deu certo (quem chama fecha o popup). */
  aoConfirmar: (combinado: CombinadoPagamento) => Promise<string>
}) {
  const podeUsarCredito = useLiberacao('orcamentos', 'campo:credito')
  const [orc, setOrc] = useState<OrcamentoRecebimento | null>(null)
  const [cartoes, setCartoes] = useState<ConfigCartao[]>([])
  const [partes, setPartes] = useState<ParteDaTela[]>([])
  const [recado, setRecado] = useState('')
  const [erroCarga, setErroCarga] = useState('')
  const [erro, setErro] = useState('')
  const [enviando, setEnviando] = useState(false)
  const [tentativa, setTentativa] = useState(0)

  useEffect(() => {
    setOrc(null)
    setPartes([])
    setRecado('')
    setErro('')
    setErroCarga('')
    if (!orcamentoId) return
    let ativo = true
    Promise.all([
      clienteHttp.get<{ orcamento: OrcamentoRecebimento }>(`/receber-pagamento/orcamentos/${orcamentoId}`),
      // Só para as parcelas do orçamento antigo, sem condição cadastrada.
      clienteHttp.get<{ cartoes: ConfigCartao[] }>('/cartoes-pagamento').catch(() => null),
    ])
      .then(([r, c]) => {
        if (!ativo) return
        const lido = r.data.orcamento
        setCartoes(c?.data.cartoes ?? [])
        setPartes(partesIniciais(lido, contextoDe(lido, podeUsarCredito)))
        setOrc(lido)
      })
      .catch((falha: unknown) => {
        if (ativo) setErroCarga(extrairMensagemApi(falha, 'Não foi possível abrir o fechamento do pedido.'))
      })
    return () => {
      ativo = false
    }
  }, [orcamentoId, podeUsarCredito, tentativa])

  const ctx = useMemo(() => (orc ? contextoDe(orc, podeUsarCredito) : null), [orc, podeUsarCredito])
  const total = orc?.total ?? 0
  const parcelas = useMemo(() => {
    if (!orc) return []
    const doCartao = [...new Set(cartoes.filter((c) => c.tipo === 'credito' && c.ativo !== false).flatMap((c) => c.taxas.map((t) => t.numeroParcelas).filter((n) => c.permitirParcelamento || n === 1)))]
    const lista = parcelasOferecidas(orc, doCartao.sort((a, b) => a - b).map((numeroParcelas) => ({ numeroParcelas }))).map((p) => p.numeroParcelas)
    return lista.length ? lista : [1]
  }, [orc, cartoes])

  const conferido = ctx
    ? conferirCombinado(
        {
          recado,
          partes: partes.map((p) => ({ forma: p.forma, valor: numeroRecebido(p.valor), numeroParcelas: p.numeroParcelas, trocoPara: p.forma === 'dinheiro' ? numeroOpcional(p.trocoPara) : null })),
        },
        ctx
      )
    : null
  const problema = conferido && 'erro' in conferido ? conferido.erro : ''

  const fechar = useCallback(() => {
    if (!enviando) aoFechar()
  }, [enviando, aoFechar])

  function marcar(forma: FormaParteUi, ligada: boolean) {
    if (!ctx) return
    setErro('')
    setPartes((atual) => {
      const nova = ligada ? [...atual, parteNova(forma)] : atual.filter((p) => p.forma !== forma)
      // Sobrou uma forma só: ela volta a ser o total.
      return comRestante(nova.length === 1 ? [{ ...nova[0], digitado: false }] : nova, total, ctx.creditoDisponivel)
    })
  }

  function mudar(forma: FormaParteUi, patch: Partial<ParteDaTela>) {
    if (!ctx) return
    setErro('')
    setPartes((atual) => {
      const nova = atual.map((p) => (p.forma === forma ? { ...p, ...patch } : p))
      return patch.valor === undefined ? nova : comRestante(nova, total, ctx.creditoDisponivel)
    })
  }

  async function confirmar(evento: FormEvent) {
    evento.preventDefault()
    if (!conferido || 'erro' in conferido || enviando) return
    setEnviando(true)
    setErro('')
    try {
      setErro(await aoConfirmar(conferido.combinado))
    } finally {
      setEnviando(false)
    }
  }

  const cheio = partes.length >= MAXIMO_FORMAS_COMBINADAS

  return (
    <Modal
      aberto={orcamentoId !== null}
      aoFechar={fechar}
      titulo={orc ? `Fechar pedido do orçamento nº ${orc.numero}` : 'Fechar pedido'}
      descricao="Depois de fechado, não dá mais para editar."
      largura="2xl"
      camada="superior"
      rodape={
        <div className="flex flex-wrap justify-end gap-2 max-sm:grid max-sm:grid-cols-1">
          <Button type="button" variant="outline" name="voltar-fechar-pedido" className="min-h-11" onClick={fechar} disabled={enviando}>
            Voltar
          </Button>
          <BotaoPrimario type="submit" form="form-fechar-pedido" name="confirmar-fechar-pedido" className="min-h-11" disabled={!conferido || !!problema || enviando}>
            {enviando ? 'Fechando…' : 'Fechar e enviar ao caixa'}
          </BotaoPrimario>
        </div>
      }
    >
      {erroCarga ? (
        <div className="space-y-2">
          <p role="alert" className="text-sm text-destructive">
            {erroCarga}
          </p>
          <Button type="button" variant="outline" onClick={() => setTentativa((n) => n + 1)}>
            Tentar de novo
          </Button>
        </div>
      ) : !orc || !ctx ? (
        <p role="status" className="text-sm text-muted-foreground">
          Carregando…
        </p>
      ) : (
        <form id="form-fechar-pedido" className="space-y-4" onSubmit={(e) => void confirmar(e)} noValidate>
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
            <p className="font-medium">{orc.clienteNome}</p>
            <p className="text-sm text-muted-foreground">
              Total a pagar <strong className="ml-1 text-2xl tabular-nums text-primary">{formatarMoeda(total)}</strong>
            </p>
          </div>

          <fieldset disabled={enviando} className="min-w-0">
            <legend className="font-semibold">Como o cliente vai pagar?</legend>
            <p className="text-sm text-muted-foreground">Marque uma ou mais formas (até {MAXIMO_FORMAS_COMBINADAS}).</p>
            <div className="mt-2 grid grid-cols-2 gap-2 md:grid-cols-3">
              {FORMAS_COMBINADAS.map((forma) => {
                const id = `fechar-forma-${forma}`
                const Icone = ICONE_DA_FORMA[forma]
                const marcada = partes.some((p) => p.forma === forma)
                const bloqueio = bloqueioCurto(ctx, forma)
                const travada = !marcada && (!!bloqueio || cheio)
                const nota = bloqueio
                  ? `Bloqueado: ${bloqueio}`
                  : ctx.negociado?.forma === forma
                    ? `Negociado${forma === 'cartao_credito' && ctx.negociado.parcelas ? `: até ${ctx.negociado.parcelas}x` : ''}`
                    : forma === FORMA_CREDITO_CLIENTE
                      ? `Saldo: ${formatarMoeda(ctx.creditoDisponivel)}`
                      : travada
                        ? `Já há ${MAXIMO_FORMAS_COMBINADAS} formas marcadas`
                        : marcada
                          ? 'Marcado'
                          : 'Disponível'
                return (
                  <label
                    key={forma}
                    htmlFor={id}
                    className={cn(
                      'flex min-h-14 cursor-pointer items-start gap-2.5 rounded-md border border-border p-3 text-sm has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring',
                      marcada && 'border-primary bg-primary/5 ring-1 ring-primary',
                      travada && 'cursor-not-allowed bg-muted/50 text-muted-foreground'
                    )}
                  >
                    <input type="checkbox" id={id} name={id} className="mt-0.5 size-4 shrink-0 accent-primary" checked={marcada} disabled={travada} onChange={(e) => marcar(forma, e.target.checked)} />
                    <Icone className={cn('size-5 shrink-0', marcada && 'text-primary')} aria-hidden />
                    <span className="min-w-0">
                      <span className="block font-medium">{rotuloCombinado(forma)}</span>
                      <span className="block text-xs text-muted-foreground">{nota}</span>
                    </span>
                  </label>
                )
              })}
            </div>
          </fieldset>

          <div className="rounded-md border border-border">
            {partes.map((p) => {
              const valor = numeroRecebido(p.valor)
              const troco = numeroOpcional(p.trocoPara)
              const Icone = ICONE_DA_FORMA[p.forma]
              return (
                <fieldset key={p.forma} disabled={enviando} className="grid min-w-0 items-end gap-3 border-b border-border p-3 sm:grid-cols-[9rem_9rem_1fr]">
                  <legend className="sr-only">{rotuloCombinado(p.forma)}</legend>
                  <p aria-hidden className="flex items-center gap-2 self-center text-sm font-semibold">
                    <Icone className="size-5 shrink-0 text-primary" />
                    {rotuloCombinado(p.forma)}
                  </p>
                  <div className="space-y-1">
                    <label htmlFor={`fechar-valor-${p.forma}`} className="text-sm font-medium">
                      Valor<span className="sr-only"> em {rotuloCombinado(p.forma)}</span> (R$)
                    </label>
                    <input
                      id={`fechar-valor-${p.forma}`}
                      name={`fechar-valor-${p.forma}`}
                      inputMode="decimal"
                      autoComplete="off"
                      className={classesCampo}
                      value={p.valor}
                      placeholder="0,00"
                      onChange={(e) => mudar(p.forma, { valor: e.target.value, digitado: true })}
                    />
                  </div>
                  {p.forma === 'cartao_credito' ? (
                    <div className="space-y-1">
                      <label htmlFor="fechar-parcelas" className="text-sm font-medium">
                        Parcelas
                      </label>
                      <select id="fechar-parcelas" name="fechar-parcelas" className={classesCampo} value={String(p.numeroParcelas)} onChange={(e) => mudar(p.forma, { numeroParcelas: Number(e.target.value) })}>
                        {parcelas.map((n) => {
                          const cara = !!recusaDoCombinado(ctx, 'cartao_credito', n)
                          return (
                            <option key={n} value={String(n)} disabled={cara}>
                              {n}x{valor > 0 ? ` de ${formatarMoeda(arred(valor / n))}` : ''}
                              {cara ? ' — bloqueado: custa mais que o negociado' : ''}
                            </option>
                          )
                        })}
                      </select>
                    </div>
                  ) : null}
                  {p.forma === 'dinheiro' ? (
                    <div className="space-y-1">
                      <label htmlFor="fechar-troco-para" className="text-sm font-medium">
                        Troco para (opcional)
                      </label>
                      <div className="flex items-center gap-2">
                        <input
                          id="fechar-troco-para"
                          name="fechar-troco-para"
                          inputMode="decimal"
                          autoComplete="off"
                          className={cn(classesCampo, 'max-w-40')}
                          value={p.trocoPara}
                          placeholder="0,00"
                          onChange={(e) => mudar(p.forma, { trocoPara: e.target.value })}
                        />
                        {troco !== null && troco > valor ? <span className="text-sm text-muted-foreground">troco {formatarMoeda(arred(troco - valor))}</span> : null}
                      </div>
                    </div>
                  ) : null}
                </fieldset>
              )
            })}
            <p
              id="fechar-pedido-conferencia"
              role="status"
              className={cn('px-3 py-2.5 text-sm font-medium', problema ? 'text-destructive' : 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400')}
            >
              {problema || (partes.length > 1 ? `As formas somam ${formatarMoeda(total)}. Valor fechado.` : 'O valor é o total do pedido. Valor fechado.')}
            </p>
          </div>

          <div className="space-y-1">
            <label htmlFor="fechar-recado" className="text-sm font-medium">
              Recado para o caixa (opcional)
            </label>
            <input
              id="fechar-recado"
              name="fechar-recado"
              autoComplete="off"
              className={classesCampo}
              maxLength={TAMANHO_MAXIMO_RECADO}
              value={recado}
              disabled={enviando}
              placeholder="Ex.: cliente volta às 15h para pagar"
              onChange={(e) => setRecado(e.target.value)}
            />
          </div>

          {erro ? (
            <p id="fechar-pedido-erro" role="alert" className="text-sm font-medium text-destructive">
              {erro}
            </p>
          ) : null}
        </form>
      )}
    </Modal>
  )
}
