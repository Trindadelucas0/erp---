'use client'

/**
 * Separação › Conferência — conferência às cegas da separação, feita por outra pessoa.
 * O conferente bipa o que está na caixa sem ver quanto foi separado; ao finalizar, o sistema
 * compara. Bateu: o pedido é liberado. Divergiu: reconta ou o supervisor libera com motivo.
 */
import { FormEvent, Suspense, useCallback, useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { useSearchParams } from 'next/navigation'
import { ProtegerRota } from '@/components/compartilhado/proteger-rota'
import { Button } from '@/components/ui/button'
import { classesCampo } from '@/components/ui/classes-campo'
import { CampoLeitura, RetornoDaLeitura } from '@/components/logistica/campo-leitura'
import { erroDaLeitura, useLeituraColetor } from '@/hooks/use-leitura-coletor'
import { clienteHttp } from '@/services/api'
import { extrairMensagemApi } from '@/lib/extrair-mensagem-api'
import { ROTULO_STATUS_CONFERENCIA, formatarQtd, type StatusConferencia } from '@/lib/missoes-separacao'
import type { ConferenciaTela } from '@/lib/servidor/missoes-separacao'
import { cn } from '@/lib/utils'

type ItemLista = Omit<ConferenciaTela, 'itens'> & { quantidadeItens: number; souSeparador: boolean; podeConferirSozinho?: boolean }

function horaCurta(iso: string | null | undefined) {
  if (!iso) return '—'
  return new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
}

function ConteudoConferencia() {
  const [lista, setLista] = useState<ItemLista[] | null>(null)
  const [exigir, setExigir] = useState(true)
  const [aberta, setAberta] = useState<ConferenciaTela | null>(null)
  const [erro, setErro] = useState('')
  const [aviso, setAviso] = useState<{ tipo: 'ok' | 'erro'; texto: string } | null>(null)
  const [ocupado, setOcupado] = useState(false)
  const [codigo, setCodigo] = useState('')
  const [quantidade, setQuantidade] = useState('')
  const campo = useRef<HTMLInputElement>(null)

  const carregar = useCallback(async () => {
    try {
      const { data } = await clienteHttp.get<{ conferencias: ItemLista[]; exigirConferencia: boolean }>('/missoes-separacao/conferencias')
      setLista(data.conferencias)
      setExigir(data.exigirConferencia)
      setErro('')
    } catch (e) {
      setErro(extrairMensagemApi(e, 'Não foi possível carregar as conferências.'))
    }
  }, [])

  useEffect(() => {
    void carregar()
    const t = setInterval(() => void carregar(), 10_000)
    return () => clearInterval(t)
  }, [carregar])

  useEffect(() => {
    if (aberta?.status === 'em_andamento' && !ocupado) campo.current?.focus()
  }, [aberta?.status, ocupado])

  const abrir = useCallback(async (id: string) => {
    setAviso(null)
    try {
      const { data } = await clienteHttp.get<{ conferencia: ConferenciaTela }>(`/missoes-separacao/${id}/conferencia`)
      setAberta(data.conferencia)
    } catch (e) {
      setAviso({ tipo: 'erro', texto: extrairMensagemApi(e, 'Não foi possível abrir a conferência.') })
    }
  }, [])

  // Quem aceitou a chamada já cai na separação certa.
  const chamada = useSearchParams()?.get('missao') ?? ''
  useEffect(() => {
    if (chamada) void abrir(chamada)
  }, [chamada, abrir])

  // Cada bipe entra na fila com a missão e a quantidade daquele momento.
  const leitura = useLeituraColetor<{ id: string; quantidade: string }>({
    ativo: aberta?.status === 'em_andamento',
    preparar: () => {
      setQuantidade('')
      return { id: aberta?.id ?? '', quantidade: quantidade.trim() }
    },
    enviar: async (valor, { id, quantidade: qtd }) => {
      try {
        const { data } = await clienteHttp.post<{ conferencia: ConferenciaTela }>(`/missoes-separacao/${id}/conferencia-bipar`, { valor, quantidade: qtd || undefined })
        setAberta((a) => (a?.id === id ? data.conferencia : a))
        setAviso({ tipo: 'ok', texto: `Leitura contada: ${valor}${qtd ? ` (quantidade ${qtd})` : ''}.` })
      } catch (e) {
        if (qtd) setQuantidade((q) => q || qtd)
        throw erroDaLeitura(e, extrairMensagemApi(e, 'Leitura não aceita.'))
      }
    },
  })

  async function acao(nome: 'conferencia-iniciar' | 'conferencia-finalizar' | 'conferencia-recontar', corpo: Record<string, unknown> = {}) {
    if (!aberta) return
    setOcupado(true)
    setAviso(null)
    try {
      const { data } = await clienteHttp.post<{ conferencia: ConferenciaTela }>(`/missoes-separacao/${aberta.id}/${nome}`, corpo)
      setAberta(data.conferencia)
      if (nome === 'conferencia-finalizar') {
        setAviso(
          data.conferencia.status === 'aprovada'
            ? { tipo: 'ok', texto: 'Conferência bateu. Pedido liberado para expedição.' }
            : { tipo: 'erro', texto: 'A contagem não bateu com a separação. Veja as diferenças abaixo: reconte ou chame o supervisor.' }
        )
      }
      void carregar()
    } catch (e) {
      setAviso({ tipo: 'erro', texto: extrairMensagemApi(e, 'Ação não aceita.') })
    } finally {
      setOcupado(false)
    }
  }

  function bipar(e: FormEvent) {
    e.preventDefault()
    leitura.ler(codigo, true)
    setCodigo('')
  }

  const status = aberta?.status as StatusConferencia | undefined

  return (
    <div className="mx-auto w-full max-w-3xl space-y-4">
      <RetornoDaLeitura {...leitura} />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-lg font-bold">Conferência da separação</h1>
          <p className="text-sm text-muted-foreground">Confira às cegas a separação feita por outra pessoa antes de liberar o pedido.</p>
        </div>
        <Button asChild variant="outline" size="sm">
          <Link href="/separacao/missao">Minha missão</Link>
        </Button>
      </div>

      {erro ? (
        <p className="text-sm text-destructive" role="alert">
          {erro}
        </p>
      ) : null}
      {aviso ? (
        <p
          role={aviso.tipo === 'erro' ? 'alert' : 'status'}
          className={cn(
            'rounded-lg border-2 px-3 py-2 text-base font-medium',
            aviso.tipo === 'erro' ? 'border-destructive bg-destructive/10' : 'border-emerald-600 bg-emerald-600/10'
          )}
        >
          {aviso.texto}
        </p>
      ) : null}

      {aberta ? (
        <section className="space-y-4 rounded-lg border-2 border-primary bg-card p-4" aria-labelledby="titulo-conferencia">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 id="titulo-conferencia" className="text-lg font-bold">
              Missão nº {aberta.numero} · {aberta.pedidos.map((p) => `pedido nº ${p.numero ?? '—'}`).join(', ')}
            </h2>
            <Button type="button" variant="outline" size="sm" onClick={() => setAberta(null)}>
              Voltar para a lista
            </Button>
          </div>
          <p className="text-sm">
            Situação: <strong>{status ? ROTULO_STATUS_CONFERENCIA[status] : '—'}</strong> · separado por {aberta.separadorNome ?? '—'}
            {aberta.volumes != null ? ` · ${aberta.volumes} volume(s)` : ''}
            {aberta.areaExpedicao ? ` · área ${aberta.areaExpedicao}` : ''}
            {aberta.conferenteNome ? ` · conferente ${aberta.conferenteNome}` : ''}
            {aberta.conferidaPorQuemSeparou ? ` · conferida por quem separou (${aberta.conferidaPorQuemSeparou.motivo})` : ''}
          </p>

          {status === 'pendente' ? (
            <Button type="button" size="lg" disabled={ocupado} onClick={() => void acao('conferencia-iniciar')}>
              Começar a conferir
            </Button>
          ) : null}

          {status === 'em_andamento' ? (
            <form className="grid gap-2 sm:grid-cols-[1fr_8rem_auto] sm:items-start" onSubmit={bipar}>
              <CampoLeitura ref={campo} id="codigo-conferencia" rotulo="Bipe cada produto (ou a caixa fechada)" value={codigo} onChange={(e) => setCodigo(e.target.value)} />
              <div className="space-y-1">
                <label htmlFor="quantidade-conferencia" className="text-sm font-medium">
                  Quantidade
                </label>
                <input
                  id="quantidade-conferencia"
                  name="quantidade-conferencia"
                  inputMode="decimal"
                  autoComplete="off"
                  placeholder="1"
                  className={cn(classesCampo, 'min-h-12 text-base')}
                  value={quantidade}
                  onChange={(e) => setQuantidade(e.target.value)}
                />
              </div>
              <Button type="submit" className="min-h-12 sm:mt-6" disabled={!codigo.trim()}>
                Contar leitura
              </Button>
            </form>
          ) : null}

          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <caption className="sr-only">Produtos da conferência</caption>
              <thead>
                <tr className="border-b border-border text-left">
                  <th className="py-2 pr-2">Produto</th>
                  <th className="py-2 pr-2 text-right">Contado</th>
                  <th className="py-2 pr-2 text-right">Separado</th>
                </tr>
              </thead>
              <tbody>
                {aberta.itens.map((i) => {
                  const diverge = i.separado != null && Math.abs(i.separado - i.contado) > 1e-9
                  return (
                    <tr key={i.produtoId} className="border-b border-border">
                      <td className="py-2 pr-2">
                        {i.produtoNome}
                        <span className="block text-xs text-muted-foreground">SKU {i.produtoSku ?? '—'}</span>
                      </td>
                      <td className="py-2 pr-2 text-right tabular-nums">
                        {formatarQtd(i.contado)} {i.unidade}
                      </td>
                      <td className={cn('py-2 pr-2 text-right tabular-nums', diverge && 'font-semibold text-destructive')}>
                        {i.separado == null ? 'oculto até finalizar' : `${formatarQtd(i.separado)} ${i.unidade}${diverge ? ' — diferente' : ''}`}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>

          {status === 'em_andamento' ? (
            <Button type="button" size="lg" disabled={ocupado || leitura.pendentes > 0} onClick={() => void acao('conferencia-finalizar')}>
              Finalizar conferência
            </Button>
          ) : null}

          {status === 'divergente' ? (
            <div className="space-y-2 rounded-lg border-2 border-destructive bg-destructive/10 p-3">
              <p className="font-semibold" role="status">
                Diferenças:{' '}
                {aberta.divergencias
                  .map((d) => `${d.produtoNome}: separado ${formatarQtd(d.separado)}, conferido ${formatarQtd(d.conferido)}`)
                  .join('; ')}
                .
              </p>
              <p className="text-sm">Reconte tudo de novo, ou peça ao supervisor para liberar com a divergência (Painel da logística).</p>
              <Button type="button" variant="outline" disabled={ocupado} onClick={() => void acao('conferencia-recontar')}>
                Recontar do zero
              </Button>
            </div>
          ) : null}
        </section>
      ) : (
        <section className="space-y-2" aria-labelledby="titulo-lista-conferencias">
          <h2 id="titulo-lista-conferencias" className="font-semibold">
            Aguardando conferência
          </h2>
          {!exigir ? (
            <p className="text-sm text-muted-foreground">
              A conferência está desligada nos parâmetros da logística: o pedido separado fica pronto direto.
            </p>
          ) : null}
          {lista == null ? (
            <p className="text-sm text-muted-foreground">Carregando…</p>
          ) : !lista.length ? (
            <p className="text-sm text-muted-foreground">Nenhuma separação aguardando conferência.</p>
          ) : (
            <ul className="space-y-2">
              {lista.map((c) => (
                <li key={c.id} className="flex flex-wrap items-center justify-between gap-2 rounded-md border-2 border-border px-3 py-2 text-sm">
                  <span>
                    <strong>Missão nº {c.numero}</strong> · {c.pedidos.map((p) => `pedido nº ${p.numero ?? '—'}`).join(', ')} ·{' '}
                    {c.quantidadeItens} produto(s) · separado por {c.separadorNome ?? '—'} às {horaCurta(c.concluidaEm)} ·{' '}
                    {ROTULO_STATUS_CONFERENCIA[c.status as StatusConferencia] ?? c.status}
                  </span>
                  {c.souSeparador && !c.podeConferirSozinho ? (
                    <span className="text-muted-foreground">Você separou: outra pessoa confere.</span>
                  ) : c.souSeparador ? (
                    <span className="flex flex-wrap items-center gap-2">
                      <span className="text-muted-foreground">
                        Você separou, mas é a única pessoa do depósito trabalhando hoje: pode conferir.
                      </span>
                      <Button type="button" size="sm" onClick={() => void abrir(c.id)}>
                        Abrir conferência
                      </Button>
                    </span>
                  ) : (
                    <Button type="button" size="sm" onClick={() => void abrir(c.id)}>
                      Abrir conferência
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </div>
  )
}

export default function PaginaConferenciaSeparacao() {
  return (
    <ProtegerRota chaveDaPagina="separacao">
      <Suspense>
        <ConteudoConferencia />
      </Suspense>
    </ProtegerRota>
  )
}
