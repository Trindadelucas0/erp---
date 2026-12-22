'use client'

import { FormEvent, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import { useRouterComTransicao as useRouter } from '@/components/compartilhado/provedor-transicao-telas'
import { Copy, Loader2, Plus } from 'lucide-react'
import {
  ComboboxProduto,
  type ProdutoOpcao,
} from '@/components/pedidos-compra/combobox-produto'
import { clienteHttp } from '@/services/api'
import { resolverUrlUpload } from '@/lib/resolver-url-upload'
import { ProtegerRota } from '@/components/compartilhado/proteger-rota'
import { RodapeModalVisualizacao } from '@/components/compartilhado/rodape-modal-visualizacao'
import { RodapeModalFormulario } from '@/components/compartilhado/rodape-modal-formulario'
import { IndicadorEtapasModal } from '@/components/compartilhado/indicador-etapas-modal'
import {
  tituloComAtalho,
  useTeclaDaAcao,
} from '@/components/compartilhado/provedor-de-atalhos'
import { useLiberacao, usePermissao } from '@/hooks/use-permissao'
import { useSessaoDoUsuario } from '@/components/compartilhado/sessao-do-usuario'
import { useValidacaoDeAbas, type ConfigDeAba } from '@/hooks/use-validacao-de-abas'
import { CardPadrao } from '@/components/ui/card-padrao'
import { TituloPagina } from '@/components/ui/titulo-pagina'
import { Abas } from '@/components/ui/abas'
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
import { SelectPadrao } from '@/components/ui/select-padrao'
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
import { lerNumeroBr, numeroIlegivel, textoDoNumero } from '@/lib/numero-brasileiro'
import { somenteAlterado } from '@/lib/alteracoes-do-cadastro'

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

const num = (v: string): number | undefined => lerNumeroBr(v) ?? undefined

function int(v: string): number | undefined {
  const n = lerNumeroBr(v)
  return n == null ? undefined : Math.round(n)
}

/** Nome do primeiro campo numérico preenchido com algo que não é número ('' quando está tudo certo). */
function numeroIlegivelNoForm(form: FormProduto): string {
  const campos: [string, string | undefined][] = [
    ['Dias para entrega', form.diasParaEntrega],
    ['Peso', form.pesoKg],
    ['Altura', form.alturaCm],
    ['Largura', form.larguraCm],
    ['Comprimento', form.comprimentoCm],
    ['Capacidade de empilhamento', form.capacidadeEmpilhamento],
    ['Preço de custo', form.precoCusto],
    ['Preço de venda', form.precoVenda],
    ['Estoque mínimo', form.estoqueMinimo],
    ['Estoque máximo', form.estoqueMaximo],
    ['Prazo de reposição', form.prazoReposicaoDias],
    ...form.embalagensMaster.flatMap((e, i): [string, string | undefined][] => [
      [`Altura da embalagem ${i + 1}`, e.alturaCm],
      [`Largura da embalagem ${i + 1}`, e.larguraCm],
      [`Comprimento da embalagem ${i + 1}`, e.comprimentoCm],
    ]),
    ...form.enderecosEstoque.flatMap((e, i): [string, string | undefined][] => [
      [`Mínimo do endereço ${i + 1}`, e.minimo],
      [`Capacidade do endereço ${i + 1}`, e.capacidade],
    ]),
    ...form.fornecedores.flatMap((f, i): [string, string | undefined][] => [
      [`Múltiplo de entrada do fornecedor ${i + 1}`, f.multiploEntrada],
      [`Quantidade por embalagem do fornecedor ${i + 1}`, f.multiplicadorEntrada],
    ]),
  ]
  return campos.find(([, valor]) => numeroIlegivel(valor))?.[0] ?? ''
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
  const [abaAtiva, setAbaAtiva] = useState('principal')
  const [salvando, setSalvando] = useState(false)
  const [salvandoEnderecosProduto, setSalvandoEnderecosProduto] = useState(false)
  const [mensagemEnderecosProduto, setMensagemEnderecosProduto] = useState('')
  const [mensagem, setMensagem] = useState('')
  const [erro, setErro] = useState('')
  /** Produto recém-criado cuja foto falhou: quem cadastra mas não edita ainda pode mandá-la. */
  const [fotoPendenteDe, setFotoPendenteDe] = useState('')
  const [fotoComprimida, setFotoComprimida] = useState<ResultadoCompressaoProduto | null>(null)
  const [removerFoto, setRemoverFoto] = useState(false)
  const [urlFotoAtual, setUrlFotoAtual] = useState<string | null>(null)
  // Foto escolhida mas ainda no recorte, sem "Usar esta foto".
  const [recorteAberto, setRecorteAberto] = useState(false)
  /** Como o produto estava ao abrir: no salvar só vai o que mudou em relação a isto. */
  const payloadOriginal = useRef<Record<string, unknown>>({})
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

  const {
    statusDasAbas,
    validarTodasAsAbas,
    validarAba,
    marcarAbaVisitada,
    resetarStatus,
    abaLiberada,
  } = useValidacaoDeAbas(configAbas)

  const teclaSalvar = useTeclaDaAcao('salvar')

  const formularioValido = useMemo(
    () => configAbas.every((aba) => aba.validar()),
    [configAbas]
  )

  useEffect(() => {
    if (modalAberto && !modoVisualizacao) validarTodasAsAbas()
  }, [form, modalAberto, modoVisualizacao, validarTodasAsAbas])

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
        // Sem a sugestão, o código fica em branco: o servidor dá o próximo ao cadastrar.
        setForm((f) => ({ ...f, sku: '' }))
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
      diasParaEntrega: textoDoNumero(p.diasParaEntrega),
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
      pesoKg: textoDoNumero(p.pesoKg),
      alturaCm: textoDoNumero(p.alturaCm),
      larguraCm: textoDoNumero(p.larguraCm),
      comprimentoCm: textoDoNumero(p.comprimentoCm),
      capacidadeEmpilhamento:
        textoDoNumero(p.capacidadeEmpilhamento),
      normaPalete: (p.normaPalete as string | null) ?? '',
      multiploVenda: p.multiploVenda != null ? textoDoNumero(p.multiploVenda) : '1',
      permiteVendaFracionada: (p.permiteVendaFracionada as boolean) ?? false,
      unidadeEntregaMultiploVenda: (p.unidadeEntregaMultiploVenda as string | null) ?? '',
      embalagensMaster: ((p.embalagensMaster as Array<{
        quantidade: number
        codigoBarras: string | null
        alturaCm: number | null
        larguraCm: number | null
        comprimentoCm: number | null
      }>) ?? []).map((e) => ({
        quantidade: textoDoNumero(e.quantidade),
        codigoBarras: e.codigoBarras ?? '',
        alturaCm: textoDoNumero(e.alturaCm),
        larguraCm: textoDoNumero(e.larguraCm),
        comprimentoCm: textoDoNumero(e.comprimentoCm),
      })),
      enderecosEstoque: ((p.enderecosEstoque as Array<{
        endereco: string
        tipo?: string | null
        minimo?: number | null
        capacidade?: number | null
      }>) ?? []).map((e) => ({
        endereco: e.endereco,
        tipo: e.tipo === 'picking' || e.tipo === 'pulmao' ? e.tipo : '',
        minimo: textoDoNumero(e.minimo),
        capacidade: textoDoNumero(e.capacidade),
      })),
      nomeCompra: (p.nomeCompra as string | null) ?? '',
      precoCusto: textoDoNumero(p.precoCusto),
      estoqueMinimo: textoDoNumero(p.estoqueMinimo),
      estoqueMaximo: textoDoNumero(p.estoqueMaximo),
      prazoReposicaoDias: textoDoNumero(p.prazoReposicaoDias),
      precoVenda: textoDoNumero(p.precoVenda),
      fornecedores: ((p.fornecedores as Array<{
        fornecedorPessoaId: string
        codigoFornecedor: string | null
        multiploEntrada: number | null
        multiplicadorEntrada: number | null
        unidadeEntrada: string | null
      }>) ?? []).map((f) => ({
        fornecedorPessoaId: f.fornecedorPessoaId,
        codigoFornecedor: f.codigoFornecedor ?? '',
        multiploEntrada: textoDoNumero(f.multiploEntrada),
        multiplicadorEntrada:
          textoDoNumero(f.multiplicadorEntrada),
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
    const formCarregado = produtoApiParaForm(p)
    setForm(formCarregado)
    payloadOriginal.current = { ...montarPayload(formCarregado, true), controlaEstoque: p.controlaEstoque }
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

  function montarPayload(form: FormProduto, comSku: boolean) {
    const sobEncomenda = form.tipoEntrega === 'sob_encomenda'
    return {
      ...(comSku ? { sku: normalizarSkuProduto(form.sku) } : {}),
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

  /** A foto escolhida na tela ou, em produto duplicado, a do produto de origem. */
  async function gravarFoto(produtoId: string) {
    if (fotoComprimida || (removerFoto && modoEdicao)) await enviarFoto(produtoId)
    else if (veioDeDuplicacao && produtoIdFotoOrigem && urlFotoAtual) {
      await clienteHttp.post(`/produtos/${produtoId}/foto/copiar-de/${produtoIdFotoOrigem}`)
    }
  }

  /** Trocar de aba ou salvar com o recorte aberto perderia a foto: avisa e fica onde está. */
  function haFotoSemConfirmar(): boolean {
    if (!recorteAberto) return false
    setErro('A foto ainda não foi confirmada. Clique em “Usar esta foto” (ou em “Cancelar” no recorte) antes de continuar.')
    return true
  }

  async function aoSalvar(e?: FormEvent) {
    e?.preventDefault()
    if (modoVisualizacao || haFotoSemConfirmar()) return

    const { todasValidas, primeiraAbaComErro } = validarTodasAsAbas()
    if (!todasValidas) {
      if (primeiraAbaComErro) {
        setAbaAtiva(primeiraAbaComErro)
        setErro(mensagemErroDaAba(primeiraAbaComErro))
      }
      return
    }
    const ilegivel = numeroIlegivelNoForm(form)
    if (ilegivel) {
      setErro(`${ilegivel}: use só números (ex.: 1500 ou 1.500,50).`)
      return
    }

    setSalvando(true)
    setErro('')
    try {
      let produtoId = idEmEdicao
      let codigo = form.sku

      if (modoEdicao) {
        // Só o que mudou: o que outra pessoa alterou enquanto a tela estava aberta continua valendo.
        const payload = montarPayload(form, true)
        const mudancas = somenteAlterado(payloadOriginal.current, payload)
        if (Object.keys(mudancas).length) await clienteHttp.put(`/produtos/${idEmEdicao}`, mudancas)
        payloadOriginal.current = payload
        setMensagem('Produto atualizado.')
      } else {
        const { data } = await clienteHttp.post('/produtos', sanitizarPayload(montarPayload(form, false)))
        const novoIdDoProduto = data.produto.id as string
        produtoId = novoIdDoProduto
        codigo = (data.produto.sku as string | null) ?? ''
        // O produto já existe: se a foto falhar, salvar de novo edita este em vez de criar outro.
        const formSalvo = { ...form, sku: codigo }
        setForm(formSalvo)
        setIdEmEdicao(novoIdDoProduto)
        setModoEdicao(true)
        payloadOriginal.current = montarPayload(formSalvo, true)
        setMensagem('Produto criado.')
      }

      try {
        await gravarFoto(produtoId)
      } catch (err: unknown) {
        setMensagem('')
        if (!podeEditar) setFotoPendenteDe(produtoId)
        await carregar()
        setErro(
          `O produto foi salvo${codigo ? ` (código ${codigo})` : ''}, mas a foto não: ${extrairMensagemApi(err, 'erro ao enviar a foto')} ` +
            (podeEditar
              ? 'Clique em Salvar para tentar a foto de novo.'
              : 'Clique em “Tentar a foto de novo”.')
        )
        return
      }

      await fecharDepoisDeSalvar()
    } catch (err: unknown) {
      setErro(extrairMensagemApi(err, 'Erro ao salvar produto'))
    } finally {
      setSalvando(false)
    }
  }

  async function fecharDepoisDeSalvar() {
    setFotoPendenteDe('')
    setModalAberto(false)
    setModoVisualizacao(false)
    setVeioDeDuplicacao(false)
    setProdutoIdFotoOrigem('')
    await carregar()
  }

  /** Só a foto do produto que a pessoa acabou de criar: os outros campos seguem fechados para ela. */
  async function tentarFotoDeNovo() {
    if (haFotoSemConfirmar()) return
    setSalvando(true)
    setErro('')
    try {
      await gravarFoto(fotoPendenteDe)
      setMensagem('Produto criado, com a foto.')
      await fecharDepoisDeSalvar()
    } catch (err: unknown) {
      setErro(`A foto não foi gravada: ${extrairMensagemApi(err, 'erro ao enviar a foto')}`)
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
    const ilegivel = numeroIlegivelNoForm({ ...formVazio, enderecosEstoque: form.enderecosEstoque })
    if (ilegivel) {
      setErro(`${ilegivel}: use só números (ex.: 1500 ou 1.500,50).`)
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
      payloadOriginal.current = { ...payloadOriginal.current, enderecosEstoque }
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
        payloadOriginal.current = { ...payloadOriginal.current, ativo: !produto.ativo }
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
      payloadOriginal.current = { ...payloadOriginal.current, ativo: novoAtivo }
      setMensagem(novoAtivo ? 'Produto reativado.' : 'Produto desativado.')
      await carregar()
    } catch (err: unknown) {
      setErro(extrairMensagemApi(err, 'Erro ao alterar status'))
    }
  }

  const somenteLeitura = modoVisualizacao
  const podeSalvar = !somenteLeitura && (modoEdicao ? podeEditar : podeCriar)
  const camposDesabilitados = somenteLeitura || !podeSalvar
  const fotoPendente = !!fotoPendenteDe && fotoPendenteDe === idEmEdicao && !somenteLeitura

  const indiceAba = ORDEM_ABAS.indexOf(abaAtiva as (typeof ORDEM_ABAS)[number])
  const ehPrimeiraAba = indiceAba <= 0
  const ehUltimaAba = indiceAba >= ORDEM_ABAS.length - 1
  const etapaAtualLiberada = abaLiberada(abaAtiva)

  function irParaAbaAnterior() {
    if (haFotoSemConfirmar()) return
    setErro('')
    if (!ehPrimeiraAba) {
      setAbaAtiva(ORDEM_ABAS[indiceAba - 1])
    }
  }

  function irParaProximaAba() {
    if (!ehUltimaAba) {
      setAbaAtiva(ORDEM_ABAS[indiceAba + 1])
    }
  }

  function aoAvancar() {
    if (modoVisualizacao) {
      setErro('')
      irParaProximaAba()
      return
    }

    if (haFotoSemConfirmar()) return
    marcarAbaVisitada(abaAtiva)
    if (!validarAba(abaAtiva)) {
      setErro(mensagemErroDaAba(abaAtiva))
      return
    }

    setErro('')
    irParaProximaAba()
  }

  const tituloModal = modoVisualizacao
    ? `Visualizar produto: ${form.nomeVenda || '—'}`
    : modoEdicao
      ? `Editar produto: ${form.nomeVenda || '—'}`
      : veioDeDuplicacao
        ? 'Duplicar produto'
        : 'Novo produto'

  const abas = [
    { id: 'principal', rotulo: 'Principal', status: statusDasAbas.principal },
    { id: 'logistica', rotulo: 'Logística', status: statusDasAbas.logistica },
    { id: 'compras', rotulo: 'Compras', status: statusDasAbas.compras },
    { id: 'fiscal', rotulo: 'Fiscal', status: statusDasAbas.fiscal },
  ]

  const etapasModalProduto = abas.map(({ id, rotulo }) => ({ id, rotulo }))

  const flagsEntregaPermitida: { campo: keyof FormProduto; rotulo: string }[] = [
    { campo: 'entregaNoAto', rotulo: 'No ato' },
    { campo: 'entregaARetirar', rotulo: 'A retirar' },
    { campo: 'entregar', rotulo: 'Entregar' },
    { campo: 'entregaPorEncomenda', rotulo: 'Por encomenda' },
  ]

  const flagsBooleanos: { campo: keyof FormProduto; rotulo: string }[] = [
    { campo: 'flagDevolucao', rotulo: 'Aceita devolução' },
    { campo: 'flagComissao', rotulo: 'Sujeito à comissão' },
    { campo: 'bloqueadoCompra', rotulo: 'Bloqueado para compra' },
    { campo: 'desativarAoZerarEstoque', rotulo: 'Desativar ao zerar o estoque' },
    { campo: 'bloqueadoVenda', rotulo: 'Bloqueado para venda' },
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
        largura="4xl"
        manterPosicao={!modoVisualizacao}
        alturaMinimaConteudo={!modoVisualizacao ? 'min-h-[420px]' : undefined}
        rodape={
          modoVisualizacao ? (
            <RodapeModalVisualizacao
              aoFechar={fecharModal}
              aoAnterior={irParaAbaAnterior}
              aoProximo={aoAvancar}
              mostrarAnterior={!ehPrimeiraAba}
              mostrarProximo={!ehUltimaAba}
              rotuloProximo="Próximo →"
              aoEditar={alternarParaEdicao}
              podeEditar={podeEditar}
              aoAlternarStatus={alternarAtivoVisualizacao}
              podeDesativar={podeDesativar}
              registroAtivo={form.ativo}
            />
          ) : (
            <RodapeModalFormulario
              formId="form-produto"
              rotuloSalvar={modoEdicao ? 'Salvar' : 'Cadastrar produto'}
              salvando={salvando}
              podeSalvar={formularioValido && podeSalvar}
              titleSalvar={tituloComAtalho(
                modoEdicao ? 'Salvar' : 'Cadastrar produto',
                teclaSalvar
              )}
              aoAnterior={irParaAbaAnterior}
              mostrarAnterior={!ehPrimeiraAba}
              aoProximo={aoAvancar}
              mostrarProximo={!ehUltimaAba}
              podeProximo={etapaAtualLiberada}
              desabilitado={salvando}
            />
          )
        }
      >
        {!modoVisualizacao && (
          <IndicadorEtapasModal
            etapas={etapasModalProduto}
            etapaAtiva={abaAtiva}
            className="mb-4"
          />
        )}

        {!modoVisualizacao && erro && (
          <div role="alert" className="mb-4 rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">
            <p>{erro}</p>
          </div>
        )}

        {fotoPendente ? (
          <div role="status" className="mb-4 space-y-2 rounded-md border border-border bg-muted/40 px-3 py-2 text-sm">
            <p>
              O produto já está cadastrado; falta a foto. Você pode incluí-la até uma hora depois de criar o produto (dá para trocar a
              imagem na aba Principal). Os outros campos só mudam com quem edita produtos.
            </p>
            <Button type="button" name="tentar-foto-de-novo" className="min-h-11" disabled={salvando || (!fotoComprimida && !(veioDeDuplicacao && urlFotoAtual))} onClick={() => void tentarFotoDeNovo()}>
              Tentar a foto de novo
            </Button>
          </div>
        ) : null}

        {!modoVisualizacao &&
          !etapaAtualLiberada &&
          !ehUltimaAba &&
          !erro && (
            <p className="mb-4 text-xs text-muted-foreground">
              Preencha os campos obrigatórios desta etapa para continuar
            </p>
          )}

        <Abas
          abas={abas}
          abaAtiva={abaAtiva}
          aoMudar={(id) => {
            if (haFotoSemConfirmar()) return
            if (!modoVisualizacao) marcarAbaVisitada(abaAtiva)
            setErro('')
            setAbaAtiva(id)
          }}
          className="mb-5"
        />

        <form id="form-produto" onSubmit={aoSalvar}>
          <fieldset disabled={somenteLeitura} className="m-0 min-w-0 space-y-4 border-0 p-0">
          {abaAtiva === 'principal' && (
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="sm:col-span-2">
                <InputPadrao
                  rotulo="Nome de venda *"
                  value={form.nomeVenda}
                  maxLength={60}
                  onChange={(e) =>
                    setForm((f) => ({ ...f, nomeVenda: e.target.value.toUpperCase() }))
                  }
                  disabled={camposDesabilitados}
                />
              </div>
              {/* Enquanto o recorte da foto está aberto, o bloco ocupa a linha toda. */}
              <div className="min-w-0 space-y-3 has-[[data-recorte-foto]]:sm:col-span-2">
                <CampoFotoProduto
                  urlAtual={removerFoto ? null : (fotoComprimida?.principal.dataUrl ?? urlFotoAtual)}
                  aoMudarRecorte={setRecorteAberto}
                  disabled={camposDesabilitados && !fotoPendente}
                  aoComprimir={(r) => {
                    setFotoComprimida(r)
                    setRemoverFoto(false)
                  }}
                  aoRemover={() => {
                    setFotoComprimida(null)
                    setRemoverFoto(!fotoPendente)
                    setUrlFotoAtual(null)
                  }}
                />
              </div>
              <div className="flex flex-col gap-4">
                <div className="flex flex-wrap items-end gap-4">
                  <InputPadrao
                    rotulo="Código"
                    id="produto-codigo"
                    name="sku"
                    placeholder={modoEdicao ? 'Sem código' : 'Gerado ao cadastrar'}
                    value={form.sku}
                    onChange={(e) => setForm((f) => ({ ...f, sku: e.target.value }))}
                    disabled={skuSomenteLeitura}
                    className="min-w-[8rem] flex-1"
                  />
                  <div className="flex items-center gap-2 pb-2">
                    <Checkbox
                      id="produto-ativo"
                      checked={form.ativo}
                      onCheckedChange={(v) => setForm((f) => ({ ...f, ativo: v === true }))}
                      disabled={camposDesabilitados}
                    />
                    <Label htmlFor="produto-ativo" className="cursor-pointer text-sm font-normal">
                      Ativo
                    </Label>
                  </div>
                </div>
                <ComboboxMarca
                  valor={form.marca}
                  aoMudar={(marca) => setForm((f) => ({ ...f, marca: marca.toUpperCase() }))}
                  disabled={camposDesabilitados}
                />
                <SelecaoUnidadeMedida
                  valor={form.unidade}
                  aoMudar={(sigla) => setForm((f) => ({ ...f, unidade: sigla }))}
                  disabled={camposDesabilitados}
                />
              </div>
              <div className="sm:col-span-2">
                <TextareaPadrao
                  rotulo="Características"
                  value={form.caracteristicas}
                  maxLength={2000}
                  onChange={(e) => setForm((f) => ({ ...f, caracteristicas: e.target.value }))}
                  disabled={camposDesabilitados}
                  rows={6}
                />
              </div>
              <div className="sm:col-span-2 space-y-3 rounded-lg border border-border p-4">
                <p className="text-sm font-medium">Tipo de entrega</p>
                <div className="flex flex-wrap gap-6">
                  <label className="flex items-center gap-2 text-sm">
                    <input
                      type="radio"
                      name="tipoEntrega"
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
                      name="tipoEntrega"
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
                      value={form.diasParaEntrega}
                      onChange={(e) =>
                        setForm((f) => ({ ...f, diasParaEntrega: e.target.value.replace(/\D/g, '') }))
                      }
                      disabled={camposDesabilitados}
                      placeholder="Ex.: 7"
                    />
                    <InputPadrao
                      rotulo="Dt. validade do preço"
                      type="date"
                      value={form.dataValidadePreco}
                      onChange={(e) => setForm((f) => ({ ...f, dataValidadePreco: e.target.value }))}
                      disabled={camposDesabilitados}
                    />
                  </div>
                )}
              </div>

              <div className="sm:col-span-2 space-y-2">
                <p className="text-sm font-medium">
                  Tipo de entrega permitido
                  <span className="ml-1 font-normal text-muted-foreground">
                    (no ato; a retirar; entregar; por encomenda)
                  </span>
                </p>
                <div className="flex flex-wrap gap-4">
                  {flagsEntregaPermitida.map(({ campo, rotulo }) => (
                    <label key={campo} className="flex items-center gap-2 text-sm">
                      <Checkbox
                        checked={form[campo] as boolean}
                        onCheckedChange={(v) => setForm((f) => ({ ...f, [campo]: v === true }))}
                        disabled={camposDesabilitados}
                      />
                      {rotulo}
                    </label>
                  ))}
                </div>
              </div>

              <div className="sm:col-span-2 space-y-3">
                <p className="text-sm font-medium">Outros parâmetros</p>

                <div className="flex flex-wrap gap-4">
                  {flagsBooleanos.map(({ campo, rotulo }) => (
                    <label key={campo} className="flex items-center gap-2 text-sm">
                      <Checkbox
                        checked={form[campo] as boolean}
                        onCheckedChange={(v) => setForm((f) => ({ ...f, [campo]: v === true }))}
                        disabled={camposDesabilitados}
                      />
                      {rotulo}
                    </label>
                  ))}
                </div>
              </div>
            </div>
          )}

          {abaAtiva === 'logistica' && (
            <fieldset disabled={!podeCampoLogistica} className="m-0 min-w-0 space-y-4 border-0 p-0">
              {!podeCampoLogistica && (
                <p className="rounded-md border border-border bg-muted/40 p-2 text-sm text-muted-foreground" role="status">
                  Seu acesso não permite alterar a aba Logística. Os valores aparecem só para consulta.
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
                  rotulo="Peso unitário"
                  value={form.pesoKg}
                  onChange={(e) => setForm((f) => ({ ...f, pesoKg: e.target.value }))}
                  disabled={camposDesabilitados}
                  placeholder="Peso unitário com embalagem"
                />
                <InputPadrao
                  rotulo="Altura unitária (cm)"
                  value={form.alturaCm}
                  onChange={(e) => setForm((f) => ({ ...f, alturaCm: e.target.value }))}
                  disabled={camposDesabilitados}
                />
                <InputPadrao
                  rotulo="Largura unitária (cm)"
                  value={form.larguraCm}
                  onChange={(e) => setForm((f) => ({ ...f, larguraCm: e.target.value }))}
                  disabled={camposDesabilitados}
                />
                <InputPadrao
                  rotulo="Comprimento unitário (cm)"
                  value={form.comprimentoCm}
                  onChange={(e) => setForm((f) => ({ ...f, comprimentoCm: e.target.value }))}
                  disabled={camposDesabilitados}
                />
                <InputPadrao
                  rotulo="Capacidade de empilhamento em pallet"
                  value={form.capacidadeEmpilhamento}
                  onChange={(e) =>
                    setForm((f) => ({ ...f, capacidadeEmpilhamento: e.target.value }))
                  }
                  disabled={camposDesabilitados}
                />
                <InputPadrao
                  rotulo="Norma de palete"
                  value={form.normaPalete}
                  onChange={(e) => setForm((f) => ({ ...f, normaPalete: e.target.value }))}
                  disabled={camposDesabilitados}
                  className="sm:col-span-2"
                />
              </div>

              <div className="space-y-3 rounded-lg border border-border p-4">
                <div>
                  <p className="text-sm font-medium">Venda / embalagem</p>
                  <p className="text-xs text-muted-foreground">
                    Múltiplo, fracionado e unidade logística usados na conversão de embalagem.
                  </p>
                </div>
                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="min-w-0">
                    <InputPadrao
                      rotulo="Múltiplo de venda"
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
                  <div className="min-w-0">
                    <SelectPadrao
                      rotulo="Permite venda fracionada?"
                      valor={form.permiteVendaFracionada ? 'sim' : 'nao'}
                      aoMudar={(v) =>
                        setForm((f) => ({ ...f, permiteVendaFracionada: v === 'sim' }))
                      }
                      opcoes={[
                        { value: 'nao', label: 'Não' },
                        { value: 'sim', label: 'Sim' },
                      ]}
                      disabled={camposDesabilitados}
                    />
                    <p className="mt-1 text-xs text-muted-foreground">
                      Não = só inteiros; Sim = aceita decimal (ex. m²).
                    </p>
                  </div>
                  <div className="min-w-0 sm:col-span-2">
                    <SelecaoUnidadeMedida
                      rotulo="Unidade de entrega do múltiplo de venda"
                      valor={form.unidadeEntregaMultiploVenda}
                      aoMudar={(sigla) =>
                        setForm((f) => ({ ...f, unidadeEntregaMultiploVenda: sigla }))
                      }
                      disabled={camposDesabilitados}
                    />
                    <p className="mt-1 text-xs text-muted-foreground">
                      Unidade logística da conversão (ex.: CX). Usada com a embalagem/múltiplo
                      cadastrados para converter caixa → unidade.
                    </p>
                  </div>
                </div>
                <ListaEmbalagensMaster
                  itens={form.embalagensMaster}
                  aoMudar={(itens) => setForm((f) => ({ ...f, embalagensMaster: itens }))}
                  disabled={camposDesabilitados}
                  errosPorIndice={errosEmbalagensMaster}
                />
              </div>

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
            </fieldset>
          )}

          {abaAtiva === 'compras' && (
            <div className="space-y-4 pb-2">
              <InputPadrao
                rotulo="Nome de compra"
                value={form.nomeCompra}
                onChange={(e) => setForm((f) => ({ ...f, nomeCompra: e.target.value }))}
                disabled={camposDesabilitados}
                placeholder="Opcional. Em branco, utiliza o nome de venda"
              />
              <div className="grid gap-4 sm:grid-cols-2">
                <InputPadrao
                  rotulo="Preço de custo"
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
              <fieldset disabled={!podeCampoReposicao} className="space-y-2 rounded-lg border border-border p-4">
                <legend className="px-1 text-sm font-medium">Reposição (usado na Sugestão de compras){!podeCampoReposicao ? ' — seu acesso não permite alterar' : ''}</legend>
                <div className="grid gap-4 sm:grid-cols-3">
                  <InputPadrao
                    rotulo="Estoque mínimo"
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
                    name="estoque-maximo"
                    value={form.estoqueMaximo}
                    onChange={(e) => setForm((f) => ({ ...f, estoqueMaximo: e.target.value.replace(/[^\d,.]/g, '') }))}
                    disabled={camposDesabilitados}
                    placeholder="Opcional"
                    inputMode="decimal"
                  />
                  <InputPadrao
                    rotulo="Prazo de reposição (dias)"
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
              <SelecaoProdutosSimilares
                selecionados={form.similares}
                aoMudar={(similares) => setForm((f) => ({ ...f, similares }))}
                excluirId={idEmEdicao || undefined}
                disabled={camposDesabilitados}
              />
              <div className="space-y-2 rounded-lg border border-border p-4">
                <p className="text-sm font-medium">Análise de rupturas</p>
                <label className="flex items-center gap-2 text-sm">
                  <Checkbox
                    checked={form.agruparSimilaresRuptura}
                    onCheckedChange={(v) =>
                      setForm((f) => ({ ...f, agruparSimilaresRuptura: v === true }))
                    }
                    disabled={camposDesabilitados}
                  />
                  Permitir agrupar similares nas verificações de ruptura de estoque
                </label>
              </div>
            </div>
          )}

          {abaAtiva === 'fiscal' && (
            <fieldset disabled={!podeCampoFiscal} className="m-0 min-w-0 space-y-4 border-0 p-0">
              {!podeCampoFiscal && (
                <p className="rounded-md border border-border bg-muted/40 p-2 text-sm text-muted-foreground" role="status">
                  Seu acesso não permite alterar a aba Fiscal. Os valores aparecem só para consulta.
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
              <SelectPadrao
                rotulo="Código de origem"
                valor={form.codigoOrigem}
                aoMudar={(v) => setForm((f) => ({ ...f, codigoOrigem: v }))}
                opcoes={[
                  { value: '', label: 'Selecione' },
                  ...ORIGENS_FISCAIS.map((o) => ({ value: o.value, label: o.label })),
                ]}
                disabled={camposDesabilitados}
              />
            </div>
            </fieldset>
          )}
          </fieldset>
        </form>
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
