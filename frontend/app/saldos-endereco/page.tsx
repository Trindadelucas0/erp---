'use client'

/**
 * Logística › Estoque e endereços › Onde está: no topo o que espera ação; embaixo a lista de produtos
 * e, ao lado, o produto escolhido com cada lugar e as ações dele. O produto escolhido fica no endereço
 * da página (?produtoId=): no celular, voltar fecha o painel e mostra a lista.
 */
import { Suspense, useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { useSearchParams } from 'next/navigation'
import { LegendaEndereco } from '@/components/compartilhado/legenda-endereco'
import { ProtegerRota } from '@/components/compartilhado/proteger-rota'
import { ModalEtiquetas, type PedidoDeEtiquetas } from '@/components/estoque/modal-etiquetas'
import { MovimentosDeEndereco } from '@/components/estoque/onde-esta/movimentos-de-endereco'
import { PainelProduto } from '@/components/estoque/onde-esta/painel-produto'
import { FaixaParaResolver } from '@/components/estoque/onde-esta/para-resolver'
import { EscolhaEmBotoes, Situacao } from '@/components/estoque/pecas-estoque'
import { Button } from '@/components/ui/button'
import { classesCampo } from '@/components/ui/classes-campo'
import { TituloPagina } from '@/components/ui/titulo-pagina'
import { useLiberacao } from '@/hooks/use-permissao'
import { extrairMensagemApi } from '@/lib/extrair-mensagem-api'
import { formatarQtd } from '@/lib/missoes-separacao'
import { ondePegar, situacaoDoProduto } from '@/lib/saldo-endereco'
import type { FiltroOndeEsta, LinhaSaldoProduto } from '@/lib/servidor/estoque-enderecos'
import { clienteHttp } from '@/services/api'
import { cn } from '@/lib/utils'

const POR_VEZ = 25
type Filtro = 'todos' | FiltroOndeEsta
type Lista = { linhas: LinhaSaldoProduto[]; total: number; contagens: Record<Filtro, number> }
const FILTROS: { valor: Filtro; rotulo: string }[] = [
  { valor: 'todos', rotulo: 'Todos' },
  { valor: 'abaixo', rotulo: 'Abaixo do mínimo' },
  { valor: 'sem-lugar', rotulo: 'Sem lugar' },
  { valor: 'contagem', rotulo: 'Em contagem' },
  { valor: 'sem-controle', rotulo: 'Sem controle por endereço' },
]

function escolherProduto(id: string | null) {
  const url = new URL(window.location.href)
  if (id) url.searchParams.set('produtoId', id)
  else url.searchParams.delete('produtoId')
  window.history.pushState(null, '', url)
}

function ConteudoOndeEsta() {
  const parametros = useSearchParams()
  const escolhido = parametros.get('produtoId')
  const podeGravar = useLiberacao('saldos-endereco', 'edit')
  // Endereços abre esta tela já buscando uma área (?q=A-REC).
  const [busca, setBusca] = useState(parametros.get('q') ?? '')
  const [termo, setTermo] = useState(busca)
  const [filtro, setFiltro] = useState<Filtro>('todos')
  const [limite, setLimite] = useState(POR_VEZ)
  const [lista, setLista] = useState<Lista | null>(null)
  const [erro, setErro] = useState('')
  const [versao, setVersao] = useState(0)
  const [etiquetas, setEtiquetas] = useState<PedidoDeEtiquetas | null>(null)
  /** Busca recém-enviada: se achar um produto só, ele já abre (é o caso de quem bipa). */
  const abrirSeUnico = useRef(false)
  const pedidoAtual = useRef(0)

  const carregar = useCallback(async () => {
    const pedido = ++pedidoAtual.current
    try {
      const { data } = await clienteHttp.get<Lista>('/estoque-enderecos', { params: { q: termo || undefined, filtro: filtro === 'todos' ? undefined : filtro, limite } })
      if (pedido !== pedidoAtual.current) return
      setLista(data)
      setErro('')
      if (abrirSeUnico.current && data.total === 1) escolherProduto(data.linhas[0].produtoId)
      abrirSeUnico.current = false
    } catch (falha) {
      if (pedido === pedidoAtual.current) setErro(extrairMensagemApi(falha, 'Não foi possível carregar os produtos.'))
    }
  }, [termo, filtro, limite])
  useEffect(() => {
    void carregar()
  }, [carregar, versao])

  const mudou = useCallback(() => setVersao((v) => v + 1), [])
  function filtrar(novo: Filtro) {
    setFiltro(novo)
    setLimite(POR_VEZ)
  }
  function buscar(e: FormEvent) {
    e.preventDefault()
    abrirSeUnico.current = busca.trim() !== ''
    setTermo(busca.trim())
    setLimite(POR_VEZ)
    setFiltro('todos')
    setVersao((v) => v + 1)
  }
  /** Atalho da faixa: mostra só aqueles produtos, na lista. */
  function verNaLista(novo: Filtro) {
    setBusca('')
    setTermo('')
    filtrar(novo)
    escolherProduto(null)
    document.getElementById('lista-de-produtos')?.scrollIntoView({ block: 'start' })
  }

  const contagens = lista?.contagens
  const opcoes = FILTROS.filter((f) => f.valor !== 'sem-controle' || filtro === f.valor || (contagens?.['sem-controle'] ?? 0) > 0).map((f) => ({
    valor: f.valor,
    rotulo: contagens ? `${f.rotulo} (${contagens[f.valor]})` : f.rotulo,
  }))

  return (
    <div className="flex w-full flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <TituloPagina>Onde está cada produto</TituloPagina>
        <Button type="button" name="abrir-etiquetas" variant="outline" className="h-11" onClick={() => setEtiquetas({ tipo: 'endereco' })}>
          Imprimir etiquetas
        </Button>
      </div>

      <div className={cn('max-lg:order-last', escolhido && 'max-lg:hidden')}>
        <FaixaParaResolver versao={versao} podeGravar={podeGravar} aoVerSemLugar={() => verNaLista('sem-lugar')} aoVerAbaixo={() => verNaLista('abaixo')} aoMudar={mudou} />
      </div>

      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_22rem] xl:grid-cols-[minmax(0,1fr)_25rem]">
        <section id="lista-de-produtos" aria-label="Produtos" className={cn('min-w-0 scroll-mt-20 space-y-4', escolhido && 'max-lg:hidden')}>
          <form className="flex flex-wrap items-end gap-2" role="search" onSubmit={buscar}>
            <div className="min-w-0 flex-1 basis-64 space-y-1.5 lg:max-w-md">
              <label htmlFor="busca-saldos" className="text-sm font-medium">
                O que você procura?
              </label>
              <input id="busca-saldos" name="busca-saldos" type="search" data-leitura-principal autoComplete="off" className={cn(classesCampo, 'h-11')} placeholder="Nome, SKU, endereço ou código de barras" value={busca} onChange={(e) => setBusca(e.target.value)} />
            </div>
            <Button type="submit" name="buscar" className="h-11 px-5">
              Buscar
            </Button>
            <LegendaEndereco misto texto={busca} aoTrocar={setBusca} />
          </form>
          <EscolhaEmBotoes nome="filtro" rotulo="Mostrar produtos" opcoes={opcoes} valor={filtro} aoMudar={filtrar} />
          {erro ? <p role="alert" className="text-sm text-destructive">{erro}</p> : null}
          {!lista && !erro ? <p className="text-sm text-muted-foreground">Carregando…</p> : null}
          {lista && !lista.linhas.length ? (
            <p className="rounded-lg border border-border bg-card px-4 py-6 text-sm">
              {termo ? `Nada encontrado para “${termo}”. Confira o código ou busque por parte do nome.` : 'Nenhum produto nesta situação.'}
            </p>
          ) : null}
          {lista?.linhas.length ? (
            <>
              <div className="overflow-hidden rounded-lg border border-border bg-card">
                <table className="w-full text-sm">
                  <caption className="sr-only">Produtos e onde pegar cada um. O nome abre os detalhes.</caption>
                  <thead>
                    <tr className="border-b border-border bg-muted text-left text-muted-foreground">
                      <th className="px-3 py-2.5 font-semibold">Produto</th>
                      <th className="px-3 py-2.5 text-right font-semibold">Total</th>
                      <th className="px-3 py-2.5 font-semibold">Onde pegar</th>
                      <th className="px-3 py-2.5 font-semibold">Situação</th>
                    </tr>
                  </thead>
                  <tbody>
                    {lista.linhas.map((l) => (
                      <LinhaProduto key={l.produtoId} linha={l} aberta={l.produtoId === escolhido} />
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="text-sm text-muted-foreground" role="status">
                  Mostrando {lista.linhas.length} de {lista.total} {lista.total === 1 ? 'produto' : 'produtos'}
                </p>
                {lista.total > lista.linhas.length ? (
                  <Button type="button" name="mostrar-mais" variant="outline" className="h-11" onClick={() => setLimite((n) => n + 50)}>
                    Mostrar mais
                  </Button>
                ) : null}
              </div>
            </>
          ) : null}
        </section>

        <aside aria-label={escolhido ? 'Produto escolhido' : 'Últimos movimentos'} className={cn('min-w-0 rounded-lg border border-border bg-card p-4 sm:p-6', !escolhido && 'max-lg:hidden')}>
          {escolhido ? (
            <PainelProduto key={escolhido} produtoId={escolhido} versao={versao} podeGravar={podeGravar} aoMudar={mudou} aoVoltar={() => escolherProduto(null)} aoImprimir={() => setEtiquetas({ tipo: 'produto', produtoId: escolhido })} />
          ) : (
            <div className="space-y-3">
              <p className="text-sm">Escolha um produto na lista para ver cada lugar onde ele está e o que dá para fazer.</p>
              <h2 className="border-t border-border pt-3 font-semibold">Últimos movimentos</h2>
              <MovimentosDeEndereco versao={versao} />
            </div>
          )}
        </aside>
      </div>
      {etiquetas ? <ModalEtiquetas pedido={etiquetas} comProdutos aoFechar={() => setEtiquetas(null)} /> : null}
    </div>
  )
}

function LinhaProduto({ linha: l, aberta }: { linha: LinhaSaldoProduto; aberta: boolean }) {
  const situacao = situacaoDoProduto(l)
  const pegar = ondePegar(l)
  return (
    <tr className={cn('relative border-b border-border last:border-0 hover:bg-muted/60', aberta && 'bg-primary/10 hover:bg-primary/10')}>
      <td className="px-3 py-2.5" data-cartao="titulo">
        {/* O botão cobre a linha inteira: dá para tocar em qualquer parte dela. */}
        <button type="button" aria-expanded={aberta} className="min-h-11 text-left after:absolute after:inset-0 focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-primary/50" onClick={() => escolherProduto(l.produtoId)}>
          <span className="block font-semibold">{l.produtoNome}</span>
          <span className="block text-muted-foreground">{l.sku ?? 'Sem SKU'}</span>
        </button>
      </td>
      <td className="px-3 py-2.5 text-right font-semibold whitespace-nowrap tabular-nums">{formatarQtd(l.estoque)}</td>
      <td className="px-3 py-2.5">
        <span className={cn('block', pegar.endereco && 'font-mono')}>{pegar.endereco ?? '—'}</span>
        <span className="block text-muted-foreground">
          {pegar.outros ? `${pegar.outros} ${pegar.outros === 1 ? 'outro lugar' : 'outros lugares'}` : pegar.endereco ? 'só neste lugar' : 'nenhum lugar com saldo'}
        </span>
      </td>
      <td className="px-3 py-2.5">
        <Situacao tom={situacao.tom}>{situacao.texto}</Situacao>
      </td>
    </tr>
  )
}

export default function PaginaSaldosEndereco() {
  return (
    <ProtegerRota chaveDaPagina="saldos-endereco">
      <Suspense fallback={<p className="text-sm text-muted-foreground">Carregando…</p>}>
        <ConteudoOndeEsta />
      </Suspense>
    </ProtegerRota>
  )
}
