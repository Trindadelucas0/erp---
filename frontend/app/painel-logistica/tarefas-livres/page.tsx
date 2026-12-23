'use client'

/** Logística › Painel › Tarefas livres: trabalhos de prioridade baixa que o sistema manda quando a equipe está livre. */
import { FormEvent, useCallback, useEffect, useState } from 'react'
import { ModalConfirmacao } from '@/components/compartilhado/modal-confirmacao'
import { ProtegerRota } from '@/components/compartilhado/proteger-rota'
import { BotaoPrimario } from '@/components/ui/botao-primario'
import { Button } from '@/components/ui/button'
import { CardPadrao } from '@/components/ui/card-padrao'
import { classesCampo } from '@/components/ui/classes-campo'
import { TituloPagina } from '@/components/ui/titulo-pagina'
import { extrairMensagemApi } from '@/lib/extrair-mensagem-api'
import { OPCOES_REPETICAO, ROTULO_STATUS_TAREFA_LIVRE, minutosTrabalhados, type CadastroTarefaLivre, type ExecucaoTarefaLivre, type RepeticaoTarefaLivre } from '@/lib/tarefas-livres'
import { clienteHttp } from '@/services/api'

type Funcao = { id: string; nome: string; ativo?: boolean }
type Tarefa = CadastroTarefaLivre & { funcoes: string[] }
type Resposta = { tarefas: Tarefa[]; abertas: ExecucaoTarefaLivre[]; feitas: ExecucaoTarefaLivre[] }
type Form = { id: string | null; oQueFazer: string; instrucoes: string; minutosEstimados: string; repetir: RepeticaoTarefaLivre; funcaoIds: string[] }
const VAZIO: Form = { id: null, oQueFazer: '', instrucoes: '', minutosEstimados: '', repetir: 'nao', funcaoIds: [] }

const br = (d: string) => d.split('-').reverse().join('/')
const dataHora = (iso: string) => new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })

function Conteudo() {
  const [dados, setDados] = useState<Resposta | null>(null)
  const [funcoes, setFuncoes] = useState<Funcao[]>([])
  const [form, setForm] = useState<Form>(VAZIO)
  const [cancelando, setCancelando] = useState<Tarefa | null>(null)
  const [erroCarga, setErroCarga] = useState('')
  const [erroAcao, setErro] = useState('')
  const erro = erroAcao || erroCarga
  const [mensagem, setMensagem] = useState('')
  const [salvando, setSalvando] = useState(false)

  const carregar = useCallback(async () => {
    try {
      const { data } = await clienteHttp.get<Resposta>('/tarefas-livres')
      setDados(data)
      setErroCarga('')
    } catch (e) {
      setErroCarga(extrairMensagemApi(e, 'Não foi possível carregar as tarefas livres.'))
    }
  }, [])

  useEffect(() => {
    void carregar()
    const t = setInterval(() => void carregar(), 30_000)
    // Sem acesso à lista de funções, a tarefa vai para toda a equipe do depósito.
    clienteHttp
      .get<{ funcoes: Funcao[] }>('/funcoes-logistica')
      .then(({ data }) => setFuncoes((data.funcoes ?? []).filter((f) => f.ativo !== false)))
      .catch(() => setFuncoes([]))
    return () => clearInterval(t)
  }, [carregar])

  async function executar(acao: () => Promise<unknown>, ok: string, limpar?: boolean) {
    setSalvando(true)
    setErro('')
    setMensagem('')
    try {
      await acao()
      setMensagem(ok)
      if (limpar) setForm(VAZIO)
      await carregar()
    } catch (e) {
      setErro(extrairMensagemApi(e, 'Não foi possível salvar a tarefa.'))
    } finally {
      setSalvando(false)
    }
  }

  function salvar(e: FormEvent) {
    e.preventDefault()
    const { id, ...corpo } = form
    void executar(
      () => (id ? clienteHttp.put(`/tarefas-livres/${id}`, corpo) : clienteHttp.post('/tarefas-livres', corpo)),
      id ? 'Tarefa alterada.' : 'Tarefa criada. O sistema envia quando a equipe estiver livre.',
      true
    )
  }

  const situacao = (t: Tarefa) => {
    const aberta = dados?.abertas.find((e) => e.tarefaId === t.id)
    if (aberta) return `${ROTULO_STATUS_TAREFA_LIVRE[aberta.status]}${aberta.pessoaNome && aberta.status !== 'aguardando' ? `: ${aberta.pessoaNome}` : ''}`
    if (!t.ativa) return 'Desativada'
    return t.proximaEm ? `Próxima em ${br(t.proximaEm)}` : 'Feita'
  }

  return (
    <div className="min-w-0 space-y-4">
      <TituloPagina subtitulo="Prioridade sempre baixa: só vai para alguém quando não há trabalho esperando. Se chegar um pedido, a tarefa espera.">Tarefas livres</TituloPagina>
      {erro ? (
        <p role="alert" className="text-sm text-destructive">
          {erro}
        </p>
      ) : null}
      {mensagem ? (
        <p role="status" className="text-sm font-medium text-emerald-700">
          {mensagem}
        </p>
      ) : null}

      <CardPadrao titulo={form.id ? 'Alterar tarefa livre' : 'Nova tarefa livre'}>
        <form onSubmit={salvar} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="space-y-1 sm:col-span-2">
            <label htmlFor="tarefa-livre-oque" className="block text-sm font-medium">
              O que fazer
            </label>
            <input id="tarefa-livre-oque" name="tarefa-livre-oque" className={classesCampo} maxLength={120} placeholder="Ex.: Limpar o piso do galpão" value={form.oQueFazer} onChange={(e) => setForm({ ...form, oQueFazer: e.target.value })} />
          </div>
          <div className="space-y-1">
            <label htmlFor="tarefa-livre-minutos" className="block text-sm font-medium">
              Tempo estimado (minutos)
            </label>
            <input id="tarefa-livre-minutos" name="tarefa-livre-minutos" inputMode="numeric" className={classesCampo} placeholder="Opcional" value={form.minutosEstimados} onChange={(e) => setForm({ ...form, minutosEstimados: e.target.value.replace(/\D/g, '') })} />
          </div>
          <div className="space-y-1">
            <label htmlFor="tarefa-livre-repetir" className="block text-sm font-medium">
              Repete
            </label>
            <select id="tarefa-livre-repetir" name="tarefa-livre-repetir" className={classesCampo} value={form.repetir} onChange={(e) => setForm({ ...form, repetir: e.target.value as RepeticaoTarefaLivre })}>
              {OPCOES_REPETICAO.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-1 sm:col-span-2 lg:col-span-4">
            <label htmlFor="tarefa-livre-instrucoes" className="block text-sm font-medium">
              Instruções (opcional)
            </label>
            <textarea id="tarefa-livre-instrucoes" name="tarefa-livre-instrucoes" rows={2} maxLength={1000} className={`${classesCampo} h-auto py-2`} value={form.instrucoes} onChange={(e) => setForm({ ...form, instrucoes: e.target.value })} />
          </div>
          {funcoes.length ? (
            <fieldset className="sm:col-span-2 lg:col-span-4">
              <legend className="text-sm font-medium">Quem pode receber (nenhuma marcada: toda a equipe do depósito)</legend>
              <div className="mt-1 flex flex-wrap gap-x-5 gap-y-1">
                {funcoes.map((f) => {
                  const id = `tarefa-livre-funcao-${f.id}`
                  return (
                    <span key={f.id} className="flex min-h-10 items-center gap-2 text-sm">
                      <input
                        id={id}
                        name={id}
                        type="checkbox"
                        className="size-5"
                        checked={form.funcaoIds.includes(f.id)}
                        onChange={(e) => setForm({ ...form, funcaoIds: e.target.checked ? [...form.funcaoIds, f.id] : form.funcaoIds.filter((x) => x !== f.id) })}
                      />
                      <label htmlFor={id}>{f.nome}</label>
                    </span>
                  )
                })}
              </div>
            </fieldset>
          ) : null}
          <div className="flex flex-wrap gap-2 sm:col-span-2 lg:col-span-4">
            <BotaoPrimario type="submit" disabled={salvando || form.oQueFazer.trim().length < 3}>
              {salvando ? 'Salvando...' : form.id ? 'Salvar tarefa' : 'Criar tarefa livre'}
            </BotaoPrimario>
            {form.id ? (
              <Button type="button" variant="outline" onClick={() => setForm(VAZIO)}>
                Cancelar alteração
              </Button>
            ) : null}
          </div>
        </form>
      </CardPadrao>

      <CardPadrao titulo="Tarefas cadastradas">
        {!dados && !erro ? <p className="text-sm text-muted-foreground">Carregando…</p> : null}
        {dados && !dados.tarefas.length ? <p className="text-sm text-muted-foreground">Nenhuma tarefa livre cadastrada.</p> : null}
        {dados?.tarefas.length ? (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[42rem] text-sm">
              <caption className="sr-only">Tarefas livres cadastradas</caption>
              <thead>
                <tr className="border-b border-border text-left text-muted-foreground">
                  <th className="px-2 py-2">Tarefa</th>
                  <th className="px-2 py-2">Repete</th>
                  <th className="px-2 py-2">Quem recebe</th>
                  <th className="px-2 py-2">Situação</th>
                  <th className="px-2 py-2">Ações</th>
                </tr>
              </thead>
              <tbody>
                {dados.tarefas.map((t) => (
                  <tr key={t.id} className="border-b border-border align-top last:border-0">
                    <td className="px-2 py-2">
                      <span className="font-medium">{t.oQueFazer}</span>
                      {t.minutosEstimados ? <span className="block text-xs text-muted-foreground">{t.minutosEstimados} min</span> : null}
                    </td>
                    <td className="px-2 py-2">{OPCOES_REPETICAO.find((o) => o.value === t.repetir)?.label}</td>
                    <td className="px-2 py-2">{t.funcoes?.length ? t.funcoes.join(', ') : 'Toda a equipe do depósito'}</td>
                    <td className="px-2 py-2">{situacao(t)}</td>
                    <td className="px-2 py-2">
                      <div className="flex flex-wrap gap-2">
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          aria-label={`Editar ${t.oQueFazer}`}
                          onClick={() => {
                            setMensagem('')
                            setForm({ id: t.id, oQueFazer: t.oQueFazer, instrucoes: t.instrucoes ?? '', minutosEstimados: t.minutosEstimados ? String(t.minutosEstimados) : '', repetir: t.repetir, funcaoIds: t.funcaoIds })
                            document.getElementById('tarefa-livre-oque')?.focus()
                          }}
                        >
                          Editar
                        </Button>
                        <Button type="button" size="sm" variant="outline" aria-label={`Cancelar ${t.oQueFazer}`} onClick={() => setCancelando(t)}>
                          Cancelar
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}
      </CardPadrao>

      {dados?.feitas.length ? (
        <CardPadrao titulo="Feitas">
          <ul className="divide-y divide-border text-sm">
            {dados.feitas.map((e) => (
              <li key={e.id} className="flex flex-wrap justify-between gap-2 py-2">
                <span className="font-medium">{e.oQueFazer}</span>
                <span className="text-muted-foreground">
                  {e.pessoaNome ?? '—'}
                  {e.terminadaEm ? `, ${dataHora(e.terminadaEm)}, ${minutosTrabalhados(e, new Date())} min` : ''}
                </span>
              </li>
            ))}
          </ul>
        </CardPadrao>
      ) : null}

      <ModalConfirmacao
        aberto={!!cancelando}
        aoCancelar={() => setCancelando(null)}
        aoConfirmar={() => {
          const t = cancelando
          setCancelando(null)
          if (t) void executar(() => clienteHttp.delete(`/tarefas-livres/${t.id}`), 'Tarefa cancelada.', form.id === t.id)
        }}
        titulo="Cancelar esta tarefa livre?"
        mensagem={`“${cancelando?.oQueFazer ?? ''}” deixa de ser enviada, inclusive as próximas repetições.`}
        textoConfirmar="Cancelar tarefa"
        textoCancelar="Voltar"
      />
    </div>
  )
}

export default function PaginaTarefasLivres() {
  return (
    <ProtegerRota chaveDaPagina="indicadores-separacao">
      <Conteudo />
    </ProtegerRota>
  )
}
