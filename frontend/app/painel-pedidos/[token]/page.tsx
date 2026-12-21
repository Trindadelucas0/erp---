'use client'

/**
 * Painel do cliente — tela da televisão da loja (sem login, pelo token do link).
 * Mostra os pedidos de balcão em quatro colunas (Na fila, Em separação, Em conferência,
 * Separado) e chama o pedido com som e voz quando ele fica pronto. Ver lib/painel-cliente.ts.
 */
import { use, useEffect, useRef, useState } from 'react'
import { useChamadaPainel } from '@/hooks/use-chamada-painel'
import { ROTULO_SITUACAO_PAINEL, pedidosAChamar, type PedidoPainel, type SituacaoPainel } from '@/lib/painel-cliente'

const INTERVALO_MS = 4000
/** Cartões que cabem por coluna numa TV Full HD; o resto vira "+ N pedidos". */
const MAXIMO_POR_COLUNA = 6
const MAXIMO_SEPARADOS = 10

type Resposta = { loja: string; agora: string; pedidos: PedidoPainel[] }

const COLUNAS: { situacao: Exclude<SituacaoPainel, 'separado'>; faixa: string }[] = [
  { situacao: 'na_fila', faixa: 'bg-slate-500' },
  { situacao: 'em_separacao', faixa: 'bg-sky-500' },
  { situacao: 'em_conferencia', faixa: 'bg-amber-500' },
]

const hora = (d: Date, comSegundos = false) =>
  d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', ...(comSegundos ? { second: '2-digit' } : {}) })

function Cartao({ p, pronto = false }: { p: PedidoPainel; pronto?: boolean }) {
  return (
    <li
      className={`rounded-[1vh] px-[1.2vw] py-[1vh] ${pronto ? 'bg-emerald-600 text-white' : 'bg-slate-800 text-slate-50'}`}
      data-pedido={p.numero}
      data-situacao={p.situacao}
    >
      <p className="text-[4.4vh] font-bold leading-none tabular-nums">
        <span className="mr-[0.4vw] text-[2.2vh] font-semibold opacity-80">nº</span>
        {p.numero}
        {p.parte ? <span className="ml-[0.6vw] text-[2vh] font-medium opacity-80">{p.parte}</span> : null}
      </p>
      <p className="mt-[0.6vh] truncate text-[2.6vh] leading-tight opacity-95">{p.cliente || 'Cliente'}</p>
    </li>
  )
}

function Sobra({ quantidade }: { quantidade: number }) {
  if (quantidade <= 0) return null
  return (
    <p className="px-[0.4vw] text-[2.2vh] text-slate-300">
      + {quantidade} pedido{quantidade > 1 ? 's' : ''}
    </p>
  )
}

export default function PaginaPainelPedidos({ params }: { params: Promise<{ token: string }> }) {
  const { token } = use(params)
  const [iniciado, setIniciado] = useState(false)
  const [dados, setDados] = useState<Resposta | null>(null)
  const [falha, setFalha] = useState('')
  const [linkInvalido, setLinkInvalido] = useState(false)
  const [atualizadoEm, setAtualizadoEm] = useState<Date | null>(null)
  const [relogio, setRelogio] = useState<Date | null>(null)
  const [semAudio, setSemAudio] = useState(false)
  const anteriores = useRef<PedidoPainel[] | null>(null)
  const { somLigado, ligarSom, desligarSom, chamando, chamar } = useChamadaPainel()

  useEffect(() => {
    setRelogio(new Date())
    const id = setInterval(() => setRelogio(new Date()), 1000)
    return () => clearInterval(id)
  }, [])

  useEffect(() => {
    if (!iniciado || linkInvalido) return
    let cancelado = false
    let buscando = false
    async function buscar() {
      // Rede lenta: não empilha consultas (a resposta atrasada não pode passar por cima da nova).
      if (buscando) return
      buscando = true
      try {
        const r = await fetch(`/api/painel-pedidos/${encodeURIComponent(token)}`, { cache: 'no-store' })
        const corpo = await r.json().catch(() => ({}))
        if (cancelado) return
        if (r.status === 404) {
          setLinkInvalido(true)
          setFalha(typeof corpo.mensagem === 'string' ? corpo.mensagem : 'Link do painel inválido.')
          return
        }
        if (!r.ok) throw new Error('falha')
        const resposta = corpo as Resposta
        chamar(pedidosAChamar(anteriores.current, resposta.pedidos))
        anteriores.current = resposta.pedidos
        setDados(resposta)
        setAtualizadoEm(new Date())
        setFalha('')
      } catch {
        if (!cancelado) setFalha('Sem conexão com o sistema. Tentando de novo…')
      } finally {
        buscando = false
      }
    }
    void buscar()
    const id = setInterval(() => void buscar(), INTERVALO_MS)
    return () => {
      cancelado = true
      clearInterval(id)
    }
  }, [iniciado, linkInvalido, token, chamar])

  // Mantém a tela da TV acesa enquanto o painel está aberto (onde o navegador permite).
  useEffect(() => {
    if (!iniciado) return
    type Trava = { release: () => Promise<void> }
    const nav = navigator as Navigator & { wakeLock?: { request: (tipo: 'screen') => Promise<Trava> } }
    let trava: Trava | null = null
    const pedir = () => {
      if (document.visibilityState !== 'visible') return
      nav.wakeLock
        ?.request('screen')
        .then((t) => {
          trava = t
        })
        .catch(() => undefined)
    }
    pedir()
    document.addEventListener('visibilitychange', pedir)
    return () => {
      document.removeEventListener('visibilitychange', pedir)
      void trava?.release().catch(() => undefined)
    }
  }, [iniciado])

  function iniciar(comSom: boolean) {
    if (comSom) setSemAudio(!ligarSom())
    document.documentElement.requestFullscreen?.().catch(() => undefined)
    setIniciado(true)
  }

  if (!iniciado) {
    return (
      <main className="flex min-h-screen flex-col items-center justify-center gap-8 bg-slate-950 p-8 text-center text-slate-50">
        <h1 className="text-4xl font-bold sm:text-5xl">Painel de pedidos</h1>
        <p className="max-w-2xl text-xl text-slate-300">
          Esta tela mostra ao cliente o andamento do pedido e chama com som quando ele fica pronto. Para o som funcionar, o navegador exige um toque: escolha abaixo.
        </p>
        <div className="flex flex-wrap items-center justify-center gap-4">
          <button
            type="button"
            id="painel-iniciar-com-som"
            autoFocus
            onClick={() => iniciar(true)}
            className="min-h-16 rounded-xl bg-emerald-600 px-10 max-sm:py-3 text-2xl font-bold text-white hover:bg-emerald-500 focus:outline-none focus:ring-4 focus:ring-emerald-300"
          >
            Iniciar painel com som
          </button>
          <button
            type="button"
            id="painel-iniciar-sem-som"
            onClick={() => iniciar(false)}
            className="min-h-16 rounded-xl border border-slate-500 px-8 text-xl font-semibold text-slate-100 hover:bg-slate-800 focus:outline-none focus:ring-4 focus:ring-slate-400"
          >
            Iniciar sem som
          </button>
        </div>
      </main>
    )
  }

  const pedidos = dados?.pedidos ?? []
  const separados = pedidos
    .filter((p) => p.situacao === 'separado')
    .sort((a, b) => String(b.chamadoEm ?? b.separadoEm ?? '').localeCompare(String(a.chamadoEm ?? a.separadoEm ?? '')))

  return (
    <main className="flex h-screen flex-col overflow-hidden bg-slate-950 text-slate-50">
      <header className="flex items-center justify-between gap-[2vw] border-b border-slate-800 px-[2vw] py-[1.6vh]">
        <p className="min-w-0 truncate text-[3vh] font-semibold text-slate-300">{dados?.loja || 'Painel de pedidos'}</p>
        <h1 className="shrink-0 text-[3.6vh] font-bold">Acompanhe o seu pedido</h1>
        <p className="shrink-0 text-[3.6vh] font-bold tabular-nums" aria-label="Hora atual">
          {relogio ? hora(relogio) : ''}
        </p>
      </header>

      {linkInvalido ? (
        <div className="flex flex-1 items-center justify-center p-[4vw]">
          <p role="alert" className="max-w-[70vw] text-center text-[4vh] font-semibold text-red-300">
            {falha}
          </p>
        </div>
      ) : (
        <div className="grid min-h-0 flex-1 grid-cols-[1fr_1fr_1fr_1.7fr] gap-[1vw] p-[1vw]">
          {COLUNAS.map(({ situacao, faixa }) => {
            const lista = pedidos.filter((p) => p.situacao === situacao)
            return (
              <section key={situacao} aria-labelledby={`coluna-${situacao}`} className="flex min-h-0 flex-col overflow-hidden rounded-[1.2vh] bg-slate-900">
                <h2 id={`coluna-${situacao}`} className={`${faixa} px-[1vw] py-[1.2vh] text-[3vh] font-bold text-white`}>
                  {ROTULO_SITUACAO_PAINEL[situacao]}
                  <span className="ml-[0.6vw] text-[2.2vh] font-semibold opacity-90">({lista.length})</span>
                </h2>
                <ul className="flex min-h-0 flex-1 flex-col gap-[1vh] overflow-hidden p-[0.8vw]">
                  {lista.slice(0, MAXIMO_POR_COLUNA).map((p) => (
                    <Cartao key={p.chave} p={p} />
                  ))}
                  {dados && lista.length === 0 ? <li className="px-[0.4vw] text-[2.2vh] text-slate-500">Nenhum pedido</li> : null}
                </ul>
                <Sobra quantidade={lista.length - MAXIMO_POR_COLUNA} />
              </section>
            )
          })}

          <section aria-labelledby="coluna-separado" className="flex min-h-0 flex-col overflow-hidden rounded-[1.2vh] bg-slate-900 ring-2 ring-emerald-500">
            <h2 id="coluna-separado" className="bg-emerald-600 px-[1vw] py-[1.2vh] text-[3vh] font-bold text-white">
              {ROTULO_SITUACAO_PAINEL.separado} — retire no balcão
              <span className="ml-[0.6vw] text-[2.2vh] font-semibold opacity-90">({separados.length})</span>
            </h2>
            <ul className="grid min-h-0 flex-1 auto-rows-min grid-cols-2 gap-[1vh] overflow-hidden p-[0.8vw]">
              {separados.slice(0, MAXIMO_SEPARADOS).map((p) => (
                <Cartao key={p.chave} p={p} pronto />
              ))}
              {dados && separados.length === 0 ? <li className="col-span-2 px-[0.4vw] text-[2.2vh] text-slate-500">Nenhum pedido pronto no momento</li> : null}
            </ul>
            <Sobra quantidade={separados.length - MAXIMO_SEPARADOS} />
          </section>
        </div>
      )}

      <footer className="flex items-center justify-between gap-[2vw] border-t border-slate-800 px-[2vw] py-[1vh] text-[2vh] text-slate-400">
        <p role="status" className={falha && !linkInvalido ? 'font-semibold text-amber-300' : ''}>
          {falha && !linkInvalido ? falha : !dados && !linkInvalido ? 'Carregando pedidos…' : atualizadoEm ? `Atualizado às ${hora(atualizadoEm, true)}` : ''}
        </p>
        <div className="flex items-center gap-[1vw]">
          <span>{somLigado ? 'Som ligado' : semAudio ? 'Esta TV não tem som no navegador' : 'Som desligado'}</span>
          <button
            type="button"
            id="painel-som"
            onClick={() => (somLigado ? desligarSom() : setSemAudio(!ligarSom()))}
            className="rounded-md border border-slate-600 px-[1vw] py-[0.4vh] text-slate-200 hover:bg-slate-800 focus:outline-none focus:ring-2 focus:ring-slate-400"
          >
            {somLigado ? 'Desligar som' : 'Ligar som'}
          </button>
        </div>
      </footer>

      {chamando ? (
        <div role="alert" aria-live="assertive" id="painel-chamada" className="fixed inset-0 z-50 flex flex-col items-center justify-center gap-[3vh] bg-emerald-600 p-[4vw] text-center text-white">
          <p className="text-[7vh] font-bold uppercase tracking-wide">Pedido pronto</p>
          <p className="text-[26vh] font-black leading-none tabular-nums">{chamando.numero}</p>
          {chamando.cliente ? <p className="max-w-[90vw] truncate text-[9vh] font-bold">{chamando.cliente}</p> : null}
          <p className="text-[6vh] font-semibold">Retire no balcão</p>
        </div>
      ) : null}
    </main>
  )
}
