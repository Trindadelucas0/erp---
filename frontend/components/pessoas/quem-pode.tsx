'use client'

/**
 * "Quem pode…?": escolhe uma permissão e mostra os cargos e as pessoas (com login, ativas)
 * que podem hoje — pelo cargo ou por exceção — e quem perdeu por exceção. Ver lib/excecoes-acesso.
 */
import { useMemo, useState } from 'react'
import { hojeIso, quemPode, todasAsPermissoes, type ExcecaoAcesso } from '@/lib/excecoes-acesso'
import type { AcessoGravado } from '@/lib/permissoes'
import { conflitosDoCargo } from '@/lib/regras-cargo'

const PERMISSOES = todasAsPermissoes()

function semAcento(t: string) {
  return t
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
}

type CargoQ = { id: string; nome: string; acesso?: AcessoGravado | null }
type PessoaQ = {
  id: string
  nome: string
  cargoId?: string | null
  dataDesligamento?: string | null
  ativo?: boolean
  acesso?: { habilitado?: boolean; excecoes?: ExcecaoAcesso[] | null } | null
}

export function QuemPodePainel({ cargos, pessoas, aoAbrirCargo }: { cargos: CargoQ[]; pessoas: PessoaQ[]; aoAbrirCargo?: (id: string) => void }) {
  const [busca, setBusca] = useState('')
  const [chave, setChave] = useState('')
  const termo = semAcento(busca.trim())
  const opcoes = termo ? PERMISSOES.filter((p) => semAcento(p.rotulo).includes(termo)) : PERMISSOES
  const escolhida = PERMISSOES.find((p) => p.chave === chave)
  const resultado = useMemo(() => (chave ? quemPode(chave, cargos, pessoas, hojeIso()) : null), [chave, cargos, pessoas])
  const comConflito = useMemo(
    () => cargos.map((c) => ({ cargo: c, conflitos: conflitosDoCargo(c.acesso) })).filter((x) => x.conflitos.length),
    [cargos]
  )

  return (
    <section aria-label="Quem pode" className="mb-4 space-y-3 rounded-md border border-border bg-muted/20 p-3">
      <h2 className="text-sm font-semibold">Quem pode…?</h2>
      <div className="grid gap-3 md:grid-cols-2">
        <div className="space-y-1">
          <label htmlFor="quem-pode-busca" className="block text-sm font-medium">
            Filtrar permissões
          </label>
          <input
            id="quem-pode-busca"
            name="quem-pode-busca"
            type="search"
            className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
            placeholder="Ex.: cancelar nota, baixa, preço"
            value={busca}
            onChange={(e) => setBusca(e.target.value)}
          />
        </div>
        <div className="space-y-1">
          <label htmlFor="quem-pode-permissao" className="block text-sm font-medium">
            Permissão ({opcoes.length})
          </label>
          <select
            id="quem-pode-permissao"
            name="quem-pode-permissao"
            className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm"
            value={chave}
            onChange={(e) => setChave(e.target.value)}
          >
            <option value="">Escolha a permissão...</option>
            {opcoes.map((p) => (
              <option key={p.chave} value={p.chave}>
                {p.rotulo}
              </option>
            ))}
          </select>
        </div>
      </div>

      {escolhida && resultado && (
        <div className="grid gap-3 md:grid-cols-2" role="status">
          <div>
            <p className="text-sm font-semibold">Cargos que podem “{escolhida.rotulo}” ({resultado.cargos.length})</p>
            {resultado.cargos.length ? (
              <ul className="space-y-1 text-sm">
                {resultado.cargos.map((c) => (
                  <li key={c.id} className="flex flex-wrap items-center gap-2">
                    {c.nome}
                    {c.administrador && <span className="text-xs text-muted-foreground">(Administrador: pode tudo)</span>}
                    {aoAbrirCargo && (
                      <button type="button" name={`quem-pode-abrir-${c.id}`} className="h-7 rounded-md border border-border bg-background px-2 text-xs hover:bg-accent" onClick={() => aoAbrirCargo(c.id)}>
                        Abrir cargo
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-muted-foreground">Nenhum cargo.</p>
            )}
          </div>
          <div className="space-y-2">
            <div>
              <p className="text-sm font-semibold">Pessoas que podem hoje ({resultado.pessoas.length})</p>
              {resultado.pessoas.length ? (
                <ul className="list-disc pl-5 text-sm">
                  {resultado.pessoas.map((p) => (
                    <li key={p.id}>
                      {p.nome} <span className="text-muted-foreground">· {p.cargo} · {p.como}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-muted-foreground">Ninguém com login ativo.</p>
              )}
            </div>
            {resultado.semPorExcecao.length > 0 && (
              <div>
                <p className="text-sm font-semibold">O cargo pode, mas uma exceção tira ({resultado.semPorExcecao.length})</p>
                <ul className="list-disc pl-5 text-sm">
                  {resultado.semPorExcecao.map((p) => (
                    <li key={p.id}>
                      {p.nome} <span className="text-muted-foreground">· {p.cargo}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        </div>
      )}
      <div className="space-y-1 border-t border-border pt-3">
        <p className="text-sm font-semibold">Cargos que juntam funções que deveriam ficar com pessoas diferentes ({comConflito.length})</p>
        {comConflito.length === 0 ? (
          <p className="text-sm text-muted-foreground">Nenhum cargo com aviso de separação de funções.</p>
        ) : (
          <ul className="space-y-1 text-sm">
            {comConflito.map(({ cargo, conflitos }) => (
              <li key={cargo.id}>
                <strong>{cargo.nome}:</strong> {conflitos.map((c) => c.conflito.texto).join('; ')}.
                {aoAbrirCargo && (
                  <button
                    type="button"
                    name={`quem-pode-conflito-${cargo.id}`}
                    className="ml-2 h-7 rounded-md border border-border bg-background px-2 text-xs hover:bg-accent"
                    onClick={() => aoAbrirCargo(cargo.id)}
                  >
                    Abrir cargo
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
        <p className="text-xs text-muted-foreground">É só um aviso. O detalhe de cada um fica na aba “Resumo do acesso” do cargo.</p>
      </div>
    </section>
  )
}