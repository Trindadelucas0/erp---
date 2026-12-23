'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { usePathname, useRouter } from 'next/navigation'
import { AlertTriangle, BellRing } from 'lucide-react'
import { clienteHttp } from '@/services/api'
import { useSessaoDoUsuario } from '@/components/compartilhado/sessao-do-usuario'
import { Button } from '@/components/ui/button'
import { classesCampo } from '@/components/ui/classes-campo'
import { extrairMensagemApi } from '@/lib/extrair-mensagem-api'
import { hojeLocal } from '@/lib/logistica'
import { cn } from '@/lib/utils'

const INTERVALO_MS = 8000
/** A tela Minha missão escuta este evento para se atualizar na hora. */
export const EVENTO_CONVOCACAO = 'logistica:convocacao'
const TELA_MISSAO = '/separacao/missao'

type Interrupcao = { id: string; descricao: string; trabalhoAtual: string; prazoEm: string }
export type ChamadaNaTela = { id: string; tipo: string; titulo: string; detalhe: string; href: string; prazoEm: string | null }
type TarefaLivreNaTela = { id: string; oQueFazer: string; status: string; prazoAceiteEm: string | null }
type Resposta = {
  chamada: ChamadaNaTela | null
  aceitas: ChamadaNaTela[]
  trabalho: { id: string; titulo: string; prazoEm: string | null } | null
  interrupcao: Interrupcao | null
  tarefaLivre: TarefaLivreNaTela | null
}

/** Resolvidas aqui mesmo, sem abrir tela. */
const NO_AVISO = ['agendar_entrega', 'reagendar', 'encomenda_chegou']
const DO_DEPOSITO = ['balcao', 'conferencia', 'devolucao', 'carregar', 'motorista']

function tocar(audio: AudioContext | null, urgente: boolean) {
  try {
    navigator.vibrate?.(urgente ? [400, 150, 400, 150, 400] : [250, 120, 250])
  } catch {
    /* sem vibração */
  }
  if (!audio) return
  try {
    void audio.resume()
    for (const [i, freq] of (urgente ? [1175, 880, 1175, 880] : [880, 1175]).entries()) {
      const osc = audio.createOscillator()
      const ganho = audio.createGain()
      osc.frequency.value = freq
      ganho.gain.value = urgente ? 0.25 : 0.15
      osc.connect(ganho).connect(audio.destination)
      const t = audio.currentTime + i * 0.22
      osc.start(t)
      osc.stop(t + 0.16)
    }
  } catch {
    /* sem som */
  }
}

/**
 * O sistema chamando a pessoa: aparece no topo de qualquer tela, com som, dizendo o que fazer.
 * Fica no fluxo da página (empurra o conteúdo para baixo) e acompanha a rolagem: não cobre campo
 * nem botão de quem está no meio de outra coisa.
 */
export function AvisoTarefaCritica() {
  const router = useRouter()
  const caminho = usePathname() ?? ''
  const { estaAutenticado } = useSessaoDoUsuario()
  const [dados, setDados] = useState<Resposta | null>(null)
  const [agora, setAgora] = useState(() => Date.now())
  const [enviando, setEnviando] = useState(false)
  const [erro, setErro] = useState('')
  const [data, setData] = useState('')
  const [periodo, setPeriodo] = useState('')
  const audio = useRef<AudioContext | null>(null)
  const avisado = useRef('')

  const consultar = useCallback(async () => {
    try {
      const { data: r } = await clienteHttp.get<Resposta>('/chamadas-logistica/minha')
      setDados(r)
    } catch {
      // Sem resposta: mantém o que está na tela e tenta de novo no próximo ciclo.
    }
  }, [])

  useEffect(() => {
    if (!estaAutenticado) {
      setDados(null)
      return
    }
    void consultar()
    const t = setInterval(() => void consultar(), INTERVALO_MS)
    const aoVoltar = () => document.visibilityState === 'visible' && void consultar()
    document.addEventListener('visibilitychange', aoVoltar)
    return () => {
      clearInterval(t)
      document.removeEventListener('visibilitychange', aoVoltar)
    }
  }, [estaAutenticado, consultar])

  // O navegador só libera som depois de um gesto da pessoa: prepara no primeiro toque.
  useEffect(() => {
    const preparar = () => {
      if (audio.current) return
      try {
        audio.current = new AudioContext()
      } catch {
        audio.current = null
      }
    }
    window.addEventListener('pointerdown', preparar, { once: true })
    return () => window.removeEventListener('pointerdown', preparar)
  }, [])

  const naMissao = caminho === TELA_MISSAO
  const interrupcao = dados?.interrupcao ?? null
  // O que a pessoa já assumiu: o do escritório continua com o formulário aberto, sem prazo.
  const assumida = dados?.aceitas.find((c) => NO_AVISO.includes(c.tipo)) ?? null
  const chamada = interrupcao ? null : assumida && data ? assumida : (dados?.chamada ?? assumida)
  const semPrazo = !!chamada && chamada.id === assumida?.id
  const emAndamento = dados?.aceitas.find((c) => !NO_AVISO.includes(c.tipo)) ?? null
  // Na Minha missão, a missão e a tarefa livre já têm o próprio quadro.
  const trabalho = interrupcao || chamada || naMissao ? null : dados?.trabalho ?? null
  const livre = interrupcao || chamada || trabalho || naMissao || dados?.tarefaLivre?.status !== 'oferecida' ? null : dados.tarefaLivre
  const chave = interrupcao?.id ?? chamada?.id ?? trabalho?.id ?? livre?.id ?? ''
  const prazo = interrupcao?.prazoEm ?? chamada?.prazoEm ?? trabalho?.prazoEm ?? livre?.prazoAceiteEm ?? null

  useEffect(() => {
    if (!chave) {
      avisado.current = ''
      return
    }
    const t = setInterval(() => setAgora(Date.now()), 1000)
    return () => clearInterval(t)
  }, [chave])

  useEffect(() => {
    if (!chave || avisado.current === chave) return
    avisado.current = chave
    setErro('')
    setData('')
    setPeriodo('')
    setAgora(Date.now())
    tocar(audio.current, !!interrupcao)
  }, [chave, interrupcao])

  async function enviar(caminhoApi: string, corpo: object, depois?: string) {
    setEnviando(true)
    setErro('')
    try {
      await clienteHttp.post(caminhoApi, corpo)
      setDados((d) => (d ? { ...d, chamada: null, aceitas: [], interrupcao: null, tarefaLivre: null } : d))
      setData('')
      window.dispatchEvent(new Event(EVENTO_CONVOCACAO))
      if (depois) router.push(depois)
    } catch (e) {
      setErro(extrairMensagemApi(e, 'Não foi possível responder à chamada.'))
    } finally {
      setEnviando(false)
      void consultar()
    }
  }
  const responder = (acao: string, corpo: object = {}, depois?: string) => chamada && enviar(`/chamadas-logistica/${chamada.id}/${acao}`, corpo, depois)

  /** Assume a chamada do escritório: ela para de vencer enquanto a pessoa liga para o cliente. */
  async function assumir() {
    if (!chamada || semPrazo) return
    const id = chamada.id
    try {
      await clienteHttp.post(`/chamadas-logistica/${id}/aceitar`, {})
      setDados((d) => (d?.chamada?.id === id ? { ...d, chamada: null, aceitas: [...d.aceitas, { ...d.chamada, prazoEm: null }] } : d))
    } catch (e) {
      setErro(extrairMensagemApi(e, 'Não foi possível responder à chamada.'))
    }
  }

  if (!chave && !erro) {
    // Aceitou e saiu da tela do trabalho: o caminho de volta fica sempre à vista.
    if (!emAndamento || caminho === emAndamento.href.split(/[?#]/)[0]) return null
    return (
      <section aria-label="Trabalho em andamento" className="flex flex-wrap items-center gap-2 border-b-2 border-blue-700 bg-blue-50 px-4 py-2 text-blue-950 print:hidden dark:bg-blue-950 dark:text-blue-50">
        <p className="min-w-0 flex-1 text-sm font-semibold">Com você: {emAndamento.titulo}</p>
        <Button type="button" name="continuar-trabalho" className="min-h-11" onClick={() => router.push(emAndamento.href)}>
          Continuar
        </Button>
        {DO_DEPOSITO.includes(emAndamento.tipo) ? (
          <Button type="button" variant="outline" name="passar-trabalho" className="min-h-11" disabled={enviando} onClick={() => void enviar(`/chamadas-logistica/${emAndamento.id}/passar`, {})}>
            Não posso agora
          </Button>
        ) : null}
      </section>
    )
  }

  const restam = prazo ? Math.max(0, Math.ceil((new Date(prazo).getTime() - agora) / 1000)) : null
  const doDeposito = !!chamada && DO_DEPOSITO.includes(chamada.tipo)
  const titulo = interrupcao ? `Tarefa crítica esperando: ${interrupcao.descricao}` : chamada?.titulo ?? trabalho?.titulo ?? livre?.oQueFazer ?? ''
  const texto = interrupcao
    ? `Termine o que está na mão e toque em “Atender tarefa crítica”. Sua ${interrupcao.trabalhoAtual} fica pausada e volta para você depois.`
    : chamada?.detalhe ?? (trabalho ? 'Abra para aceitar e começar.' : 'Não há pedidos esperando agora. Se chegar trabalho, esta tarefa pausa e volta para você depois.')
  const classeBotao = 'min-h-11 text-base'

  return (
    <section
      role="alert"
      aria-label={interrupcao ? 'Tarefa crítica esperando' : 'O sistema está chamando você'}
      className={cn(
        'sticky top-0 z-40 flex flex-col gap-3 border-b-2 px-4 py-3 print:hidden lg:flex-row lg:items-center',
        interrupcao
          ? 'border-red-700 bg-red-50 text-red-950 dark:bg-red-950 dark:text-red-50'
          : 'border-blue-700 bg-blue-50 text-blue-950 dark:bg-blue-950 dark:text-blue-50'
      )}
    >
      {chave ? (
        <>
          {interrupcao ? <AlertTriangle className="hidden size-6 shrink-0 sm:block" aria-hidden /> : <BellRing className="hidden size-6 shrink-0 sm:block" aria-hidden />}
          <div className="min-w-0 flex-1 text-sm">
            <p className="text-base font-bold">{titulo}</p>
            <p>{texto}</p>
            {restam != null ? (
              <p className="font-medium">
                {chamada && !doDeposito ? `Responda em até ${restam} s. Sem resposta, o sistema chama você de novo mais tarde.` : `Responda em até ${restam} s. Sem resposta, vai para outra pessoa.`}
              </p>
            ) : null}
            {erro ? <p className="font-semibold">Erro: {erro}</p> : null}
          </div>
          <div className="flex flex-wrap items-end gap-2">
            {interrupcao ? (
              <Button type="button" size="lg" name="atender-tarefa-critica" className={cn(classeBotao, 'bg-red-700 text-white hover:bg-red-800')} disabled={enviando} onClick={() => void enviar('/missoes-separacao/interrupcao/atender', {}, TELA_MISSAO)}>
                {enviando ? 'Atendendo...' : 'Atender tarefa crítica'}
              </Button>
            ) : null}
            {chamada?.tipo === 'agendar_entrega' || chamada?.tipo === 'reagendar' ? (
              <form
                className="flex flex-wrap items-end gap-2"
                onSubmit={(e) => {
                  e.preventDefault()
                  void responder('agendar', { data, periodo: periodo || null })
                }}
              >
                <div>
                  <label htmlFor="chamada-data-entrega" className="block text-sm font-medium">Data da entrega</label>
                  <input id="chamada-data-entrega" name="dataEntrega" type="date" required min={hojeLocal()} value={data} onFocus={() => void assumir()} onChange={(e) => setData(e.target.value)} className={cn(classesCampo, 'w-auto')} />
                </div>
                <div>
                  <label htmlFor="chamada-periodo-entrega" className="block text-sm font-medium">Período</label>
                  <select id="chamada-periodo-entrega" name="periodoEntrega" value={periodo} onChange={(e) => setPeriodo(e.target.value)} className={cn(classesCampo, 'w-auto')}>
                    <option value="">Qualquer hora</option>
                    <option value="manha">Manhã</option>
                    <option value="tarde">Tarde</option>
                  </select>
                </div>
                <Button type="submit" size="lg" name="agendar-entrega-da-chamada" className={classeBotao} disabled={enviando}>
                  Agendar entrega
                </Button>
              </form>
            ) : null}
            {chamada?.tipo === 'encomenda_chegou' ? (
              <Button type="button" size="lg" name="cliente-avisado" className={classeBotao} disabled={enviando} onClick={() => void responder('feito')}>
                Já avisei o cliente
              </Button>
            ) : null}
            {chamada && !semPrazo && NO_AVISO.includes(chamada.tipo) ? (
              <Button type="button" size="lg" variant="outline" name="assumir-chamada" className={classeBotao} disabled={enviando} onClick={() => void assumir()}>
                Vou cuidar disso
              </Button>
            ) : null}
            {chamada && !NO_AVISO.includes(chamada.tipo) ? (
              <Button type="button" size="lg" name="aceitar-chamada" className={classeBotao} disabled={enviando} onClick={() => void responder('aceitar', {}, chamada.href)}>
                {doDeposito ? 'Aceitar e abrir' : 'Abrir e resolver'}
              </Button>
            ) : null}
            {chamada ? (
              <Button type="button" size="lg" variant="outline" name={doDeposito ? 'passar-chamada' : 'lembrar-chamada-depois'} className={classeBotao} disabled={enviando} onClick={() => void responder(doDeposito ? 'passar' : 'adiar')}>
                {doDeposito ? 'Não posso agora' : 'Lembrar depois'}
              </Button>
            ) : null}
            {trabalho || livre ? (
              <Button type="button" size="lg" name="abrir-minha-missao" className={classeBotao} onClick={() => router.push(TELA_MISSAO)}>
                Abrir Minha missão
              </Button>
            ) : null}
          </div>
        </>
      ) : (
        <>
          <p className="min-w-0 flex-1 text-sm font-medium">{erro}</p>
          <Button type="button" variant="outline" size="sm" onClick={() => setErro('')}>
            Fechar aviso
          </Button>
        </>
      )}
    </section>
  )
}
