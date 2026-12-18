'use client'

/**
 * Editor das permissões do cargo (lista do que é permitido, lib/permissoes).
 *
 * Grupos do menu na lateral; à direita, uma tabela com uma linha por tela e uma coluna por
 * ação (Ver, Criar, Editar, Excluir, Aprovar). Embaixo de cada tela, as liberações especiais
 * e os campos. Marcar algo liga sozinho o que ele exige ("Ver" e a ação de que depende), e
 * isso fica escrito na tela. Tudo o que não estiver marcado fica negado.
 */
import { useState } from 'react'
import { montarGrupos, type Grupo } from '@/components/pessoas/seletor-acessos'
import { CATALOGO_TELAS, ROTULO_ACAO, rotuloDaAcao, type AcaoTela, type DetalheTela, type TelaCatalogo } from '@/lib/liberacoes'
import {
  ATALHOS,
  ITEM_VER,
  aplicarAtalho,
  dependentesDaAcao,
  desligarPermitida,
  ligarPermitida,
  temPermitida,
} from '@/lib/permissoes'
import { cn } from '@/lib/utils'

const GRUPOS = montarGrupos()
const COLUNAS: readonly AcaoTela[] = ['create', 'edit', 'delete', 'approve']

function semAcento(t: string) {
  return t
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
}

function combina(tela: TelaCatalogo, termo: string) {
  const textos = [tela.rotulo, ...tela.acoes.map((a) => rotuloDaAcao(tela, a)), ...tela.detalhes.map((d) => d.rotulo)]
  return textos.some((t) => semAcento(t).includes(termo))
}

function contagem(lista: readonly string[], grupo: Grupo) {
  const abertas = grupo.telas.filter((t) => temPermitida(lista, t, ITEM_VER)).length
  return { abertas, total: grupo.telas.length }
}

/** Ações desta tela de que o detalhe depende (basta uma). */
function acoesDeQueDepende(tela: TelaCatalogo, d: DetalheTela): AcaoTela[] {
  const lista = (Array.isArray(d.depende) ? d.depende : d.depende ? [d.depende] : []) as AcaoTela[]
  return lista.filter((a) => tela.acoes.includes(a))
}

export function EditorPermissoes({
  permitidas,
  aoMudar,
  aviso,
  aoFecharAviso,
  desabilitado,
}: {
  permitidas: string[]
  aoMudar: (nova: string[], aviso?: string) => void
  /** Aviso da última mudança (o que saiu junto, atalho aplicado), mostrado logo acima da tabela. */
  aviso?: string
  aoFecharAviso?: () => void
  desabilitado?: boolean
}) {
  const [grupoAtivo, setGrupoAtivo] = useState(GRUPOS[0]?.id ?? '')
  const [busca, setBusca] = useState('')
  const termo = semAcento(busca.trim())
  const grupo = GRUPOS.find((g) => g.id === grupoAtivo) ?? GRUPOS[0]

  const telasVisiveis: { tela: TelaCatalogo; grupo: Grupo }[] = termo
    ? GRUPOS.flatMap((g) => g.telas.filter((t) => combina(t, termo)).map((tela) => ({ tela, grupo: g })))
    : grupo.telas.map((tela) => ({ tela, grupo }))

  const abertasNoTotal = CATALOGO_TELAS.filter((t) => temPermitida(permitidas, t, ITEM_VER)).length

  function trocar(tela: TelaCatalogo, item: string, ligar: boolean) {
    if (ligar) return aoMudar(ligarPermitida(permitidas, tela, item))
    if (item === ITEM_VER) {
      // Sem "Ver" a tela sai inteira: diz quantas liberações foram junto.
      const outras = permitidas.filter((c) => c.startsWith(`${tela.chave}/`) && c !== `${tela.chave}/${ITEM_VER}`).length
      return aoMudar(
        desligarPermitida(permitidas, tela, item),
        outras ? `${tela.rotulo}: ao tirar “Ver”, saíram também as ${outras} liberação(ões) marcadas nesta tela.` : undefined
      )
    }
    const saem = dependentesDaAcao(permitidas, tela, item)
    aoMudar(
      desligarPermitida(permitidas, tela, item),
      saem.length ? `${tela.rotulo}: ao desligar “${rotuloDaAcao(tela, item as AcaoTela)}”, saiu também: ${saem.join('; ')}.` : undefined
    )
  }

  return (
    <fieldset className="space-y-3" disabled={desabilitado}>
      <legend className="sr-only">Permissões do cargo</legend>
      <p className="text-sm text-muted-foreground">
        Tudo começa negado: o cargo só pode o que estiver marcado. Marcar uma ação liga “Ver” sozinho; marcar uma liberação
        especial liga também a ação de que ela precisa. O servidor confere cada caixa.
      </p>

      <div className="grid gap-4 lg:grid-cols-[220px_1fr]">
        <nav aria-label="Grupos de telas" className="space-y-1">
          {GRUPOS.map((g) => {
            const c = contagem(permitidas, g)
            const ativo = g.id === grupo.id && !termo
            return (
              <button
                key={g.id}
                type="button"
                name={`grupo-${g.id}`}
                aria-current={ativo ? 'true' : undefined}
                className={cn(
                  'flex w-full items-center justify-between gap-2 rounded-md border px-3 py-2 text-left text-sm',
                  ativo ? 'border-primary bg-primary/10 font-semibold' : 'border-border hover:bg-accent'
                )}
                onClick={() => {
                  setGrupoAtivo(g.id)
                  setBusca('')
                }}
              >
                {g.rotulo}
                <span className="text-xs font-normal text-muted-foreground">
                  {c.abertas} de {c.total} telas
                </span>
              </button>
            )
          })}
          <p className="px-1 pt-1 text-xs text-muted-foreground" role="status">
            {abertasNoTotal} de {CATALOGO_TELAS.length} telas com acesso
          </p>
        </nav>

        <section className="min-w-0 space-y-3" aria-label={termo ? 'Resultado da busca' : `Telas de ${grupo.rotulo}`}>
          <div className="flex flex-wrap items-end gap-3 rounded-md border border-border bg-muted/30 p-2">
            <div className="min-w-56 flex-1">
              <label htmlFor="busca-permissao" className="mb-1 block text-xs font-medium">
                Buscar permissão em todas as telas
              </label>
              <input
                id="busca-permissao"
                name="busca-permissao"
                type="search"
                className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
                placeholder="Ex.: baixa, preço, cancelar"
                value={busca}
                onChange={(e) => setBusca(e.target.value)}
                // Enter na busca não pode salvar o cargo (o campo fica dentro do formulário).
                onKeyDown={(e) => {
                  if (e.key === 'Enter') e.preventDefault()
                }}
              />
            </div>
            {!termo && (
              <div role="group" aria-labelledby="atalhos-titulo" className="space-y-1">
                <p id="atalhos-titulo" className="text-xs font-medium">
                  Atalho para todas as telas de {grupo.rotulo}
                </p>
                <div className="flex flex-wrap gap-1">
                  {ATALHOS.map((a) => (
                    <button
                      key={a.nivel}
                      type="button"
                      name={`atalho-${a.nivel}`}
                      title={a.explicacao}
                      className="h-9 rounded-md border border-border bg-background px-3 text-sm hover:bg-accent"
                      onClick={() => aoMudar(aplicarAtalho(permitidas, grupo.telas, a.nivel), `${grupo.rotulo}: atalho “${a.rotulo}” aplicado. ${a.explicacao}`)}
                    >
                      {a.rotulo}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>

          {aviso && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-sky-300 bg-sky-50 px-3 py-2 text-sm text-sky-950 dark:border-sky-800 dark:bg-sky-950 dark:text-sky-100" role="status">
              <span>{aviso}</span>
              {aoFecharAviso && (
                <button type="button" name="fechar-aviso" className="h-8 rounded-md border border-sky-300 bg-background px-2 text-xs font-medium" onClick={aoFecharAviso}>
                  Fechar aviso
                </button>
              )}
            </div>
          )}

          {termo && (
            <p className="text-sm text-muted-foreground" role="status">
              {telasVisiveis.length} tela(s) com “{busca.trim()}”.
            </p>
          )}

          {telasVisiveis.length > 0 && (
            <div className="overflow-x-auto rounded-md border border-border">
              <table className="w-full min-w-[640px] text-sm">
                <thead className="bg-muted/50 text-left">
                  <tr>
                    <th scope="col" className="px-3 py-2 font-semibold">
                      Tela
                    </th>
                    <th scope="col" className="w-20 px-2 py-2 text-center font-semibold">
                      Ver
                    </th>
                    {COLUNAS.map((a) => (
                      <th key={a} scope="col" className="w-20 px-2 py-2 text-center font-semibold">
                        {ROTULO_ACAO[a]}
                      </th>
                    ))}
                  </tr>
                </thead>
                {telasVisiveis.map(({ tela, grupo: g }) => (
                  <LinhaTela key={tela.chave} tela={tela} grupo={termo ? g.rotulo : undefined} permitidas={permitidas} trocar={trocar} />
                ))}
              </table>
            </div>
          )}
        </section>
      </div>
    </fieldset>
  )
}

function LinhaTela({
  tela,
  grupo,
  permitidas,
  trocar,
}: {
  tela: TelaCatalogo
  grupo?: string
  permitidas: string[]
  trocar: (tela: TelaCatalogo, item: string, ligar: boolean) => void
}) {
  const ve = temPermitida(permitidas, tela, ITEM_VER)
  const comAcao =
    tela.acoes.some((a) => temPermitida(permitidas, tela, a)) || tela.detalhes.some((d) => temPermitida(permitidas, tela, d.chave))
  const temItens = tela.acoes.length > 0 || tela.detalhes.length > 0
  const situacao = !ve ? 'Sem acesso' : !temItens ? 'Consulta' : comAcao ? 'Com ações liberadas' : 'Só consulta'
  // Ações com nome próprio nesta tela ("Editar" = "Emitir e alterar notas").
  const nomesProprios = tela.acoes.filter((a) => tela.rotulosAcao?.[a])
  const acoesEspeciais = tela.detalhes.filter((d) => d.tipo === 'acao')
  const campos = tela.detalhes.filter((d) => d.tipo === 'campo')

  function caixa(item: string, rotulo: string) {
    const id = `perm-${tela.chave}-${item.replace(':', '-')}`
    return (
      <label htmlFor={id} className="inline-flex size-9 cursor-pointer items-center justify-center rounded-md hover:bg-accent">
        <span className="sr-only">
          {tela.rotulo}: {rotulo}
        </span>
        <input
          id={id}
          name="permissoes"
          value={`${tela.chave}/${item}`}
          type="checkbox"
          className="size-4"
          checked={temPermitida(permitidas, tela, item)}
          onChange={(e) => trocar(tela, item, e.target.checked)}
        />
      </label>
    )
  }

  function detalhe(d: DetalheTela) {
    const id = `perm-${tela.chave}-${d.chave.replace(':', '-')}`
    const marcado = temPermitida(permitidas, tela, d.chave)
    const deps = acoesDeQueDepende(tela, d)
    const dependencia = deps.map((a) => rotuloDaAcao(tela, a)).join('” ou “')
    const falta = deps.length > 0 && !deps.some((a) => temPermitida(permitidas, tela, a))
    return (
      <label key={d.chave} htmlFor={id} className="flex cursor-pointer items-start gap-2 rounded px-1 py-1 hover:bg-accent/50">
        <input
          id={id}
          name="permissoes"
          value={`${tela.chave}/${d.chave}`}
          type="checkbox"
          className="mt-0.5 size-4 shrink-0"
          checked={marcado}
          onChange={(e) => trocar(tela, d.chave, e.target.checked)}
        />
        <span>
          {d.rotulo}
          <span className="block text-xs text-muted-foreground">
            {d.ajuda}
            {d.ajuda && (falta || dependencia) ? ' ' : ''}
            {falta ? `Ao marcar, liga também “${rotuloDaAcao(tela, deps[0])}”.` : dependencia ? `Usa “${dependencia}”.` : ''}
          </span>
        </span>
      </label>
    )
  }

  return (
    <tbody className="border-t border-border">
      <tr className={cn(ve && 'bg-accent/10')}>
        <th scope="row" className="px-3 py-2 text-left font-medium">
          {tela.rotulo}
          {grupo && <span className="block text-xs font-normal text-muted-foreground">{grupo}</span>}
          <span className="block text-xs font-normal text-muted-foreground">{situacao}</span>
          {nomesProprios.map((a) => (
            <span key={a} className="block text-xs font-normal text-muted-foreground">
              {ROTULO_ACAO[a]} = {rotuloDaAcao(tela, a)}
            </span>
          ))}
        </th>
        <td className="px-2 py-2 text-center">{caixa(ITEM_VER, 'Ver (abrir a tela)')}</td>
        {COLUNAS.map((a) =>
          tela.acoes.includes(a) ? (
            <td key={a} className="px-2 py-2 text-center">
              {caixa(a, rotuloDaAcao(tela, a))}
            </td>
          ) : (
            <td key={a} className="px-2 py-2 text-center text-muted-foreground">
              <span aria-hidden>—</span>
              <span className="sr-only">{ROTULO_ACAO[a]}: não existe nesta tela</span>
            </td>
          )
        )}
      </tr>
      {tela.detalhes.length > 0 && (
        <tr>
          <td colSpan={2 + COLUNAS.length} className="px-3 pb-3">
            <div className="grid gap-2 rounded-md border border-dashed border-border p-2 md:grid-cols-2">
              {acoesEspeciais.length > 0 && (
                <fieldset className="space-y-1">
                  <legend className="text-xs font-semibold uppercase text-muted-foreground">Liberações especiais</legend>
                  {acoesEspeciais.map(detalhe)}
                </fieldset>
              )}
              {campos.length > 0 && (
                <fieldset className="space-y-1">
                  <legend className="text-xs font-semibold uppercase text-muted-foreground">Campos que pode alterar</legend>
                  {campos.map(detalhe)}
                </fieldset>
              )}
            </div>
          </td>
        </tr>
      )}
    </tbody>
  )
}
