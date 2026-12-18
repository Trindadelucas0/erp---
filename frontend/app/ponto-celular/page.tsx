'use client'

/**
 * Ponto pelo celular do colaborador — página aberta no aparelho dele, sem login.
 * Na primeira vez ele abre o link de ativação enviado pelo RH, confirma o CPF e o aparelho
 * cria uma chave protegida pela digital, pelo rosto ou pelo bloqueio de tela. Depois é só
 * tocar em "Registrar ponto" e confirmar no aparelho. Cada marcação mostra o comprovante da
 * Portaria 671/2021, e os comprovantes anteriores ficam em "Meus comprovantes".
 *
 * A localização, quando o colaborador permite, vai junto com a marcação. Sem ela a marcação
 * vale do mesmo jeito (o sistema não pode recusar marcação).
 */
import { FormEvent, useCallback, useEffect, useRef, useState } from 'react'
import { Fingerprint } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { classesCampo } from '@/components/ui/classes-campo'
import { ComprovantePonto, type ComprovanteTela } from '@/components/pessoas/comprovante-ponto'
import {
  aparelhoTemConfirmacao,
  confirmarNoAparelho,
  criarChaveDoAparelho,
  mensagemDoAparelho,
  type LocalDoAparelho,
  type OpcoesDeAtivacao,
} from '@/lib/rh/passkey-navegador'

const CHAVE_LOCAL = 'erp-ponto-celular'
const LOCAL_VALE_POR_MS = 2 * 60_000

type Status = { configurado: boolean; permitido: boolean; empresa: string | null; local: string | null }
type Marcacao = { comprovante: ComprovanteTela; batidas?: string[]; comLocalizacao?: boolean }
type Guardado = { credencialId: string; primeiroNome: string }

async function chamar<T>(url: string, corpo?: unknown): Promise<{ ok: boolean; dados: T & { mensagem?: string } }> {
  try {
    const r = await fetch(url, corpo === undefined ? undefined : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo) })
    const dados = (await r.json().catch(() => ({}))) as T & { mensagem?: string }
    return { ok: r.ok, dados }
  } catch {
    return { ok: false, dados: { mensagem: 'Sem conexão com o sistema. Confira a internet do celular.' } as T & { mensagem?: string } }
  }
}

function lerGuardado(): Guardado | null {
  try {
    const g = JSON.parse(window.localStorage.getItem(CHAVE_LOCAL) ?? 'null') as Guardado | null
    return g && typeof g.credencialId === 'string' ? g : null
  } catch {
    return null
  }
}

function nomeDoAparelho(): string {
  const ua = navigator.userAgent
  if (/iPhone/.test(ua)) return 'iPhone'
  if (/iPad/.test(ua)) return 'iPad'
  const android = /Android[^;)]*;\s*([^;)]+)/.exec(ua)
  if (android) return `Android ${android[1].replace(/Build.*$/, '').trim()}`.slice(0, 60)
  if (/Android/.test(ua)) return 'Android'
  if (/Windows/.test(ua)) return 'Computador Windows'
  if (/Mac/.test(ua)) return 'Mac'
  return 'Aparelho'
}

/** Acompanha a localização enquanto a página está aberta, para não esperar na hora de marcar. */
function useLocalizacao(ligada: boolean) {
  const ultima = useRef<{ local: LocalDoAparelho; em: number } | null>(null)
  const [situacao, setSituacao] = useState<'aguardando' | 'ok' | 'negada' | 'indisponivel'>('aguardando')
  useEffect(() => {
    if (!ligada) return
    if (!navigator.geolocation) {
      setSituacao('indisponivel')
      return
    }
    const id = navigator.geolocation.watchPosition(
      (p) => {
        ultima.current = { local: { latitude: p.coords.latitude, longitude: p.coords.longitude, precisaoMetros: p.coords.accuracy }, em: Date.now() }
        setSituacao('ok')
      },
      (e) => setSituacao(e.code === e.PERMISSION_DENIED ? 'negada' : 'indisponivel'),
      { enableHighAccuracy: true, maximumAge: 30_000, timeout: 20_000 }
    )
    return () => navigator.geolocation.clearWatch(id)
  }, [ligada])
  const atual = useCallback(() => (ultima.current && Date.now() - ultima.current.em < LOCAL_VALE_POR_MS ? ultima.current.local : null), [])
  return { situacao, atual }
}

const TEXTO_LOCALIZACAO: Record<'aguardando' | 'ok' | 'negada' | 'indisponivel', string> = {
  aguardando: 'Localização: aguardando o aparelho. Se ele perguntar, escolha Permitir.',
  ok: 'Localização: pronta. Ela é registrada junto com a marcação.',
  negada: 'Localização: não permitida. A marcação vale do mesmo jeito e fica registrada como sem localização.',
  indisponivel: 'Localização: o aparelho não informou. A marcação vale do mesmo jeito e fica registrada como sem localização.',
}

export default function PontoCelular() {
  const [agora, setAgora] = useState<Date | null>(null)
  const [status, setStatus] = useState<Status | null>(null)
  const [semServidor, setSemServidor] = useState(false)
  const [suportado, setSuportado] = useState<boolean | null>(null)
  const [guardado, setGuardado] = useState<Guardado | null>(null)
  const [codigo, setCodigo] = useState('')
  const [convite, setConvite] = useState<{ primeiroNome: string } | null>(null)
  const [erroConvite, setErroConvite] = useState('')
  const [cpf, setCpf] = useState('')
  const [termo, setTermo] = useState(false)
  const [ocupado, setOcupado] = useState('')
  const [erro, setErro] = useState('')
  const [aviso, setAviso] = useState('')
  const [marcacao, setMarcacao] = useState<Marcacao | null>(null)
  const [comprovantes, setComprovantes] = useState<ComprovanteTela[] | null>(null)
  const [aberto, setAberto] = useState<ComprovanteTela | null>(null)

  const ativando = !!codigo
  const localizacao = useLocalizacao(!!status?.permitido && !ativando)

  useEffect(() => {
    setAgora(new Date())
    const t = setInterval(() => setAgora(new Date()), 1000)
    return () => clearInterval(t)
  }, [])

  useEffect(() => {
    setGuardado(lerGuardado())
    void aparelhoTemConfirmacao().then(setSuportado)
    const ativar = new URLSearchParams(window.location.search).get('ativar') ?? ''
    setCodigo(ativar)
    void chamar<Status>('/api/ponto-celular/status').then((s) => {
      setStatus(s.ok ? s.dados : null)
      setSemServidor(!s.ok)
    })
    if (ativar) {
      void chamar<{ primeiroNome: string }>(`/api/ponto-celular/ativacao/${encodeURIComponent(ativar)}`).then((r) => {
        if (r.ok) setConvite({ primeiroNome: r.dados.primeiroNome })
        else setErroConvite(r.dados.mensagem ?? 'Este link de ativação não vale mais. Peça outro ao RH.')
      })
    }
  }, [])

  function sairDaAtivacao() {
    setCodigo('')
    setConvite(null)
    setErroConvite('')
    setCpf('')
    setTermo(false)
    window.history.replaceState(null, '', window.location.pathname)
  }

  async function ativar(e: FormEvent) {
    e.preventDefault()
    setErro('')
    if (cpf.replace(/\D/g, '').length !== 11) return setErro('Informe o seu CPF com 11 números.')
    if (!termo) return setErro('Marque que você leu e concorda com o termo abaixo.')
    setOcupado('Conferindo o CPF...')
    const base = `/api/ponto-celular/ativacao/${encodeURIComponent(codigo)}`
    const opcoes = await chamar<OpcoesDeAtivacao>(`${base}/opcoes`, { cpf })
    if (!opcoes.ok) {
      setOcupado('')
      return setErro(opcoes.dados.mensagem ?? 'Não foi possível ativar.')
    }
    setOcupado('Confirme no aparelho (digital, rosto ou bloqueio de tela)...')
    let credencial
    try {
      credencial = await criarChaveDoAparelho(opcoes.dados)
    } catch (falha) {
      setOcupado('')
      return setErro(mensagemDoAparelho(falha, 'Não foi possível criar a chave neste aparelho.'))
    }
    setOcupado('Gravando...')
    const fim = await chamar<{ credencialId: string; primeiroNome: string }>(`${base}/concluir`, { cpf, termoAceito: true, credencial, aparelho: nomeDoAparelho() })
    setOcupado('')
    if (!fim.ok) return setErro(fim.dados.mensagem ?? 'Não foi possível ativar.')
    const novo = { credencialId: fim.dados.credencialId, primeiroNome: fim.dados.primeiroNome }
    try {
      window.localStorage.setItem(CHAVE_LOCAL, JSON.stringify(novo))
    } catch {
      /* sem armazenamento: o aparelho mostra a chave na hora de marcar */
    }
    setGuardado(novo)
    sairDaAtivacao()
    setAviso(`Celular ativado, ${novo.primeiroNome}. Agora é só tocar em "Registrar ponto".`)
  }

  /** Pede o desafio ao sistema e a confirmação ao aparelho. */
  async function confirmar() {
    const opcoes = await chamar<{ desafio: string }>('/api/ponto-celular/opcoes', {})
    if (!opcoes.ok) throw new Error(opcoes.dados.mensagem ?? 'Não foi possível falar com o sistema.')
    setOcupado('Confirme no aparelho (digital, rosto ou bloqueio de tela)...')
    return confirmarNoAparelho(opcoes.dados.desafio, guardado?.credencialId ?? null)
  }

  async function registrar() {
    setErro('')
    setAviso('')
    setMarcacao(null)
    setComprovantes(null)
    setOcupado('Preparando...')
    try {
      const credencial = await confirmar()
      setOcupado('Registrando...')
      const r = await chamar<Marcacao>('/api/ponto-celular/marcar', { credencial, local: localizacao.atual() })
      if (r.ok && r.dados.comprovante) setMarcacao({ comprovante: r.dados.comprovante, batidas: r.dados.batidas, comLocalizacao: r.dados.comLocalizacao })
      else setErro(r.dados.mensagem ?? 'Não foi possível registrar o ponto.')
    } catch (falha) {
      setErro(mensagemDoAparelho(falha, 'Não foi possível registrar o ponto.'))
    }
    setOcupado('')
  }

  async function verComprovantes() {
    setErro('')
    setAviso('')
    setMarcacao(null)
    setOcupado('Preparando...')
    try {
      const credencial = await confirmar()
      setOcupado('Buscando os comprovantes...')
      const r = await chamar<{ comprovantes: ComprovanteTela[] }>('/api/ponto-celular/comprovantes', { credencial })
      if (r.ok) {
        setComprovantes(r.dados.comprovantes ?? [])
        setAberto(null)
      } else setErro(r.dados.mensagem ?? 'Não foi possível buscar os comprovantes.')
    } catch (falha) {
      setErro(mensagemDoAparelho(falha, 'Não foi possível buscar os comprovantes.'))
    }
    setOcupado('')
  }

  const desligado = status && (!status.configurado || !status.permitido)

  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col gap-5 bg-background p-4">
      <header className="space-y-1 text-center">
        <h1 className="text-xl font-semibold">Registro de ponto</h1>
        <p className="text-sm text-muted-foreground">
          {status?.empresa ?? ''}
          {status?.local ? ` · ${status.local}` : ''}
        </p>
        <p className="font-mono text-5xl font-semibold tabular-nums" aria-live="off">
          {agora ? agora.toLocaleTimeString('pt-BR') : '--:--:--'}
        </p>
        <p className="text-sm text-muted-foreground">{agora?.toLocaleDateString('pt-BR', { weekday: 'long', day: '2-digit', month: 'long', year: 'numeric' })}</p>
      </header>

      {semServidor && (
        <p role="alert" className="rounded-md border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive">
          Sem conexão com o sistema. Confira a internet do celular e abra a página de novo.
        </p>
      )}
      {desligado && (
        <p role="alert" className="rounded-md border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive">
          {status.configurado ? 'O ponto pelo celular está desligado. Procure o RH.' : 'O registro de ponto ainda não foi configurado. Procure o RH.'}
        </p>
      )}
      {suportado === false && (
        <p role="alert" className="rounded-md border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive">
          Este aparelho ou navegador não tem digital, rosto ou bloqueio de tela disponível para o ponto. Ligue o bloqueio de tela nas configurações do celular e abra a página no
          Chrome (Android) ou no Safari (iPhone). Se continuar, fale com o RH.
        </p>
      )}
      {aviso && (
        <p role="status" className="rounded-md border border-emerald-600/40 bg-emerald-600/10 p-3 text-sm">
          {aviso}
        </p>
      )}

      {ativando ? (
        <section aria-labelledby="titulo-ativar" className="space-y-4 rounded-md border border-border p-4">
          <h2 id="titulo-ativar" className="text-base font-semibold">
            Ativar este celular para o ponto
          </h2>
          {erroConvite ? (
            <>
              <p role="alert" className="text-sm text-destructive">
                {erroConvite}
              </p>
              <Button type="button" variant="outline" name="voltar-da-ativacao" className="h-12 w-full" onClick={sairDaAtivacao}>
                Ir para o registro de ponto
              </Button>
            </>
          ) : !convite ? (
            <p className="text-sm text-muted-foreground">Conferindo o link...</p>
          ) : (
            <form className="space-y-4" onSubmit={(e) => void ativar(e)}>
              <p className="text-sm">
                Olá, <strong>{convite.primeiroNome}</strong>. Confirme o seu CPF para ativar este aparelho. O link só vale para você e para um aparelho.
              </p>
              <div className="space-y-1">
                <label htmlFor="cpf-ativacao" className="text-sm font-medium">
                  Seu CPF
                </label>
                <input id="cpf-ativacao" name="cpf" inputMode="numeric" autoComplete="off" className={`${classesCampo} h-12 text-lg`} value={cpf} onChange={(e) => setCpf(e.target.value)} />
              </div>
              <div className="space-y-2 rounded-md bg-muted/50 p-3 text-xs">
                <p className="font-medium">Termo de uso do celular para o ponto</p>
                <ul className="list-disc space-y-1 pl-4">
                  <li>Você marca o ponto por este aparelho, confirmando com a digital, o rosto ou o bloqueio de tela dele.</li>
                  <li>A sua digital e o seu rosto não saem do aparelho: o sistema guarda só uma chave do aparelho.</li>
                  <li>A localização do aparelho é registrada apenas no instante de cada marcação, se você permitir, e é vista pelo RH.</li>
                  <li>Sem a localização a marcação vale do mesmo jeito. O ponto também pode ser marcado no terminal da empresa.</li>
                  <li>O aparelho é pessoal: não empreste nem cadastre a digital de outra pessoa nele. Se trocar ou perder o celular, avise o RH.</li>
                </ul>
              </div>
              <div className="flex items-start gap-2">
                <input id="termo-ativacao" name="termo" type="checkbox" className="mt-1 size-5" checked={termo} onChange={(e) => setTermo(e.target.checked)} />
                <label htmlFor="termo-ativacao" className="text-sm">
                  Li e concordo com o termo acima
                </label>
              </div>
              <Button type="submit" name="ativar-celular" className="h-14 w-full text-lg" disabled={!!ocupado || suportado === false || !!desligado}>
                {ocupado || 'Ativar este celular'}
              </Button>
            </form>
          )}
        </section>
      ) : marcacao ? (
        <section role="status" aria-labelledby="titulo-registrado" className="space-y-4">
          <div className="rounded-md border border-emerald-600/40 bg-emerald-600/10 p-5 text-center">
            <h2 id="titulo-registrado" className="text-2xl font-semibold text-emerald-700 dark:text-emerald-400">
              Ponto registrado, {marcacao.comprovante.nome.split(' ')[0]}!
            </h2>
            <p className="mt-2 font-mono text-5xl font-semibold tabular-nums">{marcacao.comprovante.hora}</p>
            {!!marcacao.batidas?.length && (
              <p className="mt-3 text-sm">
                Marcações de hoje: <strong>{marcacao.batidas.join(' · ')}</strong>
              </p>
            )}
            <p className="mt-2 text-xs text-muted-foreground">{marcacao.comLocalizacao ? 'Localização registrada com a marcação.' : 'Marcação registrada sem localização.'}</p>
          </div>
          <ComprovantePonto comprovante={marcacao.comprovante} />
          <Button type="button" name="concluir-comprovante" className="h-12 w-full" onClick={() => setMarcacao(null)}>
            Concluir
          </Button>
          <p className="text-center text-xs text-muted-foreground">O comprovante fica guardado: veja depois em “Meus comprovantes”.</p>
        </section>
      ) : comprovantes ? (
        <section aria-labelledby="titulo-comprovantes" className="space-y-3">
          <h2 id="titulo-comprovantes" className="text-base font-semibold">
            Meus comprovantes (últimos 90 dias)
          </h2>
          {aberto ? (
            <>
              <ComprovantePonto comprovante={aberto} />
              <Button type="button" variant="outline" name="fechar-comprovante" className="h-12 w-full" onClick={() => setAberto(null)}>
                Voltar para a lista
              </Button>
            </>
          ) : (
            <>
              {comprovantes.length === 0 && <p className="text-sm text-muted-foreground">Nenhuma marcação nos últimos 90 dias.</p>}
              <ul className="space-y-2">
                {comprovantes.map((c) => (
                  <li key={c.nsr}>
                    <Button type="button" variant="outline" name={`abrir-comprovante-${c.nsr}`} className="h-12 w-full justify-between" onClick={() => setAberto(c)}>
                      <span>
                        {c.data.split('-').reverse().join('/')} às {c.hora}
                      </span>
                      <span className="text-xs text-muted-foreground">NSR {String(c.nsr).padStart(9, '0')}</span>
                    </Button>
                  </li>
                ))}
              </ul>
            </>
          )}
          <Button type="button" name="voltar-dos-comprovantes" className="h-12 w-full" onClick={() => setComprovantes(null)}>
            Voltar para o registro de ponto
          </Button>
        </section>
      ) : (
        <section aria-labelledby="titulo-marcar" className="space-y-3">
          <h2 id="titulo-marcar" className="sr-only">
            Registrar ponto
          </h2>
          <Button type="button" name="registrar-ponto-celular" className="h-28 w-full text-2xl" onClick={() => void registrar()} disabled={!!ocupado || !status || !!desligado || suportado === false}>
            <Fingerprint className="mr-3 size-9" aria-hidden="true" />
            {ocupado ? 'Aguarde...' : 'Registrar ponto'}
          </Button>
          <p role="status" className="min-h-5 text-center text-sm text-muted-foreground">
            {ocupado || 'Toque no botão e confirme com a digital, o rosto ou o bloqueio de tela.'}
          </p>
          {status?.permitido && <p className="rounded-md bg-muted/50 p-3 text-xs">{TEXTO_LOCALIZACAO[localizacao.situacao]}</p>}
          <Button type="button" variant="outline" name="meus-comprovantes" className="h-12 w-full" onClick={() => void verComprovantes()} disabled={!!ocupado || !status || !!desligado || suportado === false}>
            Meus comprovantes
          </Button>
          {!guardado && (
            <p className="text-center text-xs text-muted-foreground">
              Primeira vez neste celular? Abra o link de ativação que o RH enviou. Sem a ativação o ponto não é registrado.
            </p>
          )}
        </section>
      )}

      {erro && (
        <p role="alert" className="rounded-md border border-destructive/40 bg-destructive/5 p-4 text-center text-base font-medium text-destructive">
          {erro}
        </p>
      )}
    </main>
  )
}
