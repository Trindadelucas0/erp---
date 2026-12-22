'use client'

/**
 * Pessoas › Controle de ponto — gestão do ponto (não é onde se bate o ponto: o colaborador
 * marca no terminal com leitor de digital ou, quando liberado, pelo próprio celular).
 *
 * A tela é dividida em abas, uma para cada trabalho:
 *  - Tratar o ponto: pendências do mês, resumo por funcionário e espelho do ponto;
 *  - Digitais, Celulares, Fiscalização e Configuração (Portaria 671 — REP-P).
 * Cada aba e cada botão seguem as liberações do cargo (hooks/use-liberacoes-ponto);
 * o servidor confere de novo em cada ação.
 *
 * As marcações originais nunca se apagam (Portaria 671/2021): o ajuste inclui ou desconsidera.
 */
import { FormEvent, useMemo, useState } from 'react'
import Link from 'next/link'
import { ProtegerRota } from '@/components/compartilhado/proteger-rota'
import { BadgeStatus } from '@/components/ui/badge-status'
import { BotaoPrimario } from '@/components/ui/botao-primario'
import { Button } from '@/components/ui/button'
import { CardPadrao } from '@/components/ui/card-padrao'
import { Modal } from '@/components/ui/modal'
import { classesCampo } from '@/components/ui/classes-campo'
import { clienteHttp } from '@/services/api'
import { cn } from '@/lib/utils'
import {
  AreaTexto,
  Aviso,
  LinhaVazia,
  LinhasCarregando,
  SelectNativo,
  SeletorCompetencia,
  Th,
  competenciaAtual,
  dataBr,
  hojeIsoLocal,
  mensagemDeErroApi,
  nomeCompetencia,
  useColecao,
} from '@/components/pessoas/comum'
import { DIAS_SEMANA, diaDaSemana, formatarMinutos, resumoJornada, type Jornada } from '@/lib/rh/jornadas'
import {
  TIPOS_ABONO,
  apurarMes,
  ordenarBatidas,
  validarBatida,
  type ApuracaoDia,
  type RegistroPonto,
  type TipoAbono,
} from '@/lib/rh/ponto'
import { jornadaPassaDaMeiaNoite, somarDias } from '@/lib/rh/turnos'
import type { ProgramacaoFerias } from '@/lib/rh/ferias'
import type { Funcionario } from '@/lib/funcionarios'
import { PainelConfiguracaoPonto, PainelDigitais, PainelFiscalizacao, SoConsulta, useConfigPonto } from '@/components/pessoas/painel-portaria-671'
import { PainelPontoCelular } from '@/components/pessoas/painel-ponto-celular'
import { useFeriados } from '@/components/pessoas/use-feriados'
import { useLiberacoesPonto } from '@/hooks/use-liberacoes-ponto'

type Variante = 'ativo' | 'inativo' | 'pendente' | 'reprovado' | 'sucesso' | 'info'
type Aba = 'tratar' | 'digitais' | 'celulares' | 'fiscalizacao' | 'configuracao'
type TipoPendencia = 'falta' | 'marcacao' | 'alerta'
type FiltroPendencia = 'todas' | TipoPendencia

const ROTULO_PENDENCIA: Record<TipoPendencia, { rotulo: string; variante: Variante }> = {
  falta: { rotulo: 'Falta', variante: 'reprovado' },
  marcacao: { rotulo: 'Marcação faltando', variante: 'pendente' },
  alerta: { rotulo: 'Alerta da CLT', variante: 'info' },
}

/** Quantas pendências aparecem antes do botão "Mostrar todas". */
const PENDENCIAS_NA_TELA = 12

function rotuloDia(data: string) {
  const chave = diaDaSemana(data)
  return DIAS_SEMANA.find((d) => d.chave === chave)?.rotulo ?? ''
}

function situacaoDoDia(d: ApuracaoDia, hoje: string, tolerancia: number): { rotulo: string; variante: Variante } {
  if (d.foraDoContrato) return { rotulo: 'Fora do contrato', variante: 'inativo' }
  if (d.ferias) return { rotulo: 'Férias', variante: 'info' }
  if (d.futuro) return { rotulo: '—', variante: 'inativo' }
  if (d.emAberto) return { rotulo: d.data === hoje ? 'Hoje — em andamento' : 'Turno em andamento', variante: 'info' }
  if (d.abonado) return { rotulo: 'Abonado', variante: 'sucesso' }
  if (d.falta) return { rotulo: 'Falta', variante: 'reprovado' }
  if (d.incompleto) return { rotulo: 'Marcação faltando', variante: 'pendente' }
  if (d.previsto === 0 && !d.batidas.length) return { rotulo: d.feriado ? 'Feriado (folga)' : 'Folga', variante: 'inativo' }
  if (d.trabalhoEmFolga) return { rotulo: `Trabalho ${d.feriado ? 'no feriado' : 'na folga'} (100%) ${formatarMinutos(d.saldo)}`, variante: 'info' }
  if (d.atraso > 0) return { rotulo: `Atraso ${d.atraso} min`, variante: 'pendente' }
  if (d.saldo < -tolerancia) return { rotulo: `Faltaram ${formatarMinutos(-d.saldo)}`, variante: 'pendente' }
  if (d.saldo > tolerancia) return { rotulo: `Extra ${formatarMinutos(d.saldo)}`, variante: 'info' }
  return { rotulo: 'OK', variante: 'sucesso' }
}

/** "22:00  02:00 (03/09)": a marcação feita em outro dia do calendário leva a data dela. */
function textoMarcacoes(d: ApuracaoDia) {
  return d.marcacoes.map((m) => (m.data === d.data ? m.hora : `${m.hora} (${dataBr(m.data).slice(0, 5)})`)).join('  ')
}

/** O dia precisa de ação do gestor? */
function diaPendente(d: ApuracaoDia, hoje: string) {
  if (d.foraDoContrato || d.futuro || d.emAberto || d.data === hoje) return false
  return d.falta || d.incompleto || d.alertas.length > 0
}

function Indicador({ rotulo, valor, destaque, ajuda }: { rotulo: string; valor: string; destaque?: 'bom' | 'ruim' | 'atencao'; ajuda?: string }) {
  return (
    <div className="rounded-md border border-border bg-muted/30 p-3">
      <p className="text-xs text-muted-foreground">{rotulo}</p>
      <p className={cn('text-xl font-semibold', destaque === 'ruim' && 'text-destructive', destaque === 'bom' && 'text-emerald-600', destaque === 'atencao' && 'text-amber-700 dark:text-amber-400')}>{valor}</p>
      {ajuda && <p className="text-xs text-muted-foreground">{ajuda}</p>}
    </div>
  )
}

type Pendencia = { funcionario: Funcionario; dia: ApuracaoDia; tipo: TipoPendencia; detalhe: string }

function ConteudoPonto() {
  const pode = useLiberacoesPonto()
  const funcionarios = useColecao<Funcionario>('/funcionarios', 'funcionarios')
  const jornadas = useColecao<Jornada>('/jornadas', 'jornadas')
  const registros = useColecao<RegistroPonto>('/registros-ponto', 'registros')
  const ferias = useColecao<ProgramacaoFerias>('/ferias', 'ferias')
  const configPonto = useConfigPonto()
  const [aba, setAba] = useState<Aba>('tratar')
  const [competencia, setCompetencia] = useState(competenciaAtual())
  const [funcionarioId, setFuncionarioId] = useState('')
  const [filtro, setFiltro] = useState<FiltroPendencia>('todas')
  const [todasPendencias, setTodasPendencias] = useState(false)
  const [mensagem, setMensagem] = useState<{ tipo: 'sucesso' | 'erro'; texto: string } | null>(null)
  const [edicao, setEdicao] = useState<{ funcionario: Funcionario; data: string; batidasVistas: string[]; abonoVisto: string | null } | null>(null)
  const [batidasForm, setBatidasForm] = useState<string[]>([])
  const [abono, setAbono] = useState<TipoAbono | ''>('')
  const [motivo, setMotivo] = useState('')
  const [salvando, setSalvando] = useState(false)
  const [erroEdicao, setErroEdicao] = useState('')

  const podeTratar = pode.marcacao || pode.abonar
  const abas: { chave: Aba; rotulo: string; visivel: boolean }[] = [
    { chave: 'tratar', rotulo: 'Tratar o ponto', visivel: true },
    { chave: 'digitais', rotulo: 'Digitais', visivel: pode.digitaisCadastrar || pode.digitaisExcluir },
    { chave: 'celulares', rotulo: 'Celulares', visivel: pode.celularLink || pode.celularRemover || pode.celularLocal },
    { chave: 'fiscalizacao', rotulo: 'Fiscalização', visivel: pode.exportar || pode.integridade },
    { chave: 'configuracao', rotulo: 'Configuração', visivel: pode.configEmpregador || pode.configMarcacao || pode.configLocal || pode.leitor },
  ]
  const abasVisiveis = abas.filter((a) => a.visivel)
  const abaAtual: Aba = abasVisiveis.some((a) => a.chave === aba) ? aba : 'tratar'

  const hoje = hojeIsoLocal()
  const feriadosDoMes = useFeriados(competencia)
  const ativos = useMemo(
    () =>
      funcionarios.itens
        .filter((f) => !f.externo && (!f.dataDesligamento || f.dataDesligamento >= `${competencia}-01`))
        .sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR')),
    [funcionarios.itens, competencia]
  )

  const apuracoes = useMemo(() => {
    return new Map(
      ativos.map((f) => {
        const jornada = jornadas.itens.find((j) => j.id === f.jornadaId) ?? null
        // Todos os registros da pessoa: o turno que passa da meia-noite no fim do mês termina no mês seguinte.
        const doFuncionario = registros.itens.filter((r) => r.funcionarioId === f.id)
        const apuracao = apurarMes(competencia, doFuncionario, jornada, {
          hoje,
          admissao: f.dataAdmissao,
          desligamento: f.dataDesligamento,
          feriadosFolga: feriadosDoMes.folgaNoMes,
          ferias: ferias.itens.filter((p) => p.funcionarioId === f.id),
        })
        return [f.id, { jornada, apuracao, registros: doFuncionario }] as const
      })
    )
  }, [ativos, jornadas.itens, registros.itens, ferias.itens, competencia, hoje, feriadosDoMes.folgaNoMes])

  const pendencias: Pendencia[] = useMemo(() => {
    const lista: Pendencia[] = []
    for (const f of ativos) {
      const a = apuracoes.get(f.id)
      if (!a) continue
      for (const d of a.apuracao.dias) {
        if (!diaPendente(d, hoje)) continue
        const tipo: TipoPendencia = d.falta ? 'falta' : d.incompleto ? 'marcacao' : 'alerta'
        const detalhe = d.falta ? 'Falta sem justificativa' : d.incompleto ? 'Número ímpar de marcações' : d.alertas.join(' ')
        lista.push({ funcionario: f, dia: d, tipo, detalhe })
      }
    }
    return lista.sort((a, b) => a.dia.data.localeCompare(b.dia.data) || a.funcionario.nome.localeCompare(b.funcionario.nome, 'pt-BR'))
  }, [ativos, apuracoes, hoje])

  const contagem = useMemo(() => {
    const porTipo = { falta: 0, marcacao: 0, alerta: 0 }
    for (const p of pendencias) porTipo[p.tipo]++
    const semJornada = ativos.filter((f) => !apuracoes.get(f.id)?.jornada).length
    return { ...porTipo, semJornada }
  }, [pendencias, ativos, apuracoes])

  const pendenciasFiltradas = filtro === 'todas' ? pendencias : pendencias.filter((p) => p.tipo === filtro)
  const pendenciasNaTela = todasPendencias ? pendenciasFiltradas : pendenciasFiltradas.slice(0, PENDENCIAS_NA_TELA)

  const selecionado = ativos.find((f) => f.id === funcionarioId)
  const detalhe = selecionado ? apuracoes.get(selecionado.id) : undefined
  const carregando = funcionarios.carregando || jornadas.carregando || registros.carregando || ferias.carregando
  const registroEdicao = edicao ? registros.itens.find((r) => r.funcionarioId === edicao.funcionario.id && r.data === edicao.data) : undefined
  const jornadaEdicao = edicao ? apuracoes.get(edicao.funcionario.id)?.jornada ?? null : null
  const turnoNoturno = jornadaPassaDaMeiaNoite(jornadaEdicao)
  const diaSeguinte = edicao ? somarDias(edicao.data, 1) : ''
  const originais = registroEdicao?.originais ?? registroEdicao?.batidas ?? []

  function abrirDia(funcionario: Funcionario, data: string, lista = registros.itens) {
    const r = lista.find((x) => x.funcionarioId === funcionario.id && x.data === data)
    // Guarda o que foi mostrado: o servidor recusa se alguém bateu o ponto (ou abonou) no meio tempo.
    setEdicao({ funcionario, data, batidasVistas: r?.batidas ?? [], abonoVisto: r?.abono?.tipo ?? null })
    setBatidasForm(r?.batidas?.length ? [...r.batidas] : pode.marcacao ? [''] : [])
    setAbono((r?.abono?.tipo as TipoAbono) ?? '')
    setMotivo('')
    setErroEdicao('')
  }

  async function salvarDia(e: FormEvent) {
    e.preventDefault()
    if (!edicao) return
    const preenchidas = batidasForm.map((b) => b.trim()).filter(Boolean)
    const invalida = preenchidas.find((b) => validarBatida(b))
    if (invalida) return setErroEdicao(`${invalida}: ${validarBatida(invalida)}`)
    if (new Set(preenchidas).size !== preenchidas.length) return setErroEdicao('Há marcações repetidas.')
    if (!motivo.trim()) return setErroEdicao('Informe o motivo do ajuste. Ele fica no histórico do ponto.')
    setSalvando(true)
    try {
      await clienteHttp.post('/registros-ponto/ajustar', {
        funcionarioId: edicao.funcionario.id,
        data: edicao.data,
        batidas: ordenarBatidas(preenchidas),
        abono: abono ? { tipo: abono } : null,
        motivo: motivo.trim(),
        batidasVistas: edicao.batidasVistas,
        abonoVisto: edicao.abonoVisto,
      })
      setMensagem({ tipo: 'sucesso', texto: `Ponto de ${edicao.funcionario.nome} em ${dataBr(edicao.data)} ajustado.` })
      setEdicao(null)
      await registros.recarregar()
    } catch (err) {
      // Bateram o ponto com a janela aberta: traz as marcações de agora para conferir (o motivo digitado fica).
      if ((err as { response?: { data?: { pontoMudou?: boolean } } })?.response?.data?.pontoMudou) {
        const { data } = await clienteHttp.get<{ registros?: RegistroPonto[] }>('/registros-ponto').catch(() => ({ data: {} as { registros?: RegistroPonto[] } }))
        if (data.registros) {
          registros.setItens(data.registros)
          abrirDia(edicao.funcionario, edicao.data, data.registros)
          setMotivo(motivo)
        }
      }
      setErroEdicao(mensagemDeErroApi(err, 'Não foi possível salvar o ajuste.'))
    } finally {
      setSalvando(false)
    }
  }

  const filtros: { chave: FiltroPendencia; rotulo: string; total: number }[] = [
    { chave: 'todas', rotulo: 'Todas', total: pendencias.length },
    { chave: 'falta', rotulo: 'Faltas', total: contagem.falta },
    { chave: 'marcacao', rotulo: 'Marcação faltando', total: contagem.marcacao },
    { chave: 'alerta', rotulo: 'Alertas da CLT', total: contagem.alerta },
  ]

  return (
    <div className="space-y-4">
      <CardPadrao
        titulo="Controle de ponto"
        descricao="Gestão do ponto do mês. O colaborador marca no Terminal de ponto ou, quando liberado, pelo próprio celular."
        acoes={
          <Button asChild variant="outline" className="print:hidden">
            <Link href="/terminal-ponto" target="_blank">
              Abrir o terminal de ponto
            </Link>
          </Button>
        }
      >
        {abasVisiveis.length > 1 && (
          <div role="tablist" aria-label="Partes do controle de ponto" className="-mt-1 mb-4 flex gap-1 overflow-x-auto overflow-y-hidden border-b border-border max-sm:flex-wrap print:hidden">
            {abasVisiveis.map((a) => (
              <button
                key={a.chave}
                type="button"
                role="tab"
                id={`aba-ponto-${a.chave}`}
                name={`aba-ponto-${a.chave}`}
                aria-selected={abaAtual === a.chave}
                aria-controls={`painel-ponto-${a.chave}`}
                onClick={() => setAba(a.chave)}
                className={cn(
                  'min-h-11 whitespace-nowrap border-b-2 px-4 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-primary/30',
                  abaAtual === a.chave ? 'border-primary font-semibold text-foreground' : 'border-transparent text-muted-foreground hover:text-foreground'
                )}
              >
                {a.rotulo}
                {a.chave === 'tratar' && pendencias.length > 0 && <span className="ml-1 text-xs font-normal text-destructive">({pendencias.length} pendência{pendencias.length === 1 ? '' : 's'})</span>}
              </button>
            ))}
          </div>
        )}

        {abaAtual === 'tratar' && (
          <div role="tabpanel" id="painel-ponto-tratar" aria-labelledby="aba-ponto-tratar" className="space-y-5">
            {mensagem && <Aviso tipo={mensagem.tipo}>{mensagem.texto}</Aviso>}
            {registros.erro && <Aviso tipo="erro">{registros.erro}</Aviso>}
            {ferias.erro && <Aviso tipo="erro">Férias não carregadas ({ferias.erro}): dias de férias podem aparecer como falta.</Aviso>}

            <div className="flex flex-wrap items-end gap-3 print:hidden">
              <SeletorCompetencia valor={competencia} aoMudar={setCompetencia} />
              <SelectNativo
                className="min-w-[min(16rem,100%)]"
                rotulo="Funcionário"
                name="funcionarioDetalhe"
                valor={funcionarioId}
                aoMudar={setFuncionarioId}
                opcoes={ativos.map((f) => ({ valor: f.id, rotulo: f.nome }))}
                placeholder="Todos (resumo do mês)"
              />
              {selecionado && (
                <Button type="button" variant="outline" name="voltar-resumo" onClick={() => setFuncionarioId('')}>
                  ← Voltar ao resumo
                </Button>
              )}
            </div>

            {!podeTratar && <SoConsulta>ajustar marcações nem abonar faltas</SoConsulta>}

            {!selecionado && (
              <>
                <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                  <Indicador rotulo={`Pendências em ${nomeCompetencia(competencia)}`} valor={carregando ? '…' : String(pendencias.length)} destaque={pendencias.length ? 'ruim' : 'bom'} ajuda={pendencias.length ? 'Dias que pedem ação do gestor' : 'Nada para tratar'} />
                  <Indicador rotulo="Faltas sem justificativa" valor={carregando ? '…' : String(contagem.falta)} destaque={contagem.falta ? 'ruim' : undefined} />
                  <Indicador rotulo="Dias com marcação faltando" valor={carregando ? '…' : String(contagem.marcacao)} destaque={contagem.marcacao ? 'atencao' : undefined} />
                  <Indicador rotulo="Funcionários sem jornada" valor={carregando ? '…' : String(contagem.semJornada)} destaque={contagem.semJornada ? 'atencao' : undefined} ajuda={contagem.semJornada ? 'Defina a jornada no cadastro do funcionário' : undefined} />
                </div>

                <section aria-labelledby="titulo-pendencias" className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 id="titulo-pendencias" className="text-sm font-semibold">
                      Pendências para tratar ({pendencias.length})
                    </h3>
                    {pendencias.length > 0 && (
                      <div className="flex flex-wrap gap-1" role="group" aria-label="Filtrar pendências por tipo">
                        {filtros.map((f) => (
                          <Button
                            key={f.chave}
                            type="button"
                            size="sm"
                            variant={filtro === f.chave ? 'default' : 'outline'}
                            name={`filtro-pendencia-${f.chave}`}
                            aria-pressed={filtro === f.chave}
                            disabled={f.total === 0 && f.chave !== 'todas'}
                            onClick={() => {
                              setFiltro(f.chave)
                              setTodasPendencias(false)
                            }}
                          >
                            {f.rotulo} ({f.total})
                          </Button>
                        ))}
                      </div>
                    )}
                  </div>
                  {!carregando && !pendencias.length && <Aviso tipo="sucesso">Nenhuma pendência em {nomeCompetencia(competencia)}.</Aviso>}
                  {pendencias.length > 0 && (
                    <div className="overflow-x-auto rounded-md border border-border">
                      <table className="w-full min-w-[680px] text-sm">
                        <thead>
                          <tr className="border-b border-border bg-muted/50">
                            <Th>Dia</Th>
                            <Th>Funcionário</Th>
                            <Th>Marcações</Th>
                            <Th>Pendência</Th>
                            <Th>Ação</Th>
                          </tr>
                        </thead>
                        <tbody>
                          {pendenciasNaTela.map((p) => (
                            <tr key={`${p.funcionario.id}-${p.dia.data}`} className="border-b border-border align-top last:border-0">
                              <td className="whitespace-nowrap px-2 py-2">
                                {dataBr(p.dia.data)} <span className="text-muted-foreground">{rotuloDia(p.dia.data)}</span>
                              </td>
                              <td className="px-2 py-2 font-medium">{p.funcionario.nome}</td>
                              <td className="px-2 py-2 font-mono text-xs">{textoMarcacoes(p.dia) || '—'}</td>
                              <td className="px-2 py-2">
                                <BadgeStatus variante={ROTULO_PENDENCIA[p.tipo].variante}>{ROTULO_PENDENCIA[p.tipo].rotulo}</BadgeStatus>
                                {p.tipo !== 'falta' && <p className="mt-1 text-xs text-muted-foreground">{p.detalhe}</p>}
                              </td>
                              <td className="px-2 py-2">
                                <Button type="button" variant="outline" size="sm" onClick={() => abrirDia(p.funcionario, p.dia.data)} aria-label={`${podeTratar ? 'Tratar' : 'Ver'} pendência de ${p.funcionario.nome} em ${dataBr(p.dia.data)}`}>
                                  {podeTratar ? 'Tratar' : 'Ver o dia'}
                                </Button>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                  {pendenciasFiltradas.length > PENDENCIAS_NA_TELA && (
                    <Button type="button" variant="outline" size="sm" name="mostrar-todas-pendencias" onClick={() => setTodasPendencias((v) => !v)}>
                      {todasPendencias ? `Mostrar só as ${PENDENCIAS_NA_TELA} primeiras` : `Mostrar todas (${pendenciasFiltradas.length})`}
                    </Button>
                  )}
                </section>

                <section aria-labelledby="titulo-resumo" className="space-y-3">
                  <h3 id="titulo-resumo" className="text-sm font-semibold">
                    Resumo por funcionário — {nomeCompetencia(competencia)}
                  </h3>
                  <div className="overflow-x-auto rounded-md border border-border">
                    <table className="w-full min-w-[760px] text-sm">
                      <thead>
                        <tr className="border-b border-border bg-muted/50">
                          <Th>Funcionário</Th>
                          <Th>Dias trab.</Th>
                          <Th>Faltas / abonos</Th>
                          <Th>Pendências</Th>
                          <Th>Extras e noturno</Th>
                          <Th>Saldo</Th>
                          <Th>Ação</Th>
                        </tr>
                      </thead>
                      <tbody>
                        {carregando && <LinhasCarregando colunas={7} />}
                        {!carregando && !ativos.length && <LinhaVazia colunas={7}>Nenhum funcionário cadastrado.</LinhaVazia>}
                        {!carregando &&
                          ativos.map((f) => {
                            const a = apuracoes.get(f.id)
                            if (!a) return null
                            const { jornada, apuracao } = a
                            const extras: string[] = []
                            if (apuracao.compensacao === 'banco_horas') extras.push(`Banco ${apuracao.bancoHoras > 0 ? '+' : ''}${formatarMinutos(apuracao.bancoHoras)}`)
                            else if (apuracao.extras) extras.push(`50%: ${formatarMinutos(apuracao.extras)}`)
                            if (apuracao.extras100) extras.push(`100%: ${formatarMinutos(apuracao.extras100)}`)
                            if (apuracao.noturno) extras.push(`Noturno: ${formatarMinutos(apuracao.noturno)}`)
                            const pendentes: string[] = []
                            if (apuracao.incompletos) pendentes.push(`${apuracao.incompletos} marcação faltando`)
                            if (apuracao.diasComAlerta) pendentes.push(`${apuracao.diasComAlerta} alerta${apuracao.diasComAlerta === 1 ? '' : 's'} da CLT`)
                            if (apuracao.diasComAtraso) pendentes.push(`${apuracao.diasComAtraso} atraso${apuracao.diasComAtraso === 1 ? '' : 's'}`)
                            return (
                              <tr key={f.id} className="border-b border-border align-top last:border-0">
                                <td className="px-2 py-2">
                                  <p className="font-medium">{f.nome}</p>
                                  <p className={cn('text-xs', jornada ? 'text-muted-foreground' : 'text-amber-700 dark:text-amber-400')}>{jornada?.nome ?? 'Sem jornada'}</p>
                                </td>
                                <td className="px-2 py-2">{apuracao.diasTrabalhados}</td>
                                <td className="whitespace-nowrap px-2 py-2">
                                  <span className={cn(apuracao.faltas && 'font-semibold text-destructive')}>{apuracao.faltas}</span> / {apuracao.abonos}
                                </td>
                                <td className={cn('px-2 py-2 text-xs', pendentes.length ? 'text-amber-700 dark:text-amber-400' : 'text-muted-foreground')}>{pendentes.join(' · ') || 'Nenhuma'}</td>
                                <td className="px-2 py-2 text-xs">{extras.join(' · ') || '—'}</td>
                                <td className={cn('whitespace-nowrap px-2 py-2 font-medium', apuracao.saldo < 0 ? 'text-destructive' : 'text-emerald-600')}>
                                  {apuracao.saldo > 0 ? '+' : ''}
                                  {formatarMinutos(apuracao.saldo)}
                                </td>
                                <td className="px-2 py-2">
                                  <Button type="button" variant="outline" size="sm" name={`ver-espelho-${f.id}`} onClick={() => setFuncionarioId(f.id)} aria-label={`Ver espelho do ponto de ${f.nome}`}>
                                    Ver espelho
                                  </Button>
                                </td>
                              </tr>
                            )
                          })}
                      </tbody>
                    </table>
                  </div>
                </section>
              </>
            )}

            {selecionado && detalhe && (
              <section aria-labelledby="titulo-espelho" className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 id="titulo-espelho" className="font-semibold">
                      Espelho do ponto — {selecionado.nome} — {nomeCompetencia(competencia)}
                    </h3>
                    <p className="text-sm text-muted-foreground">
                      {detalhe.jornada ? `${detalhe.jornada.nome}: ${resumoJornada(detalhe.jornada)}` : 'Sem jornada definida — escolha uma no cadastro do funcionário.'}
                    </p>
                  </div>
                  <Button type="button" variant="outline" name="imprimir-espelho" className="print:hidden" onClick={() => window.print()}>
                    Imprimir espelho
                  </Button>
                </div>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-8">
                  <Indicador rotulo="Trabalhado" valor={formatarMinutos(detalhe.apuracao.trabalhado)} />
                  <Indicador rotulo="Previsto até hoje" valor={formatarMinutos(detalhe.apuracao.previsto)} />
                  <Indicador rotulo="Saldo" valor={`${detalhe.apuracao.saldo > 0 ? '+' : ''}${formatarMinutos(detalhe.apuracao.saldo)}`} destaque={detalhe.apuracao.saldo < 0 ? 'ruim' : 'bom'} />
                  {detalhe.apuracao.compensacao === 'banco_horas' ? (
                    <Indicador
                      rotulo="Banco de horas no mês"
                      valor={`${detalhe.apuracao.bancoHoras > 0 ? '+' : ''}${formatarMinutos(detalhe.apuracao.bancoHoras)}`}
                      destaque={detalhe.apuracao.bancoHoras < 0 ? 'ruim' : 'bom'}
                    />
                  ) : (
                    <Indicador rotulo="Extras 50%" valor={formatarMinutos(detalhe.apuracao.extras)} />
                  )}
                  <Indicador rotulo="Extras 100% (folga)" valor={formatarMinutos(detalhe.apuracao.extras100)} />
                  <Indicador rotulo="Noturno (22h–5h)" valor={formatarMinutos(detalhe.apuracao.noturno)} />
                  <Indicador rotulo="Faltas" valor={String(detalhe.apuracao.faltas)} destaque={detalhe.apuracao.faltas ? 'ruim' : undefined} />
                  <Indicador rotulo="Abonos" valor={String(detalhe.apuracao.abonos)} />
                </div>
                <div className="overflow-x-auto rounded-md border border-border">
                  <table className="w-full min-w-[820px] text-sm">
                    <thead>
                      <tr className="border-b border-border bg-muted/50">
                        <Th>Dia</Th>
                        <Th>Marcações</Th>
                        <Th>Previsto</Th>
                        <Th>Trabalhado</Th>
                        <Th>Saldo</Th>
                        <Th>Situação</Th>
                        <Th className="print:hidden">Ação</Th>
                      </tr>
                    </thead>
                    <tbody>
                      {detalhe.apuracao.dias.map((d) => {
                        const s = situacaoDoDia(d, hoje, detalhe.jornada?.toleranciaMinutos ?? 0)
                        const editavel = !d.foraDoContrato && d.data <= hoje
                        const diasDoTurno = [d.data, ...d.marcacoes.map((m) => m.data)]
                        const ajustado = detalhe.registros.some((r) => diasDoTurno.includes(r.data) && (r.ajustes?.length ?? 0) > 0)
                        return (
                          <tr key={d.data} className={cn('border-b border-border align-top last:border-0', !editavel && 'text-muted-foreground')}>
                            <td className="whitespace-nowrap px-2 py-2">
                              {dataBr(d.data)} <span className="text-muted-foreground">{rotuloDia(d.data)}</span>
                            </td>
                            <td className="px-2 py-2 font-mono text-xs">
                              {textoMarcacoes(d) || '—'}
                              {ajustado && <span className="ml-2 font-sans text-amber-700 dark:text-amber-400">(ajustado)</span>}
                            </td>
                            <td className="px-2 py-2">{d.previsto ? formatarMinutos(d.previsto) : '—'}</td>
                            <td className="px-2 py-2">{d.trabalhado ? formatarMinutos(d.trabalhado) : '—'}</td>
                            <td className={cn('px-2 py-2', d.saldo < 0 && 'text-destructive', d.saldo > 0 && 'text-emerald-600')}>
                              {d.saldo ? `${d.saldo > 0 ? '+' : ''}${formatarMinutos(d.saldo)}` : '—'}
                            </td>
                            <td className="px-2 py-2">
                              <BadgeStatus variante={s.variante}>{s.rotulo}</BadgeStatus>
                              {d.noturno > 0 && <p className="mt-1 text-xs text-muted-foreground">Noturno: {formatarMinutos(d.noturno)}</p>}
                              {d.alertas.map((alerta) => (
                                <p key={alerta} className="mt-1 text-xs text-amber-700 dark:text-amber-400">Atenção: {alerta}</p>
                              ))}
                            </td>
                            <td className="px-2 py-2 print:hidden">
                              {editavel && (
                                <Button type="button" variant="outline" size="sm" name={`ajustar-dia-${d.data}`} onClick={() => abrirDia(selecionado, d.data)} aria-label={`${podeTratar ? 'Ajustar' : 'Ver'} ponto de ${dataBr(d.data)}`}>
                                  {podeTratar ? 'Ajustar' : 'Ver o dia'}
                                </Button>
                              )}
                            </td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
              </section>
            )}
          </div>
        )}

        {abaAtual === 'digitais' && (
          <div role="tabpanel" id="painel-ponto-digitais" aria-labelledby="aba-ponto-digitais">
            <PainelDigitais funcionarios={ativos} simuladorLiberado={!!configPonto.dados?.config.permitirSimulador} pode={pode} />
          </div>
        )}
        {abaAtual === 'celulares' && (
          <div role="tabpanel" id="painel-ponto-celulares" aria-labelledby="aba-ponto-celulares" className="space-y-4">
            <div className="max-w-xs print:hidden">
              <SeletorCompetencia valor={competencia} aoMudar={setCompetencia} rotulo="Mês das marcações" name="competencia-celulares" />
            </div>
            <PainelPontoCelular funcionarios={ativos} competencia={competencia} permitido={!!configPonto.dados?.config.permitirCelular} pode={pode} />
          </div>
        )}
        {abaAtual === 'fiscalizacao' && (
          <div role="tabpanel" id="painel-ponto-fiscalizacao" aria-labelledby="aba-ponto-fiscalizacao">
            <PainelFiscalizacao estado={configPonto} competencia={competencia} pode={pode} />
          </div>
        )}
        {abaAtual === 'configuracao' && (
          <div role="tabpanel" id="painel-ponto-configuracao" aria-labelledby="aba-ponto-configuracao">
            <PainelConfiguracaoPonto estado={configPonto} pode={pode} />
          </div>
        )}
      </CardPadrao>

      <Modal
        aberto={!!edicao}
        aoFechar={() => !salvando && setEdicao(null)}
        titulo={edicao ? `${podeTratar ? 'Ajustar ponto' : 'Ponto do dia'} — ${edicao.funcionario.nome} — ${dataBr(edicao.data)} (${rotuloDia(edicao.data)})` : ''}
        descricao="As marcações originais continuam guardadas: o ajuste inclui as que faltam ou desconsidera as erradas, sempre com motivo."
        largura="2xl"
        rodape={
          <>
            <Button type="button" variant="outline" onClick={() => setEdicao(null)} disabled={salvando}>
              {podeTratar ? 'Cancelar' : 'Fechar'}
            </Button>
            {podeTratar && (
              <BotaoPrimario type="submit" form="form-ajuste-ponto" disabled={salvando}>
                {salvando ? 'Salvando...' : 'Salvar ajuste'}
              </BotaoPrimario>
            )}
          </>
        }
      >
        <form id="form-ajuste-ponto" onSubmit={salvarDia} noValidate className="space-y-4">
          {erroEdicao && <Aviso tipo="erro">{erroEdicao}</Aviso>}
          {!podeTratar && <SoConsulta>ajustar marcações nem abonar faltas</SoConsulta>}
          {edicao && turnoNoturno && (
            <Aviso>
              Esta jornada passa da meia-noite. Aqui aparecem as marcações feitas em {dataBr(edicao.data)}, inclusive a saída da madrugada do turno anterior.
              A saída do turno que começou em {dataBr(edicao.data)} fica no dia {dataBr(diaSeguinte)}.
              {diaSeguinte <= hoje && (
                <Button type="button" variant="outline" size="sm" className="mt-2 block" name="abrir-dia-seguinte" disabled={salvando} onClick={() => abrirDia(edicao.funcionario, diaSeguinte)}>
                  Abrir o dia {dataBr(diaSeguinte)}
                </Button>
              )}
            </Aviso>
          )}
          <div className="grid gap-4 md:grid-cols-2">
            <div className="space-y-2 rounded-md border border-border bg-muted/30 p-3 text-sm">
              <p className="font-medium">Marcações originais (registrador)</p>
              {originais.length ? (
                <ul className="space-y-1">
                  {originais.map((h) => {
                    const nsr = registroEdicao?.nsr?.[h]
                    return (
                      <li key={h} className="flex flex-wrap items-center gap-x-2 font-mono text-xs">
                        <span>{h}</span>
                        {nsr ? <span className="text-muted-foreground">NSR {nsr}</span> : null}
                        {nsr && pode.comprovantes ? (
                          <Link href={`/comprovante-ponto?nsr=${nsr}&origem=gestao`} target="_blank" className="font-sans underline" aria-label={`Abrir o comprovante da marcação das ${h}`}>
                            Comprovante
                          </Link>
                        ) : null}
                      </li>
                    )
                  })}
                </ul>
              ) : (
                <p className="text-xs text-muted-foreground">Nenhuma marcação no registrador.</p>
              )}
              {registroEdicao?.abono && (
                <p className="border-t border-border pt-2 text-xs text-muted-foreground">
                  Abono atual: {TIPOS_ABONO.find((t) => t.valor === registroEdicao.abono?.tipo)?.rotulo} — {registroEdicao.abono.motivo} ({registroEdicao.abono.por})
                </p>
              )}
            </div>

            <fieldset className="space-y-2" disabled={!pode.marcacao}>
              <legend className="text-sm font-medium">Marcações que valem</legend>
              {pode.marcacao ? (
                <p className="text-xs text-muted-foreground">{turnoNoturno ? 'Todas as marcações deste dia do calendário, em ordem de hora.' : 'Ordem: entrada, saída para intervalo, volta, saída.'} Remover uma marcação original a desconsidera (não apaga).</p>
              ) : (
                podeTratar && <SoConsulta>incluir nem desconsiderar marcação</SoConsulta>
              )}
              {!batidasForm.length && <p className="text-xs text-muted-foreground">Nenhuma marcação neste dia.</p>}
              {batidasForm.map((b, i) => (
                <div key={i} className="flex items-end gap-2">
                  <div className="space-y-1.5">
                    <label htmlFor={`batida-${i}`} className="block text-sm font-medium">
                      {turnoNoturno ? `Marcação ${i + 1}` : `${i % 2 === 0 ? 'Entrada' : 'Saída'} ${Math.floor(i / 2) + 1}`}
                    </label>
                    <input id={`batida-${i}`} name={`batida-${i}`} type="time" value={b} onChange={(e) => setBatidasForm((l) => l.map((x, idx) => (idx === i ? e.target.value : x)))} className={cn(classesCampo, 'w-36')} />
                  </div>
                  {pode.marcacao && (
                    <Button type="button" variant="ghost" size="sm" name={`remover-batida-${i}`} onClick={() => setBatidasForm((l) => l.filter((_, idx) => idx !== i))} aria-label={`Remover marcação ${i + 1}`}>
                      Remover
                    </Button>
                  )}
                </div>
              ))}
              {pode.marcacao && (
                <Button type="button" variant="outline" size="sm" name="incluir-batida" onClick={() => setBatidasForm((l) => [...l, ''])}>
                  + Marcação
                </Button>
              )}
            </fieldset>
          </div>

          <SelectNativo
            rotulo="Abono do dia (falta ou atraso justificado)"
            name="abono"
            valor={abono}
            aoMudar={(v) => setAbono(v as TipoAbono | '')}
            opcoes={TIPOS_ABONO.map((t) => ({ valor: t.valor, rotulo: t.rotulo }))}
            placeholder="Sem abono"
            disabled={!pode.abonar}
            dica={pode.abonar ? 'Dia abonado não desconta salário nem o descanso semanal (DSR).' : 'Só consulta: seu cargo não libera abonar falta ou atraso.'}
          />
          {podeTratar && <AreaTexto rotulo="Motivo do ajuste (obrigatório)" name="motivo" valor={motivo} aoMudar={setMotivo} placeholder="Ex.: esqueceu de marcar a saída; atestado médico de 1 dia" />}

          {(registroEdicao?.ajustes?.length ?? 0) > 0 && (
            <div className="rounded-md border border-border p-3 text-xs">
              <p className="mb-1 text-sm font-medium">Histórico de ajustes</p>
              <ul className="space-y-1">
                {registroEdicao!.ajustes!.map((a, i) => (
                  <li key={i}>
                    {new Date(a.em).toLocaleString('pt-BR')} — {a.por}: {a.tipo === 'inclusao' ? 'incluiu' : 'desconsiderou'} {a.hora} · {a.motivo}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </form>
      </Modal>
    </div>
  )
}

export default function PaginaControlePonto() {
  return (
    <ProtegerRota chaveDaPagina="controle-ponto">
      <ConteudoPonto />
    </ProtegerRota>
  )
}
