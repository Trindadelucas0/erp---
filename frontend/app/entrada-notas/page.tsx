'use client'

import { Suspense, useCallback, useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { useSearchParams } from 'next/navigation'
import { CampoBuscaLista } from '@/components/compartilhado/campo-busca-lista'
import { ProtegerRota } from '@/components/compartilhado/proteger-rota'
import { BuscaAutomaticaNotas } from '@/components/entrada-notas/busca-automatica-notas'
import { SeloCteVinculado } from '@/components/entrada-notas/cte-vinculado'
import { ImportarXmlNota } from '@/components/entrada-notas/importar-xml-nota'
import { DestinosParaConfirmar, FornecedoresNovos } from '@/components/entrada-notas/lotes-de-notas'
import { BadgeStatus } from '@/components/ui/badge-status'
import { Button } from '@/components/ui/button'
import { CardPadrao } from '@/components/ui/card-padrao'
import { classesCampoLista } from '@/components/ui/classes-campo'
import { Label } from '@/components/ui/label'
import { TituloPagina } from '@/components/ui/titulo-pagina'
import { useBuscarNotasFocus } from '@/hooks/use-buscar-notas-focus'
import { buscaListaPareceEmail } from '@/lib/atributos-campo-busca-lista'
import { dataBr, FILAS, filaDaUrl, moeda, rotuloDestino, type FilaDaNota, type LinhaDaFila, type PainelDeNotas } from '@/lib/entrada-notas'
import { extrairMensagemApi } from '@/lib/extrair-mensagem-api'
import { cn } from '@/lib/utils'
import { clienteHttp } from '@/services/api'

const CHAVE_FILTROS = 'entrada-notas:filtros:v3'
const PAGINA = 100

type Filtros = { fila: FilaDaNota; busca: string; dataDe: string; dataAte: string }
const SEM_FILTROS: Filtros = { fila: 'resolver', busca: '', dataDe: '', dataAte: '' }

function filtrosSalvos(): Filtros {
  try {
    const lido = JSON.parse(sessionStorage.getItem(CHAVE_FILTROS) ?? '{}') as Partial<Filtros>
    const texto = (v: unknown) => (typeof v === 'string' && !buscaListaPareceEmail(v) ? v : '')
    return { fila: filaDaUrl(lido.fila ?? null) ?? 'resolver', busca: texto(lido.busca), dataDe: texto(lido.dataDe), dataAte: texto(lido.dataAte) }
  } catch {
    return SEM_FILTROS
  }
}

const isoLocal = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

/** Onde a ação da linha é feita: na janela em lote desta tela ou na aba certa da nota. */
const ABA_DA_ACAO: Record<string, string> = { itens: 'itens', conversao: 'itens', vencimento: 'pagamento', pagamento: 'pagamento' }

/** Larguras da lista: iguais no cabeçalho e nas linhas. Em tela estreita, um campo embaixo do outro. */
const COLUNAS = 'gap-x-3 xl:grid-cols-[5.5rem_minmax(0,2fr)_6.5rem_minmax(0,1.6fr)_7.5rem_12rem]'
/** Nome do campo escrito na linha quando não há cabeçalho; o leitor de tela sempre lê. */
const ROTULO_DA_COLUNA = 'font-normal text-muted-foreground xl:sr-only'

function LinhaDaNota({ nota: n, hoje, aoCadastrar, aoConfirmarDestino }: { nota: LinhaDaFila; hoje: string; aoCadastrar: () => void; aoConfirmarDestino: () => void }) {
  const primeira = n.pendencias[0]?.tipo
  const aba = n.fila === 'resolver' ? ABA_DA_ACAO[primeira ?? ''] : undefined
  const endereco = `/entrada-notas/${n.id}${aba ? `?aba=${aba}` : ''}`
  const rotuloDoBotao = `${n.acao}: NF ${n.numeroNota} de ${n.fornecedorNome}`
  const fechada = n.fila === 'concluidas' || n.fila === 'recusadas'
  return (
    <li className={cn('grid gap-y-2 py-3 text-sm xl:items-center', COLUNAS)}>
      <p>
        <span className={ROTULO_DA_COLUNA}>Nº </span>
        <Link href={`/entrada-notas/${n.id}`} aria-label={`Abrir NF ${n.numeroNota} de ${n.fornecedorNome}`} className="inline-flex min-h-8 items-center break-all font-medium tabular-nums text-foreground underline">
          {n.numeroNota}
        </Link>
      </p>
      <div className="min-w-0">
        <p className="break-words font-medium">
          <span className={ROTULO_DA_COLUNA}>Fornecedor: </span>
          {n.fornecedorNome}
        </p>
        <p className="break-words text-muted-foreground">
          {n.primeiroItem}
          {n.qtdItens > 1 ? ` e mais ${n.qtdItens - 1}` : ''}
        </p>
        {(n.pedidoNumero || (n.destino !== 'revenda' && n.destinoConfirmado)) && (
          <p className="text-muted-foreground">
            {[
              n.pedidoNumero ? `Pedido nº ${n.pedidoNumero}` : '',
              n.pedidoNumero && n.previsaoEntrega && !fechada ? `previsto para ${dataBr(n.previsaoEntrega)}${n.previsaoEntrega < hoje ? ' (atrasado)' : ''}` : '',
              n.destino !== 'revenda' && n.destinoConfirmado ? rotuloDestino(n.destino) : '',
            ]
              .filter(Boolean)
              .join(' · ')}
          </p>
        )}
      </div>
      <p className="tabular-nums">
        <span className={ROTULO_DA_COLUNA}>Data de emissão: </span>
        {dataBr(n.emitidaEm)}
      </p>
      <div className="flex min-w-0 flex-wrap items-center gap-1.5">
        {n.venceAteHoje && <BadgeStatus variante="reprovado">Parcela vencida ou vence hoje</BadgeStatus>}
        {n.pendencias.map((p) => (
          <BadgeStatus key={p.tipo} variante={p.tipo === 'cancelada' ? 'reprovado' : 'pendente'}>
            {p.texto}
          </BadgeStatus>
        ))}
        {n.situacao && <span>{n.situacao}</span>}
        {n.ctes.map((c) => (
          <SeloCteVinculado key={c.id} notaId={n.id} cte={c} />
        ))}
      </div>
      <p className="font-medium tabular-nums xl:text-right">
        <span className={ROTULO_DA_COLUNA}>Valor: </span>
        {moeda(n.valorTotal)}
      </p>
      <div>
        {primeira === 'fornecedor' || primeira === 'destino' ? (
          <Button type="button" size="lg" className="w-full" aria-label={rotuloDoBotao} onClick={primeira === 'fornecedor' ? aoCadastrar : aoConfirmarDestino}>
            {n.acao}
          </Button>
        ) : (
          <Button asChild size="lg" variant={fechada ? 'outline' : 'default'} className="w-full">
            <Link href={endereco} aria-label={rotuloDoBotao}>
              {n.acao}
            </Link>
          </Button>
        )}
      </div>
    </li>
  )
}

/** Aviso do topo com o botão que resolve todas as notas de uma vez. */
function AvisoDeLote({ texto, botao, nome, aoAbrir }: { texto: string; botao: string; nome: string; aoAbrir: () => void }) {
  return (
    <div className="flex flex-col gap-2 rounded-md border border-border bg-card px-3 py-2 text-sm sm:flex-row sm:items-center sm:justify-between">
      <p>{texto}</p>
      <Button type="button" variant="outline" size="lg" name={nome} onClick={aoAbrir}>
        {botao}
      </Button>
    </div>
  )
}

function ParcelasVencendo({ parcelas, hoje }: { parcelas: PainelDeNotas['parcelasVencendo']; hoje: string }) {
  if (!parcelas.length) return null
  const total = parcelas.reduce((s, p) => s + p.valor, 0)
  return (
    <section aria-label="Parcelas vencidas ou vencendo hoje" className="rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm">
      <p role="status">
        <strong>
          {parcelas.length === 1 ? '1 parcela vencida ou que vence hoje' : `${parcelas.length} parcelas vencidas ou que vencem hoje`}, {moeda(total)}.
        </strong>{' '}
        As notas ainda não deram entrada, então estas contas não aparecem em Contas a pagar.
      </p>
      <ul className="mt-1 divide-y divide-border">
        {parcelas.map((p, i) => (
          <li key={i} className="flex flex-wrap items-center justify-between gap-x-4 py-1.5">
            <Link href={`/entrada-notas/${p.notaId}`} className="min-w-0 break-words text-foreground underline">
              NF {p.numeroNota} · {p.fornecedorNome}
            </Link>
            <span>
              {p.vencimento === hoje ? 'vence hoje' : `venceu em ${dataBr(p.vencimento)}`} · <strong>{moeda(p.valor)}</strong>
            </span>
          </li>
        ))}
      </ul>
    </section>
  )
}

function ConteudoEntradaNotas() {
  const daUrl = useSearchParams()
  const [filtros, setFiltros] = useState<Filtros | null>(null)
  const [buscaDigitada, setBuscaDigitada] = useState('')
  const [limite, setLimite] = useState(PAGINA)
  const [painel, setPainel] = useState<PainelDeNotas | null>(null)
  const [carregando, setCarregando] = useState(true)
  const [erro, setErro] = useState('')
  const [mensagem, setMensagem] = useState('')
  const [janela, setJanela] = useState<'importar' | 'fornecedores' | 'destinos' | null>(null)
  const [versaoBusca, setVersaoBusca] = useState(0)
  const { buscar, buscando, andamento } = useBuscarNotasFocus()
  const pedido = useRef(0)

  // O que ficou da última visita; o endereço (?fila= ou o antigo ?painel=) manda na fila.
  useEffect(() => {
    const salvos = filtrosSalvos()
    setFiltros({ ...salvos, fila: filaDaUrl(daUrl.get('fila') ?? daUrl.get('painel')) ?? salvos.fila })
    setBuscaDigitada(salvos.busca)
  }, [daUrl])

  const mudar = useCallback((parte: Partial<Filtros>) => {
    setFiltros((f) => ({ ...(f ?? SEM_FILTROS), ...parte }))
    setLimite(PAGINA)
  }, [])

  useEffect(() => {
    // O navegador às vezes preenche a busca com o e-mail de quem entrou: isso esconderia todas as notas.
    if (buscaListaPareceEmail(buscaDigitada)) return setBuscaDigitada('')
    if (!filtros || filtros.busca === buscaDigitada.trim()) return
    const relogio = setTimeout(() => mudar({ busca: buscaDigitada.trim() }), 300)
    return () => clearTimeout(relogio)
  }, [buscaDigitada, filtros, mudar])

  const carregar = useCallback(async () => {
    if (!filtros) return
    const meu = ++pedido.current
    setCarregando(true)
    try {
      const { data } = await clienteHttp.get<PainelDeNotas>('/entrada-notas/painel', { params: { ...filtros, limite } })
      if (meu !== pedido.current) return
      setPainel(data)
      setErro('')
    } catch (e) {
      if (meu === pedido.current) setErro(extrairMensagemApi(e, 'Não foi possível carregar as notas.'))
    } finally {
      if (meu === pedido.current) setCarregando(false)
    }
  }, [filtros, limite])

  useEffect(() => {
    if (!filtros) return
    sessionStorage.setItem(CHAVE_FILTROS, JSON.stringify(filtros))
    void carregar()
  }, [filtros, carregar])

  // A busca demora: quando termina, vale o filtro que está na tela, não o de quando se clicou.
  const carregarAtual = useRef(carregar)
  useEffect(() => {
    carregarAtual.current = carregar
  }, [carregar])

  async function buscarAgora() {
    setMensagem('')
    setErro('')
    const r = await buscar()
    if (!r) return
    setVersaoBusca((v) => v + 1)
    await carregarAtual.current()
    if (r.mensagem) setMensagem(r.mensagem)
    if (r.erro) setErro(r.erro)
  }

  function loteSalvo(texto: string) {
    setJanela(null)
    setMensagem(texto)
    void carregar()
  }

  const fila = filtros?.fila ?? 'resolver'
  const daFila = FILAS.find((f) => f.id === fila)!
  const filtrando = !!(filtros?.busca || filtros?.dataDe || filtros?.dataAte)
  const notas = painel?.fila === fila ? painel.notas : []
  const fornecedores = painel?.fornecedoresNovos ?? []
  const destinos = painel?.destinosParaConfirmar ?? []

  return (
    <div className="min-w-0 space-y-4">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
        <TituloPagina caminho="Compras > Entrada de Notas" subtitulo="Da chegada da nota do fornecedor até a mercadoria guardada.">
          Entrada de Notas
        </TituloPagina>
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" size="lg" name="importar-xml-abrir" onClick={() => setJanela('importar')}>
            Importar XML
          </Button>
          <Button type="button" size="lg" name="buscar-notas" disabled={buscando} onClick={() => void buscarAgora()}>
            {buscando ? 'Buscando…' : 'Buscar agora'}
          </Button>
        </div>
      </div>

      <BuscaAutomaticaNotas versao={versaoBusca} aoChegarNota={() => void carregar()} />

      {andamento && <p role="status" className="rounded-md bg-muted px-3 py-2 text-sm">{andamento}</p>}
      {mensagem && <p role="status" className="rounded-md border border-primary/40 bg-primary/10 px-3 py-2 text-sm">{mensagem}</p>}
      {erro && <p role="alert" className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">{erro}</p>}

      {painel && <ParcelasVencendo parcelas={painel.parcelasVencendo} hoje={painel.hoje} />}
      {fornecedores.length > 0 && (
        <AvisoDeLote
          texto={fornecedores.length === 1 ? '1 fornecedor das notas ainda não está cadastrado.' : `${fornecedores.length} fornecedores das notas ainda não estão cadastrados.`}
          botao="Cadastrar fornecedores"
          nome="abrir-fornecedores-novos"
          aoAbrir={() => setJanela('fornecedores')}
        />
      )}
      {destinos.length > 0 && (
        <AvisoDeLote
          texto={destinos.length === 1 ? '1 nota não parece mercadoria para revenda.' : `${destinos.length} notas não parecem mercadoria para revenda.`}
          botao="Confirmar destinos"
          nome="abrir-destinos"
          aoAbrir={() => setJanela('destinos')}
        />
      )}

      <nav aria-label="Etapas das notas" className="flex flex-wrap gap-2">
        {FILAS.map((f) => (
          <Button
            key={f.id}
            type="button"
            size="lg"
            name={`fila-${f.id}`}
            variant={fila === f.id ? 'default' : 'outline'}
            aria-pressed={fila === f.id}
            onClick={() => mudar({ fila: f.id })}
          >
            {f.rotulo} ({painel?.contagens[f.id] ?? '…'})
          </Button>
        ))}
      </nav>

      <CardPadrao titulo={daFila.rotulo}>
        <div className="flex min-w-0 flex-wrap items-end gap-3">
          <div className="w-full min-w-0 space-y-1 sm:w-auto sm:min-w-[14rem] sm:flex-1">
            <Label htmlFor="filtro-busca">Pesquisar</Label>
            <CampoBuscaLista
              id="filtro-busca"
              nomeCampo="busca-lista-entrada-notas"
              value={buscaDigitada}
              onChange={(e) => setBuscaDigitada(e.target.value)}
              placeholder="Número, fornecedor, CNPJ, pedido ou item"
            />
          </div>
          <div className="min-w-[8.75rem] flex-1 space-y-1 sm:flex-none">
            <Label htmlFor="filtro-de">Emissão de</Label>
            <input id="filtro-de" name="dataDe" type="date" value={filtros?.dataDe ?? ''} onChange={(e) => mudar({ dataDe: e.target.value })} className={classesCampoLista} />
          </div>
          <div className="min-w-[8.75rem] flex-1 space-y-1 sm:flex-none">
            <Label htmlFor="filtro-ate">Emissão até</Label>
            <input id="filtro-ate" name="dataAte" type="date" value={filtros?.dataAte ?? ''} onChange={(e) => mudar({ dataAte: e.target.value })} className={classesCampoLista} />
          </div>
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              const agora = new Date()
              mudar({ dataDe: isoLocal(new Date(agora.getFullYear(), agora.getMonth(), 1)), dataAte: isoLocal(agora) })
            }}
          >
            Só o mês atual
          </Button>
          {filtrando && (
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                setBuscaDigitada('')
                mudar({ busca: '', dataDe: '', dataAte: '' })
              }}
            >
              Limpar filtros
            </Button>
          )}
        </div>

        {notas.length > 0 && (
          <div aria-hidden className={cn('mt-3 hidden pb-2 text-sm font-medium text-muted-foreground xl:grid xl:items-end', COLUNAS)}>
            <span>Nº</span>
            <span>Fornecedor</span>
            <span>Data de emissão</span>
            <span>Situação</span>
            <span className="text-right">Valor</span>
            <span>Próximo passo</span>
          </div>
        )}
        <ul aria-label={`Notas: ${daFila.rotulo}`} aria-busy={carregando} className="mt-3 divide-y divide-border border-t border-border xl:mt-0">
          {notas.map((n) => (
            <LinhaDaNota key={n.id} nota={n} hoje={painel!.hoje} aoCadastrar={() => setJanela('fornecedores')} aoConfirmarDestino={() => setJanela('destinos')} />
          ))}
        </ul>
        {!notas.length && (
          <p role="status" className="py-6 text-center text-sm text-muted-foreground">
            {carregando ? 'Carregando notas…' : filtrando ? 'Nenhuma nota desta etapa com estes filtros. Os números das etapas mostram onde há notas.' : daFila.vazia}
          </p>
        )}
        {painel && notas.length > 0 && painel.total > notas.length && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3 text-sm">
            <span>
              Mostrando {notas.length} de {painel.total} notas.
            </span>
            {limite < 500 ? (
              <Button type="button" variant="outline" size="lg" disabled={carregando} onClick={() => setLimite((l) => l + PAGINA)}>
                Mostrar mais
              </Button>
            ) : (
              <span>Use a pesquisa ou as datas para ver as outras.</span>
            )}
          </div>
        )}
      </CardPadrao>

      {janela === 'importar' && <ImportarXmlNota aoFechar={() => setJanela(null)} aoImportar={() => void carregar()} />}
      {janela === 'fornecedores' && <FornecedoresNovos fornecedores={fornecedores} aoFechar={() => setJanela(null)} aoSalvar={loteSalvo} />}
      {janela === 'destinos' && <DestinosParaConfirmar notas={destinos} aoFechar={() => setJanela(null)} aoSalvar={loteSalvo} />}
    </div>
  )
}

export default function PaginaEntradaNotas() {
  return (
    <ProtegerRota chaveDaPagina="entrada-notas">
      <Suspense fallback={<p className="text-sm text-muted-foreground">Carregando Entrada de Notas…</p>}>
        <ConteudoEntradaNotas />
      </Suspense>
    </ProtegerRota>
  )
}
