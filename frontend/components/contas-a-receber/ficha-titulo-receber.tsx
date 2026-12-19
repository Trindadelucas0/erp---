'use client'

import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { clienteHttp } from '@/services/api'
import { extrairMensagemApi } from '@/lib/extrair-mensagem-api'
import { AnexosContaReceber } from '@/components/contas-a-receber/anexos-conta-receber'
import { COR_DO_GRUPO } from '@/components/contas-a-pagar/regua-vencimentos'
import { contaEmAberto, diasDoVencimento, saldoDaConta, textoDoPrazo } from '@/lib/contas-a-pagar'
import { rotuloSituacaoBoleto } from '@/lib/parametros-boleto'
import {
  type ContaReceberBaixaItem,
  type ContaReceberLista,
  formatarDataBr,
  formatarMoedaBr,
  grupoDoTitulo,
  nomeDoPagador,
  rotuloFormaRecebimento,
  rotuloMeioDeContato,
  rotuloOrigemContaReceber,
  valorDaLinha,
} from '@/lib/contas-a-receber'

/** Recebimento como a ficha mostra (o do caixa vem num formato curto: { data, valor, forma }). */
export type RecebimentoDaFicha = {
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

export function recebimentosDoTitulo(titulo: ContaReceberLista): RecebimentoDaFicha[] {
  return ((titulo.baixas ?? []) as (ContaReceberBaixaItem & { data?: string; valor?: number; cancelada?: boolean; canceladaEm?: string | null })[]).map((b) => {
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

type Props = {
  titulo: ContaReceberLista | null
  hoje: string
  podeReceber: boolean
  podeEstornar: boolean
  podeEditar: boolean
  /** Há uma janela aberta por cima: Esc fecha a janela, não a ficha. */
  janelaPorCima: boolean
  aoFechar: () => void
  aoReceber: (titulo: ContaReceberLista) => void
  aoEditar: (titulo: ContaReceberLista) => void
  aoCobrar: (titulo: ContaReceberLista) => void
  aoEstornar: (titulo: ContaReceberLista, recebimento: RecebimentoDaFicha) => void
}

/** Ficha do título em painel lateral: saldo, dados, boleto, cobranças, recebimentos e anexos. */
export function FichaTituloReceber({ titulo, hoje, podeReceber, podeEstornar, podeEditar, janelaPorCima, aoFechar, aoReceber, aoEditar, aoCobrar, aoEstornar }: Props) {
  const botaoFechar = useRef<HTMLButtonElement>(null)
  const [avisoBoleto, setAvisoBoleto] = useState<string | null>(null)
  const [baixandoPdf, setBaixandoPdf] = useState(false)
  const tituloId = titulo?.id

  useEffect(() => {
    if (!tituloId) return
    setAvisoBoleto(null)
    botaoFechar.current?.focus()
  }, [tituloId])

  useEffect(() => {
    if (!tituloId || janelaPorCima) return
    const aoTeclar = (e: KeyboardEvent) => { if (e.key === 'Escape') aoFechar() }
    document.addEventListener('keydown', aoTeclar)
    return () => document.removeEventListener('keydown', aoTeclar)
  }, [tituloId, janelaPorCima, aoFechar])

  if (!titulo) return null

  const aberto = contaEmAberto(titulo)
  const grupo = grupoDoTitulo(titulo, hoje)
  const cor = COR_DO_GRUPO[grupo]
  const cartao = titulo.cartao ?? null
  const recebimentos = recebimentosDoTitulo(titulo)
  const contatos = titulo.contatosCobranca ?? []
  const recebido = Number(titulo.valorPagoPrincipal) || 0
  const bruto = Number(titulo.valorTotal) || 0
  const retido = Number(titulo.valorDesconto) || 0
  const liquido = Number(titulo.valorLiquido ?? bruto - retido) || 0
  const codigo = titulo.codigoExibicao ?? titulo.codigo
  const vencido = aberto && grupo === 'vencidas'
  const situacao =
    titulo.status === 'pago' ? (Math.abs(valorDaLinha(titulo) - liquido) > 0.004 ? `Recebido · previsto ${formatarMoedaBr(liquido)}` : 'Recebido')
    : titulo.status === 'cancelado' ? 'Cancelado'
    : `${cartao ? 'Repasse previsto para' : 'Vence em'} ${formatarDataBr(titulo.vencimento)} · ${textoDoPrazo(diasDoVencimento(titulo.vencimento, hoje))}`
  const boleto = titulo.boleto ?? null
  const editavel = titulo.status === 'aberto' && titulo.origem === 'manual'

  async function copiarLinha() {
    try {
      await navigator.clipboard.writeText(boleto?.linhaDigitavel ?? '')
      setAvisoBoleto('Linha digitável copiada.')
    } catch {
      setAvisoBoleto('Não foi possível copiar: selecione a linha e copie à mão.')
    }
  }

  async function baixarPdf() {
    setBaixandoPdf(true)
    setAvisoBoleto(null)
    try {
      const { data } = await clienteHttp.get<{ nome: string; base64: string }>(`/boletos/${titulo!.id}/pdf`)
      const link = document.createElement('a')
      link.href = `data:application/pdf;base64,${data.base64}`
      link.download = data.nome || `boleto-${codigo}.pdf`
      link.click()
      setAvisoBoleto('PDF do boleto baixado.')
    } catch (e) {
      setAvisoBoleto(extrairMensagemApi(e, 'Não foi possível baixar o PDF do boleto.'))
    } finally {
      setBaixandoPdf(false)
    }
  }

  const marco = (corDoPonto: string, ultimo = false) => (
    <>
      <i aria-hidden className={cn('absolute left-[3px] top-1.5 size-[7px] rounded-full', corDoPonto)} />
      {!ultimo && <i aria-hidden className="absolute bottom-0 left-[6px] top-4 w-px bg-border" />}
    </>
  )

  return (
    <>
      <button type="button" aria-label="Fechar a ficha do título" tabIndex={-1} className="fixed inset-0 z-40 cursor-default bg-black/20" onClick={aoFechar} />
      <aside role="dialog" aria-label={`Título ${codigo}`} className="fixed inset-y-0 right-0 z-40 flex w-full max-w-[30rem] flex-col border-l border-border bg-card shadow-2xl">
        <header className="flex items-start justify-between gap-3 px-5 pb-1 pt-5">
          <div className="min-w-0">
            <h2 className="text-[17px] font-semibold leading-snug">{cartao?.clienteNome || nomeDoPagador(titulo)}</h2>
            <p className="truncate text-sm text-muted-foreground">{codigo}{titulo.numeroDocumento ? ` · ${titulo.numeroDocumento}` : ''}</p>
          </div>
          <Button ref={botaoFechar} type="button" variant="outline" size="sm" name="fechar-ficha" onClick={aoFechar}>Fechar</Button>
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-16">
          <p className="mt-4 font-mono text-[34px] font-medium leading-tight tracking-tight tabular-nums">{formatarMoedaBr(valorDaLinha(titulo))}</p>
          <p className={cn('text-sm', cor.texto)}>{situacao}</p>
          {aberto && recebido > 0 && <p className="text-sm text-muted-foreground">Já recebido {formatarMoedaBr(recebido)} de {formatarMoedaBr(liquido)}</p>}

          {cartao && (
            <dl className="mt-3 grid grid-cols-[1fr_auto] gap-x-4 gap-y-1 text-sm">
              <dt className="text-muted-foreground">Valor da venda nesta parcela</dt><dd className="text-right font-mono tabular-nums">{formatarMoedaBr(bruto)}</dd>
              <dt className="text-muted-foreground">Taxa da adquirente{cartao.taxaPercentual ? ` (${String(cartao.taxaPercentual).replace('.', ',')}%)` : ''}</dt><dd className="text-right font-mono tabular-nums">− {formatarMoedaBr(retido)}</dd>
              <dt className="border-t border-border/70 pt-1 font-medium">Entra na conta</dt><dd className="border-t border-border/70 pt-1 text-right font-mono font-medium tabular-nums">{formatarMoedaBr(liquido)}</dd>
            </dl>
          )}

          <div className="mt-4 flex flex-wrap gap-2">
            {aberto && podeReceber && <Button type="button" name="receber-este-titulo" onClick={() => aoReceber(titulo)}>Receber este título</Button>}
            {vencido && !cartao && titulo.pessoaId && podeEditar && <Button type="button" variant="outline" name="cobrar-cliente" onClick={() => aoCobrar(titulo)}>Cobrar o cliente</Button>}
            {podeEditar && <Button type="button" variant="outline" name="editar-titulo" onClick={() => aoEditar(titulo)}>{editavel ? 'Editar' : 'Ver cadastro'}</Button>}
          </div>

          <dl className="my-5 grid grid-cols-[8.5rem_1fr] gap-x-3 gap-y-2 border-y border-border/70 py-4 text-sm">
            <dt className="text-muted-foreground">Quem paga</dt><dd>{nomeDoPagador(titulo)}</dd>
            {cartao?.clienteNome && (<><dt className="text-muted-foreground">Cliente da venda</dt><dd>{cartao.clienteNome}</dd></>)}
            {cartao?.totalParcelas ? (<><dt className="text-muted-foreground">Parcela</dt><dd>{cartao.parcela ?? 1} de {cartao.totalParcelas}</dd></>) : null}
            <dt className="text-muted-foreground">Origem</dt>
            <dd>
              {titulo.origem === 'pedido_venda' && titulo.origemId ? (
                <Link href={`/pedidos-venda/${titulo.origemId}`} className="text-primary underline-offset-2 hover:underline">Abrir o pedido de venda</Link>
              ) : (
                rotuloOrigemContaReceber(titulo.origem)
              )}
            </dd>
            <dt className="text-muted-foreground">Forma</dt><dd>{titulo.formaRecebimento ? rotuloFormaRecebimento(titulo.formaRecebimento) : 'Não informada'}</dd>
            <dt className="text-muted-foreground">Plano financeiro</dt><dd>{titulo.planoFinanceiro?.nome ?? '—'}</dd>
            <dt className="text-muted-foreground">Emissão</dt><dd className="font-mono tabular-nums">{formatarDataBr(titulo.dataEmissao)}</dd>
            <dt className="text-muted-foreground">Vencimento</dt><dd className="font-mono tabular-nums">{formatarDataBr(titulo.vencimento)}</dd>
            {!cartao && (<><dt className="text-muted-foreground">Valor do título</dt><dd className="font-mono tabular-nums">{formatarMoedaBr(bruto)}</dd></>)}
            {!cartao && retido > 0 && (<><dt className="text-muted-foreground">Desconto</dt><dd className="font-mono tabular-nums">− {formatarMoedaBr(retido)}</dd></>)}
            {titulo.observacao && (<><dt className="text-muted-foreground">Observação</dt><dd className="whitespace-pre-wrap break-words">{titulo.observacao}</dd></>)}
          </dl>

          {boleto && (
            <section className="mb-5">
              <h3 className="mb-1.5 text-[13px] font-semibold">Boleto</h3>
              <p className="text-sm">{rotuloSituacaoBoleto(boleto.status)}</p>
              {boleto.linhaDigitavel && <p className="mt-1.5 break-all rounded-md bg-muted/60 px-3 py-2 font-mono text-[13px]">{boleto.linhaDigitavel}</p>}
              <div className="mt-2 flex flex-wrap items-center gap-2">
                {boleto.linhaDigitavel && <Button type="button" variant="outline" size="sm" name="copiar-linha-digitavel" onClick={() => void copiarLinha()}>Copiar linha digitável</Button>}
                {boleto.status === 'emitido' && <Button type="button" variant="outline" size="sm" name="baixar-pdf-boleto" disabled={baixandoPdf} onClick={() => void baixarPdf()}>{baixandoPdf ? 'Baixando…' : 'Baixar PDF (2ª via)'}</Button>}
              </div>
              <p role="status" className="mt-1 text-sm text-muted-foreground">{avisoBoleto ?? ''}</p>
            </section>
          )}

          <section className="mb-5">
            <h3 className="mb-2.5 text-[13px] font-semibold">Histórico</h3>
            <ol className="text-sm">
              <li className="relative pb-3.5 pl-5">
                {marco('bg-foreground/30')}
                {titulo.origem === 'pedido_venda' ? 'Título gerado pela venda' : 'Título lançado'}
                <span className="block text-xs text-muted-foreground">{formatarDataBr(titulo.dataCadastro ?? titulo.createdAt)}</span>
              </li>
              {contatos.map((ct) => (
                <li key={ct.id} className="relative pb-3.5 pl-5">
                  {marco('bg-amber-500')}
                  Cobrança por {rotuloMeioDeContato(ct.meio)}
                  <span className="block text-xs text-muted-foreground">{[formatarDataBr(ct.data), ct.usuario?.name].filter(Boolean).join(' · ')}</span>
                  {ct.observacao && <span className="block text-xs text-muted-foreground">{ct.observacao}</span>}
                </li>
              ))}
              {recebimentos.map((r) => (
                <li key={r.id} className="relative pb-3.5 pl-5">
                  {marco(r.estornado ? 'bg-foreground/30' : COR_DO_GRUPO.recebidos.fundo)}
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <span className={cn(r.estornado && 'text-muted-foreground line-through')}>Recebimento de <span className="font-mono tabular-nums">{formatarMoedaBr(r.total)}</span></span>
                      {r.estornado && <span className="ml-2 text-muted-foreground">Estornado</span>}
                      <span className="block text-xs text-muted-foreground">{[formatarDataBr(r.data), r.conta, r.usuario].filter(Boolean).join(' · ')}</span>
                      {(r.acrescimos > 0 || r.desconto > 0) && (
                        <span className="block text-xs text-muted-foreground">
                          {[`valor ${formatarMoedaBr(r.principal)}`, r.acrescimos > 0 ? `juros e multa ${formatarMoedaBr(r.acrescimos)}` : '', r.desconto > 0 ? `desconto ${formatarMoedaBr(r.desconto)}` : ''].filter(Boolean).join(' · ')}
                        </span>
                      )}
                      {r.doCaixa && !r.estornado && <span className="block text-xs text-muted-foreground">Recebido no caixa: desfaz-se pela devolução da venda.</span>}
                    </div>
                    {podeEstornar && !r.estornado && !r.doCaixa && (
                      <Button type="button" variant="outline" size="sm" name="estornar-recebimento" aria-label={`Estornar o recebimento de ${formatarMoedaBr(r.total)} de ${formatarDataBr(r.data)}`} onClick={() => aoEstornar(titulo, r)}>Estornar</Button>
                    )}
                  </div>
                </li>
              ))}
              <li className="relative pl-5">
                {marco(cor.fundo, true)}
                {titulo.status === 'pago' ? 'Título quitado' : titulo.status === 'cancelado' ? 'Título cancelado' : `Aguardando ${formatarMoedaBr(saldoDaConta(titulo))}`}
              </li>
            </ol>
          </section>

          <AnexosContaReceber contaId={titulo.id} somenteLeitura={!podeEditar || titulo.status === 'cancelado'} />
        </div>
      </aside>
    </>
  )
}
