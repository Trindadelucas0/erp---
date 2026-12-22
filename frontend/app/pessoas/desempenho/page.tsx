'use client'

/**
 * Pessoas › Desempenho — painel por cargo: cada funcionário contra as metas das
 * métricas do cargo. Métricas do ponto são automáticas; as manuais são lançadas aqui.
 */
import { useEffect, useMemo, useState } from 'react'
import { ProtegerRota } from '@/components/compartilhado/proteger-rota'
import { BadgeStatus } from '@/components/ui/badge-status'
import { CardPadrao } from '@/components/ui/card-padrao'
import { classesCampo } from '@/components/ui/classes-campo'
import { clienteHttp } from '@/services/api'
import { cn } from '@/lib/utils'
import {
  Aviso,
  SelectNativo,
  SeletorCompetencia,
  Th,
  competenciaAtual,
  hojeIsoLocal,
  mensagemDeErroApi,
  nomeCompetencia,
  useColecao,
} from '@/components/pessoas/comum'
import { useFeriados } from '@/components/pessoas/use-feriados'
import {
  avaliarFuncionario,
  faixaDeNota,
  type Cargo,
  type LancamentoDesempenho,
  type MetricaCargo,
  type RealizadoSeparacao,
} from '@/lib/rh/desempenho'
import { apurarMes, type RegistroPonto } from '@/lib/rh/ponto'
import type { ProgramacaoFerias } from '@/lib/rh/ferias'
import type { Jornada } from '@/lib/rh/jornadas'
import type { Funcionario } from '@/lib/funcionarios'

function formatarNumero(v: number | null, unidade: string) {
  if (v == null) return '—'
  if (unidade === 'R$') return v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
  return `${v.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}${unidade ? ` ${unidade}` : ''}`
}

function Barra({ percentual }: { percentual: number | null }) {
  const p = percentual ?? 0
  const cor = p >= 90 ? 'bg-emerald-500' : p >= 70 ? 'bg-amber-500' : 'bg-destructive'
  return (
    <div className="flex items-center gap-2" aria-label={percentual == null ? 'Sem dados' : `${p}% da meta`}>
      <div className="h-2 w-24 overflow-hidden rounded-full bg-muted">
        <div className={cn('h-full', cor)} style={{ width: `${Math.min(p, 100)}%` }} />
      </div>
      <span className="w-12 text-xs tabular-nums">{percentual == null ? '—' : `${p}%`}</span>
    </div>
  )
}

function Indicador({ rotulo, valor }: { rotulo: string; valor: string }) {
  return (
    <div className="rounded-md border border-border p-3">
      <p className="text-xs text-muted-foreground">{rotulo}</p>
      <p className="text-xl font-semibold">{valor}</p>
    </div>
  )
}

function CampoLancamento({
  funcionario,
  metrica,
  competencia,
  lancamento,
  aoSalvar,
  aoErro,
}: {
  funcionario: Funcionario
  metrica: MetricaCargo
  competencia: string
  lancamento: LancamentoDesempenho | undefined
  aoSalvar: () => void
  aoErro: (m: string) => void
}) {
  const [valor, setValor] = useState(lancamento ? String(lancamento.valor).replace('.', ',') : '')
  const [salvando, setSalvando] = useState(false)
  const id = `lanc-${funcionario.id}-${metrica.id}`

  async function salvar() {
    const texto = valor.trim()
    const anterior = lancamento ? String(lancamento.valor).replace('.', ',') : ''
    if (texto === anterior) return
    const numero = texto ? Number(texto.replace(/\./g, '').replace(',', '.')) : null
    if (numero != null && !Number.isFinite(numero)) return aoErro(`Valor inválido para ${metrica.nome} de ${funcionario.nome}.`)
    setSalvando(true)
    try {
      if (numero == null && lancamento) await clienteHttp.delete(`/desempenho-lancamentos/${lancamento.id}`)
      else if (lancamento) await clienteHttp.put(`/desempenho-lancamentos/${lancamento.id}`, { valor: numero })
      else if (numero != null)
        await clienteHttp.post('/desempenho-lancamentos', { funcionarioId: funcionario.id, competencia, metricaId: metrica.id, valor: numero })
      aoSalvar()
    } catch (e) {
      aoErro(mensagemDeErroApi(e, 'Não foi possível salvar o lançamento.'))
    } finally {
      setSalvando(false)
    }
  }

  return (
    <div>
      <label htmlFor={id} className="sr-only">
        {metrica.nome} de {funcionario.nome} em {nomeCompetencia(competencia)}
      </label>
      <input
        id={id}
        name={id}
        inputMode="decimal"
        placeholder="Lançar"
        value={valor}
        disabled={salvando}
        onChange={(e) => setValor(e.target.value)}
        onBlur={salvar}
        onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
        className={cn(classesCampo, 'h-8 w-28')}
      />
    </div>
  )
}

function ConteudoDesempenho() {
  const [competencia, setCompetencia] = useState(competenciaAtual())
  const [cargoFiltro, setCargoFiltro] = useState('')
  const [erro, setErro] = useState('')
  const funcionarios = useColecao<Funcionario>('/funcionarios', 'funcionarios')
  const cargos = useColecao<Cargo>('/cargos', 'cargos')
  const jornadas = useColecao<Jornada>('/jornadas', 'jornadas')
  const registros = useColecao<RegistroPonto>('/registros-ponto', 'registros')
  const ferias = useColecao<ProgramacaoFerias>('/ferias', 'ferias')
  const lancamentos = useColecao<LancamentoDesempenho>(`/desempenho-lancamentos?competencia=${competencia}`, 'lancamentos')
  const hoje = hojeIsoLocal()
  const { folgaNoMes } = useFeriados(competencia)
  // Métricas do WMS (missões de separação) do mês, por funcionário.
  const [separacao, setSeparacao] = useState<Record<string, RealizadoSeparacao>>({})
  useEffect(() => {
    let vivo = true
    const [ano, mes] = competencia.split('-').map(Number)
    const ultimo = new Date(ano, mes, 0).getDate()
    clienteHttp
      .get<{ operadores: { pessoaId: string; missoes: number; itensPorHora: number | null; noPrazoPct: number | null; precisaoPct: number | null }[] }>(
        '/missoes-separacao/indicadores',
        { params: { de: `${competencia}-01`, ate: `${competencia}-${String(ultimo).padStart(2, '0')}` } }
      )
      .then(({ data }) => {
        if (!vivo) return
        const mapa: Record<string, RealizadoSeparacao> = {}
        for (const o of data.operadores ?? []) {
          mapa[o.pessoaId] = {
            separacao_missoes: o.missoes,
            separacao_itens_hora: o.itensPorHora,
            separacao_no_prazo: o.noPrazoPct,
            separacao_precisao: o.precisaoPct,
          }
        }
        setSeparacao(mapa)
      })
      .catch(() => vivo && setSeparacao({}))
    return () => {
      vivo = false
    }
  }, [competencia])

  const avaliacoes = useMemo(() => {
    return funcionarios.itens
      .filter((f) => f.cargoId && (!f.dataDesligamento || f.dataDesligamento >= `${competencia}-01`) && (!f.dataAdmissao || f.dataAdmissao <= `${competencia}-31`))
      .filter((f) => !cargoFiltro || f.cargoId === cargoFiltro)
      .map((f) => {
        const cargo = cargos.itens.find((c) => c.id === f.cargoId)
        const jornada = jornadas.itens.find((j) => j.id === f.jornadaId) ?? null
        const apuracao = jornada
          ? apurarMes(competencia, registros.itens.filter((r) => r.funcionarioId === f.id && r.data.startsWith(competencia)), jornada, {
              hoje,
              admissao: f.dataAdmissao,
              desligamento: f.dataDesligamento,
              feriadosFolga: folgaNoMes,
              ferias: ferias.itens.filter((p) => p.funcionarioId === f.id),
            })
          : null
        const doFuncionario = lancamentos.itens.filter((l) => l.funcionarioId === f.id)
        return {
          f,
          cargo,
          ...avaliarFuncionario(cargo, apuracao, doFuncionario, separacao[f.id] ?? {}),
          lancamentos: doFuncionario,
          semJornada: !jornada,
        }
      })
  }, [funcionarios.itens, cargos.itens, jornadas.itens, registros.itens, ferias.itens, lancamentos.itens, competencia, cargoFiltro, hoje, folgaNoMes, separacao])

  const comNota = avaliacoes.filter((a) => a.nota != null)
  const media = comNota.length ? Math.round((comNota.reduce((s, a) => s + (a.nota ?? 0), 0) / comNota.length) * 10) / 10 : null
  const porCargo = cargos.itens
    .filter((c) => avaliacoes.some((a) => a.cargo?.id === c.id))
    .sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'))
  const carregando = funcionarios.carregando || cargos.carregando || registros.carregando

  return (
    <div className="space-y-4">
      <CardPadrao
        titulo={`Desempenho — ${nomeCompetencia(competencia)}`}
        descricao="Cada funcionário comparado às metas do seu cargo. Métricas manuais: digite o realizado e saia do campo para salvar."
        acoes={
          <div className="flex flex-wrap items-end gap-3">
            <SeletorCompetencia valor={competencia} aoMudar={setCompetencia} />
            <SelectNativo className="min-w-48" rotulo="Cargo" name="cargoFiltro" valor={cargoFiltro} aoMudar={setCargoFiltro} opcoes={cargos.itens.map((c) => ({ valor: c.id, rotulo: c.nome }))} placeholder="Todos os cargos" />
          </div>
        }
      >
        {erro && <Aviso tipo="erro" className="mb-3">{erro}</Aviso>}
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          <Indicador rotulo="Funcionários avaliados" valor={String(avaliacoes.length)} />
          <Indicador rotulo="Média geral" valor={media == null ? '—' : `${media}%`} />
          <Indicador rotulo="Atingiram a meta (≥ 90%)" valor={String(comNota.filter((a) => (a.nota ?? 0) >= 90).length)} />
          <Indicador rotulo="Abaixo de 70%" valor={String(comNota.filter((a) => (a.nota ?? 0) < 70).length)} />
        </div>
        {!carregando && avaliacoes.length === 0 && (
          <Aviso className="mt-4">
            Nenhum funcionário com cargo para avaliar. Defina métricas em Pessoas › Cargos e o cargo de cada funcionário em Cadastros › Funcionários.
          </Aviso>
        )}
      </CardPadrao>

      {porCargo.map((cargo) => {
        const doCargo = avaliacoes.filter((a) => a.cargo?.id === cargo.id).sort((a, b) => (b.nota ?? -1) - (a.nota ?? -1))
        return (
          <CardPadrao key={cargo.id} titulo={cargo.nome} descricao={cargo.metricas.length ? `${doCargo.length} funcionário(s) · ranking pela nota geral` : 'Este cargo não tem métricas — cadastre em Pessoas › Cargos.'}>
            {cargo.metricas.length > 0 && (
              <div className="overflow-x-auto rounded-md border border-border">
                <table className="w-full text-sm" style={{ minWidth: 320 + cargo.metricas.length * 240 }}>
                  <thead>
                    <tr className="border-b border-border bg-muted/50">
                      <Th>#</Th>
                      <Th>Funcionário</Th>
                      {cargo.metricas.map((m) => (
                        <Th key={m.id}>
                          {m.nome}
                          <span className="block text-xs font-normal text-muted-foreground">
                            meta {formatarNumero(m.meta, m.unidade)}{m.maiorMelhor ? '' : ' (menor é melhor)'}
                          </span>
                        </Th>
                      ))}
                      <Th>Nota geral</Th>
                    </tr>
                  </thead>
                  <tbody>
                    {doCargo.map((a, posicao) => {
                      const faixa = faixaDeNota(a.nota)
                      return (
                        <tr key={a.f.id} className="border-b border-border align-top last:border-0">
                          <td className="px-2 py-2 text-muted-foreground">{posicao + 1}º</td>
                          <td className="px-2 py-2 font-medium">
                            {a.f.nome}
                            {a.semJornada && <span className="block text-xs font-normal text-amber-700">sem jornada: métricas do ponto vazias</span>}
                          </td>
                          {a.resultados.map((r) => (
                            <td key={r.metrica.id} className="space-y-1 px-2 py-2">
                              {r.metrica.fonte === 'manual' ? (
                                <CampoLancamento
                                  key={`${competencia}-${a.lancamentos.find((l) => l.metricaId === r.metrica.id)?.id ?? 'novo'}`}
                                  funcionario={a.f}
                                  metrica={r.metrica}
                                  competencia={competencia}
                                  lancamento={a.lancamentos.find((l) => l.metricaId === r.metrica.id)}
                                  aoSalvar={() => { setErro(''); lancamentos.recarregar() }}
                                  aoErro={setErro}
                                />
                              ) : (
                                <p>{formatarNumero(r.realizado, r.metrica.unidade)}</p>
                              )}
                              <Barra percentual={r.atingimento} />
                            </td>
                          ))}
                          <td className="px-2 py-2">
                            <p className="text-base font-semibold">{a.nota == null ? '—' : `${a.nota}%`}</p>
                            <BadgeStatus variante={faixa.variante}>{faixa.rotulo}</BadgeStatus>
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </CardPadrao>
        )
      })}
    </div>
  )
}

export default function PaginaDesempenho() {
  return (
    <ProtegerRota chaveDaPagina="desempenho">
      <ConteudoDesempenho />
    </ProtegerRota>
  )
}
