'use client'

/**
 * Compras › Sugestão de compras: analisa as vendas e o estoque e sugere quanto comprar de
 * cada produto, conforme os filtros. Do resultado, gera o pedido de compra em rascunho.
 * Regras do cálculo em lib/sugestao-compras.ts.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { ProtegerRota } from '@/components/compartilhado/proteger-rota'
import { Abas } from '@/components/ui/abas'
import { Button } from '@/components/ui/button'
import { BotaoPrimario } from '@/components/ui/botao-primario'
import { CardPadrao } from '@/components/ui/card-padrao'
import { TituloPagina } from '@/components/ui/titulo-pagina'
import { classesCampo } from '@/components/ui/classes-campo'
import { SelectPadrao } from '@/components/ui/select-padrao'
import { Aviso, Th, mensagemDeErroApi, useColecao } from '@/components/pessoas/comum'
import { usePermissao } from '@/hooks/use-permissao'
import { clienteHttp } from '@/services/api'
import { formatarMoeda } from '@/lib/formatar-moeda'
import { textosContemTodosTermos } from '@/lib/normalizar-busca'
import { cn } from '@/lib/utils'
import {
  FILTROS_PADRAO,
  ORDENACOES_SUGESTAO,
  TIPOS_COM_MAXIMO,
  TIPOS_COM_MINIMO,
  TIPOS_SUGESTAO,
  diasUteisDoMes,
  rotuloMes,
  ultimosMesesFechados,
  validarFiltros,
  type CurvaAbcd,
  type FiltrosSugestao,
  type OrdenacaoSugestao,
  type TipoSugestao,
} from '@/lib/sugestao-compras'

type Produto = { id: string; sku?: string; nomeVenda?: string; marca?: string; ativo?: boolean }
type Fornecedor = { id: string; nome?: string; nomeFantasia?: string; ativo?: boolean }
type RespostaCatalogoProdutos = { produtos: Produto[]; total: number; pagina: number; limite: number }

type Linha = {
  produtoId: string
  sku: string
  nome: string
  marca: string
  unidade: string
  fornecedorId: string | null
  fornecedorNome: string
  codigoOriginal: string
  curva: CurvaAbcd
  vendasPorMes: Record<string, number>
  vendidoMesAtual: number
  mediaMensal: number
  mediaAjustada: number
  demandaDiaria: number
  disponivel: number
  aReceber: number
  estoqueMinimo: number | null
  estoqueMaximo: number | null
  diasEntrega: number
  origemDias: 'produto' | 'fornecedor' | 'tela'
  multiploCompra: number
  necessidade: number
  projetado: number
  alvo: number
  sugestao: number
  coberturaDias: number | null
  ruptura: boolean
  motivo: string
  custo: number
  valorSugestao: number
  grupo: string
}

type Resultado = {
  itens: Linha[]
  meses: string[]
  mesCorrente: string | null
  diasUteis: { doMes: number; corridos: number; restantes: number }
  resumo: { produtos: number; comSugestao: number; valorTotal: number; emRuptura: number; curvaAComSugestao: number }
}

type Aba = 'filtros' | 'resultado'

const qtd = (n: number | null | undefined) => (n == null ? '—' : n.toLocaleString('pt-BR', { maximumFractionDigits: 2 }))
const ROTULO_ORIGEM_DIAS = { produto: 'do produto', fornecedor: 'do fornecedor', tela: 'da tela' } as const
const LIMITE_CATALOGO_PRODUTOS = 50
const DEBOUNCE_CATALOGO_MS = 300

/** Seleção múltipla simples com busca (checkboxes nativos). */
function SelecaoMultipla({
  id,
  rotulo,
  opcoes,
  selecionados,
  aoMudar,
  omitir,
  aoMudarOmitir,
  buscaControlada,
  aoMudarBusca,
  totalOpcoes,
  carregando,
  erro,
  aoCarregarMais,
}: {
  id: string
  rotulo: string
  opcoes: { valor: string; rotulo: string }[]
  selecionados: string[]
  aoMudar: (v: string[]) => void
  omitir?: boolean
  aoMudarOmitir?: (v: boolean) => void
  buscaControlada?: string
  aoMudarBusca?: (v: string) => void
  totalOpcoes?: number
  carregando?: boolean
  erro?: string
  aoCarregarMais?: () => void
}) {
  const [buscaInterna, setBuscaInterna] = useState('')
  const busca = buscaControlada ?? buscaInterna
  const buscaRemota = aoMudarBusca != null
  const termo = busca.trim().toLowerCase()
  const visiveis = buscaRemota
    ? opcoes
    : opcoes.filter((opcao) => !termo || textosContemTodosTermos([opcao.rotulo], termo)).slice(0, 60)
  const total = totalOpcoes ?? opcoes.length
  const podeCarregarMais = aoCarregarMais != null && opcoes.length < total
  const mudarBusca = (valor: string) => {
    if (aoMudarBusca) aoMudarBusca(valor)
    else setBuscaInterna(valor)
  }
  return (
    <fieldset className="space-y-2 rounded-md border border-border p-3">
      <legend className="px-1 text-sm font-medium">{rotulo}</legend>
      <div className="flex flex-wrap items-center gap-3">
        <label htmlFor={`${id}-busca`} className="sr-only">
          Buscar em {rotulo}
        </label>
        <input id={`${id}-busca`} name={`${id}-busca`} type="search" value={busca} onChange={(e) => mudarBusca(e.target.value)} placeholder="Buscar…" className={cn(classesCampo, 'max-w-xs')} />
        {aoMudarOmitir && (
          <label htmlFor={`${id}-omitir`} className="flex items-center gap-2 text-sm">
            <input id={`${id}-omitir`} name={`${id}-omitir`} type="checkbox" className="size-4" checked={!!omitir} onChange={(e) => aoMudarOmitir(e.target.checked)} />
            Omitir os marcados (analisar todos menos eles)
          </label>
        )}
        {selecionados.length > 0 && (
          <Button type="button" variant="outline" size="sm" onClick={() => aoMudar([])}>
            Limpar ({selecionados.length})
          </Button>
        )}
      </div>
      <div className="grid max-h-40 gap-1 overflow-y-auto sm:grid-cols-2">
        {visiveis.map((o) => (
          <label key={o.valor} htmlFor={`${id}-${o.valor}`} className="flex items-center gap-2 text-sm">
            <input
              id={`${id}-${o.valor}`}
              name={`${id}-${o.valor}`}
              type="checkbox"
              className="size-4"
              checked={selecionados.includes(o.valor)}
              onChange={(e) => aoMudar(e.target.checked ? [...selecionados, o.valor] : selecionados.filter((v) => v !== o.valor))}
            />
            {o.rotulo}
          </label>
        ))}
        {!carregando && !visiveis.length && <p className="text-sm text-muted-foreground">Nada encontrado.</p>}
      </div>
      {erro && <p className="text-sm text-destructive">{erro}</p>}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-muted-foreground">
          {selecionados.length ? `${selecionados.length} marcado(s).` : 'Nenhum marcado = todos.'}
          {buscaRemota ? ` Mostrando ${opcoes.length} de ${total}.` : ''}
        </p>
        {podeCarregarMais && (
          <Button type="button" variant="outline" size="sm" onClick={aoCarregarMais} disabled={carregando}>
            {carregando ? 'Carregando...' : 'Carregar mais produtos'}
          </Button>
        )}
      </div>
      {carregando && !podeCarregarMais && <p className="text-xs text-muted-foreground">Carregando produtos...</p>}
    </fieldset>
  )
}

function CampoNumero({ id, rotulo, valor, aoMudar, ajuda }: { id: string; rotulo: string; valor: number; aoMudar: (v: number) => void; ajuda?: string }) {
  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="text-sm font-medium">
        {rotulo}
      </label>
      <input id={id} name={id} type="number" inputMode="numeric" value={Number.isFinite(valor) ? valor : ''} onChange={(e) => aoMudar(Number(e.target.value))} className={classesCampo} />
      {ajuda && <p className="text-xs text-muted-foreground">{ajuda}</p>}
    </div>
  )
}

function Conteudo() {
  const marcas = useColecao<string>('/sugestao-compras/marcas', 'marcas')
  const fornecedores = useColecao<Fornecedor>('/fornecedores', 'fornecedores')
  const empresas = useColecao<{ id: string; name?: string; active?: boolean }>('/companies', 'empresas')
  const podeGerarPedido = usePermissao('compras:create')
  const [aba, setAba] = useState<Aba>('filtros')
  const [filtros, setFiltros] = useState<FiltrosSugestao>(FILTROS_PADRAO)
  const [erro, setErro] = useState('')
  const [calculando, setCalculando] = useState(false)
  const [resultado, setResultado] = useState<Resultado | null>(null)
  const [quantidades, setQuantidades] = useState<Record<string, string>>({})
  const [marcados, setMarcados] = useState<string[]>([])
  const [fornecedorPedido, setFornecedorPedido] = useState('')
  const [gerando, setGerando] = useState(false)
  const [pedidoGerado, setPedidoGerado] = useState<{ id: string; numero: number; itens: number; total: number; fornecedor: string } | null>(null)
  const [erroPedido, setErroPedido] = useState('')
  // Saldo do limite de compras do mês (Configurações › Compras).
  const [limiteMes, setLimiteMes] = useState<{ limite: number | null; comprometido: number; saldo: number | null } | null>(null)
  const [buscaProdutos, setBuscaProdutos] = useState('')
  const [produtosCatalogo, setProdutosCatalogo] = useState<Produto[]>([])
  const [totalProdutos, setTotalProdutos] = useState(0)
  const [paginaProdutos, setPaginaProdutos] = useState(0)
  const [carregandoProdutos, setCarregandoProdutos] = useState(true)
  const [erroProdutos, setErroProdutos] = useState('')
  const requisicaoCatalogoRef = useRef(0)

  const carregarProdutos = useCallback(async (pagina: number, anexar: boolean) => {
    const requisicaoId = ++requisicaoCatalogoRef.current
    setCarregandoProdutos(true)
    setErroProdutos('')
    try {
      const { data } = await clienteHttp.get<RespostaCatalogoProdutos>('/sugestao-compras/produtos', {
        params: { q: buscaProdutos.trim() || undefined, pagina, limite: LIMITE_CATALOGO_PRODUTOS },
      })
      if (requisicaoId !== requisicaoCatalogoRef.current) return
      setProdutosCatalogo((atuais) => {
        if (!anexar) return data.produtos
        const unicos = new Map(atuais.map((produto) => [produto.id, produto]))
        for (const produto of data.produtos) unicos.set(produto.id, produto)
        return [...unicos.values()]
      })
      setTotalProdutos(data.total)
      setPaginaProdutos(data.pagina)
    } catch (falha) {
      if (requisicaoId !== requisicaoCatalogoRef.current) return
      if (!anexar) {
        setProdutosCatalogo([])
        setTotalProdutos(0)
        setPaginaProdutos(0)
      }
      setErroProdutos(mensagemDeErroApi(falha, 'Não foi possível carregar os produtos.'))
    } finally {
      if (requisicaoId === requisicaoCatalogoRef.current) setCarregandoProdutos(false)
    }
  }, [buscaProdutos])

  useEffect(() => {
    requisicaoCatalogoRef.current += 1
    setCarregandoProdutos(true)
    const timer = window.setTimeout(() => void carregarProdutos(1, false), buscaProdutos ? DEBOUNCE_CATALOGO_MS : 0)
    return () => window.clearTimeout(timer)
  }, [buscaProdutos, carregarProdutos])

  useEffect(() => {
    clienteHttp
      .get<{ geral: { limite: number | null; comprometido: number; saldo: number | null } }>('/configuracoes-compras/acompanhamento')
      .then(({ data }) => setLimiteMes(data.geral))
      .catch(() => setLimiteMes(null))
  }, [pedidoGerado])

  const hoje = useMemo(() => new Date(), [])
  const dias = useMemo(() => diasUteisDoMes(hoje), [hoje])
  const ultimos12 = useMemo(() => ultimosMesesFechados(hoje, 12), [hoje])
  const mudar = (parcial: Partial<FiltrosSugestao>) => setFiltros((f) => ({ ...f, ...parcial }))

  const opcoesProdutos = useMemo(
    () => produtosCatalogo.map((p) => ({ valor: p.id, rotulo: `${p.sku ?? ''} · ${p.nomeVenda ?? ''}${p.ativo === false ? ' (inativo)' : ''}` })),
    [produtosCatalogo]
  )
  const opcoesMarcas = useMemo(
    () => marcas.itens.map((marca) => ({ valor: marca, rotulo: marca })),
    [marcas.itens]
  )
  const opcoesFornecedores = useMemo(
    () => fornecedores.itens.filter((f) => f.ativo !== false).map((f) => ({ valor: f.id, rotulo: f.nomeFantasia || f.nome || '' })).sort((a, b) => a.rotulo.localeCompare(b.rotulo, 'pt-BR')),
    [fornecedores.itens]
  )

  const avisoTipo =
    TIPOS_COM_MINIMO.has(filtros.tipoSugestao) || TIPOS_COM_MAXIMO.has(filtros.tipoSugestao)
      ? 'Este tipo usa o estoque mínimo/máximo do cadastro do produto (aba Compras). Produto sem esses valores fica sem sugestão.'
      : ''

  async function calcular() {
    const problema = validarFiltros(filtros)
    if (problema) return setErro(problema)
    setCalculando(true)
    setErro('')
    setPedidoGerado(null)
    try {
      const { data } = await clienteHttp.post<Resultado>('/sugestao-compras/calcular', { filtros })
      setResultado(data)
      setQuantidades(Object.fromEntries(data.itens.map((i) => [i.produtoId, i.sugestao > 0 ? String(i.sugestao) : ''])))
      setMarcados(data.itens.filter((i) => i.sugestao > 0).map((i) => i.produtoId))
      setFornecedorPedido(filtros.fornecedorPedidoId)
      setAba('resultado')
    } catch (falha) {
      setErro(mensagemDeErroApi(falha, 'Não foi possível calcular a sugestão.'))
    } finally {
      setCalculando(false)
    }
  }

  const itens = resultado?.itens ?? []
  const grupos = useMemo(() => {
    const mapa = new Map<string, Linha[]>()
    for (const i of itens) mapa.set(i.grupo, [...(mapa.get(i.grupo) ?? []), i])
    return [...mapa.entries()]
  }, [itens])
  const qtdDe = (id: string) => Number(String(quantidades[id] ?? '').replace(',', '.')) || 0
  const selecionadosComQtd = itens.filter((i) => marcados.includes(i.produtoId) && qtdDe(i.produtoId) > 0)
  const totalSelecionado = selecionadosComQtd.reduce((s, i) => s + qtdDe(i.produtoId) * i.custo, 0)
  const deOutroFornecedor = fornecedorPedido ? selecionadosComQtd.filter((i) => i.fornecedorId && i.fornecedorId !== fornecedorPedido) : []

  async function gerarPedido() {
    if (!fornecedorPedido) return setErroPedido('Escolha o fornecedor do pedido.')
    if (!selecionadosComQtd.length) return setErroPedido('Marque pelo menos um item com quantidade.')
    setGerando(true)
    setErroPedido('')
    try {
      const { data } = await clienteHttp.post<{ pedido: { id: string; numero: number; itens: number; total: number; fornecedor: string } }>('/sugestao-compras/pedido', {
        fornecedorId: fornecedorPedido,
        itens: selecionadosComQtd.map((i) => ({ produtoId: i.produtoId, quantidade: qtdDe(i.produtoId) })),
      })
      setPedidoGerado(data.pedido)
    } catch (falha) {
      setErroPedido(mensagemDeErroApi(falha, 'Não foi possível gerar o pedido de compra.'))
    } finally {
      setGerando(false)
    }
  }

  function exportarCsv() {
    if (!resultado) return
    const meses = resultado.meses
    const cabecalho = ['SKU', 'Código original', 'Produto', 'Marca', 'Fornecedor', 'Curva', ...meses.map(rotuloMes), 'Média/mês', 'Disponível', 'A receber', 'Mínimo', 'Máximo', 'Prazo (dias)', 'Cobertura (dias)', 'Sugerido', 'Comprar', 'Custo', 'Valor']
    const linhas = itens.map((i) => [
      i.sku, i.codigoOriginal, i.nome, i.marca, i.fornecedorNome, i.curva, ...meses.map((m) => i.vendasPorMes[m] ?? 0), i.mediaMensal, i.disponivel, i.aReceber,
      i.estoqueMinimo ?? '', i.estoqueMaximo ?? '', i.diasEntrega, i.coberturaDias ?? '', i.sugestao, qtdDe(i.produtoId), i.custo, Math.round(qtdDe(i.produtoId) * i.custo * 100) / 100,
    ])
    const csv = [cabecalho, ...linhas].map((l) => l.map((c) => `"${String(c).replace(/"/g, '""').replace('.', ',')}"`).join(';')).join('\r\n')
    const url = URL.createObjectURL(new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' }))
    const a = document.createElement('a')
    a.href = url
    a.download = `sugestao-compras-${new Date().toISOString().slice(0, 10)}.csv`
    a.click()
    URL.revokeObjectURL(url)
  }

  const empresaAtiva = empresas.itens.find((e) => e.active !== false)

  return (
    <div className="min-w-0 space-y-4">
      <TituloPagina caminho="Compras > Sugestão de compras">Sugestão de compras</TituloPagina>
      <Abas
        abaAtiva={aba}
        aoMudar={(id) => setAba(id as Aba)}
        abas={[
          { id: 'filtros', rotulo: 'Filtros' },
          { id: 'resultado', rotulo: resultado ? `Resultado (${resultado.resumo.comSugestao} com sugestão)` : 'Resultado' },
        ]}
      />
      {erro && <Aviso tipo="erro">{erro}</Aviso>}

      {aba === 'filtros' && (
        <div className="space-y-4">
          <CardPadrao titulo="Período e prazos" descricao="Dias úteis = segunda a sexta (feriados não entram).">
            <div className="space-y-4">
              <dl className="grid gap-3 sm:grid-cols-3">
                {[
                  ['Dias úteis do mês atual', dias.doMes],
                  ['Dias úteis corridos', dias.corridos],
                  ['Dias úteis restantes', dias.restantes],
                ].map(([rotulo, valor]) => (
                  <div key={String(rotulo)} className="rounded-md border border-border bg-muted/30 px-3 py-2">
                    <dt className="text-xs text-muted-foreground">{rotulo}</dt>
                    <dd className="text-lg font-semibold tabular-nums">{valor}</dd>
                  </div>
                ))}
              </dl>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <CampoNumero id="dias-entrega-fornecedor" rotulo="Dias de entrega do fornecedor" valor={filtros.diasEntregaFornecedor} aoMudar={(v) => mudar({ diasEntregaFornecedor: v })} ajuda="Quanto o fornecedor leva para entregar." />
                <CampoNumero id="dias-seguranca" rotulo="Dias de segurança" valor={filtros.diasSeguranca} aoMudar={(v) => mudar({ diasSeguranca: v })} ajuda="Folga para atraso ou pico de venda." />
                <CampoNumero id="dias-ciclo-compra" rotulo="Dias do ciclo de compra" valor={filtros.diasCicloCompra} aoMudar={(v) => mudar({ diasCicloCompra: v })} ajuda="De quanto em quanto tempo você compra." />
                <CampoNumero id="percentual-crescimento" rotulo="% de crescimento" valor={filtros.percentualCrescimento} aoMudar={(v) => mudar({ percentualCrescimento: v })} ajuda="Ajusta a média (ex.: 10 = +10%)." />
              </div>
              <label htmlFor="usar-dias-cadastro" className="flex items-start gap-2 text-sm">
                <input id="usar-dias-cadastro" name="usar-dias-cadastro" type="checkbox" className="mt-0.5 size-4" checked={filtros.usarDiasDoCadastro} onChange={(e) => mudar({ usarDiasDoCadastro: e.target.checked })} />
                Usar o prazo de reposição do cadastro do produto ou do fornecedor; sem cadastro, usar os dias de entrega da tela (nessa ordem)
              </label>
            </div>
          </CardPadrao>

          <CardPadrao titulo="Como sugerir">
            <div className="grid gap-3 lg:grid-cols-2">
              <div className="space-y-1.5">
                <SelectPadrao id="tipo-sugestao" rotulo="Tipo de sugestão de compra baseada" valor={filtros.tipoSugestao} aoMudar={(valor) => mudar({ tipoSugestao: valor as TipoSugestao })} opcoes={TIPOS_SUGESTAO.map((t) => ({ value: t.valor, label: t.rotulo }))} />
                {avisoTipo && <p className="text-xs text-amber-700">{avisoTipo}</p>}
              </div>
              <div className="space-y-1.5">
                <SelectPadrao id="fornecedor-pedido" rotulo="Fornecedor para gerar pedido de compra (não é filtro)" valor={filtros.fornecedorPedidoId} aoMudar={(valor) => mudar({ fornecedorPedidoId: valor })} placeholder="Escolher depois" opcoes={opcoesFornecedores.map((f) => ({ value: f.valor, label: f.rotulo }))} />
              </div>
              <div className="space-y-1.5">
                <SelectPadrao id="agrupador" rotulo="Agrupador do resultado" valor={filtros.agrupador} aoMudar={(valor) => mudar({ agrupador: valor as FiltrosSugestao['agrupador'] })} opcoes={[{ value: 'nenhum', label: 'Nenhum' }, { value: 'marca', label: 'Marca' }, { value: 'fornecedor', label: 'Fornecedor principal' }]} />
              </div>
              <div className="space-y-1.5">
                <SelectPadrao id="ordenacao" rotulo="Ordenação" valor={filtros.ordenacao} aoMudar={(valor) => mudar({ ordenacao: valor as OrdenacaoSugestao })} opcoes={ORDENACOES_SUGESTAO.map((o) => ({ value: o.valor, label: o.rotulo }))} />
                <p className="text-xs text-muted-foreground">Dentro de cada grupo do agrupador. Curva D = não vendeu no período.</p>
              </div>
              <div className="space-y-1.5">
                <p className="text-sm font-medium">Empresa</p>
                <p className="rounded-md border border-border bg-muted/30 px-3 py-2 text-sm">
                  {empresaAtiva?.name ?? '—'}
                  <span className="block text-xs text-muted-foreground">O estoque hoje é um só para todas as empresas.</span>
                </p>
              </div>
            </div>
          </CardPadrao>

          <CardPadrao titulo="Meses analisados (quantidade vendida)">
            <div className="grid gap-4 lg:grid-cols-2">
              <fieldset className="space-y-2">
                <legend className="text-sm font-medium">Tipo de seleção de meses</legend>
                <label htmlFor="meses-sequenciais" className="flex items-center gap-2 text-sm">
                  <input id="meses-sequenciais" name="selecao-meses" type="radio" className="size-4" checked={filtros.selecaoMeses === 'sequenciais'} onChange={() => mudar({ selecaoMeses: 'sequenciais' })} />
                  Meses sequenciais (os últimos meses)
                </label>
                <label htmlFor="meses-manuais" className="flex items-center gap-2 text-sm">
                  <input id="meses-manuais" name="selecao-meses" type="radio" className="size-4" checked={filtros.selecaoMeses === 'manuais'} onChange={() => mudar({ selecaoMeses: 'manuais' })} />
                  Meses manuais (para sazonalidade: ex. o mesmo período do ano passado)
                </label>
              </fieldset>
              {filtros.selecaoMeses === 'sequenciais' ? (
                <div className="max-w-[14rem]">
                  <CampoNumero
                    id="meses-fechados"
                    rotulo="Meses fechados para a média"
                    valor={filtros.quantidadeMeses}
                    aoMudar={(v) => mudar({ quantidadeMeses: v })}
                    ajuda="O mês atual não entra na média."
                  />
                </div>
              ) : (
                <fieldset className="space-y-2">
                  <legend className="text-sm font-medium">Escolha os meses</legend>
                  <div className="grid grid-cols-2 gap-1 sm:grid-cols-3">
                    {ultimos12.map((m) => (
                      <label key={m} htmlFor={`mes-${m}`} className="flex items-center gap-2 text-sm">
                        <input
                          id={`mes-${m}`}
                          name={`mes-${m}`}
                          type="checkbox"
                          className="size-4"
                          checked={filtros.mesesManuais.includes(m)}
                          onChange={(e) => mudar({ mesesManuais: e.target.checked ? [...filtros.mesesManuais, m] : filtros.mesesManuais.filter((x) => x !== m) })}
                        />
                        {rotuloMes(m)}
                      </label>
                    ))}
                  </div>
                </fieldset>
              )}
            </div>
          </CardPadrao>

          <CardPadrao titulo="Filtros de produtos">
            <div className="space-y-4">
              <div className="grid gap-2 sm:grid-cols-2">
                {(
                  [
                    ['somenteComSugestao', 'Somente itens com sugestão'],
                    ['somenteAtivos', 'Somente produtos ativos'],
                    ['somenteComVendas', 'Somente produtos com vendas no período analisado'],
                    ['somenteComMinimo', 'Somente produtos com estoque mínimo definido'],
                  ] as const
                ).map(([campo, rotulo]) => (
                  <label key={campo} htmlFor={`filtro-${campo}`} className="flex items-center gap-2 text-sm">
                    <input id={`filtro-${campo}`} name={campo} type="checkbox" className="size-4" checked={filtros[campo]} onChange={(e) => mudar({ [campo]: e.target.checked })} />
                    {rotulo}
                  </label>
                ))}
              </div>
              <SelecaoMultipla
                id="filtro-produto"
                rotulo="Produto"
                opcoes={opcoesProdutos}
                selecionados={filtros.produtoIds}
                aoMudar={(v) => mudar({ produtoIds: v })}
                omitir={filtros.omitirProdutos}
                aoMudarOmitir={(v) => mudar({ omitirProdutos: v })}
                buscaControlada={buscaProdutos}
                aoMudarBusca={setBuscaProdutos}
                totalOpcoes={totalProdutos}
                carregando={carregandoProdutos}
                erro={erroProdutos}
                aoCarregarMais={() => void carregarProdutos(paginaProdutos + 1, true)}
              />
              <SelecaoMultipla id="filtro-marca" rotulo="Marca" opcoes={opcoesMarcas} selecionados={filtros.marcas} aoMudar={(v) => mudar({ marcas: v })} omitir={filtros.omitirMarcas} aoMudarOmitir={(v) => mudar({ omitirMarcas: v })} />            </div>
          </CardPadrao>

          <div className="flex flex-wrap justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setFiltros(FILTROS_PADRAO)} disabled={calculando}>
              Restaurar filtros padrão
            </Button>
            <BotaoPrimario type="button" onClick={() => void calcular()} disabled={calculando}>
              {calculando ? 'Calculando...' : 'Calcular sugestão'}
            </BotaoPrimario>
          </div>
        </div>
      )}

      {aba === 'resultado' && !resultado && <Aviso>Preencha os filtros e clique em “Calcular sugestão”.</Aviso>}

      {aba === 'resultado' && resultado && (
        <div className="space-y-4">
          <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            {[
              ['Produtos no resultado', String(resultado.resumo.produtos)],
              ['Com sugestão de compra', String(resultado.resumo.comSugestao)],
              ['Valor sugerido (custo)', formatarMoeda(resultado.resumo.valorTotal)],
              ['Em ruptura (sem estoque e com venda)', String(resultado.resumo.emRuptura)],
              ['Curva A com sugestão', String(resultado.resumo.curvaAComSugestao)],
            ].map(([rotulo, valor]) => (
              <div key={rotulo} className="rounded-md border border-border bg-card px-3 py-2">
                <dt className="text-xs text-muted-foreground">{rotulo}</dt>
                <dd className="text-lg font-semibold tabular-nums">{valor}</dd>
              </div>
            ))}
          </dl>
          <p className="text-xs text-muted-foreground">
            Média de {resultado.meses.map(rotuloMes).join(', ')}
            {resultado.mesCorrente ? ` + ${rotuloMes(resultado.mesCorrente)} projetado` : ''} · {resultado.diasUteis.doMes} dias úteis no mês ·
            Sugerido = (média diária × (prazo + segurança + ciclo), ou mínimo/máximo conforme o tipo) − (disponível + a receber), arredondado no múltiplo de compra.
          </p>

          <CardPadrao
            titulo="Itens"
            acoes={
              <Button type="button" variant="outline" size="sm" onClick={exportarCsv} disabled={!itens.length}>
                Exportar planilha (CSV)
              </Button>
            }
          >
            <div className="overflow-x-auto rounded-md border border-border">
              <table className="w-full min-w-[1200px] text-sm">
                <caption className="sr-only">Sugestão de compras por produto</caption>
                <thead>
                  <tr className="border-b border-border bg-muted/50">
                    <Th className="w-10">
                      <label htmlFor="marcar-todos-sugestao" className="sr-only">
                        Marcar todos com sugestão
                      </label>
                      <input
                        id="marcar-todos-sugestao"
                        name="marcar-todos-sugestao"
                        type="checkbox"
                        className="size-4"
                        checked={itens.length > 0 && itens.filter((i) => qtdDe(i.produtoId) > 0).every((i) => marcados.includes(i.produtoId))}
                        onChange={(e) => setMarcados(e.target.checked ? itens.filter((i) => qtdDe(i.produtoId) > 0).map((i) => i.produtoId) : [])}
                      />
                    </Th>
                    <Th>Produto</Th>
                    <Th>Curva</Th>
                    {resultado.meses.map((m) => (
                      <Th key={m} className="text-right">
                        {rotuloMes(m)}
                      </Th>
                    ))}
                    <Th className="text-right">Média/mês</Th>
                    <Th className="text-right">Disponível</Th>
                    <Th className="text-right">A receber</Th>
                    <Th className="text-right">Mín / Máx</Th>
                    <Th className="text-right">Prazo</Th>
                    <Th className="text-right">Cobertura</Th>
                    <Th className="text-right">Sugerido</Th>
                    <Th>Comprar</Th>
                    <Th className="text-right">Valor</Th>
                  </tr>
                </thead>
                <tbody>
                  {!itens.length && (
                    <tr>
                      <td colSpan={14 + resultado.meses.length} className="px-4 py-8 text-center text-muted-foreground">
                        Nenhum produto com estes filtros. Desmarque “Somente itens com sugestão” para ver todos.
                      </td>
                    </tr>
                  )}
                  {grupos.map(([grupo, linhas]) => (
                    <GrupoLinhas
                      key={grupo || 'todos'}
                      grupo={grupo}
                      linhas={linhas}
                      meses={resultado.meses}
                      marcados={marcados}
                      setMarcados={setMarcados}
                      quantidades={quantidades}
                      setQuantidades={setQuantidades}
                      qtdDe={qtdDe}
                    />
                  ))}
                </tbody>
              </table>
            </div>
          </CardPadrao>

          <CardPadrao titulo="Gerar pedido de compra" descricao="Cria o pedido em rascunho com os itens marcados e as quantidades da coluna “Comprar”. Revise e envie em Compras › Pedidos de compra.">
            <div className="space-y-3">
              {pedidoGerado && (
                <Aviso tipo="sucesso">
                  Pedido de compra nº {pedidoGerado.numero} criado em rascunho para {pedidoGerado.fornecedor}: {pedidoGerado.itens} item(ns), {formatarMoeda(pedidoGerado.total)}.{' '}
                  <Link href={`/pedidos-compra/${pedidoGerado.id}`} className="font-medium underline">
                    Abrir o pedido
                  </Link>
                </Aviso>
              )}
              {erroPedido && <Aviso tipo="erro">{erroPedido}</Aviso>}
              <div className="flex flex-wrap items-end gap-3">
                <div className="min-w-[16rem] space-y-1.5">
                  <SelectPadrao id="fornecedor-do-pedido" rotulo="Fornecedor do pedido" valor={fornecedorPedido} aoMudar={setFornecedorPedido} placeholder="Escolha…" opcoes={opcoesFornecedores.map((f) => ({ value: f.valor, label: f.rotulo }))} />
                </div>
                <p className="text-sm">
                  {selecionadosComQtd.length} item(ns) marcado(s) · <strong>{formatarMoeda(totalSelecionado)}</strong>
                </p>
                <BotaoPrimario type="button" onClick={() => void gerarPedido()} disabled={gerando || !podeGerarPedido}>
                  {gerando ? 'Gerando...' : 'Gerar pedido de compra'}
                </BotaoPrimario>
              </div>
              {!podeGerarPedido && <p className="text-sm text-destructive">Sem permissão para criar pedido de compra (Compras: criar).</p>}
              {limiteMes && limiteMes.limite != null && (
                <p className={cn('text-sm', totalSelecionado > (limiteMes.saldo ?? 0) ? 'font-semibold text-destructive' : 'text-muted-foreground')}>
                  Limite de compras do mês: {formatarMoeda(limiteMes.limite)} · já comprometido {formatarMoeda(limiteMes.comprometido)} · saldo{' '}
                  {formatarMoeda(limiteMes.saldo ?? 0)}
                  {totalSelecionado > (limiteMes.saldo ?? 0)
                    ? ` — a seleção (${formatarMoeda(totalSelecionado)}) passa do saldo; a aprovação do pedido vai conferir.`
                    : ''}
                </p>
              )}
              {deOutroFornecedor.length > 0 && (
                <p className="text-sm text-amber-700">
                  Atenção: {deOutroFornecedor.length} item(ns) marcado(s) têm outro fornecedor principal no cadastro ({deOutroFornecedor.map((i) => i.nome).slice(0, 3).join(', ')}
                  {deOutroFornecedor.length > 3 ? '…' : ''}). Use o agrupador “Fornecedor principal” para separar os pedidos.
                </p>
              )}
            </div>
          </CardPadrao>
        </div>
      )}
    </div>
  )
}

function GrupoLinhas({
  grupo,
  linhas,
  meses,
  marcados,
  setMarcados,
  quantidades,
  setQuantidades,
  qtdDe,
}: {
  grupo: string
  linhas: Linha[]
  meses: string[]
  marcados: string[]
  setMarcados: (f: (v: string[]) => string[]) => void
  quantidades: Record<string, string>
  setQuantidades: (f: (v: Record<string, string>) => Record<string, string>) => void
  qtdDe: (id: string) => number
}) {
  const subtotal = linhas.reduce((s, i) => s + qtdDe(i.produtoId) * i.custo, 0)
  const colunas = 14 + meses.length
  return (
    <>
      {grupo && (
        <tr className="border-b border-border bg-muted/30">
          <td colSpan={colunas} className="px-2 py-1.5 text-sm font-semibold">
            {grupo} <span className="font-normal text-muted-foreground">· {linhas.length} produto(s) · {formatarMoeda(subtotal)}</span>
          </td>
        </tr>
      )}
      {linhas.map((i) => (
        <tr key={i.produtoId} className={cn('border-b border-border align-top last:border-0', i.ruptura && 'bg-destructive/5')}>
          <td className="px-2 py-2">
            <label htmlFor={`marcar-${i.produtoId}`} className="sr-only">
              Marcar {i.nome}
            </label>
            <input
              id={`marcar-${i.produtoId}`}
              name={`marcar-${i.sku}`}
              type="checkbox"
              className="size-4"
              checked={marcados.includes(i.produtoId)}
              onChange={(e) => setMarcados((atual) => (e.target.checked ? [...atual, i.produtoId] : atual.filter((x) => x !== i.produtoId)))}
            />
          </td>
          <td className="px-2 py-2">
            <span className="font-medium">{i.nome}</span>
            <span className="block text-xs text-muted-foreground">
              {i.sku} · {i.marca || 'sem marca'} · {i.fornecedorNome || 'sem fornecedor'}
              {i.codigoOriginal ? ` · cód. original ${i.codigoOriginal}` : ''}
            </span>
            {i.ruptura && <span className="block text-xs font-semibold text-destructive">RUPTURA: sem estoque disponível</span>}
            <span className="block text-xs text-muted-foreground">{i.motivo}</span>
          </td>
          <td className="px-2 py-2 font-semibold">{i.curva}</td>
          {meses.map((m) => (
            <td key={m} className="px-2 py-2 text-right tabular-nums">
              {qtd(i.vendasPorMes[m] ?? 0)}
            </td>
          ))}
          <td className="px-2 py-2 text-right tabular-nums">
            {qtd(i.mediaMensal)}
            {i.mediaAjustada !== i.mediaMensal && <span className="block text-xs text-muted-foreground">ajust. {qtd(i.mediaAjustada)}</span>}
          </td>
          <td className={cn('px-2 py-2 text-right tabular-nums', i.disponivel <= 0 && 'font-semibold text-destructive')}>{qtd(i.disponivel)}</td>
          <td className="px-2 py-2 text-right tabular-nums">{qtd(i.aReceber)}</td>
          <td className="px-2 py-2 text-right tabular-nums">
            {qtd(i.estoqueMinimo)} / {qtd(i.estoqueMaximo)}
          </td>
          <td className="px-2 py-2 text-right tabular-nums">
            {i.diasEntrega}d<span className="block text-xs text-muted-foreground">{ROTULO_ORIGEM_DIAS[i.origemDias]}</span>
          </td>
          <td className="px-2 py-2 text-right tabular-nums">{i.coberturaDias == null ? '—' : `${i.coberturaDias} d`}</td>
          <td className="px-2 py-2 text-right font-semibold tabular-nums">
            {qtd(i.sugestao)} {i.unidade}
            {i.multiploCompra > 1 && <span className="block text-xs font-normal text-muted-foreground">múltiplo {i.multiploCompra}</span>}
          </td>
          <td className="px-2 py-2">
            <label htmlFor={`comprar-${i.produtoId}`} className="sr-only">
              Quantidade a comprar de {i.nome}
            </label>
            <input
              id={`comprar-${i.produtoId}`}
              name={`comprar-${i.sku}`}
              inputMode="decimal"
              value={quantidades[i.produtoId] ?? ''}
              onChange={(e) => setQuantidades((q) => ({ ...q, [i.produtoId]: e.target.value.replace(/[^\d,.]/g, '') }))}
              className={cn(classesCampo, 'w-24 text-right')}
            />
          </td>
          <td className="px-2 py-2 text-right tabular-nums">{formatarMoeda(qtdDe(i.produtoId) * i.custo)}</td>
        </tr>
      ))}
    </>
  )
}

export default function PaginaSugestaoCompras() {
  return (
    <ProtegerRota chaveDaPagina="sugestao-compras">
      <Conteudo />
    </ProtegerRota>
  )
}
