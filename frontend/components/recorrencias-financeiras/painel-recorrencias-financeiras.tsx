'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { Loader2, Pencil, Plus, Search } from 'lucide-react'
import { clienteHttp } from '@/services/api'
import { usePermissao } from '@/hooks/use-permissao'
import { useSessaoDoUsuario } from '@/components/compartilhado/sessao-do-usuario'
import { CardPadrao } from '@/components/ui/card-padrao'
import { BotaoPrimario } from '@/components/ui/botao-primario'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { SelectPadrao } from '@/components/ui/select-padrao'
import { formatarMoedaBr } from '@/lib/contas-a-pagar'
import { extrairMensagemApi } from '@/lib/extrair-mensagem-api'
import { ModalRecorrenciaFinanceira } from './modal-recorrencia-financeira'
import type {
  AgendaRecorrencia,
  RecorrenciaFinanceiraLista,
} from './tipos-recorrencia'

const MESES = [
  { value: '01', label: 'Janeiro' },
  { value: '02', label: 'Fevereiro' },
  { value: '03', label: 'Março' },
  { value: '04', label: 'Abril' },
  { value: '05', label: 'Maio' },
  { value: '06', label: 'Junho' },
  { value: '07', label: 'Julho' },
  { value: '08', label: 'Agosto' },
  { value: '09', label: 'Setembro' },
  { value: '10', label: 'Outubro' },
  { value: '11', label: 'Novembro' },
  { value: '12', label: 'Dezembro' },
] as const

function competenciaAtual(): string {
  const partes = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo',
    year: 'numeric',
    month: '2-digit',
  }).formatToParts(new Date())
  const ano = partes.find((p) => p.type === 'year')?.value ?? '2026'
  const mes = partes.find((p) => p.type === 'month')?.value ?? '01'
  return `${ano}-${mes}`
}

function anosDaAgenda(): Array<{ value: string; label: string }> {
  const atual = new Date().getFullYear()
  const lista: Array<{ value: string; label: string }> = []
  for (let a = atual - 2; a <= atual + 2; a += 1) {
    lista.push({ value: String(a), label: String(a) })
  }
  return lista
}

function rotuloPeriodicidade(p: string): string {
  if (p === 'anual') return 'Anual'
  return 'Mensal'
}

const nomeDaRegra = (reg: RecorrenciaFinanceiraLista) =>
  reg.fornecedor?.nomeFantasia || reg.fornecedor?.nome || 'Fornecedor não encontrado'

function formatarVigencia(inicio: string, fim: string | null): string {
  const ini = inicio ? inicio.replace(/^(\d{4})-(\d{2})$/, '$2/$1') : '—'
  if (!fim) return `${ini} — sem fim`
  return `${ini} — ${fim.replace(/^(\d{4})-(\d{2})$/, '$2/$1')}`
}

export function PainelRecorrenciasFinanceiras() {
  const { estaAutenticado, carregando: carregandoSessao } = useSessaoDoUsuario()
  const podeCriar = usePermissao('financeiro:create')
  const podeEditar = usePermissao('financeiro:edit')

  const [lista, setLista] = useState<RecorrenciaFinanceiraLista[]>([])
  const [fornecedores, setFornecedores] = useState<Array<{ id: string; nome: string }>>([])
  const [busca, setBusca] = useState('')
  const [carregando, setCarregando] = useState(true)
  const [erro, setErro] = useState('')
  const [mensagem, setMensagem] = useState('')
  const [modalAberto, setModalAberto] = useState(false)
  const [modoEdicao, setModoEdicao] = useState(false)
  const [registroEmEdicao, setRegistroEmEdicao] = useState<RecorrenciaFinanceiraLista | null>(
    null
  )
  const [alternandoId, setAlternandoId] = useState<string | null>(null)

  const [competenciaAgenda, setCompetenciaAgenda] = useState(competenciaAtual)
  const [agenda, setAgenda] = useState<AgendaRecorrencia | null>(null)
  const [carregandoAgenda, setCarregandoAgenda] = useState(true)
  const [erroAgenda, setErroAgenda] = useState('')

  const mesAgenda = competenciaAgenda.slice(5, 7)
  const anoAgenda = competenciaAgenda.slice(0, 4)
  const opcoesAno = useMemo(() => anosDaAgenda(), [])

  const carregar = useCallback(async (termo?: string) => {
    setCarregando(true)
    setErro('')
    try {
      const { data } = await clienteHttp.get<{ recorrencias: RecorrenciaFinanceiraLista[] }>(
        '/recorrencias-financeiras',
        {
          params: {
            incluirInativos: true,
            ...(termo?.trim() ? { q: termo.trim() } : {}),
          },
        }
      )
      setLista(data.recorrencias ?? [])
    } catch (err) {
      setErro(extrairMensagemApi(err, 'Não foi possível carregar as recorrências'))
      setLista([])
    } finally {
      setCarregando(false)
    }
  }, [])

  const carregarAgenda = useCallback(async (competencia: string) => {
    setCarregandoAgenda(true)
    setErroAgenda('')
    try {
      const { data } = await clienteHttp.get<{ agenda: AgendaRecorrencia }>(
        '/recorrencias-financeiras/agenda',
        { params: { competencia } }
      )
      // Só aceita a agenda no formato esperado; qualquer outro formato vira "sem agenda".
      const recebida = data.agenda
      setAgenda(recebida && Array.isArray(recebida.itens) ? recebida : null)
    } catch (err) {
      setErroAgenda(extrairMensagemApi(err, 'Não foi possível carregar a agenda do mês'))
      setAgenda(null)
    } finally {
      setCarregandoAgenda(false)
    }
  }, [])

  const carregarFornecedores = useCallback(async () => {
    try {
      const { data } = await clienteHttp.get<{
        fornecedores?: Array<{ id: string; nome: string }>
      }>('/fornecedores')
      setFornecedores(
        (data.fornecedores ?? []).map((f) => ({ id: f.id, nome: f.nome })).sort((a, b) =>
          a.nome.localeCompare(b.nome, 'pt-BR')
        )
      )
    } catch {
      setFornecedores([])
    }
  }, [])

  useEffect(() => {
    if (!estaAutenticado || carregandoSessao) return
    void carregarFornecedores()
  }, [estaAutenticado, carregandoSessao, carregarFornecedores])

  useEffect(() => {
    if (!estaAutenticado || carregandoSessao) return
    const t = setTimeout(() => {
      void carregar(busca)
    }, 300)
    return () => clearTimeout(t)
  }, [busca, estaAutenticado, carregandoSessao, carregar])

  useEffect(() => {
    if (!estaAutenticado || carregandoSessao) return
    void carregarAgenda(competenciaAgenda)
  }, [competenciaAgenda, estaAutenticado, carregandoSessao, carregarAgenda])

  function abrirNovo() {
    setModoEdicao(false)
    setRegistroEmEdicao(null)
    setModalAberto(true)
  }

  function abrirEditar(reg: RecorrenciaFinanceiraLista) {
    setModoEdicao(true)
    setRegistroEmEdicao(reg)
    setModalAberto(true)
  }

  async function alternarAtivo(reg: RecorrenciaFinanceiraLista) {
    setMensagem('')
    setErro('')
    setAlternandoId(reg.id)
    try {
      await clienteHttp.patch(`/recorrencias-financeiras/${reg.id}/ativo`, {
        ativo: !reg.ativo,
      })
      setMensagem(reg.ativo ? 'Recorrência desabilitada.' : 'Recorrência habilitada.')
      await carregar(busca)
      await carregarAgenda(competenciaAgenda)
    } catch (err) {
      setErro(extrairMensagemApi(err, 'Não foi possível alterar a situação'))
    } finally {
      setAlternandoId(null)
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold tracking-tight">Recorrência</h2>
          <p className="text-sm text-muted-foreground">
            Cadastre fornecedor e valor. Quando a nota desse fornecedor for importada em Entrada de
            Notas com o mesmo valor, na vigência, a entrada se consolida sozinha: sem contagem e sem
            estoque, só nasce a conta a pagar. Antes de a nota chegar nada é lançado.
          </p>
        </div>
        {podeCriar && (
          <BotaoPrimario type="button" onClick={abrirNovo}>
            <Plus className="size-4" />
            Adicionar recorrência
          </BotaoPrimario>
        )}
      </div>

      <CardPadrao
        titulo="Agenda do mês"
        descricao="Regras habilitadas nesta competência. Chegou = a nota foi importada e a conta a pagar já existe."
      >
        <div className="mb-3 flex flex-wrap items-end gap-3">
          <div className="w-44">
            <SelectPadrao
              rotulo="Mês"
              valor={mesAgenda}
              aoMudar={(mes) => setCompetenciaAgenda(`${anoAgenda}-${mes}`)}
              opcoes={MESES}
            />
          </div>
          <div className="w-28">
            <SelectPadrao
              rotulo="Ano"
              valor={anoAgenda}
              aoMudar={(ano) => setCompetenciaAgenda(`${ano}-${mesAgenda}`)}
              opcoes={opcoesAno}
            />
          </div>
        </div>

        {erroAgenda && (
          <p className="mb-2 text-sm text-destructive" role="alert">
            {erroAgenda}
          </p>
        )}

        {carregandoAgenda ? (
          <div className="flex justify-center py-8">
            <Loader2 className="size-6 animate-spin text-muted-foreground" />
          </div>
        ) : !agenda || agenda.itens.length === 0 ? (
          <p className="py-6 text-center text-sm text-muted-foreground">
            Nenhuma recorrência prevista nesta competência.
          </p>
        ) : (
          <>
            <div className="overflow-x-auto rounded-md border-2 border-border">
              <table className="w-full min-w-[44rem] text-sm">
                <thead className="bg-muted/50 text-left">
                  <tr className="border-b border-border">
                    <th className="px-3 py-2 font-medium">Fornecedor</th>
                    <th className="px-3 py-2 font-medium">Valor esperado</th>
                    <th className="px-3 py-2 font-medium">Dia</th>
                    <th className="px-3 py-2 font-medium">Situação</th>
                    <th className="px-3 py-2 font-medium">Nota e conta a pagar</th>
                  </tr>
                </thead>
                <tbody>
                  {agenda.itens.map((item) => (
                    <tr key={item.recorrenciaId} className="border-b border-border last:border-0">
                      <td className="px-3 py-2">
                        {item.fornecedorNome}
                        {item.descricao ? (
                          <span className="block text-xs text-muted-foreground">{item.descricao}</span>
                        ) : null}
                      </td>
                      <td className="px-3 py-2 tabular-nums">{formatarMoedaBr(item.valor)}</td>
                      <td className="px-3 py-2 tabular-nums">{item.diaVencimento}</td>
                      <td className="px-3 py-2">
                        {item.situacao === 'chegou' ? (
                          <span className="font-medium text-emerald-700 dark:text-emerald-400">Chegou</span>
                        ) : item.situacao === 'atrasada' ? (
                          <span className="font-medium text-destructive">Atrasada: o dia passou e a nota não chegou</span>
                        ) : (
                          <span className="text-muted-foreground">Aguardando nota</span>
                        )}
                      </td>
                      <td className="px-3 py-2">
                        {item.notaId ? (
                          <>
                            <Link
                              href={`/entrada-notas/${item.notaId}`}
                              className="text-primary underline-offset-2 hover:underline"
                              aria-label={`Abrir a nota ${item.numeroNota ?? ''} de ${item.fornecedorNome}`}
                            >
                              NF {item.numeroNota}
                            </Link>
                            {' · '}
                            <span className="tabular-nums">{formatarMoedaBr(item.valorNota ?? 0)}</span>
                            {item.contaCodigo ? (
                              <span className="block text-xs text-muted-foreground">Conta a pagar {item.contaCodigo}</span>
                            ) : null}
                          </>
                        ) : item.numeroNota ? (
                          <>
                            <Link href="/contas-a-pagar/notas-servico" className="text-primary underline-offset-2 hover:underline" aria-label={`Abrir as notas de serviço: ${item.numeroNota} de ${item.fornecedorNome}`}>
                              {item.numeroNota}
                            </Link>
                            {' · '}
                            <span className="tabular-nums">{formatarMoedaBr(item.valorNota ?? 0)}</span>
                            {item.contaCodigo ? <span className="block text-xs text-muted-foreground">Conta a pagar {item.contaCodigo}</span> : null}
                          </>
                        ) : (
                          <span className="text-muted-foreground">—</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="mt-3 text-sm text-muted-foreground">
              Esperado no mês: <strong className="text-foreground">{formatarMoedaBr(agenda.totalEsperado)}</strong>
              {' · '}
              {agenda.quantidadeChegou} de {agenda.quantidadeRegras} já chegaram
              {agenda.quantidadeAtrasada ? (
                <>
                  {' · '}
                  <strong className="text-destructive">{agenda.quantidadeAtrasada} atrasada(s)</strong>
                </>
              ) : null}
            </p>
          </>
        )}
      </CardPadrao>

      <CardPadrao titulo="Regras ativas" descricao="Lista de recorrências de serviços e consumo.">
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <div className="relative min-w-[min(16rem,100%)] flex-1">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              className="pl-8"
              name="buscar-recorrencia"
              aria-label="Buscar recorrência por fornecedor ou descrição"
              placeholder="Buscar fornecedor ou descrição…"
              value={busca}
              onChange={(e) => setBusca(e.target.value)}
            />
          </div>
        </div>

        {mensagem && (
          <p className="mb-2 text-sm text-emerald-700 dark:text-emerald-400" role="status">
            {mensagem}
          </p>
        )}
        {erro && (
          <p className="mb-2 text-sm text-destructive" role="alert">
            {erro}
          </p>
        )}

        {carregando ? (
          <div className="flex justify-center py-10">
            <Loader2 className="size-6 animate-spin text-muted-foreground" />
          </div>
        ) : lista.length === 0 ? (
          <p className="py-8 text-center text-sm text-muted-foreground">
            Nenhuma recorrência cadastrada.
          </p>
        ) : (
          <div className="overflow-x-auto rounded-md border-2 border-border">
            <table className="w-full min-w-[56rem] text-sm">
              <thead className="bg-muted/50 text-left">
                <tr className="border-b border-border">
                  <th className="px-3 py-2 font-medium">Fornecedor</th>
                  <th className="px-3 py-2 font-medium">Valor</th>
                  <th className="px-3 py-2 font-medium">Periodicidade</th>
                  <th className="px-3 py-2 font-medium">Dia</th>
                  <th className="px-3 py-2 font-medium">Vigência</th>
                  <th className="px-3 py-2 font-medium">Situação</th>
                  <th className="px-3 py-2 font-medium">Ações</th>
                </tr>
              </thead>
              <tbody>
                {lista.map((reg) => (
                  <tr key={reg.id} className="border-b border-border last:border-0">
                    <td className="px-3 py-2">
                      {nomeDaRegra(reg)}
                      {reg.descricao ? (
                        <span className="block text-xs text-muted-foreground">{reg.descricao}</span>
                      ) : null}
                      <span className="block text-xs text-muted-foreground">
                        {reg.planoFinanceiro
                          ? `Plano: ${reg.planoFinanceiro.codigo} - ${reg.planoFinanceiro.nome}`
                          : 'Sem plano financeiro'}
                      </span>
                    </td>
                    <td className="px-3 py-2 tabular-nums">
                      {formatarMoedaBr(reg.valor)}
                      <span className="block text-xs text-muted-foreground">
                        {reg.toleranciaPercentual
                          ? `aceita ${String(reg.toleranciaPercentual).replace('.', ',')}% para mais ou menos`
                          : 'valor exato'}
                      </span>
                    </td>
                    <td className="px-3 py-2">{rotuloPeriodicidade(reg.periodicidade)}</td>
                    <td className="px-3 py-2 tabular-nums">{reg.diaVencimento}</td>
                    <td className="px-3 py-2">
                      {formatarVigencia(reg.competenciaInicio, reg.competenciaFim)}
                    </td>
                    <td className="px-3 py-2">
                      {reg.ativo ? (
                        <span className="text-emerald-700 dark:text-emerald-400">Habilitado</span>
                      ) : (
                        <span className="text-muted-foreground">Desabilitado</span>
                      )}
                    </td>
                    <td className="px-3 py-2">
                      {podeEditar && (
                        <div className="flex flex-wrap items-center gap-2">
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            aria-label={`Editar a recorrência de ${nomeDaRegra(reg)}`}
                            onClick={() => abrirEditar(reg)}
                          >
                            <Pencil className="h-3.5 w-3.5" />
                            Editar
                          </Button>
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            disabled={alternandoId === reg.id}
                            aria-label={`${reg.ativo ? 'Desabilitar' : 'Habilitar'} a recorrência de ${nomeDaRegra(reg)}`}
                            onClick={() => void alternarAtivo(reg)}
                          >
                            {reg.ativo ? 'Desabilitar' : 'Habilitar'}
                          </Button>
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </CardPadrao>

      <ModalRecorrenciaFinanceira
        aberto={modalAberto}
        modoEdicao={modoEdicao}
        registro={registroEmEdicao}
        fornecedores={fornecedores}
        aoFechar={() => setModalAberto(false)}
        aoSalvo={() => {
          setMensagem(modoEdicao ? 'Recorrência atualizada.' : 'Recorrência cadastrada.')
          void carregar(busca)
          void carregarAgenda(competenciaAgenda)
        }}
      />
    </div>
  )
}
