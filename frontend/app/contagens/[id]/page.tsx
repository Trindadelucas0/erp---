'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { useParams } from 'next/navigation'
import { useRouterComTransicao as useRouter } from '@/components/compartilhado/provedor-transicao-telas'
import { X } from 'lucide-react'
import { ProtegerRota } from '@/components/compartilhado/proteger-rota'
import { ModalConfirmacao } from '@/components/compartilhado/modal-confirmacao'
import { clienteHttp } from '@/services/api'
import { extrairMensagemApi } from '@/lib/extrair-mensagem-api'
import { textoQtdParaNumero } from '@/lib/qtd-contagem-input'
import { Button } from '@/components/ui/button'
import { TituloPagina } from '@/components/ui/titulo-pagina'
import { Label } from '@/components/ui/label'
import { Input } from '@/components/ui/input'
import { CampoLeitura, RetornoDaLeitura } from '@/components/logistica/campo-leitura'
import { erroDaLeitura, useLeituraColetor } from '@/hooks/use-leitura-coletor'
import { textoDoNumero } from '@/lib/numero-brasileiro'

type EntradaSessao = {
  id: string
  chaveNfe: string
  nomeEmitente: string | null
  documentoEmitente: string | null
  dataEmissao: string | null
  serie: string | null
  numero: string | null
}

type ItemSessao = {
  id: string
  produtoId: string
  sku: string | null
  nomeExibicao: string
  codigoBarras: string | null
  codigoOriginal: string | null
  marca: string | null
  unidade: string | null
  unidadeNome?: string | null
  descricaoEmbalagem?: string | null
  qtdEmbalagemPadrao: number | null
  qtdContada: number
  statusItem: string
}

type ItemRevisao = {
  produtoId: string
  nomeExibicao: string
  sku: string | null
  qtdContada: number
  statusItem: string
}

type RevisaoSessao = {
  id: string
  acao: string
  observacao: string | null
  criadoEm: string
  operadorNome: string
  itens: ItemRevisao[]
}

type SessaoContagem = {
  id: string
  status: string
  iniciadoEm: string | null
  finalizadoEm: string | null
  observacao: string | null
  baixadaEm?: string | null
  versao: number
  entradas: EntradaSessao[]
  itens: ItemSessao[]
  revisoes?: RevisaoSessao[]
  /** Galpões para escolher onde a mercadoria chegou (vazio quando só há um). */
  galpoes?: { id: string; nome: string }[]
  galpaoId?: string | null
}

function formatarData(iso: string | null): string {
  if (!iso) return '—'
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return '—'
  return d.toLocaleDateString('pt-BR')
}

function formatarDataHora(iso: string | null): string {
  if (!iso) return '—'
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return '—'
  return d.toLocaleString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  })
}

function rotuloAcaoRevisao(acao: string): string {
  if (acao === 'gravar') return 'Gravar'
  if (acao === 'finalizar') return 'Finalizar'
  if (acao === 'voltar_admin') return 'Voltar (admin)'
  if (acao === 'cancelar') return 'Cancelar'
  return acao
}

function AlertaEmbalagemContagem({ descricao }: { descricao: string }) {
  const [aberto, setAberto] = useState(true)

  return (
    <span className="relative inline-flex">
      <button
        type="button"
        className="flex size-5 shrink-0 items-center justify-center rounded-full bg-red-600 text-[11px] font-bold leading-none text-white animate-pulse shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-500/60"
        aria-label={aberto ? descricao : `Mostrar: ${descricao}`}
        aria-expanded={aberto}
        onClick={() => setAberto(true)}
      >
        !
      </button>
      {aberto ? (
        <span
          role="status"
          className="absolute bottom-full left-1/2 z-20 mb-1.5 flex w-max max-w-[240px] -translate-x-1/2 items-start gap-1 rounded-md border border-border bg-popover px-2 py-1.5 text-xs font-normal text-popover-foreground shadow-md"
        >
          <span className="min-w-0 flex-1 leading-snug">{descricao}</span>
          <button
            type="button"
            className="mt-0.5 shrink-0 rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
            aria-label="Fechar aviso de embalagem"
            onClick={(e) => {
              e.stopPropagation()
              setAberto(false)
            }}
          >
            <X className="size-3.5" aria-hidden />
          </button>
        </span>
      ) : null}
    </span>
  )
}

function ConteudoSessaoContagem() {
  const params = useParams()
  const router = useRouter()
  const id = typeof params.id === 'string' ? params.id : ''
  const bipRef = useRef<HTMLInputElement>(null)

  const [sessao, setSessao] = useState<SessaoContagem | null>(null)
  const [galpaoEscolhido, setGalpaoEscolhido] = useState('')
  const [carregando, setCarregando] = useState(true)
  const [acao, setAcao] = useState(false)
  const [erro, setErro] = useState<string | null>(null)
  const [mensagem, setMensagem] = useState<string | null>(null)
  const [divergentes, setDivergentes] = useState<string[]>([])
  const [codigoBip, setCodigoBip] = useState('')
  const [observacao, setObservacao] = useState('')
  const [confirmacaoSair, setConfirmacaoSair] = useState(false)
  const [confirmacaoCancelar, setConfirmacaoCancelar] = useState(false)
  const [confirmacaoFinalizarOk, setConfirmacaoFinalizarOk] = useState(false)
  const [confirmacaoFinalizarDivergencia, setConfirmacaoFinalizarDivergencia] =
    useState(false)
  const [revisaoExpandida, setRevisaoExpandida] = useState<string | null>(null)
  /** Texto cru enquanto o operador edita Qtd. Entrada (permite campo vazio). */
  const [rascunhosQtd, setRascunhosQtd] = useState<Record<string, string>>({})

  /** A versão mais nova da contagem: com leituras em fila, a tela ainda pode estar uma atrás. */
  const versaoRef = useRef(0)
  /** Bipes e quantidades digitadas vão ao servidor um por vez, na ordem em que foram feitos. */
  const corrente = useRef<Promise<unknown>>(Promise.resolve())
  function emOrdem<R>(fazer: () => Promise<R>): Promise<R> {
    const vez = corrente.current.then(fazer)
    corrente.current = vez.catch(() => undefined)
    return vez
  }

  const editavel =
    (sessao?.status === 'aberta' || sessao?.status === 'em_andamento') && !sessao?.baixadaEm

  const sessaoFinalizada =
    sessao?.status === 'ok' ||
    sessao?.status === 'divergente' ||
    sessao?.status === 'cancelada'

  const carregar = useCallback(async () => {
    if (!id) return
    setCarregando(true)
    setErro(null)
    try {
      const { data } = await clienteHttp.get<SessaoContagem>(`/contagens/${id}`)
      setSessao(data)
      versaoRef.current = data.versao
      setObservacao(data.observacao ?? '')
      setRascunhosQtd({})
      if (data.status === 'divergente') {
        setDivergentes(
          data.itens
            .filter((i) => i.statusItem === 'divergente')
            .map((i) => i.nomeExibicao)
        )
      }
    } catch (e) {
      setErro(extrairMensagemApi(e, 'Falha ao carregar contagem.'))
    } finally {
      setCarregando(false)
    }
  }, [id])

  useEffect(() => {
    void carregar()
  }, [carregar])

  useEffect(() => {
    if (editavel) bipRef.current?.focus()
  }, [editavel, sessao?.id])

  function atualizarItemLocal(item: ItemSessao) {
    setSessao((prev) => {
      if (!prev) return prev
      return {
        ...prev,
        itens: prev.itens.map((i) => (i.id === item.id ? item : i)),
      }
    })
  }

  function aplicarVersao(novaVersao: number) {
    versaoRef.current = novaVersao
    setSessao((prev) => (prev ? { ...prev, versao: novaVersao } : prev))
  }

  function montarItensQtdFlush(): Array<{ itemId: string; qtdContada: number }> {
    if (!sessao) return []
    return sessao.itens.map((i) => {
      const rascunho = rascunhosQtd[i.id]
      const qtdContada =
        rascunho !== undefined
          ? textoQtdParaNumero(rascunho)
          : Number.isFinite(i.qtdContada) && i.qtdContada >= 0
            ? i.qtdContada
            : 0
      return { itemId: i.id, qtdContada }
    })
  }

  function limparRascunhoQtd(itemId: string) {
    setRascunhosQtd((prev) => {
      if (!(itemId in prev)) return prev
      const proximo = { ...prev }
      delete proximo[itemId]
      return proximo
    })
  }

  async function tratarConcorrencia(e: unknown) {
    const msg = extrairMensagemApi(e, '')
    if (msg.includes('Outro operador') || msg.includes('Recarregue')) {
      setErro(msg || 'Outro operador alterou esta contagem. Recarregue.')
      await carregar()
      return true
    }
    return false
  }

  const leitura = useLeituraColetor({
    ativo: !!sessao && editavel,
    preparar: () => {
      // Quantidade digitada e ainda não gravada: sai do campo (grava) antes desta leitura.
      const foco = document.activeElement
      if (foco instanceof HTMLInputElement && foco.name.startsWith('contagem-')) foco.blur()
      return undefined
    },
    enviar: (codigo) =>
      emOrdem(async () => {
        setErro(null)
        setMensagem(null)
        try {
          const { data } = await clienteHttp.post<{ item: ItemSessao; incremento: number; tipoBip: string; versao: number }>(`/contagens/${id}/bip`, {
            codigoBarras: codigo,
            versao: versaoRef.current,
          })
          limparRascunhoQtd(data.item.id)
          atualizarItemLocal(data.item)
          aplicarVersao(data.versao)
          setMensagem(`+${data.incremento} ${data.item.unidade || 'UN'} em ${data.item.nomeExibicao}`)
        } catch (e) {
          const texto = extrairMensagemApi(e, 'Bip não reconhecido.')
          if (await tratarConcorrencia(e)) throw new Error(`Outra pessoa mexeu nesta contagem. O código ${codigo} não foi contado: bipe de novo.`)
          throw erroDaLeitura(e, texto)
        }
      }),
  })

  async function salvarQtdManual(itemId: string, valor: number) {
    if (!id || !editavel || !sessao) return
    setAcao(true)
    setErro(null)
    try {
      await emOrdem(async () => {
        const { data } = await clienteHttp.patch<{ item: ItemSessao; versao: number }>(`/contagens/${id}/itens/${itemId}`, {
          qtdContada: valor,
          versao: versaoRef.current,
        })
        limparRascunhoQtd(itemId)
        atualizarItemLocal(data.item)
        aplicarVersao(data.versao)
      })
    } catch (e) {
      if (!(await tratarConcorrencia(e))) {
        setErro(extrairMensagemApi(e, 'Falha ao gravar quantidade.'))
        await carregar()
      }
    } finally {
      setAcao(false)
      bipRef.current?.focus()
    }
  }

  async function gravarRascunho() {
    if (!id || !editavel || !sessao) return
    setAcao(true)
    setErro(null)
    setMensagem(null)
    try {
      const { data } = await clienteHttp.post<{
        ok: boolean
        divergentes: string[]
        mensagem: string
        sessao: SessaoContagem
      }>(`/contagens/${id}/gravar`, {
        observacao: observacao || null,
        versao: versaoRef.current,
        itensQtd: montarItensQtdFlush(),
      })
      setRascunhosQtd({})
      setSessao(data.sessao)
      versaoRef.current = data.sessao.versao
      setDivergentes(data.divergentes ?? [])
      setMensagem(data.mensagem)
    } catch (e) {
      if (!(await tratarConcorrencia(e))) {
        setErro(extrairMensagemApi(e, 'Falha ao gravar contagem.'))
      }
    } finally {
      setAcao(false)
    }
  }

  const galpoesDaEntrada = sessao?.galpoes ?? []
  const galpaoId = galpaoEscolhido || sessao?.galpaoId || ''

  function solicitarFinalizar() {
    if (acao || !editavel || !sessao) return
    if (galpoesDaEntrada.length > 1 && !galpaoId) {
      setErro('Escolha o galpão onde a mercadoria chegou antes de finalizar.')
      document.getElementById('contagem-galpao')?.focus()
      return
    }
    if (divergentes.length > 0) {
      setConfirmacaoFinalizarDivergencia(true)
      return
    }
    setConfirmacaoFinalizarOk(true)
  }

  async function finalizar(confirmarDivergencia: boolean) {
    if (!id || !editavel || !sessao) return
    setConfirmacaoFinalizarOk(false)
    setConfirmacaoFinalizarDivergencia(false)
    setAcao(true)
    setErro(null)
    setMensagem(null)
    try {
      const { data } = await clienteHttp.post<{
        ok: boolean
        divergentes: string[]
        mensagem: string
        sessao: SessaoContagem
      }>(`/contagens/${id}/finalizar`, {
        confirmarDivergencia,
        galpaoId: galpaoId || undefined,
        observacao: observacao || null,
        versao: versaoRef.current,
        itensQtd: montarItensQtdFlush(),
      })
      setRascunhosQtd({})
      setSessao(data.sessao)
      versaoRef.current = data.sessao.versao
      const nomesDivergentes = data.divergentes ?? []
      setDivergentes(nomesDivergentes)
      setMensagem(data.mensagem)
      const encerrada =
        data.ok || data.sessao.status === 'ok' || data.sessao.status === 'divergente'
      if (encerrada) {
        setTimeout(() => router.push('/contagens'), 1200)
        return
      }
      if (!confirmarDivergencia && nomesDivergentes.length > 0) {
        setConfirmacaoFinalizarDivergencia(true)
      }
    } catch (e) {
      if (!(await tratarConcorrencia(e))) {
        setErro(extrairMensagemApi(e, 'Falha ao finalizar contagem.'))
      }
    } finally {
      setAcao(false)
    }
  }

  function solicitarSair() {
    if (acao) return
    if (sessaoFinalizada) {
      router.push('/contagens')
      return
    }
    setConfirmacaoSair(true)
  }

  async function executarCancelar() {
    if (!id || !editavel || !sessao) return
    setConfirmacaoCancelar(false)
    setAcao(true)
    try {
      await clienteHttp.post(`/contagens/${id}/cancelar`, { versao: versaoRef.current })
      router.push('/contagens')
    } catch (e) {
      if (!(await tratarConcorrencia(e))) {
        setErro(extrairMensagemApi(e, 'Falha ao cancelar.'))
      }
      setAcao(false)
    }
  }

  if (carregando && !sessao) {
    return <p className="text-sm text-muted-foreground">Carregando contagem…</p>
  }

  if (!sessao) {
    return (
      <div className="space-y-3">
        <p className="text-sm text-destructive">{erro || 'Contagem não encontrada.'}</p>
        <Button asChild variant="outline">
          <Link href="/contagens">Voltar</Link>
        </Button>
      </div>
    )
  }

  const revisoes = sessao.revisoes ?? []
  // Com bipe a caminho do servidor, gravar e finalizar esperam: nenhuma leitura fica de fora.
  const gravando = acao || leitura.pendentes > 0

  return (
    <div className="flex flex-col gap-4 lg:flex-row">
      <RetornoDaLeitura {...leitura} />
      <aside className="flex w-full shrink-0 flex-col gap-2 lg:w-40">
        <Button
          type="button"
          variant="secondary"
          disabled={gravando || !editavel}
          onClick={() => void gravarRascunho()}
        >
          Gravar
        </Button>
        <Button
          type="button"
          disabled={gravando || !editavel}
          onClick={solicitarFinalizar}
        >
          Finalizar
        </Button>
        <Button
          type="button"
          variant="outline"
          className="border-orange-500/50 text-orange-700 dark:text-orange-400"
          disabled={gravando || !editavel}
          onClick={() => setConfirmacaoCancelar(true)}
        >
          Cancelar
        </Button>
        <Button
          type="button"
          variant="ghost"
          disabled={gravando}
          onClick={solicitarSair}
        >
          Sair
        </Button>
      </aside>

      <div className="min-w-0 flex-1 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <TituloPagina>Contagem de entrada</TituloPagina>
          <span className="text-sm text-muted-foreground">
            Status: <strong>{sessao.status}</strong>
          </span>
        </div>

        {sessao.baixadaEm && (
          <p className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-800 dark:border-amber-800/60 dark:bg-amber-950/30 dark:text-amber-300">
            Contagem baixada pelo administrativo — bipagem e edição estão bloqueadas.
          </p>
        )}

        {mensagem && (
          <p className="rounded-md border border-border bg-muted/30 px-3 py-2 text-sm" role="status">
            {mensagem}
          </p>
        )}
        {erro && (
          <p className="rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm text-destructive" role="alert">
            {erro}
          </p>
        )}
        {divergentes.length > 0 && (
          <div className="rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm">
            <p className="font-medium">Itens divergentes da nota (sem revelar quantidade):</p>
            <ul className="mt-1 list-inside list-disc">
              {divergentes.map((nome) => (
                <li key={nome}>{nome}</li>
              ))}
            </ul>
            {editavel ? (
              <p className="mt-2 text-muted-foreground">
                Reconte e use <strong>Gravar</strong> para salvar o progresso, ou{' '}
                <strong>Finalizar</strong> quando terminar — se a divergência persistir, o sistema
                pergunta se deseja finalizar com divergência.
              </p>
            ) : sessao.status === 'divergente' ? (
              <p className="mt-2 text-muted-foreground">
                Contagem finalizada com divergência. Acesse <strong>Entrada de Notas</strong>, abra
                a nota na aba <strong>Lançamento</strong> e use o card{' '}
                <strong>Divergência na contagem</strong> para anexar a ressalva assinada e
                resolver — ou o admin pode <strong>Voltar para contagem</strong>.
              </p>
            ) : null}
          </div>
        )}

        {galpoesDaEntrada.length > 1 ? (
          <div className="max-w-sm space-y-1">
            <label htmlFor="contagem-galpao" className="text-sm font-medium">
              Galpão onde a mercadoria chegou
            </label>
            <select
              id="contagem-galpao"
              name="contagem-galpao"
              className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
              value={galpaoId}
              disabled={!editavel}
              onChange={(e) => setGalpaoEscolhido(e.target.value)}
            >
              <option value="">Escolha…</option>
              {galpoesDaEntrada.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.nome}
                </option>
              ))}
            </select>
            <p className="text-xs text-muted-foreground">A mercadoria entra no recebimento deste galpão e a guarda é feita nele.</p>
          </div>
        ) : null}

        <section className="rounded-md border">
          <h2 className="border-b bg-muted/40 px-3 py-2 text-sm font-medium">Entradas</h2>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[560px] text-left text-sm">
              <thead>
                <tr className="border-b text-muted-foreground">
                  <th className="px-3 py-2 font-medium">Fornecedor</th>
                  <th className="px-3 py-2 font-medium">Nº nota</th>
                  <th className="px-3 py-2 font-medium">Série</th>
                  <th className="px-3 py-2 font-medium">Emissão</th>
                </tr>
              </thead>
              <tbody>
                {sessao.entradas.map((e) => (
                  <tr key={e.id} className="border-b last:border-0">
                    <td className="px-3 py-2">{e.nomeEmitente || '—'}</td>
                    <td className="px-3 py-2 tabular-nums">{e.numero ?? '—'}</td>
                    <td className="px-3 py-2 tabular-nums">{e.serie ?? '—'}</td>
                    <td className="px-3 py-2">{formatarData(e.dataEmissao)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        {editavel && (
          <form
            className="flex flex-col gap-2 sm:flex-row sm:items-start"
            onSubmit={(e) => {
              e.preventDefault()
              leitura.ler(codigoBip, true)
              setCodigoBip('')
            }}
          >
            <div className="min-w-0 flex-1">
              <CampoLeitura ref={bipRef} id="campo-bip" rotulo="Bipe o código de barras" value={codigoBip} onChange={(e) => setCodigoBip(e.target.value)} />
            </div>
            <Button type="submit" className="min-h-12 sm:mt-6" disabled={!codigoBip.trim()}>
              Contar código
            </Button>
          </form>
        )}

        <section className="rounded-md border">
          <h2 className="border-b bg-muted/40 px-3 py-2 text-sm font-medium">
            Produtos das entradas (contagem cega)
          </h2>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[800px] text-left text-sm">
              <thead>
                <tr className="border-b text-muted-foreground">
                  <th className="px-3 py-2 font-medium">Código</th>
                  <th className="px-3 py-2 font-medium">Nome</th>
                  <th className="px-3 py-2 font-medium">Cód. original / Barras</th>
                  <th className="px-3 py-2 font-medium">Marca</th>
                  <th className="px-3 py-2 font-medium">Qtd. emb.</th>
                  <th className="px-3 py-2 font-medium">Und.</th>
                  <th className="px-3 py-2 font-medium">Qtd. Entrada</th>
                </tr>
              </thead>
              <tbody>
                {sessao.itens.map((item) => (
                  <tr
                    key={item.id}
                    className={`border-b last:border-0 ${
                      item.statusItem === 'divergente' ? 'bg-amber-500/10' : ''
                    }`}
                  >
                    <td className="px-3 py-2 font-mono tabular-nums">{item.sku || '—'}</td>
                    <td className="px-3 py-2 font-medium">{item.nomeExibicao}</td>
                    <td className="px-3 py-2 text-xs">
                      <div>{item.codigoOriginal || '—'}</div>
                      <div className="text-muted-foreground">{item.codigoBarras || '—'}</div>
                    </td>
                    <td className="px-3 py-2">{item.marca || '—'}</td>
                    <td className="px-3 py-2 tabular-nums">
                      {item.qtdEmbalagemPadrao ?? '—'}
                    </td>
                    <td className="px-3 py-2">
                      <span className="inline-flex items-center gap-1.5">
                        <span>{item.unidadeNome || item.unidade || 'UN'}</span>
                        {item.descricaoEmbalagem ? (
                          <AlertaEmbalagemContagem descricao={item.descricaoEmbalagem} />
                        ) : null}
                      </span>
                    </td>
                    <td className="px-3 py-2">
                      {editavel ? (
                        <span className="inline-flex items-center gap-1.5">
                          <Input
                            name={`contagem-${item.id}`}
                            inputMode="decimal"
                            className="h-8 w-24"
                            value={
                              rascunhosQtd[item.id] !== undefined
                                ? rascunhosQtd[item.id]
                                : Number.isFinite(item.qtdContada)
                                  ? textoDoNumero(item.qtdContada)
                                  : '0'
                            }
                            disabled={acao}
                            onFocus={(e) => {
                              const atual =
                                rascunhosQtd[item.id] !== undefined
                                  ? rascunhosQtd[item.id]
                                  : Number.isFinite(item.qtdContada)
                                    ? textoDoNumero(item.qtdContada)
                                    : '0'
                              setRascunhosQtd((prev) => ({ ...prev, [item.id]: atual }))
                              e.target.select()
                            }}
                            onChange={(e) => {
                              setRascunhosQtd((prev) => ({
                                ...prev,
                                [item.id]: e.target.value,
                              }))
                            }}
                            onBlur={(e) => {
                              const valor = textoQtdParaNumero(e.target.value)
                              atualizarItemLocal({ ...item, qtdContada: valor })
                              void salvarQtdManual(item.id, valor)
                            }}
                            aria-label={`Quantidade contada de ${item.nomeExibicao}`}
                          />
                          <span className="text-xs text-muted-foreground">
                            {item.unidade || 'UN'}
                          </span>
                        </span>
                      ) : (
                        <span className="tabular-nums">
                          {item.qtdContada}{' '}
                          <span className="text-xs text-muted-foreground">
                            {item.unidade || 'UN'}
                          </span>
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <div>
          <Label htmlFor="obs-contagem">Observação</Label>
          <Input
            id="obs-contagem"
            className="mt-1"
            value={observacao}
            disabled={!editavel || acao}
            onChange={(e) => setObservacao(e.target.value)}
            placeholder="Opcional"
          />
        </div>

        {revisoes.length > 0 && (
          <section className="rounded-md border">
            <h2 className="border-b bg-muted/40 px-3 py-2 text-sm font-medium">
              Histórico de gravações
            </h2>
            <ul className="divide-y text-sm">
              {revisoes.map((rev) => (
                <li key={rev.id} className="px-3 py-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <span className="font-medium">{rotuloAcaoRevisao(rev.acao)}</span>
                      <span className="text-muted-foreground">
                        {' '}
                        · {rev.operadorNome} · {formatarDataHora(rev.criadoEm)}
                      </span>
                    </div>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() =>
                        setRevisaoExpandida((prev) => (prev === rev.id ? null : rev.id))
                      }
                    >
                      {revisaoExpandida === rev.id ? 'Ocultar cópia' : 'Ver cópia'}
                    </Button>
                  </div>
                  {revisaoExpandida === rev.id && (
                    <div className="mt-2 overflow-x-auto rounded border bg-muted/20">
                      <table className="w-full min-w-[400px] text-left text-xs">
                        <thead>
                          <tr className="border-b text-muted-foreground">
                            <th className="px-2 py-1.5 font-medium">Código</th>
                            <th className="px-2 py-1.5 font-medium">Nome</th>
                            <th className="px-2 py-1.5 font-medium">Qtd. Entrada</th>
                          </tr>
                        </thead>
                        <tbody>
                          {rev.itens.map((it) => (
                            <tr key={`${rev.id}-${it.produtoId}`} className="border-b last:border-0">
                              <td className="px-2 py-1 font-mono">{it.sku || '—'}</td>
                              <td className="px-2 py-1">{it.nomeExibicao}</td>
                              <td className="px-2 py-1 tabular-nums">{it.qtdContada}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                      {rev.observacao ? (
                        <p className="border-t px-2 py-1.5 text-muted-foreground">
                          Obs.: {rev.observacao}
                        </p>
                      ) : null}
                    </div>
                  )}
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>

      <ModalConfirmacao
        aberto={confirmacaoSair}
        titulo="Sair da contagem?"
        mensagem="A contagem continuará em andamento. Use Gravar antes de sair se quiser salvar o progresso. Você pode retomá-la em Contagens de entrada. Sair mesmo assim?"
        textoConfirmar="Sair"
        textoCancelar="Continuar contagem"
        aoConfirmar={() => {
          setConfirmacaoSair(false)
          router.push('/contagens')
        }}
        aoCancelar={() => setConfirmacaoSair(false)}
      />

      <ModalConfirmacao
        aberto={confirmacaoCancelar}
        titulo="Cancelar contagem?"
        mensagem="Cancelar esta contagem? As entradas voltam para liberadas."
        textoConfirmar="Cancelar contagem"
        textoCancelar="Voltar"
        aoConfirmar={() => void executarCancelar()}
        aoCancelar={() => setConfirmacaoCancelar(false)}
      />

      <ModalConfirmacao
        aberto={confirmacaoFinalizarOk}
        titulo="Finalizar contagem?"
        mensagem="A contagem será encerrada. Se bater com a nota, a mercadoria entra no estoque na hora; se não bater, Compras decide a diferença. Confirma o encerramento?"
        textoConfirmar="Finalizar"
        textoCancelar="Continuar contagem"
        aoConfirmar={() => void finalizar(false)}
        aoCancelar={() => setConfirmacaoFinalizarOk(false)}
      />

      <ModalConfirmacao
        aberto={confirmacaoFinalizarDivergencia}
        titulo="Há divergência na contagem"
        mensagem={
          divergentes.length > 0
            ? `Itens divergentes (sem revelar quantidade):\n${divergentes.map((n) => `• ${n}`).join('\n')}\n\nReconte para corrigir ou finalize com divergência para Compras decidir a diferença.`
            : 'Há itens divergentes da nota. Reconte para corrigir ou finalize com divergência para Compras decidir a diferença.'
        }
        textoConfirmar="Finalizar com divergência"
        textoCancelar="Recontar"
        aoConfirmar={() => void finalizar(true)}
        aoCancelar={() => setConfirmacaoFinalizarDivergencia(false)}
      />
    </div>
  )
}

export default function PaginaSessaoContagem() {
  return (
    <ProtegerRota chaveDaPagina="contagens">
      <ConteudoSessaoContagem />
    </ProtegerRota>
  )
}
