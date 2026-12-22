'use client'

/**
 * Compras › Sugestão de compras: mesa de compras. O usuário monta a consulta, calcula, e decide
 * o que comprar em filas por urgência; os pedidos de compra (um por fornecedor) vão sendo
 * montados ao lado e saem em rascunho. Regras do cálculo em lib/sugestao-compras.ts.
 *
 * Nada é buscado ao abrir além das listas pequenas dos filtros (fornecedores e marcas). Depois de
 * calcular, o ciclo de compra e o crescimento são simulados na própria tela, sem nova consulta.
 */
import { hojeBrasilia } from '@/lib/data-brasilia'
import { useEffect, useMemo, useState } from 'react'
import { ProtegerRota } from '@/components/compartilhado/proteger-rota'
import { Button } from '@/components/ui/button'
import { BotaoPrimario } from '@/components/ui/botao-primario'
import { TituloPagina } from '@/components/ui/titulo-pagina'
import { classesCampo } from '@/components/ui/classes-campo'
import { Aviso, mensagemDeErroApi } from '@/components/pessoas/comum'
import { LinhaSugestao, qtd, textoDaQuantidade, type LinhaServidor, type LinhaTela } from '@/components/sugestao-compras/linha-sugestao'
import { PainelPedidos, type LimiteDoMes, type PedidoCriado, type PedidoEmMontagem } from '@/components/sugestao-compras/painel-pedidos'
import { usePermissao } from '@/hooks/use-permissao'
import { clienteHttp } from '@/services/api'
import { formatarMoeda } from '@/lib/rh/folha'
import { cn } from '@/lib/utils'
import {
  FILTROS_PADRAO,
  SITUACOES,
  TIPOS_COM_MAXIMO,
  TIPOS_COM_MINIMO,
  TIPOS_SUGESTAO,
  calcularProduto,
  lerQuantidade,
  rotuloMes,
  situacaoDoItem,
  ultimosMesesFechados,
  validarFiltros,
  type FiltrosSugestao,
  type SituacaoItem,
  type TipoSugestao,
} from '@/lib/sugestao-compras'

type Resultado = {
  itens: LinhaServidor[]
  meses: string[]
  diasUteis: { doMes: number; corridos: number; restantes: number }
}
type Opcoes = { fornecedores: { id: string; nome: string; pedidoMinimo?: number | null }[]; marcas: string[] }
type Agrupar = 'fornecedor' | 'marca' | 'nenhum'
type Ordenar = 'urgencia' | 'nome' | 'valor' | 'curva'

const CICLOS = [15, 30, 45, 60]
const CRESCIMENTOS = [-10, 0, 10, 20]
const POR_GRUPO = 30
const PESO_SITUACAO: Record<SituacaoItem, number> = { comprar_agora: 0, neste_ciclo: 1, em_dia: 2, parado: 3 }
const COR_DA_FILA: Record<SituacaoItem, string> = {
  comprar_agora: 'text-destructive',
  neste_ciclo: 'text-amber-700 dark:text-amber-300',
  em_dia: 'text-emerald-700 dark:text-emerald-300',
  parado: 'text-muted-foreground',
}

/** O que muda a consulta ao servidor (ciclo, crescimento e a forma de mostrar ficam de fora). */
const assinatura = (f: FiltrosSugestao) => JSON.stringify({ ...f, diasCicloCompra: 0, percentualCrescimento: 0, somenteComSugestao: true, agrupador: '', ordenacao: '', fornecedorPedidoId: '' })

function Segmentos({ rotulo, nome, opcoes, valor, aoMudar, sufixo }: { rotulo: string; nome: string; opcoes: number[]; valor: number; aoMudar: (v: number) => void; sufixo: string }) {
  return (
    // Rótulo em cima, como nos outros campos; atalhos e campo com a mesma altura (40px).
    <div className="min-w-0 space-y-1.5">
      <p className="text-sm font-medium" id={`${nome}-rotulo`}>
        {rotulo}
      </p>
      <div className="flex flex-wrap items-center gap-2">
      <div role="group" aria-labelledby={`${nome}-rotulo`} className="flex h-10 overflow-hidden rounded-md border border-border">
        {opcoes.map((o) => (
          <button
            key={o}
            type="button"
            name={`${nome}-${o}`}
            aria-pressed={valor === o}
            onClick={() => aoMudar(o)}
            className={cn('h-full whitespace-nowrap border-r border-border px-3 text-sm last:border-r-0', valor === o ? 'bg-primary font-semibold text-primary-foreground' : 'bg-card hover:bg-muted')}
          >
            {o > 0 && sufixo === '%' ? '+' : ''}
            {o}
            {sufixo}
          </button>
        ))}
      </div>
      <label htmlFor={`${nome}-outro`} className="text-xs text-muted-foreground">
        ou outro valor
      </label>
      <input id={`${nome}-outro`} name={`${nome}-outro`} type="number" inputMode="numeric" value={Number.isFinite(valor) ? valor : ''} onChange={(e) => aoMudar(Number(e.target.value))} className={cn(classesCampo, 'w-20')} />
      </div>
    </div>
  )
}

function CampoNumero({ id, rotulo, valor, aoMudar, ajuda }: { id: string; rotulo: string; valor: number; aoMudar: (v: number) => void; ajuda?: string }) {
  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="text-sm font-medium">
        {rotulo}
      </label>
      <input id={id} name={id} type="number" inputMode="numeric" value={Number.isFinite(valor) ? valor : ''} onChange={(e) => aoMudar(e.target.value === '' ? NaN : Number(e.target.value))} className={classesCampo} />
      {ajuda && <p className="text-xs text-muted-foreground">{ajuda}</p>}
    </div>
  )
}

/** Lista de marcar (marcas ou produtos buscados), com a opção de omitir os marcados. */
function ListaDeMarcar({
  id,
  rotulo,
  opcoes,
  selecionados,
  aoMudar,
  omitir,
  aoMudarOmitir,
  busca,
  aoBuscar,
  vazio,
}: {
  id: string
  rotulo: string
  opcoes: { valor: string; rotulo: string }[]
  selecionados: string[]
  aoMudar: (v: string[]) => void
  omitir: boolean
  aoMudarOmitir: (v: boolean) => void
  busca: string
  aoBuscar: (v: string) => void
  vazio: string
}) {
  return (
    <fieldset className="space-y-2 rounded-md border border-border p-3">
      <legend className="px-1 text-sm font-medium">{rotulo}</legend>
      <div className="flex flex-wrap items-center gap-3">
        <label htmlFor={`${id}-busca`} className="sr-only">
          Buscar em {rotulo}
        </label>
        <input id={`${id}-busca`} name={`${id}-busca`} type="search" value={busca} onChange={(e) => aoBuscar(e.target.value)} placeholder="Digite para buscar…" className={cn(classesCampo, 'max-w-xs')} />
        <label htmlFor={`${id}-omitir`} className="flex items-center gap-2 text-sm">
          <input id={`${id}-omitir`} name={`${id}-omitir`} type="checkbox" className="size-4" checked={omitir} onChange={(e) => aoMudarOmitir(e.target.checked)} />
          Omitir os marcados (analisar todos menos eles)
        </label>
        {selecionados.length > 0 && (
          <Button type="button" variant="outline" size="sm" onClick={() => aoMudar([])}>
            Limpar ({selecionados.length})
          </Button>
        )}
      </div>
      <div className="grid max-h-40 gap-1 overflow-y-auto sm:grid-cols-2">
        {opcoes.map((o) => (
          <label key={o.valor} htmlFor={`${id}-${o.valor}`} className="flex items-center gap-2 text-sm">
            <input id={`${id}-${o.valor}`} name={`${id}-${o.valor}`} type="checkbox" className="size-4" checked={selecionados.includes(o.valor)} onChange={(e) => aoMudar(e.target.checked ? [...selecionados, o.valor] : selecionados.filter((v) => v !== o.valor))} />
            {o.rotulo}
          </label>
        ))}
        {!opcoes.length && <p className="text-sm text-muted-foreground">{vazio}</p>}
      </div>
      <p className="text-xs text-muted-foreground">{selecionados.length ? `${selecionados.length} marcado(s).` : 'Nenhum marcado = todos.'}</p>
    </fieldset>
  )
}

function Conteudo() {
  const podeGerarPedido = usePermissao('compras:create')
  const [filtros, setFiltros] = useState<FiltrosSugestao>(FILTROS_PADRAO)
  const [opcoes, setOpcoes] = useState<Opcoes>({ fornecedores: [], marcas: [] })
  const [maisOpcoes, setMaisOpcoes] = useState(false)
  const [buscaMarca, setBuscaMarca] = useState('')
  const [buscaProduto, setBuscaProduto] = useState('')
  const [produtosAchados, setProdutosAchados] = useState<{ valor: string; rotulo: string }[]>([])
  const [produtosMarcados, setProdutosMarcados] = useState<{ valor: string; rotulo: string }[]>([])
  const [erro, setErro] = useState('')
  const [calculando, setCalculando] = useState(false)
  const [resultado, setResultado] = useState<Resultado | null>(null)
  /** Filtros usados no último cálculo (tipo de sugestão e segurança valem para a simulação). */
  const [calculadoCom, setCalculadoCom] = useState<FiltrosSugestao | null>(null)
  const [calculadoEm, setCalculadoEm] = useState('')
  // Escolhas do usuário sobre o resultado.
  const [textos, setTextos] = useState<Record<string, string>>({})
  const [marcados, setMarcados] = useState<Record<string, boolean>>({})
  const [escolhidos, setEscolhidos] = useState<Record<string, string>>({})
  const [gerados, setGerados] = useState<Record<string, number>>({})
  const [abertos, setAbertos] = useState<Record<string, boolean>>({})
  const [fila, setFila] = useState<SituacaoItem | 'todos'>('comprar_agora')
  const [busca, setBusca] = useState('')
  const [agrupar, setAgrupar] = useState<Agrupar>('fornecedor')
  const [ordenar, setOrdenar] = useState<Ordenar>('urgencia')
  const [recolhidos, setRecolhidos] = useState<Record<string, boolean>>({})
  const [limites, setLimites] = useState<Record<string, number>>({})
  const [gerando, setGerando] = useState(false)
  const [erroPedido, setErroPedido] = useState('')
  const [criados, setCriados] = useState<PedidoCriado[]>([])
  const [limiteMes, setLimiteMes] = useState<LimiteDoMes | null>(null)

  const hoje = useMemo(() => new Date(), [])
  const ultimos12 = useMemo(() => ultimosMesesFechados(hoje, 12), [hoje])
  const mudar = (parcial: Partial<FiltrosSugestao>) => setFiltros((f) => ({ ...f, ...parcial }))

  // Listas pequenas dos filtros (fornecedores ativos e marcas). Os produtos só vêm pela busca.
  useEffect(() => {
    clienteHttp
      .post<Opcoes>('/sugestao-compras/opcoes', {})
      .then(({ data }) => setOpcoes(data))
      .catch(() => setOpcoes({ fornecedores: [], marcas: [] }))
  }, [])

  useEffect(() => {
    const termo = buscaProduto.trim()
    if (termo.length < 2) return setProdutosAchados([])
    let valido = true
    const espera = setTimeout(() => {
      clienteHttp
        .post<{ produtos: { id: string; rotulo: string }[] }>('/sugestao-compras/buscar-produtos', { busca: termo })
        .then(({ data }) => valido && setProdutosAchados(data.produtos.map((p) => ({ valor: p.id, rotulo: p.rotulo }))))
        .catch(() => valido && setProdutosAchados([]))
    }, 300)
    return () => {
      valido = false
      clearTimeout(espera)
    }
  }, [buscaProduto])

  const carregarLimite = () =>
    clienteHttp
      .get<{ geral: LimiteDoMes }>('/configuracoes-compras/acompanhamento')
      .then(({ data }) => setLimiteMes(data.geral))
      .catch(() => setLimiteMes(null))

  const avisoTipo =
    TIPOS_COM_MINIMO.has(filtros.tipoSugestao) || TIPOS_COM_MAXIMO.has(filtros.tipoSugestao)
      ? 'Este tipo usa o estoque mínimo/máximo do cadastro do produto (aba Compras). Produto sem esses valores fica sem sugestão.'
      : ''
  const problema = validarFiltros(filtros)
  const desatualizado = !!calculadoCom && assinatura(calculadoCom) !== assinatura(filtros)
  const opcoesAlteradas = (['diasEntregaFornecedor', 'diasSeguranca', 'usarDiasDoCadastro', 'tipoSugestao', 'selecaoMeses', 'somenteAtivos', 'somenteComVendas', 'somenteComMinimo'] as const).filter((c) => filtros[c] !== FILTROS_PADRAO[c]).length + (filtros.marcas.length ? 1 : 0) + (filtros.produtoIds.length ? 1 : 0)

  async function calcular() {
    if (problema) return setErro(problema)
    setCalculando(true)
    setErro('')
    try {
      const { data } = await clienteHttp.post<Resultado>('/sugestao-compras/calcular', { filtros, paraSimular: true })
      setResultado(data)
      setCalculadoCom(filtros)
      setCalculadoEm(new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }))
      setTextos({})
      setMarcados({})
      setEscolhidos({})
      setGerados({})
      setAbertos({})
      setRecolhidos({})
      setLimites({})
      setCriados([])
      setErroPedido('')
      setBusca('')
      // Abre na primeira fila que tem produto (a mais urgente).
      const filas = new Set(data.itens.map((i) => situacaoDoItem(i)))
      setFila(SITUACOES.find((s) => filas.has(s.valor))?.valor ?? 'todos')
      void carregarLimite()
    } catch (falha) {
      setErro(mensagemDeErroApi(falha, 'Não foi possível calcular a sugestão.'))
    } finally {
      setCalculando(false)
    }
  }

  function restaurar() {
    setFiltros(FILTROS_PADRAO)
    setProdutosMarcados([])
    setBuscaProduto('')
    setBuscaMarca('')
    setErro('')
  }

  // Ciclo e crescimento da simulação: se o campo estiver inválido, vale o do último cálculo.
  const cicloValido = Number.isInteger(filtros.diasCicloCompra) && filtros.diasCicloCompra >= 1 && filtros.diasCicloCompra <= 365
  const crescimentoValido = Number.isFinite(filtros.percentualCrescimento) && filtros.percentualCrescimento >= -100 && filtros.percentualCrescimento <= 500
  const diasCiclo = cicloValido ? filtros.diasCicloCompra : (calculadoCom?.diasCicloCompra ?? FILTROS_PADRAO.diasCicloCompra)
  const crescimento = crescimentoValido ? filtros.percentualCrescimento : (calculadoCom?.percentualCrescimento ?? 0)
  const diasSeguranca = calculadoCom?.diasSeguranca ?? FILTROS_PADRAO.diasSeguranca
  const nomeDoFornecedor = useMemo(() => new Map(opcoes.fornecedores.map((f) => [f.id, f.nome])), [opcoes.fornecedores])

  const linhas: LinhaTela[] = useMemo(() => {
    if (!resultado || !calculadoCom) return []
    return resultado.itens.map((i) => {
      const calculo = calcularProduto(
        {
          vendasPorMes: i.vendasPorMes,
          disponivel: i.disponivel,
          aReceber: i.aReceber + (i.emPedido ?? 0),
          estoqueMinimo: i.estoqueMinimo,
          estoqueMaximo: i.estoqueMaximo,
          diasEntrega: i.diasEntrega,
          multiploCompra: i.multiploCompra,
          permiteFracionado: !!i.permiteFracionado,
        },
        { tipoSugestao: calculadoCom.tipoSugestao, diasSeguranca, diasCicloCompra: diasCiclo, percentualCrescimento: crescimento },
        resultado.meses,
        resultado.diasUteis,
        null
      )
      const id = i.produtoId
      const digitada = id in textos
      const quantidade = digitada ? lerQuantidade(textos[id]) : calculo.sugestao
      const fornecedorEscolhido = escolhidos[id] ?? i.fornecedorId
      const doCadastro = i.fornecedores?.find((f) => f.id === fornecedorEscolhido)
      const ehPrincipal = fornecedorEscolhido === i.fornecedorId
      const precoDoHistorico = ehPrincipal ? i.origemPreco === 'historico' : doCadastro?.ultimoPreco != null
      const preco = ehPrincipal ? i.custo : (doCadastro?.ultimoPreco ?? i.custoMedio ?? i.custo)
      return {
        ...i,
        ...calculo,
        situacao: situacaoDoItem({ ...calculo, diasEntrega: i.diasEntrega, disponivel: i.disponivel }),
        quantidade,
        alterada: digitada && quantidade !== calculo.sugestao,
        marcado: marcados[id] ?? calculo.sugestao > 0,
        fornecedorEscolhido,
        fornecedorEscolhidoNome: fornecedorEscolhido ? doCadastro?.nome || nomeDoFornecedor.get(fornecedorEscolhido) || i.fornecedorNome || 'Fornecedor' : 'Sem fornecedor no cadastro',
        preco,
        precoDoHistorico,
        valor: Math.round(quantidade * preco * 100) / 100,
        pedidoGerado: gerados[id],
      }
    })
  }, [resultado, calculadoCom, diasSeguranca, diasCiclo, crescimento, textos, marcados, escolhidos, gerados, nomeDoFornecedor])

  const contagem = useMemo(() => {
    const c: Record<SituacaoItem, number> = { comprar_agora: 0, neste_ciclo: 0, em_dia: 0, parado: 0 }
    for (const l of linhas) c[l.situacao]++
    return c
  }, [linhas])

  const grupos = useMemo(() => {
    const termo = busca.trim().toLowerCase()
    const visiveis = linhas.filter((l) => (fila === 'todos' || l.situacao === fila) && (!termo || [l.nome, l.sku, l.codigoOriginal, l.marca].some((v) => v.toLowerCase().includes(termo))))
    const texto = (a: string, b: string) => a.localeCompare(b, 'pt-BR', { numeric: true })
    const criterio = (a: LinhaTela, b: LinhaTela) => {
      if (ordenar === 'nome') return 0
      if (ordenar === 'valor') return b.valor - a.valor
      if (ordenar === 'curva') return texto(a.curva, b.curva) || b.valor - a.valor
      return PESO_SITUACAO[a.situacao] - PESO_SITUACAO[b.situacao] || Number(b.ruptura) - Number(a.ruptura) || (a.coberturaDias ?? 9999) - (b.coberturaDias ?? 9999) || b.valor - a.valor
    }
    const chaveDe = (l: LinhaTela) => (agrupar === 'fornecedor' ? l.fornecedorEscolhidoNome : agrupar === 'marca' ? l.marca || 'Sem marca' : 'Todos os produtos')
    const mapa = new Map<string, LinhaTela[]>()
    for (const l of visiveis) mapa.set(chaveDe(l), [...(mapa.get(chaveDe(l)) ?? []), l])
    return [...mapa.entries()]
      .map(([nome, itens]) => ({ nome, itens: itens.sort((a, b) => criterio(a, b) || texto(a.nome, b.nome)) }))
      // "Sem fornecedor" / "Sem marca" por último.
      .sort((a, b) => Number(a.nome.startsWith('Sem ')) - Number(b.nome.startsWith('Sem ')) || texto(a.nome, b.nome))
  }, [linhas, fila, busca, agrupar, ordenar])
  const totalVisivel = grupos.reduce((s, g) => s + g.itens.length, 0)

  const pedidoMinimoDe = useMemo(() => new Map(opcoes.fornecedores.filter((f) => f.pedidoMinimo).map((f) => [f.id, f.pedidoMinimo as number])), [opcoes.fornecedores])
  const pedidos: PedidoEmMontagem[] = useMemo(() => {
    const mapa = new Map<string, PedidoEmMontagem>()
    for (const l of linhas) {
      if (!l.marcado || l.quantidade <= 0 || l.pedidoGerado != null) continue
      const chave = l.fornecedorEscolhido ?? ''
      const p = mapa.get(chave) ?? { fornecedorId: l.fornecedorEscolhido, fornecedorNome: l.fornecedorEscolhidoNome, itens: [], total: 0, diasEntrega: 0, itensPeloCustoMedio: 0, itensComProblema: 0, pedidoMinimo: pedidoMinimoDe.get(chave) ?? null }
      p.itens.push(l)
      p.total = Math.round((p.total + l.valor) * 100) / 100
      p.diasEntrega = Math.max(p.diasEntrega, l.diasEntrega)
      if (!l.precoDoHistorico) p.itensPeloCustoMedio++
      if (!l.permiteFracionado && !Number.isInteger(l.quantidade)) p.itensComProblema++
      mapa.set(chave, p)
    }
    // Com fornecedor primeiro (por nome); "sem fornecedor" por último.
    return [...mapa.values()].sort((a, b) => Number(!a.fornecedorId) - Number(!b.fornecedorId) || a.fornecedorNome.localeCompare(b.fornecedorNome, 'pt-BR'))
  }, [linhas, pedidoMinimoDe])

  async function gerarPedidos(fornecedorId?: string) {
    const alvo = pedidos.filter((p) => p.fornecedorId && !p.itensComProblema && (!fornecedorId || p.fornecedorId === fornecedorId))
    if (!alvo.length) return setErroPedido('Marque pelo menos um item com quantidade e fornecedor.')
    setGerando(true)
    setErroPedido('')
    try {
      const { data } = await clienteHttp.post<{ pedidos: PedidoCriado[] }>('/sugestao-compras/pedido', {
        pedidos: alvo.map((p) => ({ fornecedorId: p.fornecedorId, itens: p.itens.map((i) => ({ produtoId: i.produtoId, quantidade: i.quantidade })) })),
      })
      setCriados((c) => [...c, ...data.pedidos])
      // Os itens saem da seleção: um segundo clique não cria o mesmo pedido de novo.
      setGerados((g) => {
        const novo = { ...g }
        alvo.forEach((p, n) => p.itens.forEach((i) => (novo[i.produtoId] = data.pedidos[n]?.numero ?? 0)))
        return novo
      })
      void carregarLimite()
    } catch (falha) {
      setErroPedido(mensagemDeErroApi(falha, 'Não foi possível gerar o pedido de compra. Nenhum pedido foi criado.'))
    } finally {
      setGerando(false)
    }
  }

  function exportarCsv() {
    if (!resultado) return
    const meses = resultado.meses
    const numero = (n: number | null | undefined) => (n == null ? '' : String(n).replace('.', ','))
    const cabecalho = ['SKU', 'Código original', 'Produto', 'Marca', 'Fornecedor', 'Situação', 'Curva', ...meses.map(rotuloMes), 'Média/mês', 'Disponível', 'A receber', 'Em pedido (não aprovado)', 'Mínimo', 'Máximo', 'Prazo (dias)', 'Cobertura (dias)', 'Sugerido', 'Comprar', 'Preço', 'Valor']
    const linhasCsv = grupos.flatMap((g) => g.itens).map((i) => [
      i.sku, i.codigoOriginal, i.nome, i.marca, i.fornecedorEscolhidoNome, SITUACOES.find((s) => s.valor === i.situacao)?.rotulo ?? '', i.curva,
      ...meses.map((m) => numero(i.vendasPorMes[m] ?? 0)), numero(i.mediaMensal), numero(i.disponivel), numero(i.aReceber), numero(i.emPedido ?? 0),
      numero(i.estoqueMinimo), numero(i.estoqueMaximo), numero(i.diasEntrega), numero(i.coberturaDias), numero(i.sugestao), numero(i.marcado ? i.quantidade : 0), numero(i.preco), numero(i.marcado ? i.valor : 0),
    ])
    const csv = [cabecalho, ...linhasCsv].map((l) => l.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(';')).join('\r\n')
    const url = URL.createObjectURL(new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8' }))
    const a = document.createElement('a')
    a.href = url
    a.download = `sugestao-compras-${hojeBrasilia()}.csv`
    a.click()
    URL.revokeObjectURL(url)
  }

  const mudarQuantidade = (id: string, texto: string) => {
    setTextos((t) => ({ ...t, [id]: texto }))
    // Digitou quantidade: o item entra no pedido (antes ficava de fora sem aviso).
    if (lerQuantidade(texto) > 0) setMarcados((m) => ({ ...m, [id]: true }))
  }
  const voltarAoSugerido = (id: string) =>
    setTextos((t) => {
      const novo = { ...t }
      delete novo[id]
      return novo
    })

  // Marca: a lista só mostra as marcadas e as que batem com a busca (nunca todas de uma vez).
  const termoMarca = buscaMarca.trim().toLowerCase()
  const opcoesMarcas = [
    ...filtros.marcas,
    ...(termoMarca.length >= 2 ? opcoes.marcas.filter((m) => !filtros.marcas.includes(m) && m.toLowerCase().includes(termoMarca)) : []),
  ].map((m) => ({ valor: m, rotulo: m }))
  const opcoesProdutos = [...produtosMarcados.filter((p) => filtros.produtoIds.includes(p.valor)), ...produtosAchados.filter((p) => !filtros.produtoIds.includes(p.valor))]
  const mesesTexto = filtros.selecaoMeses === 'manuais' ? `${filtros.mesesManuais.length} mês(es) escolhido(s)` : ultimosMesesFechados(hoje, Math.min(24, Math.max(1, Math.round(filtros.quantidadeMeses) || 1))).slice(0, 3).reverse().map((m) => rotuloMes(m).split(' ')[0]).join(', ')

  return (
    <div className="min-w-0 space-y-4">
      <TituloPagina caminho="Compras > Sugestão de compras">Sugestão de compras</TituloPagina>

      {/* Consulta */}
      <section aria-label="Consulta" className="rounded-lg border border-border bg-card">
        <div className="flex flex-wrap items-end gap-3 p-4">
          <div className="min-w-[14rem] flex-1 space-y-1.5">
            <label htmlFor="filtro-fornecedor" className="text-sm font-medium">
              Fornecedor
            </label>
            <select id="filtro-fornecedor" name="filtro-fornecedor" className={classesCampo} value={filtros.fornecedorIds[0] ?? ''} onChange={(e) => mudar({ fornecedorIds: e.target.value ? [e.target.value] : [] })}>
              <option value="">Todos os fornecedores</option>
              {opcoes.fornecedores.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.nome}
                </option>
              ))}
              <option value="sem">Produtos sem fornecedor</option>
            </select>
          </div>
          <div className="min-w-[14rem] flex-1 space-y-1.5">
            <label htmlFor="filtro-meses" className="text-sm font-medium">
              Média de vendas de
            </label>
            <select
              id="filtro-meses"
              name="filtro-meses"
              className={classesCampo}
              value={filtros.selecaoMeses === 'manuais' ? 'manuais' : String(filtros.quantidadeMeses)}
              onChange={(e) => {
                if (e.target.value === 'manuais') {
                  mudar({ selecaoMeses: 'manuais' })
                  setMaisOpcoes(true)
                } else mudar({ selecaoMeses: 'sequenciais', quantidadeMeses: Number(e.target.value) })
              }}
            >
              {[1, 2, 3, 4, 6, 12].map((n) => (
                <option key={n} value={n}>
                  {n === 1 ? 'Último mês fechado' : `Últimos ${n} meses fechados`}
                </option>
              ))}
              {Number.isFinite(filtros.quantidadeMeses) && ![1, 2, 3, 4, 6, 12].includes(filtros.quantidadeMeses) && filtros.selecaoMeses !== 'manuais' &&<option value={filtros.quantidadeMeses}>Últimos {filtros.quantidadeMeses} meses fechados</option>}
              <option value="manuais">Meses escolhidos à mão (sazonalidade)</option>
            </select>
          </div>
          {/* Botões com a mesma altura dos campos (h-10), para a linha ficar reta. */}
          <Button type="button" variant="outline" className="h-10 px-4" aria-expanded={maisOpcoes} aria-controls="mais-opcoes" onClick={() => setMaisOpcoes((v) => !v)}>
            {maisOpcoes ? 'Fechar mais opções' : 'Mais opções'}
            {opcoesAlteradas > 0 ? ` (${opcoesAlteradas} alterada${opcoesAlteradas > 1 ? 's' : ''})` : ''}
          </Button>
          <Button type="button" variant="outline" className="h-10 px-4" onClick={restaurar} disabled={calculando}>
            Restaurar padrão
          </Button>
          <BotaoPrimario type="button" className="h-10 px-4" onClick={() => void calcular()} disabled={calculando}>
            {calculando ? 'Calculando...' : resultado ? 'Calcular de novo' : 'Calcular sugestão'}
          </BotaoPrimario>
        </div>

        {maisOpcoes && (
          <div id="mais-opcoes" className="space-y-4 border-t border-border p-4">
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <CampoNumero id="dias-entrega-fornecedor" rotulo="Dias de entrega do fornecedor" valor={filtros.diasEntregaFornecedor} aoMudar={(v) => mudar({ diasEntregaFornecedor: v })} ajuda="Dias corridos até a compra chegar." />
              <CampoNumero id="dias-seguranca" rotulo="Dias de segurança" valor={filtros.diasSeguranca} aoMudar={(v) => mudar({ diasSeguranca: v })} ajuda="Folga para atraso ou pico de venda (dias corridos)." />
              <div className="space-y-1.5 lg:col-span-2">
                <label htmlFor="tipo-sugestao" className="text-sm font-medium">
                  Tipo de sugestão
                </label>
                <select id="tipo-sugestao" name="tipo-sugestao" value={filtros.tipoSugestao} onChange={(e) => mudar({ tipoSugestao: e.target.value as TipoSugestao })} className={classesCampo}>
                  {TIPOS_SUGESTAO.map((t) => (
                    <option key={t.valor} value={t.valor}>
                      {t.rotulo}
                    </option>
                  ))}
                </select>
                {avisoTipo && <p className="text-xs text-amber-700 dark:text-amber-300">{avisoTipo}</p>}
              </div>
            </div>
            <label htmlFor="usar-dias-cadastro" className="flex items-start gap-2 text-sm">
              <input id="usar-dias-cadastro" name="usar-dias-cadastro" type="checkbox" className="mt-0.5 size-4" checked={filtros.usarDiasDoCadastro} onChange={(e) => mudar({ usarDiasDoCadastro: e.target.checked })} />
              Usar o prazo de reposição do cadastro do produto ou do fornecedor; sem cadastro, usar os dias de entrega acima (nessa ordem)
            </label>

            {filtros.selecaoMeses === 'manuais' ? (
              <fieldset className="space-y-2">
                <legend className="text-sm font-medium">Meses que entram na média</legend>
                <div className="grid grid-cols-2 gap-1 sm:grid-cols-4 lg:grid-cols-6">
                  {ultimos12.map((m) => (
                    <label key={m} htmlFor={`mes-${m}`} className="flex items-center gap-2 text-sm">
                      <input id={`mes-${m}`} name={`mes-${m}`} type="checkbox" className="size-4" checked={filtros.mesesManuais.includes(m)} onChange={(e) => mudar({ mesesManuais: e.target.checked ? [...filtros.mesesManuais, m] : filtros.mesesManuais.filter((x) => x !== m) })} />
                      {rotuloMes(m)}
                    </label>
                  ))}
                </div>
              </fieldset>
            ) : (
              <div className="max-w-[14rem]">
                <CampoNumero id="meses-fechados" rotulo="Meses fechados para a média" valor={filtros.quantidadeMeses} aoMudar={(v) => mudar({ quantidadeMeses: v })} ajuda="O mês atual não entra na média." />
              </div>
            )}

            <fieldset className="grid gap-2 sm:grid-cols-3">
              <legend className="mb-1 text-sm font-medium">Quais produtos analisar</legend>
              {(
                [
                  ['somenteAtivos', 'Somente produtos ativos'],
                  ['somenteComVendas', 'Somente com vendas no período'],
                  ['somenteComMinimo', 'Somente com estoque mínimo definido'],
                ] as const
              ).map(([campo, rotulo]) => (
                <label key={campo} htmlFor={`filtro-${campo}`} className="flex items-center gap-2 text-sm">
                  <input id={`filtro-${campo}`} name={campo} type="checkbox" className="size-4" checked={filtros[campo]} onChange={(e) => mudar({ [campo]: e.target.checked })} />
                  {rotulo}
                </label>
              ))}
            </fieldset>
            <div className="grid gap-3 lg:grid-cols-2">
              <ListaDeMarcar id="filtro-marca" rotulo="Marca" opcoes={opcoesMarcas} selecionados={filtros.marcas} aoMudar={(v) => mudar({ marcas: v })} omitir={filtros.omitirMarcas} aoMudarOmitir={(v) => mudar({ omitirMarcas: v })} busca={buscaMarca} aoBuscar={setBuscaMarca} vazio={termoMarca.length >= 2 ? 'Nenhuma marca encontrada.' : 'Digite pelo menos 2 letras ou números do nome da marca.'} />
              <ListaDeMarcar
                id="filtro-produto"
                rotulo="Produto"
                opcoes={opcoesProdutos}
                selecionados={filtros.produtoIds}
                aoMudar={(v) => {
                  setProdutosMarcados((atual) => [...atual, ...produtosAchados.filter((p) => v.includes(p.valor) && !atual.some((a) => a.valor === p.valor))].filter((p) => v.includes(p.valor)))
                  mudar({ produtoIds: v })
                }}
                omitir={filtros.omitirProdutos}
                aoMudarOmitir={(v) => mudar({ omitirProdutos: v })}
                busca={buscaProduto}
                aoBuscar={setBuscaProduto}
                vazio={buscaProduto.trim().length >= 2 ? 'Nenhum produto encontrado.' : 'Digite pelo menos 2 letras ou números do nome ou do código.'}
              />
            </div>
          </div>
        )}

        <div className="flex flex-wrap items-end gap-x-8 gap-y-3 border-t border-border p-4">
          <Segmentos rotulo="Ciclo de compra" nome="ciclo" opcoes={CICLOS} valor={filtros.diasCicloCompra} aoMudar={(v) => mudar({ diasCicloCompra: v })} sufixo=" dias" />
          <Segmentos rotulo="Crescimento" nome="crescimento" opcoes={CRESCIMENTOS} valor={filtros.percentualCrescimento} aoMudar={(v) => mudar({ percentualCrescimento: v })} sufixo="%" />
          <p className="basis-full text-xs text-muted-foreground">
            {resultado ? 'Ciclo e crescimento recalculam na tela, sem nova consulta.' : `Média de ${mesesTexto}. Nada é buscado até você calcular.`}
          </p>
        </div>
      </section>

      {erro && <Aviso tipo="erro">{erro}</Aviso>}
      {resultado && (!cicloValido || !crescimentoValido) && <Aviso tipo="alerta">{problema || 'Ciclo ou crescimento inválido.'} Enquanto isso, vale o valor do último cálculo.</Aviso>}
      {desatualizado && (
        <Aviso tipo="alerta">
          Os filtros mudaram depois do cálculo: o resultado abaixo ainda é o anterior.{' '}
          <button type="button" className="font-medium underline" onClick={() => void calcular()}>
            Calcular de novo
          </button>
        </Aviso>
      )}

      {!resultado && (
        <p className="rounded-lg border border-dashed border-border px-4 py-12 text-center text-muted-foreground">
          Escolha o que analisar e clique em “Calcular sugestão”. O resultado aparece aqui, por fornecedor e por urgência.
        </p>
      )}

      {resultado && (
        <>
          {/* Filas por urgência */}
          <div role="group" aria-label="Filas por urgência" className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            {SITUACOES.map((s) => (
              <button
                key={s.valor}
                type="button"
                name={`fila-${s.valor}`}
                aria-pressed={fila === s.valor}
                onClick={() => setFila(s.valor)}
                className={cn('rounded-lg border bg-card px-4 py-3 text-left', fila === s.valor ? 'border-primary ring-1 ring-primary' : 'border-border hover:bg-muted')}
              >
                <span className={cn('block text-sm font-medium', COR_DA_FILA[s.valor])}>{s.rotulo}</span>
                <span className="block text-2xl font-semibold tabular-nums">{contagem[s.valor]}</span>
                <span className="block text-xs text-muted-foreground">{s.ajuda}</span>
              </button>
            ))}
            <button type="button" name="fila-todos" aria-pressed={fila === 'todos'} onClick={() => setFila('todos')} className={cn('rounded-lg border bg-card px-4 py-3 text-left', fila === 'todos' ? 'border-primary ring-1 ring-primary' : 'border-border hover:bg-muted')}>
              <span className="block text-sm font-medium">Todos</span>
              <span className="block text-2xl font-semibold tabular-nums">{linhas.length}</span>
              <span className="block text-xs text-muted-foreground">Calculado às {calculadoEm}</span>
            </button>
          </div>

          <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_22rem]">
            <section aria-label="Produtos" className="min-w-0 rounded-lg border border-border bg-card">
              <div className="flex flex-wrap items-end gap-3 border-b border-border p-4">
                <div className="min-w-[14rem] flex-1 space-y-1.5">
                  <label htmlFor="busca-resultado" className="text-sm font-medium">
                    Buscar no resultado
                  </label>
                  <input id="busca-resultado" name="busca-resultado" type="search" value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Nome, código ou marca" className={classesCampo} />
                </div>
                <div className="space-y-1.5">
                  <label htmlFor="agrupar" className="text-sm font-medium">
                    Agrupar por
                  </label>
                  <select id="agrupar" name="agrupar" className={classesCampo} value={agrupar} onChange={(e) => setAgrupar(e.target.value as Agrupar)}>
                    <option value="fornecedor">Fornecedor</option>
                    <option value="marca">Marca</option>
                    <option value="nenhum">Sem agrupar</option>
                  </select>
                </div>
                <div className="space-y-1.5">
                  <label htmlFor="ordenar" className="text-sm font-medium">
                    Ordenar por
                  </label>
                  <select id="ordenar" name="ordenar" className={classesCampo} value={ordenar} onChange={(e) => setOrdenar(e.target.value as Ordenar)}>
                    <option value="urgencia">Urgência</option>
                    <option value="valor">Valor da compra</option>
                    <option value="curva">Curva ABCD</option>
                    <option value="nome">Nome do produto</option>
                  </select>
                </div>
              </div>

              {!totalVisivel && (
                <p className="px-4 py-10 text-center text-muted-foreground">
                  {linhas.length ? 'Nenhum produto nesta fila com esta busca. Escolha outra fila acima ou limpe a busca.' : 'Nenhum produto encontrado com estes filtros.'}
                </p>
              )}

              {grupos.map((g) => {
                const recolhido = !!recolhidos[g.nome]
                const limite = limites[g.nome] ?? POR_GRUPO
                const marcadosDoGrupo = g.itens.filter((i) => i.marcado && i.quantidade > 0 && i.pedidoGerado == null)
                const marcaveis = g.itens.filter((i) => i.quantidade > 0 && i.pedidoGerado == null)
                const todosMarcados = marcaveis.length > 0 && marcaveis.every((i) => i.marcado)
                return (
                  <div key={g.nome} className="border-b border-border last:border-0">
                    <div className="flex flex-wrap items-center gap-3 bg-muted/40 px-4 py-2.5">
                      <button type="button" className="flex items-center gap-2 text-left font-semibold" aria-expanded={!recolhido} onClick={() => setRecolhidos((r) => ({ ...r, [g.nome]: !recolhido }))}>
                        <span aria-hidden="true">{recolhido ? '▸' : '▾'}</span>
                        {g.nome}
                      </button>
                      <span className="text-xs text-muted-foreground">
                        {g.itens.length} produto(s) · {marcadosDoGrupo.length} marcado(s) · {formatarMoeda(marcadosDoGrupo.reduce((s, i) => s + i.valor, 0))}
                      </span>
                      <label className="ml-auto flex items-center gap-2 text-sm">
                        <input
                          type="checkbox"
                          name={`marcar-grupo-${g.nome}`}
                          className="size-4"
                          checked={todosMarcados}
                          disabled={!marcaveis.length}
                          onChange={(e) => setMarcados((m) => ({ ...m, ...Object.fromEntries(marcaveis.map((i) => [i.produtoId, e.target.checked])) }))}
                        />
                        Marcar todos com quantidade
                      </label>
                    </div>
                    {!recolhido && (
                      <>
                        <ul>
                          {g.itens.slice(0, limite).map((l) => (
                            <LinhaSugestao
                              key={l.produtoId}
                              linha={l}
                              meses={resultado.meses}
                              diasSeguranca={diasSeguranca}
                              diasCiclo={diasCiclo}
                              textoQuantidade={l.produtoId in textos ? textos[l.produtoId] : l.sugestao > 0 ? textoDaQuantidade(l.sugestao) : ''}
                              aberto={!!abertos[l.produtoId]}
                              aoAbrir={() => setAbertos((a) => ({ ...a, [l.produtoId]: !a[l.produtoId] }))}
                              aoMarcar={(v) => setMarcados((m) => ({ ...m, [l.produtoId]: v }))}
                              aoMudarQuantidade={(t) => mudarQuantidade(l.produtoId, t)}
                              aoVoltarAoSugerido={() => voltarAoSugerido(l.produtoId)}
                              fornecedoresAtivos={opcoes.fornecedores}
                              aoTrocarFornecedor={(f) => f && setEscolhidos((e) => ({ ...e, [l.produtoId]: f }))}
                            />
                          ))}
                        </ul>
                        {g.itens.length > limite && (
                          <div className="px-4 py-3">
                            <Button type="button" variant="outline" size="sm" onClick={() => setLimites((x) => ({ ...x, [g.nome]: limite + POR_GRUPO }))}>
                              Mostrar mais {Math.min(POR_GRUPO, g.itens.length - limite)} de {qtd(g.itens.length - limite)} restantes
                            </Button>
                          </div>
                        )}
                      </>
                    )}
                  </div>
                )
              })}
            </section>

            <PainelPedidos
              pedidos={pedidos}
              fornecedoresAtivos={opcoes.fornecedores}
              aoEscolherFornecedorDosSemFornecedor={(f) => setEscolhidos((e) => ({ ...e, ...Object.fromEntries((pedidos.find((p) => !p.fornecedorId)?.itens ?? []).map((i) => [i.produtoId, f])) }))}
              aoGerar={(f) => void gerarPedidos(f)}
              gerando={gerando}
              podeGerar={podeGerarPedido}
              erro={erroPedido}
              criados={criados}
              limite={limiteMes}
              aoExportar={exportarCsv}
              temResultado={!!resultado}
            />
          </div>
        </>
      )}
    </div>
  )
}

export default function PaginaSugestaoCompras() {
  return (
    <ProtegerRota chaveDaPagina="sugestao-compras">
      <Conteudo />
    </ProtegerRota>
  )
}
