'use client'

/**
 * Pessoas › Férias — saldo de cada funcionário por período aquisitivo e programação
 * das férias (até 3 partes, uma com 14+ dias, venda de até 10 dias).
 */
import { FormEvent, useEffect, useMemo, useState } from 'react'
import { ProtegerRota } from '@/components/compartilhado/proteger-rota'
import { LinhaTabelaClicavel } from '@/components/compartilhado/linha-tabela-clicavel'
import { BadgeStatus } from '@/components/ui/badge-status'
import { BotaoPrimario } from '@/components/ui/botao-primario'
import { Button } from '@/components/ui/button'
import { CardPadrao } from '@/components/ui/card-padrao'
import { InputPadrao } from '@/components/ui/input-padrao'
import { Modal } from '@/components/ui/modal'
import { useFolgasDesde } from '@/components/pessoas/use-feriados'
import { clienteHttp } from '@/services/api'
import { cn } from '@/lib/utils'
import { Aviso, LinhaVazia, LinhasCarregando, SelectNativo, Th, dataBr, hojeIsoLocal, mensagemDeErroApi, useColecao } from '@/components/pessoas/comum'
import {
  ROTULO_STATUS_FERIAS,
  avisosProgramacao,
  dataPagamentoFerias,
  faltasNoPeriodo,
  fimDasFerias,
  inicioDoUsoDoPonto,
  maximoAbono,
  valorEstimadoFerias,
  periodosAquisitivos,
  statusProgramacao,
  validarProgramacao,
  type PeriodoAquisitivo,
  type ProgramacaoFerias,
} from '@/lib/rh/ferias'
import { aindaTrabalha } from '@/lib/rh/admissao'
import type { Funcionario } from '@/lib/funcionarios'
import type { Jornada } from '@/lib/rh/jornadas'
import type { RegistroPonto } from '@/lib/rh/ponto'
import { CONFIG_FOLHA_PADRAO, formatarMoeda, regraDoCargo, salarioDaRegra, type ConfigFolha, type RegraSalario } from '@/lib/rh/folha'

type FormProgramacao = { periodoAquisitivoInicio: string; inicio: string; dias: string; abonoDias: string; observacao: string }
const FORM_VAZIO: FormProgramacao = { periodoAquisitivoInicio: '', inicio: '', dias: '30', abonoDias: '0', observacao: '' }

function ConteudoFerias() {
  const funcionarios = useColecao<Funcionario>('/funcionarios', 'funcionarios')
  const ferias = useColecao<ProgramacaoFerias>('/ferias', 'ferias')
  const jornadas = useColecao<Jornada>('/jornadas', 'jornadas')
  const registros = useColecao<RegistroPonto>('/registros-ponto', 'registros')
  const regrasSalario = useColecao<RegraSalario>('/regras-salario', 'regras')
  const [configFolha, setConfigFolha] = useState<ConfigFolha>(CONFIG_FOLHA_PADRAO)
  useEffect(() => {
    clienteHttp
      .get<{ config?: ConfigFolha }>('/configuracoes-rh')
      .then(({ data }) => data.config && setConfigFolha(data.config))
      .catch(() => undefined)
  }, [])
  const [selecionadoId, setSelecionadoId] = useState<string | null>(null)
  const [form, setForm] = useState<FormProgramacao>(FORM_VAZIO)
  const [tentou, setTentou] = useState(false)
  const [salvando, setSalvando] = useState(false)
  const [erro, setErro] = useState('')
  const [mensagem, setMensagem] = useState('')
  const hoje = hojeIsoLocal()
  // As faltas só contam a partir da primeira marcação: basta carregar os feriados desde esse ano.
  const feriadosFolga = useFolgasDesde(Number((inicioDoUsoDoPonto(registros.itens) ?? hoje).slice(0, 4)))

  const resumo = useMemo(
    () =>
      funcionarios.itens
        .filter((f) => f.dataAdmissao && aindaTrabalha(f, hoje))
        .map((f) => {
          const progs = ferias.itens.filter((p) => p.funcionarioId === f.id)
          const jornada = jornadas.itens.find((j) => j.id === f.jornadaId) ?? null
          const doFuncionario = registros.itens.filter((r) => r.funcionarioId === f.id)
          const periodos = periodosAquisitivos(f.dataAdmissao, hoje, progs, f.dataDesligamento, (inicio, fim) =>
            faltasNoPeriodo(doFuncionario, jornada, inicio, fim, { hoje, admissao: f.dataAdmissao, desligamento: f.dataDesligamento, feriadosFolga, ferias: progs })
          )
          const completos = periodos.filter((p) => p.completo)
          const saldo = completos.reduce((s, p) => s + Math.max(0, p.saldo), 0)
          const vencidos = periodos.filter((p) => p.vencido).length
          const proxima = progs.filter((p) => statusProgramacao(p, hoje) !== 'concluida').sort((a, b) => a.inicio.localeCompare(b.inicio))[0]
          const emFerias = progs.some((p) => statusProgramacao(p, hoje) === 'em_gozo')
          const limiteMaisProximo = completos.filter((p) => p.saldo > 0).map((p) => p.limiteConcessivo).sort()[0]
          return { f, progs, periodos, saldo, vencidos, proxima, emFerias, limiteMaisProximo, usoDoPonto: inicioDoUsoDoPonto(doFuncionario) }
        })
        .sort((a, b) => b.vencidos - a.vencidos || (a.limiteMaisProximo ?? '9999').localeCompare(b.limiteMaisProximo ?? '9999')),
    [funcionarios.itens, ferias.itens, jornadas.itens, registros.itens, hoje, feriadosFolga]
  )

  const atual = resumo.find((r) => r.f.id === selecionadoId)
  const periodoEscolhido: PeriodoAquisitivo | undefined = atual?.periodos.find((p) => p.inicio === form.periodoAquisitivoInicio)
  const nova = {
    funcionarioId: selecionadoId ?? '',
    periodoAquisitivoInicio: form.periodoAquisitivoInicio,
    inicio: form.inicio,
    dias: Number(form.dias),
    abonoDias: Number(form.abonoDias || 0),
    observacao: form.observacao.trim() || null,
  }
  const errosProgramacao = atual ? validarProgramacao(nova, periodoEscolhido, periodoEscolhido?.programacoes ?? [], atual.progs) : []
  const avisos = atual ? avisosProgramacao(nova, periodoEscolhido, hoje) : []
  // Salário da regra de salário do cargo (Pessoas › Salários): é o único lugar onde o salário fica.
  const salarioAtual = atual ? salarioDaRegra(regraDoCargo(regrasSalario.itens, atual.f.cargoId), configFolha) : 0
  const estimativa = salarioAtual > 0 && nova.dias > 0 ? valorEstimadoFerias(salarioAtual, nova.dias, nova.abonoDias) : null
  const abonoMax = periodoEscolhido ? maximoAbono(periodoEscolhido.direito) : 10

  function abrir(id: string) {
    const r = resumo.find((x) => x.f.id === id)
    const primeiroComSaldo = r?.periodos.find((p) => p.saldo > 0)
    setSelecionadoId(id)
    setForm({ ...FORM_VAZIO, periodoAquisitivoInicio: primeiroComSaldo?.inicio ?? '', dias: String(Math.min(30, primeiroComSaldo?.saldo ?? 30)) })
    setTentou(false)
    setErro('')
  }

  async function programar(e: FormEvent) {
    e.preventDefault()
    setTentou(true)
    if (errosProgramacao.length) return setErro('Ajuste a programação conforme os avisos.')
    setSalvando(true)
    setErro('')
    try {
      await clienteHttp.post('/ferias', nova)
      setMensagem(`Férias de ${atual?.f.nome} programadas: ${dataBr(nova.inicio)} a ${dataBr(fimDasFerias(nova.inicio, nova.dias))}.`)
      setForm((f) => ({ ...f, inicio: '', observacao: '' }))
      setTentou(false)
      await ferias.recarregar()
    } catch (err) {
      setErro(mensagemDeErroApi(err, 'Não foi possível programar as férias.'))
    } finally {
      setSalvando(false)
    }
  }

  async function cancelar(p: ProgramacaoFerias) {
    setSalvando(true)
    try {
      await clienteHttp.delete(`/ferias/${p.id}`)
      setMensagem(`Programação de ${dataBr(p.inicio)} cancelada.`)
      await ferias.recarregar()
    } catch (err) {
      setErro(mensagemDeErroApi(err, 'Não foi possível cancelar.'))
    } finally {
      setSalvando(false)
    }
  }

  return (
    <div className="space-y-4">
      {mensagem && <Aviso tipo="sucesso">{mensagem}</Aviso>}
      <CardPadrao titulo="Férias" descricao="Saldo de férias por funcionário. Os com férias vencidas ou perto do limite aparecem primeiro.">
        {ferias.erro && <Aviso tipo="erro" className="mb-3">{ferias.erro}</Aviso>}
        <div className="overflow-x-auto rounded-md border border-border">
          <table className="w-full min-w-[820px] text-sm">
            <thead>
              <tr className="border-b border-border bg-muted/50">
                <Th>Funcionário</Th>
                <Th>Admissão</Th>
                <Th>Saldo disponível</Th>
                <Th>Tirar até</Th>
                <Th>Próximas férias</Th>
                <Th>Situação</Th>
              </tr>
            </thead>
            <tbody>
              {(funcionarios.carregando || ferias.carregando) && <LinhasCarregando colunas={6} />}
              {!funcionarios.carregando && !resumo.length && <LinhaVazia colunas={6}>Nenhum funcionário ativo com data de admissão.</LinhaVazia>}
              {!funcionarios.carregando &&
                resumo.map((r) => (
                  <LinhaTabelaClicavel key={r.f.id} aoClicar={() => abrir(r.f.id)} ariaLabel={`Abrir férias de ${r.f.nome}`}>
                    <td className="px-2 py-2 font-medium">{r.f.nome}</td>
                    <td className="px-2 py-2 text-muted-foreground">{dataBr(r.f.dataAdmissao)}</td>
                    <td className="px-2 py-2">{r.saldo} dias</td>
                    <td className={cn('px-2 py-2', r.vencidos && 'font-semibold text-destructive')}>{r.limiteMaisProximo ? dataBr(r.limiteMaisProximo) : '—'}</td>
                    <td className="px-2 py-2 text-muted-foreground">
                      {r.proxima ? `${dataBr(r.proxima.inicio)} a ${dataBr(fimDasFerias(r.proxima.inicio, r.proxima.dias))}` : '—'}
                    </td>
                    <td className="px-2 py-2">
                      {r.emFerias ? (
                        <BadgeStatus variante="aguardando">Em férias</BadgeStatus>
                      ) : r.vencidos ? (
                        <BadgeStatus variante="reprovado">Férias vencidas</BadgeStatus>
                      ) : r.saldo > 0 ? (
                        <BadgeStatus variante="pendente">Com saldo</BadgeStatus>
                      ) : (
                        <BadgeStatus variante="sucesso">Em dia</BadgeStatus>
                      )}
                    </td>
                  </LinhaTabelaClicavel>
                ))}
            </tbody>
          </table>
        </div>
      </CardPadrao>

      <Modal aberto={!!atual} aoFechar={() => !salvando && setSelecionadoId(null)} titulo={atual ? `Férias — ${atual.f.nome}` : ''} largura="4xl"
        rodape={<Button type="button" variant="outline" onClick={() => setSelecionadoId(null)} disabled={salvando}>Fechar</Button>}>
        {atual && (
          <div className="space-y-5">
            {erro && <Aviso tipo="erro">{erro}</Aviso>}
            <div className="overflow-x-auto rounded-md border border-border">
              <table className="w-full min-w-[720px] text-sm">
                <thead>
                  <tr className="border-b border-border bg-muted/50">
                    <Th>Período aquisitivo</Th>
                    <Th>Tirar até</Th>
                    <Th>Faltas / direito</Th>
                    <Th>Usados</Th>
                    <Th>Saldo</Th>
                    <Th>Programações</Th>
                  </tr>
                </thead>
                <tbody>
                  {atual.periodos.map((p) => (
                    <tr key={p.inicio} className="border-b border-border align-top last:border-0">
                      <td className="px-2 py-2">
                        {dataBr(p.inicio)} a {dataBr(p.fim)}
                        {!p.completo && <span className="block text-xs text-muted-foreground">em formação (pode antecipar)</span>}
                      </td>
                      <td className={cn('px-2 py-2', p.vencido && 'font-semibold text-destructive')}>{dataBr(p.limiteConcessivo)}{p.vencido && ' — vencido (pagar em dobro, art. 137)'}</td>
                      <td className="px-2 py-2">{p.faltas} falta{p.faltas === 1 ? '' : 's'} · {p.direito} dias</td>
                      <td className="px-2 py-2">{p.usados}</td>
                      <td className="px-2 py-2 font-medium">{p.saldo}</td>
                      <td className="px-2 py-2">
                        {p.programacoes.length === 0 && <span className="text-muted-foreground">—</span>}
                        {p.programacoes.map((pr) => {
                          const st = statusProgramacao(pr, hoje)
                          return (
                            <div key={pr.id} className="mb-1 flex flex-wrap items-center gap-2">
                              <span>
                                {dataBr(pr.inicio)} a {dataBr(fimDasFerias(pr.inicio, pr.dias))} ({pr.dias}d{pr.abonoDias ? ` + ${pr.abonoDias} vendidos` : ''})
                              </span>
                              <BadgeStatus variante={st === 'concluida' ? 'inativo' : st === 'em_gozo' ? 'aguardando' : 'pendente'}>{ROTULO_STATUS_FERIAS[st]}</BadgeStatus>
                              {st === 'programada' && (
                                <Button type="button" variant="ghost" size="sm" onClick={() => cancelar(pr)} disabled={salvando}>
                                  Cancelar
                                </Button>
                              )}
                            </div>
                          )
                        })}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="text-xs text-muted-foreground">
              {atual.usoDoPonto
                ? `Faltas contadas pelo ponto desde ${dataBr(atual.usoDoPonto)}, a primeira marcação deste funcionário. Feriados de folga e dias de férias não contam.`
                : 'Este funcionário ainda não tem marcação de ponto: nenhuma falta foi contada.'}
            </p>

            <form onSubmit={programar} noValidate className="space-y-3 rounded-md border border-border p-3">
              <p className="text-sm font-semibold">Programar férias</p>
              <div className="grid gap-3 sm:grid-cols-4">
                <SelectNativo
                  className="sm:col-span-2"
                  rotulo="Período aquisitivo"
                  name="periodoAquisitivoInicio"
                  valor={form.periodoAquisitivoInicio}
                  aoMudar={(v) => setForm((f) => ({ ...f, periodoAquisitivoInicio: v }))}
                  opcoes={atual.periodos.filter((p) => p.saldo > 0).map((p) => ({ valor: p.inicio, rotulo: `${dataBr(p.inicio)} a ${dataBr(p.fim)} — saldo ${p.saldo} dias` }))}
                />
                <InputPadrao rotulo="Início" name="inicio" type="date" value={form.inicio} onChange={(e) => setForm((f) => ({ ...f, inicio: e.target.value }))} />
                <InputPadrao rotulo="Dias de descanso" name="dias" type="number" min={5} max={30} value={form.dias} onChange={(e) => setForm((f) => ({ ...f, dias: e.target.value }))} />
                <InputPadrao rotulo={`Dias vendidos (abono, até ${abonoMax})`} name="abonoDias" type="number" min={0} max={abonoMax} value={form.abonoDias} onChange={(e) => setForm((f) => ({ ...f, abonoDias: e.target.value }))} />
                <InputPadrao rotulo="Observação" name="observacaoFerias" value={form.observacao} onChange={(e) => setForm((f) => ({ ...f, observacao: e.target.value }))} className="sm:col-span-3" />
              </div>
              {form.inicio && Number(form.dias) > 0 && (
                <p className="text-sm">
                  Volta ao trabalho em <strong>{dataBr(fimDasFerias(form.inicio, Number(form.dias) + 1))}</strong>. Pagar até{' '}
                  <strong>{dataBr(dataPagamentoFerias(form.inicio))}</strong> (2 dias antes, art. 145).
                </p>
              )}
              {estimativa && (
                <p className="text-sm text-muted-foreground">
                  Valor estimado: férias {formatarMoeda(estimativa.ferias)} + 1/3 {formatarMoeda(estimativa.terco)}
                  {estimativa.abono ? ` + abono ${formatarMoeda(estimativa.abono)} + 1/3 ${formatarMoeda(estimativa.tercoAbono)}` : ''} ={' '}
                  <strong>{formatarMoeda(estimativa.total)}</strong> (sobre o salário da regra do cargo, sem médias de extras e comissões; INSS e IRRF à parte).
                </p>
              )}
              {avisos.length > 0 && (
                <Aviso tipo="alerta">
                  <ul className="list-disc pl-4">
                    {avisos.map((x) => <li key={x}>{x}</li>)}
                  </ul>
                </Aviso>
              )}              {tentou && errosProgramacao.length > 0 && (
                <Aviso tipo="alerta">
                  <ul className="list-disc pl-4">
                    {errosProgramacao.map((x) => <li key={x}>{x}</li>)}
                  </ul>
                </Aviso>
              )}
              <BotaoPrimario type="submit" disabled={salvando}>{salvando ? 'Salvando...' : 'Programar férias'}</BotaoPrimario>
            </form>
          </div>
        )}
      </Modal>
    </div>
  )
}

export default function PaginaFerias() {
  return (
    <ProtegerRota chaveDaPagina="ferias">
      <ConteudoFerias />
    </ProtegerRota>
  )
}
