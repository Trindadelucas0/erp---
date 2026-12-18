'use client'

/**
 * Terminal de ponto — fica aberto (sem login) no computador onde está o leitor de digital.
 * O colaborador aperta o botão (ou Enter) e encosta o dedo; o programa do leitor
 * (scripts/agente-biometria) identifica e registra a marcação no ERP. Se a digital não for
 * lida, dá para marcar com CPF e senha (quando a empresa permitir). Cada marcação mostra o
 * comprovante da Portaria 671/2021 e a tela volta sozinha para o próximo colaborador.
 */
import { FormEvent, useCallback, useEffect, useRef, useState } from 'react'
import { Fingerprint } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { classesCampo } from '@/components/ui/classes-campo'
import { ComprovantePonto, type ComprovanteTela } from '@/components/pessoas/comprovante-ponto'

const PORTA_LEITOR = 3335
const SEGUNDOS_DO_COMPROVANTE = 20
const SEGUNDOS_DO_ERRO = 12

type StatusTerminal = {
  configurado: boolean
  empresa: string | null
  local: string | null
  permitirSenha: boolean
  permitirSimulador: boolean
}

type StatusLeitor = { modo: 'nitgen' | 'simulador'; leitor: string; leitorOk: boolean; pessoas: { id: string; nome: string }[] }
type Marcacao = { comprovante: ComprovanteTela; batidas?: string[] }

async function chamar<T>(url: string, init?: RequestInit): Promise<{ ok: boolean; dados: T & { mensagem?: string } }> {
  try {
    const r = await fetch(url, { ...init, headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) } })
    const dados = (await r.json().catch(() => ({}))) as T & { mensagem?: string }
    return { ok: r.ok, dados }
  } catch {
    return { ok: false, dados: { mensagem: 'Sem conexão.' } as T & { mensagem?: string } }
  }
}

function useRelogio() {
  const [agora, setAgora] = useState<Date | null>(null)
  useEffect(() => {
    setAgora(new Date())
    const t = setInterval(() => setAgora(new Date()), 1000)
    return () => clearInterval(t)
  }, [])
  return agora
}

export default function TerminalPonto() {
  const agora = useRelogio()
  const [status, setStatus] = useState<StatusTerminal | null>(null)
  const [semServidor, setSemServidor] = useState(false)
  const [leitor, setLeitor] = useState<StatusLeitor | null>(null)
  const [leitorConferido, setLeitorConferido] = useState(false)
  const [lendo, setLendo] = useState(false)
  const [marcacao, setMarcacao] = useState<Marcacao | null>(null)
  const [restante, setRestante] = useState(0)
  const [erro, setErro] = useState('')
  const [modoSenha, setModoSenha] = useState(false)
  const [cpf, setCpf] = useState('')
  const [senha, setSenha] = useState('')
  const [simulado, setSimulado] = useState('')
  const botaoDigital = useRef<HTMLButtonElement>(null)

  const carregar = useCallback(async () => {
    const s = await chamar<StatusTerminal>('/api/terminal-ponto/status')
    setStatus(s.ok ? s.dados : null)
    setSemServidor(!s.ok)
    const l = await chamar<StatusLeitor>(`http://localhost:${PORTA_LEITOR}/status`)
    setLeitor(l.ok ? l.dados : null)
    setLeitorConferido(true)
  }, [])

  useEffect(() => {
    void carregar()
  }, [carregar])

  const leitorPronto = !!leitor?.leitorOk
  const pronto = !!status?.configurado && leitorPronto && (leitor?.modo !== 'simulador' || !!simulado)

  // A tela confere sozinha: quem liga o computador de manhã não precisa clicar em nada, e se o
  // programa do leitor for fechado ela avisa. Com tudo certo confere menos vezes.
  const tudoCerto = !!status?.configurado && leitorPronto
  useEffect(() => {
    if (lendo || marcacao) return
    const t = setInterval(() => void carregar(), tudoCerto ? 30_000 : 10_000)
    return () => clearInterval(t)
  }, [tudoCerto, lendo, marcacao, carregar])

  // O comprovante some sozinho, para o próximo colaborador.
  useEffect(() => {
    if (!marcacao) return
    const t = setInterval(() => setRestante((s) => s - 1), 1000)
    return () => clearInterval(t)
  }, [marcacao])

  function mostrarMarcacao(nova: Marcacao) {
    setRestante(SEGUNDOS_DO_COMPROVANTE)
    setMarcacao(nova)
  }

  useEffect(() => {
    if (marcacao && restante <= 0) setMarcacao(null)
  }, [marcacao, restante])

  // O aviso de erro também some, para não ficar na tela para o colaborador seguinte.
  useEffect(() => {
    if (!erro) return
    const t = setTimeout(() => setErro(''), SEGUNDOS_DO_ERRO * 1000)
    return () => clearTimeout(t)
  }, [erro])

  // Com o foco no botão, basta apertar Enter (ou espaço) para marcar.
  useEffect(() => {
    if (pronto && !lendo && !marcacao && !modoSenha) botaoDigital.current?.focus()
  }, [pronto, lendo, marcacao, modoSenha])

  async function baterComDigital() {
    setErro('')
    setMarcacao(null)
    setLendo(true)
    const r = await chamar<Marcacao>(`http://localhost:${PORTA_LEITOR}/bater`, {
      method: 'POST',
      body: JSON.stringify(leitor?.modo === 'simulador' ? { funcionarioId: simulado } : {}),
    })
    setLendo(false)
    if (r.ok && r.dados.comprovante) {
      mostrarMarcacao({ comprovante: r.dados.comprovante, batidas: r.dados.batidas })
      setSimulado('')
    } else {
      setErro(r.dados.mensagem === 'Sem conexão.' ? 'O programa do leitor parou de responder neste computador.' : (r.dados.mensagem ?? 'Não foi possível registrar o ponto.'))
      void carregar()
    }
  }

  async function baterComSenha(e: FormEvent) {
    e.preventDefault()
    setErro('')
    setMarcacao(null)
    if (cpf.replace(/\D/g, '').length !== 11) return setErro('Informe o CPF com 11 números.')
    if (!senha) return setErro('Informe a senha.')
    setLendo(true)
    const r = await chamar<Marcacao>('/api/terminal-ponto/marcar-senha', {
      method: 'POST',
      body: JSON.stringify({ cpf, senha }),
    })
    setLendo(false)
    setSenha('')
    if (r.ok && r.dados.comprovante) {
      mostrarMarcacao({ comprovante: r.dados.comprovante, batidas: r.dados.batidas })
      setCpf('')
      setModoSenha(false)
    } else setErro(r.dados.mensagem ?? 'Não foi possível registrar o ponto.')
  }

  function cancelarSenha() {
    setModoSenha(false)
    setCpf('')
    setSenha('')
    setErro('')
  }

  const situacaoLeitor = !leitorConferido
    ? 'conferindo...'
    : !leitor
      ? 'programa do leitor fechado'
      : !leitor.leitorOk
        ? leitor.leitor
        : leitor.modo === 'simulador'
          ? 'simulador (teste)'
          : 'conectado'

  return (
    <main className="mx-auto flex min-h-screen max-w-3xl flex-col gap-6 bg-background p-4 sm:p-8">
      <header className="space-y-1 text-center">
        <h1 className="text-2xl font-semibold">Terminal de ponto</h1>
        <p className="text-sm text-muted-foreground">
          {status?.empresa ?? (status ? 'Empresa não configurada' : '')}
          {status?.local ? ` · ${status.local}` : ''}
        </p>
        <p className="font-mono text-6xl font-semibold tabular-nums sm:text-7xl" aria-live="off">
          {agora ? agora.toLocaleTimeString('pt-BR') : '--:--:--'}
        </p>
        <p className="text-base text-muted-foreground">{agora?.toLocaleDateString('pt-BR', { weekday: 'long', day: '2-digit', month: 'long', year: 'numeric' })}</p>
      </header>

      {semServidor && (
        <p role="alert" className="rounded-md border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive">
          Sem conexão com o sistema. Confira a internet deste computador; a tela tenta de novo sozinha.
        </p>
      )}

      {status && !status.configurado && (
        <p role="alert" className="rounded-md border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive">
          O registro de ponto ainda não foi configurado. O RH deve preencher Pessoas › Controle de ponto › Portaria 671.
        </p>
      )}

      {marcacao ? (
        <section role="status" aria-labelledby="titulo-registrado" className="space-y-4">
          <div className="rounded-md border border-emerald-600/40 bg-emerald-600/10 p-6 text-center">
            <h2 id="titulo-registrado" className="text-3xl font-semibold text-emerald-700 dark:text-emerald-400">
              Ponto registrado, {marcacao.comprovante.nome.split(' ')[0]}!
            </h2>
            <p className="mt-2 font-mono text-5xl font-semibold tabular-nums">{marcacao.comprovante.hora}</p>
            {!!marcacao.batidas?.length && (
              <p className="mt-3 text-base">
                Marcações de hoje: <strong>{marcacao.batidas.join(' · ')}</strong>
              </p>
            )}
          </div>
          <ComprovantePonto comprovante={marcacao.comprovante} />
          <div className="flex gap-2">
            <Button type="button" variant="outline" name="imprimir-comprovante" className="h-12 flex-1" onClick={() => window.print()}>
              Imprimir comprovante
            </Button>
            <Button type="button" name="concluir-comprovante" className="h-12 flex-1" autoFocus onClick={() => setMarcacao(null)}>
              Concluir ({Math.max(restante, 0)} s)
            </Button>
          </div>
          <p className="text-center text-xs text-muted-foreground">
            A tela volta sozinha para o próximo colaborador. O comprovante também fica no sistema, em “Meus comprovantes de ponto”.
          </p>
        </section>
      ) : (
        <>
          <section aria-labelledby="titulo-leitor" className="space-y-3 rounded-md border border-border p-4">
            <h2 id="titulo-leitor" className="text-sm font-semibold">
              Leitor de digital
            </h2>
            <p className="text-sm">
              Situação: <strong>{situacaoLeitor}</strong>
            </p>
            {leitorConferido && !leitor && (
              <p className="text-sm text-destructive">
                O programa do leitor não está aberto neste computador. Abra o “Leitor de digital” e aguarde: a tela confere de novo sozinha. Se o navegador perguntar se este
                site pode acessar aplicativos ou dispositivos deste computador ou da rede local, escolha Permitir.
              </p>
            )}
            {leitor?.modo === 'simulador' && (
              <div className="space-y-1">
                <label htmlFor="simulado" className="text-sm font-medium">
                  Quem está marcando (somente no simulador)
                </label>
                <select id="simulado" name="simulado" className={classesCampo} value={simulado} onChange={(e) => setSimulado(e.target.value)}>
                  <option value="">Escolha o colaborador</option>
                  {leitor.pessoas.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.nome}
                    </option>
                  ))}
                </select>
              </div>
            )}
            <Button
              ref={botaoDigital}
              type="button"
              name="bater-ponto-digital"
              className="h-24 w-full text-2xl"
              onClick={() => void baterComDigital()}
              disabled={!pronto || lendo}
            >
              <Fingerprint className="mr-3 size-9" aria-hidden="true" />
              {lendo ? 'Coloque o dedo no leitor...' : 'Registrar ponto com a digital'}
            </Button>
            <p className="text-center text-sm text-muted-foreground">
              {pronto ? 'Clique no botão ou aperte Enter e encoste o dedo no leitor.' : 'O botão libera quando o leitor estiver pronto.'}
            </p>
            <Button type="button" variant="outline" name="atualizar-leitor" className="w-full" onClick={() => void carregar()} disabled={lendo}>
              Verificar o leitor de novo
            </Button>
          </section>

          {status?.permitirSenha && (
            <section aria-labelledby="titulo-senha" className="space-y-3 rounded-md border border-border p-4">
              <h2 id="titulo-senha" className="text-sm font-semibold">
                Não consegue usar a digital?
              </h2>
              {!modoSenha ? (
                <Button type="button" variant="outline" name="marcar-com-senha" className="w-full" onClick={() => setModoSenha(true)}>
                  Marcar com CPF e senha
                </Button>
              ) : (
                <form className="space-y-3" onSubmit={(e) => void baterComSenha(e)}>
                  <div className="space-y-1">
                    <label htmlFor="cpf-terminal" className="text-sm font-medium">
                      CPF
                    </label>
                    <input id="cpf-terminal" name="cpf" inputMode="numeric" autoComplete="off" autoFocus className={classesCampo} value={cpf} onChange={(e) => setCpf(e.target.value)} />
                  </div>
                  <div className="space-y-1">
                    <label htmlFor="senha-terminal" className="text-sm font-medium">
                      Senha do sistema
                    </label>
                    <input id="senha-terminal" name="senha" type="password" autoComplete="off" className={classesCampo} value={senha} onChange={(e) => setSenha(e.target.value)} />
                  </div>
                  <div className="flex gap-2">
                    <Button type="submit" name="confirmar-senha-terminal" className="flex-1" disabled={lendo}>
                      {lendo ? 'Registrando...' : 'Registrar ponto'}
                    </Button>
                    <Button type="button" variant="outline" name="cancelar-senha-terminal" className="flex-1" onClick={cancelarSenha}>
                      Cancelar
                    </Button>
                  </div>
                </form>
              )}
            </section>
          )}
        </>
      )}

      {erro && (
        <p role="alert" className="rounded-md border border-destructive/40 bg-destructive/5 p-4 text-center text-lg font-medium text-destructive">
          {erro}
        </p>
      )}
    </main>
  )
}
