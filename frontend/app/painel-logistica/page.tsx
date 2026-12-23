'use client'

/**
 * Logística › Painel › Agora: quanto há em cada etapa, o que o sistema não consegue resolver
 * sozinho e o que cada pessoa está fazendo. O trabalho anda sem esta tela aberta.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { ProtegerRota } from '@/components/compartilhado/proteger-rota'
import { useSessaoDoUsuario } from '@/components/compartilhado/sessao-do-usuario'
import { DecisoesDaSeparacao } from '@/components/logistica/decisoes-da-separacao'
import { Button } from '@/components/ui/button'
import { classesCampo } from '@/components/ui/classes-campo'
import { TituloPagina } from '@/components/ui/titulo-pagina'
import { abaDoEndereco } from '@/lib/areas-logistica'
import { extrairMensagemApi } from '@/lib/extrair-mensagem-api'
import type { ExcecaoDoPainel, PessoaNoPainel, painelDaLogistica } from '@/lib/servidor/painel-logistica'
import { cn } from '@/lib/utils'
import { clienteHttp } from '@/services/api'

type Painel = ReturnType<typeof painelDaLogistica>

const SITUACAO: Record<PessoaNoPainel['situacao'], { rotulo: string; cor: string }> = {
  trabalhando: { rotulo: 'Trabalhando', cor: 'border-sky-600 text-sky-800 dark:text-sky-400' },
  chamado: { rotulo: 'Sendo chamado', cor: 'border-amber-600 text-amber-800 dark:text-amber-400' },
  livre: { rotulo: 'Livre', cor: 'border-emerald-600 text-emerald-800 dark:text-emerald-400' },
  fora: { rotulo: 'Fora da chamada', cor: 'border-border text-muted-foreground' },
}

function Excecao({ x, ocupado, abre, escolher }: { x: ExcecaoDoPainel; ocupado: boolean; abre: (chave: string) => boolean; escolher: (x: ExcecaoDoPainel, caminho: string, pessoaId: string, nome: string) => void }) {
  const [pessoaId, setPessoaId] = useState('')
  const id = `escolher-pessoa-${x.id}`
  const aba = x.acao.tipo === 'abrir' && x.acao.href.startsWith('/') ? abaDoEndereco(x.acao.href) : null
  return (
    <li className="space-y-2 rounded-md border-2 border-amber-500/70 bg-card px-3 py-3 text-sm">
      <div>
        <p className="font-semibold">{x.titulo}</p>
        <p className="text-muted-foreground">{x.detalhe}</p>
      </div>
      {x.acao.tipo === 'abrir' && aba && !aba.chaves.some(abre) ? (
        <p>Peça a quem tem a tela {aba.rotulo} no cargo.</p>
      ) : x.acao.tipo === 'abrir' ? (
        <Button asChild size="sm" className="min-h-10">
          <Link href={x.acao.href}>{x.acao.rotulo}</Link>
        </Button>
      ) : x.acao.candidatos.length ? (
        <div className="flex flex-wrap items-end gap-2">
          <div className="min-w-0 flex-1 space-y-1">
            <label htmlFor={id} className="block font-medium">
              Quem faz
            </label>
            <select id={id} name={id} className={classesCampo} value={pessoaId} onChange={(e) => setPessoaId(e.target.value)}>
              <option value="">Escolha…</option>
              {x.acao.candidatos.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.nome}
                  {c.online ? '' : ' (sem o sistema aberto)'}
                </option>
              ))}
            </select>
          </div>
          <Button
            type="button"
            className="min-h-10"
            disabled={ocupado || !pessoaId}
            onClick={() => {
              if (x.acao.tipo === 'escolher') escolher(x, x.acao.caminho, pessoaId, x.acao.candidatos.find((c) => c.id === pessoaId)?.nome ?? '')
            }}
          >
            Escolher pessoa
          </Button>
        </div>
      ) : (
        <p className="font-medium text-destructive">Ninguém tem a função e a tela deste trabalho no cargo. Ajuste em Pessoas › Cargos.</p>
      )}
    </li>
  )
}

function Conteudo() {
  const { perfil } = useSessaoDoUsuario()
  const [dados, setDados] = useState<Painel | null>(null)
  const [erroCarga, setErroCarga] = useState('')
  const [erroAcao, setErro] = useState('')
  const erro = erroAcao || erroCarga
  const [mensagem, setMensagem] = useState('')
  const [ocupado, setOcupado] = useState(false)
  const rolou = useRef(false)

  const carregar = useCallback(async () => {
    try {
      const { data } = await clienteHttp.get<Painel>('/painel-logistica')
      setDados(data)
      setErroCarga('')
    } catch (e) {
      setErroCarga(extrairMensagemApi(e, 'Não foi possível carregar o painel.'))
    }
  }, [])

  useEffect(() => {
    void carregar()
    const t = setInterval(() => void carregar(), 15_000)
    return () => clearInterval(t)
  }, [carregar])

  // Chegou por um aviso (#faltas): a parte só existe depois que os dados carregam.
  useEffect(() => {
    if (rolou.current || !dados || !window.location.hash) return
    rolou.current = true
    const alvo = window.location.hash.slice(1)
    const t = setTimeout(() => document.getElementById(alvo)?.scrollIntoView(), 600)
    return () => clearTimeout(t)
  }, [dados])

  async function escolher(_: ExcecaoDoPainel, caminho: string, pessoaId: string, nome: string) {
    setOcupado(true)
    setErro('')
    setMensagem('')
    try {
      await clienteHttp.post(caminho, { pessoaId, motivo: 'Escolha do supervisor: ninguém tinha aceitado.' })
      setMensagem(`${nome} está sendo chamado(a) agora.`)
      await carregar()
    } catch (e) {
      setErro(extrairMensagemApi(e, 'Não foi possível chamar a pessoa.'))
    } finally {
      setOcupado(false)
    }
  }

  const abre = (chave: string) => !!perfil && (perfil.ehAdmin || perfil.paginasPermitidas.some((p) => p.chave === chave))

  return (
    <div className="min-w-0 space-y-5">
      <TituloPagina subtitulo="O sistema chama cada pessoa para o trabalho. Aqui aparece só o que precisa de você.">Painel da logística</TituloPagina>
      {erro ? (
        <p role="alert" className="text-sm text-destructive">
          {erro}
        </p>
      ) : null}
      {mensagem ? (
        <p role="status" className="rounded-md border-2 border-emerald-600 bg-emerald-600/10 px-3 py-2 text-sm font-medium">
          {mensagem}
        </p>
      ) : null}
      {!dados && !erro ? <p className="text-sm text-muted-foreground">Carregando…</p> : null}
      {dados ? (
        <>
          <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5" aria-label="Quanto há em cada etapa">
            {dados.passos.map((p) => {
              const conteudo = (
                <>
                  <span className="block text-sm text-muted-foreground">{p.rotulo}</span>
                  <span className="block text-2xl font-bold tabular-nums">{p.quantidade}</span>
                </>
              )
              return (
                <li key={p.id}>
                  {abre(p.chave) ? (
                    <Link href={p.href} className="block h-full rounded-lg border-2 border-border bg-card p-3 hover:border-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                      {conteudo}
                    </Link>
                  ) : (
                    <div className="h-full rounded-lg border-2 border-border bg-card p-3">{conteudo}</div>
                  )}
                </li>
              )
            })}
          </ul>

          <div className="grid items-start gap-5 lg:grid-cols-2">
            <section aria-labelledby="titulo-precisa" className="min-w-0 space-y-2">
              <h2 id="titulo-precisa" className="font-semibold">
                O sistema precisa de você ({dados.excecoes.length})
              </h2>
              {dados.excecoes.length ? (
                <ul className="space-y-2">
                  {dados.excecoes.map((x) => (
                    <Excecao key={x.id} x={x} ocupado={ocupado} abre={abre} escolher={(...a) => void escolher(...a)} />
                  ))}
                </ul>
              ) : (
                <p className="rounded-md border border-border bg-card px-3 py-4 text-sm text-muted-foreground">Nada parado. O sistema está distribuindo o trabalho sozinho.</p>
              )}
            </section>

            <section aria-labelledby="titulo-equipe" className="min-w-0 space-y-2">
              <h2 id="titulo-equipe" className="font-semibold">
                Equipe agora ({dados.equipe.length})
              </h2>
              {dados.equipe.length ? (
                <ul className="divide-y divide-border rounded-md border border-border bg-card">
                  {dados.equipe.map((p) => (
                    <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm">
                      <div className="min-w-0">
                        <p className="font-medium">{p.nome}</p>
                        <p className="text-muted-foreground">{p.fazendo}</p>
                      </div>
                      <span className={cn('rounded-md border-2 px-2 py-0.5 text-xs font-medium', SITUACAO[p.situacao].cor)}>{SITUACAO[p.situacao].rotulo}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="rounded-md border border-border bg-card px-3 py-4 text-sm text-muted-foreground">Ninguém tem função da logística no cargo. Marque em Pessoas › Cargos.</p>
              )}
            </section>
          </div>
          <DecisoesDaSeparacao aoMudar={() => void carregar()} />
        </>
      ) : null}
    </div>
  )
}

export default function PaginaPainelLogistica() {
  return (
    <ProtegerRota chaveDaPagina="indicadores-separacao">
      <Conteudo />
    </ProtegerRota>
  )
}
