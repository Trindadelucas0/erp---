'use client'

import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { GripVertical, Loader2, Pencil, Plus, Trash2 } from 'lucide-react'
import { clienteHttp } from '@/services/api'
import { useSessaoDoUsuario } from '@/components/compartilhado/sessao-do-usuario'
import { CardPadrao } from '@/components/ui/card-padrao'
import { BotaoPrimario } from '@/components/ui/botao-primario'
import { Button } from '@/components/ui/button'
import { InputPadrao } from '@/components/ui/input-padrao'
import { extrairMensagemApi } from '@/lib/extrair-mensagem-api'
import { ATIVIDADES_LOGISTICA, rotuloAtividade, type AtividadeLogistica, type FuncaoLogisticaCadastro } from '@/lib/funcoes-logistica'

type FuncaoNaLista = FuncaoLogisticaCadastro & { cargos: string[] }

export type ResumoDasFuncoes = { ativas: number; comCargo: number }

type Props = {
  podeAlterar: boolean
  /** Avisa a tela de cima quando a lista muda (resumo do topo). */
  aoCarregar?: (resumo: ResumoDasFuncoes) => void
}

/** Configurações › Logística › Funções da logística: cadastro das funções e a ordem de prioridade de cada uma. */
export function PainelFuncoesLogistica({ podeAlterar, aoCarregar }: Props) {
  const { estaAutenticado, carregando: carregandoSessao } = useSessaoDoUsuario()

  const [lista, setLista] = useState<FuncaoNaLista[]>([])
  const [carregando, setCarregando] = useState(true)
  const [erro, setErro] = useState('')
  const [mensagem, setMensagem] = useState('')
  const [mostrarForm, setMostrarForm] = useState(false)
  const [editandoId, setEditandoId] = useState<string | null>(null)
  const [nome, setNome] = useState('')
  const [descricao, setDescricao] = useState('')
  const [ativo, setAtivo] = useState(true)
  /** Atividades marcadas, em ordem de prioridade. */
  const [atividades, setAtividades] = useState<AtividadeLogistica[]>([])
  const [salvando, setSalvando] = useState(false)

  const podeSalvar = nome.trim().length >= 3 && atividades.length > 0

  const carregar = useCallback(async () => {
    setCarregando(true)
    setErro('')
    try {
      const { data } = await clienteHttp.get<{ funcoes: FuncaoNaLista[] }>('/funcoes-logistica')
      const funcoes = data.funcoes ?? []
      setLista(funcoes)
      const ativas = funcoes.filter((f) => f.ativo)
      aoCarregar?.({ ativas: ativas.length, comCargo: ativas.filter((f) => f.cargos.length > 0).length })
    } catch (err) {
      setErro(extrairMensagemApi(err, 'Não foi possível carregar as funções da logística.'))
      setLista([])
    } finally {
      setCarregando(false)
    }
  }, [aoCarregar])

  useEffect(() => {
    if (!estaAutenticado || carregandoSessao) return
    void carregar()
  }, [estaAutenticado, carregandoSessao, carregar])

  function abrirNova() {
    setEditandoId(null)
    setNome('')
    setDescricao('')
    setAtivo(true)
    setAtividades([])
    setMostrarForm(true)
    setErro('')
    setMensagem('')
  }

  function abrirEdicao(f: FuncaoNaLista) {
    setEditandoId(f.id)
    setNome(f.nome)
    setDescricao(f.descricao ?? '')
    setAtivo(f.ativo)
    setAtividades([...f.atividades])
    setMostrarForm(true)
    setErro('')
    setMensagem('')
  }

  function fecharForm() {
    setMostrarForm(false)
    setEditandoId(null)
  }

  function alternarAtividade(valor: AtividadeLogistica, marcar: boolean) {
    setAtividades((atual) => (marcar ? [...atual.filter((a) => a !== valor), valor] : atual.filter((a) => a !== valor)))
  }

  function mover(indice: number, passo: -1 | 1) {
    setAtividades((atual) => {
      const destino = indice + passo
      if (destino < 0 || destino >= atual.length) return atual
      const nova = [...atual]
      ;[nova[indice], nova[destino]] = [nova[destino], nova[indice]]
      return nova
    })
  }

  /** Arrastar e soltar: a linha acompanha o ponteiro e a lista se reordena na hora. */
  const listaRef = useRef<HTMLOListElement>(null)
  const [arrastando, setArrastando] = useState<AtividadeLogistica | null>(null)

  function aoPressionar(e: PointerEvent<HTMLLIElement>, valor: AtividadeLogistica) {
    const alvo = e.target as HTMLElement
    if (e.button !== 0 || alvo.closest('[data-sem-arrasto]')) return
    // No toque, só a alça arrasta: o resto da linha continua rolando a página.
    if (e.pointerType === 'touch' && !alvo.closest('[data-alca]')) return
    e.currentTarget.setPointerCapture(e.pointerId)
    setArrastando(valor)
  }

  function aoArrastar(e: PointerEvent<HTMLLIElement>) {
    if (!arrastando) return
    const linhas = Array.from(listaRef.current?.children ?? [])
    if (!linhas.length) return
    let destino = linhas.findIndex((el) => e.clientY <= el.getBoundingClientRect().bottom)
    if (destino < 0) destino = linhas.length - 1
    setAtividades((atual) => {
      const origem = atual.indexOf(arrastando)
      if (origem < 0 || origem === destino) return atual
      const nova = [...atual]
      nova.splice(origem, 1)
      nova.splice(destino, 0, arrastando)
      return nova
    })
  }

  function aoSoltar() {
    setArrastando(null)
  }

  function aoTeclarNaAlca(e: KeyboardEvent<HTMLButtonElement>, indice: number) {
    if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return
    e.preventDefault()
    mover(indice, e.key === 'ArrowUp' ? -1 : 1)
  }

  async function salvar() {
    if (!podeSalvar) return
    setErro('')
    setMensagem('')
    setSalvando(true)
    const corpo = { nome: nome.trim(), descricao: descricao.trim(), ativo, atividades }
    try {
      if (editandoId) await clienteHttp.put(`/funcoes-logistica/${editandoId}`, corpo)
      else await clienteHttp.post('/funcoes-logistica', corpo)
      setMensagem('Função salva. A convocação já segue a nova ordem de prioridade.')
      fecharForm()
      await carregar()
    } catch (err) {
      setErro(extrairMensagemApi(err, 'Erro ao salvar a função.'))
    } finally {
      setSalvando(false)
    }
  }

  async function alternarAtivo(f: FuncaoNaLista) {
    setErro('')
    setMensagem('')
    try {
      await clienteHttp.put(`/funcoes-logistica/${f.id}`, { ativo: !f.ativo })
      setMensagem(f.ativo ? `Função "${f.nome}" desativada: quem só tem ela deixa de ser convocado.` : `Função "${f.nome}" ativada.`)
      await carregar()
    } catch (err) {
      setErro(extrairMensagemApi(err, 'Erro ao alterar a situação.'))
    }
  }

  async function excluir(f: FuncaoNaLista) {
    if (!window.confirm(`Excluir a função "${f.nome}"? Isto não pode ser desfeito.`)) return
    setErro('')
    setMensagem('')
    try {
      await clienteHttp.delete(`/funcoes-logistica/${f.id}`)
      setMensagem(`Função "${f.nome}" excluída.`)
      await carregar()
    } catch (err) {
      setErro(extrairMensagemApi(err, 'Erro ao excluir a função.'))
    }
  }

  const naoMarcadas = ATIVIDADES_LOGISTICA.filter((a) => !atividades.includes(a.valor))

  return (
    <CardPadrao
      titulo="3. Equipe: quem faz o quê"
      descricao="Cada pessoa só recebe o que a função do cargo dela faz, nesta ordem. Cada função é salva na hora, no próprio formulário."
      acoes={
        podeAlterar ? (
          <Button type="button" variant="outline" onClick={abrirNova}>
            <Plus className="h-4 w-4" />
            Nova função
          </Button>
        ) : undefined
      }
    >
      <div className="space-y-4">
        {mostrarForm && podeAlterar && (
          <div className="space-y-4 rounded-lg border border-border bg-muted/20 p-4">
            <h3 className="text-sm font-semibold">{editandoId ? 'Alterar função' : 'Nova função'}</h3>
            <div className="grid gap-3 sm:grid-cols-2">
              <InputPadrao
                rotulo="Nome da função"
                id="funcao-logistica-nome"
                name="funcao-logistica-nome"
                obrigatorio
                value={nome}
                onChange={(e) => setNome(e.target.value)}
                placeholder="Ex.: Conferente de recebimento"
                maxLength={60}
              />
              <InputPadrao
                rotulo="Descrição"
                id="funcao-logistica-descricao"
                name="funcao-logistica-descricao"
                value={descricao}
                onChange={(e) => setDescricao(e.target.value)}
                placeholder="Opcional"
                maxLength={200}
              />
            </div>

            <fieldset className="space-y-2">
              <legend className="text-sm font-medium">Atividades da função, em ordem de prioridade</legend>
              {atividades.length === 0 ? (
                <p className="text-sm text-amber-700 dark:text-amber-400" role="status">
                  Nenhuma atividade marcada. Marque abaixo pelo menos uma.
                </p>
              ) : (
                <>
                  <p className="text-xs text-muted-foreground">
                    Clique na linha e arraste para cima ou para baixo para mudar a prioridade. No teclado: foque a alça da linha e use as setas.
                  </p>
                  <ol ref={listaRef} className="space-y-2">
                    {atividades.map((valor, i) => (
                      <li
                        key={valor}
                        data-atividade={valor}
                        onPointerDown={(e) => aoPressionar(e, valor)}
                        onPointerMove={aoArrastar}
                        onPointerUp={aoSoltar}
                        onPointerCancel={aoSoltar}
                        className={`flex min-h-12 select-none items-center gap-2 rounded-md border px-3 py-2 text-sm ${
                          arrastando === valor ? 'cursor-grabbing border-primary bg-primary/10 shadow-md' : 'cursor-grab border-border bg-background'
                        }`}
                      >
                        <button
                          type="button"
                          data-alca
                          onKeyDown={(e) => aoTeclarNaAlca(e, i)}
                          className="flex size-8 shrink-0 cursor-grab touch-none items-center justify-center rounded text-muted-foreground hover:bg-muted focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
                          aria-label={`Arrastar ${rotuloAtividade(valor)} (${i + 1}ª prioridade); setas para cima e para baixo também mudam a posição`}
                        >
                          <GripVertical className="size-4" aria-hidden />
                        </button>
                        <span className="w-24 shrink-0 font-semibold">{i + 1}ª prioridade</span>
                        <span className="min-w-0 flex-1">{rotuloAtividade(valor)}</span>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          data-sem-arrasto
                          onClick={() => alternarAtividade(valor, false)}
                          aria-label={`Tirar ${rotuloAtividade(valor)} da função`}
                        >
                          Tirar
                        </Button>
                      </li>
                    ))}
                  </ol>
                </>
              )}
              {naoMarcadas.length > 0 && (
                <div className="space-y-1 pt-2">
                  <p className="text-sm font-medium">Atividades que a função ainda não faz</p>
                  {naoMarcadas.map((a) => (
                    <div key={a.valor} className="flex flex-wrap items-center gap-2 rounded-md border border-dashed border-border px-3 py-2 text-sm">
                      <span className="min-w-0 flex-1">
                        {a.rotulo}
                        <span className="block text-xs text-muted-foreground">{a.ajuda}</span>
                      </span>
                      <Button type="button" variant="outline" size="sm" onClick={() => alternarAtividade(a.valor, true)} aria-label={`Incluir ${a.rotulo} na função`}>
                        <Plus className="h-3.5 w-3.5" aria-hidden />
                        Incluir
                      </Button>
                    </div>
                  ))}
                </div>
              )}
            </fieldset>

            <label htmlFor="funcao-logistica-ativa" className="flex items-center gap-2 text-sm">
              <input
                id="funcao-logistica-ativa"
                name="funcao-logistica-ativa"
                type="checkbox"
                checked={ativo}
                onChange={(e) => setAtivo(e.target.checked)}
                className="h-4 w-4 rounded border-input accent-primary"
              />
              Função ativa
            </label>

            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <Button type="button" variant="ghost" onClick={fecharForm}>
                Cancelar
              </Button>
              <BotaoPrimario type="button" disabled={salvando || !podeSalvar} onClick={() => void salvar()}>
                {salvando ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Salvando...
                  </>
                ) : (
                  'Salvar função'
                )}
              </BotaoPrimario>
            </div>
          </div>
        )}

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

        {carregando ? (
          <p className="text-sm text-muted-foreground" role="status">
            Carregando as funções…
          </p>
        ) : lista.length === 0 ? (
          <p className="rounded-lg border border-dashed border-border p-6 text-center text-sm text-muted-foreground">Nenhuma função cadastrada.</p>
        ) : (
          <ul className="space-y-3">
            {lista.map((f) => (
              <li key={f.id} className={`space-y-3 rounded-lg border border-border p-4 ${f.ativo ? '' : 'bg-muted/40'}`}>
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 text-sm">
                    <p className="text-base font-semibold">
                      {f.nome}{' '}
                      <span className={`ml-1 rounded-full px-2 py-0.5 text-xs font-medium ${f.ativo ? 'bg-green-100 text-green-800 dark:bg-green-950 dark:text-green-300' : 'bg-muted text-muted-foreground'}`}>
                        {f.ativo ? 'Ativa' : 'Inativa'}
                      </span>
                    </p>
                    {f.descricao ? <p className="text-muted-foreground">{f.descricao}</p> : null}
                    <p className="mt-1">
                      <span className="text-muted-foreground">Cargos: </span>
                      {f.cargos.length ? f.cargos.join(', ') : <span className="text-amber-700 dark:text-amber-400">nenhum cargo usa esta função (defina em Pessoas › Cargos)</span>}
                    </p>
                  </div>
                  {podeAlterar && (
                    <div className="flex flex-wrap gap-2">
                      <Button type="button" variant="outline" size="sm" onClick={() => abrirEdicao(f)} aria-label={`Editar a função ${f.nome}`}>
                        <Pencil className="h-3.5 w-3.5" aria-hidden />
                        Editar
                      </Button>
                      <Button type="button" variant="ghost" size="sm" onClick={() => void alternarAtivo(f)} aria-label={`${f.ativo ? 'Desativar' : 'Ativar'} a função ${f.nome}`}>
                        {f.ativo ? 'Desativar' : 'Ativar'}
                      </Button>
                      {!f.fixa && (
                        <Button type="button" variant="ghost" size="sm" onClick={() => void excluir(f)} aria-label={`Excluir a função ${f.nome}`}>
                          <Trash2 className="h-3.5 w-3.5" aria-hidden />
                          Excluir
                        </Button>
                      )}
                    </div>
                  )}
                </div>
                <div>
                  <p className="mb-1.5 text-xs font-medium text-muted-foreground">O que faz, do mais para o menos prioritário</p>
                  <ol className="flex flex-wrap gap-2">
                    {f.atividades.map((a, i) => (
                      <li key={a} className="flex items-center gap-1.5 rounded-md border border-border bg-background px-2.5 py-1.5 text-sm">
                        <span className="flex size-5 items-center justify-center rounded-full bg-primary text-xs font-semibold text-primary-foreground">{i + 1}</span>
                        {rotuloAtividade(a)}
                      </li>
                    ))}
                  </ol>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </CardPadrao>
  )
}
