'use client'

/**
 * Trava do orçamento com Pix em aberto: enquanto o cliente tem na mão um código com o valor de
 * antes, o orçamento não se altera. Para alterar, cancela-se o Pix no banco (o código deixa de valer).
 * O servidor aplica a mesma trava; esta tela só mostra o motivo e o botão.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { Button } from '@/components/ui/button'
import { extrairMensagemApi } from '@/lib/extrair-mensagem-api'
import { atualizarPixAguardando, concluirPixDoVendedor } from '@/lib/pix-aguardando'
import { clienteHttp } from '@/services/api'

export type PixDoOrcamento = {
  id: string
  valor: number
  situacao: 'ativa' | 'paga' | 'cancelada' | 'expirada'
  expiraEm: string
  pendencia: string
  criadoPor: string
}

type Trava = { pix: PixDoOrcamento | null; trava: string }
const SEM_TRAVA: Trava = { pix: null, trava: '' }
const INTERVALO_MS = 15_000

/**
 * O Pix em aberto do orçamento. Enquanto existe, confere de tempos em tempos; quando some (pago e
 * concluído, cancelado ou vencido), chama `aoSumir` para a tela recarregar o orçamento.
 */
export function useTravaDoPix(orcamentoId: string | null, aoSumir: () => void) {
  const [estado, setEstado] = useState<Trava>(SEM_TRAVA)
  const tinha = useRef(false)
  const avisar = useRef(aoSumir)
  avisar.current = aoSumir

  const conferir = useCallback(async () => {
    if (!orcamentoId) return
    try {
      const { data } = await clienteHttp.get<Trava>(`/receber-pagamento/pix/orcamento/${orcamentoId}`)
      const pix = data.pix ?? null
      setEstado({ pix, trava: pix ? (data.trava ?? '') : '' })
      if (tinha.current && !pix) avisar.current()
      tinha.current = !!pix
    } catch {
      /* sem resposta agora: o servidor continua aplicando a trava ao gravar */
    }
  }, [orcamentoId])

  useEffect(() => {
    tinha.current = false
    setEstado(SEM_TRAVA)
    void conferir()
  }, [conferir])

  const temPix = !!estado.pix
  useEffect(() => {
    if (!temPix) return
    const relogio = window.setInterval(() => void conferir(), INTERVALO_MS)
    return () => window.clearInterval(relogio)
  }, [temPix, conferir])

  return { ...estado, conferir }
}

type Props = {
  pix: PixDoOrcamento
  trava: string
  /** Depois de cancelar ou concluir: confere a trava de novo. */
  aoMudar: () => void
}

export function AvisoTravaDoPix({ pix, trava, aoMudar }: Props) {
  const [confirmando, setConfirmando] = useState(false)
  const [ocupado, setOcupado] = useState(false)
  const [erro, setErro] = useState('')

  async function cancelar() {
    setOcupado(true)
    setErro('')
    try {
      await clienteHttp.post(`/receber-pagamento/pix/${pix.id}/cancelar`, {})
      setConfirmando(false)
    } catch (falha) {
      setErro(extrairMensagemApi(falha, 'Não foi possível cancelar o Pix. O orçamento continua travado.'))
    } finally {
      setOcupado(false)
      aoMudar()
      void atualizarPixAguardando()
    }
  }

  async function concluir() {
    setOcupado(true)
    setErro('')
    const r = await concluirPixDoVendedor(pix)
    if (!r.ok) setErro(r.erro)
    setOcupado(false)
    aoMudar()
  }

  return (
    <div id="orcamento-pix-trava" role="status" data-pix-situacao={pix.situacao} className="space-y-2 rounded-md border border-amber-500/60 bg-amber-50 p-3 text-sm print:hidden dark:bg-amber-950/30">
      <p className="font-medium">{trava}</p>
      {pix.situacao === 'paga' ? (
        <>
          <p>
            {pix.pendencia
              ? `A venda ainda não foi concluída: ${pix.pendencia} O sistema tenta de novo sozinho a cada 5 minutos.`
              : 'O sistema conclui o recebimento sozinho em instantes.'}
          </p>
          <div className="flex flex-wrap gap-2">
            <Button type="button" name="concluir-pix-do-orcamento" className="min-h-11" disabled={ocupado} onClick={() => void concluir()}>
              {ocupado ? 'Concluindo…' : 'Concluir o recebimento agora'}
            </Button>
            <Link href="/orcamentos#pix-aguardando" className="inline-flex min-h-11 items-center rounded-md border border-input bg-background px-3 font-medium underline">
              Ver em Pix aguardando
            </Link>
          </div>
        </>
      ) : confirmando ? (
        <>
          <p>O código que o cliente recebeu deixa de valer no banco. Se ele ainda for pagar, você terá de gerar e enviar outro. Cancelar o Pix?</p>
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="destructive" name="confirmar-cancelar-pix" className="min-h-11" disabled={ocupado} onClick={() => void cancelar()}>
              {ocupado ? 'Cancelando no banco…' : 'Sim, cancelar o Pix'}
            </Button>
            <Button type="button" variant="outline" name="manter-pix" className="min-h-11" disabled={ocupado} onClick={() => setConfirmando(false)}>
              Manter o Pix
            </Button>
          </div>
        </>
      ) : (
        <>
          <p>Os campos ficam travados para o valor não mudar depois que o cliente recebeu o código. Se o cliente pagar, a venda é concluída sozinha.</p>
          <Button type="button" variant="outline" name="cancelar-pix-e-editar" className="min-h-11 bg-background" onClick={() => setConfirmando(true)}>
            Cancelar o Pix e editar
          </Button>
        </>
      )}
      {erro ? (
        <p id="orcamento-pix-trava-erro" role="alert" className="text-destructive">
          {erro}
        </p>
      ) : null}
    </div>
  )
}