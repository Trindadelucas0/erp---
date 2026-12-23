'use client'

/**
 * Logística › Indicadores: Processo (cada etapa contra a meta) e Equipe (valor separado por hora,
 * produção, prazo e qualidade, por operador). Quem não é supervisor vê só o próprio desempenho.
 */
import { Fragment, useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { ProtegerRota } from '@/components/compartilhado/proteger-rota'
import { useSessaoDoUsuario } from '@/components/compartilhado/sessao-do-usuario'
import { PainelMetasSeparacao } from '@/components/configuracoes/painel-metas-separacao'
import { ColetoresDaEquipe } from '@/components/logistica/coletores-da-equipe'
import { ProcessoDaLogistica } from '@/components/logistica/processo-da-logistica'
import { Button } from '@/components/ui/button'
import { classesCampo } from '@/components/ui/classes-campo'
import { clienteHttp } from '@/services/api'
import { extrairMensagemApi } from '@/lib/extrair-mensagem-api'
import { abreParametrosDaLogistica } from '@/lib/filtrar-abas-pagina'
import { hojeLocal } from '@/lib/logistica'
import {
  ROTULO_STATUS_MISSAO,
  formatarDuracao,
  formatarQtd,
  type IndicadoresSeparacao,
  type MetasSeparacao,
  type StatusMissao,
} from '@/lib/missoes-separacao'
import { cn } from '@/lib/utils'

type Operador = IndicadoresSeparacao & {
  pessoaId: string
  nome: string
  ehOperador: boolean
  disponivel: boolean
  noTurno: boolean
  ultimoSinalSeg: number | null
  missaoAtual: { numero: number; status: StatusMissao } | null
}

type Resposta = {
  periodo: { de: string; ate: string }
  supervisor: boolean
  operadores: Operador[]
  equipe: IndicadoresSeparacao | null
  metas: MetasSeparacao
}

type Aba = 'processo' | 'desempenho' | 'metas'
type Atalho = 'hoje' | 'ontem' | '7dias' | 'mes'

const num = (v: number | null) => (v == null ? '—' : v.toLocaleString('pt-BR', { maximumFractionDigits: 1 }))
const pct = (v: number | null) => (v == null ? '—' : `${num(v)}%`)
const reais = (v: number | null | undefined) => (v == null ? '—' : v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }))
const reaisPorHora = (v: number | null | undefined) => (v == null ? '—' : `${reais(v)}/h`)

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

function ConteudoIndicadores() {
  const { perfil } = useSessaoDoUsuario()
  const hoje = hojeLocal()
  const [de, setDe] = useState(hoje)
  const [ate, setAte] = useState(hoje)
  const [abaEscolhida, setAbaEscolhida] = useState<Aba | null>(null)
  const [dados, setDados] = useState<Resposta | null>(null)
  const [erro, setErro] = useState('')
  const [detalheAberto, setDetalheAberto] = useState<string | null>(null)

  const carregar = useCallback(async () => {
    try {
      const { data } = await clienteHttp.get<Resposta>('/missoes-separacao/indicadores', { params: { de, ate } })
      setDados(data)
      setErro('')
    } catch (e) {
      setErro(extrairMensagemApi(e, 'Não foi possível carregar os indicadores.'))
    }
  }, [de, ate])

  useEffect(() => {
    void carregar()
    const t = setInterval(() => void carregar(), 60_000)
    return () => clearInterval(t)
  }, [carregar])

  const equipe = dados?.equipe
  const ehSupervisor = !!dados?.supervisor
  const abas: { chave: Aba; rotulo: string }[] = ehSupervisor
    ? [
        { chave: 'processo', rotulo: 'Processo' },
        { chave: 'desempenho', rotulo: 'Equipe' },
        // Quem abre Configurações acha isto lá; o supervisor sem Configurações continua podendo ajustar aqui.
        ...(abreParametrosDaLogistica(perfil) ? [] : [{ chave: 'metas' as const, rotulo: 'Metas e coletores' }]),
      ]
    : []
  const aba: Aba = ehSupervisor ? (abaEscolhida ?? 'processo') : 'desempenho'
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
          <h1 className="text-lg font-bold">Indicadores da logística</h1>
          <p className="text-sm text-muted-foreground">
            {ehSupervisor ? 'Como cada etapa está indo e o desempenho de cada pessoa. Para agir agora, abra o Painel.' : 'Seu desempenho na separação no período escolhido.'}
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
        <div role="tablist" aria-label="Partes dos indicadores da logística" className="flex gap-1 overflow-x-auto overflow-y-hidden border-b border-border max-sm:flex-wrap">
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
      {dados && aba === 'metas' ? (
        <div role="tabpanel" id="painel-indicadores-metas" aria-labelledby="aba-indicadores-metas" className="space-y-5">
          <PainelMetasSeparacao podeAlterar />
          <ColetoresDaEquipe />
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
                          : 'Informe o custo da hora em Configurações › Logística › Separação e conferência'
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

      {ehSupervisor && aba === 'processo' ? <ProcessoDaLogistica /> : null}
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
