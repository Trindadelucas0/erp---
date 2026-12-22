'use client'

/**
 * Separação › Indicadores, em abas:
 *  - Agora (supervisor): alertas, missões em andamento (devolver à fila, passar para outra
 *    pessoa), faltas e conferências aguardando decisão;
 *  - Desempenho: valor separado por hora, produção, prazo e qualidade da equipe e por operador;
 *  - Coletores (supervisor) e Metas e regras (supervisor).
 * Quem não é supervisor vê só o próprio desempenho.
 */
import { ColetoresDaEquipe } from '@/components/logistica/coletores-da-equipe'
import { FormEvent, Fragment, useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { ProtegerRota } from '@/components/compartilhado/proteger-rota'
import { BadgeStatus } from '@/components/ui/badge-status'
import { Button } from '@/components/ui/button'
import { classesCampo } from '@/components/ui/classes-campo'
import { clienteHttp } from '@/services/api'
import { extrairMensagemApi } from '@/lib/extrair-mensagem-api'
import { hojeLocal } from '@/lib/logistica'
import {
  CAMPOS_NUMERICOS_METAS,
  CUSTO_HORA_MAX,
  ROTULO_STATUS_CONFERENCIA,
  ROTULO_STATUS_MISSAO,
  formatarDuracao,
  formatarQtd,
  type FaltaMissao,
  type IndicadoresSeparacao,
  type MetasSeparacao,
  type StatusConferencia,
  type StatusMissao,
} from '@/lib/missoes-separacao'
import type { ConferenciaTela, MissaoTela } from '@/lib/servidor/missoes-separacao'
import { ROTULO_STATUS, type StatusRequisicao } from '@/lib/requisicoes-wms'
import { cn } from '@/lib/utils'
import { lerNumeroBr, numeroIlegivel, numeroRecebido, textoDoNumero } from '@/lib/numero-brasileiro'

type Operador = IndicadoresSeparacao & {
  pessoaId: string
  nome: string
  ehOperador: boolean
  disponivel: boolean
  noTurno: boolean
  ultimoSinalSeg: number | null
  missaoAtual: { numero: number; status: StatusMissao } | null
}

type FaltaPainel = FaltaMissao & {
  missaoId: string
  missaoNumero: number
  pedidoNumero: string | number | null
  inventario: { numero: number; status: string } | null
}

type Resposta = {
  periodo: { de: string; ate: string }
  supervisor: boolean
  operadores: Operador[]
  equipe: IndicadoresSeparacao | null
  ativas: MissaoTela[]
  faltas: FaltaPainel[]
  conferencias: ConferenciaTela[]
  alertas: { tipo: string; texto: string }[]
  operadoresDaFuncao: { id: string; nome: string; ocupado: boolean }[]
  metas: MetasSeparacao
}

type FormMetas = { numeros: Record<string, string>; exigirConferencia: boolean; areas: string; custoHora: string }
type Aba = 'agora' | 'desempenho' | 'coletores' | 'metas'
type Atalho = 'hoje' | 'ontem' | '7dias' | 'mes'

const num = (v: number | null) => (v == null ? '—' : v.toLocaleString('pt-BR', { maximumFractionDigits: 1 }))
const pct = (v: number | null) => (v == null ? '—' : `${num(v)}%`)
const reais = (v: number | null | undefined) => (v == null ? '—' : v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }))
const reaisPorHora = (v: number | null | undefined) => (v == null ? '—' : `${reais(v)}/h`)

const VARIANTE_MISSAO: Partial<Record<StatusMissao, 'info' | 'pendente' | 'inativo'>> = { em_execucao: 'info', pausada: 'pendente', convocada: 'pendente' }

function desde(iso: string | null | undefined, agora: number) {
  if (!iso) return '—'
  const min = Math.max(0, Math.floor((agora - new Date(iso).getTime()) / 60_000))
  return min < 60 ? `${min} min` : `${Math.floor(min / 60)} h ${min % 60} min`
}

/** Datas de cada atalho de período (datas locais). */
function periodoDoAtalho(atalho: Atalho): { de: string; ate: string } {
  const hoje = new Date()
  const dia = (deslocamento: number) => hojeLocal(new Date(hoje.getFullYear(), hoje.getMonth(), hoje.getDate() + deslocamento))
  if (atalho === 'ontem') return { de: dia(-1), ate: dia(-1) }
  if (atalho === '7dias') return { de: dia(-6), ate: dia(0) }
  if (atalho === 'mes') return { de: hojeLocal(new Date(hoje.getFullYear(), hoje.getMonth(), 1)), ate: dia(0) }
  return { de: dia(0), ate: dia(0) }
}

const ATALHOS: { chave: Atalho; rotulo: string }[] = [
  { chave: 'hoje', rotulo: 'Hoje' },
  { chave: 'ontem', rotulo: 'Ontem' },
  { chave: '7dias', rotulo: '7 dias' },
  { chave: 'mes', rotulo: 'Este mês' },
]

function Cartao({ rotulo, valor, ajuda, destaque }: { rotulo: string; valor: string; ajuda?: string; destaque?: boolean }) {
  return (
    <div className={cn('rounded-md border p-3', destaque ? 'border-2 border-primary bg-primary/5' : 'border-border bg-muted/30')}>
      <p className="text-xs text-muted-foreground">{rotulo}</p>
      <p className="text-xl font-semibold tabular-nums">{valor}</p>
      {ajuda ? <p className="text-xs text-muted-foreground">{ajuda}</p> : null}
    </div>
  )
}

/** Grupo de números com rótulo e valor escritos (lista de definição). */
function Grupo({ titulo, linhas }: { titulo: string; linhas: [string, string][] }) {
  return (
    <div className="rounded-md border border-border p-3">
      <h3 className="mb-2 text-sm font-semibold">{titulo}</h3>
      <dl className="grid grid-cols-[1fr_auto] gap-x-3 gap-y-1 text-sm">
        {linhas.map(([rotulo, valor]) => (
          <Fragment key={rotulo}>
            <dt className="text-muted-foreground">{rotulo}</dt>
            <dd className="text-right font-medium tabular-nums">{valor}</dd>
          </Fragment>
        ))}
      </dl>
    </div>
  )
}

function metasParaForm(m: MetasSeparacao): FormMetas {
  return {
    numeros: Object.fromEntries(CAMPOS_NUMERICOS_METAS.map(({ campo }) => [campo, textoDoNumero(m[campo])])),
    exigirConferencia: !!m.exigirConferencia,
    areas: (m.areasExpedicao ?? []).join(', '),
    custoHora: m.custoHoraSeparacao ? textoDoNumero(m.custoHoraSeparacao) : '',
  }
}

function ConteudoIndicadores() {
  const hoje = hojeLocal()
  const [de, setDe] = useState(hoje)
  const [ate, setAte] = useState(hoje)
  const [abaEscolhida, setAbaEscolhida] = useState<Aba | null>(null)
  const [dados, setDados] = useState<Resposta | null>(null)
  const [erro, setErro] = useState('')
  const [metas, setMetas] = useState<FormMetas | null>(null)
  const [avisoMetas, setAvisoMetas] = useState<{ tipo: 'ok' | 'erro'; texto: string } | null>(null)
  const [aviso, setAviso] = useState<{ tipo: 'ok' | 'erro'; texto: string } | null>(null)
  const [salvando, setSalvando] = useState(false)
  const [ocupado, setOcupado] = useState(false)
  // Ação do supervisor aberta numa missão (devolver ou passar), com motivo e pessoa.
  const [acaoAberta, setAcaoAberta] = useState<{ missaoId: string; tipo: 'devolver' | 'passar' } | null>(null)
  const [motivo, setMotivo] = useState('')
  const [pessoaId, setPessoaId] = useState('')
  const [motivosConferencia, setMotivosConferencia] = useState<Record<string, string>>({})
  const [detalheAberto, setDetalheAberto] = useState<string | null>(null)
  const [agora, setAgora] = useState(() => Date.now())

  const carregar = useCallback(async () => {
    try {
      const { data } = await clienteHttp.get<Resposta>('/missoes-separacao/indicadores', { params: { de, ate } })
      setDados(data)
      setErro('')
      setAgora(Date.now())
      setMetas((m) => m ?? metasParaForm(data.metas))
    } catch (e) {
      setErro(extrairMensagemApi(e, 'Não foi possível carregar os indicadores.'))
    }
  }, [de, ate])

  useEffect(() => {
    void carregar()
    // Missões em andamento: atualiza o painel a cada 15 s.
    const t = setInterval(() => void carregar(), 15_000)
    return () => clearInterval(t)
  }, [carregar])

  async function supervisor(missaoId: string, acao: string, corpo: Record<string, unknown>, ok: string) {
    setOcupado(true)
    setAviso(null)
    try {
      await clienteHttp.post(`/missoes-separacao/${missaoId}/${acao}`, corpo)
      setAviso({ tipo: 'ok', texto: ok })
      setAcaoAberta(null)
      setMotivo('')
      setPessoaId('')
      await carregar()
    } catch (e) {
      setAviso({ tipo: 'erro', texto: extrairMensagemApi(e, 'Não foi possível concluir a ação.') })
    } finally {
      setOcupado(false)
    }
  }

  async function salvarMetas(e: FormEvent) {
    e.preventDefault()
    if (!metas) return
    if (numeroIlegivel(metas.custoHora)) {
      setAvisoMetas({ tipo: 'erro', texto: 'Custo da hora: use só números (ex.: 14,50).' })
      return
    }
    setSalvando(true)
    setAvisoMetas(null)
    try {
      const corpo: Record<string, unknown> = Object.fromEntries(
        CAMPOS_NUMERICOS_METAS.map(({ campo }) => [campo, numeroRecebido(metas.numeros[campo] || '0')])
      )
      corpo.exigirConferencia = metas.exigirConferencia
      corpo.areasExpedicao = metas.areas
      corpo.custoHoraSeparacao = lerNumeroBr(metas.custoHora) ?? 0
      const { data } = await clienteHttp.put<{ metas: MetasSeparacao }>('/missoes-separacao/metas', corpo)
      setMetas(metasParaForm(data.metas))
      setAvisoMetas({ tipo: 'ok', texto: 'Metas salvas. Valem para as próximas missões.' })
      void carregar()
    } catch (falha) {
      setAvisoMetas({ tipo: 'erro', texto: extrairMensagemApi(falha, 'Não foi possível salvar as metas.') })
    } finally {
      setSalvando(false)
    }
  }

  const equipe = dados?.equipe
  const ehSupervisor = !!dados?.supervisor
  const numero = (campo: keyof MetasSeparacao) => lerNumeroBr(metas?.numeros[campo]) ?? 0
  const divergentes = dados?.conferencias.filter((c) => c.status === 'divergente').length ?? 0
  const paraDecidir = (dados?.faltas.length ?? 0) + divergentes
  const abas: { chave: Aba; rotulo: string }[] = ehSupervisor
    ? [
        { chave: 'agora', rotulo: 'Agora' },
        { chave: 'desempenho', rotulo: 'Desempenho' },
        { chave: 'coletores', rotulo: 'Coletores' },
        { chave: 'metas', rotulo: 'Metas e regras' },
      ]
    : []
  const aba: Aba = ehSupervisor ? (abaEscolhida ?? 'agora') : 'desempenho'
  const atalhoAtivo = ATALHOS.find(({ chave }) => {
    const p = periodoDoAtalho(chave)
    return p.de === de && p.ate === ate
  })?.chave
  // Só um operador na lista e sem número da equipe: a pessoa está vendo o próprio desempenho.
  const resumo: IndicadoresSeparacao | null = equipe ?? (dados?.operadores.length === 1 ? dados.operadores[0] : null)

  return (
    <div className="mx-auto w-full max-w-6xl space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-lg font-bold">Indicadores da separação</h1>
          <p className="text-sm text-muted-foreground">
            {ehSupervisor ? 'O que pede decisão agora, o desempenho da equipe e as metas da separação.' : 'Seu desempenho na separação no período escolhido.'}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" name="atualizar-indicadores" onClick={() => void carregar()}>
            Atualizar
          </Button>
          <Button asChild variant="outline">
            <Link href="/separacao/missao">Minha missão</Link>
          </Button>
        </div>
      </div>

      {abas.length ? (
        <div role="tablist" aria-label="Partes dos indicadores da separação" className="flex gap-1 overflow-x-auto overflow-y-hidden border-b border-border max-sm:flex-wrap">
          {abas.map((a) => (
            <button
              key={a.chave}
              type="button"
              role="tab"
              id={`aba-indicadores-${a.chave}`}
              name={`aba-indicadores-${a.chave}`}
              aria-selected={aba === a.chave}
              aria-controls={`painel-indicadores-${a.chave}`}
              onClick={() => setAbaEscolhida(a.chave)}
              className={cn(
                'min-h-11 whitespace-nowrap border-b-2 px-4 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-primary/30',
                aba === a.chave ? 'border-primary font-semibold text-foreground' : 'border-transparent text-muted-foreground hover:text-foreground'
              )}
            >
              {a.rotulo}
              {a.chave === 'agora' && paraDecidir > 0 ? <span className="ml-1 text-xs font-normal text-destructive">({paraDecidir} para decidir)</span> : null}
            </button>
          ))}
        </div>
      ) : null}

      {erro ? (
        <p className="text-sm text-destructive" role="alert">
          {erro}
        </p>
      ) : null}
      {!dados && !erro ? <p className="text-sm text-muted-foreground">Carregando…</p> : null}
      {aviso ? (
        <p
          role={aviso.tipo === 'erro' ? 'alert' : 'status'}
          className={cn(
            'rounded-lg border-2 px-3 py-2 text-sm font-medium',
            aviso.tipo === 'erro' ? 'border-destructive bg-destructive/10' : 'border-emerald-600 bg-emerald-600/10'
          )}
        >
          {aviso.texto}
        </p>
      ) : null}

      {dados && ehSupervisor && aba === 'agora' ? (
        <div role="tabpanel" id="painel-indicadores-agora" aria-labelledby="aba-indicadores-agora" className="space-y-6">
          <section aria-labelledby="titulo-alertas" className="space-y-2">
            <h2 id="titulo-alertas" className="font-semibold">
              Alertas ({dados.alertas.length})
            </h2>
            {dados.alertas.length ? (
              <ul className="space-y-1">
                {dados.alertas.map((a, i) => (
                  <li key={`${a.tipo}-${i}`} className="rounded-md border-2 border-amber-500 bg-amber-500/10 px-3 py-2 text-sm font-medium">
                    Atenção: {a.texto}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-muted-foreground">Nenhum alerta agora.</p>
            )}
          </section>

          <section aria-labelledby="titulo-faltas" className="space-y-2">
            <h2 id="titulo-faltas" className="font-semibold">
              Faltas aguardando decisão ({dados.faltas.length})
            </h2>
            {dados.faltas.length ? (
              <ul className="space-y-2">
                {dados.faltas.map((f) => (
                  <li key={f.requisicaoId} className="space-y-2 rounded-md border-2 border-destructive/60 bg-card px-3 py-2 text-sm">
                    <p>
                      <strong>{f.produtoNome}</strong> · pedido nº {f.pedidoNumero ?? '—'} · missão nº {f.missaoNumero} · endereço{' '}
                      {f.endereco ?? '—'}
                    </p>
                    <p>
                      Pedido {formatarQtd(f.pedida)}, separado {formatarQtd(f.separada)}, faltou {formatarQtd(f.pedida - f.separada)} — “{f.motivo}”
                      ({f.pessoaNome}).
                      {f.inventario
                        ? ` Contagem do endereço: REQ ${f.inventario.numero}, ${ROTULO_STATUS[f.inventario.status as StatusRequisicao] ?? f.inventario.status}.`
                        : ''}
                    </p>
                    <div className="flex flex-wrap gap-2">
                      <Button
                        type="button"
                        size="sm"
                        disabled={ocupado}
                        onClick={() =>
                          void supervisor(f.missaoId, 'resolver-falta', { requisicaoId: f.requisicaoId, tipo: 'separar_de_novo' }, 'O faltante foi para uma nova separação (de outro endereço, se houver saldo).')
                        }
                      >
                        Separar de novo
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={ocupado}
                        onClick={() =>
                          void supervisor(f.missaoId, 'resolver-falta', { requisicaoId: f.requisicaoId, tipo: 'liberar_com_separado' }, 'Pedido liberado com o que foi separado.')
                        }
                      >
                        Liberar com o separado
                      </Button>
                    </div>
                    <p className="text-xs text-muted-foreground">
                      “Liberar com o separado” só é aceito depois de registrar a devolução do que faltou na venda.
                    </p>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-muted-foreground">Nenhuma falta pendente.</p>
            )}
          </section>

          <section aria-labelledby="titulo-conferencias" className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 id="titulo-conferencias" className="font-semibold">
                Conferências abertas ({dados.conferencias.length})
              </h2>
              <Button asChild variant="outline" size="sm">
                <Link href="/separacao/conferencia">Abrir tela de conferência</Link>
              </Button>
            </div>
            {dados.conferencias.length ? (
              <ul className="space-y-2">
                {dados.conferencias.map((c) => {
                  const idMotivo = `motivo-conferencia-${c.numero}`
                  return (
                    <li key={c.id} className="space-y-2 rounded-md border-2 border-border bg-card px-3 py-2 text-sm">
                      <p>
                        <strong>Missão nº {c.numero}</strong> · {c.pedidos.map((p) => `pedido nº ${p.numero ?? '—'}`).join(', ')} · separado por{' '}
                        {c.separadorNome ?? '—'} · {ROTULO_STATUS_CONFERENCIA[c.status as StatusConferencia] ?? c.status}
                        {c.conferenteNome ? ` · conferente ${c.conferenteNome}` : ''}
                      </p>
                      {c.status === 'divergente' ? (
                        <>
                          <p className="text-destructive">
                            Diferenças:{' '}
                            {c.divergencias.map((d) => `${d.produtoNome}: separado ${formatarQtd(d.separado)}, conferido ${formatarQtd(d.conferido)}`).join('; ')}.
                          </p>
                          <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
                            <div className="flex-1 space-y-1">
                              <label htmlFor={idMotivo} className="block text-sm font-medium">
                                Motivo para liberar com divergência
                              </label>
                              <input
                                id={idMotivo}
                                name={idMotivo}
                                className={classesCampo}
                                value={motivosConferencia[c.id] ?? ''}
                                onChange={(e) => setMotivosConferencia((x) => ({ ...x, [c.id]: e.target.value }))}
                              />
                            </div>
                            <Button
                              type="button"
                              variant="outline"
                              className="h-10"
                              disabled={ocupado || !(motivosConferencia[c.id] ?? '').trim()}
                              onClick={() =>
                                void supervisor(c.id, 'liberar-conferencia', { motivo: motivosConferencia[c.id] }, `Missão nº ${c.numero} liberada com divergência.`)
                              }
                            >
                              Liberar com divergência
                            </Button>
                          </div>
                        </>
                      ) : null}
                    </li>
                  )
                })}
              </ul>
            ) : (
              <p className="text-sm text-muted-foreground">
                {dados.metas.exigirConferencia ? 'Nenhuma conferência aberta.' : 'Conferência desligada (aba Metas e regras).'}
              </p>
            )}
          </section>

          <section aria-labelledby="titulo-ativas" className="space-y-2">
            <h2 id="titulo-ativas" className="font-semibold">
              Missões em andamento e na fila ({dados.ativas.length})
            </h2>
            <div className="overflow-x-auto rounded-md border border-border bg-card">
              <table className="w-full min-w-[60rem] text-sm">
                <thead>
                  <tr className="border-b border-border bg-muted/50 text-left">
                    <th className="px-3 py-2 font-medium">Missão</th>
                    <th className="px-3 py-2 font-medium">Pedido(s)</th>
                    <th className="px-3 py-2 font-medium">Prioridade</th>
                    <th className="px-3 py-2 font-medium">Situação</th>
                    <th className="px-3 py-2 font-medium">Operador</th>
                    <th className="px-3 py-2 font-medium">Itens</th>
                    <th className="px-3 py-2 font-medium">Tempo / meta</th>
                    <th className="px-3 py-2 font-medium">Ações</th>
                  </tr>
                </thead>
                <tbody>
                  {dados.ativas.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="px-3 py-6 text-center text-muted-foreground">
                        Nenhuma missão aberta.
                      </td>
                    </tr>
                  ) : (
                    dados.ativas.flatMap((m) => {
                      const atrasada = m.tempoLiquidoSeg != null && m.tempoLiquidoSeg > m.metaSeg
                      const comOperador = ['convocada', 'em_execucao', 'pausada'].includes(m.status)
                      const aberta = acaoAberta?.missaoId === m.id ? acaoAberta.tipo : null
                      const linhas = [
                        <tr key={m.id} className="border-b border-border align-top last:border-0">
                          <td className="px-3 py-2 font-medium">nº {m.numero}</td>
                          <td className="px-3 py-2">
                            {m.pedidos.map((p) => (
                              <span key={String(p.id)} className="block">
                                {m.pedidos.length > 1 ? `${p.letra}: ` : ''}nº {p.numero ?? '—'}
                                <span className="text-xs text-muted-foreground"> · {p.clienteNome}</span>
                              </span>
                            ))}
                          </td>
                          <td className="px-3 py-2">
                            {m.prioridadeEfetiva}
                            {m.prioridadeEfetiva < m.prioridade ? <span className="block text-xs text-muted-foreground">subiu de {m.prioridade} (espera)</span> : null}
                          </td>
                          <td className="px-3 py-2">
                            <BadgeStatus variante={VARIANTE_MISSAO[m.status as StatusMissao] ?? 'inativo'}>{ROTULO_STATUS_MISSAO[m.status as StatusMissao]}</BadgeStatus>
                            {m.naFilaDesde ? <span className="block text-xs text-muted-foreground">na fila há {desde(m.naFilaDesde, agora)}</span> : null}
                            {m.itensEmFalta ? <span className="block text-xs text-destructive">{m.itensEmFalta} item(ns) em falta</span> : null}
                          </td>
                          <td className="px-3 py-2">
                            {m.responsavelNome ?? 'Aguardando alguém disponível'}
                            {m.semSinalSeg != null && m.semSinalSeg >= 60 ? (
                              <span className="block text-xs text-destructive">coletor sem sinal há {formatarDuracao(m.semSinalSeg)}</span>
                            ) : null}
                          </td>
                          <td className="px-3 py-2 tabular-nums">
                            {m.itensCompletos} de {m.totalItens}
                          </td>
                          <td className={cn('px-3 py-2 tabular-nums', atrasada && 'font-semibold text-destructive')}>
                            {formatarDuracao(m.tempoLiquidoSeg)} / {formatarDuracao(m.metaSeg)}
                            {atrasada ? <span className="block text-xs">Acima da meta</span> : null}
                          </td>
                          <td className="px-3 py-2">
                            <div className="flex flex-wrap gap-1">
                              {comOperador ? (
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="outline"
                                  name={`devolver-missao-${m.numero}`}
                                  aria-expanded={aberta === 'devolver'}
                                  onClick={() => setAcaoAberta(aberta === 'devolver' ? null : { missaoId: m.id, tipo: 'devolver' })}
                                >
                                  Devolver à fila
                                </Button>
                              ) : null}
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                name={`passar-missao-${m.numero}`}
                                aria-expanded={aberta === 'passar'}
                                onClick={() => setAcaoAberta(aberta === 'passar' ? null : { missaoId: m.id, tipo: 'passar' })}
                              >
                                Passar para…
                              </Button>
                            </div>
                          </td>
                        </tr>,
                      ]
                      if (aberta) {
                        const idMotivo = `motivo-${aberta}-${m.numero}`
                        const idPessoa = `pessoa-passar-${m.numero}`
                        linhas.push(
                          <tr key={`${m.id}-acao`} className="border-b border-border bg-muted/40">
                            <td colSpan={8} className="px-3 py-3">
                              <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
                                {aberta === 'passar' ? (
                                  <div className="space-y-1">
                                    <label htmlFor={idPessoa} className="block text-sm font-medium">
                                      Passar a missão nº {m.numero} para
                                    </label>
                                    <select id={idPessoa} name={idPessoa} className={classesCampo} value={pessoaId} onChange={(e) => setPessoaId(e.target.value)}>
                                      <option value="">Escolha…</option>
                                      {dados.operadoresDaFuncao
                                        .filter((p) => p.id !== m.responsavelId)
                                        .map((p) => (
                                          <option key={p.id} value={p.id} disabled={p.ocupado}>
                                            {p.nome}
                                            {p.ocupado ? ' (com outra missão)' : ''}
                                          </option>
                                        ))}
                                    </select>
                                  </div>
                                ) : null}
                                <div className="flex-1 space-y-1">
                                  <label htmlFor={idMotivo} className="block text-sm font-medium">
                                    Motivo {aberta === 'devolver' ? 'para devolver à fila' : 'da troca'}
                                  </label>
                                  <input
                                    id={idMotivo}
                                    name={idMotivo}
                                    className={classesCampo}
                                    placeholder="Ex.: saiu do turno, coletor quebrou"
                                    value={motivo}
                                    onChange={(e) => setMotivo(e.target.value)}
                                  />
                                </div>
                                <Button
                                  type="button"
                                  className="h-10"
                                  disabled={ocupado || !motivo.trim() || (aberta === 'passar' && !pessoaId)}
                                  onClick={() =>
                                    void supervisor(
                                      m.id,
                                      aberta,
                                      aberta === 'passar' ? { motivo, pessoaId } : { motivo },
                                      aberta === 'passar' ? `Missão nº ${m.numero} convocada para a pessoa escolhida.` : `Missão nº ${m.numero} voltou para a fila.`
                                    )
                                  }
                                >
                                  {aberta === 'passar' ? 'Confirmar troca' : 'Confirmar devolução'}
                                </Button>
                                <Button type="button" variant="outline" className="h-10" onClick={() => setAcaoAberta(null)}>
                                  Cancelar
                                </Button>
                              </div>
                              <p className="mt-1 text-xs text-muted-foreground">O que já foi bipado fica; o tempo de quem saiu é guardado.</p>
                            </td>
                          </tr>
                        )
                      }
                      return linhas
                    })
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      ) : null}

      {dados && aba === 'desempenho' ? (
        <div role={ehSupervisor ? 'tabpanel' : undefined} id="painel-indicadores-desempenho" aria-labelledby={ehSupervisor ? 'aba-indicadores-desempenho' : undefined} className="space-y-5">
          <div className="flex flex-wrap items-end gap-3">
            <div className="flex flex-wrap gap-1" role="group" aria-label="Período">
              {ATALHOS.map((a) => (
                <Button
                  key={a.chave}
                  type="button"
                  variant={atalhoAtivo === a.chave ? 'default' : 'outline'}
                  className="h-10"
                  name={`periodo-${a.chave}`}
                  aria-pressed={atalhoAtivo === a.chave}
                  onClick={() => {
                    const p = periodoDoAtalho(a.chave)
                    setDe(p.de)
                    setAte(p.ate)
                  }}
                >
                  {a.rotulo}
                </Button>
              ))}
            </div>
            <div className="space-y-1">
              <label htmlFor="indicadores-de" className="block text-sm font-medium">
                De
              </label>
              <input id="indicadores-de" name="indicadores-de" type="date" className={classesCampo} value={de} max={ate} onChange={(e) => e.target.value && setDe(e.target.value)} />
            </div>
            <div className="space-y-1">
              <label htmlFor="indicadores-ate" className="block text-sm font-medium">
                Até
              </label>
              <input id="indicadores-ate" name="indicadores-ate" type="date" className={classesCampo} value={ate} min={de} onChange={(e) => e.target.value && setAte(e.target.value)} />
            </div>
          </div>

          {resumo ? (
            <section aria-labelledby="titulo-valor" className="space-y-2">
              <h2 id="titulo-valor" className="font-semibold">
                {equipe ? 'Valor separado pela equipe' : 'Valor que você separou'}
              </h2>
              <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
                <Cartao destaque rotulo="Valor separado por hora" valor={reaisPorHora(resumo.valorPorHora)} ajuda="Valor bruto ÷ tempo separando" />
                <Cartao rotulo="Valor bruto separado" valor={reais(resumo.valorBruto)} ajuda={`${resumo.missoes} ${resumo.missoes === 1 ? 'missão concluída' : 'missões concluídas'}`} />
                <Cartao rotulo="Tempo separando" valor={formatarDuracao(resumo.tempoLiquidoSeg)} ajuda="Do aceite à conclusão, sem as pausas" />
                {ehSupervisor ? (
                  <Cartao
                    rotulo="Custo do picking"
                    valor={resumo.custoPickingPct == null ? '—' : `${pct(resumo.custoPickingPct)} do valor`}
                    ajuda={
                      resumo.custoPicking != null
                        ? `${reais(resumo.custoPicking)} no período (${reais(dados.metas.custoHoraSeparacao)} por hora)`
                        : dados.metas.custoHoraSeparacao
                          ? 'Sem missões com valor no período'
                          : 'Informe o custo da hora na aba Metas e regras'
                    }
                  />
                ) : null}
              </div>
              <p className="text-xs text-muted-foreground">
                Valor bruto = quantidade separada × preço do item no pedido, antes do desconto e sem frete.
                {resumo.missoesSemValor > 0 ? ` ${resumo.missoesSemValor} missão(ões) sem valor conhecido ficaram fora desta conta.` : ''}
              </p>
            </section>
          ) : null}

          {resumo ? (
            <section aria-label="Produção, prazo e qualidade" className="grid gap-2 md:grid-cols-3">
              <Grupo
                titulo="Produção"
                linhas={[
                  ['Missões concluídas', String(resumo.missoes)],
                  ['Itens', String(resumo.itens)],
                  ['Unidades', formatarQtd(resumo.unidades)],
                  ['Itens por hora', num(resumo.itensPorHora)],
                  ['Unidades por hora', num(resumo.unidadesPorHora)],
                ]}
              />
              <Grupo
                titulo="Prazo"
                linhas={[
                  ['No prazo', pct(resumo.noPrazoPct)],
                  ['Aceite médio', formatarDuracao(resumo.tempoMedioAceiteSeg)],
                  ['Pausas', formatarDuracao(resumo.tempoPausaSeg)],
                  ['Recusas', String(resumo.recusas)],
                  ['Convocações expiradas', String(resumo.expiradas)],
                ]}
              />
              <Grupo
                titulo="Qualidade"
                linhas={[
                  ['Precisão (produto)', pct(resumo.precisaoPct)],
                  ['Leituras digitadas', pct(resumo.digitadasPct)],
                  ['Erros de endereço', String(resumo.errosEndereco)],
                  ['Faltas', String(resumo.faltas)],
                  ['Divergências na conferência', String(resumo.divergenciasConferencia)],
                ]}
              />
            </section>
          ) : null}

          <section aria-labelledby="titulo-operadores" className="space-y-2">
            <h2 id="titulo-operadores" className="font-semibold">
              Por operador
            </h2>
            <div className="overflow-x-auto rounded-md border border-border bg-card">
              <table className="w-full min-w-[46rem] text-sm">
                <thead>
                  <tr className="border-b border-border bg-muted/50 text-left">
                    <th className="px-3 py-2 font-medium">Operador</th>
                    <th className="px-3 py-2 font-medium">R$/hora</th>
                    <th className="px-3 py-2 font-medium">Valor</th>
                    <th className="px-3 py-2 font-medium">Tempo</th>
                    <th className="px-3 py-2 font-medium">Itens/h</th>
                    <th className="px-3 py-2 font-medium">No prazo</th>
                    <th className="px-3 py-2 font-medium">Precisão</th>
                    <th className="px-3 py-2 font-medium">Ação</th>
                  </tr>
                </thead>
                <tbody>
                  {dados.operadores.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="px-3 py-6 text-center text-muted-foreground">
                        Ninguém com a função Separação de pedidos. Inclua a função no cargo em Pessoas › Cargos.
                      </td>
                    </tr>
                  ) : (
                    dados.operadores.map((o) => {
                      const aberto = detalheAberto === o.pessoaId
                      return (
                        <Fragment key={o.pessoaId}>
                          <tr className={cn('border-b border-border align-top', !aberto && 'last:border-0')}>
                            <td className="px-3 py-2">
                              <span className="font-medium">{o.nome}</span>
                              <span className="block text-xs text-muted-foreground">
                                {o.missaoAtual
                                  ? `Missão nº ${o.missaoAtual.numero} (${ROTULO_STATUS_MISSAO[o.missaoAtual.status]})`
                                  : o.disponivel
                                    ? 'Disponível, aguardando'
                                    : 'Indisponível'}
                              </span>
                              {!o.ehOperador ? <span className="block text-xs text-muted-foreground">Não tem mais a função</span> : null}
                              {o.ehOperador && !o.noTurno ? <span className="block text-xs text-muted-foreground">Fora do turno (ponto)</span> : null}
                              {o.ultimoSinalSeg != null && o.ultimoSinalSeg >= 60 ? (
                                <span className="block text-xs text-muted-foreground">Coletor sem sinal há {formatarDuracao(o.ultimoSinalSeg)}</span>
                              ) : null}
                            </td>
                            <td className="whitespace-nowrap px-3 py-2 font-semibold tabular-nums">{reaisPorHora(o.valorPorHora)}</td>
                            <td className="whitespace-nowrap px-3 py-2 tabular-nums">{o.missoes ? reais(o.valorBruto) : '—'}</td>
                            <td className="whitespace-nowrap px-3 py-2 tabular-nums">{o.missoes ? formatarDuracao(o.tempoLiquidoSeg) : '—'}</td>
                            <td className="px-3 py-2 tabular-nums">{num(o.itensPorHora)}</td>
                            <td className="px-3 py-2 tabular-nums">{pct(o.noPrazoPct)}</td>
                            <td className="px-3 py-2 tabular-nums">{pct(o.precisaoPct)}</td>
                            <td className="px-3 py-2">
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                name={`detalhes-operador-${o.pessoaId}`}
                                aria-expanded={aberto}
                                aria-label={`${aberto ? 'Fechar' : 'Ver'} detalhes de ${o.nome}`}
                                onClick={() => setDetalheAberto(aberto ? null : o.pessoaId)}
                              >
                                {aberto ? 'Fechar detalhes' : 'Ver detalhes'}
                              </Button>
                            </td>
                          </tr>
                          {aberto ? (
                            <tr className="border-b border-border bg-muted/40 last:border-0">
                              <td colSpan={8} className="px-3 py-3">
                                <dl className="grid grid-cols-2 gap-x-6 gap-y-1 text-sm sm:grid-cols-3 lg:grid-cols-4">
                                  {(
                                    [
                                      ['Missões', String(o.missoes)],
                                      ['Itens', String(o.itens)],
                                      ['Unidades', formatarQtd(o.unidades)],
                                      ['Unidades por hora', num(o.unidadesPorHora)],
                                      ['Erros de produto', String(o.erros)],
                                      ['Erros de endereço', String(o.errosEndereco)],
                                      ['Leituras digitadas', pct(o.digitadasPct)],
                                      ['Faltas', String(o.faltas)],
                                      ['Divergências na conferência', String(o.divergenciasConferencia)],
                                      ['Pausas', formatarDuracao(o.tempoPausaSeg)],
                                      ['Aceite médio', formatarDuracao(o.tempoMedioAceiteSeg)],
                                      ['Recusas / expiradas', `${o.recusas} / ${o.expiradas}`],
                                      ...(ehSupervisor && o.custoPickingPct != null ? ([['Custo do picking', `${pct(o.custoPickingPct)} do valor`]] as [string, string][]) : []),
                                    ] as [string, string][]
                                  ).map(([rotulo, valor]) => (
                                    <div key={rotulo} className="flex justify-between gap-2 border-b border-border/60 py-1">
                                      <dt className="text-muted-foreground">{rotulo}</dt>
                                      <dd className="font-medium tabular-nums">{valor}</dd>
                                    </div>
                                  ))}
                                </dl>
                              </td>
                            </tr>
                          ) : null}
                        </Fragment>
                      )
                    })
                  )}
                </tbody>
              </table>
            </div>
            <p className="text-xs text-muted-foreground">
              Precisão conta só as leituras de produto. “Leituras digitadas” é o % feito à mão (sem leitor): alto indica risco de erro. Missão passada de uma pessoa para
              outra conta para quem concluiu.
            </p>
          </section>
        </div>
      ) : null}

      {ehSupervisor && aba === 'coletores' ? (
        <div role="tabpanel" id="painel-indicadores-coletores" aria-labelledby="aba-indicadores-coletores">
          <ColetoresDaEquipe />
        </div>
      ) : null}

      {ehSupervisor && aba === 'metas' && metas ? (
        <section role="tabpanel" id="painel-indicadores-metas" aria-labelledby="aba-indicadores-metas" className="space-y-3 rounded-md border border-border bg-card p-4">
          <h2 className="font-semibold">Metas e regras da separação</h2>
          <p className="text-sm text-muted-foreground">
            Meta da missão = base + (itens × tempo por item) + (unidades × tempo por unidade). Exemplo com 3 itens e 10 unidades:{' '}
            {formatarDuracao(numero('tempoBaseSeg') + 3 * numero('tempoPorItemSeg') + 10 * numero('tempoPorUnidadeSeg'))}.
          </p>
          <form className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3" onSubmit={(e) => void salvarMetas(e)}>
            {CAMPOS_NUMERICOS_METAS.map(({ campo, rotulo, unidade, min, max }) => (
              <div key={campo} className="space-y-1">
                <label htmlFor={`meta-${campo}`} className="block text-sm font-medium">
                  {rotulo} ({unidade})
                </label>
                <input
                  id={`meta-${campo}`}
                  name={`meta-${campo}`}
                  inputMode="numeric"
                  className={classesCampo}
                  value={metas.numeros[campo] ?? ''}
                  onChange={(e) => setMetas((m) => (m ? { ...m, numeros: { ...m.numeros, [campo]: e.target.value } } : m))}
                />
                <p className="text-xs text-muted-foreground">
                  De {min} a {max}.
                </p>
              </div>
            ))}
            <div className="space-y-1">
              <label htmlFor="meta-custoHoraSeparacao" className="block text-sm font-medium">
                Custo da hora da separação (R$)
              </label>
              <input
                id="meta-custoHoraSeparacao"
                name="meta-custoHoraSeparacao"
                inputMode="decimal"
                className={classesCampo}
                placeholder="Ex.: 14,50"
                value={metas.custoHora}
                onChange={(e) => setMetas((m) => (m ? { ...m, custoHora: e.target.value } : m))}
              />
              <p className="text-xs text-muted-foreground">
                Salário com encargos ÷ horas do mês, de 0 a {CUSTO_HORA_MAX}. Dá o custo do picking; vazio = não calcula.
              </p>
            </div>
            <div className="space-y-1 sm:col-span-2 lg:col-span-3">
              <label htmlFor="meta-areasExpedicao" className="block text-sm font-medium">
                Áreas de expedição (separadas por vírgula; vazio = não exige)
              </label>
              <input
                id="meta-areasExpedicao"
                name="meta-areasExpedicao"
                className={classesCampo}
                placeholder="Ex.: DOCA-1, DOCA-2, BALCAO"
                value={metas.areas}
                onChange={(e) => setMetas((m) => (m ? { ...m, areas: e.target.value } : m))}
              />
            </div>
            <div className="flex items-center gap-2 sm:col-span-2 lg:col-span-3">
              <input
                id="meta-exigirConferencia"
                name="meta-exigirConferencia"
                type="checkbox"
                className="size-5"
                checked={metas.exigirConferencia}
                onChange={(e) => setMetas((m) => (m ? { ...m, exigirConferencia: e.target.checked } : m))}
              />
              <label htmlFor="meta-exigirConferencia" className="text-sm font-medium">
                Exigir conferência às cegas por outra pessoa antes de liberar o pedido
              </label>
            </div>
            <div className="sm:col-span-2 lg:col-span-3">
              <Button type="submit" name="salvar-metas" disabled={salvando}>
                {salvando ? 'Salvando...' : 'Salvar metas'}
              </Button>
            </div>
          </form>
          {avisoMetas ? (
            <p role={avisoMetas.tipo === 'erro' ? 'alert' : 'status'} className={cn('text-sm', avisoMetas.tipo === 'erro' ? 'text-destructive' : 'text-emerald-700')}>
              {avisoMetas.texto}
            </p>
          ) : null}
        </section>
      ) : null}
    </div>
  )
}

export default function PaginaIndicadoresSeparacao() {
  return (
    <ProtegerRota chaveDaPagina="indicadores-separacao">
      <ConteudoIndicadores />
    </ProtegerRota>
  )
}
