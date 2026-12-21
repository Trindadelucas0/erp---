'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { Copy, QrCode } from 'lucide-react'
import { clienteHttp } from '@/services/api'
import { extrairMensagemApi } from '@/lib/extrair-mensagem-api'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { cn } from '@/lib/utils'

export type PixDoCaixa = {
  id: string
  orcamentoId: string
  valor: number
  situacao: 'ativa' | 'paga' | 'cancelada' | 'expirada'
  copiaECola: string
  qrCodeSvg: string
  expiraEm: string
  pagoEm: string | null
  bancoNome: string
  aviso: string
  /** Pix de teste do modo homologação: não vai ao banco e é confirmado pelo botão da tela. */
  simulado?: boolean
}

type Props = {
  orcamentoId: string
  valorFormatado: string
  /** Avisa a tela do caixa a cada mudança (QR Code gerado, pago, vencido…). */
  aoMudar: (pix: PixDoCaixa | null) => void
  /** O que fazer depois que o banco confirma (padrão: "Clique em Receber."). */
  depoisDePago?: string
  /** Gerado pelo vendedor, na tela do orçamento: vale mais tempo e entra em "Pix aguardando". */
  doVendedor?: boolean
  /** Pix de uma parte do pagamento dividido (menor que o total do orçamento); sem ele, o total. */
  valor?: number
  /** Total do orçamento: ao retomar um Pix já gerado, só vale o do mesmo valor esperado aqui. */
  total?: number
}

const INTERVALO_MS = 3000

const hora = (iso: string) => {
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
}

/** Dia e hora (o QR Code do vendedor vale mais de um dia). */
const validade = (iso: string) => {
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })
}

/** Gera a cobrança no banco e confere sozinho, a cada poucos segundos, até o cliente pagar. */
function usePixQrCode(orcamentoId: string, aoMudar: (pix: PixDoCaixa | null) => void, doVendedor = false, valor?: number, total?: number) {
  const [pix, setPix] = useState<PixDoCaixa | null>(null)
  const [gerando, setGerando] = useState(false)
  const [erro, setErro] = useState('')
  const [copiado, setCopiado] = useState(false)
  const [cancelando, setCancelando] = useState(false)
  const [confirmando, setConfirmando] = useState(false)
  // Outro Pix deste orçamento, de valor diferente, ainda com o cliente: só gera outro depois de cancelar.
  const [outro, setOutro] = useState<PixDoCaixa | null>(null)
  const avisar = useRef(aoMudar)
  avisar.current = aoMudar

  const guardar = useCallback((novo: PixDoCaixa | null) => {
    setPix(novo)
    avisar.current(novo)
  }, [])

  // Retoma o Pix que já existe para este orçamento (gerado antes, aqui ou pelo vendedor).
  useEffect(() => {
    let ativo = true
    clienteHttp
      .get<{ pix: { id: string; valor: number } | null }>(`/receber-pagamento/pix/orcamento/${orcamentoId}`)
      .then(async ({ data }) => {
        if (!ativo || !data.pix) return
        const completo = await clienteHttp.get<{ pix: PixDoCaixa }>(`/receber-pagamento/pix/${data.pix.id}`)
        if (!ativo) return
        const esperado = valor ?? total
        const mesmoValor = esperado == null || Math.round(completo.data.pix.valor * 100) === Math.round(esperado * 100)
        if (mesmoValor) guardar(completo.data.pix)
        else setOutro(completo.data.pix)
      })
      .catch(() => undefined)
    return () => {
      ativo = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- só ao abrir
  }, [orcamentoId])

  /** Cancela no banco o QR Code em aberto (o código deixa de valer). */
  async function cancelar(alvo: PixDoCaixa) {
    setCancelando(true)
    setErro('')
    try {
      const { data } = await clienteHttp.post<{ pix: PixDoCaixa }>(`/receber-pagamento/pix/${alvo.id}/cancelar`, {})
      if (outro?.id === alvo.id) setOutro(null)
      else guardar(data.pix)
    } catch (falha) {
      setErro(extrairMensagemApi(falha, 'Não foi possível cancelar o Pix agora. Tente de novo em instantes.'))
    } finally {
      setCancelando(false)
    }
  }

  /** Modo homologação: dá o Pix de teste como pago, sem banco. */
  async function confirmarHomologacao() {
    if (!pix) return
    setConfirmando(true)
    setErro('')
    try {
      const { data } = await clienteHttp.post<{ pix: PixDoCaixa }>(`/receber-pagamento/pix/${pix.id}/confirmar-homologacao`, {})
      guardar(data.pix)
    } catch (falha) {
      setErro(extrairMensagemApi(falha, 'Não foi possível confirmar o Pix de teste.'))
    } finally {
      setConfirmando(false)
    }
  }

  async function gerar() {
    setGerando(true)
    setErro('')
    setCopiado(false)
    try {
      const { data } = await clienteHttp.post<{ pix: PixDoCaixa }>('/receber-pagamento/pix', doVendedor ? { orcamentoId, origem: 'vendedor', ...(valor != null ? { valor } : {}) } : { orcamentoId })
      guardar(data.pix)
    } catch (falha) {
      setErro(extrairMensagemApi(falha, 'Não foi possível gerar o QR Code do Pix.'))
    } finally {
      setGerando(false)
    }
  }

  // Enquanto o QR Code está em aberto, pergunta ao banco a cada poucos segundos.
  const id = pix?.id
  const emAberto = pix?.situacao === 'ativa'
  useEffect(() => {
    if (!id || !emAberto) return
    let cancelado = false
    const consultar = async () => {
      try {
        const { data } = await clienteHttp.get<{ pix: PixDoCaixa }>(`/receber-pagamento/pix/${id}`)
        if (!cancelado) guardar(data.pix)
      } catch {
        // Falha de rede: tenta de novo na próxima volta.
      }
    }
    const relogio = window.setInterval(() => void consultar(), INTERVALO_MS)
    return () => {
      cancelado = true
      window.clearInterval(relogio)
    }
  }, [id, emAberto, guardar])

  async function copiar() {
    if (!pix) return
    try {
      await navigator.clipboard.writeText(pix.copiaECola)
      setCopiado(true)
    } catch {
      setErro('Não deu para copiar sozinho. Selecione o código e copie.')
    }
  }

  const encerrado = pix?.situacao === 'cancelada' || pix?.situacao === 'expirada'
  return { pix, gerando, erro, copiado, encerrado, gerar, copiar, cancelar, cancelando, outro, confirmarHomologacao, confirmando }
}

/** QR Code do Pix no caixa: gera a cobrança no banco e confere sozinho até o cliente pagar. */
export function PixQrCodeDoCaixa({ orcamentoId, valorFormatado, aoMudar, depoisDePago = 'Clique em Receber.', doVendedor = false, valor, total }: Props) {
  const { pix, gerando, erro, copiado, encerrado, gerar, copiar, cancelar, cancelando, outro, confirmarHomologacao, confirmando } = usePixQrCode(orcamentoId, aoMudar, doVendedor, valor, total)
  const reais = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })

  return (
    <div className="space-y-3 rounded-md border border-border p-3 text-sm" data-pix-situacao={pix?.situacao ?? 'sem-qr-code'}>
      {outro && (!pix || encerrado) ? (
        <div className="space-y-2">
          <p role="status" className="font-medium">
            {outro.situacao === 'paga'
              ? `O cliente já pagou um Pix de ${reais(outro.valor)} deste orçamento. Receba com o Pix nesse valor (em mais de uma forma, a parte em Pix fica com esse valor).`
              : `Já existe um Pix de ${reais(outro.valor)} em aberto com o cliente neste orçamento. Cancele-o antes de gerar outro de ${valorFormatado}.`}
          </p>
          {outro.situacao === 'ativa' ? (
            <Button type="button" variant="outline" name="receber-pix-cancelar-outro" className="min-h-11" disabled={cancelando} onClick={() => void cancelar(outro)}>
              {cancelando ? 'Cancelando…' : `Cancelar o Pix de ${reais(outro.valor)}`}
            </Button>
          ) : null}
        </div>
      ) : !pix || encerrado ? (
        <>
          {encerrado ? (
            <p role="status" className="font-medium text-destructive">
              {pix?.situacao === 'expirada' ? 'O QR Code venceu sem pagamento.' : 'O QR Code foi cancelado no banco.'} Gere outro.
            </p>
          ) : (
            <p className="text-muted-foreground">Gere o QR Code para o cliente pagar pelo aplicativo do banco dele.</p>
          )}
          <Button type="button" variant="outline" name="receber-pix-gerar" disabled={gerando} onClick={() => void gerar()}>
            <QrCode className="mr-1 size-4" aria-hidden />
            {gerando ? 'Gerando o QR Code…' : `Gerar QR Code do Pix de ${valorFormatado}`}
          </Button>
        </>
      ) : (
        <>
          <p
            role="status"
            aria-live="polite"
            className={cn('font-medium', pix.situacao === 'paga' ? 'text-emerald-700 dark:text-emerald-400' : 'text-foreground')}
          >
            {pix.situacao === 'paga'
              ? `Pix confirmado pelo ${pix.bancoNome}${pix.pagoEm ? ` às ${hora(pix.pagoEm)}` : ''}. ${depoisDePago}`
              : pix.simulado
                ? `Pix de teste de ${valorFormatado} (modo homologação): nenhum banco é chamado. Clique em "Confirmar Pix (homologação)" para dar como recebido.`
                : `Aguardando o cliente pagar ${valorFormatado}… O sistema confere no ${pix.bancoNome} sozinho. O QR Code vale até ${doVendedor ? validade(pix.expiraEm) : hora(pix.expiraEm)}.`}
          </p>
          {pix.situacao === 'ativa' && pix.simulado ? (
            <Button type="button" name="receber-pix-confirmar-homologacao" className="min-h-11" disabled={confirmando || cancelando} onClick={() => void confirmarHomologacao()}>
              {confirmando ? 'Confirmando…' : 'Confirmar Pix (homologação)'}
            </Button>
          ) : null}
          {pix.situacao === 'ativa' ? (
            <div className="flex flex-wrap items-start gap-4">
              {pix.qrCodeSvg ? (
                // O QR Code vem pronto do servidor como SVG.
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={`data:image/svg+xml;utf8,${encodeURIComponent(pix.qrCodeSvg)}`}
                  alt={`QR Code do Pix de ${valorFormatado}`}
                  width={220}
                  height={220}
                  className="rounded bg-white"
                />
              ) : null}
              <div className="min-w-[min(220px,100%)] flex-1 space-y-2">
                <Label htmlFor="receber-pix-copia-e-cola">Pix copia e cola</Label>
                <textarea
                  id="receber-pix-copia-e-cola"
                  name="receber-pix-copia-e-cola"
                  readOnly
                  rows={4}
                  value={pix.copiaECola}
                  onFocus={(e) => e.currentTarget.select()}
                  className="w-full break-all rounded-md border border-input bg-muted px-2 py-1 font-mono text-xs"
                />
                <div className="flex flex-wrap gap-2">
                  <Button type="button" variant="outline" name="receber-pix-copiar" className="min-h-11" onClick={() => void copiar()}>
                    <Copy className="mr-1 size-4" aria-hidden />
                    {copiado ? 'Código copiado' : 'Copiar código'}
                  </Button>
                  <Button type="button" variant="outline" name="receber-pix-cancelar" className="min-h-11" disabled={cancelando} onClick={() => void cancelar(pix)}>
                    {cancelando ? 'Cancelando…' : 'Cancelar este Pix'}
                  </Button>
                </div>
              </div>
            </div>
          ) : null}
          {pix.aviso ? (
            <p role="status" className="text-amber-800 dark:text-amber-300">
              {pix.aviso}
            </p>
          ) : null}
        </>
      )}
      {erro ? (
        <p role="alert" className="text-destructive">
          {erro}
        </p>
      ) : null}
    </div>
  )
}
