'use client'

import { useMemo, useState } from 'react'
import {
  DndContext,
  PointerSensor,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
} from '@dnd-kit/core'
import { restrictToVerticalAxis } from '@dnd-kit/modifiers'
import { ChevronDown, ChevronRight, Copy, GripVertical, Pencil, Plus, Power, Trash2 } from 'lucide-react'
import { MenuAcoesLinha } from '@/components/compartilhado/menu-acoes-linha'
import { BadgeStatus } from '@/components/ui/badge-status'
import { CabecalhoColunaOrdenavel } from '@/components/ui/cabecalho-coluna-ordenavel'
import { useOrdenacaoColunas } from '@/hooks/use-ordenacao-colunas'
import { textosContemTodosTermos } from '@/lib/normalizar-busca'
import { cn } from '@/lib/utils'
import {
  FILHO_NIVEL,
  ROTULO_NOVO_FILHO,
  achatarArvoreWms,
  rotuloNivelEstruturaWms,
  type ItemEstruturaWms,
  type NivelEstruturaWms,
} from '@/lib/estrutura-wms'

export type ApartamentoWms = {
  id: string
  nivelId: string
  codigo: string
  codigoCompleto: string
  status: string
  ativo: boolean
  tipoEndereco?: string | null
  zona?: string | null
  capacidadePesoKg?: number | null
}

const ROTULO_TIPO_ENDERECO: Record<string, string> = {
  recebimento: 'Recebimento',
  expedicao: 'Expedição',
  avaria: 'Avaria',
  quarentena: 'Quarentena',
}

/** Texto do tipo, zona e limite de peso do apartamento (vazio se é armazenagem sem atributos). */
function atributosDoApartamento(ap: ApartamentoWms): string {
  return [
    ROTULO_TIPO_ENDERECO[ap.tipoEndereco ?? ''] ?? '',
    ap.zona ? `Zona ${ap.zona}` : '',
    ap.capacidadePesoKg ? `até ${ap.capacidadePesoKg.toLocaleString('pt-BR')} kg` : '',
  ]
    .filter(Boolean)
    .join(' · ')
}

export type PosicaoMoverWms = 'antes' | 'depois' | 'dentro'

type Linha =
  | { tipo: 'no'; no: ItemEstruturaWms; profundidade: number; temFilhos: boolean }
  | { tipo: 'ap'; ap: ApartamentoWms; profundidade: number }

type Props = {
  arvore: ItemEstruturaWms[]
  apartamentosPorNivel: Record<string, ApartamentoWms[]>
  busca: string
  filtroStatus: 'todos' | 'ativo' | 'bloqueado' | 'inativo'
  podeEditar: boolean
  podeCriar: boolean
  expandidos: Set<string>
  aoAlternarExpansao: (id: string) => void
  aoEditarNo: (no: ItemEstruturaWms) => void
  aoEditarAp: (ap: ApartamentoWms) => void
  aoNovoFilho: (no: ItemEstruturaWms) => void
  aoStatusNo: (no: ItemEstruturaWms, status: string) => void
  aoStatusAp: (ap: ApartamentoWms, status: string) => void
  aoExcluirNo?: (no: ItemEstruturaWms) => void
  aoExcluirAp?: (ap: ApartamentoWms) => void
  aoGerarEmMassa?: (no: ItemEstruturaWms) => void
  aoMoverNo?: (id: string, alvoId: string, posicao: PosicaoMoverWms) => void
  aoMoverAp?: (id: string, alvoId: string, posicao: 'antes' | 'depois') => void
}

function varianteStatus(status: string, ativo: boolean) {
  if (status === 'bloqueado') return 'pendente' as const
  if (status === 'inativo' || !ativo) return 'inativo' as const
  return 'ativo' as const
}

function rotuloStatus(status: string, ativo: boolean) {
  if (status === 'bloqueado') return 'Bloqueado'
  if (status === 'inativo' || !ativo) return 'Inativo'
  return 'Ativo'
}

function LinhaNo({
  no,
  profundidade,
  temFilhos,
  expandido,
  arrastar,
  podeEditar,
  podeCriar,
  aoExpandir,
  aoEditar,
  aoNovoFilho,
  aoStatus,
  aoExcluir,
  aoGerarEmMassa,
}: {
  no: ItemEstruturaWms
  profundidade: number
  temFilhos: boolean
  expandido: boolean
  arrastar: boolean
  podeEditar: boolean
  podeCriar: boolean
  aoExpandir: () => void
  aoEditar: () => void
  aoNovoFilho: () => void
  aoStatus: (status: string) => void
  aoExcluir?: () => void
  aoGerarEmMassa?: () => void
}) {
  const { attributes, listeners, setNodeRef: setDrag } = useDraggable({
    id: `no-${no.id}`,
    disabled: !arrastar,
  })
  const { setNodeRef: setDrop, isOver } = useDroppable({ id: `no-${no.id}` })
  const filho = FILHO_NIVEL[no.nivel as NivelEstruturaWms]
  const status = no.status ?? (no.ativo ? 'ativo' : 'inativo')

  return (
    <tr ref={setDrop} className={cn('border-b border-border/60', isOver && 'bg-primary/10')}>
      <td className="hidden px-1 py-2 sm:table-cell">
        {arrastar && (
          <button
            ref={setDrag}
            type="button"
            className="flex h-8 w-8 items-center justify-center rounded text-muted-foreground hover:bg-muted cursor-grab"
            title="Arrastar"
            {...listeners}
            {...attributes}
          >
            <GripVertical className="size-4" />
          </button>
        )}
      </td>
      <td data-cartao="titulo" className="max-w-0 px-4 py-2">
        <div className="flex min-w-0 items-center gap-1.5" style={{ paddingLeft: `${profundidade * 16}px` }}>
          {temFilhos ? (
            <button type="button" className="shrink-0 rounded p-0.5 hover:bg-muted" onClick={aoExpandir}>
              {expandido ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />}
            </button>
          ) : (
            <span className="inline-block w-5" />
          )}
          <span className="truncate font-medium" title={`${no.codigo} — ${no.nome}`}>
            {no.codigo}
            {no.nome && no.nome !== no.codigo ? ` — ${no.nome}` : ''}
            {typeof no.qtdApartamentos === 'number' && no.qtdApartamentos > 0 ? (
              <span className="ml-2 text-xs font-normal text-muted-foreground">
                ({no.qtdApartamentos} AP)
              </span>
            ) : null}
          </span>
        </div>
      </td>
      <td className="px-2 py-2 text-muted-foreground">
        {rotuloNivelEstruturaWms(no.nivel)}
      </td>
      <td className="px-2 py-2">
        <BadgeStatus variante={varianteStatus(status, no.ativo)}>{rotuloStatus(status, no.ativo)}</BadgeStatus>
      </td>
      <td className="px-2 py-2">
        <div className="flex items-center justify-end gap-1">
          {podeCriar && filho ? (
            <button
              type="button"
              className="flex h-8 w-8 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground"
              title={ROTULO_NOVO_FILHO[no.nivel] ?? 'Novo'}
              onClick={aoNovoFilho}
            >
              <Plus className="size-4" />
            </button>
          ) : null}
          <MenuAcoesLinha
            ariaLabel={`Ações de ${no.codigo}`}
            itens={[
              { rotulo: 'Editar', icone: Pencil, onClick: aoEditar, oculto: !podeEditar },
              {
                rotulo: 'Cadastrar vários aqui',
                icone: Copy,
                onClick: () => aoGerarEmMassa?.(),
                oculto: !podeCriar || !aoGerarEmMassa,
              },
              {
                rotulo: status === 'inativo' ? 'Ativar' : 'Inativar',
                icone: Power,
                onClick: () => aoStatus(status === 'inativo' ? 'ativo' : 'inativo'),
                oculto: !podeEditar,
              },
              {
                rotulo: 'Excluir',
                icone: Trash2,
                onClick: () => aoExcluir?.(),
                destrutivo: true,
                oculto: !podeEditar || !aoExcluir,
              },
            ]}
          />
        </div>
      </td>
    </tr>
  )
}

function LinhaAp({
  ap,
  profundidade,
  arrastar,
  podeEditar,
  aoEditar,
  aoStatus,
  aoExcluir,
}: {
  ap: ApartamentoWms
  profundidade: number
  arrastar: boolean
  podeEditar: boolean
  aoEditar: () => void
  aoStatus: (status: string) => void
  aoExcluir?: () => void
}) {
  const { attributes, listeners, setNodeRef: setDrag } = useDraggable({
    id: `ap-${ap.id}`,
    disabled: !arrastar,
  })
  const { setNodeRef: setDrop, isOver } = useDroppable({ id: `ap-${ap.id}` })
  return (
    <tr ref={setDrop} className={cn('border-b border-border/60', isOver && 'bg-primary/10')}>
      <td className="hidden px-1 py-2 sm:table-cell">
        {arrastar && (
          <button
            ref={setDrag}
            type="button"
            className="flex h-8 w-8 items-center justify-center rounded text-muted-foreground hover:bg-muted cursor-grab"
            title="Arrastar"
            {...listeners}
            {...attributes}
          >
            <GripVertical className="size-4" />
          </button>
        )}
      </td>
      <td data-cartao="titulo" className="max-w-0 px-4 py-2">
        <div className="flex min-w-0 items-center gap-1.5" style={{ paddingLeft: `${profundidade * 16 + 20}px` }}>
          <span className="truncate font-mono" title={ap.codigoCompleto}>
            {ap.codigo}
            <span className="ml-2 text-xs text-muted-foreground">{ap.codigoCompleto}</span>
          </span>
        </div>
      </td>
      <td className="px-2 py-2 text-muted-foreground">
        Apartamento
        {atributosDoApartamento(ap) ? <span className="block text-xs font-medium text-foreground">{atributosDoApartamento(ap)}</span> : null}
      </td>
      <td className="px-2 py-2">
        <BadgeStatus variante={varianteStatus(ap.status, ap.ativo)}>
          {rotuloStatus(ap.status, ap.ativo)}
        </BadgeStatus>
      </td>
      <td className="px-2 py-2">
        <MenuAcoesLinha
          ariaLabel={`Ações do apartamento ${ap.codigo}`}
          itens={[
            { rotulo: 'Editar', icone: Pencil, onClick: aoEditar, oculto: !podeEditar },
            {
              rotulo: ap.status === 'inativo' ? 'Ativar' : 'Inativar',
              icone: Power,
              onClick: () => aoStatus(ap.status === 'inativo' ? 'ativo' : 'inativo'),
              oculto: !podeEditar,
            },
            {
              rotulo: 'Excluir',
              icone: Trash2,
              onClick: () => aoExcluir?.(),
              destrutivo: true,
              oculto: !podeEditar || !aoExcluir,
            },
          ]}
        />
      </td>
    </tr>
  )
}

export function ArvoreEnderecosWms(props: Props) {
  const { ordenacao, alternarOrdenacao } = useOrdenacaoColunas<'nome' | 'situacao'>()
  const sensores = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }))
  const [arrastando, setArrastando] = useState<string | null>(null)

  const linhas: Linha[] = useMemo(() => {
    const achatado = achatarArvoreWms(props.arvore, props.expandidos)
    const saida: Linha[] = []
    for (const no of achatado) {
      const status = no.status ?? (no.ativo ? 'ativo' : 'inativo')
      const matchStatus =
        props.filtroStatus === 'todos' ||
        props.filtroStatus === status ||
        (props.filtroStatus === 'ativo' && no.ativo && status === 'ativo')
      const matchBusca =
        !props.busca.trim() ||
        textosContemTodosTermos([no.codigo, no.nome, ...(no.filhos ?? []).map((f) => f.codigo)], props.busca)
      if (matchStatus && matchBusca) {
        saida.push({ tipo: 'no', no, profundidade: no.profundidade, temFilhos: no.temFilhos })
      }
      if (no.nivel === 'nivel' && props.expandidos.has(no.id)) {
        const aps = props.apartamentosPorNivel[no.id] ?? []
        for (const ap of aps) {
          const st = ap.status ?? (ap.ativo ? 'ativo' : 'inativo')
          const okSt = props.filtroStatus === 'todos' || props.filtroStatus === st
          const okQ =
            !props.busca.trim() ||
            textosContemTodosTermos([ap.codigo, ap.codigoCompleto], props.busca)
          if (okSt && okQ) {
            saida.push({ tipo: 'ap', ap, profundidade: no.profundidade + 1 })
          }
        }
      }
    }
    if (ordenacao?.coluna === 'situacao') {
      const fator = ordenacao.direcao === 'desc' ? -1 : 1
      saida.sort((a, b) => {
        const sa = a.tipo === 'no' ? a.no.status ?? '' : a.ap.status
        const sb = b.tipo === 'no' ? b.no.status ?? '' : b.ap.status
        return sa.localeCompare(sb) * fator
      })
    }
    return saida
  }, [props.arvore, props.expandidos, props.apartamentosPorNivel, props.busca, props.filtroStatus, ordenacao])

  const arrastar = Boolean(props.podeEditar && (props.aoMoverNo || props.aoMoverAp) && !props.busca.trim())

  function aoDragEnd(evento: DragEndEvent) {
    setArrastando(null)
    const active = String(evento.active.id)
    const over = evento.over ? String(evento.over.id) : ''
    if (!over || active === over) return
    const [tipoA, idA] = active.split('-')
    const [tipoB, idB] = over.split('-')
    if (!idA || !idB) return
    if (tipoA === 'ap' && tipoB === 'ap' && props.aoMoverAp) {
      props.aoMoverAp(idA, idB, 'depois')
      return
    }
    if (tipoA === 'no' && tipoB === 'no' && props.aoMoverNo) {
      const origem = linhas.find((l) => l.tipo === 'no' && l.no.id === idA)
      const destino = linhas.find((l) => l.tipo === 'no' && l.no.id === idB)
      if (!origem || origem.tipo !== 'no' || !destino || destino.tipo !== 'no') return
      const filhoLegal = FILHO_NIVEL[destino.no.nivel as NivelEstruturaWms]
      if (filhoLegal && filhoLegal === origem.no.nivel) {
        props.aoMoverNo(idA, idB, 'dentro')
        return
      }
      props.aoMoverNo(idA, idB, 'depois')
    }
  }

  return (
    <DndContext
      sensors={sensores}
      modifiers={[restrictToVerticalAxis]}
      onDragStart={(e) => setArrastando(String(e.active.id))}
      onDragEnd={aoDragEnd}
      onDragCancel={() => setArrastando(null)}
    >
      <div className={cn('overflow-x-auto', arrastando && 'select-none')}>
        <table className="w-full min-w-[40rem] text-sm">
          <thead>
            <tr className="border-b border-border text-left">
              <th className="hidden w-10 sm:table-cell" />
              <CabecalhoColunaOrdenavel
                coluna="nome"
                rotulo="Nome"
                ordenacao={ordenacao}
                onOrdenar={alternarOrdenacao}
              />
              <th className="px-2 py-2 font-medium">Nível</th>
              <CabecalhoColunaOrdenavel
                coluna="situacao"
                rotulo="Situação"
                ordenacao={ordenacao}
                onOrdenar={alternarOrdenacao}
              />
              <th className="w-12 px-2 py-2" />
            </tr>
          </thead>
          <tbody>
            {linhas.length === 0 ? (
              <tr>
                <td colSpan={5} className="px-4 py-8 text-center text-muted-foreground">
                  Nenhum endereço. Use Cadastrar endereços (departamento até o apartamento) ou Novo departamento.
                </td>
              </tr>
            ) : (
              linhas.map((linha) =>
                linha.tipo === 'no' ? (
                  <LinhaNo
                    key={linha.no.id}
                    no={linha.no}
                    profundidade={linha.profundidade}
                    temFilhos={linha.temFilhos}
                    expandido={props.expandidos.has(linha.no.id)}
                    arrastar={arrastar}
                    podeEditar={props.podeEditar}
                    podeCriar={props.podeCriar}
                    aoExpandir={() => props.aoAlternarExpansao(linha.no.id)}
                    aoEditar={() => props.aoEditarNo(linha.no)}
                    aoNovoFilho={() => props.aoNovoFilho(linha.no)}
                    aoStatus={(s) => props.aoStatusNo(linha.no, s)}
                    aoExcluir={props.aoExcluirNo ? () => props.aoExcluirNo?.(linha.no) : undefined}
                    aoGerarEmMassa={
                      props.aoGerarEmMassa ? () => props.aoGerarEmMassa?.(linha.no) : undefined
                    }
                  />
                ) : (
                  <LinhaAp
                    key={linha.ap.id}
                    ap={linha.ap}
                    profundidade={linha.profundidade}
                    arrastar={arrastar}
                    podeEditar={props.podeEditar}
                    aoEditar={() => props.aoEditarAp(linha.ap)}
                    aoStatus={(s) => props.aoStatusAp(linha.ap, s)}
                    aoExcluir={props.aoExcluirAp ? () => props.aoExcluirAp?.(linha.ap) : undefined}
                  />
                )
              )
            )}
          </tbody>
        </table>
      </div>
    </DndContext>
  )
}
