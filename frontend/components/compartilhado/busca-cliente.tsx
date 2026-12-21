'use client'

/**
 * Campo de busca de cliente (orçamento e caixa): um campo só para código, CNPJ, CPF, razão
 * social e nome fantasia. A regra da busca e da ordem está em lib/busca-cliente.
 *
 * Cada linha mostra o código em coluna própria, o nome com o trecho encontrado em destaque e,
 * embaixo, fantasia, documento e cidade/UF. Teclado: ↑ ↓ escolhem, Enter confirma, Esc fecha;
 * a primeira linha já vem marcada, então "código + Enter" escolhe sem mouse.
 */
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { Plus, Search, X } from 'lucide-react'
import { Label } from '@/components/ui/label'
import { cn } from '@/lib/utils'
import { buscarClientes, cidadeUf, destacarDigitos, destacarTrechos, documentoComRotulo, type ClienteBuscavel } from '@/lib/busca-cliente'
import type { SegmentoTextoBusca } from '@/lib/normalizar-busca'

type Props<T extends ClienteBuscavel> = {
  id: string
  name?: string
  rotulo?: string
  clientes: T[]
  /** A lista de clientes já chegou do servidor? */
  consultados: boolean
  erro?: string
  desabilitado?: boolean
  /** Máximo de linhas na lista (o restante pede para continuar digitando). */
  limite?: number
  aoEscolher: (cliente: T) => void
  /** Avisos em texto na linha do cliente (ex.: "Não aprovado"). */
  avisos?: (cliente: T) => string[]
  /** Chamado quando a lista abre (para o dono atualizar os clientes, se quiser). */
  aoAbrir?: () => void
  /** Endereço do cadastro de clientes: mostra "Cadastrar cliente" no rodapé (abre em outra aba). */
  hrefCadastro?: string
  focoAoMontar?: boolean
  className?: string
}

function Trechos({ partes }: { partes: SegmentoTextoBusca[] }) {
  return (
    <>
      {partes.map((p, i) =>
        p.destaque ? (
          <mark key={i} className="rounded-sm bg-yellow-300/70 font-semibold text-foreground dark:bg-yellow-500/40">
            {p.texto}
          </mark>
        ) : (
          <span key={i}>{p.texto}</span>
        )
      )}
    </>
  )
}

const Tecla = ({ children }: { children: string }) => (
  <kbd className="rounded border border-border bg-background px-1 font-mono text-[11px]">{children}</kbd>
)

export function BuscaCliente<T extends ClienteBuscavel>({
  id,
  name = 'busca-cliente',
  rotulo = 'Cliente',
  clientes,
  consultados,
  erro = '',
  desabilitado = false,
  limite = 50,
  aoEscolher,
  avisos,
  aoAbrir,
  hrefCadastro,
  focoAoMontar = false,
  className,
}: Props<T>) {
  const [busca, setBusca] = useState('')
  const [aberta, setAberta] = useState(false)
  const [marcada, setMarcada] = useState(0)
  const campoRef = useRef<HTMLInputElement>(null)
  const listaRef = useRef<HTMLUListElement>(null)
  const idLista = useId()

  const encontrados = useMemo(() => buscarClientes(clientes, busca), [clientes, busca])
  const visiveis = useMemo(() => encontrados.slice(0, limite), [encontrados, limite])
  const marcadaValida = Math.min(marcada, Math.max(0, visiveis.length - 1))

  useEffect(() => {
    if (focoAoMontar) campoRef.current?.focus()
  }, [focoAoMontar])

  // Mantém a linha marcada à vista ao andar com as setas.
  useEffect(() => {
    if (!aberta) return
    listaRef.current?.querySelector<HTMLElement>(`[data-posicao="${marcadaValida}"]`)?.scrollIntoView?.({ block: 'nearest' })
  }, [aberta, marcadaValida])

  function abrir() {
    if (!aberta) aoAbrir?.()
    setAberta(true)
  }

  function escolher(cliente: T) {
    setBusca('')
    setMarcada(0)
    setAberta(false)
    aoEscolher(cliente)
  }

  function aoTeclar(evento: React.KeyboardEvent<HTMLInputElement>) {
    if (evento.key === 'ArrowDown' || evento.key === 'ArrowUp') {
      evento.preventDefault()
      if (!aberta) return abrir()
      if (!visiveis.length) return
      const passo = evento.key === 'ArrowDown' ? 1 : -1
      setMarcada((marcadaValida + passo + visiveis.length) % visiveis.length)
    } else if (evento.key === 'Enter') {
      // Nunca envia o formulário daqui: Enter só confirma a linha marcada.
      evento.preventDefault()
      const alvo = aberta && consultados ? visiveis[marcadaValida] : undefined
      if (alvo) escolher(alvo.cliente)
    } else if (evento.key === 'Escape' && aberta) {
      evento.preventDefault()
      evento.stopPropagation()
      setAberta(false)
    }
  }

  const mostrarLista = aberta && !erro && !desabilitado
  const contador = !consultados ? '' : encontrados.length === 0 ? 'Nenhum' : encontrados.length === 1 ? '1 encontrado' : `${encontrados.length} encontrados`

  return (
    <div className={cn('relative space-y-1.5', className)}>
      <Label htmlFor={id}>{rotulo}</Label>
      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
        <input
          ref={campoRef}
          id={id}
          name={name}
          type="text"
          role="combobox"
          aria-expanded={mostrarLista}
          aria-controls={idLista}
          aria-autocomplete="list"
          aria-activedescendant={mostrarLista && visiveis.length ? `${idLista}-${marcadaValida}` : undefined}
          className="h-10 w-full rounded-md border border-input bg-background pl-9 pr-36 text-base max-sm:placeholder-shown:pr-3 outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/40 disabled:cursor-not-allowed disabled:opacity-60 md:text-sm"
          placeholder="Código, CNPJ, CPF, razão social ou nome fantasia"
          value={busca}
          autoComplete="off"
          disabled={desabilitado}
          onFocus={abrir}
          onClick={abrir}
          onBlur={() => setAberta(false)}
          onKeyDown={aoTeclar}
          onChange={(evento) => {
            setBusca(evento.target.value)
            setMarcada(0)
            abrir()
          }}
        />
        <div className="absolute right-2 top-1/2 flex -translate-y-1/2 items-center gap-1">
          {mostrarLista && busca.trim() && contador ? (
            <span className="text-xs text-muted-foreground" aria-live="polite" data-contador-busca-cliente>
              {contador}
            </span>
          ) : null}
          {busca && !desabilitado ? (
            <button
              type="button"
              name={`${name}-limpar`}
              aria-label="Limpar a busca de cliente"
              className="flex size-7 items-center justify-center rounded text-muted-foreground hover:bg-accent hover:text-foreground"
              onMouseDown={(evento) => evento.preventDefault()}
              onClick={() => {
                setBusca('')
                setMarcada(0)
                campoRef.current?.focus()
              }}
            >
              <X className="size-4" aria-hidden="true" />
            </button>
          ) : null}
        </div>
      </div>

      {erro ? (
        <p className="text-sm text-destructive" role="alert">
          {erro}
        </p>
      ) : null}

      {mostrarLista ? (
        <div className="absolute z-30 w-full min-w-[min(34rem,90vw)] overflow-hidden rounded-md border bg-popover text-sm shadow-md" onMouseDown={(evento) => evento.preventDefault()}>
          <ul ref={listaRef} id={idLista} role="listbox" aria-label="Clientes encontrados" className="max-h-80 overflow-auto">
            {!consultados ? (
              <li className="px-3 py-2 text-muted-foreground">Buscando clientes…</li>
            ) : visiveis.length === 0 ? (
              <li className="px-3 py-3 text-muted-foreground">
                {clientes.length === 0
                  ? 'Nenhum cliente cadastrado.'
                  : 'Nenhum cliente com esse código, documento ou nome. Confira o que foi digitado.'}
              </li>
            ) : (
              visiveis.map(({ cliente, motivo }, posicao) => {
                const naMira = posicao === marcadaValida
                const documento = documentoComRotulo(cliente)
                const local = cidadeUf(cliente)
                const linhaAvisos = avisos?.(cliente) ?? []
                return (
                  <li key={cliente.id} role="presentation">
                    <button
                      type="button"
                      role="option"
                      id={`${idLista}-${posicao}`}
                      data-posicao={posicao}
                      aria-selected={naMira}
                      name={`escolher-cliente-${cliente.codigo ?? cliente.id}`}
                      className={cn(
                        'grid w-full grid-cols-[3.75rem_minmax(0,1fr)_auto] items-center gap-3 border-b border-border/60 px-3 py-2 text-left max-sm:grid-cols-[2rem_minmax(0,1fr)_auto]',
                        naMira ? 'bg-accent' : 'hover:bg-accent/60'
                      )}
                      onMouseEnter={() => setMarcada(posicao)}
                      onClick={() => escolher(cliente)}
                    >
                      <span className="text-right font-mono text-sm tabular-nums text-muted-foreground" aria-label={cliente.codigo ? `Código ${cliente.codigo}` : 'Sem código'}>
                        {cliente.codigo ? (
                          motivo === 'codigo' ? (
                            <mark className="rounded-sm bg-yellow-300/70 font-semibold text-foreground dark:bg-yellow-500/40">{cliente.codigo}</mark>
                          ) : (
                            cliente.codigo
                          )
                        ) : (
                          '—'
                        )}
                      </span>
                      <span className="min-w-0">
                        <span className="block truncate max-sm:whitespace-normal">
                          <Trechos partes={destacarTrechos(cliente.nome, busca)} />
                        </span>
                        <span className="block truncate text-xs text-muted-foreground max-sm:whitespace-normal">
                          {cliente.nomeFantasia ? (
                            <>
                              Fantasia: <Trechos partes={destacarTrechos(cliente.nomeFantasia, busca)} />
                              {documento || local ? ' · ' : ''}
                            </>
                          ) : null}
                          {documento ? <Trechos partes={motivo === 'documento' ? destacarDigitos(documento, busca) : [{ texto: documento, destaque: false }]} /> : null}
                          {documento && local ? ' · ' : ''}
                          {local}
                        </span>
                        {linhaAvisos.map((aviso) => (
                          <span key={aviso} className="block text-xs font-medium text-destructive">
                            {aviso}
                          </span>
                        ))}
                      </span>
                      <span className="flex items-center gap-1 whitespace-nowrap text-xs text-muted-foreground">
                        {motivo === 'codigo' ? <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 font-medium text-emerald-700 dark:text-emerald-300">Código exato</span> : null}
                        {naMira ? <span className="max-sm:hidden"><Tecla>Enter</Tecla></span> : null}
                      </span>
                    </button>
                  </li>
                )
              })
            )}
          </ul>
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-t bg-muted/50 px-3 py-1.5 text-xs text-muted-foreground">
            <span>
              {consultados && encontrados.length > visiveis.length
                ? `Mostrando ${visiveis.length} de ${encontrados.length}. Continue digitando para reduzir. `
                : null}
              <Tecla>↑</Tecla> <Tecla>↓</Tecla> escolher · <Tecla>Enter</Tecla> confirmar · <Tecla>Esc</Tecla> fechar
            </span>
            {hrefCadastro ? (
              <a href={hrefCadastro} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-medium text-primary underline-offset-2 hover:underline">
                <Plus className="size-3.5" aria-hidden="true" />
                Cadastrar cliente (abre em outra aba)
              </a>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  )
}
