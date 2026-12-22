'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { Plus } from 'lucide-react'
import { ProtegerRota } from '@/components/compartilhado/proteger-rota'
import { usePermissao } from '@/hooks/use-permissao'
import { clienteHttp } from '@/services/api'
import { extrairMensagemApi } from '@/lib/extrair-mensagem-api'
import { CardPadrao } from '@/components/ui/card-padrao'
import { TituloPagina } from '@/components/ui/titulo-pagina'
import { BotaoPrimario } from '@/components/ui/botao-primario'
import { Button } from '@/components/ui/button'
import { SelectPadrao } from '@/components/ui/select-padrao'
import { CampoBuscaLista } from '@/components/compartilhado/campo-busca-lista'
import { ControlesPaginacao, type ItensPorPagina } from '@/components/ui/controles-paginacao'
import { LinhasSkeletonTabela } from '@/components/ui/linhas-skeleton-tabela'
import {
  BadgePrioridadeRequisicao,
  BadgeStatusRequisicao,
} from '@/components/requisicoes-wms/badges-requisicao'
import {
  formatarNumeroRequisicao,
  origemDestino,
  OPCOES_PRIORIDADE,
  OPCOES_STATUS,
  OPCOES_TIPO_OPERACAO,
  ROTULO_TIPO_OPERACAO,
  rotuloNfDaRequisicao,
  type ListaRequisicoes,
  type RequisicaoWms,
} from '@/lib/requisicoes-wms'
import { cn } from '@/lib/utils'

function ConteudoLista() {
  const podeCriar = usePermissao('estoque:create')
  // Painel do depósito: abre em todas as ordens. O operador recebe o trabalho pela Minha missão.
  const [fila, setFila] = useState<'minha' | 'todas'>('todas')
  const [q, setQ] = useState('')
  const [status, setStatus] = useState('')
  const [tipo, setTipo] = useState('')
  const [prioridade, setPrioridade] = useState('')
  const [itens, setItens] = useState<RequisicaoWms[]>([])
  const [total, setTotal] = useState(0)
  const [resumo, setResumo] = useState<Record<string, number>>({})
  const [carregando, setCarregando] = useState(true)
  const [erro, setErro] = useState('')
  const [pagina, setPagina] = useState(1)
  const [porPagina, setPorPagina] = useState<ItensPorPagina>(50)
  const ultimaConsulta = useRef(0)
  /** Mudou o filtro: volta para a primeira página. */
  const filtrar =
    <T,>(mudar: (valor: T) => void) =>
    (valor: T) => {
      mudar(valor)
      setPagina(1)
    }


  const carregar = useCallback(async () => {
    const vez = ++ultimaConsulta.current
    setCarregando(true)
    setErro('')
    try {
      const { data } = await clienteHttp.get<ListaRequisicoes>('/requisicoes', {
        params: {
          fila,
          ...(q.trim() ? { q: q.trim() } : {}),
          ...(status ? { status } : {}),
          ...(tipo ? { tipo } : {}),
          ...(prioridade ? { prioridade } : {}),
          pagina,
          limite: porPagina,
        },
      })
      // Chegou depois de uma busca mais nova: não troca a lista pela antiga.
      if (vez !== ultimaConsulta.current) return
      setItens(data.itens)
      setTotal(data.total)
      setResumo(data.resumoPorStatus ?? {})
    } catch (e) {
      if (vez !== ultimaConsulta.current) return
      setErro(extrairMensagemApi(e, 'Não foi possível carregar as requisições.'))
      setItens([])
      setTotal(0)
    } finally {
      if (vez === ultimaConsulta.current) setCarregando(false)
    }
  }, [pagina, porPagina, fila, q, status, tipo, prioridade])

  useEffect(() => {
    void carregar()
  }, [carregar])

  const cards = [
    { chave: '_total', rotulo: 'Total', valor: resumo._total ?? total },
    { chave: 'pendente', rotulo: 'Pendente', valor: resumo.pendente ?? 0 },
    { chave: 'disponivel', rotulo: 'Disponível', valor: resumo.disponivel ?? 0 },
    { chave: 'em_execucao', rotulo: 'Em execução', valor: resumo.em_execucao ?? 0 },
    { chave: 'pausada', rotulo: 'Pausadas', valor: resumo.pausada ?? 0 },
    { chave: 'concluida', rotulo: 'Concluídas', valor: resumo.concluida ?? 0 },
  ]

  return (
    <div className="space-y-4">
      <TituloPagina
        subtitulo="Painel do depósito: acompanhe todas as ordens, crie tarefa manual e mude a prioridade. O operador recebe o trabalho pela tela Minha missão."
        aoLadoDoTitulo={
          podeCriar ? (
            <BotaoPrimario asChild>
              <Link href="/requisicoes/nova">
                <Plus className="mr-1 size-4" />
                Nova requisição
              </Link>
            </BotaoPrimario>
          ) : undefined
        }
      >
        Requisições
      </TituloPagina>

      <p className="text-sm">
        <Link href="/separacao/missao" className="font-medium text-primary underline">
          Vai executar uma tarefa? Abra a Minha missão
        </Link>
      </p>

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
        {cards.map((c) => (
          <div key={c.chave} className="rounded-lg border-2 border-border bg-card px-3 py-2">
            <p className="text-xs text-muted-foreground">{c.rotulo}</p>
            <p className="text-lg font-semibold">{c.valor}</p>
          </div>
        ))}
      </div>

      <CardPadrao
        titulo="Ordens do depósito"
        descricao="Prioridade crítica primeiro. Para passar uma tarefa na frente, abra a ordem e mude a prioridade para Crítica: o sistema entrega antes e, sem ninguém livre, pede a interrupção (Configurações › Logística › Distribuição do trabalho)."
      >
        <div className="mb-4 flex flex-wrap items-end gap-3">
          <div className="min-w-[12rem] flex-1">
            <CampoBuscaLista
              nomeCampo="busca-lista-requisicoes"
              rotulo="Busca"
              value={q}
              onChange={(e) => filtrar(setQ)(e.target.value)}
              placeholder="Número, produto, endereço…"
            />
          </div>
          <SelectPadrao
            rotulo="Tipo"
            valor={tipo}
            aoMudar={filtrar(setTipo)}
            opcoes={[
              { value: '', label: 'Todos' },
              ...OPCOES_TIPO_OPERACAO,
              { value: 'contagem_entrada', label: ROTULO_TIPO_OPERACAO.contagem_entrada },
              { value: 'armazenagem', label: ROTULO_TIPO_OPERACAO.armazenagem },
            ]}
          />
          <SelectPadrao
            rotulo="Status"
            valor={status}
            aoMudar={filtrar(setStatus)}
            opcoes={[{ value: '', label: 'Todos' }, ...OPCOES_STATUS]}
          />
          <SelectPadrao
            rotulo="Prioridade"
            valor={prioridade}
            aoMudar={filtrar(setPrioridade)}
            opcoes={[{ value: '', label: 'Todas' }, ...OPCOES_PRIORIDADE]}
          />
          <div className="flex gap-2 max-sm:flex-wrap">
            <Button
              type="button"
              size="sm"
              variant={fila === 'todas' ? 'default' : 'outline'}
              aria-pressed={fila === 'todas'}
              onClick={() => filtrar(setFila)('todas')}
            >
              Todas as ordens
            </Button>
            <Button
              type="button"
              size="sm"
              variant={fila === 'minha' ? 'default' : 'outline'}
              aria-pressed={fila === 'minha'}
              onClick={() => filtrar(setFila)('minha')}
            >
              Só as que estão comigo
            </Button>
          </div>
        </div>

        {erro ? (
          <div className="space-y-2">
            <p className="text-sm text-destructive">{erro}</p>
            <Button type="button" size="sm" variant="outline" onClick={() => void carregar()}>
              Tentar de novo
            </Button>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[52rem] text-sm">
              <thead>
                <tr className="border-b border-border text-left text-muted-foreground">
                  <th className="px-2 py-2">Nº</th>
                  <th className="px-2 py-2">Prioridade</th>
                  <th className="px-2 py-2">Tipo</th>
                  <th className="px-2 py-2">NF</th>
                  <th className="px-2 py-2">Origem → Destino</th>
                  <th className="px-2 py-2">Qtd</th>
                  <th className="px-2 py-2">Responsável</th>
                  <th className="px-2 py-2">Status</th>
                </tr>
              </thead>
              <tbody>
                {carregando ? (
                  <LinhasSkeletonTabela linhas={5} colunas={8} />
                ) : itens.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="px-2 py-8 text-center text-muted-foreground">
                      Nenhuma requisição nesta fila.
                    </td>
                  </tr>
                ) : (
                  itens.map((item) => (
                    <tr key={item.id} className="border-b border-border last:border-0">
                      <td className="px-2 py-2">
                        <Link
                          href={`/requisicoes/${item.id}`}
                          className={cn('font-medium text-primary underline-offset-2 hover:underline')}
                        >
                          {formatarNumeroRequisicao(item.numero)}
                        </Link>
                      </td>
                      <td className="px-2 py-2">
                        <BadgePrioridadeRequisicao prioridade={item.prioridade} />
                      </td>
                      <td className="px-2 py-2">{ROTULO_TIPO_OPERACAO[item.tipoOperacao]}</td>
                      <td className="px-2 py-2">{rotuloNfDaRequisicao(item.nfeRecebidaChave) ?? '—'}</td>
                      <td className="px-2 py-2">{origemDestino(item)}</td>
                      <td className="px-2 py-2">{item.quantidade ?? '—'}</td>
                      <td className="px-2 py-2">{item.responsavelNome ?? '—'}</td>
                      <td className="px-2 py-2">
                        <BadgeStatusRequisicao status={item.status} />
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
            <ControlesPaginacao total={total} pagina={pagina} itensPorPagina={porPagina} onPaginaChange={setPagina} onItensPorPaginaChange={filtrar(setPorPagina)} />
          </div>
        )}
      </CardPadrao>
    </div>
  )
}

export default function PaginaRequisicoes() {
  return (
    <ProtegerRota chaveDaPagina="requisicoes">
      <ConteudoLista />
    </ProtegerRota>
  )
}
