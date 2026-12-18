'use client'

/**
 * Peças compartilhadas da seção Pessoas (RH).
 * Campos nativos com rótulo ligado (label/htmlFor), mensagens escritas na tela
 * e botões com texto — fáceis de operar por pessoas e por automação.
 */
import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { clienteHttp } from '@/services/api'
import { extrairMensagemApi } from '@/lib/extrair-mensagem-api'
import { classesCampo } from '@/components/ui/classes-campo'
import { Label } from '@/components/ui/label'
import { cn } from '@/lib/utils'

export type Opcao = { valor: string; rotulo: string }

export function SelectNativo({
  rotulo,
  name,
  valor,
  aoMudar,
  opcoes,
  placeholder = 'Selecione...',
  obrigatorio,
  mensagemDeErro,
  disabled,
  dica,
  className,
}: {
  rotulo: string
  name: string
  valor: string
  aoMudar: (v: string) => void
  opcoes: readonly Opcao[]
  placeholder?: string
  obrigatorio?: boolean
  mensagemDeErro?: string
  disabled?: boolean
  dica?: ReactNode
  className?: string
}) {
  const id = `campo-${name}`
  return (
    <div className={cn('space-y-1.5', className)}>
      {/* Mesmo rótulo dos campos de texto (InputPadrao), para os dois alinharem lado a lado. */}
      <Label htmlFor={id}>
        <span>
          {rotulo}
          {obrigatorio && <span className="ml-0.5 text-destructive">*</span>}
        </span>
      </Label>
      <select
        id={id}
        name={name}
        value={valor}
        disabled={disabled}
        aria-invalid={!!mensagemDeErro}
        onChange={(e) => aoMudar(e.target.value)}
        className={cn(classesCampo, 'text-base md:text-sm')}
      >
        <option value="">{placeholder}</option>
        {opcoes.map((o) => (
          <option key={o.valor} value={o.valor}>
            {o.rotulo}
          </option>
        ))}
      </select>
      {dica && !mensagemDeErro && <p className="text-xs text-muted-foreground">{dica}</p>}
      {mensagemDeErro && <p className="text-sm text-destructive">{mensagemDeErro}</p>}
    </div>
  )
}

export function AreaTexto({
  rotulo,
  name,
  valor,
  aoMudar,
  placeholder,
  disabled,
}: {
  rotulo: string
  name: string
  valor: string
  aoMudar: (v: string) => void
  placeholder?: string
  disabled?: boolean
}) {
  const id = `campo-${name}`
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{rotulo}</Label>
      <textarea
        id={id}
        name={name}
        value={valor}
        disabled={disabled}
        placeholder={placeholder}
        onChange={(e) => aoMudar(e.target.value)}
        rows={3}
        className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm outline-none focus-visible:border-primary focus-visible:ring-2 focus-visible:ring-primary/20 dark:bg-input/30"
      />
    </div>
  )
}

export function Aviso({
  tipo = 'info',
  children,
  className,
}: {
  tipo?: 'info' | 'erro' | 'sucesso' | 'alerta'
  children: ReactNode
  className?: string
}) {
  const estilos = {
    info: 'border-border bg-muted/50 text-foreground',
    erro: 'border-destructive/30 bg-destructive/10 text-destructive',
    sucesso: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-800 dark:text-emerald-300',
    alerta: 'border-amber-500/30 bg-amber-500/10 text-amber-800 dark:text-amber-300',
  }
  const icone = { info: 'ℹ', erro: '✕', sucesso: '✓', alerta: '!' }
  return (
    <div
      role={tipo === 'erro' ? 'alert' : 'status'}
      className={cn('flex gap-2 rounded-md border px-3 py-2 text-sm', estilos[tipo], className)}
    >
      <span aria-hidden className="font-semibold">
        {icone[tipo]}
      </span>
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  )
}

/** Lista uma coleção da API local: GET endpoint → data[chave]. */
export function useColecao<T>(endpoint: string, chave: string) {
  const [itens, setItens] = useState<T[]>([])
  const [carregando, setCarregando] = useState(true)
  const [erro, setErro] = useState('')

  const recarregar = useCallback(async () => {
    setCarregando(true)
    try {
      const { data } = await clienteHttp.get(endpoint)
      const lista = (data as Record<string, unknown>)[chave]
      setItens(Array.isArray(lista) ? (lista as T[]) : [])
      setErro('')
    } catch (e) {
      setErro(extrairMensagemApi(e, 'Não foi possível carregar os dados.'))
    } finally {
      setCarregando(false)
    }
  }, [endpoint, chave])

  useEffect(() => {
    recarregar()
  }, [recarregar])

  return { itens, carregando, erro, recarregar, setItens }
}

export function hojeIsoLocal(): string {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

export function competenciaAtual(): string {
  return hojeIsoLocal().slice(0, 7)
}

const MESES = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro']

export function nomeCompetencia(competencia: string): string {
  const [a, m] = competencia.split('-').map(Number)
  return a && m ? `${MESES[m - 1]}/${a}` : competencia
}

export function dataBr(iso: string | null | undefined): string {
  if (!iso) return '—'
  const [a, m, d] = iso.slice(0, 10).split('-')
  return `${d}/${m}/${a}`
}

export function SeletorCompetencia({
  valor,
  aoMudar,
  rotulo = 'Mês',
  name = 'competencia',
}: {
  valor: string
  aoMudar: (v: string) => void
  rotulo?: string
  name?: string
}) {
  const id = `campo-${name}`
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{rotulo}</Label>
      <input
        id={id}
        name={name}
        type="month"
        value={valor}
        onChange={(e) => e.target.value && aoMudar(e.target.value)}
        className={cn(classesCampo, 'w-44')}
      />
    </div>
  )
}

/** Cabeçalho de célula simples para tabelas da seção. */
export function Th({ children, className }: { children?: ReactNode; className?: string }) {
  return <th className={cn('px-2 py-2 text-left font-medium', className)}>{children}</th>
}

export function LinhaVazia({ colunas, children }: { colunas: number; children: ReactNode }) {
  return (
    <tr>
      <td colSpan={colunas} className="px-4 py-8 text-center text-sm text-muted-foreground">
        {children}
      </td>
    </tr>
  )
}

export function LinhasCarregando({ colunas, linhas = 3 }: { colunas: number; linhas?: number }) {
  return (
    <>
      {Array.from({ length: linhas }).map((_, i) => (
        <tr key={i} className="border-b border-border last:border-0">
          {Array.from({ length: colunas }).map((__, j) => (
            <td key={j} className="px-2 py-2">
              <div className="h-4 animate-pulse rounded bg-muted" />
            </td>
          ))}
        </tr>
      ))}
    </>
  )
}

export function mensagemDeErroApi(e: unknown, padrao: string) {
  return extrairMensagemApi(e, padrao)
}
