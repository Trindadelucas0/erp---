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
import { ChevronDown, ChevronRight, Copy, GripVertical, Pencil, Plus, Trash2 } from 'lucide-react'
import { MenuAcoesLinha } from '@/components/compartilhado/menu-acoes-linha'
import { BadgeStatus } from '@/components/ui/badge-status'
import { CabecalhoColunaOrdenavel } from '@/components/ui/cabecalho-coluna-ordenavel'
import { useOrdenacaoColunas } from '@/hooks/use-ordenacao-colunas'
import { textosContemTodosTermos } from '@/lib/normalizar-busca'
import { cn } from '@/lib/utils'
import { ROTULO_AREA } from '@/lib/endereco-wms'
import {
  FILHO_NIVEL,
  ROTULO_NOVO_FILHO,
  achatarArvoreWms,
  rotuloNivelEstruturaWms,
  situacaoWms,
  type AreaWms,
  type ItemEstruturaWms,
  type NivelEstruturaWms,
} from '@/lib/estrutura-wms'

export type ApartamentoWms = {
  id: string
  nivelId: string
  codigo: string
  codigoCompleto: string
  status: string
  bloqueadoPorCima?: boolean
}

export type PosicaoMoverWms = 'antes' | 'depois' | 'dentro'

type Linha =
  | { tipo: 'no'; no: ItemEstruturaWms; profundidade: number; temFilhos: boolean }
  | { tipo: 'ap'; ap: ApartamentoWms; profundidade: number }
  | { tipo: 'area'; area: AreaWms; profundidade: number }
  | { tipo: 'aviso'; id: string; texto: string; profundidade: number }

type Props = {
  arvore: ItemEstruturaWms[]
  apartamentosPorNivel: Record<string, ApartamentoWms[]>
  busca: string
  filtroStatus: 'todos' | 'ativo' | 'bloqueado'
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
  aoEditarArea: (area: AreaWms) => void
  aoStatusArea: (area: AreaWms, status: string) => void
  aoNovaVaga: (area: AreaWms) => void
  aoExcluirVaga?: (area: AreaWms) => void
  aoGerarEmMassa?: (no: ItemEstruturaWms) => void
  aoMoverNo?: (id: string, alvoId: string, posicao: PosicaoMoverWms) => void
  aoMoverAp?: (id: string, alvoId: string, posicao: 'antes' | 'depois') => void
}

type ItemComSituacao = { status?: string; bloqueadoPorCima?: boolean }

/** Situação escrita na linha: em uso, bloqueado, ou bloqueado por algo acima. */
function SituacaoDaLinha({ item }: { item: ItemComSituacao }) {
  const bloqueado = situacaoWms(item) === 'bloqueado'
  return (
    <BadgeStatus variante={bloqueado ? 'pendente' : 'ativo'}>
      {!bloqueado ? 'Em uso' : item.status === 'bloqueado' ? 'Bloqueado' : 'Bloqueado (pelo nível acima)'}
    </BadgeStatus>
  )
}

/** Bloquear e desbloquear ficam sempre à vista, com texto. */
function BotaoBloqueio({ item, nome, aoStatus }: { item: ItemComSituacao; nome: string; aoStatus: (status: string) => void }) {
  const bloqueado = item.status === 'bloqueado'
  return (
    <button
      type="button"
      name={bloqueado ? 'desbloquear-endereco' : 'bloquear-endereco'}
      aria-label={`${bloqueado ? 'Desbloquear' : 'Bloquear'} ${nome}`}
      className="h-8 shrink-0 rounded-md border border-border px-2 text-xs font-medium hover:bg-muted"
      onClick={() => aoStatus(bloqueado ? 'ativo' : 'bloqueado')}
    >
      {bloqueado ? 'Desbloquear' : 'Bloquear'}
    </button>
  )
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
  const nomeDoItem = `${rotuloNivelEstruturaWms(no.nivel).toLowerCase()} ${no.codigo}`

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
      <td data-cartao="titulo" className="w-2/5 max-w-0 px-4 py-2">
        <div className="flex min-w-0 items-center gap-1.5" style={{ paddingLeft: `${profundidade * 16}px` }}>
          {temFilhos ? (
            <button type="button" className="shrink-0 rounded p-0.5 hover:bg-muted" aria-label={`${expandido ? 'Recolher' : 'Abrir'} ${nomeDoItem}`} aria-expanded={expandido} onClick={aoExpandir}>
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
                ({no.qtdApartamentos} {no.qtdApartamentos === 1 ? 'posição' : 'posições'})
              </span>
            ) : null}
          </span>
        </div>
      </td>
      <td className="px-2 py-2 text-muted-foreground">
        {rotuloNivelEstruturaWms(no.nivel)}
      </td>
      <td className="px-2 py-2">
        <SituacaoDaLinha item={no} />
      </td>
      <td className="px-2 py-2">
        <div className="flex items-center justify-end gap-1">
          {podeEditar ? <BotaoBloqueio item={no} nome={nomeDoItem} aoStatus={aoStatus} /> : null}
          {podeCriar && filho ? (
            <button
              type="button"
              className="flex h-8 w-8 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground"
              title={ROTULO_NOVO_FILHO[no.nivel] ?? 'Novo'}
              aria-label={`${ROTULO_NOVO_FILHO[no.nivel] ?? 'Novo'} em ${nomeDoItem}`}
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

/** Área do local (recebimento, expedição ou avaria) ou vaga da expedição. Não arrasta nem muda de código. */
function LinhaArea({
  area,
  profundidade,
  podeEditar,
  podeCriar,
  aoEditar,
  aoStatus,
  aoNovaVaga,
  aoExcluir,
}: {
  area: AreaWms
  profundidade: number
  podeEditar: boolean
  podeCriar: boolean
  aoEditar: () => void
  aoStatus: (status: string) => void
  aoNovaVaga: () => void
  aoExcluir?: () => void
}) {
  const rotulo = area.vaga ? `Vaga da expedição${area.nome ? ` (${area.nome})` : ''}` : `Área de ${ROTULO_AREA[area.area].toLowerCase()}`
  return (
    <tr className="border-b border-border/60 bg-muted/20">
      <td className="hidden px-1 py-2 sm:table-cell" />
      <td data-cartao="titulo" className="w-2/5 max-w-0 px-4 py-2">
        <div className="flex min-w-0 items-center gap-1.5" style={{ paddingLeft: `${profundidade * 16 + (area.vaga ? 36 : 20)}px` }}>
          <span className="truncate font-mono" title={area.codigoCompleto}>
            {area.codigoCompleto}
          </span>
        </div>
      </td>
      <td className="px-2 py-2 text-muted-foreground">{rotulo}</td>
      <td className="px-2 py-2">
        <SituacaoDaLinha item={area} />
      </td>
      <td className="px-2 py-2">
        <div className="flex items-center justify-end gap-1">
          {podeEditar ? <BotaoBloqueio item={area} nome={area.codigoCompleto} aoStatus={aoStatus} /> : null}
          {podeCriar && area.area === 'expedicao' && !area.vaga ? (
            <button
              type="button"
              name="nova-vaga-expedicao"
              className="h-8 shrink-0 rounded-md border border-border px-2 text-xs font-medium hover:bg-muted"
              onClick={aoNovaVaga}
            >
              Nova vaga
            </button>
          ) : null}
          {area.vaga ? (
            <MenuAcoesLinha
              ariaLabel={`Ações da vaga ${area.codigoCompleto}`}
              itens={[
                { rotulo: 'Editar', icone: Pencil, onClick: aoEditar, oculto: !podeEditar },
                { rotulo: 'Excluir', icone: Trash2, onClick: () => aoExcluir?.(), destrutivo: true, oculto: !podeEditar || !aoExcluir },
              ]}
            />
          ) : null}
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
      <td data-cartao="titulo" className="w-2/5 max-w-0 px-4 py-2">
        <div className="flex min-w-0 items-center gap-1.5" style={{ paddingLeft: `${profundidade * 16 + 20}px` }}>
          <span className="truncate font-mono" title={ap.codigoCompleto}>
            {ap.codigo}
            <span className="ml-2 text-xs text-muted-foreground">{ap.codigoCompleto}</span>
          </span>
        </div>
      </td>
      <td className="px-2 py-2 text-muted-foreground">Posição</td>
      <td className="px-2 py-2">
        <SituacaoDaLinha item={ap} />
      </td>
      <td className="px-2 py-2">
        <div className="flex items-center justify-end gap-1">
          {podeEditar ? <BotaoBloqueio item={ap} nome={`posição ${ap.codigoCompleto}`} aoStatus={aoStatus} /> : null}
          <MenuAcoesLinha
            ariaLabel={`Ações da posição ${ap.codigoCompleto}`}
            itens={[
              { rotulo: 'Editar', icone: Pencil, onClick: aoEditar, oculto: !podeEditar },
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

export function ArvoreEnderecosWms(props: Props) {
  const { ordenacao, alternarOrdenacao } = useOrdenacaoColunas<'nome' | 'situacao'>()
  const sensores = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }))
  const [arrastando, setArrastando] = useState<string | null>(null)

  const linhas: Linha[] = useMemo(() => {
    const achatado = achatarArvoreWms(props.arvore, props.expandidos)
    const saida: Linha[] = []
    const passaNoFiltro = (item: ItemComSituacao) => props.filtroStatus === 'todos' || props.filtroStatus === situacaoWms(item)
    for (const no of achatado) {
      const matchStatus = passaNoFiltro(no)
      const matchBusca =
        !props.busca.trim() ||
        textosContemTodosTermos([no.codigo, no.nome, ...(no.filhos ?? []).map((f) => f.codigo)], props.busca)
      if (matchStatus && matchBusca) {
        saida.push({ tipo: 'no', no, profundidade: no.profundidade, temFilhos: no.temFilhos })
      }
      // As áreas do local vêm logo abaixo dele, antes das ruas.
      if (no.nivel === 'departamento' && props.expandidos.has(no.id)) {
        if (no.usaAreasDe) {
          const dono = props.arvore.find((l) => l.id === no.usaAreasDe)
          saida.push({ tipo: 'aviso', id: `areas-${no.id}`, texto: `Recebimento, expedição e avaria: usa as áreas do local ${dono?.codigo ?? ''}.`, profundidade: no.profundidade + 1 })
        }
        for (const area of no.areas ?? []) {
          const okQ = !props.busca.trim() || textosContemTodosTermos([area.codigoCompleto, area.nome ?? '', ROTULO_AREA[area.area]], props.busca)
          if (passaNoFiltro(area) && okQ) saida.push({ tipo: 'area', area, profundidade: no.profundidade + 1 })
        }
      }
      if (no.nivel === 'nivel' && props.expandidos.has(no.id)) {
        const aps = props.apartamentosPorNivel[no.id] ?? []
        for (const ap of aps) {
          const okSt = passaNoFiltro(ap)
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
      const situacaoDa = (l: Linha) => (l.tipo === 'no' ? situacaoWms(l.no) : l.tipo === 'ap' ? situacaoWms(l.ap) : l.tipo === 'area' ? situacaoWms(l.area) : '')
      saida.sort((a, b) => situacaoDa(a).localeCompare(situacaoDa(b)) * fator)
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
              <th className="px-2 py-2 text-right font-medium">Ações</th>
            </tr>
          </thead>
          <tbody>
            {linhas.length === 0 ? (
              <tr>
                <td colSpan={5} className="px-4 py-8 text-center text-muted-foreground">
                  Nenhum endereço. Use Cadastrar endereços (do local até a posição) ou Novo local.
                </td>
              </tr>
            ) : (
              linhas.map((linha) =>
                linha.tipo === 'aviso' ? (
                  <tr key={linha.id} className="border-b border-border/60 bg-muted/20">
                    <td className="hidden sm:table-cell" />
                    <td colSpan={4} className="px-4 py-2 text-sm text-muted-foreground" style={{ paddingLeft: `${linha.profundidade * 16 + 36}px` }}>
                      {linha.texto}
                    </td>
                  </tr>
                ) : linha.tipo === 'area' ? (
                  <LinhaArea
                    key={linha.area.id}
                    area={linha.area}
                    profundidade={linha.profundidade}
                    podeEditar={props.podeEditar}
                    podeCriar={props.podeCriar}
                    aoEditar={() => props.aoEditarArea(linha.area)}
                    aoStatus={(s) => props.aoStatusArea(linha.area, s)}
                    aoNovaVaga={() => props.aoNovaVaga(linha.area)}
                    aoExcluir={props.aoExcluirVaga ? () => props.aoExcluirVaga?.(linha.area) : undefined}
                  />
                ) : linha.tipo === 'no' ? (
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
