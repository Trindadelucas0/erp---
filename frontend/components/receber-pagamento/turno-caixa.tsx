'use client'

import { useCallback, useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { BotaoPrimario } from '@/components/ui/botao-primario'
import { classesCampoLista } from '@/components/ui/classes-campo'
import { InputPadrao } from '@/components/ui/input-padrao'
import { cn } from '@/lib/utils'
import { extrairMensagemApi } from '@/lib/extrair-mensagem-api'
import { formatarMoeda } from '@/lib/receber-pagamento-orcamento'
import { clienteHttp } from '@/services/api'

export type TurnoCaixa = {
  id: string
  numero: number
  status: 'aberto' | 'fechado'
  operadorNome: string
  abertoEm: string
  valorAbertura: number
  totalDinheiro: number
  quantidadeVendas: number
  valorEsperado: number
}

function lerValor(texto: string): number {
  const limpo = texto.trim().replace(/\s|R\$/g, '')
  if (!limpo) return NaN
  return Number(limpo.includes(',') ? limpo.replace(/\./g, '').replace(',', '.') : limpo)
}

function hora(iso: string) {
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })
}

const SEM_LIBERACAO =
  'Seu cargo não tem liberação para abrir ou fechar o turno do caixa. Peça ao Administrador (Pessoas › Cargos › Receber pagamento).'

/**
 * Turno do caixa: o dinheiro recebido fica no turno de quem recebeu; ao fechar,
 * o total das vendas em dinheiro entra na conta Carteira.
 */
export function TurnoCaixaCard({
  podeOperar,
  aoMudar,
  versao,
  children,
}: {
  /** Linha extra dentro da faixa (ex.: situação dos meios de pagamento). */
  children?: React.ReactNode
  podeOperar: boolean
  aoMudar: (turno: TurnoCaixa | null) => void
  /** Muda depois de cada recebimento, para recarregar os totais. */
  versao: number
}) {
  const [turno, setTurno] = useState<TurnoCaixa | null>(null)
  const [contaCarteira, setContaCarteira] = useState<string | null>(null)
  const [carregando, setCarregando] = useState(true)
  const [valorAbertura, setValorAbertura] = useState('0,00')
  const [valorContado, setValorContado] = useState('')
  const [observacao, setObservacao] = useState('')
  const [fechando, setFechando] = useState(false)
  const [gravando, setGravando] = useState(false)
  const [erro, setErro] = useState('')
  const [mensagem, setMensagem] = useState('')

  const carregar = useCallback(async () => {
    setCarregando(true)
    try {
      const { data } = await clienteHttp.get<{ turno: TurnoCaixa | null; contaCarteira: { nome: string } | null }>('/turnos-caixa/atual')
      setTurno(data.turno)
      setContaCarteira(data.contaCarteira?.nome ?? null)
      aoMudar(data.turno)
    } catch (falha) {
      setErro(extrairMensagemApi(falha, 'Não foi possível carregar o turno do caixa.'))
    } finally {
      setCarregando(false)
    }
  }, [aoMudar])

  useEffect(() => {
    void carregar()
  }, [carregar, versao])

  async function abrir() {
    const valor = valorAbertura.trim() ? lerValor(valorAbertura) : 0
    if (!Number.isFinite(valor) || valor < 0) {
      setErro('Valor de abertura inválido. Use, por exemplo, 100,00.')
      return
    }
    setGravando(true)
    setErro('')
    setMensagem('')
    try {
      await clienteHttp.post('/turnos-caixa/abrir', { valorAbertura: valor })
      setMensagem('Turno aberto. Já pode receber em dinheiro.')
      await carregar()
    } catch (falha) {
      setErro(extrairMensagemApi(falha, 'Não foi possível abrir o turno.'))
    } finally {
      setGravando(false)
    }
  }

  async function fechar() {
    if (!turno) return
    const valor = lerValor(valorContado)
    if (!Number.isFinite(valor) || valor < 0) {
      setErro('Informe o valor contado na gaveta (ex.: 350,00).')
      return
    }
    setGravando(true)
    setErro('')
    setMensagem('')
    try {
      const { data } = await clienteHttp.post<{ mensagem: string }>(`/turnos-caixa/${turno.id}/fechar`, {
        valorContado: valor,
        observacao: observacao.trim() || undefined,
      })
      setMensagem(data.mensagem)
      setFechando(false)
      setValorContado('')
      setObservacao('')
      await carregar()
    } catch (falha) {
      setErro(extrairMensagemApi(falha, 'Não foi possível fechar o turno.'))
    } finally {
      setGravando(false)
    }
  }

  const selo = 'shrink-0 rounded-full border px-2.5 py-0.5 text-xs font-semibold'

  // Faixa compacta: a situação do turno numa linha, para a lista de orçamentos ficar no alto da tela.
  return (
    <section id="turno-caixa" aria-label="Turno do caixa" className="rounded-md border border-border bg-card p-3 text-sm print:hidden">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        {carregando && !turno ? (
          <p className="text-muted-foreground">Carregando o turno do caixa…</p>
        ) : turno ? (
          <>
            <span className={cn(selo, 'border-emerald-600/40 bg-emerald-50 text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300')}>
              Turno nº {turno.numero} aberto
            </span>
            <p className="min-w-0 flex-1 text-muted-foreground max-sm:basis-full" role="status">
              Desde {hora(turno.abertoEm)} ({turno.operadorNome}) · Abertura {formatarMoeda(turno.valorAbertura)} · Vendas em dinheiro:{' '}
              {turno.quantidadeVendas} ({formatarMoeda(turno.totalDinheiro)}) ·{' '}
              <strong className="text-foreground">Esperado na gaveta: {formatarMoeda(turno.valorEsperado)}</strong>
            </p>
            {podeOperar && !fechando ? (
              <Button type="button" variant="outline" size="sm" name="turno-fechar" onClick={() => setFechando(true)}>
                Fechar turno
              </Button>
            ) : null}
          </>
        ) : (
          <>
            <span className={cn(selo, 'border-amber-600/40 bg-amber-50 text-amber-900 dark:bg-amber-950/40 dark:text-amber-300')}>Nenhum turno aberto</span>
            <p className="min-w-0 flex-1 text-muted-foreground max-sm:basis-full" role="status">
              Para receber em dinheiro, abra o turno com o troco inicial da gaveta.
            </p>
            {podeOperar ? (
              <div className="flex flex-wrap items-center gap-2">
                <label htmlFor="turno-valor-abertura" className="text-sm font-medium">
                  Valor de abertura (troco)
                </label>
                <input
                  id="turno-valor-abertura"
                  name="turno-valor-abertura"
                  inputMode="decimal"
                  value={valorAbertura}
                  onChange={(e) => setValorAbertura(e.target.value)}
                  className={cn(classesCampoLista, 'w-28')}
                />
                <BotaoPrimario type="button" name="turno-abrir" disabled={gravando} onClick={() => void abrir()}>
                  {gravando ? 'Abrindo…' : 'Abrir turno'}
                </BotaoPrimario>
              </div>
            ) : null}
          </>
        )}
      </div>
      {turno && fechando ? (
        <div className="mt-3 grid gap-3 sm:grid-cols-[minmax(0,12rem)_minmax(0,1fr)_auto_auto] sm:items-end">
          <InputPadrao
            id="turno-valor-contado"
            name="turno-valor-contado"
            rotulo="Valor contado na gaveta"
            inputMode="decimal"
            value={valorContado}
            onChange={(e) => setValorContado(e.target.value)}
            placeholder="0,00"
          />
          <InputPadrao
            id="turno-observacao"
            name="turno-observacao"
            rotulo="Observação do fechamento"
            value={observacao}
            onChange={(e) => setObservacao(e.target.value)}
          />
          <BotaoPrimario type="button" disabled={gravando} onClick={() => void fechar()}>
            {gravando ? 'Fechando…' : 'Confirmar fechamento'}
          </BotaoPrimario>
          <Button type="button" variant="outline" disabled={gravando} onClick={() => setFechando(false)}>
            Cancelar
          </Button>
          <p className="text-sm text-muted-foreground sm:col-span-4">
            Ao fechar, {formatarMoeda(turno.totalDinheiro)} das vendas em dinheiro entram na conta {contaCarteira ?? 'Carteira'}. A
            diferença entre o contado e o esperado fica escrita no turno.
          </p>
        </div>
      ) : null}
      {!podeOperar && !(carregando && !turno) ? (
        <p id="turno-sem-liberacao" className="mt-2 text-sm text-muted-foreground">
          {SEM_LIBERACAO}
        </p>
      ) : null}
      {mensagem ? (
        <p className="mt-2 text-sm text-foreground" role="status">
          {mensagem}
        </p>
      ) : null}
      {erro ? (
        <p className="mt-2 text-sm text-destructive" role="alert">
          {erro}
        </p>
      ) : null}
      {children ? <div className="mt-2 border-t border-border/60 pt-2">{children}</div> : null}
    </section>
  )
}
