'use client'

/**
 * Separação › Minha missão — tela do coletor (convocação ativa).
 * O operador fica "disponível"; o sistema convoca a próxima missão (um pedido, ou vários em
 * lote, na ordem do caminho), com som e vibração. Aceita ou recusa, bipa endereço e produto
 * (a caixa fechada soma a quantidade da caixa), informa falta, pausa com motivo e conclui
 * informando os volumes e a área de expedição. O tempo líquido (sem pausas) corre na tela.
 */
import { FormEvent, KeyboardEvent, useCallback, useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { ProtegerRota } from '@/components/compartilhado/proteger-rota'
import { Button } from '@/components/ui/button'
import { classesCampo } from '@/components/ui/classes-campo'
import { clienteHttp } from '@/services/api'
import { extrairMensagemApi } from '@/lib/extrair-mensagem-api'
import { ROTULO_MODALIDADE, type ModalidadeEntrega } from '@/lib/logistica'
import {
  MOTIVOS_FALTA,
  MOTIVOS_PAUSA,
  MOTIVOS_RECUSA,
  formatarDuracao,
  formatarQtd,
  leituraFoiDigitada,
  type IndicadoresSeparacao,
  type MetasSeparacao,
} from '@/lib/missoes-separacao'
import { ROTULO_PRIORIDADE, ROTULO_STATUS, ROTULO_TIPO_OPERACAO, type StatusRequisicao, type TipoOperacaoRequisicao } from '@/lib/requisicoes-wms'
import type { MissaoTela, TarefaDoDeposito, LeituraSeparacao } from '@/lib/contratos-interface-wms'
import { EVENTO_CONVOCACAO } from '@/components/logistica/aviso-tarefa-critica'
import { TELAS_DO_COLETOR } from '@/lib/funcoes-logistica'
import { cn } from '@/lib/utils'

type RespostaMinha = {
  operador: boolean
  noTurno: boolean
  disponivel: boolean
  missao: MissaoTela | null
  /** Sem separação para a pessoa: a próxima guarda, reposição ou contagem do depósito. */
  proximaTarefa?: TarefaDoDeposito | null
  tarefasNaFila?: number
  /** Contagem de entrada (nota de compra) convocada para a pessoa, ou a que ela já abriu. */
  contagemEntrada?: {
    sessaoAbertaId: string | null
    notas: { id: string; numero: string | null; nomeEmitente: string | null }[]
  } | null
  /** Missão que o sistema pausou para a pessoa atender uma tarefa crítica (volta depois). */
  missaoPausada?: { numero: number; motivo: string | null } | null
  fila: number
  conferenciasPendentes: number
  meuDia: IndicadoresSeparacao
  metas: MetasSeparacao
}

const INTERVALO_MS = 4000
/** Sem resposta do servidor por mais que isto: avisa na tela. */
const AVISO_SEM_CONEXAO_MS = 12_000

function horaCurta(iso: string | null | undefined) {
  if (!iso) return '—'
  return new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
}

function pct(v: number | null) {
  return v == null ? '—' : `${v.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%`
}

function num(v: number | null) {
  return v == null ? '—' : v.toLocaleString('pt-BR', { maximumFractionDigits: 1 })
}

/** Bipe curto + vibração: avisa a convocação mesmo com o coletor no bolso. */
function avisarConvocacao(audio: AudioContext | null) {
  try {
    navigator.vibrate?.([300, 150, 300, 150, 300])
  } catch {
    /* sem vibração */
  }
  if (!audio) return
  try {
    void audio.resume()
    for (const [i, freq] of [880, 1175, 880].entries()) {
      const osc = audio.createOscillator()
      const ganho = audio.createGain()
      osc.frequency.value = freq
      ganho.gain.value = 0.2
      osc.connect(ganho).connect(audio.destination)
      const t = audio.currentTime + i * 0.25
      osc.start(t)
      osc.stop(t + 0.18)
    }
  } catch {
    /* sem som */
  }
}

/** Mantém a tela do coletor acesa enquanto a página está aberta (quando o aparelho deixa). */
function useTelaAcesa(ligado: boolean) {
  const [ativo, setAtivo] = useState<boolean | null>(null)
  useEffect(() => {
    if (!ligado) return
    type Trava = { released?: boolean; release: () => Promise<void>; addEventListener: (e: 'release', f: () => void) => void }
    const wl = (navigator as Navigator & { wakeLock?: { request: (t: 'screen') => Promise<Trava> } }).wakeLock
    if (!wl) {
      setAtivo(false)
      return
    }
    let trava: Trava | null = null
    let fim = false
    const pedir = async () => {
      if (fim || document.visibilityState !== 'visible') return
      if (trava && !trava.released) return
      try {
        trava = await wl.request('screen')
        setAtivo(true)
        trava.addEventListener('release', () => setAtivo(false))
      } catch {
        setAtivo(false)
      }
    }
    void pedir()
    // O navegador solta a trava quando a aba sai de vista: pede de novo ao voltar.
    const aoVoltar = () => void pedir()
    document.addEventListener('visibilitychange', aoVoltar)
    return () => {
      fim = true
      document.removeEventListener('visibilitychange', aoVoltar)
      void trava?.release().catch(() => undefined)
    }
  }, [ligado])
  return ativo
}

function Indicador({ rotulo, valor }: { rotulo: string; valor: string }) {
  return (
    <div className="rounded-md border border-border p-2">
      <p className="text-xs text-muted-foreground">{rotulo}</p>
      <p className="text-lg font-semibold tabular-nums">{valor}</p>
    </div>
  )
}

function MeuDia({ d }: { d: IndicadoresSeparacao }) {
  return (
    <section className="rounded-lg border-2 border-border bg-card p-3" aria-labelledby="titulo-meu-dia">
      <h2 id="titulo-meu-dia" className="mb-2 font-semibold">
        Meu dia
      </h2>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        <Indicador rotulo="Missões concluídas" valor={String(d.missoes)} />
        <Indicador rotulo="Itens por hora" valor={num(d.itensPorHora)} />
        <Indicador rotulo="Unidades por hora" valor={num(d.unidadesPorHora)} />
        <Indicador rotulo="No prazo" valor={pct(d.noPrazoPct)} />
        <Indicador rotulo="Precisão das leituras" valor={pct(d.precisaoPct)} />
        <Indicador rotulo="Tempo separando" valor={formatarDuracao(d.tempoLiquidoSeg)} />
      </div>
      {d.erros ? <p className="mt-2 text-sm text-muted-foreground">Leituras erradas hoje: {d.erros}.</p> : null}
    </section>
  )
}

function ConteudoMissao() {
  const router = useRouter()
  const tarefaAvisada = useRef<string | null>(null)
  const contagemAvisada = useRef<string | null>(null)
  const [disponivel, setDisponivel] = useState(false)
  const [dados, setDados] = useState<RespostaMinha | null>(null)
  const [erro, setErro] = useState('')
  const [ocupado, setOcupado] = useState<string | null>(null)
  const [aviso, setAviso] = useState<{ tipo: 'ok' | 'erro'; texto: string } | null>(null)
  const [concluida, setConcluida] = useState<MissaoTela | null>(null)
  const [codigo, setCodigo] = useState('')
  const [qtdLeitura, setQtdLeitura] = useState('')
  const [focoId, setFocoId] = useState<string | null>(null)
  const [motivoRecusa, setMotivoRecusa] = useState('')
  const [motivoPausa, setMotivoPausa] = useState('')
  const [motivoFalta, setMotivoFalta] = useState('')
  const [volumes, setVolumes] = useState<Record<string, string>>({})
  const [area, setArea] = useState('')
  const [agora, setAgora] = useState(() => Date.now())
  const [ultimaRespostaEm, setUltimaRespostaEm] = useState(() => Date.now())
  const audio = useRef<AudioContext | null>(null)
  const avisada = useRef<string | null>(null)
  const campoBip = useRef<HTMLInputElement>(null)
  // Tempo entre teclas da leitura atual: leitor = rajada; à mão = devagar.
  const teclas = useRef<number[]>([])
  const colado = useRef(false)

  const missao = dados?.missao ?? null
  const telaAcesa = useTelaAcesa(!!dados?.operador)

  const carregar = useCallback(async () => {
    try {
      const { data } = await clienteHttp.get<RespostaMinha>('/missoes-separacao/minha')
      setDados(data)
      setDisponivel(data.disponivel)
      setErro('')
      setUltimaRespostaEm(Date.now())
    } catch (e) {
      setErro(extrairMensagemApi(e, 'Não foi possível consultar a fila de missões.'))
    }
  }, [])

  // Fila: consulta a cada poucos segundos (e ao voltar para a tela).
  useEffect(() => {
    void carregar()
    const t = setInterval(() => void carregar(), INTERVALO_MS)
    const aoVoltar = () => document.visibilityState === 'visible' && void carregar()
    const aoConvocar = () => void carregar()
    document.addEventListener('visibilitychange', aoVoltar)
    window.addEventListener(EVENTO_CONVOCACAO, aoConvocar)
    return () => {
      clearInterval(t)
      document.removeEventListener('visibilitychange', aoVoltar)
      window.removeEventListener(EVENTO_CONVOCACAO, aoConvocar)
    }
  }, [carregar])

  // Relógio da tela (cronômetro, prazo de aceite e aviso de conexão).
  useEffect(() => {
    const t = setInterval(() => setAgora(Date.now()), 1000)
    return () => clearInterval(t)
  }, [])

  // Nova convocação: som, vibração e título da aba.
  useEffect(() => {
    if (missao?.status === 'convocada' && avisada.current !== missao.id) {
      avisada.current = missao.id
      setConcluida(null)
      setVolumes({})
      setArea('')
      avisarConvocacao(audio.current)
    }
    document.title = missao?.status === 'convocada' ? '● Nova missão — Separação' : 'Minha missão — Separação'
  }, [missao?.id, missao?.status])

  // Tarefa crítica do depósito (ex.: picking sem saldo para os pedidos da fila): avisa como a convocação.
  const tarefa = dados?.proximaTarefa ?? null
  // Contagem de entrada convocada: avisa como a convocação da separação.
  const contagemEntrada = dados?.contagemEntrada ?? null
  const chaveContagem = contagemEntrada && !contagemEntrada.sessaoAbertaId ? contagemEntrada.notas.map((n) => n.id).join(',') : ''
  useEffect(() => {
    if (!chaveContagem || contagemAvisada.current === chaveContagem) return
    contagemAvisada.current = chaveContagem
    avisarConvocacao(audio.current)
  }, [chaveContagem])
  useEffect(() => {
    if (!tarefa || tarefa.minha || tarefa.prioridade !== 1 || !disponivel || tarefaAvisada.current === tarefa.id) return
    tarefaAvisada.current = tarefa.id
    avisarConvocacao(audio.current)
  }, [tarefa, disponivel])

  // Ao sair da tela, o título da aba volta ao normal.
  useEffect(() => {
    const original = document.title
    return () => {
      document.title = original
    }
  }, [])

  // Foco no campo de leitura enquanto separa.
  useEffect(() => {
    if (missao?.status === 'em_execucao' && !ocupado) campoBip.current?.focus()
  }, [missao?.status, missao?.unidadesSeparadas, missao?.itemAtualId, ocupado])

  async function mudarDisponibilidade(ligar: boolean) {
    setOcupado('disponibilidade')
    setAviso(null)
    if (ligar && !audio.current) {
      // Criado no clique: o navegador só libera som depois de um gesto da pessoa.
      try {
        audio.current = new AudioContext()
      } catch {
        audio.current = null
      }
    }
    try {
      await clienteHttp.post('/missoes-separacao/disponibilidade', { disponivel: ligar })
      setDisponivel(ligar)
    } catch (e) {
      setAviso({ tipo: 'erro', texto: extrairMensagemApi(e, 'Não foi possível mudar a disponibilidade.') })
    } finally {
      setOcupado(null)
    }
  }

  async function acao(
    nome: 'aceitar' | 'recusar' | 'pausar' | 'retomar' | 'concluir' | 'falta',
    corpo: Record<string, unknown> = {}
  ) {
    if (!missao) return
    setOcupado(nome)
    setAviso(null)
    try {
      const { data } = await clienteHttp.post<{ missao: MissaoTela | null; concluida?: MissaoTela }>(
        `/missoes-separacao/${missao.id}/${nome}`,
        corpo
      )
      setDados((d) => (d ? { ...d, missao: data.missao } : d))
      if (nome === 'recusar') setAviso({ tipo: 'ok', texto: 'Missão recusada. Ela voltou para a fila.' })
      if (nome === 'falta') setAviso({ tipo: 'ok', texto: 'Falta registrada. O supervisor decide; siga para o próximo item.' })
      if (nome === 'concluir' && data.concluida) setConcluida(data.concluida)
      setMotivoPausa('')
      setMotivoRecusa('')
      setMotivoFalta('')
      setFocoId(null)
      void carregar()
    } catch (e) {
      setAviso({ tipo: 'erro', texto: extrairMensagemApi(e, 'Não foi possível concluir a ação.') })
    } finally {
      setOcupado(null)
    }
  }

  /** Abre a contagem de entrada convocada (ou continua a que já estava aberta). */
  async function comecarContagemEntrada() {
    if (!contagemEntrada) return
    setOcupado('contagem-entrada')
    setAviso(null)
    try {
      let id = contagemEntrada.sessaoAbertaId
      if (!id) {
        const { data } = await clienteHttp.post<{ id: string }>('/contagens', { nfeRecebidaIds: contagemEntrada.notas.map((n) => n.id) })
        id = data.id
      }
      router.push(`/contagens/${id}`)
    } catch (e) {
      setAviso({ tipo: 'erro', texto: extrairMensagemApi(e, 'Não foi possível abrir a contagem.') })
      void carregar()
    } finally {
      setOcupado(null)
    }
  }

  /** Assume a tarefa do depósito (se ainda não começou) e abre a tela de execução dela. */
  async function comecarTarefa() {
    if (!tarefa) return
    setOcupado('tarefa')
    setAviso(null)
    try {
      if (['pendente', 'disponivel', 'atribuida'].includes(tarefa.status)) await clienteHttp.post(`/requisicoes/${tarefa.id}/iniciar`)
      router.push(`/requisicoes/${tarefa.id}/executar?voltar=missao`)
    } catch (e) {
      setAviso({ tipo: 'erro', texto: extrairMensagemApi(e, 'Não foi possível começar a tarefa.') })
      void carregar()
    } finally {
      setOcupado(null)
    }
  }

  function aoTeclar(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'Enter') return
    teclas.current.push(performance.now())
  }

  async function bipar(e: FormEvent) {
    e.preventDefault()
    const valor = codigo.trim()
    if (!missao || !valor || ocupado) return
    const marcas = teclas.current
    const intervalos = marcas.slice(1).map((t, i) => t - marcas[i])
    const digitado = leituraFoiDigitada(intervalos, colado.current)
    teclas.current = []
    colado.current = false
    const quantidade = qtdLeitura.trim()
    setCodigo('')
    setOcupado('bipar')
    try {
      const { data } = await clienteHttp.post<{ missao: MissaoTela; leitura?: LeituraSeparacao }>(
        `/missoes-separacao/${missao.id}/bipar`,
        { valor, requisicaoId: focoId ?? undefined, quantidade: quantidade || undefined, digitado, operacaoId: crypto.randomUUID() }
      )
      const antes = missao.itens.find((i) => i.requisicaoId === (focoId ?? missao.itemAtualId))
      const depois = data.missao.itens.find((i) => i.requisicaoId === antes?.requisicaoId)
      setDados((d) => (d ? { ...d, missao: data.missao } : d))
      if (depois?.completo) setFocoId(null)
      if (data.leitura?.tipo === 'produto') setQtdLeitura('')
      const soma =
        data.leitura?.tipo === 'produto'
          ? `+${formatarQtd(data.leitura.soma)}${data.leitura.embalagem ? ' (caixa fechada)' : ''}. `
          : ''
      setAviso({
        tipo: 'ok',
        texto:
          data.leitura?.tipo === 'endereco'
            ? `Endereço ${depois?.endereco ?? ''} confirmado. Agora bipe o produto.`
            : depois?.completo
              ? `${soma}${depois.produtoNome}: completo (${formatarQtd(depois.separada)} ${depois.unidade}).`
              : `${soma}Produto confirmado: ${formatarQtd(depois?.separada ?? 0)} de ${formatarQtd(depois?.quantidade ?? 0)}.`,
      })
    } catch (falha) {
      const resposta = (falha as { response?: { data?: { missao?: MissaoTela } } }).response?.data
      if (resposta?.missao) setDados((d) => (d ? { ...d, missao: resposta.missao! } : d))
      try {
        navigator.vibrate?.([500])
      } catch {
        /* sem vibração */
      }
      setAviso({ tipo: 'erro', texto: extrairMensagemApi(falha, 'Leitura não aceita.') })
    } finally {
      setOcupado(null)
    }
  }

  function concluir() {
    if (!missao) return
    const pedidos = missao.pedidos
    const corpoVolumes =
      pedidos.length > 1
        ? Object.fromEntries(pedidos.map((p) => [String(p.id), Number(volumes[String(p.id)] ?? '')]))
        : Number(volumes[String(pedidos[0]?.id)] ?? '')
    void acao('concluir', { volumes: corpoVolumes, areaExpedicao: area.trim() || undefined })
  }

  if (!dados && !erro) return <p className="text-sm text-muted-foreground">Carregando…</p>

  // Cronômetro: o servidor manda o tempo no instante `agora`; a tela soma o que passou.
  const tempoSeg =
    missao?.tempoLiquidoSeg != null
      ? missao.tempoLiquidoSeg + (missao.status === 'em_execucao' ? Math.max(0, (agora - new Date(missao.agora).getTime()) / 1000) : 0)
      : null
  const restanteAceite = missao?.prazoAceiteEm ? Math.max(0, Math.round((new Date(missao.prazoAceiteEm).getTime() - agora) / 1000)) : null
  const itemAtual = missao ? missao.itens.find((i) => i.requisicaoId === (focoId ?? missao.itemAtualId)) ?? null : null
  const tudoSeparado = !!missao && missao.totalItens > 0 && missao.itensCompletos === missao.totalItens
  const passouMeta = tempoSeg != null && missao ? tempoSeg - missao.metaSeg : null
  const emLote = !!missao && missao.pedidos.length > 1
  const semConexaoSeg = Math.round((agora - ultimaRespostaEm) / 1000)
  const areas = dados?.metas.areasExpedicao ?? []
  const volumesOk = !!missao && missao.pedidos.every((p) => {
    const v = Number(volumes[String(p.id)] ?? '')
    return Number.isInteger(v) && v >= 1 && v <= 999
  })
  const areaOk = !areas.length || !!area.trim()

  return (
    <div className="mx-auto w-full max-w-3xl space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-lg font-bold">Minha missão</h1>
          <p className="text-sm text-muted-foreground">Separação de pedidos no coletor.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {dados?.conferenciasPendentes ? (
            <Button asChild size="sm">
              <Link href="/separacao/conferencia">Conferir separações ({dados.conferenciasPendentes})</Link>
            </Button>
          ) : null}
          <Button asChild variant="outline" size="sm">
            <Link href="/separacao">Lista de ordens</Link>
          </Button>
        </div>
      </div>

      {semConexaoSeg * 1000 >= AVISO_SEM_CONEXAO_MS ? (
        <p className="rounded-lg border-2 border-destructive bg-destructive/10 p-3 text-base font-semibold" role="alert">
          Sem conexão com o servidor há {semConexaoSeg} s. As leituras não estão sendo gravadas: volte para perto do Wi-Fi.
        </p>
      ) : null}

      {erro ? (
        <p className="text-sm text-destructive" role="alert">
          {erro}
        </p>
      ) : null}

      {dados && !dados.operador ? (
        <p className="rounded-lg border-2 border-amber-500 bg-amber-500/10 p-3 text-sm" role="status">
          Seu cargo não tem função da logística com atividade no coletor, ou seu acesso ao sistema está desligado. Peça ao gestor para
          incluir a função em Pessoas › Cargos para receber missões.
        </p>
      ) : null}

      {dados?.operador && telaAcesa === false ? (
        <p className="text-sm text-muted-foreground" role="status">
          Este aparelho não deixou manter a tela acesa. Ajuste o tempo de bloqueio da tela para não perder convocações.
        </p>
      ) : null}

      {/* Disponibilidade */}
      {dados?.operador && (!missao || missao.status === 'convocada') ? (
        <section className="flex flex-wrap items-center justify-between gap-3 rounded-lg border-2 border-border bg-card p-3" aria-live="polite">
          <p className="text-sm" role="status">
            {disponivel ? (
              <>
                <strong>Você está disponível.</strong>{' '}
                {missao ? 'Há uma missão para você abaixo.' : `Aguardando missão… ${dados.fila} missão(ões) na fila.`}
                {!dados.noTurno ? ' Atenção: o ponto mostra você fora do turno; bata o ponto para receber missões.' : ''}
              </>
            ) : (
              <>
                <strong>Você está indisponível.</strong> Fique disponível para receber as missões de separação.
              </>
            )}
          </p>
          <Button
            type="button"
            size="lg"
            variant={disponivel ? 'outline' : 'default'}
            disabled={ocupado !== null}
            onClick={() => void mudarDisponibilidade(!disponivel)}
          >
            {disponivel ? 'Ficar indisponível' : 'Ficar disponível para missões'}
          </Button>
        </section>
      ) : null}

      {aviso ? (
        <p
          role={aviso.tipo === 'erro' ? 'alert' : 'status'}
          className={cn(
            'rounded-lg border-2 px-3 py-2 text-base font-medium',
            aviso.tipo === 'erro' ? 'border-destructive bg-destructive/10' : 'border-emerald-600 bg-emerald-600/10'
          )}
        >
          {aviso.texto}
        </p>
      ) : null}

      {/* Convocação */}
      {missao?.status === 'convocada' ? (
        <section className="space-y-3 rounded-lg border-4 border-primary bg-primary/5 p-4" aria-labelledby="titulo-convocacao">
          <h2 id="titulo-convocacao" className="text-xl font-bold">
            Nova missão nº {missao.numero}
            {emLote ? ` · lote de ${missao.pedidos.length} pedidos` : ''}
          </h2>
          <dl className="grid grid-cols-2 gap-2 text-sm">
            <div className="col-span-2">
              <dt className="text-muted-foreground">{emLote ? 'Pedidos (uma caixa para cada)' : 'Pedido'}</dt>
              <dd className="font-medium">
                {missao.pedidos.map((p) => (
                  <span key={String(p.id)} className="block">
                    {emLote ? `Caixa ${p.letra}: ` : ''}nº {p.numero ?? '—'} · {p.clienteNome ?? '—'}
                  </span>
                ))}
              </dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Modalidade</dt>
              <dd className="font-medium">{ROTULO_MODALIDADE[(missao.modalidade ?? 'no_ato') as ModalidadeEntrega] ?? missao.modalidade}</dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Itens e unidades</dt>
              <dd className="font-medium">
                {missao.totalItens} item(ns), {formatarQtd(missao.unidades)} unidade(s)
              </dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Meta de tempo</dt>
              <dd className="font-medium">{formatarDuracao(missao.metaSeg)}</dd>
            </div>
          </dl>
          <p className="text-base font-semibold" role="timer" aria-live="off">
            Aceite em {restanteAceite ?? '—'} s, senão a missão vai para outra pessoa.
          </p>
          <Button type="button" size="lg" className="min-h-14 w-full text-lg" disabled={ocupado !== null} onClick={() => void acao('aceitar')}>
            Aceitar missão
          </Button>
          <div className="flex flex-col gap-2 border-t border-border pt-3 sm:flex-row sm:items-end">
            <div className="flex-1 space-y-1">
              <label htmlFor="motivo-recusa" className="text-sm font-medium">
                Motivo da recusa
              </label>
              <select
                id="motivo-recusa"
                name="motivo-recusa"
                className={classesCampo}
                value={motivoRecusa}
                onChange={(e) => setMotivoRecusa(e.target.value)}
              >
                <option value="">Escolha…</option>
                {MOTIVOS_RECUSA.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            </div>
            <Button
              type="button"
              variant="outline"
              disabled={ocupado !== null || !motivoRecusa}
              onClick={() => void acao('recusar', { motivo: motivoRecusa })}
            >
              Recusar missão
            </Button>
          </div>
        </section>
      ) : null}

      {/* Execução */}
      {missao && (missao.status === 'em_execucao' || missao.status === 'pausada') ? (
        <section className="space-y-4 rounded-lg border-2 border-border bg-card p-4" aria-labelledby="titulo-execucao">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 id="titulo-execucao" className="text-lg font-bold">
              Missão nº {missao.numero} ·{' '}
              {emLote ? `lote de ${missao.pedidos.length} pedidos` : `pedido nº ${missao.pedidoVendaNumero ?? '—'}`}
            </h2>
            <p className="text-sm text-muted-foreground">{emLote ? 'Separe cada item na caixa da letra indicada.' : missao.clienteNome}</p>
          </div>

          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            <Indicador rotulo="Tempo (sem pausas)" valor={formatarDuracao(tempoSeg)} />
            <Indicador rotulo="Meta" valor={formatarDuracao(missao.metaSeg)} />
            <Indicador rotulo="Itens" valor={`${missao.itensCompletos} de ${missao.totalItens}`} />
          </div>
          <p className={cn('text-sm font-medium', passouMeta != null && passouMeta > 0 ? 'text-destructive' : 'text-emerald-700')} role="status">
            {passouMeta == null
              ? ''
              : passouMeta > 0
                ? `Passou ${formatarDuracao(passouMeta)} da meta.`
                : `Dentro da meta: faltam ${formatarDuracao(-passouMeta)}.`}{' '}
            Unidades: {formatarQtd(missao.unidadesSeparadas)} de {formatarQtd(missao.unidades)}.
            {missao.itensEmFalta ? ` Itens em falta: ${missao.itensEmFalta}.` : ''}
          </p>

          {missao.status === 'pausada' ? (
            <div className="space-y-2 rounded-lg border-2 border-amber-500 bg-amber-500/10 p-3">
              <p className="font-semibold" role="status">
                Missão pausada às {horaCurta(missao.pausaAberta?.inicio)} — {missao.pausaAberta?.motivo}. O tempo de pausa não conta.
              </p>
              <Button type="button" size="lg" disabled={ocupado !== null} onClick={() => void acao('retomar')}>
                Retomar missão
              </Button>
            </div>
          ) : itemAtual && !itemAtual.completo ? (
            <div className="space-y-3 rounded-lg border-2 border-primary p-3">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <p className="text-xs uppercase tracking-wide text-muted-foreground">
                    Item atual{emLote ? ` · caixa ${itemAtual.letra} (pedido nº ${itemAtual.pedidoNumero ?? '—'})` : ''}
                  </p>
                  <p className="text-base font-semibold">{itemAtual.produtoNome}</p>
                  <p className="text-sm text-muted-foreground">SKU {itemAtual.produtoSku ?? '—'}</p>
                  <p className="mt-1 text-lg font-semibold">
                    {formatarQtd(itemAtual.separada)} de {formatarQtd(itemAtual.quantidade)} {itemAtual.unidade}
                  </p>
                  {itemAtual.caixas.length ? (
                    <p className="text-sm">
                      Caixa fechada: bipe a etiqueta da caixa e soma {itemAtual.caixas.map((c) => formatarQtd(c)).join(' ou ')} de uma vez.
                    </p>
                  ) : null}
                </div>
                <div className="rounded-lg border-2 border-border px-4 py-2 text-center">
                  <p className="text-xs uppercase tracking-wide text-muted-foreground">Endereço</p>
                  <p className="font-mono text-2xl font-bold">{itemAtual.endereco ?? 'sem endereço'}</p>
                  <p className="text-xs">{itemAtual.endereco ? (itemAtual.enderecoConferido ? 'conferido ✓' : 'bipe a etiqueta') : 'não exigido'}</p>
                </div>
              </div>
              {itemAtual.semSaldoNoEndereco ? (
                <p className="rounded-md border-2 border-amber-500 bg-amber-500/10 p-2 text-sm" role="status">
                  O sistema não tinha saldo suficiente em endereço para este item. Procure no local indicado; se não houver, informe a
                  falta abaixo.
                </p>
              ) : null}
              <form className="grid gap-2 sm:grid-cols-[1fr_8rem_auto] sm:items-end" onSubmit={(e) => void bipar(e)}>
                <div className="min-w-0 space-y-1">
                  <label htmlFor="codigo-bipado" className="text-sm font-medium">
                    {itemAtual.endereco && !itemAtual.enderecoConferido
                      ? `Bipe a etiqueta do endereço ${itemAtual.endereco}`
                      : 'Bipe o código do produto ou da caixa'}
                  </label>
                  <input
                    ref={campoBip}
                    id="codigo-bipado"
                    name="codigo-bipado"
                    autoComplete="off"
                    className={cn(classesCampo, 'min-h-12 text-base')}
                    value={codigo}
                    onKeyDown={aoTeclar}
                    onPaste={() => {
                      colado.current = true
                    }}
                    onChange={(e) => {
                      if (!e.target.value) {
                        teclas.current = []
                        colado.current = false
                      }
                      setCodigo(e.target.value)
                    }}
                    disabled={ocupado !== null}
                  />
                </div>
                <div className="space-y-1">
                  <label htmlFor="quantidade-leitura" className="text-sm font-medium">
                    Quantidade
                  </label>
                  <input
                    id="quantidade-leitura"
                    name="quantidade-leitura"
                    inputMode="decimal"
                    autoComplete="off"
                    placeholder="1"
                    className={cn(classesCampo, 'min-h-12 text-base')}
                    value={qtdLeitura}
                    onChange={(e) => setQtdLeitura(e.target.value)}
                    disabled={ocupado !== null || (!!itemAtual.endereco && !itemAtual.enderecoConferido)}
                  />
                </div>
                <Button type="submit" className="min-h-12" disabled={ocupado !== null || !codigo.trim()}>
                  Confirmar leitura
                </Button>
              </form>
              <p className="text-xs text-muted-foreground">
                Quantidade vazia: cada leitura da unidade soma 1. Para muitas unidades ou fração (ex.: 2,5 m), digite a quantidade e
                bipe uma vez.
              </p>
              {missao.status === 'em_execucao' ? (
                <div className="flex flex-col gap-2 border-t border-border pt-3 sm:flex-row sm:items-end">
                  <div className="flex-1 space-y-1">
                    <label htmlFor="motivo-falta" className="text-sm font-medium">
                      Não achou o produto? Motivo da falta
                    </label>
                    <select
                      id="motivo-falta"
                      name="motivo-falta"
                      className={classesCampo}
                      value={motivoFalta}
                      onChange={(e) => setMotivoFalta(e.target.value)}
                    >
                      <option value="">Escolha…</option>
                      {MOTIVOS_FALTA.map((m) => (
                        <option key={m} value={m}>
                          {m}
                        </option>
                      ))}
                    </select>
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    disabled={ocupado !== null || !motivoFalta}
                    onClick={() => void acao('falta', { requisicaoId: itemAtual.requisicaoId, motivo: motivoFalta })}
                  >
                    Informar falta deste item
                  </Button>
                </div>
              ) : null}
            </div>
          ) : tudoSeparado ? (
            <p className="rounded-lg border-2 border-emerald-600 bg-emerald-600/10 p-3 font-semibold" role="status">
              Todos os itens foram separados{missao.itensEmFalta ? ' (os em falta ficam com o supervisor)' : ''}. Leve à área de
              expedição, informe os volumes e conclua a missão.
            </p>
          ) : null}

          <div>
            <h3 className="mb-2 font-semibold">Itens na ordem do caminho</h3>
            <ol className="space-y-2">
              {missao.itens.map((item, i) => {
                const atual = item.requisicaoId === itemAtual?.requisicaoId && !item.completo
                return (
                  <li
                    key={item.requisicaoId}
                    className={cn(
                      'flex flex-wrap items-center justify-between gap-2 rounded-md border-2 px-3 py-2 text-sm',
                      item.emFalta ? 'border-destructive' : item.completo ? 'border-emerald-600' : atual ? 'border-primary bg-primary/5' : 'border-border'
                    )}
                  >
                    <span>
                      <span className="font-mono font-semibold">
                        {i + 1}. {item.endereco ?? 'sem endereço'}
                      </span>{' '}
                      {emLote ? `· caixa ${item.letra} ` : ''}· {item.produtoNome} · {formatarQtd(item.separada)}/{formatarQtd(item.quantidade)}{' '}
                      {item.unidade} ·{' '}
                      <strong>{item.emFalta ? 'Em falta (supervisor)' : item.completo ? 'Separado ✓' : atual ? 'Atual' : 'Pendente'}</strong>
                    </span>
                    {!item.completo && !atual && missao.status === 'em_execucao' ? (
                      <Button type="button" size="sm" variant="outline" onClick={() => setFocoId(item.requisicaoId)}>
                        Separar este agora
                      </Button>
                    ) : null}
                  </li>
                )
              })}
            </ol>
          </div>

          {missao.status === 'em_execucao' && tudoSeparado ? (
            <div className="space-y-3 border-t border-border pt-3">
              <h3 className="font-semibold">Fechar a missão</h3>
              <div className="grid gap-3 sm:grid-cols-2">
                {missao.pedidos.map((p) => {
                  const idCampo = `volumes-${p.letra}`
                  return (
                    <div key={String(p.id)} className="space-y-1">
                      <label htmlFor={idCampo} className="text-sm font-medium">
                        {emLote ? `Volumes da caixa ${p.letra} (pedido nº ${p.numero ?? '—'})` : 'Quantos volumes ficaram?'}
                      </label>
                      <input
                        id={idCampo}
                        name={idCampo}
                        inputMode="numeric"
                        autoComplete="off"
                        className={cn(classesCampo, 'min-h-12 text-base')}
                        value={volumes[String(p.id)] ?? ''}
                        onChange={(e) => setVolumes((v) => ({ ...v, [String(p.id)]: e.target.value.replace(/\D/g, '') }))}
                      />
                    </div>
                  )
                })}
                <div className="space-y-1">
                  <label htmlFor="area-expedicao" className="text-sm font-medium">
                    {areas.length ? 'Bipe a área de expedição onde deixou' : 'Área de expedição (opcional)'}
                  </label>
                  <input
                    id="area-expedicao"
                    name="area-expedicao"
                    autoComplete="off"
                    className={cn(classesCampo, 'min-h-12 text-base')}
                    value={area}
                    onChange={(e) => setArea(e.target.value)}
                  />
                  {areas.length ? <p className="text-xs text-muted-foreground">Áreas: {areas.join(', ')}.</p> : null}
                </div>
              </div>
            </div>
          ) : null}

          {missao.status === 'em_execucao' ? (
            <div className="flex flex-col gap-3 border-t border-border pt-3 sm:flex-row sm:items-end sm:justify-between">
              <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
                <div className="space-y-1">
                  <label htmlFor="motivo-pausa" className="text-sm font-medium">
                    Motivo da pausa
                  </label>
                  <select
                    id="motivo-pausa"
                    name="motivo-pausa"
                    className={classesCampo}
                    value={motivoPausa}
                    onChange={(e) => setMotivoPausa(e.target.value)}
                  >
                    <option value="">Escolha…</option>
                    {MOTIVOS_PAUSA.map((m) => (
                      <option key={m} value={m}>
                        {m}
                      </option>
                    ))}
                  </select>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  disabled={ocupado !== null || !motivoPausa}
                  onClick={() => void acao('pausar', { motivo: motivoPausa })}
                >
                  Pausar missão
                </Button>
              </div>
              <Button type="button" size="lg" disabled={ocupado !== null || !tudoSeparado || !volumesOk || !areaOk} onClick={concluir}>
                Concluir missão
              </Button>
            </div>
          ) : null}
          {missao.status === 'em_execucao' && !tudoSeparado ? (
            <p className="text-sm text-muted-foreground">Concluir missão libera quando todos os itens estiverem separados ou em falta.</p>
          ) : missao.status === 'em_execucao' && (!volumesOk || !areaOk) ? (
            <p className="text-sm text-muted-foreground">
              Para concluir, informe {!volumesOk ? 'os volumes (de 1 a 999)' : ''}
              {!volumesOk && !areaOk ? ' e ' : ''}
              {!areaOk ? 'a área de expedição' : ''}.
            </p>
          ) : null}
        </section>
      ) : null}

      {/* Contagem de entrada convocada: aparece quando não há separação para a pessoa */}
      {dados?.missaoPausada ? (
        <p className="rounded-lg border border-amber-600 bg-amber-50 p-3 text-sm text-amber-950 dark:bg-amber-950 dark:text-amber-50" role="status">
          Sua missão nº {dados.missaoPausada.numero} está pausada ({dados.missaoPausada.motivo ?? 'tarefa crítica'}). Ela volta para você, do ponto em que parou, quando
          terminar o trabalho abaixo.
        </p>
      ) : null}

      {!missao && contagemEntrada ? (
        <section className="space-y-3 rounded-lg border-2 border-primary bg-card p-4" aria-labelledby="titulo-contagem-entrada">
          <h2 id="titulo-contagem-entrada" className="text-lg font-bold">
            {contagemEntrada.sessaoAbertaId ? 'Sua contagem de entrada em aberto' : 'Você foi convocado: contagem de entrada'}
          </h2>
          <p className="text-sm" role="status">
            Conte a mercadoria que chegou, às cegas (sem ver a quantidade da nota). Se bater com a nota, ela entra no estoque na hora.
          </p>
          <ul className="list-disc space-y-1 pl-5 text-sm">
            {contagemEntrada.notas.map((n) => (
              <li key={n.id}>
                NF {n.numero ?? '—'} · {n.nomeEmitente ?? 'fornecedor não informado'}
              </li>
            ))}
          </ul>
          <Button type="button" size="lg" className="min-h-14 w-full text-lg" disabled={ocupado !== null} onClick={() => void comecarContagemEntrada()}>
            {contagemEntrada.sessaoAbertaId ? 'Continuar contagem' : 'Começar contagem'}
          </Button>
        </section>
      ) : null}

      {/* Tarefa do depósito: aparece quando não há separação para a pessoa */}
      {dados?.operador && !missao && !contagemEntrada && tarefa ? (
        <section className="space-y-3 rounded-lg border-2 border-primary bg-card p-4" aria-labelledby="titulo-tarefa-deposito">
          <h2 id="titulo-tarefa-deposito" className="text-lg font-bold">
            {tarefa.minha ? 'Sua tarefa em aberto' : 'Próxima tarefa do depósito'}: {ROTULO_TIPO_OPERACAO[tarefa.tipoOperacao as TipoOperacaoRequisicao] ?? tarefa.tipoOperacao} nº{' '}
            {tarefa.numero}
          </h2>
          <p className="text-sm" role="status">
            Sem separação para você agora.{' '}
            {tarefa.prioridade === 1 ? <strong>Prioridade crítica: faça esta tarefa primeiro. </strong> : null}
            {dados.tarefasNaFila ? `Tarefas livres na fila do depósito: ${dados.tarefasNaFila}.` : ''}
          </p>
          <dl className="grid grid-cols-2 gap-2 text-sm">
            <div className="col-span-2">
              <dt className="text-muted-foreground">Produto</dt>
              <dd className="font-medium">
                {tarefa.produtoNome ?? '—'}
                {tarefa.produtoSku ? ` · SKU ${tarefa.produtoSku}` : ''}
              </dd>
            </div>
            <div>
              <dt className="text-muted-foreground">De</dt>
              <dd className="font-mono font-semibold">{tarefa.origemCodigo ?? (tarefa.tipoOperacao === 'armazenagem' ? 'recebimento / sem endereço' : '—')}</dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Para</dt>
              <dd className="font-mono font-semibold">{tarefa.destinoCodigo ?? (tarefa.tipoOperacao === 'inventario' ? 'contar no local' : 'a definir')}</dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Quantidade</dt>
              <dd className="font-medium">{tarefa.quantidade != null ? formatarQtd(tarefa.quantidade) : 'contagem às cegas'}</dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Prioridade e situação</dt>
              <dd className="font-medium">
                {ROTULO_PRIORIDADE[tarefa.prioridade] ?? tarefa.prioridade} · {ROTULO_STATUS[tarefa.status as StatusRequisicao] ?? tarefa.status}
              </dd>
            </div>
          </dl>
          {tarefa.observacao ? <p className="text-sm text-muted-foreground">{tarefa.observacao}</p> : null}
          <Button type="button" size="lg" className="min-h-14 w-full text-lg" disabled={ocupado !== null} onClick={() => void comecarTarefa()}>
            {['em_execucao', 'pausada'].includes(tarefa.status) ? 'Continuar tarefa' : 'Começar tarefa'}
          </Button>
        </section>
      ) : null}

      {/* Resumo da última missão */}
      {concluida && !missao ? (
        <section className="space-y-2 rounded-lg border-2 border-emerald-600 bg-emerald-600/10 p-4" role="status">
          <h2 className="text-lg font-bold">Missão nº {concluida.numero} concluída</h2>
          <p className="text-sm">
            Tempo: {formatarDuracao(concluida.tempoLiquidoSeg)} (meta {formatarDuracao(concluida.metaSeg)}) —{' '}
            {concluida.tempoLiquidoSeg != null && concluida.tempoLiquidoSeg <= concluida.metaSeg ? 'dentro da meta' : 'acima da meta'}.
            {' '}Itens: {concluida.totalItens}, unidades separadas: {formatarQtd(concluida.unidadesSeparadas)}
            {concluida.unidadesSeparadas < concluida.unidades ? ` de ${formatarQtd(concluida.unidades)} (o restante ficou em falta)` : ''}
            , leituras erradas: {concluida.erros}
            {concluida.volumes != null ? `, volumes: ${concluida.volumes}` : ''}
            {concluida.areaExpedicao ? `, área ${concluida.areaExpedicao}` : ''}.
          </p>
          {concluida.conferencia ? (
            <p className="text-sm">A separação vai para a conferência por outra pessoa antes de liberar o pedido.</p>
          ) : null}
          <p className="text-sm">
            {disponivel ? 'A próxima missão aparece aqui sozinha.' : 'Fique disponível para receber a próxima missão.'}
          </p>
        </section>
      ) : null}

      {dados?.operador ? <MeuDia d={dados.meuDia} /> : null}
    </div>
  )
}

export default function PaginaMinhaMissao() {
  return (
    <ProtegerRota chaveDaPagina="separacao" chavesDaPagina={[...TELAS_DO_COLETOR]}>
      <ConteudoMissao />
    </ProtegerRota>
  )
}
