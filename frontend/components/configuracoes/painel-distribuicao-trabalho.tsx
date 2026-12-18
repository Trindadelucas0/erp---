'use client'

import { useCallback, useEffect, useState } from 'react'
import { Check, Hand, Loader2, Lock, Users, Zap } from 'lucide-react'
import { clienteHttp } from '@/services/api'
import { useSessaoDoUsuario } from '@/components/compartilhado/sessao-do-usuario'
import { CardPadrao } from '@/components/ui/card-padrao'
import { BotaoPrimario } from '@/components/ui/botao-primario'
import { Button } from '@/components/ui/button'
import { PainelFuncoesLogistica, type ResumoDasFuncoes } from '@/components/configuracoes/painel-funcoes-logistica'
import { extrairMensagemApi } from '@/lib/extrair-mensagem-api'
import { ATIVIDADES_QUE_NAO_PARAM, regraDaAtividade, type RegraDaAtividade, type RegrasConvocacao } from '@/lib/convocacao'
import type { AtividadeLogistica } from '@/lib/funcoes-logistica'
import type { PrioridadeSeparacao } from '@/lib/logistica'
import { cn } from '@/lib/utils'

type Atividade = { valor: AtividadeLogistica; rotulo: string }
type Resposta = { regras: RegrasConvocacao; atividades: Atividade[] }
type TipoDeVenda = Exclude<keyof PrioridadeSeparacao, 'horaCorteEntrega'>

/** O sistema guarda um número; 1 é o urgente (o crítico da convocação). */
const URGENCIAS = [
  { valor: 1, nome: 'Urgente' },
  { valor: 2, nome: 'Alta' },
  { valor: 3, nome: 'Normal' },
  { valor: 4, nome: 'Baixa' },
] as const

const PRAZOS_SEG = [60, 120, 180, 300, 600]
const ESPERAS_MIN = [0, 15, 30, 60, 120, 240]

const urgenciaDe = (prioridade: number) => Math.min(4, Math.max(1, Math.round(prioridade) || 3))
const textoPrazo = (seg: number) => (seg % 60 === 0 ? `${seg / 60} min` : `${seg} s`)
const textoEspera = (min: number) => (!min ? 'Sem limite' : min % 60 === 0 ? `${min / 60} h` : `${min} min`)

function tiposDeVenda(corte: string): { chave: TipoDeVenda; nome: string; quando: string }[] {
  return [
    { chave: 'no_ato', nome: 'Venda no ato', quando: 'Cliente esperando no balcão' },
    { chave: 'a_retirar', nome: 'Retirar depois', quando: 'Nasce quando o cliente pede a retirada no totem' },
    { chave: 'encomenda', nome: 'Encomenda', quando: 'Nasce quando o cliente pede a retirada no totem' },
    { chave: 'entregaAntes', nome: `Entrega agendada antes das ${corte}`, quando: 'Nasce no dia da entrega' },
    { chave: 'entregaDepois', nome: `Entrega a partir das ${corte} ou sem horário`, quando: 'Nasce no dia da entrega' },
  ]
}

/** Na frase "quem estiver em…", a separação que pode parar é só a que não é urgente. */
const nomeNaFrase = (a: Atividade) => (a.valor === 'separacao' ? 'Separação não urgente' : a.rotulo)

const classesCampo = 'h-10 rounded-md border border-input bg-background px-3 text-sm'

type Props = {
  podeAlterar: boolean
}

/** Configurações › Logística › Distribuição do trabalho: urgência das vendas, interrupção e funções da equipe. */
export function PainelDistribuicaoTrabalho({ podeAlterar }: Props) {
  const { estaAutenticado, carregando: carregandoSessao } = useSessaoDoUsuario()

  const [regras, setRegras] = useState<RegrasConvocacao | null>(null)
  const [atividades, setAtividades] = useState<Atividade[]>([])
  const [funcoes, setFuncoes] = useState<ResumoDasFuncoes | null>(null)
  const [erro, setErro] = useState('')
  const [mensagem, setMensagem] = useState('')
  const [salvando, setSalvando] = useState(false)
  const [alterado, setAlterado] = useState(false)

  const carregar = useCallback(async () => {
    setErro('')
    try {
      const { data } = await clienteHttp.get<Resposta>('/regras-convocacao')
      setRegras(data.regras)
      setAtividades(data.atividades ?? [])
      setAlterado(false)
    } catch (err) {
      setErro(extrairMensagemApi(err, 'Não foi possível carregar as regras.'))
    }
  }, [])

  useEffect(() => {
    if (!estaAutenticado || carregandoSessao) return
    void carregar()
  }, [estaAutenticado, carregandoSessao, carregar])

  function mudar(parte: Partial<RegrasConvocacao>) {
    setRegras((atual) => (atual ? { ...atual, ...parte } : atual))
    setAlterado(true)
    setMensagem('')
  }

  function mudarAtividade(valor: string, parte: Partial<RegraDaAtividade>) {
    setRegras((atual) => (atual ? { ...atual, atividades: { ...atual.atividades, [valor]: { ...regraDaAtividade(atual, valor), ...parte } } } : atual))
    setAlterado(true)
    setMensagem('')
  }

  async function salvar() {
    if (!regras) return
    setErro('')
    setMensagem('')
    setSalvando(true)
    try {
      const { data } = await clienteHttp.put<{ regras: RegrasConvocacao }>('/regras-convocacao', regras)
      setRegras(data.regras)
      setAlterado(false)
      setMensagem('Salvo. O sistema já está usando as novas regras.')
    } catch (err) {
      setErro(extrairMensagemApi(err, 'Erro ao salvar.'))
    } finally {
      setSalvando(false)
    }
  }

  const vendas = regras ? tiposDeVenda(regras.prioridadeSeparacao.horaCorteEntrega) : []
  const urgentes = regras ? vendas.filter((v) => urgenciaDe(regras.prioridadeSeparacao[v.chave]) === 1) : []
  const podemParar = regras ? atividades.filter((a) => !ATIVIDADES_QUE_NAO_PARAM.includes(a.valor)) : []
  const marcadas = regras ? podemParar.filter((a) => regraDaAtividade(regras, a.valor).podeSerInterrompida) : []
  const interrompe = !!regras?.interrupcaoAtiva

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">Distribuição do trabalho</h2>
          <p className="text-sm text-muted-foreground">Como o sistema entrega o trabalho a quem está no coletor.</p>
        </div>
        {podeAlterar && regras && (
          <div className="flex flex-wrap items-center gap-3">
            <p className={cn('text-sm', alterado ? 'font-medium text-amber-700 dark:text-amber-400' : 'text-muted-foreground')} role="status">
              {alterado ? 'Alterações não salvas' : 'Tudo salvo'}
            </p>
            {alterado && (
              <Button type="button" variant="ghost" disabled={salvando} onClick={() => void carregar()}>
                Descartar
              </Button>
            )}
            <BotaoPrimario type="button" disabled={salvando || !alterado} onClick={() => void salvar()}>
              {salvando ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Salvando...
                </>
              ) : (
                'Salvar'
              )}
            </BotaoPrimario>
          </div>
        )}
      </div>

      {mensagem && (
        <p className="text-sm text-green-700 dark:text-green-400" role="status">
          {mensagem}
        </p>
      )}
      {erro && (
        <p className="text-sm text-destructive" role="alert">
          {erro}
        </p>
      )}

      {!regras ? (
        <p className="text-sm text-muted-foreground" role="status">
          {erro ? '' : 'Carregando…'}
        </p>
      ) : (
        <>
          <section className="space-y-1.5 rounded-lg bg-muted/60 p-4 text-sm" aria-label="Como o sistema funciona hoje" role="status">
            <p className="text-muted-foreground">{alterado ? 'Com essas alterações, o sistema vai funcionar assim' : 'Hoje o sistema funciona assim'}</p>
            <p className="flex items-start gap-2">
              <Zap className="mt-0.5 size-4 shrink-0" aria-hidden />
              {urgentes.length ? `Urgente: ${urgentes.map((v) => v.nome.toLowerCase()).join(', ')}.` : 'Nenhuma venda é urgente: as separações seguem a fila.'}
            </p>
            <p className="flex items-start gap-2">
              <Hand className="mt-0.5 size-4 shrink-0" aria-hidden />
              {!interrompe
                ? 'Ninguém é interrompido: o urgente só passa na frente da fila.'
                : marcadas.length
                  ? `Sem ninguém livre, o urgente pede para alguém parar (${textoPrazo(regras.prazoInterrupcaoSeg)} para confirmar).`
                  : 'O urgente pede para alguém parar, mas nenhuma atividade está marcada como “pode ser parada”: na prática, ninguém é interrompido.'}
            </p>
            <p className="flex items-start gap-2">
              <Users className="mt-0.5 size-4 shrink-0" aria-hidden />
              {funcoes ? `${funcoes.ativas} ${funcoes.ativas === 1 ? 'função ativa' : 'funções ativas'} na equipe, ${funcoes.comCargo} com cargo ligado.` : 'Carregando as funções da equipe…'}
            </p>
          </section>

          <CardPadrao titulo="1. Vendas: o que sai primeiro" descricao="Escolha a urgência da separação de cada tipo de venda. Vale para as vendas feitas depois de salvar.">
            <fieldset disabled={!podeAlterar}>
              <legend className="sr-only">Urgência da separação por tipo de venda</legend>
              <ul className="divide-y divide-border">
                {vendas.map((v) => {
                  const atual = urgenciaDe(regras.prioridadeSeparacao[v.chave])
                  return (
                    <li key={v.chave} className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:justify-between">
                      <div className="min-w-0 text-sm">
                        <p className="font-medium">{v.nome}</p>
                        <p className="text-muted-foreground">{v.quando}</p>
                      </div>
                      <div role="radiogroup" aria-label={`Urgência de ${v.nome}`} className="grid w-full shrink-0 grid-cols-4 gap-2 sm:w-[28rem]">
                        {URGENCIAS.map((u) => {
                          const id = `urgencia-${v.chave}-${u.valor}`
                          const marcado = atual === u.valor
                          return (
                            <label
                              key={u.valor}
                              htmlFor={id}
                              className={cn(
                                'flex min-h-10 w-full cursor-pointer items-center justify-center gap-1 whitespace-nowrap rounded-md border px-2 text-sm transition-colors focus-within:ring-2 focus-within:ring-ring',
                                !marcado && 'border-input bg-background hover:bg-muted',
                                marcado && u.valor === 1 && 'border-red-700 bg-red-700 font-semibold text-white',
                                marcado && u.valor !== 1 && 'border-foreground bg-muted font-semibold',
                                !podeAlterar && 'cursor-not-allowed opacity-60'
                              )}
                            >
                              <input
                                id={id}
                                name={`urgencia-${v.chave}`}
                                type="radio"
                                className="sr-only"
                                value={u.valor}
                                checked={marcado}
                                onChange={() => mudar({ prioridadeSeparacao: { ...regras.prioridadeSeparacao, [v.chave]: u.valor } })}
                              />
                              {marcado && <Check className="size-3.5" aria-hidden />}
                              {u.nome}
                              {marcado && <span className="sr-only"> (selecionada)</span>}
                            </label>
                          )
                        })}
                      </div>
                    </li>
                  )
                })}
                <li className="flex flex-wrap items-center gap-3 py-3 text-sm">
                  <label htmlFor="urgencia-hora-corte-entrega">Horário que divide as entregas</label>
                  <input
                    id="urgencia-hora-corte-entrega"
                    name="urgencia-hora-corte-entrega"
                    type="time"
                    className={cn(classesCampo, 'w-32')}
                    value={regras.prioridadeSeparacao.horaCorteEntrega}
                    onChange={(e) => e.target.value && mudar({ prioridadeSeparacao: { ...regras.prioridadeSeparacao, horaCorteEntrega: e.target.value } })}
                  />
                </li>
              </ul>
            </fieldset>
          </CardPadrao>

          <CardPadrao titulo="2. Chegou algo urgente e não há ninguém livre" descricao="Uma regra só, escrita como frase.">
            <fieldset disabled={!podeAlterar} className="space-y-4">
              <legend className="sr-only">O que o sistema faz quando chega trabalho urgente e não há ninguém livre</legend>
              <p className="flex flex-wrap items-center gap-x-2 gap-y-2 text-base">
                <label htmlFor="urgente-sem-ninguem-livre">O sistema</label>
                <select
                  id="urgente-sem-ninguem-livre"
                  name="urgente-sem-ninguem-livre"
                  className={classesCampo}
                  value={interrompe ? 'parar' : 'esperar'}
                  onChange={(e) => mudar({ interrupcaoAtiva: e.target.value === 'parar' })}
                >
                  <option value="parar">pede para alguém parar</option>
                  <option value="esperar">espera alguém ficar livre</option>
                </select>
                {interrompe && (
                  <>
                    <label htmlFor="urgente-prazo-confirmar">e aguarda a confirmação por</label>
                    <select
                      id="urgente-prazo-confirmar"
                      name="urgente-prazo-confirmar"
                      className={classesCampo}
                      value={regras.prazoInterrupcaoSeg}
                      onChange={(e) => mudar({ prazoInterrupcaoSeg: Number(e.target.value) })}
                    >
                      {[...new Set([...PRAZOS_SEG, regras.prazoInterrupcaoSeg])]
                        .sort((a, b) => a - b)
                        .map((s) => (
                          <option key={s} value={s}>
                            {textoPrazo(s)}
                          </option>
                        ))}
                    </select>
                  </>
                )}
              </p>

              {interrompe ? (
                <div className="space-y-2 text-sm">
                  <p>Pode ser parado quem estiver em:</p>
                  <div className="flex flex-wrap gap-2">
                    {podemParar.map((a) => {
                      const id = `pode-ser-parado-${a.valor}`
                      const marcado = regraDaAtividade(regras, a.valor).podeSerInterrompida
                      return (
                        <label
                          key={a.valor}
                          htmlFor={id}
                          className={cn(
                            'flex min-h-10 cursor-pointer items-center gap-1.5 rounded-md border px-3 transition-colors focus-within:ring-2 focus-within:ring-ring',
                            marcado ? 'border-primary bg-primary/10 font-medium' : 'border-input bg-background text-muted-foreground hover:bg-muted',
                            !podeAlterar && 'cursor-not-allowed opacity-60'
                          )}
                        >
                          <input id={id} name={id} type="checkbox" className="sr-only" checked={marcado} onChange={(e) => mudarAtividade(a.valor, { podeSerInterrompida: e.target.checked })} />
                          {marcado && <Check className="size-3.5" aria-hidden />}
                          {nomeNaFrase(a)}
                          <span className="sr-only">{marcado ? ' (pode ser parado)' : ' (não pode ser parado)'}</span>
                        </label>
                      )
                    })}
                  </div>
                  <p role="status">{marcadas.length ? `Marcados: ${marcadas.map(nomeNaFrase).join(', ')}.` : 'Nenhum marcado: na prática, ninguém é interrompido.'}</p>
                  <p className="flex items-center gap-1.5 text-muted-foreground">
                    <Lock className="size-3.5 shrink-0" aria-hidden />
                    Nunca param: quem está em trabalho urgente e quem começou uma contagem de entrada.
                  </p>
                  <p className="text-muted-foreground">A pessoa vê o aviso no coletor, termina o que está na mão e confirma. O trabalho dela fica pausado e volta para ela depois.</p>
                </div>
              ) : (
                <p className="text-sm text-muted-foreground">O trabalho urgente passa na frente da fila e vai para a primeira pessoa que ficar livre. Ninguém é interrompido.</p>
              )}
            </fieldset>
          </CardPadrao>
        </>
      )}

      <PainelFuncoesLogistica podeAlterar={podeAlterar} aoCarregar={setFuncoes} />

      {regras && (
        <details className="rounded-lg border border-border bg-card p-4 text-sm">
          <summary className="cursor-pointer font-medium">Opções avançadas: tempo máximo que um trabalho pode esperar na fila</summary>
          <fieldset disabled={!podeAlterar} className="mt-3 space-y-3">
            <legend className="sr-only">Espera máxima por atividade</legend>
            <p className="text-muted-foreground">Passou desse tempo, o trabalho sobe na frente da ordem da função para não ficar esquecido. Só o urgente continua antes dele.</p>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {atividades.map((a) => {
                const espera = regraDaAtividade(regras, a.valor).esperaMaxMin
                return (
                  <div key={a.valor} className="space-y-1">
                    <label htmlFor={`espera-maxima-${a.valor}`} className="block font-medium">
                      {a.rotulo}
                    </label>
                    <select
                      id={`espera-maxima-${a.valor}`}
                      name={`espera-maxima-${a.valor}`}
                      className={cn(classesCampo, 'w-full')}
                      value={espera}
                      onChange={(e) => mudarAtividade(a.valor, { esperaMaxMin: Number(e.target.value) })}
                    >
                      {[...new Set([...ESPERAS_MIN, espera])]
                        .sort((x, y) => x - y)
                        .map((m) => (
                          <option key={m} value={m}>
                            {textoEspera(m)}
                          </option>
                        ))}
                    </select>
                  </div>
                )
              })}
            </div>
          </fieldset>
        </details>
      )}
    </div>
  )
}
