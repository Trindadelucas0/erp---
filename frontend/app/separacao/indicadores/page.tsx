'use client'

/**
 * Separação › Indicadores — desempenho por operador e da equipe no período, alertas, missões
 * em andamento (com ações do supervisor: devolver à fila, passar para outra pessoa), faltas e
 * conferências aguardando decisão, e as metas da separação.
 */
import { FormEvent, useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { ProtegerRota } from '@/components/compartilhado/proteger-rota'
import { Button } from '@/components/ui/button'
import { classesCampo } from '@/components/ui/classes-campo'
import { clienteHttp } from '@/services/api'
import { extrairMensagemApi } from '@/lib/extrair-mensagem-api'
import { hojeLocal } from '@/lib/logistica'
import {
  CAMPOS_NUMERICOS_METAS,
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
import type { ConferenciaTela, MissaoTela } from '@/lib/contratos-interface-wms'
import { ROTULO_STATUS, type StatusRequisicao } from '@/lib/requisicoes-wms'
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

type FormMetas = { numeros: Record<string, string>; exigirConferencia: boolean; areas: string }

const num = (v: number | null) => (v == null ? '—' : v.toLocaleString('pt-BR', { maximumFractionDigits: 1 }))
const pct = (v: number | null) => (v == null ? '—' : `${num(v)}%`)

function desde(iso: string | null | undefined, agora: number) {
  if (!iso) return '—'
  const min = Math.max(0, Math.floor((agora - new Date(iso).getTime()) / 60_000))
  return min < 60 ? `${min} min` : `${Math.floor(min / 60)} h ${min % 60} min`
}

function Cartao({ rotulo, valor }: { rotulo: string; valor: string }) {
  return (
    <div className="rounded-md border border-border p-3">
      <p className="text-xs text-muted-foreground">{rotulo}</p>
      <p className="text-xl font-semibold tabular-nums">{valor}</p>
    </div>
  )
}

function metasParaForm(m: MetasSeparacao): FormMetas {
  return {
    numeros: Object.fromEntries(CAMPOS_NUMERICOS_METAS.map(({ campo }) => [campo, String(m[campo])])),
    exigirConferencia: !!m.exigirConferencia,
    areas: (m.areasExpedicao ?? []).join(', '),
  }
}

function ConteudoIndicadores() {
  const hoje = hojeLocal()
  const [de, setDe] = useState(hoje)
  const [ate, setAte] = useState(hoje)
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
    setSalvando(true)
    setAvisoMetas(null)
    try {
      const corpo: Record<string, unknown> = Object.fromEntries(
        CAMPOS_NUMERICOS_METAS.map(({ campo }) => [campo, Number((metas.numeros[campo] ?? '').replace(',', '.'))])
      )
      corpo.exigirConferencia = metas.exigirConferencia
      corpo.areasExpedicao = metas.areas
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
  const numero = (campo: keyof MetasSeparacao) => Number(metas?.numeros[campo] ?? 0)

  return (
    <div className="mx-auto w-full max-w-6xl space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-lg font-bold">Indicadores da separação</h1>
          <p className="text-sm text-muted-foreground">
            Tempo líquido (sem pausas) contra a meta, produtividade e precisão das leituras de cada operador.
          </p>
        </div>
        <div className="flex flex-wrap items-end gap-2">
          <div className="space-y-1">
            <label htmlFor="indicadores-de" className="text-sm font-medium">
              De
            </label>
            <input id="indicadores-de" name="indicadores-de" type="date" className={classesCampo} value={de} onChange={(e) => setDe(e.target.value)} />
          </div>
          <div className="space-y-1">
            <label htmlFor="indicadores-ate" className="text-sm font-medium">
              Até
            </label>
            <input id="indicadores-ate" name="indicadores-ate" type="date" className={classesCampo} value={ate} onChange={(e) => setAte(e.target.value)} />
          </div>
          <Button type="button" variant="outline" onClick={() => void carregar()}>
            Atualizar
          </Button>
          <Button asChild variant="outline">
            <Link href="/separacao/missao">Minha missão</Link>
          </Button>
        </div>
      </div>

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

      {dados?.supervisor ? (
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
      ) : null}

      {equipe ? (
        <section aria-labelledby="titulo-equipe" className="space-y-2">
          <h2 id="titulo-equipe" className="font-semibold">
            Equipe no período
          </h2>
          <div className="grid grid-cols-2 gap-2 md:grid-cols-4 lg:grid-cols-6">
            <Cartao rotulo="Missões concluídas" valor={String(equipe.missoes)} />
            <Cartao rotulo="Itens" valor={String(equipe.itens)} />
            <Cartao rotulo="Unidades" valor={formatarQtd(equipe.unidades)} />
            <Cartao rotulo="Itens por hora" valor={num(equipe.itensPorHora)} />
            <Cartao rotulo="No prazo" valor={pct(equipe.noPrazoPct)} />
            <Cartao rotulo="Precisão (produto)" valor={pct(equipe.precisaoPct)} />
            <Cartao rotulo="Leituras digitadas" valor={pct(equipe.digitadasPct)} />
            <Cartao rotulo="Erros de endereço" valor={String(equipe.errosEndereco)} />
            <Cartao rotulo="Faltas" valor={String(equipe.faltas)} />
            <Cartao rotulo="Divergências na conferência" valor={String(equipe.divergenciasConferencia)} />
            <Cartao rotulo="Aceite médio" valor={formatarDuracao(equipe.tempoMedioAceiteSeg)} />
            <Cartao rotulo="Recusas / expiradas" valor={`${equipe.recusas} / ${equipe.expiradas}`} />
          </div>
        </section>
      ) : null}

      {dados ? (
        <section aria-labelledby="titulo-operadores" className="space-y-2">
          <h2 id="titulo-operadores" className="font-semibold">
            Por operador
          </h2>
          <div className="overflow-x-auto rounded-lg border-2 border-border bg-card">
            <table className="w-full min-w-[72rem] text-sm">
              <thead>
                <tr className="border-b border-border text-left text-muted-foreground">
                  <th className="px-3 py-2">Operador</th>
                  <th className="px-3 py-2">Agora</th>
                  <th className="px-3 py-2">Missões</th>
                  <th className="px-3 py-2">Itens</th>
                  <th className="px-3 py-2">Unidades</th>
                  <th className="px-3 py-2">Itens/h</th>
                  <th className="px-3 py-2">Unid./h</th>
                  <th className="px-3 py-2">No prazo</th>
                  <th className="px-3 py-2">Precisão</th>
                  <th className="px-3 py-2">Erros (produto / endereço)</th>
                  <th className="px-3 py-2">Digitadas</th>
                  <th className="px-3 py-2">Faltas</th>
                  <th className="px-3 py-2">Pausas</th>
                  <th className="px-3 py-2">Recusas / expiradas</th>
                </tr>
              </thead>
              <tbody>
                {dados.operadores.length === 0 ? (
                  <tr>
                    <td colSpan={14} className="px-3 py-6 text-center text-muted-foreground">
                      Ninguém com a função Separação de pedidos. Inclua a função no cargo em Pessoas › Cargos.
                    </td>
                  </tr>
                ) : (
                  dados.operadores.map((o) => (
                    <tr key={o.pessoaId} className="border-b border-border last:border-0">
                      <td className="px-3 py-2 font-medium">{o.nome}</td>
                      <td className="px-3 py-2">
                        {o.missaoAtual
                          ? `Missão nº ${o.missaoAtual.numero} (${ROTULO_STATUS_MISSAO[o.missaoAtual.status]})`
                          : o.disponivel
                            ? 'Disponível, aguardando'
                            : 'Indisponível'}
                        {!o.ehOperador ? <span className="block text-xs text-muted-foreground">Não tem mais a função</span> : null}
                        {o.ehOperador && !o.noTurno ? <span className="block text-xs text-muted-foreground">Fora do turno (ponto)</span> : null}
                        {o.ultimoSinalSeg != null && o.ultimoSinalSeg >= 60 ? (
                          <span className="block text-xs text-muted-foreground">Coletor sem sinal há {formatarDuracao(o.ultimoSinalSeg)}</span>
                        ) : null}
                      </td>
                      <td className="px-3 py-2 tabular-nums">{o.missoes}</td>
                      <td className="px-3 py-2 tabular-nums">{o.itens}</td>
                      <td className="px-3 py-2 tabular-nums">{formatarQtd(o.unidades)}</td>
                      <td className="px-3 py-2 tabular-nums">{num(o.itensPorHora)}</td>
                      <td className="px-3 py-2 tabular-nums">{num(o.unidadesPorHora)}</td>
                      <td className="px-3 py-2 tabular-nums">{pct(o.noPrazoPct)}</td>
                      <td className="px-3 py-2 tabular-nums">{pct(o.precisaoPct)}</td>
                      <td className="px-3 py-2 tabular-nums">
                        {o.erros} / {o.errosEndereco}
                      </td>
                      <td className="px-3 py-2 tabular-nums">{pct(o.digitadasPct)}</td>
                      <td className="px-3 py-2 tabular-nums">{o.faltas}</td>
                      <td className="px-3 py-2 tabular-nums">{formatarDuracao(o.tempoPausaSeg)}</td>
                      <td className="px-3 py-2 tabular-nums">
                        {o.recusas} / {o.expiradas}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
          <p className="text-xs text-muted-foreground">
            Precisão conta só as leituras de produto. “Digitadas” é o % de leituras de produto feitas à mão (sem leitor): alto indica
            risco de erro.
          </p>
        </section>
      ) : null}

      {dados?.supervisor ? (
        <section aria-labelledby="titulo-ativas" className="space-y-2">
          <h2 id="titulo-ativas" className="font-semibold">
            Missões em andamento e na fila ({dados.ativas.length})
          </h2>
          <div className="overflow-x-auto rounded-lg border-2 border-border bg-card">
            <table className="w-full min-w-[64rem] text-sm">
              <thead>
                <tr className="border-b border-border text-left text-muted-foreground">
                  <th className="px-3 py-2">Missão</th>
                  <th className="px-3 py-2">Pedido(s)</th>
                  <th className="px-3 py-2">Prioridade</th>
                  <th className="px-3 py-2">Situação</th>
                  <th className="px-3 py-2">Operador</th>
                  <th className="px-3 py-2">Itens</th>
                  <th className="px-3 py-2">Tempo / meta</th>
                  <th className="px-3 py-2">Ações</th>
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
                      <tr key={m.id} className="border-b border-border last:border-0">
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
                          {ROTULO_STATUS_MISSAO[m.status as StatusMissao]}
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
                          {atrasada ? ' — acima da meta' : ''}
                        </td>
                        <td className="px-3 py-2">
                          <div className="flex flex-wrap gap-1">
                            {comOperador ? (
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                onClick={() => setAcaoAberta(aberta === 'devolver' ? null : { missaoId: m.id, tipo: 'devolver' })}
                              >
                                Devolver à fila
                              </Button>
                            ) : null}
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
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
                                  <label htmlFor={idPessoa} className="text-sm font-medium">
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
                                <label htmlFor={idMotivo} className="text-sm font-medium">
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
                              <Button type="button" variant="outline" onClick={() => setAcaoAberta(null)}>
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
      ) : null}

      {dados?.supervisor ? (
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
      ) : null}

      {dados?.supervisor ? (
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
                            <label htmlFor={idMotivo} className="text-sm font-medium">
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
              {dados.metas.exigirConferencia ? 'Nenhuma conferência aberta.' : 'Conferência desligada nas metas (abaixo).'}
            </p>
          )}
        </section>
      ) : null}

      {dados?.supervisor && metas ? (
        <section aria-labelledby="titulo-metas" className="space-y-2 rounded-lg border-2 border-border bg-card p-4">
          <h2 id="titulo-metas" className="font-semibold">
            Metas e regras da separação
          </h2>
          <p className="text-sm text-muted-foreground">
            Meta da missão = base + (itens × tempo por item) + (unidades × tempo por unidade). Exemplo com 3 itens e 10 unidades:{' '}
            {formatarDuracao(numero('tempoBaseSeg') + 3 * numero('tempoPorItemSeg') + 10 * numero('tempoPorUnidadeSeg'))}.
          </p>
          <form className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3" onSubmit={(e) => void salvarMetas(e)}>
            {CAMPOS_NUMERICOS_METAS.map(({ campo, rotulo, unidade, min, max }) => (
              <div key={campo} className="space-y-1">
                <label htmlFor={`meta-${campo}`} className="text-sm font-medium">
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
            <div className="space-y-1 sm:col-span-2 lg:col-span-3">
              <label htmlFor="meta-areasExpedicao" className="text-sm font-medium">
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
              <Button type="submit" disabled={salvando}>
                Salvar metas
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
    <ProtegerRota chaveDaPagina="separacao-indicadores">
      <ConteudoIndicadores />
    </ProtegerRota>
  )
}
