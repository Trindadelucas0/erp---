'use client'

import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { Plus, Search, X } from 'lucide-react'
import { Label } from '@/components/ui/label'
import { classesCampo, classesCampoAcao } from '@/components/ui/classes-campo'
import { Button } from '@/components/ui/button'
import { InputPadrao } from '@/components/ui/input-padrao'
import { TextoDestaqueBusca } from '@/components/ui/texto-destaque-busca'
import { clienteHttp } from '@/services/api'
import { extrairMensagemApi } from '@/lib/extrair-mensagem-api'
import {
  notificarAberturaDropdownCatalogo,
  useFecharAoSairComMouse,
  useInstanciaDropdownCatalogo,
  useOuvirFechamentoDropdownCatalogo,
} from '@/lib/dropdown-catalogo'
import { textoContemTodosTermos } from '@/lib/normalizar-busca'
import { cn } from '@/lib/utils'

type Props = {
  rotulo?: string
  valor: string
  aoMudar: (marca: string) => void
  disabled?: boolean
  mensagemDeErro?: string
}

const LIMITE = 80

/** A API devolve o cadastro ({ id, nome, ativo }); a tela trabalha só com o nome das marcas ativas. */
function nomesDasMarcas(marcas: unknown): string[] {
  if (!Array.isArray(marcas)) return []
  return (marcas as (string | { nome?: unknown; ativo?: unknown } | null)[])
    .filter((m) => typeof m === 'string' || (m != null && m.ativo !== false))
    .map((m) => String((typeof m === 'string' ? m : m?.nome) ?? '').trim())
    .filter(Boolean)
}

export function ComboboxMarca({
  rotulo = 'Marca *',
  valor,
  aoMudar,
  disabled,
  mensagemDeErro,
}: Props) {
  const idCampo = useId()
  const [aberto, setAberto] = useState(false)
  const [busca, setBusca] = useState('')
  const [marcas, setMarcas] = useState<string[]>([])
  const [carregando, setCarregando] = useState(false)
  const [mostrarCadastro, setMostrarCadastro] = useState(false)
  const [novaMarca, setNovaMarca] = useState('')
  const [salvando, setSalvando] = useState(false)
  const [erroCadastro, setErroCadastro] = useState('')
  const containerRef = useRef<HTMLDivElement>(null)
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const instanciaId = useInstanciaDropdownCatalogo()

  const fechar = useCallback(() => {
    setAberto(false)
    setBusca('')
  }, [])

  useOuvirFechamentoDropdownCatalogo(instanciaId, fechar)
  const zonaHover = useFecharAoSairComMouse(fechar, [containerRef])

  const carregarMarcas = useCallback(async (termo?: string) => {
    setCarregando(true)
    try {
      const params = new URLSearchParams()
      if (termo) params.set('q', termo)
      const { data } = await clienteHttp.get(`/produtos/marcas?${params}`)
      setMarcas(nomesDasMarcas(data.marcas))
    } catch {
      setMarcas([])
    } finally {
      setCarregando(false)
    }
  }, [])

  function abrirSeFechado() {
    if (disabled || aberto) return
    notificarAberturaDropdownCatalogo(instanciaId)
    setAberto(true)
  }

  useEffect(() => {
    if (!aberto) return
    function aoClicarFora(e: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        fechar()
      }
    }
    document.addEventListener('mousedown', aoClicarFora)
    return () => document.removeEventListener('mousedown', aoClicarFora)
  }, [aberto, fechar])

  useEffect(() => {
    if (!aberto) return
    const termo = busca.trim()
    if (timerRef.current) clearTimeout(timerRef.current)
    timerRef.current = setTimeout(() => {
      void carregarMarcas(termo || undefined)
    }, 250)
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current)
    }
  }, [busca, aberto, carregarMarcas])

  let filtradas = marcas
  if (busca.trim()) {
    filtradas = marcas.filter((m) => textoContemTodosTermos(m, busca))
  }
  filtradas = filtradas.slice(0, LIMITE)

  const opcoes = [...new Set([...(valor && !filtradas.includes(valor) ? [valor] : []), ...filtradas])]

  function selecionar(marca: string) {
    aoMudar(marca.toUpperCase())
    fechar()
  }

  function limpar() {
    aoMudar('')
    setBusca('')
  }

  async function cadastrarMarca() {
    setErroCadastro('')
    setSalvando(true)
    try {
      const nome = novaMarca.trim().toUpperCase()
      const { data } = await clienteHttp.post('/produtos/marcas', { nome })
      await carregarMarcas()
      aoMudar(data.marca.nome)
      setNovaMarca('')
      setMostrarCadastro(false)
      fechar()
    } catch (err: unknown) {
      setErroCadastro(extrairMensagemApi(err, 'Erro ao cadastrar marca'))
    } finally {
      setSalvando(false)
    }
  }

  return (
    <div className="space-y-2" ref={containerRef}>
      <div className="flex items-end gap-2">
        <div className="min-w-0 flex-1 space-y-2">
          <Label htmlFor={idCampo}>{rotulo}</Label>
          <div className="relative" {...zonaHover}>
            <div className="relative flex gap-1">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
              <input
                id={idCampo}
                name="marca"
                autoComplete="off"
                type="text"
                value={aberto ? busca : valor}
                onChange={(e) => {
                  setBusca(e.target.value)
                  abrirSeFechado()
                }}
                onFocus={abrirSeFechado}
                disabled={disabled}
                placeholder="Buscar marca..."
                className={cn(
                  classesCampo,
                  'pl-9 pr-2 text-base md:text-sm',
                  mensagemDeErro && 'border-destructive'
                )}
              />
              {valor && !disabled && (
                <button
                  type="button"
                  onClick={limpar}
                  className={classesCampoAcao}
                  aria-label="Limpar marca"
                >
                  <X className="size-3.5" />
                </button>
              )}
            </div>

            {aberto && (
              <ul className="absolute z-50 mt-1 max-h-60 w-full overflow-auto rounded-md border border-border bg-popover text-popover-foreground shadow-md text-sm">
                {carregando && (
                  <li className="px-3 py-2 text-muted-foreground">Buscando...</li>
                )}
                {!carregando && opcoes.length === 0 && (
                  <li className="px-3 py-2 text-muted-foreground">Nenhuma marca encontrada</li>
                )}
                {!carregando &&
                  opcoes.map((marca) => (
                    <li key={marca}>
                      <button
                        type="button"
                        className="flex w-full items-start px-3 py-2 text-left hover:bg-accent hover:text-accent-foreground"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => selecionar(marca)}
                      >
                        <TextoDestaqueBusca texto={marca} termo={busca} className="truncate" />
                      </button>
                    </li>
                  ))}
              </ul>
            )}
          </div>
        </div>

        {!disabled && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="mb-0.5 shrink-0"
            onClick={() => setMostrarCadastro((v) => !v)}
          >
            <Plus className="mr-1 size-4" />
            Nova marca
          </Button>
        )}
      </div>

      {mostrarCadastro && !disabled && (
        <div className="grid gap-3 rounded-lg border border-border bg-muted/20 p-3">
          <InputPadrao
            rotulo="Nome da marca *"
            value={novaMarca}
            onChange={(e) => setNovaMarca(e.target.value.toUpperCase())}
            placeholder="Ex.: MARCA EXEMPLO"
            maxLength={100}
          />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" size="sm" onClick={() => setMostrarCadastro(false)}>
              Cancelar
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={salvando || novaMarca.trim().length < 1}
              onClick={() => void cadastrarMarca()}
            >
              {salvando ? 'Salvando...' : 'Cadastrar'}
            </Button>
          </div>
          {erroCadastro && <p className="text-sm text-destructive">{erroCadastro}</p>}
        </div>
      )}

      {mensagemDeErro && <p className="text-sm text-destructive">{mensagemDeErro}</p>}
    </div>
  )
}
