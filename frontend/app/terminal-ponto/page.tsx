'use client'

/**
 * Terminal de ponto — fica aberto (sem login) no computador onde está o leitor de digital.
 * O colaborador encosta o dedo; o programa do leitor (scripts/agente-biometria) identifica
 * e registra a marcação no ERP. Se a digital não for lida, dá para marcar com CPF e senha
 * (quando a empresa permitir). Cada marcação mostra o comprovante da Portaria 671/2021.
 */
import { FormEvent, useCallback, useEffect, useState } from 'react'
import { Fingerprint } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { classesCampo } from '@/components/ui/classes-campo'
import { ComprovantePonto, type ComprovanteTela } from '@/components/pessoas/comprovante-ponto'

const PORTA_LEITOR = 3335

type StatusTerminal = {
  configurado: boolean
  empresa: string | null
  local: string | null
  permitirSenha: boolean
  permitirSimulador: boolean
}

type StatusLeitor = { modo: 'nitgen' | 'simulador'; leitor: string; leitorOk: boolean; pessoas: { id: string; nome: string }[] }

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
  const [leitor, setLeitor] = useState<StatusLeitor | null>(null)
  const [erroLeitor, setErroLeitor] = useState('')
  const [lendo, setLendo] = useState(false)
  const [comprovante, setComprovante] = useState<ComprovanteTela | null>(null)
  const [erro, setErro] = useState('')
  const [modoSenha, setModoSenha] = useState(false)
  const [cpf, setCpf] = useState('')
  const [senha, setSenha] = useState('')
  const [simulado, setSimulado] = useState('')

  const carregar = useCallback(async () => {
    const s = await chamar<StatusTerminal>('/api/terminal-ponto/status')
    setStatus(s.ok ? s.dados : null)
    const l = await chamar<StatusLeitor>(`http://localhost:${PORTA_LEITOR}/status`)
    if (l.ok) {
      setLeitor(l.dados)
      setErroLeitor('')
    } else {
      setLeitor(null)
      setErroLeitor('O programa do leitor não está aberto neste computador. Abra o "Leitor de digital" e tente de novo.')
    }
  }, [])

  useEffect(() => {
    void carregar()
  }, [carregar])

  // O comprovante some sozinho depois de 20 segundos, para o próximo colaborador.
  useEffect(() => {
    if (!comprovante) return
    const t = setTimeout(() => setComprovante(null), 20_000)
    return () => clearTimeout(t)
  }, [comprovante])

  async function baterComDigital() {
    setErro('')
    setComprovante(null)
    setLendo(true)
    const r = await chamar<{ comprovante: ComprovanteTela }>(`http://localhost:${PORTA_LEITOR}/bater`, {
      method: 'POST',
      body: JSON.stringify(leitor?.modo === 'simulador' ? { funcionarioId: simulado } : {}),
    })
    setLendo(false)
    if (r.ok && r.dados.comprovante) setComprovante(r.dados.comprovante)
    else setErro(r.dados.mensagem ?? 'Não foi possível registrar o ponto.')
  }

  async function baterComSenha(e: FormEvent) {
    e.preventDefault()
    setErro('')
    setComprovante(null)
    if (cpf.replace(/\D/g, '').length !== 11) return setErro('Informe o CPF com 11 números.')
    if (!senha) return setErro('Informe a senha.')
    setLendo(true)
    const r = await chamar<{ comprovante: ComprovanteTela }>('/api/terminal-ponto/marcar-senha', {
      method: 'POST',
      body: JSON.stringify({ cpf, senha }),
    })
    setLendo(false)
    setSenha('')
    if (r.ok && r.dados.comprovante) {
      setComprovante(r.dados.comprovante)
      setCpf('')
      setModoSenha(false)
    } else setErro(r.dados.mensagem ?? 'Não foi possível registrar o ponto.')
  }

  const pronto = !!status?.configurado && !!leitor?.leitorOk && (leitor.modo !== 'simulador' || !!simulado)

  return (
    <main className="mx-auto flex min-h-screen max-w-2xl flex-col gap-6 bg-background p-4 sm:p-8">
      <header className="space-y-1 text-center">
        <h1 className="text-2xl font-semibold">Terminal de ponto</h1>
        <p className="text-sm text-muted-foreground">
          {status?.empresa ?? 'Empresa não configurada'}
          {status?.local ? ` · ${status.local}` : ''}
        </p>
        <p className="font-mono text-5xl font-semibold tabular-nums" aria-live="off">
          {agora ? agora.toLocaleTimeString('pt-BR') : '--:--:--'}
        </p>
        <p className="text-sm text-muted-foreground">{agora?.toLocaleDateString('pt-BR', { weekday: 'long', day: '2-digit', month: 'long', year: 'numeric' })}</p>
      </header>

      {status && !status.configurado && (
        <p role="alert" className="rounded-md border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive">
          O registro de ponto ainda não foi configurado. O RH deve preencher Pessoas › Controle de ponto › Portaria 671.
        </p>
      )}

      <section aria-labelledby="titulo-leitor" className="space-y-3 rounded-md border border-border p-4">
        <h2 id="titulo-leitor" className="text-sm font-semibold">
          Leitor de digital
        </h2>
        <p className="text-sm">
          Situação:{' '}
          <strong>{leitor ? (leitor.leitorOk ? (leitor.modo === 'simulador' ? 'simulador (teste)' : 'conectado') : leitor.leitor) : 'programa do leitor fechado'}</strong>
        </p>
        {erroLeitor && <p className="text-sm text-destructive">{erroLeitor}</p>}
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
        <Button type="button" name="bater-ponto-digital" className="h-16 w-full text-lg" onClick={() => void baterComDigital()} disabled={!pronto || lendo}>
          <Fingerprint className="mr-2 size-6" aria-hidden="true" />
          {lendo ? 'Coloque o dedo no leitor...' : 'Registrar ponto com a digital'}
        </Button>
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
                <input id="cpf-terminal" name="cpf" inputMode="numeric" autoComplete="off" className={classesCampo} value={cpf} onChange={(e) => setCpf(e.target.value)} />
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
                <Button type="button" variant="outline" name="cancelar-senha-terminal" className="flex-1" onClick={() => setModoSenha(false)}>
                  Cancelar
                </Button>
              </div>
            </form>
          )}
        </section>
      )}

      {erro && (
        <p role="alert" className="rounded-md border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive">
          {erro}
        </p>
      )}

      {comprovante && (
        <div role="status" className="space-y-2">
          <p className="text-center text-lg font-semibold text-emerald-700 dark:text-emerald-400">
            Ponto registrado, {comprovante.nome.split(' ')[0]}!
          </p>
          <ComprovantePonto comprovante={comprovante} />
          <div className="flex gap-2">
            <Button type="button" variant="outline" name="imprimir-comprovante" className="flex-1" onClick={() => window.print()}>
              Imprimir comprovante
            </Button>
            <Button type="button" name="concluir-comprovante" className="flex-1" onClick={() => setComprovante(null)}>
              Concluir
            </Button>
          </div>
          <p className="text-center text-xs text-muted-foreground">O comprovante também fica disponível no sistema, em “Meus comprovantes de ponto”.</p>
        </div>
      )}
    </main>
  )
}
