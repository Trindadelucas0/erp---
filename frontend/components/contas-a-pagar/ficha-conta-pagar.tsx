'use client'

import { useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { AnexosContaPagar } from '@/components/contas-a-pagar/anexos-conta-pagar'
import { BadgeOrigemContaPagar } from '@/components/contas-a-pagar/badges-conta-pagar'
import { COR_DO_GRUPO } from '@/components/contas-a-pagar/regua-vencimentos'
import {
  type ContaPagarBaixaItem,
  type ContaPagarLista,
  contaEmAberto,
  diasDoVencimento,
  formatarDataBr,
  formatarMoedaBr,
  grupoDoVencimento,
  rotuloMeioPagamento,
  saldoDaConta,
  textoDoPrazo,
} from '@/lib/contas-a-pagar'

/** Pagamento como a ficha mostra (o do caixa vem num formato curto: { data, valor }). */
export type PagamentoDaFicha = {
  id: string
  data: string
  total: number
  principal: number
  acrescimos: number
  desconto: number
  conta: string | null
  usuario: string | null
  estornado: boolean
  doCaixa: boolean
}

export function pagamentosDaConta(conta: ContaPagarLista): PagamentoDaFicha[] {
  return ((conta.baixas ?? []) as (ContaPagarBaixaItem & { data?: string; valor?: number; cancelada?: boolean })[]).map((b) => {
    const doCaixa = typeof b.valorPrincipal !== 'number'
    return {
      id: b.id,
      data: String(b.pagoEm ?? b.data ?? '').slice(0, 10),
      total: Number(b.valorTotalPago ?? b.valor) || 0,
      principal: doCaixa ? Number(b.valor) || 0 : b.valorPrincipal,
      acrescimos: (Number(b.valorJuros) || 0) + (Number(b.valorMulta) || 0),
      desconto: Number(b.valorDesconto) || 0,
      conta: b.conta?.nome ?? null,
      usuario: b.usuario?.name ?? null,
      estornado: !!b.canceladaEm || b.cancelada === true,
      doCaixa,
    }
  })
}

const rotuloDoTipo = (tipo: string) => (tipo === 'tributos' ? 'Tributo' : tipo === 'credito' ? 'Crédito do cliente' : 'Conta de fornecedor')

type Props = {
  conta: ContaPagarLista | null
  hoje: string
  podePagar: boolean
  podeEstornar: boolean
  podeEditar: boolean
  /** Há uma janela aberta por cima: Esc fecha a janela, não a ficha. */
  janelaPorCima: boolean
  aoFechar: () => void
  aoPagar: (conta: ContaPagarLista) => void
  aoEditar: (conta: ContaPagarLista) => void
  aoEstornar: (conta: ContaPagarLista, pagamento: PagamentoDaFicha) => void
}

/** Ficha da conta em painel lateral: valor, dados, pagamentos e anexos, sem sair da lista. */
export function FichaContaPagar({ conta, hoje, podePagar, podeEstornar, podeEditar, janelaPorCima, aoFechar, aoPagar, aoEditar, aoEstornar }: Props) {
  const botaoFechar = useRef<HTMLButtonElement>(null)
  const [copiado, setCopiado] = useState(false)
  const contaId = conta?.id

  useEffect(() => {
    if (!contaId) return
    setCopiado(false)
    botaoFechar.current?.focus()
  }, [contaId])

  useEffect(() => {
    if (!contaId || janelaPorCima) return
    const aoTeclar = (e: KeyboardEvent) => { if (e.key === 'Escape') aoFechar() }
    document.addEventListener('keydown', aoTeclar)
    return () => document.removeEventListener('keydown', aoTeclar)
  }, [contaId, janelaPorCima, aoFechar])

  if (!conta) return null

  const aberta = contaEmAberto(conta)
  const dias = diasDoVencimento(conta.vencimento, hoje)
  const cor = conta.status === 'pago' ? COR_DO_GRUPO.pagas : aberta ? COR_DO_GRUPO[grupoDoVencimento(conta.vencimento, hoje)] : COR_DO_GRUPO.canceladas
  const pagamentos = pagamentosDaConta(conta)
  const pago = Number(conta.valorPagoPrincipal) || 0
  const liquido = Number(conta.valorLiquido ?? conta.valorTotal) || 0
  const codigo = conta.codigoExibicao ?? conta.codigo
  const situacao = conta.status === 'pago' ? 'Paga' : conta.status === 'cancelado' ? 'Cancelada' : `Vence em ${formatarDataBr(conta.vencimento)} · ${textoDoPrazo(dias)}`

  async function copiarLinha() {
    try {
      await navigator.clipboard.writeText(conta!.linhaDigitavel ?? '')
      setCopiado(true)
    } catch {
      setCopiado(false)
    }
  }

  return (
    <>
      <button type="button" aria-label="Fechar a ficha da conta" tabIndex={-1} className="fixed inset-0 z-40 cursor-default bg-black/20" onClick={aoFechar} />
      <aside
        role="dialog"
        aria-label={`Conta ${codigo}`}
        className="fixed inset-y-0 right-0 z-40 flex w-full max-w-[30rem] flex-col border-l border-border bg-card shadow-2xl"
      >
        <header className="flex items-start justify-between gap-3 px-5 pb-1 pt-5">
          <div className="min-w-0">
            <h2 className="text-[17px] font-semibold leading-snug">{conta.pessoa?.nome ?? rotuloDoTipo(conta.tipo)}</h2>
            <p className="truncate text-sm text-muted-foreground">{codigo}{conta.numeroDocumento ? ` · ${conta.numeroDocumento}` : ''}</p>
          </div>
          <Button ref={botaoFechar} type="button" variant="outline" size="sm" name="fechar-ficha" onClick={aoFechar}>Fechar</Button>
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-16">
          <p className="mt-4 font-mono text-[34px] font-medium leading-tight tracking-tight tabular-nums">{formatarMoedaBr(aberta ? saldoDaConta(conta) : liquido)}</p>
          <p className={cn('text-sm', cor.texto)}>{situacao}</p>
          {aberta && pago > 0 && <p className="text-sm text-muted-foreground">Já pago {formatarMoedaBr(pago)} de {formatarMoedaBr(liquido)}</p>}

          {(aberta && podePagar) || podeEditar ? (
            <div className="mt-4 flex flex-wrap gap-2">
              {aberta && podePagar && <Button type="button" name="pagar-esta-conta" onClick={() => aoPagar(conta)}>Pagar esta conta</Button>}
              {podeEditar && <Button type="button" variant="outline" name="editar-conta" onClick={() => aoEditar(conta)}>{conta.status === 'aberto' && conta.origem === 'manual' ? 'Editar' : 'Ver cadastro'}</Button>}
            </div>
          ) : null}

          <dl className="my-5 grid grid-cols-[8.5rem_1fr] gap-x-3 gap-y-2 border-y border-border/70 py-4 text-sm">
            <dt className="text-muted-foreground">Plano financeiro</dt><dd>{conta.planoFinanceiro?.nome ?? '—'}</dd>
            <dt className="text-muted-foreground">Forma de pagamento</dt><dd>{rotuloMeioPagamento(conta.meioPagamento)}</dd>
            <dt className="text-muted-foreground">Tipo</dt><dd>{rotuloDoTipo(conta.tipo)}</dd>
            <dt className="text-muted-foreground">Origem</dt>
            <dd><BadgeOrigemContaPagar origem={conta.origem} numeroNota={conta.numeroNota} nfeRecebidaId={conta.nfeRecebidaId} /></dd>
            <dt className="text-muted-foreground">Emissão</dt><dd className="font-mono tabular-nums">{formatarDataBr(conta.dataEmissao)}</dd>
            <dt className="text-muted-foreground">Vencimento</dt><dd className="font-mono tabular-nums">{formatarDataBr(conta.vencimento)}</dd>
            <dt className="text-muted-foreground">Valor do documento</dt><dd className="font-mono tabular-nums">{formatarMoedaBr(Number(conta.valorTotal) || 0)}</dd>
            {Number(conta.valorDesconto) > 0 && (<><dt className="text-muted-foreground">Desconto</dt><dd className="font-mono tabular-nums">− {formatarMoedaBr(Number(conta.valorDesconto))}</dd></>)}
            {conta.observacao && (<><dt className="text-muted-foreground">Observação</dt><dd className="whitespace-pre-wrap break-words">{conta.observacao}</dd></>)}
          </dl>

          {conta.linhaDigitavel && (
            <section className="mb-5">
              <h3 className="mb-1.5 text-[13px] font-semibold">Linha digitável do boleto</h3>
              <p className="break-all rounded-md bg-muted/60 px-3 py-2 font-mono text-[13px]">{conta.linhaDigitavel}</p>
              <div className="mt-2 flex items-center gap-3">
                <Button type="button" variant="outline" size="sm" name="copiar-linha-digitavel" onClick={() => void copiarLinha()}>Copiar linha digitável</Button>
                <span role="status" className="text-sm text-muted-foreground">{copiado ? 'Copiada.' : ''}</span>
              </div>
            </section>
          )}

          <section className="mb-5">
            <h3 className="mb-2.5 text-[13px] font-semibold">Histórico</h3>
            <ol className="text-sm">
              <li className="relative pb-3.5 pl-5">
                <i aria-hidden className="absolute left-[3px] top-1.5 size-[7px] rounded-full bg-foreground/30" />
                <i aria-hidden className="absolute bottom-0 left-[6px] top-4 w-px bg-border" />
                Conta lançada
                <span className="block text-xs text-muted-foreground">{formatarDataBr(conta.dataCadastro ?? conta.createdAt)}</span>
              </li>
              {pagamentos.map((p) => (
                <li key={p.id} className="relative pb-3.5 pl-5">
                  <i aria-hidden className={cn('absolute left-[3px] top-1.5 size-[7px] rounded-full', p.estornado ? 'bg-foreground/30' : COR_DO_GRUPO.pagas.fundo)} />
                  <i aria-hidden className="absolute bottom-0 left-[6px] top-4 w-px bg-border" />
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <span className={cn(p.estornado && 'text-muted-foreground line-through')}>Pagamento de <span className="font-mono tabular-nums">{formatarMoedaBr(p.total)}</span></span>
                      {p.estornado && <span className="ml-2 text-muted-foreground">Estornado</span>}
                      <span className="block text-xs text-muted-foreground">
                        {[formatarDataBr(p.data), p.conta, p.usuario].filter(Boolean).join(' · ')}
                      </span>
                      {(p.acrescimos > 0 || p.desconto > 0) && (
                        <span className="block text-xs text-muted-foreground">
                          {[`valor ${formatarMoedaBr(p.principal)}`, p.acrescimos > 0 ? `juros e multa ${formatarMoedaBr(p.acrescimos)}` : '', p.desconto > 0 ? `desconto ${formatarMoedaBr(p.desconto)}` : ''].filter(Boolean).join(' · ')}
                        </span>
                      )}
                      {p.doCaixa && !p.estornado && <span className="block text-xs text-muted-foreground">Feito no caixa: desfaz-se pela devolução da venda.</span>}
                    </div>
                    {podeEstornar && !p.estornado && !p.doCaixa && (
                      <Button type="button" variant="outline" size="sm" name="estornar-pagamento" aria-label={`Estornar o pagamento de ${formatarMoedaBr(p.total)} de ${formatarDataBr(p.data)}`} onClick={() => aoEstornar(conta, p)}>Estornar</Button>
                    )}
                  </div>
                </li>
              ))}
              <li className="relative pl-5">
                <i aria-hidden className={cn('absolute left-[3px] top-1.5 size-[7px] rounded-full', cor.fundo)} />
                {conta.status === 'pago' ? 'Conta quitada' : conta.status === 'cancelado' ? 'Conta cancelada' : `Aguardando pagamento de ${formatarMoedaBr(saldoDaConta(conta))}`}
              </li>
            </ol>
          </section>

          <AnexosContaPagar contaId={conta.id} somenteLeitura={!podeEditar || conta.status === 'cancelado'} />
        </div>
      </aside>
    </>
  )
}
