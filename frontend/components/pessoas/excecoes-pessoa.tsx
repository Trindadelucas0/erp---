'use client'

/**
 * Exceções de acesso de uma pessoa (a mais ou a menos que o cargo), com motivo e validade,
 * e o histórico de acesso dela. Só o Administrador cria ou encerra (o servidor confere).
 * Ver lib/excecoes-acesso.
 */
import { useCallback, useEffect, useState } from 'react'
import { clienteHttp } from '@/services/api'
import { extrairMensagemApi } from '@/lib/extrair-mensagem-api'
import { montarGrupos } from '@/components/pessoas/seletor-acessos'
import { chaveLiberacao, rotuloDaAcao, telaDoCatalogo, type AcaoTela } from '@/lib/liberacoes'
import { ITEM_VER, permitidasDoCargo, type AcessoGravado } from '@/lib/permissoes'
import {
  ROTULO_TIPO_EXCECAO,
  descreverExcecao,
  hojeIso,
  situacaoExcecao,
  type ExcecaoAcesso,
  type TipoExcecao,
} from '@/lib/excecoes-acesso'
import { cn } from '@/lib/utils'

type PessoaExcecoes = { id: string; nome: string; acesso?: { excecoes?: ExcecaoAcesso[] | null } | null }
type CargoExcecoes = { nome: string; acesso?: AcessoGravado | null } | undefined
export type EntradaHistoricoAcesso = { id: string; quando: string; quemNome: string; alvoNome: string; alvo: 'cargo' | 'pessoa'; linhas: string[] }

const GRUPOS = montarGrupos()
const ROTULO_SITUACAO = { vale: 'Vale', vencida: 'Vencida', encerrada: 'Encerrada' } as const
const dataBr = (iso: string | null | undefined) => (iso ? iso.slice(0, 10).split('-').reverse().join('/') : '')
export const dataHoraBr = (iso: string) => {
  const d = new Date(iso)
  return `${d.toLocaleDateString('pt-BR')} ${d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`
}

function itensDaTelaComVer(chaveTela: string) {
  const tela = telaDoCatalogo(chaveTela)
  if (!tela) return []
  return [
    { item: ITEM_VER, rotulo: 'Ver (abrir a tela)' },
    ...tela.acoes.map((a) => ({ item: a as string, rotulo: rotuloDaAcao(tela, a as AcaoTela) })),
    ...tela.detalhes.map((d) => ({ item: d.chave, rotulo: d.rotulo })),
  ]
}

/** Lista de entradas do histórico de acessos (cargo ou pessoa). */
export function ListaHistoricoAcessos({ entradas, carregando, erro, vazio }: { entradas: EntradaHistoricoAcesso[]; carregando: boolean; erro: string; vazio: string }) {
  if (carregando) return <p className="text-sm text-muted-foreground" role="status">Carregando o histórico…</p>
  if (erro) return <p className="text-sm text-destructive" role="alert">{erro}</p>
  if (!entradas.length) return <p className="text-sm text-muted-foreground">{vazio}</p>
  return (
    <ol className="space-y-2 text-sm">
      {entradas.map((h) => (
        <li key={h.id} className="rounded-md border border-border px-3 py-2">
          <span className="font-medium">{dataHoraBr(h.quando)}</span> · {h.quemNome || 'Sistema'}
          {h.alvo === 'pessoa' && <span className="text-muted-foreground"> · pessoa: {h.alvoNome}</span>}
          {h.linhas.map((l, i) => (
            <span key={i} className="block">
              {l}
            </span>
          ))}
        </li>
      ))}
    </ol>
  )
}

/** Carrega o histórico de acessos de um cargo ou de uma pessoa. */
export function useHistoricoAcessos(filtro: { cargoId?: string | null; pessoaId?: string | null }, ativo = true) {
  const [entradas, setEntradas] = useState<EntradaHistoricoAcesso[]>([])
  const [carregando, setCarregando] = useState(false)
  const [erro, setErro] = useState('')
  const chave = filtro.cargoId ? `cargoId=${encodeURIComponent(filtro.cargoId)}` : filtro.pessoaId ? `pessoaId=${encodeURIComponent(filtro.pessoaId)}` : ''
  const recarregar = useCallback(async () => {
    if (!chave || !ativo) return
    setCarregando(true)
    setErro('')
    try {
      const { data } = await clienteHttp.get<{ historico: EntradaHistoricoAcesso[] }>(`/historico-acessos?${chave}`)
      setEntradas(data.historico ?? [])
    } catch (e) {
      setErro(extrairMensagemApi(e, 'Não foi possível carregar o histórico.'))
    } finally {
      setCarregando(false)
    }
  }, [chave, ativo])
  useEffect(() => {
    void recarregar()
  }, [recarregar])
  return { entradas, carregando, erro, recarregar }
}

export function ExcecoesDaPessoa({
  pessoa,
  cargo,
  podeAlterar,
  aoMudar,
}: {
  pessoa: PessoaExcecoes
  cargo: CargoExcecoes
  /** Só o Administrador cria ou encerra exceções. */
  podeAlterar: boolean
  /** Chamado depois de criar ou encerrar (para recarregar a lista de pessoas). */
  aoMudar: () => void | Promise<void>
}) {
  const hoje = hojeIso()
  const pref = `excecao-${pessoa.id}`
  const [excecoes, setExcecoes] = useState<ExcecaoAcesso[]>(pessoa.acesso?.excecoes ?? [])
  const [tipo, setTipo] = useState<TipoExcecao>('conceder')
  const [tela, setTela] = useState('')
  const [itens, setItens] = useState<string[]>([])
  const [motivo, setMotivo] = useState('')
  const [validaAte, setValidaAte] = useState('')
  const [enviando, setEnviando] = useState(false)
  const [erro, setErro] = useState('')
  const [mensagem, setMensagem] = useState('')
  const historico = useHistoricoAcessos({ pessoaId: pessoa.id })

  useEffect(() => setExcecoes(pessoa.acesso?.excecoes ?? []), [pessoa.acesso?.excecoes])

  const cargoAdmin = !!cargo?.acesso?.administrador
  const doCargo = new Set(cargo && !cargoAdmin ? permitidasDoCargo(cargo.acesso) : [])
  const ordenadas = [...excecoes].sort((a, b) => b.criadaEm.localeCompare(a.criadaEm))

  async function registrar() {
    setErro('')
    setMensagem('')
    setEnviando(true)
    try {
      const { data } = await clienteHttp.post<{ excecoes: ExcecaoAcesso[] }>(`/funcionarios/${pessoa.id}/excecoes`, {
        tipo,
        tela,
        itens,
        motivo,
        validaAte: validaAte || null,
      })
      setExcecoes(data.excecoes ?? [])
      setTela('')
      setItens([])
      setMotivo('')
      setValidaAte('')
      setMensagem('Exceção registrada. Vale a partir do próximo clique da pessoa no sistema.')
      await Promise.all([aoMudar(), historico.recarregar()])
    } catch (e) {
      setErro(extrairMensagemApi(e, 'Não foi possível registrar a exceção.'))
    } finally {
      setEnviando(false)
    }
  }

  async function encerrar(e: ExcecaoAcesso) {
    setErro('')
    setMensagem('')
    setEnviando(true)
    try {
      const { data } = await clienteHttp.delete<{ excecoes: ExcecaoAcesso[] }>(`/funcionarios/${pessoa.id}/excecoes/${e.id}`)
      setExcecoes(data.excecoes ?? [])
      setMensagem(`Exceção encerrada: ${descreverExcecao(e)}.`)
      await Promise.all([aoMudar(), historico.recarregar()])
    } catch (falha) {
      setErro(extrairMensagemApi(falha, 'Não foi possível encerrar a exceção.'))
    } finally {
      setEnviando(false)
    }
  }

  // Enter num campo daqui não pode enviar o formulário de fora (cadastro do funcionário).
  const semEnter = (ev: React.KeyboardEvent) => {
    if (ev.key === 'Enter' && !(ev.target instanceof HTMLTextAreaElement)) ev.preventDefault()
  }

  return (
    <div className="space-y-3" onKeyDown={semEnter}>
      <p className="text-sm text-muted-foreground">
        {cargo ? `Cargo: ${cargo.nome}.` : 'Sem cargo: a pessoa só acessa o que as exceções derem.'} Exceção é o que esta pessoa pode a mais ou a menos que o
        cargo, com motivo e, se quiser, data de fim. Ao vencer ou ser encerrada, deixa de valer e continua registrada.
      </p>
      {cargoAdmin && (
        <p className="rounded-md border border-border bg-muted/30 px-3 py-2 text-sm">
          O cargo {cargo?.nome} é Administrador: acesso total. Exceções não se aplicam a quem está nele.
        </p>
      )}
      {mensagem && (
        <p className="rounded-md border border-emerald-300 bg-emerald-50 px-3 py-2 text-sm text-emerald-900 dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-100" role="status">
          {mensagem}
        </p>
      )}
      {erro && (
        <p className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive" role="alert">
          {erro}
        </p>
      )}

      <div className="overflow-x-auto rounded-md border border-border">
        <table className="w-full min-w-[640px] text-sm">
          <thead className="bg-muted/50 text-left">
            <tr>
              <th scope="col" className="px-2 py-2 font-semibold">Tipo</th>
              <th scope="col" className="px-2 py-2 font-semibold">O quê</th>
              <th scope="col" className="px-2 py-2 font-semibold">Motivo</th>
              <th scope="col" className="px-2 py-2 font-semibold">Vale até</th>
              <th scope="col" className="px-2 py-2 font-semibold">Situação</th>
              <th scope="col" className="px-2 py-2 font-semibold">Ação</th>
            </tr>
          </thead>
          <tbody>
            {ordenadas.length === 0 && (
              <tr>
                <td colSpan={6} className="px-2 py-3 text-muted-foreground">
                  Nenhuma exceção: a pessoa acessa exatamente o que o cargo dá.
                </td>
              </tr>
            )}
            {ordenadas.map((e) => {
              const situacao = situacaoExcecao(e, hoje)
              return (
                <tr key={e.id} className={cn('border-t border-border align-top', situacao !== 'vale' && 'text-muted-foreground')}>
                  <td className="px-2 py-2">{ROTULO_TIPO_EXCECAO[e.tipo]}</td>
                  <td className="px-2 py-2">{descreverExcecao(e)}</td>
                  <td className="px-2 py-2">
                    {e.motivo}
                    <span className="block text-xs text-muted-foreground">
                      Por {e.criadaPor} em {dataBr(e.criadaEm)}
                      {e.encerradaEm ? ` · encerrada por ${e.encerradaPor} em ${dataBr(e.encerradaEm)}` : ''}
                    </span>
                  </td>
                  <td className="px-2 py-2">{e.validaAte ? dataBr(e.validaAte) : 'Sem data de fim'}</td>
                  <td className="px-2 py-2">{ROTULO_SITUACAO[situacao]}</td>
                  <td className="px-2 py-2">
                    {situacao === 'vale' && podeAlterar ? (
                      <button
                        type="button"
                        name={`${pref}-encerrar-${e.id}`}
                        className="h-8 rounded-md border border-border bg-background px-2 text-xs font-medium hover:bg-accent disabled:opacity-50"
                        disabled={enviando}
                        onClick={() => void encerrar(e)}
                      >
                        Encerrar exceção
                      </button>
                    ) : (
                      '—'
                    )}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>

      {podeAlterar ? (
        <fieldset className="space-y-3 rounded-md border border-border p-3">
          <legend className="px-1 text-sm font-semibold">Nova exceção para {pessoa.nome}</legend>
          <div className="flex flex-wrap gap-4 text-sm" role="radiogroup" aria-label="Tipo da exceção">
            {(['conceder', 'retirar'] as const).map((t) => (
              <label key={t} htmlFor={`${pref}-tipo-${t}`} className="flex cursor-pointer items-center gap-2">
                <input
                  id={`${pref}-tipo-${t}`}
                  type="radio"
                  name={`${pref}-tipo`}
                  value={t}
                  className="size-4"
                  checked={tipo === t}
                  onChange={() => setTipo(t)}
                />
                {t === 'conceder' ? 'Dar acesso a mais que o cargo' : 'Tirar acesso que o cargo dá'}
              </label>
            ))}
          </div>
          <div className="max-w-md space-y-1">
            <label htmlFor={`${pref}-tela`} className="block text-sm font-medium">
              Tela
            </label>
            <select
              id={`${pref}-tela`}
              name={`${pref}-tela`}
              className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm"
              value={tela}
              onChange={(e) => {
                setTela(e.target.value)
                setItens([])
              }}
            >
              <option value="">Escolha a tela...</option>
              {GRUPOS.map((g) => (
                <optgroup key={g.id} label={g.rotulo}>
                  {g.telas.map((t) => (
                    <option key={t.chave} value={t.chave}>
                      {g.rotulo} › {t.rotulo}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
          </div>
          {tela && (
            <fieldset className="space-y-1">
              <legend className="text-sm font-medium">{tipo === 'conceder' ? 'O que dar a mais' : 'O que tirar'}</legend>
              <p className="text-xs text-muted-foreground">
                {tipo === 'conceder'
                  ? 'Ao dar uma ação, “Ver” e o que ela exige entram juntos.'
                  : 'Tirar “Ver” fecha a tela inteira; tirar uma ação tira também o que depende dela.'}
              </p>
              {itensDaTelaComVer(tela).map(({ item, rotulo }) => {
                const id = `${pref}-item-${item.replace(':', '-')}`
                const cargoDa = cargoAdmin || doCargo.has(chaveLiberacao(tela, item))
                return (
                  <label key={item} htmlFor={id} className="flex cursor-pointer items-start gap-2 text-sm">
                    <input
                      id={id}
                      type="checkbox"
                      name={`${pref}-itens`}
                      value={item}
                      className="mt-0.5 size-4"
                      checked={itens.includes(item)}
                      onChange={(e) => setItens((l) => (e.target.checked ? [...l, item] : l.filter((x) => x !== item)))}
                    />
                    <span>
                      {rotulo}
                      <span className="text-xs text-muted-foreground"> ({cargoDa ? 'o cargo já dá' : 'o cargo não dá'})</span>
                    </span>
                  </label>
                )
              })}
            </fieldset>
          )}
          <div className="space-y-1">
            <label htmlFor={`${pref}-motivo`} className="block text-sm font-medium">
              Motivo (obrigatório)
            </label>
            <textarea
              id={`${pref}-motivo`}
              name={`${pref}-motivo`}
              rows={2}
              maxLength={300}
              className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
              placeholder="Ex.: cobrir as férias do caixa"
              value={motivo}
              onChange={(e) => setMotivo(e.target.value)}
            />
          </div>
          <div className="max-w-xs space-y-1">
            <label htmlFor={`${pref}-valida-ate`} className="block text-sm font-medium">
              Vale até (opcional)
            </label>
            <input
              id={`${pref}-valida-ate`}
              name={`${pref}-valida-ate`}
              type="date"
              min={hoje}
              className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
              value={validaAte}
              onChange={(e) => setValidaAte(e.target.value)}
            />
            <p className="text-xs text-muted-foreground">Em branco: vale até alguém encerrar. Com data: vale até o fim desse dia.</p>
          </div>
          <button
            type="button"
            name={`${pref}-registrar`}
            className="h-9 rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground disabled:opacity-50"
            disabled={enviando}
            onClick={() => void registrar()}
          >
            {enviando ? 'Registrando...' : 'Registrar exceção'}
          </button>
        </fieldset>
      ) : (
        <p className="text-sm text-muted-foreground">Só o Administrador dá ou encerra exceções de acesso.</p>
      )}

      <section aria-label={`Histórico de acesso de ${pessoa.nome}`} className="space-y-2">
        <h3 className="text-sm font-semibold">Histórico de acesso desta pessoa</h3>
        <ListaHistoricoAcessos entradas={historico.entradas} carregando={historico.carregando} erro={historico.erro} vazio="Nenhuma mudança registrada ainda." />
      </section>
    </div>
  )
}
