'use client'

/**
 * Acesso ao sistema, tela por tela (checkboxes nativos com rótulo).
 *
 * Cada tela tem três níveis: abrir, ações (criar, editar, excluir, aprovar) e detalhes
 * (ações especiais e blocos de campos). Ver lib/liberacoes.
 *
 * No cargo define o acesso; no funcionário define os acessos EXTRAS — o que já vem do
 * cargo aparece marcado e travado ("pelo cargo").
 */
import { useMemo, useState } from 'react'
import { GRUPOS_DO_MENU, iconeDaPagina } from '@/lib/menu-grupos'
import {
  CATALOGO_TELAS,
  alternarItem,
  alternarTela,
  alternarTudoDaTela,
  dependenciaEmFalta,
  itemLiberado,
  itensDaTela,
  resumoDaTela,
  rotuloDaAcao,
  type AcessoDetalhado,
  type DetalheTela,
  type TelaCatalogo,
} from '@/lib/liberacoes'
import { cn } from '@/lib/utils'

const AVULSAS = 'Sistema'

export type Grupo = { id: string; rotulo: string; telas: TelaCatalogo[] }

/** Telas do catálogo agrupadas como no menu (o que sobra vai para "Sistema"). */
export function montarGrupos(): Grupo[] {
  const usadas = new Set<string>()
  const grupos: Grupo[] = GRUPOS_DO_MENU.map((g) => {
    const telas = g.chaves.map((c) => CATALOGO_TELAS.find((t) => t.chave === c)).filter((t): t is TelaCatalogo => !!t)
    telas.forEach((t) => usadas.add(t.chave))
    return { id: g.id, rotulo: g.rotulo, telas }
  })
  const resto = CATALOGO_TELAS.filter((t) => !usadas.has(t.chave))
  if (resto.length) grupos.push({ id: 'sistema', rotulo: AVULSAS, telas: resto })
  return grupos.filter((g) => g.telas.length)
}

const GRUPOS = montarGrupos()

function semAcento(t: string) {
  return t
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
}

/** A tela (ou algum item dela) combina com a busca. */
function combina(tela: TelaCatalogo, busca: string) {
  if (!busca) return true
  const textos = [tela.rotulo, ...tela.acoes.map((a) => rotuloDaAcao(tela, a)), ...tela.detalhes.map((d) => d.rotulo)]
  return textos.some((t) => semAcento(t).includes(busca))
}

type Situacao = { texto: string; classe: string }

function situacaoDaTela(acesso: AcessoDetalhado, tela: TelaCatalogo): Situacao {
  const r = resumoDaTela(acesso, tela)
  if (!r.aberta) return { texto: 'Sem acesso', classe: 'bg-muted text-muted-foreground' }
  if (r.total === 0) return { texto: 'Consulta', classe: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300' }
  if (r.liberados === 0) return { texto: 'Só consulta', classe: 'bg-sky-100 text-sky-800 dark:bg-sky-950 dark:text-sky-300' }
  if (r.liberados < r.total) {
    return { texto: `Parcial · ${r.liberados} de ${r.total}`, classe: 'bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-300' }
  }
  return { texto: 'Completo', classe: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300' }
}

export function SeletorAcessos({
  nome,
  acesso,
  aoMudar,
  doCargo,
  desabilitado,
}: {
  nome: string
  /** Acesso em edição. Na pessoa: o efetivo (cargo + extras). */
  acesso: AcessoDetalhado
  aoMudar: (novo: AcessoDetalhado) => void
  /** Acesso que já vem do cargo (mostrado marcado e travado). */
  doCargo?: AcessoDetalhado
  desabilitado?: boolean
}) {
  const [busca, setBusca] = useState('')
  const [soLiberadas, setSoLiberadas] = useState(false)
  const termo = semAcento(busca.trim())

  const telaDoCargo = (t: TelaCatalogo) => !!doCargo?.paginas.includes(t.chave)
  const itemDoCargo = (t: TelaCatalogo, item: string) => !!doCargo && itemLiberado(doCargo, t, item)

  const abertas = useMemo(() => CATALOGO_TELAS.filter((t) => acesso.paginas.includes(t.chave)).length, [acesso.paginas])

  const gruposVisiveis = GRUPOS.map((g) => ({
    ...g,
    visiveis: g.telas.filter((t) => combina(t, termo) && (!soLiberadas || acesso.paginas.includes(t.chave))),
  })).filter((g) => g.visiveis.length)

  function marcarGrupo(grupo: Grupo, ligar: boolean) {
    let novo = acesso
    for (const t of grupo.telas) {
      if (telaDoCargo(t)) continue
      novo = alternarTela(novo, t, ligar)
    }
    aoMudar(novo)
  }

  return (
    <fieldset className="space-y-3" disabled={desabilitado}>
      <legend className="text-sm font-medium">Telas e liberações</legend>
      <p className="text-xs text-muted-foreground">
        Marque a tela para a pessoa poder abrir (entra só para consulta). Depois marque o que ela pode fazer e, em
        “Campos”, o que pode alterar dentro da tela. O que ficar desmarcado aparece travado para ela e o sistema recusa.
        {doCargo ? ' Itens “pelo cargo” já vêm do cargo: marque só o que esta pessoa precisa a mais.' : ''}
      </p>

      <div className="flex flex-wrap items-end gap-3 rounded-md border border-border bg-muted/30 p-2">
        <div className="min-w-56 flex-1">
          <label htmlFor={`${nome}-busca-acesso`} className="mb-1 block text-xs font-medium">
            Buscar tela ou liberação
          </label>
          <input
            id={`${nome}-busca-acesso`}
            name={`${nome}-busca-acesso`}
            type="search"
            className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
            placeholder="Ex.: orçamento, preço, baixa"
            value={busca}
            onChange={(e) => setBusca(e.target.value)}
          />
        </div>
        <label htmlFor={`${nome}-so-liberadas`} className="flex h-9 cursor-pointer items-center gap-2 text-sm">
          <input
            id={`${nome}-so-liberadas`}
            name={`${nome}-so-liberadas`}
            type="checkbox"
            className="size-4"
            checked={soLiberadas}
            onChange={(e) => setSoLiberadas(e.target.checked)}
          />
          Mostrar só as telas com acesso
        </label>
        <p className="h-9 content-center text-sm text-muted-foreground" role="status">
          {abertas} de {CATALOGO_TELAS.length} telas com acesso
        </p>
      </div>

      {gruposVisiveis.length === 0 && (
        <p className="rounded-md border border-dashed border-border p-4 text-sm text-muted-foreground">
          Nenhuma tela encontrada{busca.trim() ? ` para “${busca.trim()}”` : ''}.
        </p>
      )}

      {gruposVisiveis.map((g) => {
        const livres = g.telas.filter((t) => !telaDoCargo(t))
        const abertasNoGrupo = g.telas.filter((t) => acesso.paginas.includes(t.chave)).length
        const todasAbertas = livres.length > 0 && livres.every((t) => acesso.paginas.includes(t.chave))
        return (
          <section key={g.id} aria-labelledby={`${nome}-grupo-${g.id}`} className="rounded-lg border border-border">
            <header className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-muted/40 px-3 py-2">
              <h3 id={`${nome}-grupo-${g.id}`} className="text-sm font-semibold">
                {g.rotulo}{' '}
                <span className="font-normal text-muted-foreground">
                  · {abertasNoGrupo} de {g.telas.length} telas
                </span>
              </h3>
              {livres.length > 0 && (
                <button
                  type="button"
                  name={`${nome}-grupo-${g.id}-${todasAbertas ? 'fechar' : 'abrir'}`}
                  className="rounded-md border border-border bg-background px-2 py-1 text-xs font-medium hover:bg-accent disabled:opacity-50"
                  onClick={() => marcarGrupo(g, !todasAbertas)}
                >
                  {todasAbertas ? `Tirar o acesso de ${g.rotulo}` : `Abrir todas de ${g.rotulo} (só consulta)`}
                </button>
              )}
            </header>
            <ul className="divide-y divide-border">
              {g.visiveis.map((t) => (
                <LinhaTela
                  key={t.chave}
                  nome={nome}
                  tela={t}
                  acesso={acesso}
                  aoMudar={aoMudar}
                  telaDoCargo={telaDoCargo(t)}
                  itemDoCargo={(item) => itemDoCargo(t, item)}
                />
              ))}
            </ul>
          </section>
        )
      })}
    </fieldset>
  )
}

function LinhaTela({
  nome,
  tela,
  acesso,
  aoMudar,
  telaDoCargo,
  itemDoCargo,
}: {
  nome: string
  tela: TelaCatalogo
  acesso: AcessoDetalhado
  aoMudar: (novo: AcessoDetalhado) => void
  telaDoCargo: boolean
  itemDoCargo: (item: string) => boolean
}) {
  const Icone = iconeDaPagina(tela.chave)
  const aberta = acesso.paginas.includes(tela.chave)
  const situacao = situacaoDaTela(acesso, tela)
  const itens = itensDaTela(tela)
  const tudoLiberado = aberta && itens.every((i) => itemLiberado(acesso, tela, i))
  const idTela = `${nome}-tela-${tela.chave}`
  const acoesEspeciais = tela.detalhes.filter((d) => d.tipo === 'acao')
  const campos = tela.detalhes.filter((d) => d.tipo === 'campo')

  function caixa(item: string, rotulo: string, ajuda?: string, travadoPor?: string) {
    const pelocargo = itemDoCargo(item)
    const id = `${idTela}-${item.replace(':', '-')}`
    const travado = pelocargo || !!travadoPor
    return (
      <label
        key={item}
        htmlFor={id}
        className={cn('flex items-start gap-2 rounded-md px-2 py-1 text-sm', travado ? 'text-muted-foreground' : 'cursor-pointer hover:bg-accent/50')}
      >
        <input
          id={id}
          type="checkbox"
          name={`${nome}-liberacoes`}
          value={`${tela.chave}/${item}`}
          className="mt-0.5 size-4 shrink-0"
          checked={pelocargo || (!travadoPor && itemLiberado(acesso, tela, item))}
          disabled={travado}
          onChange={(e) => aoMudar(alternarItem(acesso, tela, item, e.target.checked))}
        />
        <span>
          {rotulo}
          {pelocargo && <span className="text-xs"> (pelo cargo)</span>}
          {!pelocargo && travadoPor && <span className="block text-xs">Precisa de “{travadoPor}” nesta tela.</span>}
          {ajuda && !travadoPor && <span className="block text-xs text-muted-foreground">{ajuda}</span>}
        </span>
      </label>
    )
  }

  function detalhe(d: DetalheTela) {
    const falta = dependenciaEmFalta(acesso, tela, d)
    return caixa(d.chave, d.rotulo, d.ajuda, falta ? falta.map((a) => rotuloDaAcao(tela, a)).join('” ou “') : undefined)
  }

  return (
    <li className={cn('px-3 py-2', aberta && itens.length > 0 && 'bg-accent/10')}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <label htmlFor={idTela} className={cn('flex min-w-56 flex-1 items-center gap-2 text-sm font-medium', !telaDoCargo && 'cursor-pointer')}>
          <input
            id={idTela}
            type="checkbox"
            name={`${nome}-telas`}
            value={tela.chave}
            className="size-4 shrink-0"
            checked={aberta}
            disabled={telaDoCargo}
            onChange={(e) => aoMudar(alternarTela(acesso, tela, e.target.checked))}
          />
          <Icone className="size-4 shrink-0 text-muted-foreground" aria-hidden />
          {tela.rotulo}
          {telaDoCargo && <span className="text-xs font-normal text-muted-foreground">(pelo cargo)</span>}
        </label>
        <span className={cn('rounded-full px-2 py-0.5 text-xs font-medium', situacao.classe)}>{situacao.texto}</span>
        {itens.length > 0 && (
          <button
            type="button"
            name={`${idTela}-${tudoLiberado ? 'so-consulta' : 'liberar-tudo'}`}
            className="rounded-md border border-border bg-background px-2 py-1 text-xs font-medium hover:bg-accent disabled:opacity-50"
            onClick={() => {
              if (!tudoLiberado) return aoMudar(alternarTudoDaTela(acesso, tela, true))
              // "Só consulta": desliga as ações que não vêm do cargo; a tela continua aberta.
              let novo = acesso
              for (const a of tela.acoes) if (!itemDoCargo(a)) novo = alternarItem(novo, tela, a, false)
              aoMudar(novo)
            }}
          >
            {tudoLiberado ? 'Deixar só consulta' : 'Liberar tudo desta tela'}
          </button>
        )}
      </div>

      {aberta && itens.length > 0 && (
        <div className="mt-2 grid gap-3 pl-6 md:grid-cols-2">
          {(tela.acoes.length > 0 || acoesEspeciais.length > 0) && (
            <fieldset className="rounded-md border border-border bg-background p-2">
              <legend className="px-1 text-xs font-semibold uppercase text-muted-foreground">O que pode fazer</legend>
              {tela.acoes.map((a) => caixa(a, rotuloDaAcao(tela, a)))}
              {acoesEspeciais.map(detalhe)}
            </fieldset>
          )}
          {campos.length > 0 && (
            <fieldset className="rounded-md border border-border bg-background p-2">
              <legend className="px-1 text-xs font-semibold uppercase text-muted-foreground">Campos que pode alterar</legend>
              {campos.map(detalhe)}
            </fieldset>
          )}
        </div>
      )}
    </li>
  )
}
