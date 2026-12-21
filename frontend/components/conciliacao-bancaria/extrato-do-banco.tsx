'use client'

import { useEffect, useState } from 'react'
import { Download, Landmark, RefreshCw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { CardPadrao } from '@/components/ui/card-padrao'
import { formatarDataBr } from '@/lib/conciliacao-bancaria'
import { formatarMoedaBr } from '@/lib/contas-a-pagar'
import { extrairMensagemApi } from '@/lib/extrair-mensagem-api'
import { clienteHttp } from '@/services/api'

type Situacao = { ativo: boolean; motivo: string; bancoNome: string; contaEmpresaId: string }
type Saldo = { disponivel: number; bloqueado: number; consultadoEm: string }

type Props = {
  contaEmpresaId: string
  dataDe: string
  dataAte: string
  podeEditar: boolean
  /** Chamado depois que o extrato do banco entrou, para a tela buscar de novo. */
  aoImportar: () => Promise<void> | void
}

const hora = (iso: string) => {
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
}

/**
 * Saldo e extrato direto do banco conectado (Configurações › Integrações › Bancos › Extrato e saldo).
 * Só aparece na conta do sistema ligada ao serviço.
 */
export function ExtratoDoBanco({ contaEmpresaId, dataDe, dataAte, podeEditar, aoImportar }: Props) {
  const [situacao, setSituacao] = useState<Situacao | null>(null)
  const [saldo, setSaldo] = useState<Saldo | null>(null)
  const [consultando, setConsultando] = useState(false)
  const [buscando, setBuscando] = useState(false)
  const [mensagem, setMensagem] = useState('')
  const [erro, setErro] = useState('')

  // Cada conta do sistema pode ter o seu banco conectado: pergunta pelo desta conta.
  useEffect(() => {
    let cancelado = false
    setSituacao(null)
    if (!contaEmpresaId) return
    clienteHttp
      .get<Situacao>('/conciliacao-bancaria/banco', { params: { contaEmpresaId } })
      .then(({ data }) => {
        if (!cancelado) setSituacao(data)
      })
      .catch(() => undefined)
    return () => {
      cancelado = true
    }
  }, [contaEmpresaId])

  // Trocar de conta apaga o saldo e os avisos da conta anterior.
  useEffect(() => {
    setSaldo(null)
    setMensagem('')
    setErro('')
  }, [contaEmpresaId])

  if (!situacao || !contaEmpresaId || situacao.contaEmpresaId !== contaEmpresaId) return null
  if (!situacao.ativo) {
    return situacao.motivo ? (
      <p role="status" className="rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-sm text-amber-900 dark:text-amber-200">
        {situacao.motivo}
      </p>
    ) : null
  }

  async function consultarSaldo() {
    setConsultando(true)
    setErro('')
    try {
      const { data } = await clienteHttp.get<{ saldo: Saldo }>('/conciliacao-bancaria/banco/saldo', { params: { contaEmpresaId } })
      setSaldo(data.saldo)
    } catch (e) {
      setErro(extrairMensagemApi(e, 'Não foi possível consultar o saldo no banco.'))
    } finally {
      setConsultando(false)
    }
  }

  async function buscarExtrato() {
    if (!dataDe || !dataAte) {
      setErro('Informe a data inicial e a data final acima.')
      return
    }
    setBuscando(true)
    setErro('')
    setMensagem('')
    try {
      const { data } = await clienteHttp.post<{ importadas: number; duplicadas: number; noBanco: number }>('/conciliacao-bancaria/banco/extrato', { dataDe, dataAte, contaEmpresaId })
      setMensagem(
        data.noBanco === 0
          ? `O ${situacao?.bancoNome} não tem lançamentos de ${formatarDataBr(dataDe)} a ${formatarDataBr(dataAte)}.`
          : `${data.importadas} lançamento(s) novo(s) do ${situacao?.bancoNome}; ${data.duplicadas} já estavam aqui.`
      )
      await aoImportar()
    } catch (e) {
      setErro(extrairMensagemApi(e, 'Não foi possível buscar o extrato no banco.'))
    } finally {
      setBuscando(false)
    }
  }

  return (
    <CardPadrao compacto>
      <div data-extrato-do-banco className="flex flex-wrap items-center gap-x-6 gap-y-3">
        <div className="flex min-w-[min(220px,100%)] flex-1 items-center gap-3">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground" aria-hidden>
            <Landmark className="h-5 w-5" />
          </span>
          <div>
            <p className="text-sm font-medium">Esta conta está ligada ao {situacao.bancoNome}</p>
            <p role="status" className="text-sm text-muted-foreground">
              {saldo
                ? `Saldo disponível no banco: ${formatarMoedaBr(saldo.disponivel)}${saldo.bloqueado > 0 ? ` (mais ${formatarMoedaBr(saldo.bloqueado)} bloqueado)` : ''}, consultado às ${hora(saldo.consultadoEm)}.`
                : 'Saldo ainda não consultado.'}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button type="button" name="conciliacao-consultar-saldo" variant="outline" disabled={consultando} onClick={() => void consultarSaldo()}>
            <RefreshCw className="mr-2 size-4" aria-hidden />
            {consultando ? 'Consultando…' : saldo ? 'Atualizar saldo' : 'Consultar saldo'}
          </Button>
          {podeEditar && (
            <Button type="button" name="conciliacao-buscar-extrato-banco" disabled={buscando} onClick={() => void buscarExtrato()}>
              <Download className="mr-2 size-4" aria-hidden />
              {buscando ? 'Buscando no banco…' : `Buscar extrato no ${situacao.bancoNome}`}
            </Button>
          )}
        </div>
      </div>
      {podeEditar && <p className="mt-2 text-xs text-muted-foreground">A busca usa a data inicial e a data final escolhidas acima. O que já foi trazido antes não entra de novo.</p>}
      {mensagem && (
        <p role="status" className="mt-2 text-sm text-emerald-700 dark:text-emerald-400">
          {mensagem}
        </p>
      )}
      {erro && (
        <p role="alert" className="mt-2 text-sm text-destructive">
          {erro}
        </p>
      )}
    </CardPadrao>
  )
}
