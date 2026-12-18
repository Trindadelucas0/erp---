'use client'

/**
 * Pessoas › Jornadas — escalas de trabalho: dias da semana + períodos do dia.
 * Ex.: Logística — 08:00–12:00, almoço 12:00–13:00, 13:00–17:00, seg a sex.
 */
import { FormEvent, useMemo, useState } from 'react'
import { Calculator, Trash2 } from 'lucide-react'
import { ProtegerRota } from '@/components/compartilhado/proteger-rota'
import { LinhaTabelaClicavel } from '@/components/compartilhado/linha-tabela-clicavel'
import { BadgeStatus } from '@/components/ui/badge-status'
import { BotaoPrimario } from '@/components/ui/botao-primario'
import { Button } from '@/components/ui/button'
import { CardPadrao } from '@/components/ui/card-padrao'
import { InputPadrao } from '@/components/ui/input-padrao'
import { Modal } from '@/components/ui/modal'
import { classesCampo } from '@/components/ui/classes-campo'
import { clienteHttp } from '@/services/api'
import { cn } from '@/lib/utils'
import {
  Aviso,
  LinhaVazia,
  LinhasCarregando,
  Th,
  mensagemDeErroApi,
  useColecao,
} from '@/components/pessoas/comum'
import {
  DIAS_SEMANA,
  JORNADA_VAZIA,
  OPCOES_COMPENSACAO,
  OPCOES_PONTO_PARA_ENTRAR,
  pontoParaEntrarDaJornada,
  rotuloPontoParaEntrar,
  avisosJornada,
  calcularHorasJornada,
  rotuloCompensacao,
  duracaoPeriodo,
  formatarMinutos,
  minutosPorSemana,
  minutosTrabalhoPorDia,
  resumoDias,
  validarJornada,
  type Jornada,
  type PeriodoJornada,
} from '@/lib/rh/jornadas'
import type { Funcionario } from '@/lib/funcionarios'
import { CartaoLiberacaoSemPonto } from '@/components/pessoas/liberacao-sem-ponto'
import { useSessaoDoUsuario } from '@/components/compartilhado/sessao-do-usuario'

type FormJornada = Omit<Jornada, 'id'>
const ID_FORM = 'form-jornada'

/** Calculadora de horas: recalcula a cada mudança nos dias e horários. */
function CalculadoraHoras({ form }: { form: FormJornada }) {
  const c = calcularHorasJornada(form)
  const passou = c.folgaSemana < 0
  const itens = [
    { rotulo: 'Por dia', valor: formatarMinutos(c.trabalhoDia), detalhe: c.intervaloDia ? `+ ${formatarMinutos(c.intervaloDia)} de intervalo` : 'sem intervalo' },
    { rotulo: 'Dias por semana', valor: String(c.dias), detalhe: resumoDias(form.dias) },
    { rotulo: 'Por semana', valor: formatarMinutos(c.semana), detalhe: passou ? `${formatarMinutos(-c.folgaSemana)} acima de 44h` : `${formatarMinutos(c.folgaSemana)} abaixo de 44h` },
    { rotulo: 'Por mês', valor: formatarMinutos(c.mes), detalhe: `divisor da hora: ${c.divisorHora}` },
  ]
  return (
    <section aria-labelledby="titulo-calculadora-horas" className="space-y-2 rounded-md border border-border p-3">
      <h3 id="titulo-calculadora-horas" className="flex items-center gap-1.5 text-sm font-semibold">
        <Calculator className="size-4" aria-hidden="true" />
        Calculadora de horas
      </h3>
      <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {itens.map((i) => (
          <div
            key={i.rotulo}
            className={cn('rounded-md bg-muted/50 p-2', i.rotulo === 'Por semana' && passou && 'bg-destructive/10')}
          >
            <dt className="text-xs text-muted-foreground">{i.rotulo}</dt>
            <dd className={cn('text-lg font-semibold tabular-nums', i.rotulo === 'Por semana' && passou && 'text-destructive')}>{i.valor}</dd>
            <dd className={cn('text-xs text-muted-foreground', i.rotulo === 'Por semana' && passou && 'font-medium text-destructive')}>{i.detalhe}</dd>
          </div>
        ))}
      </dl>
      <p className={cn('text-xs', passou ? 'font-medium text-destructive' : 'text-muted-foreground')} role="status">
        {passou
          ? 'Passa do limite de 44h por semana da CLT: ajuste os horários ou os dias.'
          : 'Dentro do limite de 44h por semana da CLT. O mês usa semana × 5 (o divisor da hora, usado no valor da hora extra).'}
      </p>
    </section>
  )
}

function ConteudoJornadas() {
  const jornadas = useColecao<Jornada>('/jornadas', 'jornadas')
  const ehAdmin = !!useSessaoDoUsuario().perfil?.ehAdmin
  const funcionarios = useColecao<Funcionario>('/funcionarios', 'funcionarios')
  const [modalAberto, setModalAberto] = useState(false)
  const [idEdicao, setIdEdicao] = useState<string | null>(null)
  const [form, setForm] = useState<FormJornada>(JORNADA_VAZIA)
  const [tentou, setTentou] = useState(false)
  const [salvando, setSalvando] = useState(false)
  const [erroSalvar, setErroSalvar] = useState('')
  const [mensagem, setMensagem] = useState('')

  const erros = useMemo(() => validarJornada(form), [form])
  const usoPorJornada = useMemo(() => {
    const m = new Map<string, number>()
    for (const f of funcionarios.itens) if (f.jornadaId) m.set(f.jornadaId, (m.get(f.jornadaId) ?? 0) + 1)
    return m
  }, [funcionarios.itens])

  function abrir(j?: Jornada) {
    setIdEdicao(j?.id ?? null)
    setForm(
      j
        ? {
            nome: j.nome,
            dias: [...j.dias],
            periodos: j.periodos.map((p) => ({ ...p })),
            toleranciaMinutos: j.toleranciaMinutos ?? 10,
            compensacao: j.compensacao ?? '',
            pontoParaEntrar: pontoParaEntrarDaJornada(j),
          }
        : { ...JORNADA_VAZIA, periodos: JORNADA_VAZIA.periodos.map((p) => ({ ...p })), dias: [...JORNADA_VAZIA.dias] }
    )
    setTentou(false)
    setErroSalvar('')
    setModalAberto(true)
  }

  function alterarPeriodo(i: number, campo: keyof PeriodoJornada, valor: string) {
    setForm((f) => ({ ...f, periodos: f.periodos.map((p, idx) => (idx === i ? { ...p, [campo]: valor } : p)) }))
  }

  function adicionarPeriodo(tipo: PeriodoJornada['tipo']) {
    setForm((f) => {
      const ultimo = f.periodos[f.periodos.length - 1]
      const inicio = ultimo?.fim ?? '08:00'
      return {
        ...f,
        periodos: [...f.periodos, { tipo, nome: tipo === 'intervalo' ? 'Intervalo' : 'Trabalho', inicio, fim: inicio }],
      }
    })
  }

  function alternarDia(dia: (typeof DIAS_SEMANA)[number]['chave']) {
    setForm((f) => ({ ...f, dias: f.dias.includes(dia) ? f.dias.filter((d) => d !== dia) : [...f.dias, dia] }))
  }

  async function salvar(e: FormEvent) {
    e.preventDefault()
    setTentou(true)
    if (Object.keys(erros).length) {
      setErroSalvar('Corrija os itens destacados antes de salvar.')
      return
    }
    setSalvando(true)
    setErroSalvar('')
    try {
      // setor: '' limpa o campo antigo das jornadas que já tinham.
      const corpo = { ...form, nome: form.nome.trim(), setor: '' }
      if (idEdicao) await clienteHttp.put(`/jornadas/${idEdicao}`, corpo)
      else await clienteHttp.post('/jornadas', corpo)
      setModalAberto(false)
      setMensagem(`Jornada ${corpo.nome} ${idEdicao ? 'atualizada' : 'cadastrada'}.`)
      await jornadas.recarregar()
    } catch (err) {
      setErroSalvar(mensagemDeErroApi(err, 'Não foi possível salvar a jornada.'))
    } finally {
      setSalvando(false)
    }
  }

  async function excluir() {
    if (!idEdicao) return
    if (usoPorJornada.get(idEdicao)) {
      setErroSalvar('Há funcionários nesta jornada. Troque a jornada deles antes de excluir.')
      return
    }
    setSalvando(true)
    try {
      await clienteHttp.delete(`/jornadas/${idEdicao}`)
      setModalAberto(false)
      setMensagem(`Jornada ${form.nome} excluída.`)
      await jornadas.recarregar()
    } catch (err) {
      setErroSalvar(mensagemDeErroApi(err, 'Não foi possível excluir.'))
    } finally {
      setSalvando(false)
    }
  }

  const ordenadas = [...jornadas.itens].sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'))

  return (
    <div className="space-y-4">
      {mensagem && <Aviso tipo="sucesso">{mensagem}</Aviso>}

      <Modal
        aberto={modalAberto}
        aoFechar={() => !salvando && setModalAberto(false)}
        titulo={idEdicao ? `Editar jornada — ${form.nome}` : 'Nova jornada'}
        descricao="Defina os dias e os horários. Intervalos (como o almoço) não contam como horas trabalhadas."
        largura="3xl"
        rodape={
          <>
            {idEdicao && (
              <Button type="button" variant="outline" className="mr-auto text-destructive" onClick={excluir} disabled={salvando}>
                Excluir jornada
              </Button>
            )}
            <Button type="button" variant="outline" onClick={() => setModalAberto(false)} disabled={salvando}>
              Cancelar
            </Button>
            <BotaoPrimario type="submit" form={ID_FORM} disabled={salvando}>
              {salvando ? 'Salvando...' : idEdicao ? 'Salvar alterações' : 'Cadastrar jornada'}
            </BotaoPrimario>
          </>
        }
      >
        <form id={ID_FORM} onSubmit={salvar} noValidate className="space-y-5">
          {erroSalvar && <Aviso tipo="erro">{erroSalvar}</Aviso>}
          <div className="grid gap-3 sm:grid-cols-[1fr_10rem] sm:items-start">
            <InputPadrao
              rotulo="Nome da jornada"
              name="nome"
              obrigatorio
              placeholder="Ex.: Logística"
              value={form.nome}
              onChange={(e) => setForm((f) => ({ ...f, nome: e.target.value }))}
              mensagemDeErro={tentou ? erros.nome : undefined}
            />
            <InputPadrao
              rotulo="Tolerância (min)"
              name="toleranciaMinutos"
              type="number"
              min={0}
              max={10}
              value={String(form.toleranciaMinutos)}
              onChange={(e) => setForm((f) => ({ ...f, toleranciaMinutos: Number(e.target.value) }))}
              mensagemDeErro={tentou ? erros.toleranciaMinutos : undefined}
            />
          </div>

          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">
              As horas a mais vão para banco de horas ou são pagas como hora extra?<span className="ml-0.5 text-destructive">*</span>
            </legend>
            <div className="grid gap-2 sm:grid-cols-2">
              {OPCOES_COMPENSACAO.map((o) => {
                const marcado = form.compensacao === o.valor
                return (
                  <label
                    key={o.valor}
                    htmlFor={`compensacao-${o.valor}`}
                    className={cn('flex cursor-pointer items-start gap-2 rounded-md border p-3 text-sm', marcado ? 'border-primary bg-primary/5' : 'border-border')}
                  >
                    <input
                      id={`compensacao-${o.valor}`}
                      type="radio"
                      name="compensacao"
                      value={o.valor}
                      checked={marcado}
                      onChange={() => setForm((f) => ({ ...f, compensacao: o.valor }))}
                      className="mt-0.5 size-4"
                    />
                    <span>
                      <span className="font-medium">{o.rotulo}</span>
                      <span className="block text-xs text-muted-foreground">{o.descricao}</span>
                    </span>
                  </label>
                )
              })}
            </div>
            <p className="text-xs text-muted-foreground">Nos dois casos, trabalho em dia de folga é pago a 100% e falta do dia inteiro é descontada.</p>
            {tentou && erros.compensacao && <p className="text-sm text-destructive">{erros.compensacao}</p>}
          </fieldset>

          <fieldset className="space-y-2" disabled={!ehAdmin}>
            <legend className="text-sm font-medium">Exigir ponto para entrar no sistema</legend>
            <div className="grid gap-2 sm:grid-cols-3">
              {OPCOES_PONTO_PARA_ENTRAR.map((o) => {
                const marcado = pontoParaEntrarDaJornada(form) === o.valor
                return (
                  <label
                    key={o.valor}
                    htmlFor={`ponto-para-entrar-${o.valor}`}
                    className={cn(
                      'flex items-start gap-2 rounded-md border p-3 text-sm',
                      ehAdmin ? 'cursor-pointer' : 'cursor-not-allowed opacity-70',
                      marcado ? 'border-primary bg-primary/5' : 'border-border'
                    )}
                  >
                    <input
                      id={`ponto-para-entrar-${o.valor}`}
                      type="radio"
                      name="pontoParaEntrar"
                      value={o.valor}
                      checked={marcado}
                      onChange={() => setForm((f) => ({ ...f, pontoParaEntrar: o.valor }))}
                      className="mt-0.5 size-4"
                    />
                    <span>
                      <span className="font-medium">{o.rotulo}</span>
                      <span className="block text-xs text-muted-foreground">{o.descricao}</span>
                    </span>
                  </label>
                )
              })}
            </div>
            <p className="text-xs text-muted-foreground">
              Vale no login, para quem é desta jornada. Não vale para Administrador, acesso externo, dia de folga da jornada e feriado.
              {!ehAdmin && ' Só o Administrador muda esta opção.'}
            </p>
          </fieldset>
          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">
              Dias de trabalho<span className="ml-0.5 text-destructive">*</span>
            </legend>
            <div className="flex flex-wrap gap-2">
              {DIAS_SEMANA.map((d) => {
                const marcado = form.dias.includes(d.chave)
                return (
                  <label
                    key={d.chave}
                    htmlFor={`dia-${d.chave}`}
                    className={cn(
                      'flex cursor-pointer items-center gap-2 rounded-md border px-3 py-2 text-sm',
                      marcado ? 'border-primary bg-primary/5' : 'border-border'
                    )}
                  >
                    <input id={`dia-${d.chave}`} type="checkbox" name="dias" value={d.chave} checked={marcado} onChange={() => alternarDia(d.chave)} className="size-4" />
                    {d.nome}
                  </label>
                )
              })}
            </div>
            <div className="flex gap-2 text-xs">
              <span className="text-muted-foreground">Atalhos:</span>
              <button type="button" className="text-primary underline" onClick={() => setForm((f) => ({ ...f, dias: ['seg', 'ter', 'qua', 'qui', 'sex'] }))}>
                Seg a Sex
              </button>
              <button type="button" className="text-primary underline" onClick={() => setForm((f) => ({ ...f, dias: ['seg', 'ter', 'qua', 'qui', 'sex', 'sab'] }))}>
                Seg a Sáb
              </button>
            </div>
            {tentou && erros.dias && <p className="text-sm text-destructive">{erros.dias}</p>}
          </fieldset>

          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">Horários do dia</legend>
            <div className="overflow-x-auto rounded-md border border-border">
              {/* Colunas de largura fixa: as caixas ficam alinhadas e cabem na janela. */}
              <table className="w-full min-w-[600px] table-fixed text-sm">
                <colgroup>
                  <col className="w-[8.5rem]" />
                  <col />
                  <col className="w-[7.5rem]" />
                  <col className="w-[7.5rem]" />
                  <col className="w-[6.5rem]" />
                  <col className="w-12" />
                </colgroup>
                <thead>
                  <tr className="border-b border-border bg-muted/50">
                    <Th>Tipo</Th>
                    <Th>Nome</Th>
                    <Th>Início</Th>
                    <Th>Fim</Th>
                    <Th>Duração</Th>
                    <Th>
                      <span className="sr-only">Remover</span>
                    </Th>
                  </tr>
                </thead>
                <tbody>
                  {form.periodos.map((p, i) => (
                    <tr key={i} className="border-b border-border last:border-0">
                      <td className="px-2 py-1.5">
                        <label className="sr-only" htmlFor={`periodo-${i}-tipo`}>Tipo do período {i + 1}</label>
                        <select id={`periodo-${i}-tipo`} name={`periodo-${i}-tipo`} value={p.tipo} onChange={(e) => alterarPeriodo(i, 'tipo', e.target.value)} className={cn(classesCampo, 'w-full')}>
                          <option value="trabalho">Trabalho</option>
                          <option value="intervalo">Intervalo</option>
                        </select>
                      </td>
                      <td className="px-2 py-1.5">
                        <label className="sr-only" htmlFor={`periodo-${i}-nome`}>Nome do período {i + 1}</label>
                        <input id={`periodo-${i}-nome`} name={`periodo-${i}-nome`} value={p.nome} onChange={(e) => alterarPeriodo(i, 'nome', e.target.value)} placeholder="Ex.: Almoço" className={cn(classesCampo, 'w-full')} />
                      </td>
                      <td className="px-2 py-1.5">
                        <label className="sr-only" htmlFor={`periodo-${i}-inicio`}>Início do período {i + 1}</label>
                        <input id={`periodo-${i}-inicio`} name={`periodo-${i}-inicio`} type="time" value={p.inicio} onChange={(e) => alterarPeriodo(i, 'inicio', e.target.value)} className={cn(classesCampo, 'w-full')} />
                      </td>
                      <td className="px-2 py-1.5">
                        <label className="sr-only" htmlFor={`periodo-${i}-fim`}>Fim do período {i + 1}</label>
                        <input id={`periodo-${i}-fim`} name={`periodo-${i}-fim`} type="time" value={p.fim} onChange={(e) => alterarPeriodo(i, 'fim', e.target.value)} className={cn(classesCampo, 'w-full')} />
                      </td>
                      <td className={cn('px-2 py-1.5 leading-tight', p.tipo === 'intervalo' && 'text-muted-foreground')}>
                        {formatarMinutos(duracaoPeriodo(p.inicio, p.fim))}
                        {p.tipo === 'intervalo' && <span className="block text-xs">não conta</span>}
                      </td>
                      <td className="px-1 py-1.5 text-center">
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          name={`remover-periodo-${i}`}
                          aria-label={`Remover o período ${p.nome || i + 1}`}
                          title={`Remover o período ${p.nome || i + 1}`}
                          className="text-muted-foreground hover:text-destructive"
                          onClick={() => setForm((f) => ({ ...f, periodos: f.periodos.filter((_, idx) => idx !== i) }))}
                        >
                          <Trash2 className="size-4" aria-hidden="true" />
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button type="button" variant="outline" size="sm" onClick={() => adicionarPeriodo('trabalho')}>
                + Período de trabalho
              </Button>
              <Button type="button" variant="outline" size="sm" onClick={() => adicionarPeriodo('intervalo')}>
                + Intervalo (almoço, pausa)
              </Button>
            </div>
            {tentou && erros.periodos && <p className="text-sm text-destructive">{erros.periodos}</p>}
          </fieldset>

          <CalculadoraHoras form={form} />
          {avisosJornada(form).length > 0 && (
            <Aviso tipo="alerta">
              <ul className="list-disc pl-4">
                {avisosJornada(form).map((a) => (
                  <li key={a}>{a}</li>
                ))}
              </ul>
            </Aviso>
          )}
          <p className="text-xs text-muted-foreground">
            Regras da CLT conferidas ao salvar: até 44h por semana, intervalo de 1h acima de 6h por dia (15 min de 4h a 6h),
            tolerância de até 10 min por dia, um dia de descanso semanal e no máximo 10h por dia.
          </p>
        </form>
      </Modal>

      <CardPadrao
        titulo="Jornadas"
        descricao="Escalas de trabalho usadas no cadastro de funcionários, no controle de ponto e no contracheque."
        acoes={
          <BotaoPrimario type="button" onClick={() => abrir()}>
            + Nova jornada
          </BotaoPrimario>
        }
      >
        {jornadas.erro && <Aviso tipo="erro" className="mb-3">{jornadas.erro}</Aviso>}
        <div className="overflow-x-auto rounded-md border border-border">
          <table className="w-full min-w-[880px] text-sm">
            <thead>
              <tr className="border-b border-border bg-muted/50">
                <Th>Jornada</Th>
                <Th>Dias</Th>
                <Th>Horários</Th>
                <Th>Carga</Th>
                <Th>Horas a mais</Th>
                <Th>Ponto para entrar</Th>
                <Th>Funcionários</Th>
              </tr>
            </thead>
            <tbody>
              {jornadas.carregando && <LinhasCarregando colunas={7} />}
              {!jornadas.carregando && ordenadas.length === 0 && (
                <LinhaVazia colunas={7}>Nenhuma jornada cadastrada. Clique em “+ Nova jornada”.</LinhaVazia>
              )}
              {!jornadas.carregando &&
                ordenadas.map((j) => (
                  <LinhaTabelaClicavel key={j.id} aoClicar={() => abrir(j)} ariaLabel={`Abrir jornada ${j.nome}`}>
                    <td className="px-2 py-2 font-medium">{j.nome}</td>
                    <td className="px-2 py-2">{resumoDias(j.dias)}</td>
                    <td className="px-2 py-2 text-muted-foreground">
                      {j.periodos.map((p, i) => (
                        <span key={i} className={cn('mr-2 whitespace-nowrap', p.tipo === 'intervalo' && 'italic')}>
                          {p.tipo === 'intervalo' ? `(${p.nome || 'intervalo'} ${p.inicio}–${p.fim})` : `${p.inicio}–${p.fim}`}
                        </span>
                      ))}
                    </td>
                    <td className="whitespace-nowrap px-2 py-2">
                      {formatarMinutos(minutosTrabalhoPorDia(j))}/dia · {formatarMinutos(minutosPorSemana(j))}/sem
                    </td>
                    <td className={cn('whitespace-nowrap px-2 py-2', !j.compensacao && 'text-amber-700 dark:text-amber-400')}>
                      {j.compensacao ? rotuloCompensacao(j.compensacao) : 'Não definido: abra e escolha'}
                    </td>
                    <td className="whitespace-nowrap px-2 py-2">{rotuloPontoParaEntrar(j.pontoParaEntrar)}</td>
                    <td className="px-2 py-2">
                      <BadgeStatus variante={usoPorJornada.get(j.id) ? 'ativo' : 'inativo'}>
                        {usoPorJornada.get(j.id) ?? 0}
                      </BadgeStatus>
                    </td>
                  </LinhaTabelaClicavel>
                ))}
            </tbody>
          </table>
        </div>
      </CardPadrao>

      <CartaoLiberacaoSemPonto ehAdmin={ehAdmin} />
    </div>
  )
}

export default function PaginaJornadas() {
  return (
    <ProtegerRota chaveDaPagina="jornadas">
      <ConteudoJornadas />
    </ProtegerRota>
  )
}
