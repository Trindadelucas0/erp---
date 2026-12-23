'use client'

/**
 * Painel da logística: o que só o supervisor da separação decide (faltas e conferências que não
 * bateram) e as separações em andamento, com devolver à fila e passar para outra pessoa.
 */
import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { BadgeStatus } from '@/components/ui/badge-status'
import { Button } from '@/components/ui/button'
import { classesCampo } from '@/components/ui/classes-campo'
import { clienteHttp } from '@/services/api'
import { extrairMensagemApi } from '@/lib/extrair-mensagem-api'
import { ROTULO_STATUS_CONFERENCIA, ROTULO_STATUS_MISSAO, formatarDuracao, formatarQtd, type FaltaMissao, type MetasSeparacao, type StatusConferencia, type StatusMissao } from '@/lib/missoes-separacao'
import type { ConferenciaTela, MissaoTela } from '@/lib/servidor/missoes-separacao'
import { ROTULO_STATUS, type StatusRequisicao } from '@/lib/requisicoes-wms'
import { cn } from '@/lib/utils'

type FaltaPainel = FaltaMissao & {
  missaoId: string
  missaoNumero: number
  pedidoNumero: string | number | null
  inventario: { numero: number; status: string } | null
}

type Resposta = {
  supervisor: boolean
  ativas: MissaoTela[]
  faltas: FaltaPainel[]
  conferencias: ConferenciaTela[]
  alertas: { tipo: string; texto: string }[]
  operadoresDaFuncao: { id: string; nome: string; ocupado: boolean }[]
  metas: MetasSeparacao
}

const VARIANTE_MISSAO: Partial<Record<StatusMissao, 'info' | 'pendente' | 'inativo'>> = { em_execucao: 'info', pausada: 'pendente', convocada: 'pendente' }

function desde(iso: string | null | undefined, agora: number) {
  if (!iso) return '—'
  const min = Math.max(0, Math.floor((agora - new Date(iso).getTime()) / 60_000))
  return min < 60 ? `${min} min` : `${Math.floor(min / 60)} h ${min % 60} min`
}

export function DecisoesDaSeparacao({ aoMudar }: { aoMudar: () => void }) {
  const [dados, setDados] = useState<Resposta | null>(null)
  const [erro, setErro] = useState('')
  const [aviso, setAviso] = useState<{ tipo: 'ok' | 'erro'; texto: string } | null>(null)
  const [ocupado, setOcupado] = useState(false)
  // Ação aberta numa missão (devolver ou passar), com motivo e pessoa.
  const [acaoAberta, setAcaoAberta] = useState<{ missaoId: string; tipo: 'devolver' | 'passar' } | null>(null)
  const [motivo, setMotivo] = useState('')
  const [pessoaId, setPessoaId] = useState('')
  const [motivosConferencia, setMotivosConferencia] = useState<Record<string, string>>({})
  const [agora, setAgora] = useState(() => Date.now())

  const carregar = useCallback(async () => {
    try {
      const { data } = await clienteHttp.get<Resposta>('/missoes-separacao/indicadores')
      setDados(data)
      setErro('')
      setAgora(Date.now())
    } catch (e) {
      setErro(extrairMensagemApi(e, 'Não foi possível carregar as separações.'))
    }
  }, [])

  useEffect(() => {
    void carregar()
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
      aoMudar()
    } catch (e) {
      setAviso({ tipo: 'erro', texto: extrairMensagemApi(e, 'Não foi possível concluir a ação.') })
    } finally {
      setOcupado(false)
    }
  }

  if (erro && !dados) return <p role="alert" className="text-sm text-destructive">{erro}</p>
  if (!dados?.supervisor) return null

  return (
    <div className="space-y-6">
      {erro ? <p role="alert" className="text-sm text-destructive">{erro}</p> : null}
      {aviso ? (
        <p
          role={aviso.tipo === 'erro' ? 'alert' : 'status'}
          className={cn('rounded-lg border-2 px-3 py-2 text-sm font-medium', aviso.tipo === 'erro' ? 'border-destructive bg-destructive/10' : 'border-emerald-600 bg-emerald-600/10')}
        >
          {aviso.texto}
        </p>
      ) : null}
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

        <section id="faltas" aria-labelledby="titulo-faltas" className="scroll-mt-20 space-y-2">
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

        <section id="conferencias" aria-labelledby="titulo-conferencias" className="scroll-mt-20 space-y-2">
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
              {dados.metas.exigirConferencia ? 'Nenhuma conferência aberta.' : 'Conferência desligada em Configurações › Logística › Separação e conferência.'}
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
  )
}
