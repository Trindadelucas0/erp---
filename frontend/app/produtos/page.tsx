'use client'

import { FormEvent, Suspense, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useSearchParams } from 'next/navigation'
import { useRouterComTransicao as useRouter } from '@/components/compartilhado/provedor-transicao-telas'
import { ChevronDown, ChevronUp, Copy, Loader2, Plus } from 'lucide-react'
import { cn } from '@/lib/utils'
import {
  ComboboxProduto,
  type ProdutoOpcao,
} from '@/components/pedidos-compra/combobox-produto'
import { clienteHttp } from '@/services/api'
import { resolverUrlUpload } from '@/lib/resolver-url-upload'
import { ProtegerRota } from '@/components/compartilhado/proteger-rota'
import { RodapeModalVisualizacao } from '@/components/compartilhado/rodape-modal-visualizacao'
import { RodapeModalFormulario } from '@/components/compartilhado/rodape-modal-formulario'
import {
  tituloComAtalho,
  useTeclaDaAcao,
} from '@/components/compartilhado/provedor-de-atalhos'
import { useLiberacao, usePermissao } from '@/hooks/use-permissao'
import { useSessaoDoUsuario } from '@/components/compartilhado/sessao-do-usuario'
import { useValidacaoDeAbas, type ConfigDeAba } from '@/hooks/use-validacao-de-abas'
import { CardPadrao } from '@/components/ui/card-padrao'
import { TituloPagina } from '@/components/ui/titulo-pagina'
import { BadgeStatus } from '@/components/ui/badge-status'
import { BotaoPrimario } from '@/components/ui/botao-primario'
import { Button } from '@/components/ui/button'
import {
  ControlesPaginacao,
  type ItensPorPagina,
} from '@/components/ui/controles-paginacao'
import { Checkbox } from '@/components/ui/checkbox'
import { Label } from '@/components/ui/label'
import { Modal } from '@/components/ui/modal'
import { InputPadrao } from '@/components/ui/input-padrao'
import { classesCampo } from '@/components/ui/classes-campo'
import { formatarNcm } from '@/lib/ncm'
import { TextareaPadrao } from '@/components/ui/textarea-padrao'
import { CampoFotoProduto } from '@/components/produtos/campo-foto-produto'
import { CabecalhoColunaOrdenavel } from '@/components/ui/cabecalho-coluna-ordenavel'
import { LinhasSkeletonTabela } from '@/components/ui/linhas-skeleton-tabela'
import { useOrdenacaoColunas } from '@/hooks/use-ordenacao-colunas'
import { ComboboxMarca } from '@/components/produtos/combobox-marca'
import {
  ListaEmbalagensMaster,
  type EmbalagemMasterForm,
} from '@/components/produtos/lista-embalagens-master'
import {
  ListaEnderecosEstoque,
  enderecoEstoqueParaGravar,
  type EnderecoEstoqueForm,
} from '@/components/produtos/lista-enderecos-estoque'
import { haEnderecoEstoqueDuplicado } from '@/lib/enderecos-estoque-produto'
import {
  SelecaoProdutosSimilares,
  type ProdutoSimilarItem,
} from '@/components/produtos/selecao-produtos-similares'
import {
  ListaFornecedoresProduto,
  type FornecedorProdutoForm,
} from '@/components/produtos/lista-fornecedores-produto'
import { SelecaoUnidadeMedida } from '@/components/produtos/selecao-unidade-medida'
import { extrairMensagemApi } from '@/lib/extrair-mensagem-api'
import { sugerirUnidadeLogisticaDeEntrada } from '@/lib/sugerir-unidade-logistica'
import {
  nomeVendaParaCopia,
  prepararFormularioDuplicacaoProduto,
} from '@/lib/preparar-formulario-duplicacao-produto'
import {
  codigoBarrasGtinValido,
  coletarCodigosBarrasProduto,
  filtrarEntradaCodigoBarras,
  MENSAGEM_CODIGO_BARRAS_DUPLICADO_NO_PRODUTO,
  MENSAGEM_CODIGO_BARRAS_INVALIDO,
  normalizarCodigoBarrasGtin,
  validarCodigosBarrasInternos,
} from '@/lib/validar-codigo-barras-gtin'
import type { ResultadoCompressaoProduto } from '@/lib/comprimir-imagem-produto'
import { normalizarSkuProduto } from '@/lib/normalizar-sku'

type FornecedorOpcao = { id: string; nome: string }

const ORDEM_ABAS = ['principal', 'logistica', 'compras', 'fiscal'] as const

const ORIGENS_FISCAIS = [
  { value: '0', label: '0 - Nacional' },
  { value: '1', label: '1 - Estrangeira (Importação direta)' },
  { value: '2', label: '2 - Estrangeira (Adquirida no mercado interno)' },
  { value: '3', label: '3 - Nacional (Conteúdo de importação superior a 40%)' },
  { value: '4', label: '4 - Nacional (Processos produtivos básicos)' },
  { value: '5', label: '5 - Nacional (Conteúdo de importação inferior ou igual a 40%)' },
  { value: '6', label: '6 - Estrangeira (Importação direta, sem similar nacional)' },
  { value: '7', label: '7 - Estrangeira (Adquirida no mercado interno, sem similar nacional)' },
  { value: '8', label: '8 - Nacional (Conteúdo de importação superior a 70%)' },
] as const

const MENSAGEM_NCM_INVALIDO = 'NCM deve ter 8 dígitos.'

/** Seções da tela que abrem e fecham (as duas primeiras ficam sempre abertas). */
const SECOES_RECOLHIVEIS = ['venda', 'estoque', 'compras'] as const
type SecaoRecolhivel = (typeof SECOES_RECOLHIVEIS)[number]
/** Seção para onde cada aba antiga (usada em links) leva. */
const SECAO_DA_ABA: Record<string, string> = { logistica: 'secao-estoque', compras: 'secao-compras', fiscal: 'secao-preco' }

type PendenciaProduto = { id: string; texto: string; alvo: string; obrigatoria: boolean; secao?: SecaoRecolhivel }

function formatarReais(valor: number): string {
  return valor.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
}

/** Bloco numerado da tela de produto; com `aoAlternar`, o título vira o botão que abre e fecha. */
function SecaoProduto({
  id,
  titulo,
  resumo,
  selo,
  seloOk,
  aberta = true,
  aoAlternar,
  somenteLeitura,
  children,
}: {
  id: string
  titulo: string
  resumo?: string
  selo?: string
  seloOk?: boolean
  aberta?: boolean
  aoAlternar?: () => void
  somenteLeitura: boolean
  children: ReactNode
}) {
  return (
    <section id={id} className="rounded-lg border border-border bg-card" aria-label={titulo}>
      {aoAlternar ? (
        <button
          type="button"
          name={`alternar-${id}`}
          aria-expanded={aberta}
          aria-controls={`${id}-conteudo`}
          onClick={aoAlternar}
          className="flex w-full flex-wrap items-center justify-between gap-x-4 gap-y-1 rounded-lg px-4 py-3 text-left hover:bg-muted/30"
        >
          <span className="text-sm font-semibold">{titulo}</span>
          <span className="flex items-center gap-2 text-xs text-muted-foreground">
            {resumo}
            <span className="rounded border border-border px-2 py-0.5 text-foreground">{aberta ? 'Recolher' : 'Abrir'}</span>
            {aberta ? <ChevronUp className="size-4" aria-hidden /> : <ChevronDown className="size-4" aria-hidden />}
          </span>
        </button>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
          <h3 className="text-sm font-semibold">{titulo}</h3>
          {selo && (
            <span
              className={cn(
                'rounded px-2 py-0.5 text-xs',
                seloOk ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400' : 'bg-amber-500/15 text-amber-700 dark:text-amber-400'
              )}
            >
              {selo}
            </span>
          )}
        </div>
      )}
      <fieldset
        id={`${id}-conteudo`}
        hidden={!aberta}
        disabled={somenteLeitura}
        className="m-0 min-w-0 space-y-4 border-0 border-t border-border p-4"
      >
        {children}
      </fieldset>
    </section>
  )
}
const MENSAGEM_ERRO_ABA_LOGISTICA = 'Revise os campos de logística (código de barras e múltiplo de venda).'
const MENSAGEM_MULTIPLICADOR_UNIDADES_IGUAIS =
  'Quando a unidade na entrada é igual à unidade de venda, a quantidade por embalagem deve ser 1.'
const MENSAGEM_MULTIPLICADOR_UNIDADES_DIFERENTES =
  'Quando a unidade na entrada é diferente da unidade de venda, a quantidade por embalagem deve ser preenchida e diferente de 1.'

function mensagemErroDaAba(abaId: string): string {
  switch (abaId) {
    case 'principal':
      return 'Preencha nome de venda, marca e unidade na aba Principal.'
    case 'logistica':
      return MENSAGEM_ERRO_ABA_LOGISTICA
    case 'compras':
      return 'Revise os fornecedores e a quantidade por embalagem na aba Compras.'
    case 'fiscal':
      return MENSAGEM_NCM_INVALIDO
    default:
      return 'Revise os campos desta aba.'
  }
}

type FormProduto = {
  sku: string
  ativo: boolean
  nomeVenda: string
  marca: string
  unidade: string
  caracteristicas: string
  tipoEntrega: '' | 'pronta_entrega' | 'sob_encomenda'
  diasParaEntrega: string
  dataValidadePreco: string
  entregaNoAto: boolean
  entregaARetirar: boolean
  entregar: boolean
  entregaPorEncomenda: boolean
  flagDevolucao: boolean
  controlaEstoque: boolean
  flagComissao: boolean
  permiteEstoqueNegativo: boolean
  bloqueadoCompra: boolean
  bloqueadoVenda: boolean
  desativarAoZerarEstoque: boolean
  codigoBarras: string
  pesoKg: string
  alturaCm: string
  larguraCm: string
  comprimentoCm: string
  capacidadeEmpilhamento: string
  normaPalete: string
  multiploVenda: string
  permiteVendaFracionada: boolean
  unidadeEntregaMultiploVenda: string
  embalagensMaster: EmbalagemMasterForm[]
  enderecosEstoque: EnderecoEstoqueForm[]
  nomeCompra: string
  precoCusto: string
  precoVenda: string
  /** Reposição (sugestão de compras): estoque mínimo/máximo e prazo de entrega do fornecedor. */
  estoqueMinimo: string
  estoqueMaximo: string
  prazoReposicaoDias: string
  fornecedores: FornecedorProdutoForm[]
  similares: ProdutoSimilarItem[]
  agruparSimilaresRuptura: boolean
  ncm: string
  codigoOrigem: string
}

const formVazio: FormProduto = {
  sku: '',
  ativo: true,
  nomeVenda: '',
  marca: '',
  unidade: 'UN',
  caracteristicas: '',
  tipoEntrega: 'pronta_entrega',
  diasParaEntrega: '',
  dataValidadePreco: '',
  entregaNoAto: true,
  entregaARetirar: true,
  entregar: true,
  entregaPorEncomenda: false,
  flagDevolucao: true,
  controlaEstoque: true,
  flagComissao: true,
  permiteEstoqueNegativo: false,
  bloqueadoCompra: false,
  bloqueadoVenda: false,
  desativarAoZerarEstoque: false,
  codigoBarras: '',
  pesoKg: '',
  alturaCm: '',
  larguraCm: '',
  comprimentoCm: '',
  capacidadeEmpilhamento: '',
  normaPalete: '',
  multiploVenda: '1',
  permiteVendaFracionada: false,
  unidadeEntregaMultiploVenda: '',
  embalagensMaster: [],
  enderecosEstoque: [],
  nomeCompra: '',
  precoCusto: '',
  precoVenda: '',
  estoqueMinimo: '',
  estoqueMaximo: '',
  prazoReposicaoDias: '',
  fornecedores: [],
  similares: [],
  agruparSimilaresRuptura: false,
  ncm: '',
  codigoOrigem: '',
}

function formatarDataIso(iso: string | Date | null | undefined): string {
  if (!iso) return ''
  const d = typeof iso === 'string' ? new Date(iso) : iso
  if (Number.isNaN(d.getTime())) return ''
  return d.toISOString().slice(0, 10)
}

function urlFoto(caminho?: string | null) {
  return resolverUrlUpload(caminho)
}

function num(v: string): number | undefined {
  if (!v.trim()) return undefined
  const n = Number(v.replace(',', '.'))
  return Number.isFinite(n) ? n : undefined
}

function int(v: string): number | undefined {
  if (!v.trim()) return undefined
  const n = Number(v.replace(/\D/g, ''))
  return Number.isFinite(n) ? Math.round(n) : undefined
}

function calcularErrosFornecedores(
  unidadeVenda: string,
  fornecedores: FornecedorProdutoForm[]
): Record<number, { multiplicadorEntrada?: string }> {
  const erros: Record<number, { multiplicadorEntrada?: string }> = {}
  const unidade = unidadeVenda.trim().toUpperCase()
  if (!unidade) return erros

  fornecedores.forEach((item, index) => {
    const unidadeEntradaPreenchida = item.unidadeEntrada.trim().toUpperCase()
    const unidadeEntradaEfetiva = unidadeEntradaPreenchida || unidade
    const unidadesIguais = unidadeEntradaEfetiva === unidade
    const multiplicador = num(item.multiplicadorEntrada)

    if (unidadesIguais) {
      if (multiplicador === undefined || multiplicador === 1) return
      erros[index] = { multiplicadorEntrada: MENSAGEM_MULTIPLICADOR_UNIDADES_IGUAIS }
      return
    }

    if (multiplicador === undefined || multiplicador === 1) {
      erros[index] = { multiplicadorEntrada: MENSAGEM_MULTIPLICADOR_UNIDADES_DIFERENTES }
    }
  })

  return erros
}

function calcularErrosEmbalagensMaster(
  codigoUnidade: string,
  embalagens: EmbalagemMasterForm[]
): Record<number, { codigoBarras?: string }> {
  const erros: Record<number, { codigoBarras?: string }> = {}
  const vistos = new Set<string>()

  const codigoUnidadeNormalizado = codigoUnidade.trim()
    ? normalizarCodigoBarrasGtin(codigoUnidade)
    : ''
  if (codigoUnidadeNormalizado) vistos.add(codigoUnidadeNormalizado)

  embalagens.forEach((item, index) => {
    const valor = item.codigoBarras.trim()
    if (!valor) return

    if (!codigoBarrasGtinValido(valor)) {
      erros[index] = { codigoBarras: MENSAGEM_CODIGO_BARRAS_INVALIDO }
      return
    }

    const normalizado = normalizarCodigoBarrasGtin(valor)
    if (vistos.has(normalizado)) {
      erros[index] = { codigoBarras: MENSAGEM_CODIGO_BARRAS_DUPLICADO_NO_PRODUTO }
      return
    }

    vistos.add(normalizado)
  })

  return erros
}

/** Remove null/NaN do payload antes do POST para evitar "Invalid input" no Zod. */
function sanitizarPayload<T>(valor: T): T {
  if (valor === null || valor === undefined) return undefined as T
  if (typeof valor === 'number') {
    return (Number.isFinite(valor) ? valor : undefined) as T
  }
  if (Array.isArray(valor)) {
    return valor.map(sanitizarPayload).filter((item) => item !== undefined) as T
  }
  if (typeof valor === 'object') {
    const resultado: Record<string, unknown> = {}
    for (const [chave, item] of Object.entries(valor)) {
      const limpo = sanitizarPayload(item)
      if (limpo !== undefined) resultado[chave] = limpo
    }
    return resultado as T
  }
  return valor
}

function ConteudoDaPagina() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const deepLinkProcessado = useRef(false)
  const { estaAutenticado, carregando: carregandoSessao } = useSessaoDoUsuario()
  const podeCriar = usePermissao('produtos:create')
  const podeEditar = usePermissao('produtos:edit')
  // Detalhe por tela (cargo): blocos de campos que a pessoa pode alterar.
  const podeCampoPrecoVenda = useLiberacao('produtos', 'campo:preco-venda')
  const podeCampoPrecoCusto = useLiberacao('produtos', 'campo:preco-custo')
  const podeCampoReposicao = useLiberacao('produtos', 'campo:reposicao')
  const podeCampoLogistica = useLiberacao('produtos', 'campo:logistica')
  const podeCampoFiscal = useLiberacao('produtos', 'campo:fiscal')
  const podeDesativar = usePermissao('produtos:delete')

  const [lista, setLista] = useState<
    (FormProduto & { id: string; urlFotoMiniatura?: string | null })[]
  >([])
  const [fornecedores, setFornecedores] = useState<FornecedorOpcao[]>([])
  const [busca, setBusca] = useState('')
  const [buscaDebounced, setBuscaDebounced] = useState('')
  const [modalAberto, setModalAberto] = useState(false)
  const [modoEdicao, setModoEdicao] = useState(false)
  const [modoVisualizacao, setModoVisualizacao] = useState(false)
  const [idEmEdicao, setIdEmEdicao] = useState('')
  const [form, setForm] = useState<FormProduto>(formVazio)
  // Vem do link (?aba=logistica): a tela rola até a seção correspondente ao abrir.
  const [abaAtiva, setAbaAtiva] = useState('principal')
  const [secoesFechadas, setSecoesFechadas] = useState<SecaoRecolhivel[]>([])
  const [salvando, setSalvando] = useState(false)
  const [salvandoEnderecosProduto, setSalvandoEnderecosProduto] = useState(false)
  const [mensagemEnderecosProduto, setMensagemEnderecosProduto] = useState('')
  const [mensagem, setMensagem] = useState('')
  const [erro, setErro] = useState('')
  const [fotoComprimida, setFotoComprimida] = useState<ResultadoCompressaoProduto | null>(null)
  const [removerFoto, setRemoverFoto] = useState(false)
  const [urlFotoAtual, setUrlFotoAtual] = useState<string | null>(null)
  const [veioDeDuplicacao, setVeioDeDuplicacao] = useState(false)
  const [modalDuplicarAberto, setModalDuplicarAberto] = useState(false)
  const [produtoIdParaDuplicar, setProdutoIdParaDuplicar] = useState('')
  const [nomeDuplicacao, setNomeDuplicacao] = useState('')
  const [duplicando, setDuplicando] = useState(false)
  const [produtosParaDuplicar, setProdutosParaDuplicar] = useState<ProdutoOpcao[]>([])
  const [carregandoCatalogoDuplicar, setCarregandoCatalogoDuplicar] = useState(false)
  const [carregandoLista, setCarregandoLista] = useState(true)
  const [produtoIdFotoOrigem, setProdutoIdFotoOrigem] = useState('')
  const [pagina, setPagina] = useState(1)
  const [itensPorPagina, setItensPorPagina] = useState<ItensPorPagina>(10)
  const [totalLista, setTotalLista] = useState(0)
  const { ordenacao, alternarOrdenacao } = useOrdenacaoColunas<
    'sku' | 'nome' | 'marca' | 'unidade' | 'situacao'
  >()

  function mapearColunaOrdenacaoApi(
    coluna: 'sku' | 'nome' | 'marca' | 'unidade' | 'situacao' | undefined
  ): string | undefined {
    switch (coluna) {
      case 'sku':
        return 'sku'
      case 'nome':
        return 'nomeVenda'
      case 'marca':
        return 'marca'
      case 'unidade':
        return 'unidade'
      case 'situacao':
        return 'ativo'
      default:
        return undefined
    }
  }
  const configAbas: ConfigDeAba[] = useMemo(
    () => [
      {
        id: 'principal',
        validar: () =>
          form.nomeVenda.trim().length >= 2 &&
          form.marca.trim().length >= 1 &&
          form.unidade.trim().length >= 1,
      },
      {
        id: 'logistica',
        validar: () => {
          const codigoUnidadeOk =
            !form.codigoBarras.trim() || codigoBarrasGtinValido(form.codigoBarras)
          const mastersOk = form.embalagensMaster.every(
            (e) => !e.codigoBarras.trim() || codigoBarrasGtinValido(e.codigoBarras)
          )
          const codigosInternosOk = validarCodigosBarrasInternos(
            coletarCodigosBarrasProduto(form.codigoBarras, form.embalagensMaster)
          )
          const multiplo = num(form.multiploVenda)
          const multiploOk =
            multiplo !== undefined &&
            multiplo > 0 &&
            (form.permiteVendaFracionada || Math.abs(multiplo - Math.round(multiplo)) < 1e-9)
          return (
            codigoUnidadeOk &&
            mastersOk &&
            codigosInternosOk &&
            multiploOk &&
            form.embalagensMaster.every((e) => {
              if (!e.quantidade.trim()) return true
              const qtd = num(e.quantidade)
              return qtd !== undefined && qtd > 0
            }) &&
            form.enderecosEstoque.every((e) => !e.endereco.trim() || e.endereco.trim().length >= 1) &&
            !haEnderecoEstoqueDuplicado(form.enderecosEstoque)
          )
        },
      },
      {
        id: 'compras',
        validar: () => {
          const fornecedoresOk = form.fornecedores.every(
            (f) => f.fornecedorPessoaId.trim().length > 0
          )
          const multiplicadorOk =
            Object.keys(calcularErrosFornecedores(form.unidade, form.fornecedores)).length === 0
          const minimo = num(form.estoqueMinimo)
          const maximo = num(form.estoqueMaximo)
          const reposicaoOk = minimo == null || maximo == null || maximo >= minimo
          return fornecedoresOk && multiplicadorOk && reposicaoOk
        },
      },
      { id: 'fiscal', validar: () => !form.ncm || /^\d{8}$/.test(form.ncm.replace(/\D/g, '')) },
    ],
    [form]
  )

  const { validarTodasAsAbas, resetarStatus } = useValidacaoDeAbas(configAbas)

  const teclaSalvar = useTeclaDaAcao('salvar')

  const formularioValido = useMemo(
    () => configAbas.every((aba) => aba.validar()),
    [configAbas]
  )

  useEffect(() => {
    if (modalAberto && !modoVisualizacao) validarTodasAsAbas()
  }, [form, modalAberto, modoVisualizacao, validarTodasAsAbas])

  // Ao abrir: todas as seções abertas; link com ?aba= rola até a seção que tomou o lugar da aba.
  useEffect(() => {
    if (!modalAberto) return
    setSecoesFechadas([])
    const alvo = SECAO_DA_ABA[abaAtiva]
    if (!alvo) return
    const espera = setTimeout(() => document.getElementById(alvo)?.scrollIntoView({ block: 'start' }), 150)
    return () => clearTimeout(espera)
  }, [modalAberto, abaAtiva])

  useEffect(() => {
    const timer = setTimeout(() => setBuscaDebounced(busca), 300)
    return () => clearTimeout(timer)
  }, [busca])

  const carregar = useCallback(async () => {
    setCarregandoLista(true)
    setErro('')
    try {
      const params = new URLSearchParams({
        incluirInativos: 'true',
        resumo: 'true',
        pagina: String(pagina),
        limite: String(itensPorPagina),
      })
      if (buscaDebounced.trim()) params.set('q', buscaDebounced.trim())
      const ordenarPor = mapearColunaOrdenacaoApi(ordenacao?.coluna)
      if (ordenarPor) {
        params.set('ordenarPor', ordenarPor)
        params.set('direcao', ordenacao?.direcao === 'desc' ? 'desc' : 'asc')
      }
      const { data } = await clienteHttp.get(`/produtos?${params}`)
      setLista(data.produtos ?? [])
      setTotalLista(typeof data.total === 'number' ? data.total : (data.produtos ?? []).length)
    } catch {
      setErro('Erro ao carregar produtos. Aguarde e tente novamente.')
      setLista([])
      setTotalLista(0)
    } finally {
      setCarregandoLista(false)
    }
  }, [buscaDebounced, pagina, itensPorPagina, ordenacao])

  const carregarFornecedores = useCallback(async () => {
    try {
      const { data } = await clienteHttp.get('/fornecedores')
      setFornecedores(
        (data.fornecedores ?? [])
          .filter((f: { ativo: boolean }) => f.ativo)
          .map((f: { id: string; nome: string }) => ({ id: f.id, nome: f.nome }))
      )
    } catch {
      setFornecedores([])
    }
  }, [])

  useEffect(() => {
    setPagina(1)
  }, [buscaDebounced, ordenacao, itensPorPagina])

  useEffect(() => {
    if (carregandoSessao || !estaAutenticado) return
    carregar()
  }, [carregandoSessao, estaAutenticado, carregar])

  useEffect(() => {
    if (carregandoSessao || !estaAutenticado) return
    carregarFornecedores()
  }, [carregandoSessao, estaAutenticado, carregarFornecedores])

  // NCM: o produto só aceita os cadastrados e ativos em Configurações › Fiscal › NCM.
  const [ncmsCadastrados, setNcmsCadastrados] = useState<Array<{ codigo: string; descricao: string }>>([])
  useEffect(() => {
    if (carregandoSessao || !estaAutenticado) return
    clienteHttp
      .get<{ ncms: Array<{ codigo: string; descricao: string }> }>('/ncms', { params: { ativos: 1 } })
      .then(({ data }) => setNcmsCadastrados(data.ncms ?? []))
      .catch(() => setNcmsCadastrados([]))
  }, [carregandoSessao, estaAutenticado])
  function abrirNovo() {
    setForm(formVazio)
    setModoEdicao(false)
    setModoVisualizacao(false)
    setVeioDeDuplicacao(false)
    setProdutoIdFotoOrigem('')
    setIdEmEdicao('')
    setAbaAtiva('principal')
    setFotoComprimida(null)
    setRemoverFoto(false)
    setUrlFotoAtual(null)
    setErro('')
    setMensagemEnderecosProduto('')
    resetarStatus()
    setModalAberto(true)
    void clienteHttp
      .get('/produtos/proximo-sku')
      .then(({ data }) => {
        setForm((f) => ({ ...f, sku: data.sku as string }))
      })
      .catch(() => {
        setForm((f) => ({ ...f, sku: '1' }))
      })
  }

  function fecharModal() {
    setModalAberto(false)
    setModoVisualizacao(false)
    setVeioDeDuplicacao(false)
    setProdutoIdFotoOrigem('')
    setErro('')
    setMensagemEnderecosProduto('')
  }

  async function abrirModalDuplicarDoHeader() {
    if (!podeCriar) return
    setProdutoIdParaDuplicar('')
    setNomeDuplicacao('')
    setProdutosParaDuplicar([])
    setModalDuplicarAberto(true)
    setErro('')
  }

  const buscarProdutosDuplicar = useCallback(
    async (termo: string) => {
      setCarregandoCatalogoDuplicar(true)
      try {
        const params = new URLSearchParams({
          incluirInativos: 'true',
          resumo: 'true',
          pagina: '1',
          limite: '50',
        })
        if (termo.trim()) params.set('q', termo.trim())
        const { data } = await clienteHttp.get(`/produtos?${params}`)
        const encontrados = (data.produtos ?? []).map(
          (p: {
            id: string
            nomeVenda: string
            sku: string | null
            unidade: string
            urlFotoMiniatura?: string | null
          }) => ({
            id: p.id,
            nomeVenda: p.nomeVenda,
            sku: p.sku,
            unidade: p.unidade,
            urlFotoMiniatura: p.urlFotoMiniatura ?? null,
          })
        )
        setProdutosParaDuplicar((prev) => {
          const selecionado = prev.find((p) => p.id === produtoIdParaDuplicar)
          if (selecionado && !encontrados.some((p: ProdutoOpcao) => p.id === selecionado.id)) {
            return [selecionado, ...encontrados]
          }
          return encontrados
        })
      } catch {
        setErro('Erro ao buscar produtos.')
        setProdutosParaDuplicar([])
      } finally {
        setCarregandoCatalogoDuplicar(false)
      }
    },
    [produtoIdParaDuplicar]
  )

  function aoSelecionarProdutoOrigem(produtoId: string) {
    setProdutoIdParaDuplicar(produtoId)
    if (!produtoId) {
      setNomeDuplicacao('')
      return
    }
    const produto = produtosParaDuplicar.find((p) => p.id === produtoId)
    if (produto) {
      setNomeDuplicacao(nomeVendaParaCopia(produto.nomeVenda))
    }
  }

  function fecharModalDuplicar() {
    setModalDuplicarAberto(false)
    setProdutoIdParaDuplicar('')
    setNomeDuplicacao('')
    setProdutosParaDuplicar([])
  }

  async function confirmarDuplicacao(e?: FormEvent) {
    e?.preventDefault()
    if (!produtoIdParaDuplicar || !nomeDuplicacao.trim()) return

    const origemId = produtoIdParaDuplicar

    setDuplicando(true)
    setErro('')
    try {
      const { data } = await clienteHttp.get(`/produtos/${origemId}`)
      const produtoOrigem = data.produto as Record<string, unknown>
      const formOrigem = produtoApiParaForm(produtoOrigem)
      const formDuplicado = prepararFormularioDuplicacaoProduto(
        formOrigem,
        origemId,
        nomeDuplicacao
      )
      const urlFotoOrigem = (produtoOrigem.urlFotoPrincipal as string | null) ?? null

      fecharModalDuplicar()

      setForm({ ...formOrigem, ...formDuplicado })
      setModoEdicao(false)
      setModoVisualizacao(false)
      setVeioDeDuplicacao(true)
      setProdutoIdFotoOrigem(urlFotoOrigem ? origemId : '')
      setIdEmEdicao('')
      setAbaAtiva('principal')
      setFotoComprimida(null)
      setRemoverFoto(false)
      setUrlFotoAtual(urlFotoOrigem)
      resetarStatus()
      setModalAberto(true)

      const { data: skuData } = await clienteHttp.get('/produtos/proximo-sku')
      setForm((f) => ({ ...f, sku: skuData.sku as string }))

      setMensagem('Produto duplicado como rascunho. Revise o nome e salve.')
    } catch (err: unknown) {
      setErro(extrairMensagemApi(err, 'Erro ao duplicar produto'))
    } finally {
      setDuplicando(false)
    }
  }

  function produtoApiParaForm(p: Record<string, unknown>): FormProduto {
    return {
      sku: (p.sku as string | null) ?? '',
      ativo: p.ativo as boolean,
      nomeVenda: ((p.nomeVenda as string) ?? '').toUpperCase(),
      marca: ((p.marca as string | null) ?? '').toUpperCase(),
      unidade: p.unidade as string,
      caracteristicas: (p.caracteristicas as string | null) ?? '',
      tipoEntrega: (p.tipoEntrega as FormProduto['tipoEntrega']) ?? 'pronta_entrega',
      diasParaEntrega: p.diasParaEntrega != null ? String(p.diasParaEntrega) : '',
      dataValidadePreco: formatarDataIso(p.dataValidadePreco as string | null),
      entregaNoAto: (p.entregaNoAto as boolean) ?? false,
      entregaARetirar: (p.entregaARetirar as boolean) ?? false,
      entregar: (p.entregar as boolean) ?? false,
      entregaPorEncomenda: (p.entregaPorEncomenda as boolean) ?? false,
      flagDevolucao: p.flagDevolucao as boolean,
      controlaEstoque: p.controlaEstoque as boolean,
      flagComissao: p.flagComissao as boolean,
      permiteEstoqueNegativo: p.permiteEstoqueNegativo as boolean,
      bloqueadoCompra: (p.bloqueadoCompra as boolean) ?? false,
      bloqueadoVenda: (p.bloqueadoVenda as boolean) ?? false,
      desativarAoZerarEstoque: (p.desativarAoZerarEstoque as boolean) ?? false,
      codigoBarras: (p.codigoBarras as string | null) ?? '',
      pesoKg: p.pesoKg != null ? String(p.pesoKg) : '',
      alturaCm: p.alturaCm != null ? String(p.alturaCm) : '',
      larguraCm: p.larguraCm != null ? String(p.larguraCm) : '',
      comprimentoCm: p.comprimentoCm != null ? String(p.comprimentoCm) : '',
      capacidadeEmpilhamento:
        p.capacidadeEmpilhamento != null ? String(p.capacidadeEmpilhamento) : '',
      normaPalete: (p.normaPalete as string | null) ?? '',
      multiploVenda: p.multiploVenda != null ? String(p.multiploVenda) : '1',
      permiteVendaFracionada: (p.permiteVendaFracionada as boolean) ?? false,
      unidadeEntregaMultiploVenda: (p.unidadeEntregaMultiploVenda as string | null) ?? '',
      embalagensMaster: ((p.embalagensMaster as Array<{
        quantidade: number
        codigoBarras: string | null
        alturaCm: number | null
        larguraCm: number | null
        comprimentoCm: number | null
      }>) ?? []).map((e) => ({
        quantidade: String(e.quantidade),
        codigoBarras: e.codigoBarras ?? '',
        alturaCm: e.alturaCm != null ? String(e.alturaCm) : '',
        larguraCm: e.larguraCm != null ? String(e.larguraCm) : '',
        comprimentoCm: e.comprimentoCm != null ? String(e.comprimentoCm) : '',
      })),
      enderecosEstoque: ((p.enderecosEstoque as Array<{
        endereco: string
        tipo?: string | null
        minimo?: number | null
        capacidade?: number | null
      }>) ?? []).map((e) => ({
        endereco: e.endereco,
        tipo: e.tipo === 'picking' || e.tipo === 'pulmao' ? e.tipo : '',
        minimo: e.minimo != null ? String(e.minimo) : '',
        capacidade: e.capacidade != null ? String(e.capacidade) : '',
      })),
      nomeCompra: (p.nomeCompra as string | null) ?? '',
      precoCusto: p.precoCusto != null ? String(p.precoCusto) : '',
      estoqueMinimo: p.estoqueMinimo != null ? String(p.estoqueMinimo) : '',
      estoqueMaximo: p.estoqueMaximo != null ? String(p.estoqueMaximo) : '',
      prazoReposicaoDias: p.prazoReposicaoDias != null ? String(p.prazoReposicaoDias) : '',
      precoVenda: p.precoVenda != null ? String(p.precoVenda) : '',
      fornecedores: ((p.fornecedores as Array<{
        fornecedorPessoaId: string
        codigoFornecedor: string | null
        multiploEntrada: number | null
        multiplicadorEntrada: number | null
        unidadeEntrada: string | null
      }>) ?? []).map((f) => ({
        fornecedorPessoaId: f.fornecedorPessoaId,
        codigoFornecedor: f.codigoFornecedor ?? '',
        multiploEntrada: f.multiploEntrada != null ? String(f.multiploEntrada) : '',
        multiplicadorEntrada:
          f.multiplicadorEntrada != null ? String(f.multiplicadorEntrada) : '',
        unidadeEntrada: f.unidadeEntrada ?? '',
      })),
      similares: (p.similares as ProdutoSimilarItem[]) ?? [],
      agruparSimilaresRuptura: (p.agruparSimilaresRuptura as boolean) ?? false,
      ncm: (p.ncm as string | null) ?? '',
      codigoOrigem: (p.codigoOrigem as string | null) ?? '',
    }
  }

  async function carregarProdutoNoForm(produtoId: string) {
    const { data } = await clienteHttp.get(`/produtos/${produtoId}`)
    const p = data.produto
    setForm(produtoApiParaForm(p))
    setIdEmEdicao(p.id)
    setAbaAtiva('principal')
    setFotoComprimida(null)
    setRemoverFoto(false)
    setUrlFotoAtual(p.urlFotoPrincipal ?? null)
    setErro('')
    setMensagemEnderecosProduto('')
    resetarStatus()
    return p
  }

  async function abrirVisualizacao(produto: { id: string }) {
    try {
      await carregarProdutoNoForm(produto.id)
      setModoEdicao(false)
      setModoVisualizacao(true)
      setModalAberto(true)
    } catch {
      setErro('Erro ao carregar produto.')
    }
  }

  useEffect(() => {
    if (deepLinkProcessado.current) return
    if (carregandoSessao || !estaAutenticado) return
    if (modalAberto) return

    const produtoId = searchParams.get('id')?.trim()
    if (!produtoId) return

    const abaQuery = searchParams.get('aba')?.trim()
    const abaDeepLink =
      abaQuery && (ORDEM_ABAS as readonly string[]).includes(abaQuery)
        ? abaQuery
        : null

    deepLinkProcessado.current = true
    void (async () => {
      try {
        await carregarProdutoNoForm(produtoId)
        if (abaDeepLink) setAbaAtiva(abaDeepLink)
        setModoEdicao(false)
        setModoVisualizacao(true)
        setModalAberto(true)
      } catch {
        setErro('Produto não encontrado.')
      } finally {
        router.replace('/produtos')
      }
    })()
    // eslint-disable-next-line react-hooks/exhaustive-deps -- deep-link one-shot
  }, [carregandoSessao, estaAutenticado, searchParams, modalAberto, router])

  function alternarParaEdicao() {
    if (!podeEditar) return
    setModoVisualizacao(false)
    setModoEdicao(true)
    setErro('')
  }

  function montarPayload() {
    const sobEncomenda = form.tipoEntrega === 'sob_encomenda'
    return {
      ...(modoEdicao ? { sku: normalizarSkuProduto(form.sku) } : {}),
      ativo: form.ativo,
      nomeVenda: form.nomeVenda.trim(),
      marca: form.marca.trim(),
      unidade: form.unidade.trim(),
      caracteristicas: form.caracteristicas.trim() || undefined,
      tipoEntrega: form.tipoEntrega || undefined,
      ...(sobEncomenda
        ? {
            diasParaEntrega: int(form.diasParaEntrega),
            dataValidadePreco: form.dataValidadePreco || undefined,
          }
        : {}),
      entregaNoAto: form.entregaNoAto,
      entregaARetirar: form.entregaARetirar,
      entregar: form.entregar,
      entregaPorEncomenda: form.entregaPorEncomenda,
      flagDevolucao: form.flagDevolucao,
      controlaEstoque: true,
      flagComissao: form.flagComissao,
      permiteEstoqueNegativo: form.permiteEstoqueNegativo,
      bloqueadoCompra: form.bloqueadoCompra,
      bloqueadoVenda: form.bloqueadoVenda,
      desativarAoZerarEstoque: form.desativarAoZerarEstoque,
      codigoBarras: form.codigoBarras.trim() || undefined,
      pesoKg: num(form.pesoKg),
      alturaCm: num(form.alturaCm),
      larguraCm: num(form.larguraCm),
      comprimentoCm: num(form.comprimentoCm),
      capacidadeEmpilhamento: int(form.capacidadeEmpilhamento),
      normaPalete: form.normaPalete.trim() || undefined,
      multiploVenda: num(form.multiploVenda) ?? 1,
      permiteVendaFracionada: form.permiteVendaFracionada,
      unidadeEntregaMultiploVenda: form.unidadeEntregaMultiploVenda.trim() || undefined,
      embalagensMaster: form.embalagensMaster
        .map((e, ordem) => {
          const quantidade = num(e.quantidade)
          if (quantidade === undefined || quantidade <= 0) return null
          return {
            quantidade,
            codigoBarras: e.codigoBarras.trim() || undefined,
            alturaCm: num(e.alturaCm),
            larguraCm: num(e.larguraCm),
            comprimentoCm: num(e.comprimentoCm),
            ordem,
          }
        })
        .filter((e): e is NonNullable<typeof e> => e !== null),
      enderecosEstoque: form.enderecosEstoque
        .filter((e) => e.endereco.trim())
        .map((e, ordem) => enderecoEstoqueParaGravar(e, ordem)),
      nomeCompra: form.nomeCompra.trim() || undefined,
      precoCusto: num(form.precoCusto),
      precoVenda: num(form.precoVenda),
      estoqueMinimo: form.estoqueMinimo.trim() ? num(form.estoqueMinimo) : null,
      estoqueMaximo: form.estoqueMaximo.trim() ? num(form.estoqueMaximo) : null,
      prazoReposicaoDias: form.prazoReposicaoDias.trim() ? Math.round(num(form.prazoReposicaoDias) ?? 0) : null,
      fornecedores: form.fornecedores
        .filter((f) => f.fornecedorPessoaId.trim())
        .map((f, ordem) => ({
          fornecedorPessoaId: f.fornecedorPessoaId,
          codigoFornecedor: f.codigoFornecedor.trim() || undefined,
          multiploEntrada: num(f.multiploEntrada),
          multiplicadorEntrada: num(f.multiplicadorEntrada),
          unidadeEntrada: f.unidadeEntrada.trim() || undefined,
          ordem,
        })),
      similaresIds: form.similares.map((s) => s.id),
      agruparSimilaresRuptura: form.agruparSimilaresRuptura,
      ncm: form.ncm.replace(/\D/g, '') || undefined,
      codigoOrigem: form.codigoOrigem || undefined,
    }
  }

  async function enviarFoto(produtoId: string) {
    if (removerFoto) {
      await clienteHttp.delete(`/produtos/${produtoId}/foto`)
      return
    }
    if (!fotoComprimida) return
    await clienteHttp.post(`/produtos/${produtoId}/foto`, {
      principal: fotoComprimida.principal.dataUrl,
      miniatura: fotoComprimida.miniatura.dataUrl,
      larguraPrincipal: fotoComprimida.principal.largura,
      alturaPrincipal: fotoComprimida.principal.altura,
      larguraMiniatura: fotoComprimida.miniatura.largura,
      alturaMiniatura: fotoComprimida.miniatura.altura,
    })
  }

  async function aoSalvar(e?: FormEvent) {
    e?.preventDefault()
    if (modoVisualizacao) return

    const { todasValidas, primeiraAbaComErro } = validarTodasAsAbas()
    if (!todasValidas) {
      // As seções recolhidas abrem para o campo com problema ficar à vista.
      setSecoesFechadas([])
      setErro(pendenciasObrigatorias[0]?.texto ?? (primeiraAbaComErro ? mensagemErroDaAba(primeiraAbaComErro) : 'Revise os campos obrigatórios.'))
      return
    }

    setSalvando(true)
    setErro('')
    try {
      const payload = sanitizarPayload(montarPayload())
      let produtoId = idEmEdicao

      if (modoEdicao) {
        await clienteHttp.put(`/produtos/${idEmEdicao}`, payload)
        setMensagem('Produto atualizado.')
      } else {
        const { data } = await clienteHttp.post('/produtos', payload)
        produtoId = data.produto.id
        setMensagem('Produto criado.')
      }

      if (fotoComprimida || removerFoto) {
        await enviarFoto(produtoId)
      } else if (
        veioDeDuplicacao &&
        produtoIdFotoOrigem &&
        urlFotoAtual &&
        !modoEdicao
      ) {
        await clienteHttp.post(
          `/produtos/${produtoId}/foto/copiar-de/${produtoIdFotoOrigem}`
        )
      }

      setModalAberto(false)
      setModoVisualizacao(false)
      setVeioDeDuplicacao(false)
      setProdutoIdFotoOrigem('')
      await carregar()
    } catch (err: unknown) {
      setErro(extrairMensagemApi(err, 'Erro ao salvar produto'))
    } finally {
      setSalvando(false)
    }
  }

  async function aoSalvarEnderecosNesteProduto() {
    if (!modoEdicao || !idEmEdicao || camposDesabilitados) return
    if (haEnderecoEstoqueDuplicado(form.enderecosEstoque)) {
      setErro('Este endereço já está em outra linha.')
      return
    }
    setSalvandoEnderecosProduto(true)
    setMensagemEnderecosProduto('')
    setErro('')
    try {
      const enderecosEstoque = form.enderecosEstoque
        .filter((e) => e.endereco.trim())
        .map((e, ordem) => enderecoEstoqueParaGravar(e, ordem))
      await clienteHttp.put(`/produtos/${idEmEdicao}/enderecos-estoque`, { enderecosEstoque })
      setMensagemEnderecosProduto('Gravado neste produto.')
    } catch (err: unknown) {
      setErro(extrairMensagemApi(err, 'Não foi possível salvar os endereços neste produto.'))
    } finally {
      setSalvandoEnderecosProduto(false)
    }
  }

  async function alternarAtivo(produto: { id: string; ativo: boolean }) {
    try {
      await clienteHttp.patch(`/produtos/${produto.id}/ativo`, { ativo: !produto.ativo })
      if (modalAberto && idEmEdicao === produto.id) {
        setForm((f) => ({ ...f, ativo: !produto.ativo }))
      }
      await carregar()
    } catch (err: unknown) {
      setErro(extrairMensagemApi(err, 'Erro ao alterar status'))
    }
  }

  async function alternarAtivoVisualizacao() {
    if (!idEmEdicao) return
    try {
      const novoAtivo = !form.ativo
      await clienteHttp.patch(`/produtos/${idEmEdicao}/ativo`, { ativo: novoAtivo })
      setForm((f) => ({ ...f, ativo: novoAtivo }))
      setMensagem(novoAtivo ? 'Produto reativado.' : 'Produto desativado.')
      await carregar()
    } catch (err: unknown) {
      setErro(extrairMensagemApi(err, 'Erro ao alterar status'))
    }
  }

  const somenteLeitura = modoVisualizacao
  const podeSalvar = !somenteLeitura && (modoEdicao ? podeEditar : podeCriar)
  const camposDesabilitados = somenteLeitura || !podeSalvar

  function alternarSecao(secao: SecaoRecolhivel) {
    setSecoesFechadas((atual) => (atual.includes(secao) ? atual.filter((s) => s !== secao) : [...atual, secao]))
  }

  function alternarTodasAsSecoes() {
    setSecoesFechadas((atual) => (atual.length === SECOES_RECOLHIVEIS.length ? [] : [...SECOES_RECOLHIVEIS]))
  }

  /** Abre a seção (se estiver recolhida), rola até o campo e põe o foco nele. */
  function irParaCampo(destino: { alvo: string; secao?: SecaoRecolhivel }) {
    if (destino.secao) setSecoesFechadas((atual) => atual.filter((s) => s !== destino.secao))
    setTimeout(() => {
      const elemento = document.getElementById(destino.alvo)
      if (!elemento) return
      elemento.scrollIntoView({ block: 'center', behavior: 'smooth' })
      const seletor = 'input:not([type=hidden]):not(:disabled), select:not(:disabled), textarea:not(:disabled), button:not(:disabled)'
      const foco = elemento.matches(seletor) ? elemento : elemento.querySelector<HTMLElement>(seletor)
      foco?.focus({ preventScroll: true })
    }, 60)
  }

  const tituloModal = modoVisualizacao
    ? `Visualizar produto: ${form.nomeVenda || '—'}`
    : modoEdicao
      ? `Editar produto: ${form.nomeVenda || '—'}`
      : veioDeDuplicacao
        ? 'Duplicar produto'
        : 'Novo produto'

  const flagsEntregaPermitida: { campo: keyof FormProduto; rotulo: string }[] = [
    { campo: 'entregaNoAto', rotulo: 'No ato' },
    { campo: 'entregaARetirar', rotulo: 'A retirar' },
    { campo: 'entregar', rotulo: 'Entregar' },
    { campo: 'entregaPorEncomenda', rotulo: 'Por encomenda' },
  ]

  // "Bloqueado para compra" fica na seção de compras.
  const flagsVenda: { campo: keyof FormProduto; rotulo: string }[] = [
    { campo: 'flagDevolucao', rotulo: 'Aceita devolução' },
    { campo: 'flagComissao', rotulo: 'Sujeito à comissão' },
    { campo: 'bloqueadoVenda', rotulo: 'Bloqueado para venda' },
    { campo: 'desativarAoZerarEstoque', rotulo: 'Desativar ao zerar o estoque' },
  ]

  const skuSomenteLeitura = !modoEdicao || camposDesabilitados
  const erroCodigoBarras =
    form.codigoBarras.trim() && !codigoBarrasGtinValido(form.codigoBarras)
      ? MENSAGEM_CODIGO_BARRAS_INVALIDO
      : form.codigoBarras.trim() &&
          !validarCodigosBarrasInternos(
            coletarCodigosBarrasProduto(form.codigoBarras, form.embalagensMaster)
          )
        ? MENSAGEM_CODIGO_BARRAS_DUPLICADO_NO_PRODUTO
        : undefined
  const errosEmbalagensMaster = calcularErrosEmbalagensMaster(
    form.codigoBarras,
    form.embalagensMaster
  )
  const errosFornecedores = calcularErrosFornecedores(form.unidade, form.fornecedores)
  const multiploVendaNum = num(form.multiploVenda)
  const erroMultiploVenda =
    multiploVendaNum === undefined || multiploVendaNum <= 0
      ? 'Múltiplo de venda deve ser maior que zero.'
      : !form.permiteVendaFracionada &&
          Math.abs(multiploVendaNum - Math.round(multiploVendaNum)) >= 1e-9
        ? 'Quando não permite venda fracionada, o múltiplo de venda deve ser um número inteiro.'
        : undefined
  const minimoNum = num(form.estoqueMinimo)
  const maximoNum = num(form.estoqueMaximo)
  const erroReposicao =
    minimoNum != null && maximoNum != null && maximoNum < minimoNum ? 'O estoque máximo não pode ser menor que o mínimo.' : undefined
  const ncmForaDoCadastro =
    !!form.ncm.trim() && ncmsCadastrados.length > 0 && !ncmsCadastrados.some((n) => n.codigo === form.ncm.replace(/\D/g, ''))
  const erroNcm =
    form.ncm.trim() && !/^\d{8}$/.test(form.ncm.replace(/\D/g, ''))
      ? MENSAGEM_NCM_INVALIDO
      : ncmForaDoCadastro
        ? 'Este NCM não está cadastrado (ou está inativo). Escolha um da lista ou cadastre em Configurações › Fiscal › NCM.'
        : undefined

  // O que falta para cadastrar: as obrigatórias são as mesmas regras de sempre (antes, uma por aba).
  const temFoto = !!fotoComprimida || (!removerFoto && !!urlFotoAtual)
  const precoCustoNum = num(form.precoCusto)
  const precoVendaNum = num(form.precoVenda)
  const pesoNum = num(form.pesoKg)
  const pendencias: PendenciaProduto[] = []
  const falta = (id: string, texto: string, alvo: string, obrigatoria: boolean, secao?: SecaoRecolhivel) =>
    pendencias.push({ id, texto, alvo, obrigatoria, secao })
  if (form.nomeVenda.trim().length < 2) falta('nome', 'Informe o nome de venda.', 'produto-nome-venda', true)
  if (!form.marca.trim()) falta('marca', 'Escolha a marca.', 'campo-marca-produto', true)
  if (!form.unidade.trim()) falta('unidade', 'Escolha a unidade de medida.', 'campo-unidade-produto', true)
  if (erroMultiploVenda) falta('multiplo', erroMultiploVenda, 'produto-multiplo-venda', true, 'venda')
  if (erroCodigoBarras) falta('codigo-barras', erroCodigoBarras, 'produto-codigo-barras', true, 'estoque')
  if (
    Object.keys(errosEmbalagensMaster).length > 0 ||
    form.embalagensMaster.some((e) => {
      const qtd = num(e.quantidade)
      return (e.codigoBarras.trim() && !codigoBarrasGtinValido(e.codigoBarras)) || (e.quantidade.trim() && !(qtd !== undefined && qtd > 0))
    })
  ) {
    falta('embalagens', 'Revise as embalagens master (quantidade ou código de barras).', 'bloco-embalagens-master', true, 'estoque')
  }
  if (haEnderecoEstoqueDuplicado(form.enderecosEstoque)) {
    falta('enderecos', 'Há endereço de estoque repetido em mais de uma linha.', 'bloco-enderecos-estoque', true, 'estoque')
  }
  if (form.fornecedores.some((f) => !f.fornecedorPessoaId.trim())) {
    falta('fornecedor-vazio', 'Escolha o fornecedor em cada linha (ou remova a linha vazia).', 'bloco-fornecedores', true, 'compras')
  } else if (Object.keys(errosFornecedores).length > 0) {
    falta('fornecedores', 'Revise a unidade e a quantidade por embalagem dos fornecedores.', 'bloco-fornecedores', true, 'compras')
  }
  if (erroReposicao) falta('reposicao', erroReposicao, 'produto-estoque-maximo', true, 'compras')
  if (form.ncm.trim() && !/^\d{8}$/.test(form.ncm.replace(/\D/g, ''))) falta('ncm', MENSAGEM_NCM_INVALIDO, 'produto-ncm', true)
  else if (erroNcm) falta('ncm', erroNcm, 'produto-ncm', false)
  if (!formularioValido && !pendencias.some((p) => p.obrigatoria)) {
    falta('revisar', 'Revise os campos marcados em vermelho.', 'secao-produto', true)
  }
  if (!temFoto) falta('foto', 'Adicione a foto do produto.', 'produto-foto-botao', false)
  if (podeCampoPrecoVenda && !(precoVendaNum !== undefined && precoVendaNum > 0)) {
    falta('preco-venda', 'Informe o preço de venda (ou deixe para a Precificação).', 'produto-preco-venda', false)
  }
  if (podeCampoFiscal && !form.ncm.trim()) falta('sem-ncm', 'Escolha o NCM (necessário para a nota fiscal).', 'produto-ncm', false)
  if (podeCampoLogistica && !(pesoNum !== undefined && pesoNum > 0)) {
    falta('peso', 'Informe o peso (usado no frete pela rota).', 'produto-peso-kg', false, 'estoque')
  }
  if (form.tipoEntrega === 'sob_encomenda' && !form.diasParaEntrega.trim()) {
    falta('dias-entrega', 'Informe os dias para entrega (sob encomenda).', 'produto-dias-para-entrega', false, 'venda')
  }
  const pendenciasObrigatorias = pendencias.filter((p) => p.obrigatoria)

  const secaoProdutoCompleta = form.nomeVenda.trim().length >= 2 && !!form.marca.trim() && !!form.unidade.trim()
  const secaoPrecoCompleta = precoVendaNum !== undefined && precoVendaNum > 0 && !!form.ncm.trim() && !erroNcm
  const textoMargem =
    precoCustoNum !== undefined && precoCustoNum > 0 && precoVendaNum !== undefined && precoVendaNum > 0
      ? `Margem de ${(((precoVendaNum - precoCustoNum) / precoVendaNum) * 100).toFixed(1).replace('.', ',')}% · lucro de ${formatarReais(precoVendaNum - precoCustoNum)} por ${form.unidade.trim() || 'unidade'}.`
      : 'Informe o custo e a venda para ver a margem.'
  const resumoVenda = `${form.tipoEntrega === 'sob_encomenda' ? 'Sob encomenda' : 'Pronta entrega'} · múltiplo ${form.multiploVenda.trim() || '1'}`
  const qtdEmbalagens = form.embalagensMaster.filter((e) => e.quantidade.trim()).length
  const qtdEnderecos = form.enderecosEstoque.filter((e) => e.endereco.trim()).length
  const resumoEstoque = `${pesoNum !== undefined && pesoNum > 0 ? `${form.pesoKg.trim()} kg` : 'Sem peso'} · ${qtdEmbalagens} ${qtdEmbalagens === 1 ? 'embalagem master' : 'embalagens master'} · ${qtdEnderecos} ${qtdEnderecos === 1 ? 'endereço' : 'endereços'}`
  const qtdFornecedores = form.fornecedores.filter((f) => f.fornecedorPessoaId.trim()).length
  const resumoCompras = `${qtdFornecedores} ${qtdFornecedores === 1 ? 'fornecedor' : 'fornecedores'} · ${form.similares.length} ${form.similares.length === 1 ? 'similar' : 'similares'}`
  const fotoDaPrevia = fotoComprimida?.miniatura.dataUrl ?? (removerFoto ? null : resolverUrlUpload(urlFotoAtual))
  const detalheDaPrevia = [
    form.sku.trim(),
    form.marca.trim(),
    precoVendaNum !== undefined && precoVendaNum > 0 ? `${formatarReais(precoVendaNum)}${form.unidade.trim() ? ` / ${form.unidade.trim()}` : ''}` : '',
  ]
    .filter(Boolean)
    .join(' · ')

  const listaExibida = lista
  const paginaAtual = pagina
  const listaPaginada = listaExibida

  return (
    <div className="min-w-0 space-y-6">
      <TituloPagina caminho="Cadastros > Produtos">Cadastro de Produtos</TituloPagina>

      {mensagem && (
        <p className="rounded-md bg-primary/10 px-3 py-2 text-sm text-primary">{mensagem}</p>
      )}
      {erro && !modalAberto && (
        <p className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">{erro}</p>
      )}

      <CardPadrao
        titulo="Produtos"
        acoes={
          podeCriar && (
            <div className="flex flex-wrap gap-2">
              <Button type="button" variant="outline" onClick={abrirModalDuplicarDoHeader}>
                <Copy className="mr-1 size-4" />
                Duplicar
              </Button>
              <BotaoPrimario type="button" onClick={abrirNovo}>
                <Plus className="mr-1 size-4 inline" />
                Novo produto
              </BotaoPrimario>
            </div>
          )
        }
      >
        <div className="mb-4 max-w-sm">
          <InputPadrao
            rotulo="Buscar"
            value={busca}
            onChange={(e) => setBusca(e.target.value)}
            placeholder="Nome, código, marca ou código de barras..."
          />
        </div>

        <div className="relative min-h-[280px] overflow-x-auto rounded-lg border border-border bg-card">
          {carregandoLista && (
            <div
              className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-3 bg-background/85 px-4 backdrop-blur-[1px]"
              role="status"
              aria-live="polite"
              aria-busy="true"
            >
              <Loader2 className="size-8 animate-spin text-primary" aria-hidden />
              <div className="max-w-sm text-center">
                <p className="text-sm font-medium text-foreground">
                  Carregando produtos...
                </p>
                <p className="mt-1 text-xs text-muted-foreground">
                  Aguarde o retorno da página atual.
                </p>
              </div>
            </div>
          )}
          <table className="w-full min-w-[720px] text-sm">
            <thead>
              <tr className="border-b border-border bg-muted/40 text-left text-muted-foreground">
                <th className="px-4 py-3 font-medium w-16">Foto</th>
                <CabecalhoColunaOrdenavel className="px-4 py-3" rotulo="Código" coluna="sku" ordenacao={ordenacao} onOrdenar={alternarOrdenacao} />
                <CabecalhoColunaOrdenavel className="px-4 py-3" rotulo="Nome" coluna="nome" ordenacao={ordenacao} onOrdenar={alternarOrdenacao} />
                <CabecalhoColunaOrdenavel className="px-4 py-3" rotulo="Marca" coluna="marca" ordenacao={ordenacao} onOrdenar={alternarOrdenacao} />
                <CabecalhoColunaOrdenavel className="px-4 py-3" rotulo="Unidade" coluna="unidade" ordenacao={ordenacao} onOrdenar={alternarOrdenacao} />
                <CabecalhoColunaOrdenavel className="px-4 py-3" rotulo="Situação" coluna="situacao" ordenacao={ordenacao} onOrdenar={alternarOrdenacao} />
                <th className="px-2 py-3" />
              </tr>
            </thead>
            <tbody>
              {carregandoLista && <LinhasSkeletonTabela colunas={7} linhas={8} />}
              {!carregandoLista && listaExibida.length === 0 && (
                <tr>
                  <td colSpan={7} className="px-4 py-8 text-center text-muted-foreground">
                    Nenhum produto encontrado.
                  </td>
                </tr>
              )}
              {!carregandoLista &&
                listaPaginada.map((p: {
                  id: string
                  sku: string | null
                  nomeVenda: string
                  marca: string | null
                  unidade: string
                  ativo: boolean
                  urlFotoMiniatura?: string | null
                }) => (
                  <tr
                    key={p.id}
                    className="cursor-pointer border-b border-border hover:bg-muted/30"
                    onClick={() => abrirVisualizacao(p)}
                  >
                    <td className="px-4 py-2">
                      {urlFoto(p.urlFotoMiniatura) ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={urlFoto(p.urlFotoMiniatura)!}
                          alt=""
                          className="size-10 rounded object-cover"
                        />
                      ) : (
                        <div className="size-10 rounded bg-muted" />
                      )}
                    </td>
                    <td className="px-4 py-2">{p.sku ?? '—'}</td>
                    <td className="px-4 py-2 font-medium">{p.nomeVenda}</td>
                    <td className="px-4 py-2">{p.marca ?? '—'}</td>
                    <td className="px-4 py-2">{p.unidade}</td>
                    <td className="px-4 py-2">
                      <BadgeStatus variante={p.ativo ? 'ativo' : 'inativo'}>
                        {p.ativo ? 'Ativo' : 'Inativo'}
                      </BadgeStatus>
                    </td>
                    <td className="px-2 py-2" onClick={(e) => e.stopPropagation()}>
                      <div className="flex flex-wrap justify-end gap-1">
                        {podeDesativar && (
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            onClick={() => alternarAtivo(p)}
                          >
                            {p.ativo ? 'Desativar' : 'Reativar'}
                          </Button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>

        <ControlesPaginacao
          total={totalLista}
          pagina={paginaAtual}
          itensPorPagina={itensPorPagina}
          onPaginaChange={setPagina}
          onItensPorPaginaChange={setItensPorPagina}
        />
      </CardPadrao>

      <Modal
        aberto={modalDuplicarAberto}
        aoFechar={fecharModalDuplicar}
        titulo="Duplicar produto"
        descricao="Escolha o produto origem e informe o nome do novo. Configurações e foto serão copiadas; SKU e códigos de barras serão gerados depois."
        largura="md"
        rodape={
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={fecharModalDuplicar}>
              Cancelar
            </Button>
            <BotaoPrimario
              type="submit"
              form="form-duplicar-produto"
              disabled={
                duplicando ||
                !produtoIdParaDuplicar ||
                !nomeDuplicacao.trim()
              }
            >
              {duplicando ? 'Carregando...' : 'Continuar'}
            </BotaoPrimario>
          </div>
        }
      >
        <form id="form-duplicar-produto" onSubmit={confirmarDuplicacao} className="space-y-4">
          <ComboboxProduto
            rotulo="Produto a duplicar *"
            produtos={produtosParaDuplicar}
            valor={produtoIdParaDuplicar}
            aoMudar={aoSelecionarProdutoOrigem}
            aoBuscar={buscarProdutosDuplicar}
            carregandoBusca={carregandoCatalogoDuplicar}
            disabled={duplicando}
          />
          {carregandoCatalogoDuplicar && (
            <p className="text-sm text-muted-foreground">Buscando produtos...</p>
          )}
          <InputPadrao
            rotulo="Nome de venda *"
            value={nomeDuplicacao}
            maxLength={60}
            onChange={(e) =>
              setNomeDuplicacao(e.target.value.toUpperCase())
            }
            placeholder="Nome do novo produto"
            disabled={duplicando}
          />
        </form>
      </Modal>

      <Modal
        aberto={modalAberto}
        aoFechar={fecharModal}
        titulo={tituloModal}
        descricao={
          modoVisualizacao ? 'Consulta dos dados cadastrados (somente leitura)' : undefined
        }
        largura="6xl"
        manterPosicao={!modoVisualizacao}
        alturaMinimaConteudo={!modoVisualizacao ? 'min-h-[420px]' : undefined}
        rodape={
          modoVisualizacao ? (
            <RodapeModalVisualizacao
              aoFechar={fecharModal}
              aoEditar={alternarParaEdicao}
              podeEditar={podeEditar}
              aoAlternarStatus={alternarAtivoVisualizacao}
              podeDesativar={podeDesativar}
              registroAtivo={form.ativo}
            />
          ) : (
            <div className="space-y-2">
              {!formularioValido && pendenciasObrigatorias.length > 0 && (
                <p id="produto-motivo-nao-salva" className="text-sm text-destructive" role="status">
                  Ainda não dá para salvar: {pendenciasObrigatorias[0].texto}
                  {pendenciasObrigatorias.length > 1 ? ` (e mais ${pendenciasObrigatorias.length - 1})` : ''}
                </p>
              )}
              <RodapeModalFormulario
                formId="form-produto"
                rotuloSalvar={modoEdicao ? 'Salvar' : 'Cadastrar produto'}
                salvando={salvando}
                podeSalvar={formularioValido && podeSalvar}
                titleSalvar={tituloComAtalho(
                  modoEdicao ? 'Salvar' : 'Cadastrar produto',
                  teclaSalvar
                )}
                desabilitado={salvando}
              />
            </div>
          )
        }
      >
        {!modoVisualizacao && erro && (
          <div className="mb-4 rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive" role="alert">
            <p>{erro}</p>
          </div>
        )}

        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_17rem]">
          <form id="form-produto" onSubmit={aoSalvar} className="min-w-0 space-y-4">
            <SecaoProduto id="secao-produto" titulo="1. O produto" selo={secaoProdutoCompleta ? 'Completo' : 'Incompleto'} seloOk={secaoProdutoCompleta} somenteLeitura={somenteLeitura}>
              <div className="grid gap-4 sm:grid-cols-[9rem_minmax(0,1fr)]">
                <CampoFotoProduto
                  urlAtual={removerFoto ? null : urlFotoAtual}
                  disabled={camposDesabilitados}
                  classeMiniatura="sm:col-start-1 sm:row-start-1"
                  classeRecorte="sm:col-span-2 sm:row-start-2"
                  aoComprimir={(r) => {
                    setFotoComprimida(r)
                    setRemoverFoto(false)
                  }}
                  aoRemover={() => {
                    setFotoComprimida(null)
                    setRemoverFoto(true)
                    setUrlFotoAtual(null)
                  }}
                />
                <div className="min-w-0 space-y-4 sm:col-start-2 sm:row-start-1">
                  <InputPadrao
                    rotulo="Nome de venda *"
                    id="produto-nome-venda"
                    name="nome-venda"
                    value={form.nomeVenda}
                    maxLength={60}
                    onChange={(e) =>
                      setForm((f) => ({ ...f, nomeVenda: e.target.value.toUpperCase() }))
                    }
                    disabled={camposDesabilitados}
                  />
                  <div id="campo-marca-produto" className="min-w-0">
                    <ComboboxMarca
                      rotulo="Marca *"
                      valor={form.marca}
                      aoMudar={(marca) => setForm((f) => ({ ...f, marca: marca.toUpperCase() }))}
                      disabled={camposDesabilitados}
                    />
                  </div>
                  <div className="grid items-end gap-4 sm:grid-cols-[10rem_12rem_auto]">
                    <InputPadrao
                      rotulo="Código"
                      id="produto-sku"
                      name="sku"
                      value={form.sku}
                      onChange={(e) => setForm((f) => ({ ...f, sku: e.target.value }))}
                      disabled={skuSomenteLeitura}
                      placeholder={modoEdicao || modoVisualizacao ? undefined : 'Gerado ao cadastrar'}
                    />
                    <div id="campo-unidade-produto" className="min-w-0">
                      <SelecaoUnidadeMedida
                        valor={form.unidade}
                        aoMudar={(sigla) => setForm((f) => ({ ...f, unidade: sigla }))}
                        disabled={camposDesabilitados}
                      />
                    </div>
                  <div className="flex items-center gap-2 pb-2">
                    <Checkbox
                      id="produto-ativo"
                      name="ativo"
                      checked={form.ativo}
                      onCheckedChange={(v) => setForm((f) => ({ ...f, ativo: v === true }))}
                      disabled={camposDesabilitados}
                    />
                    <Label htmlFor="produto-ativo" className="cursor-pointer text-sm font-normal">
                      Ativo
                    </Label>
                  </div>
                  </div>
                </div>
                <div className="sm:col-span-2">
                  <TextareaPadrao
                    rotulo="Características"
                    id="produto-caracteristicas"
                    name="caracteristicas"
                    value={form.caracteristicas}
                    maxLength={2000}
                    onChange={(e) => setForm((f) => ({ ...f, caracteristicas: e.target.value }))}
                    disabled={camposDesabilitados}
                    rows={4}
                  />
                </div>
              </div>
            </SecaoProduto>

            <SecaoProduto id="secao-preco" titulo="2. Preço e fiscal" selo={secaoPrecoCompleta ? 'Completo' : erroNcm ? 'Revise o NCM' : 'Incompleto'} seloOk={secaoPrecoCompleta} somenteLeitura={somenteLeitura}>
              <div className="grid gap-4 sm:grid-cols-2">
                <InputPadrao
                  rotulo="Preço de custo"
                  id="produto-preco-custo"
                  name="preco-custo"
                  value={form.precoCusto}
                  onChange={(e) =>
                    setForm((f) => ({
                      ...f,
                      precoCusto: e.target.value.replace(/[^\d,.]/g, ''),
                    }))
                  }
                  disabled={camposDesabilitados || !podeCampoPrecoCusto}
                  placeholder={podeCampoPrecoCusto ? 'Opcional. Sugere preço no pedido de compra' : 'Seu acesso não permite alterar'}
                  inputMode="decimal"
                />
                <InputPadrao
                  rotulo="Preço de venda"
                  id="produto-preco-venda"
                  name="preco-venda"
                  value={form.precoVenda}
                  onChange={(e) =>
                    setForm((f) => ({
                      ...f,
                      precoVenda: e.target.value.replace(/[^\d,.]/g, ''),
                    }))
                  }
                  disabled={camposDesabilitados || !podeCampoPrecoVenda}
                  placeholder={podeCampoPrecoVenda ? 'Opcional. Gravado pela Precificação' : 'Seu acesso não permite alterar'}
                  inputMode="decimal"
                />
              </div>
              <p id="produto-margem" className="text-xs text-muted-foreground">
                {textoMargem}
              </p>
              <fieldset disabled={!podeCampoFiscal} className="m-0 min-w-0 space-y-4 border-0 p-0">
                {!podeCampoFiscal && (
                  <p className="rounded-md border border-border bg-muted/40 p-2 text-sm text-muted-foreground" role="status">
                    Seu acesso não permite alterar os campos fiscais. Os valores aparecem só para consulta.
                  </p>
                )}
                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <label htmlFor="produto-ncm" className="text-sm font-medium">
                      NCM
                    </label>
                    <select
                      id="produto-ncm"
                      name="ncm"
                      value={form.ncm.replace(/\D/g, '')}
                      onChange={(e) => setForm((f) => ({ ...f, ncm: e.target.value }))}
                      disabled={camposDesabilitados}
                      aria-invalid={!!erroNcm}
                      className={classesCampo}
                    >
                      <option value="">Sem NCM</option>
                      {ncmForaDoCadastro && (
                        <option value={form.ncm.replace(/\D/g, '')}>{formatarNcm(form.ncm)} — não cadastrado</option>
                      )}
                      {ncmsCadastrados.map((n) => (
                        <option key={n.codigo} value={n.codigo}>
                          {formatarNcm(n.codigo)} — {n.descricao}
                        </option>
                      ))}
                    </select>
                    {erroNcm ? (
                      <p className="text-sm text-destructive" role="alert">
                        {erroNcm}
                      </p>
                    ) : (
                      <p className="text-xs text-muted-foreground">
                        Só aparecem os NCMs cadastrados em Configurações › Fiscal › NCM.
                      </p>
                    )}
                  </div>
                  <div className="space-y-1.5">
                    <label htmlFor="produto-codigo-origem" className="text-sm font-medium">
                      Código de origem
                    </label>
                    <select
                      id="produto-codigo-origem"
                      name="codigo-origem"
                      value={form.codigoOrigem}
                      onChange={(e) => setForm((f) => ({ ...f, codigoOrigem: e.target.value }))}
                      disabled={camposDesabilitados}
                      className={classesCampo}
                    >
                      <option value="">Selecione</option>
                      {ORIGENS_FISCAIS.map((o) => (
                        <option key={o.value} value={o.value}>
                          {o.label}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              </fieldset>
            </SecaoProduto>

            <SecaoProduto
              id="secao-venda"
              titulo="3. Venda e entrega"
              resumo={resumoVenda}
              aberta={!secoesFechadas.includes('venda')}
              aoAlternar={() => alternarSecao('venda')}
              somenteLeitura={somenteLeitura}
            >
              <fieldset className="m-0 min-w-0 space-y-3 border-0 p-0">
                <legend className="text-sm font-medium">Tipo de entrega</legend>
                <div className="flex flex-wrap gap-6">
                  <label className="flex items-center gap-2 text-sm">
                    <input
                      type="radio"
                      id="produto-tipo-entrega-pronta"
                      name="tipoEntrega"
                      value="pronta_entrega"
                      checked={form.tipoEntrega === 'pronta_entrega'}
                      onChange={() =>
                        setForm((f) => ({
                          ...f,
                          tipoEntrega: 'pronta_entrega',
                          diasParaEntrega: '',
                          dataValidadePreco: '',
                        }))
                      }
                      disabled={camposDesabilitados}
                      className="size-4"
                    />
                    Pronta entrega
                  </label>
                  <label className="flex items-center gap-2 text-sm">
                    <input
                      type="radio"
                      id="produto-tipo-entrega-encomenda"
                      name="tipoEntrega"
                      value="sob_encomenda"
                      checked={form.tipoEntrega === 'sob_encomenda'}
                      onChange={() => setForm((f) => ({ ...f, tipoEntrega: 'sob_encomenda' }))}
                      disabled={camposDesabilitados}
                      className="size-4"
                    />
                    Sob encomenda
                  </label>
                </div>
                {form.tipoEntrega === 'sob_encomenda' && (
                  <div className="grid gap-4 sm:grid-cols-2">
                    <InputPadrao
                      rotulo="Dias p/ entrega"
                      id="produto-dias-para-entrega"
                      name="dias-para-entrega"
                      value={form.diasParaEntrega}
                      onChange={(e) =>
                        setForm((f) => ({ ...f, diasParaEntrega: e.target.value.replace(/\D/g, '') }))
                      }
                      disabled={camposDesabilitados}
                      placeholder="Ex.: 7"
                      inputMode="numeric"
                    />
                    <InputPadrao
                      rotulo="Dt. validade do preço"
                      id="produto-data-validade-preco"
                      name="data-validade-preco"
                      type="date"
                      value={form.dataValidadePreco}
                      onChange={(e) => setForm((f) => ({ ...f, dataValidadePreco: e.target.value }))}
                      disabled={camposDesabilitados}
                    />
                  </div>
                )}
              </fieldset>

              <fieldset className="m-0 min-w-0 space-y-2 border-0 p-0">
                <legend className="text-sm font-medium">
                  Tipo de entrega permitido
                  <span className="ml-1 font-normal text-muted-foreground">(o que o vendedor pode escolher no orçamento)</span>
                </legend>
                <div className="flex flex-wrap gap-4">
                  {flagsEntregaPermitida.map(({ campo, rotulo }) => (
                    <label key={campo} htmlFor={`produto-${campo}`} className="flex items-center gap-2 text-sm">
                      <Checkbox
                        id={`produto-${campo}`}
                        name={campo}
                        checked={form[campo] as boolean}
                        onCheckedChange={(v) => setForm((f) => ({ ...f, [campo]: v === true }))}
                        disabled={camposDesabilitados}
                      />
                      {rotulo}
                    </label>
                  ))}
                </div>
              </fieldset>

              <fieldset disabled={!podeCampoLogistica} className="m-0 min-w-0 space-y-2 border-0 p-0">
                <legend className="text-sm font-medium">
                  Múltiplo e venda fracionada{!podeCampoLogistica ? ' — seu acesso não permite alterar' : ''}
                </legend>
                <div className="grid gap-4 sm:grid-cols-3">
                  <div className="min-w-0">
                    <InputPadrao
                      rotulo="Múltiplo de venda"
                      id="produto-multiplo-venda"
                      name="multiplo-venda"
                      value={form.multiploVenda}
                      onChange={(e) =>
                        setForm((f) => ({
                          ...f,
                          multiploVenda: e.target.value.replace(/[^\d,.]/g, ''),
                        }))
                      }
                      disabled={camposDesabilitados}
                      inputMode="decimal"
                      mensagemDeErro={erroMultiploVenda}
                      placeholder="Ex.: 1 ou 1,93"
                    />
                    <p className="mt-1 text-xs text-muted-foreground">
                      Ex.: 6 se só vende de 6 em 6; 1,93 para piso.
                    </p>
                  </div>
                  <div className="min-w-0 space-y-1.5">
                    <label htmlFor="produto-permite-venda-fracionada" className="text-sm font-medium">
                      Permite venda fracionada?
                    </label>
                    <select
                      id="produto-permite-venda-fracionada"
                      name="permite-venda-fracionada"
                      value={form.permiteVendaFracionada ? 'sim' : 'nao'}
                      onChange={(e) => setForm((f) => ({ ...f, permiteVendaFracionada: e.target.value === 'sim' }))}
                      disabled={camposDesabilitados}
                      className={classesCampo}
                    >
                      <option value="nao">Não</option>
                      <option value="sim">Sim</option>
                    </select>
                    <p className="text-xs text-muted-foreground">
                      Não = só inteiros; Sim = aceita decimal (ex. m²).
                    </p>
                  </div>
                  <div id="campo-unidade-entrega-multiplo" className="min-w-0">
                    <SelecaoUnidadeMedida
                      rotulo="Unidade de entrega do múltiplo de venda"
                      valor={form.unidadeEntregaMultiploVenda}
                      aoMudar={(sigla) =>
                        setForm((f) => ({ ...f, unidadeEntregaMultiploVenda: sigla }))
                      }
                      disabled={camposDesabilitados}
                    />
                    <p className="mt-1 text-xs text-muted-foreground">
                      Unidade logística da conversão (ex.: CX), usada com as embalagens master.
                    </p>
                  </div>
                </div>
              </fieldset>

              <fieldset className="m-0 min-w-0 space-y-2 border-0 p-0">
                <legend className="text-sm font-medium">Outros parâmetros</legend>
                <div className="flex flex-wrap gap-4">
                  {flagsVenda.map(({ campo, rotulo }) => (
                    <label key={campo} htmlFor={`produto-${campo}`} className="flex items-center gap-2 text-sm">
                      <Checkbox
                        id={`produto-${campo}`}
                        name={campo}
                        checked={form[campo] as boolean}
                        onCheckedChange={(v) => setForm((f) => ({ ...f, [campo]: v === true }))}
                        disabled={camposDesabilitados}
                      />
                      {rotulo}
                    </label>
                  ))}
                </div>
              </fieldset>
            </SecaoProduto>

            <SecaoProduto
              id="secao-estoque"
              titulo="4. Estoque e logística"
              resumo={resumoEstoque}
              aberta={!secoesFechadas.includes('estoque')}
              aoAlternar={() => alternarSecao('estoque')}
              somenteLeitura={somenteLeitura}
            >
              <fieldset disabled={!podeCampoLogistica} className="m-0 min-w-0 space-y-4 border-0 p-0">
                {!podeCampoLogistica && (
                  <p className="rounded-md border border-border bg-muted/40 p-2 text-sm text-muted-foreground" role="status">
                    Seu acesso não permite alterar os campos de logística. Os valores aparecem só para consulta.
                  </p>
                )}
                <div className="space-y-1">
                  <label htmlFor="produto-permitir-estoque-negativo" className="flex items-center gap-2 text-sm font-medium">
                    <Checkbox
                      id="produto-permitir-estoque-negativo"
                      name="permitir-estoque-negativo"
                      checked={form.permiteEstoqueNegativo}
                      onCheckedChange={(v) => setForm((f) => ({ ...f, permiteEstoqueNegativo: v === true }))}
                      disabled={camposDesabilitados}
                    />
                    Permitir estoque negativo
                  </label>
                  <p className="text-xs text-muted-foreground">
                    Desmarcado: o orçamento só vira pedido se houver estoque disponível deste produto.
                  </p>
                </div>
                <div className="grid gap-4 sm:grid-cols-2">
                  <InputPadrao
                    rotulo="Código de barras unidade"
                    id="produto-codigo-barras"
                    name="codigo-barras"
                    value={form.codigoBarras}
                    onChange={(e) =>
                      setForm((f) => ({
                        ...f,
                        codigoBarras: filtrarEntradaCodigoBarras(e.target.value),
                      }))
                    }
                    disabled={camposDesabilitados}
                    mensagemDeErro={erroCodigoBarras}
                    placeholder="EAN-13 ou DUN-14"
                  />
                  <InputPadrao
                    rotulo="Peso unitário (kg)"
                    id="produto-peso-kg"
                    name="peso-kg"
                    value={form.pesoKg}
                    onChange={(e) => setForm((f) => ({ ...f, pesoKg: e.target.value }))}
                    disabled={camposDesabilitados}
                    placeholder="Peso unitário com embalagem"
                    inputMode="decimal"
                  />
                </div>
                <div className="grid gap-4 sm:grid-cols-3">
                  <InputPadrao
                    rotulo="Altura unitária (cm)"
                    id="produto-altura-cm"
                    name="altura-cm"
                    value={form.alturaCm}
                    onChange={(e) => setForm((f) => ({ ...f, alturaCm: e.target.value }))}
                    disabled={camposDesabilitados}
                    inputMode="decimal"
                  />
                  <InputPadrao
                    rotulo="Largura unitária (cm)"
                    id="produto-largura-cm"
                    name="largura-cm"
                    value={form.larguraCm}
                    onChange={(e) => setForm((f) => ({ ...f, larguraCm: e.target.value }))}
                    disabled={camposDesabilitados}
                    inputMode="decimal"
                  />
                  <InputPadrao
                    rotulo="Comprimento unitário (cm)"
                    id="produto-comprimento-cm"
                    name="comprimento-cm"
                    value={form.comprimentoCm}
                    onChange={(e) => setForm((f) => ({ ...f, comprimentoCm: e.target.value }))}
                    disabled={camposDesabilitados}
                    inputMode="decimal"
                  />
                </div>
                <div className="grid gap-4 sm:grid-cols-2">
                  <InputPadrao
                    rotulo="Capacidade de empilhamento em pallet"
                    id="produto-capacidade-empilhamento"
                    name="capacidade-empilhamento"
                    value={form.capacidadeEmpilhamento}
                    onChange={(e) =>
                      setForm((f) => ({ ...f, capacidadeEmpilhamento: e.target.value }))
                    }
                    disabled={camposDesabilitados}
                  />
                  <InputPadrao
                    rotulo="Norma de palete"
                    id="produto-norma-palete"
                    name="norma-palete"
                    value={form.normaPalete}
                    onChange={(e) => setForm((f) => ({ ...f, normaPalete: e.target.value }))}
                    disabled={camposDesabilitados}
                  />
                </div>

                <div id="bloco-embalagens-master" className="space-y-3 rounded-lg border border-border p-4">
                  <ListaEmbalagensMaster
                    itens={form.embalagensMaster}
                    aoMudar={(itens) => setForm((f) => ({ ...f, embalagensMaster: itens }))}
                    disabled={camposDesabilitados}
                    errosPorIndice={errosEmbalagensMaster}
                  />
                </div>

                <div id="bloco-enderecos-estoque">
                  <ListaEnderecosEstoque
                    itens={form.enderecosEstoque}
                    aoMudar={(itens) => {
                      setForm((f) => ({ ...f, enderecosEstoque: itens }))
                      setMensagemEnderecosProduto('')
                    }}
                    disabled={camposDesabilitados}
                    podeSalvarNesteProduto={modoEdicao && podeEditar && !modoVisualizacao}
                    salvandoNesteProduto={salvandoEnderecosProduto}
                    mensagemNesteProduto={mensagemEnderecosProduto}
                    aoSalvarNesteProduto={aoSalvarEnderecosNesteProduto}
                  />
                </div>
              </fieldset>
            </SecaoProduto>

            <SecaoProduto
              id="secao-compras"
              titulo="5. Compras e reposição"
              resumo={resumoCompras}
              aberta={!secoesFechadas.includes('compras')}
              aoAlternar={() => alternarSecao('compras')}
              somenteLeitura={somenteLeitura}
            >
              <InputPadrao
                rotulo="Nome de compra"
                id="produto-nome-compra"
                name="nome-compra"
                value={form.nomeCompra}
                onChange={(e) => setForm((f) => ({ ...f, nomeCompra: e.target.value }))}
                disabled={camposDesabilitados}
                placeholder="Opcional. Em branco, utiliza o nome de venda"
              />
              <label htmlFor="produto-bloqueadoCompra" className="flex items-center gap-2 text-sm">
                <Checkbox
                  id="produto-bloqueadoCompra"
                  name="bloqueadoCompra"
                  checked={form.bloqueadoCompra}
                  onCheckedChange={(v) => setForm((f) => ({ ...f, bloqueadoCompra: v === true }))}
                  disabled={camposDesabilitados}
                />
                Bloqueado para compra
              </label>
              <fieldset disabled={!podeCampoReposicao} className="space-y-2 rounded-lg border border-border p-4">
                <legend className="px-1 text-sm font-medium">Reposição (usado na Sugestão de compras){!podeCampoReposicao ? ' — seu acesso não permite alterar' : ''}</legend>
                <div className="grid gap-4 sm:grid-cols-3">
                  <InputPadrao
                    rotulo="Estoque mínimo"
                    id="produto-estoque-minimo"
                    name="estoque-minimo"
                    value={form.estoqueMinimo}
                    onChange={(e) => setForm((f) => ({ ...f, estoqueMinimo: e.target.value.replace(/[^\d,.]/g, '') }))}
                    disabled={camposDesabilitados}
                    placeholder="Opcional"
                    inputMode="decimal"
                    mensagemDeErro={erroReposicao}
                  />
                  <InputPadrao
                    rotulo="Estoque máximo"
                    id="produto-estoque-maximo"
                    name="estoque-maximo"
                    value={form.estoqueMaximo}
                    onChange={(e) => setForm((f) => ({ ...f, estoqueMaximo: e.target.value.replace(/[^\d,.]/g, '') }))}
                    disabled={camposDesabilitados}
                    placeholder="Opcional"
                    inputMode="decimal"
                  />
                  <InputPadrao
                    rotulo="Prazo de reposição (dias)"
                    id="produto-prazo-reposicao-dias"
                    name="prazo-reposicao-dias"
                    value={form.prazoReposicaoDias}
                    onChange={(e) => setForm((f) => ({ ...f, prazoReposicaoDias: e.target.value.replace(/\D/g, '').slice(0, 3) }))}
                    disabled={camposDesabilitados}
                    placeholder="Em branco = do fornecedor ou da tela"
                    inputMode="numeric"
                  />
                </div>
                <p className="text-xs text-muted-foreground">
                  Prazo de reposição = dias que o fornecedor leva para entregar este produto. Tem prioridade sobre o do fornecedor e o da tela.
                </p>
              </fieldset>
              <div id="bloco-fornecedores">
                <ListaFornecedoresProduto
                  itens={form.fornecedores}
                  opcoesFornecedores={fornecedores}
                  aoMudar={(fornecedoresItens) =>
                    setForm((f) => {
                      let unidadeLogistica = f.unidadeEntregaMultiploVenda
                      for (const fr of fornecedoresItens) {
                        unidadeLogistica = sugerirUnidadeLogisticaDeEntrada({
                          unidadeVenda: f.unidade,
                          unidadeLogisticaAtual: unidadeLogistica,
                          unidadeEntrada: fr.unidadeEntrada,
                        })
                      }
                      return {
                        ...f,
                        fornecedores: fornecedoresItens,
                        unidadeEntregaMultiploVenda: unidadeLogistica,
                      }
                    })
                  }
                  disabled={camposDesabilitados}
                  errosPorIndice={errosFornecedores}
                />
              </div>
              <SelecaoProdutosSimilares
                selecionados={form.similares}
                aoMudar={(similares) => setForm((f) => ({ ...f, similares }))}
                excluirId={idEmEdicao || undefined}
                disabled={camposDesabilitados}
              />
              <div className="space-y-2 rounded-lg border border-border p-4">
                <p className="text-sm font-medium">Análise de rupturas</p>
                <label htmlFor="produto-agrupar-similares-ruptura" className="flex items-center gap-2 text-sm">
                  <Checkbox
                    id="produto-agrupar-similares-ruptura"
                    name="agrupar-similares-ruptura"
                    checked={form.agruparSimilaresRuptura}
                    onCheckedChange={(v) =>
                      setForm((f) => ({ ...f, agruparSimilaresRuptura: v === true }))
                    }
                    disabled={camposDesabilitados}
                  />
                  Permitir agrupar similares nas verificações de ruptura de estoque
                </label>
              </div>
            </SecaoProduto>
          </form>

          <aside className="min-w-0 space-y-4 lg:sticky lg:top-0 lg:self-start" aria-label="Resumo do produto">
            <div className="rounded-lg border border-border p-4">
              <p className="text-sm font-medium">Como aparece na venda</p>
              <div className="mt-3 flex items-center gap-3">
                {fotoDaPrevia ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={fotoDaPrevia} alt="" className="size-12 shrink-0 rounded object-cover" />
                ) : (
                  <div className="size-12 shrink-0 rounded bg-muted" aria-hidden />
                )}
                <div className="min-w-0">
                  <p id="produto-previa-nome" className="break-words text-sm font-medium">
                    {form.nomeVenda.trim() || 'Nome do produto'}
                  </p>
                  <p id="produto-previa-detalhe" className="text-xs text-muted-foreground">
                    {detalheDaPrevia || 'Sem código, marca ou preço ainda'}
                  </p>
                </div>
              </div>
            </div>

            {!modoVisualizacao && (
              <div className="rounded-lg border border-border p-4" id="produto-o-que-falta">
                <p className="text-sm font-medium">
                  O que falta{pendencias.length ? ` (${pendencias.length})` : ''}
                </p>
                {pendencias.length === 0 ? (
                  <p className="mt-2 text-sm text-primary" role="status">
                    Nada falta. Pode {modoEdicao ? 'salvar' : 'cadastrar'}.
                  </p>
                ) : (
                  <ul className="mt-2 space-y-2">
                    {pendencias.map((p) => (
                      <li key={p.id}>
                        <button
                          type="button"
                          name={`pendencia-${p.id}`}
                          onClick={() => irParaCampo(p)}
                          className="w-full rounded-md border border-border px-3 py-2 text-left text-sm hover:bg-muted/40"
                        >
                          {p.texto}
                          <span className={cn('block text-xs', p.obrigatoria ? 'text-destructive' : 'text-muted-foreground')}>
                            {p.obrigatoria ? 'Obrigatório · ir para o campo' : 'Recomendado · ir para o campo'}
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}

            <Button type="button" name="alternar-secoes-produto" variant="outline" className="w-full" onClick={alternarTodasAsSecoes}>
              {secoesFechadas.length === SECOES_RECOLHIVEIS.length ? 'Abrir todas as seções' : 'Recolher as seções 3 a 5'}
            </Button>
          </aside>
        </div>
      </Modal>
    </div>
  )
}

export default function PaginaProdutos() {
  return (
    <ProtegerRota chaveDaPagina="produtos">
      <Suspense fallback={<p className="text-sm text-muted-foreground">Carregando…</p>}>
        <ConteudoDaPagina />
      </Suspense>
    </ProtegerRota>
  )
}
