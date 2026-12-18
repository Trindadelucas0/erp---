'use client'

import { useCallback, useEffect, useMemo, useRef, useState, type ComponentProps } from 'react'
import { useRouterComTransicao as useRouter } from '@/components/compartilhado/provedor-transicao-telas'
import { ArrowLeft, Copy, Eraser, ImageIcon, MessageCircle, Percent, Plus, Printer, Sparkles, Trash2 } from 'lucide-react'
import { ModalImportarPedidoIa } from '@/components/orcamentos/modal-importar-pedido-ia'
import { createPortal } from 'react-dom'
import {
  OPCOES_PERIODO_ENTREGA,
  MENSAGEM_CLIENTE_SEM_CADASTRO,
  MENSAGEM_VENDA_PF_BLOQUEADA,
  PARAMETROS_VENDAS_PADRAO,
  ehPessoaFisica,
  erroVendaPessoaFisica,
  dataMaximaEntrega,
  erroAgendamentoEntrega,
  exigeAgendamento,
  hojeDataCivil,
  normalizarParametrosVendas,
  rotuloAgendamento,
  type ParametrosVendas,
} from '@/lib/entrega-agendada'
import { ModalFotoProduto, type FotoProdutoAberta } from '@/components/orcamentos/modal-foto-produto'
import { ModalEnviarWhatsapp, type EnvioWhatsapp } from '@/components/orcamentos/modal-enviar-whatsapp'
import { DocumentoOrcamento } from '@/components/orcamentos/documento-orcamento'
import type { DocumentoOrcamento as DadosDocumentoOrcamento, TelefoneEnvio } from '@/lib/orcamento-documento'
import { EntregaMapaOrcamento } from '@/components/orcamentos/entrega-mapa-orcamento'
import { AnexosContaReceber } from '@/components/contas-a-receber/anexos-conta-receber'
import { MenuAcoesLinha } from '@/components/compartilhado/menu-acoes-linha'
import { useSessaoDoUsuario } from '@/components/compartilhado/sessao-do-usuario'
import { ModalDescontoOrcamento } from '@/components/orcamentos/modal-desconto-orcamento'
import { ModalLiberacaoDesconto, descontoAcimaDoLimite } from '@/components/orcamentos/campos-liberacao-desconto'
import type { LiberacaoDesconto } from '@/lib/descontos'
import { ModalCopiarPedido } from '@/components/orcamentos/modal-copiar-pedido'
import { Abas } from '@/components/ui/abas'
import { BadgeStatus } from '@/components/ui/badge-status'
import { BotaoPrimario } from '@/components/ui/botao-primario'
import { Button } from '@/components/ui/button'
import { CardPadrao } from '@/components/ui/card-padrao'
import { Checkbox } from '@/components/ui/checkbox'
import { classesCampoCompacto } from '@/components/ui/classes-campo'
import { InputPadrao } from '@/components/ui/input-padrao'
import { Label } from '@/components/ui/label'
import { SelectPadrao } from '@/components/ui/select-padrao'
import { TextareaPadrao } from '@/components/ui/textarea-padrao'
import { TituloPagina } from '@/components/ui/titulo-pagina'
import {
  ComboboxProduto,
  type ProdutoOpcao,
} from '@/components/pedidos-compra/combobox-produto'
import {
  ENDERECO_ORCAMENTO_VAZIO,
  deOrcamentoApi,
  montarCorpoOrcamento,
  orcamentoEmBranco,
  type EnderecoOrcamento,
  type OrcamentoApi,
} from '@/lib/orcamento-api'
import { mascaraCep } from '@/lib/documentos'
import {
  MENSAGEM_CLIENTE_NAO_APROVADO,
  clienteLiberadoParaVenda,
  rotuloStatusAprovacao,
} from '@/lib/status-cliente'
import {
  opcoesCondicaoOrcamento,
  percentualDoPagamento,
  valorCondicaoNoSelect,
  type CondicaoPagamento,
} from '@/lib/financeiro/condicoes-pagamento'
import { extrairMensagemApi } from '@/lib/extrair-mensagem-api'
import { filtrarCadastroPessoa } from '@/lib/normalizar-busca'
import { formatarMoeda } from '@/lib/pedido-compra-shared'
import {
  CLIENTE_ORCAMENTO_VAZIO,
  OPCOES_FRETE,
  aplicarClienteNoOrcamento,
  avisoProdutoRepetido,
  avisoQuantidadeForaDoMultiplo,
  erroProdutosRepetidos,
  linhaDoProduto,
  separarImportados,
  enderecoEntregaDoCliente,
  entregaSemFrete,
  entregaSemEndereco,
  exigeObservacaoInterna,
  faltaObservacaoInterna,
  opcoesTipoEntregaOrcamento,
  opcoesVendedorOrcamento,
  formatarQuantidade,
  itemOrcamentoVazio,
  modoClienteDoOrcamento,
  itemNaCondicao,
  resumirOrcamento,
  rotuloStatusOrcamento,
  formatarEstoque,
  rotuloSituacaoEstoque,
  situacaoEstoque,
  totalLinha,
  valorLiquidoUnitario,
  vendedorIdNovoOrcamento,
  type ItemOrcamentoLayout,
  type ModoClienteOrcamento,
  type OrcamentoLayout,
  formatarDataCivil,
} from '@/lib/orcamento-layout'
import { notificarAberturaDropdownCatalogo, useFecharAoSairComMouse, useInstanciaDropdownCatalogo, useOuvirFechamentoDropdownCatalogo } from '@/lib/dropdown-catalogo'
import { clienteHttp } from '@/services/api'
import { cn } from '@/lib/utils'
import { useLiberacao, usePermissao } from '@/hooks/use-permissao'
import { useVendedores } from '@/hooks/use-vendedores'

const LIMITE_MENSAGEM = 1000
const LIMITE_CLIENTES = 80
type AcaoAposSalvar = 'imprimir' | 'enviar'

type ClienteLista = {
  id: string
  tipo?: string | null
  nome: string
  nomeFantasia?: string | null
  cpf?: string | null
  cnpj?: string | null
  email?: string | null
  telefone?: string | null
  cep?: string | null
  logradouro?: string | null
  numero?: string | null
  bairro?: string | null
  cidade?: string | null
  estado?: string | null
  statusAprovacao?: string | null
}

type AbaOrcamento =
  | 'itens'
  | 'endereco'
  | 'complementares'
  | 'anexos'
  | 'historico'

type Props = {
  orcamentoId?: string
  iniciais?: {
    orcamento: OrcamentoLayout
    endereco: EnderecoOrcamento
    complementares: string
    observacoes: string
  }
}

class ErroValidacaoOrcamento extends Error {}

function numeroDoCampo(valor: string): number {
  const normalizado = valor.replace(',', '.')
  if (normalizado.trim() === '') return 0
  const numero = Number(normalizado)
  return Number.isFinite(numero) ? numero : 0
}

const textoDoNumero = (valor: number) => String(valor).replace('.', ',')

/**
 * Campo numérico que guarda o texto enquanto a pessoa digita: a vírgula de
 * "10," não some e o campo pode ficar vazio. Ao sair, volta ao valor gravado.
 */
function CampoDecimal({
  valor,
  aoMudar,
  onFocus,
  onBlur,
  ...props
}: Omit<ComponentProps<'input'>, 'value' | 'onChange'> & { valor: number; aoMudar: (valor: number) => void }) {
  const [texto, setTexto] = useState<string | null>(null)
  return (
    <input
      {...props}
      inputMode="decimal"
      value={texto ?? textoDoNumero(valor)}
      onFocus={(evento) => {
        setTexto(textoDoNumero(valor))
        onFocus?.(evento)
      }}
      onChange={(evento) => {
        const digitado = evento.target.value.replace(/[^\d,.]/g, '')
        setTexto(digitado)
        aoMudar(numeroDoCampo(digitado))
      }}
      onBlur={(evento) => {
        setTexto(null)
        onBlur?.(evento)
      }}
    />
  )
}

function varianteStatusOrcamento(status: string) {
  if (status === 'convertido') return 'sucesso' as const
  if (status === 'expirado' || status === 'perdido') return 'inativo' as const
  return 'pendente' as const
}

function classePontoEstoque(situacao: ReturnType<typeof situacaoEstoque>) {
  if (situacao === 'ok') return 'bg-emerald-500'
  if (situacao === 'baixo') return 'bg-amber-500'
  if (situacao === 'sem') return 'bg-destructive'
  return 'bg-muted-foreground'
}

export function FormularioOrcamentoLayout({ orcamentoId, iniciais }: Props) {
  const roteador = useRouter()
  const { perfil } = useSessaoDoUsuario()
  const podeEditar = usePermissao('vendas:edit')
  const podeCriar = usePermissao('vendas:create')
  const podeAprovar = usePermissao('vendas:approve')
  // Detalhe por tela (cargo): ações e campos que podem estar bloqueados neste orçamento.
  const podeFecharPedido = useLiberacao('orcamentos', 'finalizar')
  const podeEnviarAoCliente = useLiberacao('orcamentos', 'enviar')
  const podeUsarCredito = useLiberacao('orcamentos', 'campo:credito')
  const [idGravado, setIdGravado] = useState(orcamentoId ?? '')
  const podeGravar = idGravado ? podeEditar : podeCriar
  const [orcamento, setOrcamento] = useState<OrcamentoLayout>(
    () => iniciais?.orcamento ?? orcamentoEmBranco()
  )
  const [abaAtiva, setAbaAtiva] = useState<AbaOrcamento>('itens')
  const [aviso, setAviso] = useState('')
  const [avisoErro, setAvisoErro] = useState(false)
  const [ocupado, setOcupado] = useState(false)
  const [endereco, setEndereco] = useState<EnderecoOrcamento>(
    iniciais?.endereco ?? ENDERECO_ORCAMENTO_VAZIO
  )
  const [complementares, setComplementares] = useState(iniciais?.complementares ?? '')
  const [observacoes, setObservacoes] = useState(iniciais?.observacoes ?? '')
  const [mostrarErroObservacao, setMostrarErroObservacao] = useState(false)
  const [mensagemCep, setMensagemCep] = useState('')
  const [modoCliente, setModoCliente] = useState<ModoClienteOrcamento>(() => {
    const inicial = iniciais?.orcamento ?? orcamentoEmBranco()
    return modoClienteDoOrcamento(inicial.clienteCodigo, inicial.clienteNome)
  })
  const [clientes, setClientes] = useState<ClienteLista[]>([])
  const [clientesConsultados, setClientesConsultados] = useState(false)
  const [buscaCliente, setBuscaCliente] = useState('')
  const [buscaClienteAberta, setBuscaClienteAberta] = useState(false)
  const zonaClienteRef = useRef<HTMLDivElement>(null)
  const instanciaCliente = useInstanciaDropdownCatalogo()
  const fecharCliente = useCallback(() => setBuscaClienteAberta(false), [])
  const zonaCliente = useFecharAoSairComMouse(fecharCliente)
  useOuvirFechamentoDropdownCatalogo(instanciaCliente, fecharCliente)
  useEffect(() => {
    const fora = (e: MouseEvent) => { if (!zonaClienteRef.current?.contains(e.target as Node)) fecharCliente() }
    document.addEventListener('mousedown', fora)
    return () => document.removeEventListener('mousedown', fora)
  }, [fecharCliente])
  const [opcoesPagamento, setOpcoesPagamento] = useState<{ boletos: Array<{ id: string; nome: string }>; parcelasCredito: number[] }>({ boletos: [], parcelasCredito: [] })
  const [erroPagamento, setErroPagamento] = useState('')
  const [carregandoPagamento, setCarregandoPagamento] = useState(true)
  const [prazosTexto, setPrazosTexto] = useState((iniciais?.orcamento.prazosBoleto ?? []).join('/'))
  // Entrega agendada ("Entregar"): limite de dias de Configurações › Vendas › Parâmetros de vendas.
  const [parametrosVendas, setParametrosVendas] = useState<ParametrosVendas>(PARAMETROS_VENDAS_PADRAO)
  const [erroAgendamentoVisivel, setErroAgendamentoVisivel] = useState(false)
  useEffect(() => {
    void clienteHttp
      .get<{ parametros: ParametrosVendas }>('/configuracoes/parametros-vendas')
      .then(({ data }) => setParametrosVendas(normalizarParametrosVendas(data.parametros)))
      .catch(() => undefined)
  }, [])
  // Crédito do cliente (devoluções): saldo para o botão "Usar crédito".
  const documentoClienteCredito = (orcamento.clienteCodigo || orcamento.cnpj || '').replace(/\D/g, '')
  const [creditoCliente, setCreditoCliente] = useState<{ documento: string; saldo: number } | null>(null)
  useEffect(() => {
    if (!documentoClienteCredito) {
      setCreditoCliente(null)
      return
    }
    let ativo = true
    clienteHttp
      .get<{ documento: string; saldo: number }>('/credito-cliente', { params: { documento: documentoClienteCredito } })
      .then(({ data }) => {
        if (ativo) setCreditoCliente({ documento: documentoClienteCredito, saldo: Number(data.saldo) || 0 })
      })
      .catch(() => {
        if (ativo) setCreditoCliente(null)
      })
    return () => {
      ativo = false
    }
  }, [documentoClienteCredito])
  const saldoCredito = creditoCliente?.documento === documentoClienteCredito ? creditoCliente.saldo : 0
  const hojeCivil = hojeDataCivil()
  const dataLimiteEntrega = dataMaximaEntrega(hojeCivil, parametrosVendas.diasMaximoEntrega)
  const erroAgendamento = erroAgendamentoEntrega(
    orcamento.prazoEntrega,
    orcamento.dataEntrega,
    orcamento.periodoEntrega,
    hojeCivil,
    parametrosVendas.diasMaximoEntrega
  )
  const [envioWhatsapp, setEnvioWhatsapp] = useState<EnvioWhatsapp | null>(null)
  const fecharEnvioWhatsapp = useCallback(() => setEnvioWhatsapp(null), [])
  const [documentoImpressao, setDocumentoImpressao] = useState<DadosDocumentoOrcamento | null>(null)

  // Com o documento na página, abre a impressão; ao fechar a janela de impressão, some de novo.
  useEffect(() => {
    if (!documentoImpressao) return
    const limpar = () => setDocumentoImpressao(null)
    window.addEventListener('afterprint', limpar)
    const quadro = requestAnimationFrame(() => window.print())
    return () => {
      cancelAnimationFrame(quadro)
      window.removeEventListener('afterprint', limpar)
    }
  }, [documentoImpressao])
  const [condicoes, setCondicoes] = useState<CondicaoPagamento[]>([])
  useEffect(() => {
    const controller = new AbortController()
    clienteHttp.get<{ condicoes: CondicaoPagamento[] }>('/condicoes-pagamento', { signal: controller.signal })
      .then(({ data }) => setCondicoes(data.condicoes ?? []))
      .catch(() => { if (!controller.signal.aborted) setErroPagamento('Não foi possível carregar as condições de pagamento. Recarregue a página.') })
    return () => controller.abort()
  }, [])
  useEffect(() => {
    const controller = new AbortController()
    clienteHttp.get('/orcamentos/opcoes-pagamento', { signal: controller.signal })
      .then(({ data }) => { setOpcoesPagamento(data); setErroPagamento('') })
      .catch(() => { if (!controller.signal.aborted) setErroPagamento('Não foi possível carregar as opções de pagamento. Recarregue a página.') })
      .finally(() => { if (!controller.signal.aborted) setCarregandoPagamento(false) })
    return () => controller.abort()
  }, [])
  const [erroClientes, setErroClientes] = useState('')
  /** Nome do cliente não aprovado que a pessoa tentou escolher (a mensagem fica escrita sob o campo). */
  const [clienteRecusado, setClienteRecusado] = useState<{ nome: string; motivo: string } | null>(null)
  const cepConsultado = useRef<string | null>(
    (iniciais?.endereco.cep ?? '').replace(/\D/g, '').length === 8
      ? iniciais!.endereco.cep.replace(/\D/g, '')
      : null
  )
  const clienteEnderecoRef = useRef<ClienteLista | null>(null)
  const [produtoId, setProdutoId] = useState('')
  const [produtosBusca, setProdutosBusca] = useState<ProdutoOpcao[]>([])
  // Itens salvos antes da foto (ou de orçamentos antigos) buscam a miniatura atual no cadastro do produto.
  const miniaturasBuscadas = useRef(new Set<string>())
  const idsSemMiniatura = orcamento.itens
    .filter((i) => i.produtoId && !i.miniatura && !miniaturasBuscadas.current.has(i.produtoId))
    .map((i) => i.produtoId as string)
    .join(',')
  useEffect(() => {
    if (!idsSemMiniatura) return
    for (const id of idsSemMiniatura.split(',')) {
      miniaturasBuscadas.current.add(id)
      clienteHttp
        .get<{ produto: Record<string, unknown> }>(`/produtos/${id}`)
        .then(({ data }) => {
          const miniatura = typeof data.produto?.urlFotoMiniatura === 'string' ? data.produto.urlFotoMiniatura : ''
          if (!miniatura) return
          setOrcamento((atual) => ({
            ...atual,
            itens: atual.itens.map((i) => (i.produtoId === id && !i.miniatura ? { ...i, miniatura } : i)),
          }))
        })
        .catch(() => {})
    }
  }, [idsSemMiniatura])
  const [carregandoProdutos, setCarregandoProdutos] = useState(false)
  const [modalFinalizadoAberto, setModalFinalizadoAberto] = useState(false)
  const [modalDescontoAberto, setModalDescontoAberto] = useState(false)
  /** Mensagem da API quando o desconto passa do limite ao fechar (abre a janela de liberação). */
  const [liberacaoFinalizar, setLiberacaoFinalizar] = useState<string | null>(null)
  const [modalCopiarAberto, setModalCopiarAberto] = useState(false)
  const [modalIaAberto, setModalIaAberto] = useState(false)
  const [itensSelecionados, setItensSelecionados] = useState<string[]>([])
  const [fotoAberta, setFotoAberta] = useState<FotoProdutoAberta | null>(null)
  const fecharFoto = useCallback(() => setFotoAberta(null), [])
  const bloqueado = orcamento.status === 'expirado' || orcamento.status === 'convertido' || orcamento.status === 'perdido'
  const semFrete = entregaSemFrete(orcamento.prazoEntrega)
  // Condição cadastrada: vale a lista de formas aceitas; orçamento antigo: a forma única.
  const aceitaForma = (f: string) =>
    orcamento.formasPagamento?.length ? orcamento.formasPagamento.includes(f) : orcamento.condicaoPagamento === f
  const aceitaBoleto = aceitaForma('boleto')
  const aceitaCredito = aceitaForma('cartao_credito')
  // "Parcelas no crédito": só a quantidade (1x, 2x, 3x...), sem valores.
  // Sem escolha, fica em "Selecione" (vale para dinheiro, Pix, débito ou crédito).
  const opcoesParcelasCredito = useMemo(
    () => (orcamento.acrescimoParcelas ?? []).map((_, i) => ({ value: String(i + 1), label: `${i + 1}x` })),
    [orcamento.acrescimoParcelas]
  )
  const semEndereco = entregaSemEndereco(orcamento.prazoEntrega)
  const resumo = useMemo(
    () => resumirOrcamento(semFrete ? { ...orcamento, valorFrete: 0 } : orcamento),
    [semFrete, orcamento]
  )
  // Crédito marcado, limitado ao total e ao saldo de hoje (o recebimento confere de novo).
  const creditoAplicado = Math.max(
    0,
    Math.min(Number(orcamento.creditoUsado) || 0, resumo.total, creditoCliente ? saldoCredito : Number(orcamento.creditoUsado) || 0)
  )
  const opcoesTipoEntrega = useMemo(
    () => opcoesTipoEntregaOrcamento(orcamento.prazoEntrega),
    [orcamento.prazoEntrega]
  )
  const vendedores = useVendedores()
  const opcoesVendedor = useMemo(
    () => opcoesVendedorOrcamento(perfil?.usuario, orcamento.vendedorId, vendedores),
    [perfil?.usuario, orcamento.vendedorId, vendedores]
  )
  const idsItens = useMemo(() => orcamento.itens.map((item) => item.id), [orcamento.itens])
  const todosItensSelecionados =
    idsItens.length > 0 && idsItens.every((id) => itensSelecionados.includes(id))
  const algunsItensSelecionados =
    !todosItensSelecionados && idsItens.some((id) => itensSelecionados.includes(id))
  const abasOrcamento = useMemo(() => {
    const base: Array<{ id: AbaOrcamento; rotulo: string; contador?: number }> = [
      { id: 'itens', rotulo: 'Itens', contador: resumo.qtdItens },
    ]
    if (!semEndereco) {
      base.push({ id: 'endereco', rotulo: 'Endereço de entrega' })
    }
    base.push(
      { id: 'complementares', rotulo: 'Informações complementares' },
      { id: 'anexos', rotulo: 'Anexos' },
      { id: 'historico', rotulo: 'Histórico' }
    )
    return base
  }, [semEndereco, resumo.qtdItens])

  useEffect(() => {
    if (semEndereco && abaAtiva === 'endereco') {
      setAbaAtiva('itens')
    }
  }, [semEndereco, abaAtiva])
  const clientesFiltrados = useMemo(
    () => filtrarCadastroPessoa(clientes, buscaCliente).slice(0, LIMITE_CLIENTES),
    [clientes, buscaCliente]
  )

  useEffect(() => {
    if (orcamentoId || iniciais) return
    let cancelado = false
    clienteHttp
      .get<{ numero: string; validadeOrcamentoDias: number }>('/orcamentos/proximo-numero')
      .then(({ data }) => {
        if (cancelado) return
        setOrcamento(
          orcamentoEmBranco({
            numeroPreview: data.numero,
            validadeOrcamentoDias: data.validadeOrcamentoDias,
            vendedorId: vendedorIdNovoOrcamento(perfil?.usuario),
          })
        )
      })
      .catch(() => {
        if (cancelado) return
        setOrcamento(orcamentoEmBranco({ vendedorId: vendedorIdNovoOrcamento(perfil?.usuario) }))
      })
    return () => {
      cancelado = true
    }
  }, [orcamentoId, iniciais])

  useEffect(() => {
    if (orcamentoId || iniciais) return
    const vendedorId = vendedorIdNovoOrcamento(perfil?.usuario)
    if (!vendedorId) return
    setOrcamento((atual) => (atual.vendedorId ? atual : { ...atual, vendedorId }))
  }, [orcamentoId, iniciais, perfil?.usuario])

  useEffect(() => {
    if (!orcamentoId || typeof window === 'undefined') return
    const url = new URL(window.location.href)
    const acao = url.searchParams.get('abrir')
    if (!acao) return
    url.searchParams.delete('abrir')
    window.history.replaceState(null, '', url.pathname + url.search + url.hash)
    if (acao === 'finalizado') setModalFinalizadoAberto(true)
    if (acao === 'imprimir') void executarComOcupado(() => abrirImpressao(orcamentoId), 'Não foi possível preparar a impressão do orçamento.')
    if (acao === 'enviar') void executarComOcupado(() => abrirEnvio(orcamentoId), 'Não foi possível preparar o envio ao cliente.')
    // eslint-disable-next-line react-hooks/exhaustive-deps -- roda só ao abrir o orçamento
  }, [orcamentoId])

  useEffect(() => {
    if (modoCliente !== 'buscar' || clientesConsultados) return
    let cancelado = false
    setErroClientes('')

    clienteHttp
      .get<{ clientes: ClienteLista[] }>('/clientes')
      .then(({ data }) => {
        if (cancelado) return
        setClientes(data.clientes ?? [])
        setClientesConsultados(true)
      })
      .catch((erro: unknown) => {
        if (cancelado) return
        const status = (erro as { response?: { status?: number } }).response?.status
        setErroClientes(
          status === 403
            ? 'Sem permissão para consultar clientes'
            : 'Não foi possível buscar os clientes'
        )
        setClientesConsultados(true)
      })

    return () => {
      cancelado = true
    }
  }, [modoCliente, clientesConsultados])

  useEffect(() => {
    const digitos = endereco.cep.replace(/\D/g, '')
    if (digitos.length !== 8) {
      setMensagemCep('')
      return
    }
    if (cepConsultado.current === digitos) return

    const controle = new AbortController()
    setMensagemCep('Buscando CEP…')

    fetch(`https://brasilapi.com.br/api/cep/v2/${digitos}`, { signal: controle.signal })
      .then(async (resposta) => {
        if (resposta.status === 404) {
          cepConsultado.current = digitos
          setMensagemCep('CEP não encontrado')
          return
        }
        if (!resposta.ok) {
          setMensagemCep('Não foi possível buscar o CEP')
          return
        }
        const dados = (await resposta.json()) as {
          street?: string
          neighborhood?: string
          city?: string
          state?: string
        }
        cepConsultado.current = digitos
        setMensagemCep('')
        setEndereco((atual) => ({
          ...atual,
          logradouro: dados.street ?? '',
          bairro: dados.neighborhood ?? '',
          cidade: dados.city ?? '',
          uf: dados.state ?? '',
        }))
      })
      .catch((erro: unknown) => {
        if (erro instanceof Error && erro.name === 'AbortError') return
        setMensagemCep('Não foi possível buscar o CEP')
      })

    return () => controle.abort()
  }, [endereco.cep])

  function mostrarAviso(texto: string, erro = false) {
    setAviso(texto)
    setAvisoErro(erro)
  }

  function avisoSeNaoValidacao(erro: unknown, fallback: string) {
    if (erro instanceof ErroValidacaoOrcamento) return
    mostrarAviso(extrairMensagemApi(erro, fallback), true)
  }

  function aplicarGravado(api: OrcamentoApi) {
    setPrazosTexto((api.prazosBoleto ?? []).join('/'))
    const dados = deOrcamentoApi(api)
    setIdGravado(api.id)
    setOrcamento(dados.orcamento)
    setEndereco(dados.endereco)
    setComplementares(dados.complementares)
    setObservacoes(dados.observacoes)
    const digitos = dados.endereco.cep.replace(/\D/g, '')
    cepConsultado.current = digitos.length === 8 ? digitos : null
    setModoCliente(modoClienteDoOrcamento(dados.orcamento.clienteCodigo, dados.orcamento.clienteNome))
  }

  function trocarModoCliente(proximo: ModoClienteOrcamento) {
    if (proximo === modoCliente) return
    setModoCliente(proximo)
    setClienteRecusado(null)
    setBuscaCliente('')
    setBuscaClienteAberta(false)
    clienteEnderecoRef.current = null
    setOrcamento((atual) => ({ ...atual, ...CLIENTE_ORCAMENTO_VAZIO, creditoUsado: 0 }))
  }

  const aplicarEnderecoDoCliente = useCallback((cliente: ClienteLista) => {
    const enderecoCliente = enderecoEntregaDoCliente(cliente)
    const digitos = enderecoCliente.cep.replace(/\D/g, '')
    cepConsultado.current = digitos.length === 8 ? digitos : null
    setEndereco(enderecoCliente)
    setMensagemCep('')
  }, [])

  function escolherCliente(cliente: ClienteLista) {
    // Não entra no orçamento: cliente ainda em aprovação, ou PF quando os parâmetros não permitem.
    const motivo = !clienteLiberadoParaVenda(cliente.statusAprovacao)
      ? MENSAGEM_CLIENTE_NAO_APROVADO
      : !parametrosVendas.permitirVendaPessoaFisica && ehPessoaFisica(cliente)
        ? MENSAGEM_VENDA_PF_BLOQUEADA
        : ''
    if (motivo) {
      setClienteRecusado({ nome: cliente.nome, motivo })
      mostrarAviso(motivo, true)
      setBuscaCliente('')
      setBuscaClienteAberta(false)
      return
    }
    setClienteRecusado(null)
    clienteEnderecoRef.current = cliente
    // Trocou de cliente: o crédito marcado era do anterior.
    setOrcamento((atual) => ({ ...atual, ...aplicarClienteNoOrcamento(cliente), creditoUsado: 0 }))
    aplicarEnderecoDoCliente(cliente)
    setBuscaCliente('')
    setBuscaClienteAberta(false)
  }

  function usarEnderecoDoCadastro() {
    const cliente = clienteEnderecoRef.current
    if (!cliente) {
      mostrarAviso('Escolha um cliente em Buscar cliente antes de usar o endereço do cadastro.', true)
      return
    }
    const enderecoCliente = enderecoEntregaDoCliente(cliente)
    if (
      !enderecoCliente.cep &&
      !enderecoCliente.logradouro &&
      !enderecoCliente.cidade
    ) {
      mostrarAviso('O cadastro deste cliente não tem endereço para copiar.', true)
      return
    }
    aplicarEnderecoDoCliente(cliente)
    mostrarAviso('Endereço do cadastro aplicado.')
  }

  async function buscarProdutos(termo: string) {
    setCarregandoProdutos(true)
    try {
      const { data } = await clienteHttp.get('/produtos', {
        params: { q: termo, resumo: 'true', limite: 40, pagina: 1 },
      })
      const lista = (data.produtos ?? data.itens ?? []) as Array<{
        id: string
        nomeVenda: string
        sku: string | null
        unidade?: string
      }>
      setProdutosBusca(
        lista.map((produto) => ({
          id: produto.id,
          nomeVenda: produto.nomeVenda,
          sku: produto.sku,
          unidade: produto.unidade ?? 'UN',
        }))
      )
    } catch {
      setProdutosBusca([])
    } finally {
      setCarregandoProdutos(false)
    }
  }

  /** Monta a linha do orçamento a partir do cadastro do produto e do saldo em estoque. */
  async function montarLinhaProduto(idProduto: string, quantidade?: number): Promise<ItemOrcamentoLayout> {
    const [{ data }, estoqueResposta, promocoesResposta] = await Promise.all([
      clienteHttp.get<{ produto: Record<string, unknown> }>(`/produtos/${idProduto}`),
      clienteHttp
        .get<{ qtdDisponivel?: number }>(`/estoque/${idProduto}/saldos`)
        .catch(() => ({ data: {} as { qtdDisponivel?: number } })),
      // Promoção vigente (Configurações › Vendas › Promoções): o preço já entra promocional.
      clienteHttp
        .get<{ precos: Record<string, { preco: number; promocao: string; fim: string }> }>('/promocoes/vigentes')
        .catch(() => ({ data: { precos: {} as Record<string, { preco: number; promocao: string; fim: string }> } })),
    ])
    const produto = data.produto
    const estoque = estoqueResposta.data
    const promocao = promocoesResposta.data.precos?.[idProduto]
    if (promocao) {
      mostrarAviso(
        `${String(produto.nomeVenda ?? 'Produto')} está na promoção “${promocao.promocao}” até ${formatarDataCivil(promocao.fim)}: preço de R$ ${promocao.preco.toFixed(2).replace('.', ',')}.`
      )
    }
    const base = itemOrcamentoVazio(`linha-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`)
    return {
      ...base,
      produtoId: idProduto,
      codigo: String(produto.sku ?? ''),
      descricao: String(produto.nomeVenda ?? ''),
      marca: String(produto.marca ?? ''),
      ncm: String(produto.ncm ?? ''),
      unidade: String(produto.unidade ?? 'UN'),
      multiploVenda: Number(produto.multiploVenda ?? 1),
      permiteVendaFracionada: Boolean(produto.permiteVendaFracionada),
      miniatura: typeof produto.urlFotoMiniatura === 'string' ? produto.urlFotoMiniatura : null,
      precoUnitario: promocao
        ? promocao.preco
        : produto.precoVenda != null && Number.isFinite(Number(produto.precoVenda))
          ? Number(produto.precoVenda)
          : 0,
      estoque: Number(estoque.qtdDisponivel ?? 0),
      quantidade: quantidade && quantidade > 0 ? quantidade : base.quantidade,
    }
  }

  /** Itens confirmados na importação por IA entram no fim do orçamento, na ordem do pedido. */
  async function adicionarItensImportados(itens: { produtoId: string; quantidade: number }[]) {
    // Produto que já está no orçamento não entra de novo; repetido na própria importação vira uma linha só.
    const { novos, jaExistentes } = separarImportados(itens, orcamento.itens)
    const linhas = await Promise.all(novos.map((i) => montarLinhaProduto(i.produtoId, i.quantidade)))
    setOrcamento((atual) => {
      const semRepetir = linhas.filter((l) => !linhaDoProduto(atual.itens, l.produtoId))
      return { ...atual, itens: [...atual.itens, ...semRepetir] }
    })
    const nomesJaExistentes = jaExistentes.map((i) => {
      const linha = linhaDoProduto(orcamento.itens, i.produtoId)
      return `${orcamento.itens[linha - 1]?.descricao || 'produto'} (linha ${linha})`
    })
    mostrarAviso(
      `${linhas.length} ${linhas.length === 1 ? 'item adicionado' : 'itens adicionados'} pela importação com IA. Confira preços e quantidades.` +
        (nomesJaExistentes.length
          ? ` Não entraram de novo porque já estão no orçamento: ${nomesJaExistentes.join(', ')}. Ajuste a quantidade nessas linhas, se precisar.`
          : ''),
      nomesJaExistentes.length > 0
    )
  }

  async function adicionarProdutoSelecionado() {
    if (!produtoId) {
      mostrarAviso('Selecione um produto na busca antes de adicionar.', true)
      return
    }
    // O mesmo produto não entra duas vezes: avisa e aponta a linha que já existe.
    const linhaExistente = linhaDoProduto(orcamento.itens, produtoId)
    if (linhaExistente) {
      mostrarAviso(avisoProdutoRepetido(orcamento.itens[linhaExistente - 1], linhaExistente), true)
      setProdutoId('')
      setProdutosBusca([])
      return
    }
    setOcupado(true)
    try {
      const novaLinha = await montarLinhaProduto(produtoId)
      // Proteção contra duplo clique: confere de novo com a lista atual antes de incluir.
      setOrcamento((atual) => (linhaDoProduto(atual.itens, novaLinha.produtoId) ? atual : { ...atual, itens: [...atual.itens, novaLinha] }))
      setProdutoId('')
      setProdutosBusca([])
    } catch (erro) {
      mostrarAviso(extrairMensagemApi(erro, 'Não foi possível carregar o produto.'), true)
    } finally {
      setOcupado(false)
    }
  }

  function atualizar<K extends keyof OrcamentoLayout>(campo: K, valor: OrcamentoLayout[K]) {
    setOrcamento((atual) => ({ ...atual, [campo]: valor }))
  }

  function atualizarItem(id: string, parcial: Partial<ItemOrcamentoLayout>) {
    setOrcamento((atual) => ({
      ...atual,
      itens: atual.itens.map((item) => (item.id === id ? { ...item, ...parcial } : item)),
    }))
  }

  function removerLinha(id: string) {
    setOrcamento((atual) => ({
      ...atual,
      itens: atual.itens.filter((item) => item.id !== id),
    }))
    setItensSelecionados((atual) => atual.filter((itemId) => itemId !== id))
  }

  function limparItens() {
    if (!window.confirm('Remover todos os itens do orçamento?')) return
    setOrcamento((atual) => ({ ...atual, itens: [] }))
    setItensSelecionados([])
  }

  async function aplicarDesconto(percentual: number, itemIds: string[] | null, liberacao?: LiberacaoDesconto) {
    if (!podeAprovar) return
    setOcupado(true)
    try {
      const gravado = await gravar()
      const { data } = await clienteHttp.post<{ orcamento: OrcamentoApi }>(
        `/orcamentos/${gravado.id}/desconto`,
        { percentual, itemIds, ...(liberacao ? { liberacao } : {}) }
      )
      aplicarGravado(data.orcamento)
    } catch (erro) {
      // Desconto acima do limite: a própria janela de desconto pede a liberação.
      if (!descontoAcimaDoLimite(erro)) avisoSeNaoValidacao(erro, 'Não foi possível aplicar o desconto.')
      throw erro
    } finally {
      setOcupado(false)
    }
  }

  async function copiarPedido(pedidoVendaId: string) {
    setOcupado(true)
    try {
      const gravado = await gravar()
      const { data } = await clienteHttp.post<{ orcamento: OrcamentoApi }>(
        `/orcamentos/${gravado.id}/copiar-pedido`,
        { pedidoVendaId }
      )
      aplicarGravado(data.orcamento)
    } catch (erro) {
      avisoSeNaoValidacao(erro, 'Não foi possível copiar o pedido.')
      throw erro
    } finally {
      setOcupado(false)
    }
  }

  async function gravar(): Promise<OrcamentoApi> {
    // Orçamento com o mesmo produto em duas linhas não é salvo (pode vir de antes desta regra).
    const repetido = erroProdutosRepetidos(orcamento.itens)
    if (repetido) {
      mostrarAviso(repetido, true)
      throw new ErroValidacaoOrcamento(repetido)
    }
    const semObservacao = faltaObservacaoInterna(orcamento.prazoEntrega, observacoes)
    if (semObservacao) {
      setAbaAtiva('complementares')
      setMostrarErroObservacao(true)
      mostrarAviso(semObservacao, true)
      throw new ErroValidacaoOrcamento(semObservacao)
    }
    if (erroAgendamento) {
      setErroAgendamentoVisivel(true)
      mostrarAviso(erroAgendamento, true)
      document.getElementById('data-entrega')?.focus()
      throw new ErroValidacaoOrcamento(erroAgendamento)
    }
    const itemForaDoMultiplo = orcamento.itens.find((item) => avisoQuantidadeForaDoMultiplo(item))
    if (itemForaDoMultiplo) {
      const avisoQtd = avisoQuantidadeForaDoMultiplo(itemForaDoMultiplo) ?? 'Quantidade inválida'
      mostrarAviso(
        `${itemForaDoMultiplo.descricao || itemForaDoMultiplo.codigo}: ${avisoQtd}`,
        true
      )
      throw new ErroValidacaoOrcamento(avisoQtd)
    }
    const corpo = montarCorpoOrcamento(
      orcamento,
      endereco,
      complementares,
      observacoes,
      idGravado ? undefined : { numeroAoCriar: '' }
    )
    if (idGravado) {
      const { data } = await clienteHttp.patch<{ orcamento: OrcamentoApi }>(
        `/orcamentos/${idGravado}`,
        corpo
      )
      return data.orcamento
    }
    const { data } = await clienteHttp.post<{ orcamento: OrcamentoApi }>('/orcamentos', corpo)
    setIdGravado(data.orcamento.id)
    return data.orcamento
  }

  async function salvar() {
    setOcupado(true)
    try {
      const gravado = await gravar()
      aplicarGravado(gravado)
      mostrarAviso('Orçamento salvo.')
      if (!orcamentoId) roteador.replace(`/orcamentos/${gravado.id}`)
    } catch (erro) {
      avisoSeNaoValidacao(erro, 'Não foi possível salvar o orçamento.')
    } finally {
      setOcupado(false)
    }
  }

  function fecharModalFinalizado() {
    setModalFinalizadoAberto(false)
  }

  /** Fecha o pedido. Com `liberacao` (vinda da janela de liberação), falhas voltam para a janela. */
  async function finalizar(liberacao?: LiberacaoDesconto) {
    setOcupado(true)
    try {
      const gravado = await gravar()
      const { data } = await clienteHttp.post<{ orcamento: OrcamentoApi }>(
        `/orcamentos/${gravado.id}/finalizar`,
        liberacao ? { liberacao } : {}
      )
      setLiberacaoFinalizar(null)
      aplicarGravado(data.orcamento)
      setAviso('')
      setAvisoErro(false)
      if (!orcamentoId) {
        roteador.replace(`/orcamentos/${gravado.id}?abrir=finalizado`)
        return
      }
      setModalFinalizadoAberto(true)
    } catch (erro) {
      if (liberacao) throw erro
      const acima = descontoAcimaDoLimite(erro)
      if (acima) setLiberacaoFinalizar(acima)
      else avisoSeNaoValidacao(erro, 'Não foi possível fechar o pedido.')
    } finally {
      setOcupado(false)
    }
  }

  /** Grava antes de imprimir/enviar (o documento sai do que está salvo); sem permissão, usa o já salvo. */
  // Orçamento novo: depois de gravar, vai para o endereço do orçamento salvo (como no Salvar) e a
  // ação continua lá. Trocar só a URL (history.replaceState) fazia o Next remontar a tela de
  // "novo orçamento", que aparecia vazia — parecia que o orçamento tinha sido apagado.
  async function garantirGravado(acao: AcaoAposSalvar): Promise<string | null> {
    if (bloqueado || !podeGravar) {
      if (!idGravado) throw new Error('Salve o orçamento antes de imprimir ou enviar.')
      return idGravado
    }
    const gravado = await gravar()
    aplicarGravado(gravado)
    if (orcamentoId) return gravado.id
    roteador.replace(`/orcamentos/${gravado.id}?abrir=${acao}`)
    return null
  }

  async function abrirImpressao(id: string) {
    const { data } = await clienteHttp.get<{ documento: DadosDocumentoOrcamento }>(`/orcamentos/${id}/documento`)
    setDocumentoImpressao(data.documento)
  }

  async function abrirEnvio(id: string) {
    const { data } = await clienteHttp.post<{ token: string; numero: string; telefones: TelefoneEnvio[] }>(
      `/orcamentos/${id}/link-cliente`
    )
    setEnvioWhatsapp({
      numero: data.numero,
      link: `${window.location.origin}/orcamento-cliente/${data.token}`,
      telefones: data.telefones,
    })
  }

  async function executarComOcupado(acao: () => Promise<unknown>, mensagemErro: string) {
    setOcupado(true)
    try {
      await acao()
    } catch (erro) {
      avisoSeNaoValidacao(erro, mensagemErro)
    } finally {
      setOcupado(false)
    }
  }

  function imprimir() {
    return executarComOcupado(async () => {
      const id = await garantirGravado('imprimir')
      if (id) await abrirImpressao(id)
    }, 'Não foi possível preparar a impressão do orçamento.')
  }

  function enviarAoCliente() {
    return executarComOcupado(async () => {
      const id = await garantirGravado('enviar')
      if (id) await abrirEnvio(id)
    }, 'Não foi possível preparar o envio ao cliente.')
  }

  return (
    <div className="min-w-0 space-y-4">
      <div className="min-w-0">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="mb-2 -ml-2 print:hidden"
          onClick={() => roteador.push('/orcamentos')}
        >
          <ArrowLeft className="mr-1 size-4" />
          Voltar
        </Button>
        <TituloPagina
          caminho={
            idGravado
              ? `Vendas > Orçamentos > ${orcamento.numero || 'Orçamento'}`
              : 'Vendas > Orçamentos > Novo orçamento'
          }
        >
          Orçamento de venda
        </TituloPagina>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <p className="text-lg font-semibold">
            Orçamento nº {orcamento.numero || '—'}
          </p>
          <BadgeStatus variante={varianteStatusOrcamento(orcamento.status)}>
            {rotuloStatusOrcamento(orcamento.status)}
          </BadgeStatus>
          {orcamento.pedidoVenda ? (
            <button
              type="button"
              className="text-sm font-normal text-primary underline"
              onClick={() => roteador.push(`/pedidos-venda/${orcamento.pedidoVenda!.id}`)}
            >
              Pedido {orcamento.pedidoVenda.numero}
            </button>
          ) : null}
        </div>
      </div>

      {aviso ? (
        <p
          className={cn(
            'rounded-md px-3 py-2 text-sm print:hidden',
            avisoErro ? 'bg-destructive/10 text-destructive' : 'bg-primary/10 text-primary'
          )}
          role={avisoErro ? 'alert' : 'status'}
        >
          {aviso}
        </p>
      ) : null}

      <CardPadrao
        compacto
        permitirOverflow
        acoes={
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="print:hidden"
            onClick={() => setAbaAtiva('complementares')}
          >
            Mais dados
          </Button>
        }
      >
        <div className="mb-3 flex flex-wrap items-center gap-2 print:hidden">
          {(parametrosVendas.permitirClienteSemCadastro || modoCliente === 'digitar') && (
            <Button
              type="button"
              size="sm"
              variant={modoCliente === 'digitar' ? 'default' : 'outline'}
              onClick={() => trocarModoCliente('digitar')}
            >
              Digitar
            </Button>
          )}
          <Button
            type="button"
            size="sm"
            variant={modoCliente === 'buscar' ? 'default' : 'outline'}
            onClick={() => trocarModoCliente('buscar')}
          >
            Buscar cliente
          </Button>
          {!parametrosVendas.permitirClienteSemCadastro && modoCliente === 'digitar' && !bloqueado && (
            <p role="alert" className="text-sm text-destructive">{MENSAGEM_CLIENTE_SEM_CADASTRO}</p>
          )}
          {modoCliente === 'digitar' && !bloqueado && erroVendaPessoaFisica(parametrosVendas, orcamento) && (
            <p id="orcamento-cliente-pf-bloqueado" role="alert" className="text-sm text-destructive">
              {MENSAGEM_VENDA_PF_BLOQUEADA}
            </p>
          )}
        </div>
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-6">
          <div className="relative xl:col-span-2" ref={zonaClienteRef} {...zonaCliente}>
            {modoCliente === 'buscar' ? (
              <div className="space-y-1.5">
                <Label htmlFor="busca-cliente-orcamento">Cliente</Label>
                <input
                  id="busca-cliente-orcamento"
                  name="busca-cliente"
                  className={classesCampoCompacto}
                  placeholder="Razão social, nome fantasia ou CNPJ/CPF"
                  value={buscaClienteAberta ? buscaCliente : orcamento.clienteNome}
                  autoComplete="off"
                  disabled={bloqueado}
                  onFocus={() => {
                    setBuscaCliente('')
                    notificarAberturaDropdownCatalogo(instanciaCliente); setBuscaClienteAberta(true)
                  }}
                  onBlur={() => setBuscaClienteAberta(false)}
                  onChange={(evento) => {
                    setBuscaCliente(evento.target.value)
                    notificarAberturaDropdownCatalogo(instanciaCliente); setBuscaClienteAberta(true)
                  }}
                />
                {erroClientes && <p className="text-sm text-destructive">{erroClientes}</p>}
                {clienteRecusado && !buscaClienteAberta && (
                  <p id="orcamento-cliente-nao-aprovado" role="alert" className="text-sm font-medium text-destructive">
                    {clienteRecusado.motivo} ({clienteRecusado.nome})
                  </p>
                )}
                {buscaClienteAberta && !erroClientes && (
                  <ul className="absolute z-20 max-h-60 w-full overflow-auto rounded-md border bg-popover text-sm shadow-md">
                    {!clientesConsultados ? (
                      <li className="px-3 py-2 text-muted-foreground">Buscando clientes…</li>
                    ) : clientesFiltrados.length === 0 ? (
                      <li className="px-3 py-2 text-muted-foreground">Nenhum cliente</li>
                    ) : (
                      clientesFiltrados.map((cliente) => (
                        <li key={cliente.id}>
                          <button
                            type="button"
                            className="flex w-full flex-col px-3 py-2 text-left hover:bg-accent"
                            onMouseDown={(evento) => evento.preventDefault()}
                            onClick={() => escolherCliente(cliente)}
                          >
                            <span>{cliente.nome}</span>
                            {!clienteLiberadoParaVenda(cliente.statusAprovacao) && (
                              <span className="text-xs font-medium text-destructive">
                                Não aprovado: {rotuloStatusAprovacao(cliente.statusAprovacao)}
                              </span>
                            )}
                            {!parametrosVendas.permitirVendaPessoaFisica && ehPessoaFisica(cliente) && (
                              <span className="text-xs font-medium text-destructive">Pessoa física: venda não permitida</span>
                            )}
                            {(cliente.nomeFantasia || cliente.cnpj || cliente.cpf) && (
                              <span className="text-xs text-muted-foreground">
                                {[cliente.nomeFantasia, cliente.cnpj || cliente.cpf]
                                  .filter(Boolean)
                                  .join(' · ')}
                              </span>
                            )}
                          </button>
                        </li>
                      ))
                    )}
                  </ul>
                )}
              </div>
            ) : (
              <InputPadrao
                rotulo="Cliente"
                name="cliente-nome"
                value={orcamento.clienteNome}
                disabled={bloqueado}
                onChange={(evento) => atualizar('clienteNome', evento.target.value)}
              />
            )}
          </div>
          <InputPadrao
            rotulo="Data do orçamento"
            name="data-orcamento"
            type="date"
            value={orcamento.data}
            readOnly
            className="bg-muted"
          />
          <InputPadrao
            rotulo="Validade"
            name="validade-orcamento"
            type="date"
            value={orcamento.validade}
            readOnly
            className="bg-muted"
          />
          <SelectPadrao
            rotulo="Condição de pagamento"
            obrigatorio
            valor={valorCondicaoNoSelect(orcamento)}
            aoMudar={(valor) => {
              const c = condicoes.find((x) => x.id === valor)
              if (!c) return
              const boleto = c.formas.includes('boleto')
              setOrcamento((atual) => ({
                ...atual,
                condicaoPagamentoId: c.id,
                condicaoPagamentoNome: c.nome,
                formasPagamento: [...c.formas],
                condicaoPagamento: c.formas[0] ?? '',
                acrescimoParcelas: [...c.acrescimoParcelas],
                ajusteGeralPercentual: c.ajustePercentual,
                parcelasEscolhidas: null,
                ajusteCondicaoPercentual: c.ajustePercentual,
                parametroBoletoId: boleto ? atual.parametroBoletoId ?? null : null,
                prazosBoleto: boleto ? c.prazos : [],
                parcelasCredito: c.formas.includes('cartao_credito') ? c.parcelasMax : null,
              }))
              setPrazosTexto(boleto ? c.prazos.join('/') : '')
            }}
            opcoes={opcoesCondicaoOrcamento(condicoes, orcamento)}
            placeholder="Escolha uma condição"
            disabled={bloqueado}
          />
          {aceitaBoleto ? <>
            <SelectPadrao rotulo="Parâmetro de boleto" obrigatorio valor={orcamento.parametroBoletoId ?? ''}
              aoMudar={(id) => atualizar('parametroBoletoId', id)}
              opcoes={orcamento.parametroBoletoId && !opcoesPagamento.boletos.some((b) => b.id === orcamento.parametroBoletoId)
                ? [...opcoesPagamento.boletos.map((b) => ({ value: b.id, label: b.nome })), { value: orcamento.parametroBoletoId, label: 'Parâmetro salvo (indisponível)' }]
                : opcoesPagamento.boletos.map((b) => ({ value: b.id, label: b.nome }))}
              placeholder={carregandoPagamento ? 'Carregando…' : 'Escolha um parâmetro ativo'} disabled={bloqueado || carregandoPagamento} />
            <InputPadrao rotulo="Prazos em dias" name="prazos-boleto" placeholder="28/56/84" value={prazosTexto}
              // Com condição cadastrada, os prazos são os dela (o servidor grava os da condição).
              readOnly={!!orcamento.condicaoPagamentoId} className={orcamento.condicaoPagamentoId ? 'bg-muted' : undefined}
              disabled={bloqueado} onChange={(e) => {
                const texto = e.target.value
                setPrazosTexto(texto)
                atualizar('prazosBoleto', /^\s*\d+(\s*\/\s*\d+)*\s*$/.test(texto) ? texto.split('/').map(Number) : [])
              }} />
          </> : null}
          {aceitaCredito && orcamento.condicaoPagamentoId ? (
            <SelectPadrao
              rotulo="Parcelas no crédito"
              valor={orcamento.parcelasEscolhidas ? String(orcamento.parcelasEscolhidas) : ''}
              aoMudar={(valor) => {
                const n = Number(valor) || null
                setOrcamento((atual) => ({
                  ...atual,
                  parcelasEscolhidas: n,
                  ajusteCondicaoPercentual: percentualDoPagamento(atual, n ? 'cartao_credito' : null, n),
                }))
              }}
              opcoes={opcoesParcelasCredito}
              disabled={bloqueado}
            />
          ) : null}
          {orcamento.condicaoPagamento === 'cartao_credito' && !orcamento.condicaoPagamentoId ? <SelectPadrao rotulo="Quantidade de parcelas" obrigatorio
            valor={orcamento.parcelasCredito ? String(orcamento.parcelasCredito) : ''}
            aoMudar={(valor) => atualizar('parcelasCredito', Number(valor))}
            opcoes={orcamento.parcelasCredito && !opcoesPagamento.parcelasCredito.includes(orcamento.parcelasCredito)
              ? [...opcoesPagamento.parcelasCredito.map((n) => ({ value: String(n), label: n + 'x' })), { value: String(orcamento.parcelasCredito), label: orcamento.parcelasCredito + 'x (indisponível)' }]
              : opcoesPagamento.parcelasCredito.map((n) => ({ value: String(n), label: n + 'x' }))}
            placeholder={carregandoPagamento ? 'Carregando…' : 'Selecione'} disabled={bloqueado || carregandoPagamento} /> : null}
          <SelectPadrao
            rotulo="Vendedor"
            valor={orcamento.vendedorId}
            aoMudar={(valor) => atualizar('vendedorId', valor)}
            opcoes={opcoesVendedor}
            disabled={bloqueado}
            placeholder="Selecione"
          />
          <SelectPadrao
            rotulo="Tipo de entrega"
            valor={orcamento.prazoEntrega}
            aoMudar={(valor) => atualizar('prazoEntrega', valor)}
            opcoes={opcoesTipoEntrega}
            disabled={bloqueado}
          />
          {exigeAgendamento(orcamento.prazoEntrega) ? (
            <>
              <InputPadrao
                rotulo={`Data da entrega (até ${rotuloAgendamento(dataLimiteEntrega, null)})`}
                id="data-entrega"
                name="data-entrega"
                type="date"
                obrigatorio
                min={hojeCivil}
                max={dataLimiteEntrega}
                value={orcamento.dataEntrega ?? ''}
                onChange={(e) => atualizar('dataEntrega', e.target.value)}
                disabled={bloqueado}
                mensagemDeErro={erroAgendamentoVisivel && erroAgendamento ? erroAgendamento : undefined}
              />
              <SelectPadrao
                rotulo="Período da entrega"
                obrigatorio
                valor={orcamento.periodoEntrega ?? ''}
                aoMudar={(valor) => atualizar('periodoEntrega', valor)}
                opcoes={OPCOES_PERIODO_ENTREGA}
                placeholder="Manhã ou tarde"
                disabled={bloqueado}
              />
            </>
          ) : null}
          {semFrete ? null : (
            <SelectPadrao
              rotulo="Frete"
              valor={orcamento.frete}
              aoMudar={(valor) => atualizar('frete', valor)}
              opcoes={OPCOES_FRETE}
              disabled={bloqueado}
            />
          )}
        </div>
      </CardPadrao>

      {erroPagamento ? <p role="alert" className="text-sm text-destructive">{erroPagamento}</p> : null}
      {!carregandoPagamento && aceitaBoleto && !opcoesPagamento.boletos.length ? <p role="status" className="text-sm text-muted-foreground">Cadastre um parâmetro ativo em Configurações → Integrações → Boleto.</p> : null}
      {!carregandoPagamento && aceitaCredito && !opcoesPagamento.parcelasCredito.length ? <p role="status" className="text-sm text-muted-foreground">Configure um cartão de crédito ativo e suas parcelas em Configurações → Financeiro → Cartões de Pagamento.</p> : null}
      <CardPadrao compacto permitirOverflow>
        <Abas
          className="mb-4 print:hidden"
          abaAtiva={abaAtiva}
          aoMudar={(id) => setAbaAtiva(id as AbaOrcamento)}
          abas={abasOrcamento}
        />

        <div className={abaAtiva === 'itens' ? 'space-y-4' : 'hidden space-y-4 print:block'}>
          <div className="flex flex-wrap items-end gap-2 print:hidden [&_button[aria-label='Mais_opções']]:size-10">
            {/* A caixa de busca tem h-10; os botões da linha seguem a mesma altura. */}
            <div className="min-w-[16rem] flex-1">
              <ComboboxProduto
                rotulo="Buscar produto por código, nome ou marca..."
                produtos={produtosBusca}
                valor={produtoId}
                aoMudar={setProdutoId}
                aoBuscar={buscarProdutos}
                carregandoBusca={carregandoProdutos}
                disabled={ocupado || bloqueado}
                aoEnterComProdutoSelecionado={() => void adicionarProdutoSelecionado()}
              />
            </div>
            <Button type="button" className="h-10" onClick={() => void adicionarProdutoSelecionado()} disabled={ocupado || bloqueado}>
              <Plus className="size-4" />
              Adicionar itens
            </Button>
            <Button type="button" variant="outline" className="h-10" onClick={() => setModalIaAberto(true)} disabled={ocupado || bloqueado}>
              <Sparkles className="size-4" />
              Importar pedido com IA
            </Button>
            <Button type="button" variant="outline" className="h-10" onClick={() => setModalDescontoAberto(true)} disabled={bloqueado || !podeAprovar}>
              <Percent className="size-4" />
              Aplicar descontos
            </Button>
            <MenuAcoesLinha
              ariaLabel="Mais opções"
              fecharAoSairComMouse
              itens={[
                {
                  rotulo: 'Limpar itens',
                  icone: Eraser,
                  desabilitado: bloqueado || orcamento.itens.length === 0,
                  onClick: limparItens,
                },
                {
                  rotulo: 'Copiar pedido', icone: Copy,
                  desabilitado: ocupado || bloqueado || !podeEditar,
                  onClick: () => setModalCopiarAberto(true),
                },
              ]}
            />
          </div>

          <p id="dica-setas-quantidade" className="text-xs text-muted-foreground">
            Na quantidade, as setas ↑ e ↓ passam para o item de cima ou de baixo.
          </p>
          <div className="min-w-0 overflow-x-auto">
            <table className="w-full min-w-[980px] text-sm">
              <caption className="sr-only">Itens do orçamento</caption>
              <thead>
                <tr className="border-b text-left text-muted-foreground">
                  <th className="px-2 py-2 font-medium">
                    <Checkbox
                      checked={todosItensSelecionados ? true : algunsItensSelecionados ? 'indeterminate' : false}
                      disabled={orcamento.itens.length === 0}
                      onCheckedChange={(marcado) =>
                        setItensSelecionados(marcado === true ? idsItens : [])
                      }
                      aria-label="Selecionar todos os itens"
                    />
                  </th>
                  <th className="px-2 py-2 font-medium print:hidden">
                    <span className="sr-only">Foto</span>
                  </th>
                  <th className="px-2 py-2 font-medium">SKU</th>
                  <th className="w-full min-w-80 px-2 py-2 font-medium">Nome</th>
                  <th className="px-2 py-2 font-medium">Marca</th>
                  <th className="px-2 py-2 font-medium">Estoque</th>
                  <th className="px-2 py-2 font-medium">Qtd.</th>
                  <th className="px-2 py-2 font-medium">Un.</th>
                  <th className="px-2 py-2 font-medium">Preço unit.</th>
                  <th className="px-2 py-2 font-medium">Valor ST (R$)</th>
                  <th className="px-2 py-2 font-medium">Total (R$)</th>
                  <th className="px-2 py-2 font-medium print:hidden">Ações</th>
                </tr>
              </thead>
              <tbody>
                {orcamento.itens.map((item, indice) => (
                  <tr key={item.id} className="border-b border-border/70">
                    <td className="px-2 py-2">
                      <Checkbox
                        checked={itensSelecionados.includes(item.id)}
                        onCheckedChange={(marcado) =>
                          setItensSelecionados((atual) =>
                            marcado === true
                              ? [...new Set([...atual, item.id])]
                              : atual.filter((id) => id !== item.id)
                          )
                        }
                        aria-label={`Selecionar ${item.descricao}`}
                      />
                    </td>
                    <td className="px-1 py-2 print:hidden">
                      {item.produtoId || item.miniatura ? (
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          className="size-8"
                          aria-label={`Ver foto de ${item.descricao}`}
                          title="Ver foto do produto"
                          onClick={() =>
                            setFotoAberta({ produtoId: item.produtoId || null, descricao: item.descricao, miniatura: item.miniatura || null })
                          }
                        >
                          <ImageIcon className="size-4" aria-hidden />
                        </Button>
                      ) : null}
                    </td>
                    <td className="whitespace-nowrap px-2 py-2 text-xs text-muted-foreground tabular-nums">{item.codigo || 'Sem SKU'}</td>
                    <td className="px-2 py-2">
                      <div className="flex items-center gap-2">
                        {item.miniatura ? <img src={item.miniatura} alt="" className="size-10 rounded object-cover" /> : null}
                        <p className="min-w-0 font-medium">{item.descricao}</p>
                      </div>
                    </td>
                    <td className="px-2 py-2 text-xs text-muted-foreground">{item.marca || '—'}</td>
                    <td className="px-2 py-2">
                      {(() => {
                        const situacao = situacaoEstoque(item.estoque, item.quantidade)
                        // Ponto colorido + estoque atual; a explicação da cor fica no title e para leitores de tela.
                        const rotulo = rotuloSituacaoEstoque(situacao, item.estoque, item.quantidade)
                        return (
                          <span className="flex items-center gap-2 whitespace-nowrap" title={rotulo}>
                            <span className={cn('size-3 shrink-0 rounded-full', classePontoEstoque(situacao))} aria-hidden />
                            <span className="tabular-nums" aria-hidden>
                              {item.estoque != null ? `${formatarEstoque(item.estoque)} ${item.unidade.toLowerCase()}.` : '—'}
                            </span>
                            <span className="sr-only">{rotulo}</span>
                          </span>
                        )
                      })()}
                    </td>
                    <td className="px-2 py-2">
                      <CampoDecimal
                        id={`quantidade-linha-${indice + 1}`}
                        name={`quantidade-linha-${indice + 1}`}
                        aria-label={`Quantidade da linha ${indice + 1}`}
                        aria-describedby="dica-setas-quantidade"
                        onFocus={(evento) => evento.currentTarget.select()}
                        onKeyDown={(evento) => {
                          // ↑ ↓ vão para a quantidade do item de cima/baixo (como numa planilha).
                          if (evento.key !== 'ArrowDown' && evento.key !== 'ArrowUp') return
                          const destino = document.getElementById(
                            `quantidade-linha-${indice + 1 + (evento.key === 'ArrowDown' ? 1 : -1)}`
                          )
                          if (!(destino instanceof HTMLInputElement)) return
                          evento.preventDefault()
                          destino.focus()
                        }}
                        className={cn(
                          classesCampoCompacto,
                          'w-20 text-right',
                          avisoQuantidadeForaDoMultiplo(item) && 'border-destructive'
                        )}
                        valor={item.quantidade}
                        disabled={bloqueado}
                        aoMudar={(quantidade) => atualizarItem(item.id, { quantidade })}
                      />
                      {avisoQuantidadeForaDoMultiplo(item) ? (
                        <p className="mt-1 text-xs text-destructive">
                          {avisoQuantidadeForaDoMultiplo(item)}
                        </p>
                      ) : null}
                    </td>
                    <td className="px-2 py-2">
                      <span>{item.unidade}</span>
                    </td>
                    <td className="px-2 py-2 tabular-nums">
                      {(() => {
                        // Uma coluna só: o preço que vale (com desconto); o cheio aparece riscado se houver desconto.
                        const naCondicao = itemNaCondicao(item, orcamento.ajusteCondicaoPercentual)
                        return (
                          <>
                            <p>{formatarMoeda(valorLiquidoUnitario(naCondicao))}</p>
                            {item.percentualDesconto ? (
                              <p className="text-xs text-muted-foreground">
                                <s>{formatarMoeda(naCondicao.precoUnitario)}</s> −{item.percentualDesconto.toLocaleString('pt-BR')}%
                              </p>
                            ) : null}
                          </>
                        )
                      })()}
                    </td>
                    <td className="px-2 py-2 tabular-nums">{formatarMoeda(item.valorSt)}</td>
                    <td className="px-2 py-2 tabular-nums font-semibold">
                      {formatarMoeda(totalLinha(itemNaCondicao(item, orcamento.ajusteCondicaoPercentual)))}
                    </td>
                    <td className="px-2 py-2 print:hidden">
                      <div className="flex items-center gap-1">
                        <MenuAcoesLinha
                          ariaLabel={`Ações de ${item.descricao}`}
                          itens={[
                            { rotulo: 'Aplicar desconto', icone: Percent, desabilitado: bloqueado || !podeAprovar, onClick: () => { setItensSelecionados([item.id]); setModalDescontoAberto(true) } },
                          ]}
                        />
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-sm"
                          disabled={bloqueado}
                          aria-label={`Excluir ${item.descricao}`}
                          onClick={() => removerLinha(item.id)}
                        >
                          <Trash2 className="size-4" />
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="flex flex-wrap items-center justify-end gap-3">
            {orcamento.ajusteCondicaoPercentual ? (
              <p role="status" className="mr-auto text-sm text-muted-foreground">
                Preços com {orcamento.ajusteCondicaoPercentual > 0 ? 'acréscimo' : 'desconto'} de{' '}
                {Math.abs(orcamento.ajusteCondicaoPercentual).toLocaleString('pt-BR')}%{' '}
                {orcamento.parcelasEscolhidas ? `do crédito em ${orcamento.parcelasEscolhidas}x` : 'da condição de pagamento'}.
              </p>
            ) : null}
            <div className="flex flex-wrap items-center gap-4 text-sm">
              <span>
                Qtd. itens: <strong className="tabular-nums">{resumo.qtdItens}</strong>
              </span>
              <span>
                Qtd. total:{' '}
                <strong className="tabular-nums">{formatarQuantidade(resumo.qtdTotal)}</strong>
              </span>
            </div>
          </div>

          <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_18rem]">
            <div>
              <TextareaPadrao
                rotulo="Mensagem para o cliente"
                name="mensagem-cliente"
                maxLength={LIMITE_MENSAGEM}
                value={orcamento.mensagem}
                onChange={(evento) => atualizar('mensagem', evento.target.value)}
              />
              <p className="mt-1 text-right text-xs text-muted-foreground">
                {orcamento.mensagem.length}/{LIMITE_MENSAGEM}
              </p>
            </div>
            <dl className="h-fit space-y-2 rounded-md border border-border p-3 text-sm">
              <div className="flex justify-between gap-3">
                <dt>Subtotal dos produtos</dt>
                <dd className="tabular-nums">{formatarMoeda(resumo.subtotal)}</dd>
              </div>
              <div className="flex justify-between gap-3 text-destructive">
                <dt>Desconto total</dt>
                <dd className="tabular-nums">- {formatarMoeda(resumo.descontoTotal)}</dd>
              </div>
              {semFrete ? null : (
                <div className="flex justify-between gap-3">
                  <dt>Frete</dt>
                  <dd><CampoDecimal id="orcamento-valor-frete" name="valor-frete" aria-label="Valor do frete" className={cn(classesCampoCompacto, 'w-28 text-right')} disabled={bloqueado} valor={orcamento.valorFrete} aoMudar={(v) => atualizar('valorFrete', v)} /></dd>
                </div>
              )}
              <div className="flex justify-between gap-3">
                <dt>Outras despesas</dt>
                {/* Só mostra o valor; o vendedor não preenche outras despesas. */}
                <dd className="tabular-nums">{formatarMoeda(orcamento.outrasDespesas)}</dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt>Total de ST</dt>
                <dd className="tabular-nums">{formatarMoeda(resumo.totalSt)}</dd>
              </div>
              <div className="flex justify-between gap-3 border-t border-border pt-2 text-base font-semibold">
                <dt>Total do orçamento</dt>
                <dd className="tabular-nums">{formatarMoeda(resumo.total)}</dd>
              </div>
              {creditoAplicado > 0 ? (
                <>
                  <div className="flex justify-between gap-3 text-emerald-700 dark:text-emerald-400">
                    <dt>Crédito do cliente</dt>
                    <dd className="tabular-nums">- {formatarMoeda(creditoAplicado)}</dd>
                  </div>
                  <div className="flex justify-between gap-3 text-base font-semibold">
                    <dt>A pagar</dt>
                    <dd className="tabular-nums">{formatarMoeda(Math.round((resumo.total - creditoAplicado) * 100) / 100)}</dd>
                  </div>
                </>
              ) : null}
              {documentoClienteCredito ? (
                <div className="space-y-1 border-t border-border pt-2 print:hidden">
                  {creditoAplicado > 0 ? (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="w-full"
                      name="nao-usar-credito-cliente"
                      disabled={bloqueado}
                      onClick={() => atualizar('creditoUsado', 0)}
                    >
                      Não usar o crédito
                    </Button>
                  ) : (
                    <Button
                      type="button"
                      size="sm"
                      // Destacado quando o cliente tem crédito; apagado quando não tem.
                      variant={saldoCredito > 0 ? 'default' : 'outline'}
                      className="w-full"
                      name="usar-credito-cliente"
                      disabled={bloqueado || !podeUsarCredito || saldoCredito <= 0 || resumo.total <= 0}
                      onClick={() => atualizar('creditoUsado', Math.min(saldoCredito, resumo.total))}
                    >
                      Usar crédito do cliente
                    </Button>
                  )}
                  <p className="text-xs text-muted-foreground" role="status">
                    {saldoCredito > 0
                      ? `Crédito disponível: ${formatarMoeda(saldoCredito)}. No recebimento entra como forma de pagamento “Crédito do cliente”.`
                      : 'Este cliente não tem crédito.'}
                    {!podeUsarCredito ? ' Seu acesso não permite usar o crédito do cliente.' : ''}
                  </p>
                </div>
              ) : null}
            </dl>
          </div>
        </div>

        {abaAtiva === 'endereco' ? (
          <div className="space-y-3 print:hidden">
            <Button type="button" variant="outline" size="sm" onClick={usarEnderecoDoCadastro}>
              Usar endereço do cadastro
            </Button>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <InputPadrao
              rotulo="CEP"
              name="entrega-cep"
              value={endereco.cep}
              mensagemDeErro={mensagemCep || undefined}
              onChange={(evento) =>
                setEndereco((atual) => ({ ...atual, cep: mascaraCep(evento.target.value) }))
              }
            />
            <div className="sm:col-span-2">
              <InputPadrao
                rotulo="Logradouro"
                name="entrega-logradouro"
                value={endereco.logradouro}
                onChange={(evento) =>
                  setEndereco((atual) => ({ ...atual, logradouro: evento.target.value }))
                }
              />
            </div>
            <InputPadrao
              rotulo="Número"
              name="entrega-numero"
              value={endereco.numero}
              onChange={(evento) =>
                setEndereco((atual) => ({ ...atual, numero: evento.target.value }))
              }
            />
            <InputPadrao
              rotulo="Bairro"
              name="entrega-bairro"
              value={endereco.bairro}
              onChange={(evento) =>
                setEndereco((atual) => ({ ...atual, bairro: evento.target.value }))
              }
            />
            <InputPadrao
              rotulo="Cidade"
              name="entrega-cidade"
              value={endereco.cidade}
              onChange={(evento) =>
                setEndereco((atual) => ({ ...atual, cidade: evento.target.value }))
              }
            />
            <InputPadrao
              rotulo="UF"
              name="entrega-uf"
              value={endereco.uf}
              onChange={(evento) => setEndereco((atual) => ({ ...atual, uf: evento.target.value }))}
            />
            </div>
            <EntregaMapaOrcamento
              itens={orcamento.itens}
              endereco={endereco}
              aoMudarEndereco={setEndereco}
              calculo={orcamento.calculoFrete}
              aoMudarCalculo={(c) => atualizar('calculoFrete', c)}
              valorFreteAtual={orcamento.valorFrete}
              aoUsarValorFrete={(valor) => {
                atualizar('valorFrete', valor)
                mostrarAviso(`Frete de ${valor.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })} aplicado ao orçamento.`)
              }}
              bloqueado={bloqueado}
            />
          </div>
        ) : null}

        {abaAtiva === 'complementares' ? (
          <div className="grid gap-3 print:hidden">
            <div className="space-y-1">
              <TextareaPadrao
                id="observacao-interna"
                rotulo={exigeObservacaoInterna(orcamento.prazoEntrega) ? 'Observação interna (obrigatória)' : 'Observação interna'}
                name="observacao-interna"
                value={observacoes}
                disabled={bloqueado}
                mensagemDeErro={mostrarErroObservacao ? faltaObservacaoInterna(orcamento.prazoEntrega, observacoes) ?? undefined : undefined}
                onChange={(evento) => setObservacoes(evento.target.value)}
              />
              <p className="text-xs text-muted-foreground">
                Só para a equipe; não vai para o cliente nem para a nota. Obrigatória quando o tipo de entrega é Entregar ou Por encomenda.
              </p>
            </div>
            <div className="space-y-1">
              <TextareaPadrao
                id="informacao-complementar-nf"
                rotulo="Informação complementar NF"
                name="informacao-complementar-nf"
                value={complementares}
                disabled={bloqueado}
                onChange={(evento) => setComplementares(evento.target.value)}
              />
              <p className="text-xs text-muted-foreground">Sai nas informações complementares da nota fiscal do pedido.</p>
            </div>
          </div>
        ) : null}

        {abaAtiva === 'anexos' ? (
          <div className="print:hidden">
            <AnexosContaReceber contaId={idGravado || null} apiBase="/orcamentos" descricao="Arquivos relacionados a este orçamento." somenteLeitura={bloqueado} />
          </div>
        ) : null}

        {abaAtiva === 'historico' ? (
          <ul className="space-y-2 print:hidden">
            {orcamento.historico.map((evento) => (
              <li key={evento.id} className="rounded-md border px-3 py-2 text-sm">
                <p>{evento.descricao}</p>
                <p className="text-xs text-muted-foreground">
                  {new Date(evento.createdAt).toLocaleString('pt-BR')}
                  {evento.usuario?.name ? ` · ${evento.usuario.name}` : ''}
                </p>
              </li>
            ))}
            {orcamento.historico.length === 0 ? <li className="text-sm text-muted-foreground">Nenhum registro</li> : null}
          </ul>
        ) : null}
      </CardPadrao>

      <div className="flex flex-wrap items-center justify-between gap-3 print:hidden [&_button]:min-h-11">
        <div className="grid w-full gap-2 sm:flex sm:w-auto sm:flex-wrap">
          <Button type="button" variant="outline" onClick={() => void imprimir()} disabled={ocupado}><Printer className="size-4" />Imprimir orçamento</Button>
          <Button type="button" variant="outline" onClick={() => void enviarAoCliente()} disabled={ocupado || !podeEnviarAoCliente || (!bloqueado && !podeGravar)} title={podeEnviarAoCliente ? undefined : 'Seu acesso não permite enviar o orçamento ao cliente'}><MessageCircle className="size-4" />Enviar ao cliente</Button>
        </div>
        <div className="grid w-full gap-2 sm:flex sm:w-auto sm:flex-wrap">
          <Button type="button" variant="outline" onClick={() => { if (window.confirm('Sair do orçamento? Alterações não salvas serão perdidas.')) roteador.push('/orcamentos') }}>
            Cancelar
          </Button>
          <Button type="button" variant="outline" onClick={() => void salvar()} disabled={ocupado || bloqueado || !podeGravar}>
            Salvar orçamento
          </Button>
          <BotaoPrimario type="button" onClick={() => void finalizar()} title={podeFecharPedido ? undefined : 'Seu acesso não permite fechar pedido'} disabled={ocupado || bloqueado || !podeGravar || !podeAprovar || !podeFecharPedido || !orcamento.clienteNome.trim() || orcamento.itens.length === 0}>
            Fechar pedido
          </BotaoPrimario>
        </div>
      </div>

      {modalFinalizadoAberto ? (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center bg-black/70 p-4 print:hidden"
          onClick={(e) => {
            if (e.target === e.currentTarget) fecharModalFinalizado()
          }}
          onKeyDown={(e) => {
            if (e.key === 'Escape') fecharModalFinalizado()
          }}
          role="presentation"
        >
          <div
            className="w-full max-w-md rounded-lg border border-border bg-card p-6 shadow-xl"
            role="alertdialog"
            aria-labelledby="modal-orcamento-finalizado-titulo"
            aria-describedby="modal-orcamento-finalizado-mensagem"
          >
            <h2 id="modal-orcamento-finalizado-titulo" className="text-lg font-semibold">
              Pedido fechado
            </h2>
            <p
              id="modal-orcamento-finalizado-mensagem"
              className="mt-2 text-sm text-muted-foreground"
            >
              O pedido foi fechado com sucesso. Conduza o cliente até o totem ou ao caixa para pagamento.
            </p>
            <div className="mt-6 flex justify-end">
              {/* Só fecha o aviso: o pagamento é feito no totem ou no caixa, não pelo vendedor. */}
              <BotaoPrimario type="button" name="fechar-aviso-pedido-fechado" onClick={fecharModalFinalizado} autoFocus>
                Ok, entendi
              </BotaoPrimario>
            </div>
          </div>
        </div>
      ) : null}
      <ModalImportarPedidoIa
        aberto={modalIaAberto}
        aoFechar={() => setModalIaAberto(false)}
        aoAdicionar={adicionarItensImportados}
      />
      <ModalDescontoOrcamento
        aberto={modalDescontoAberto}
        itens={orcamento.itens.map((item) => itemNaCondicao(item, orcamento.ajusteCondicaoPercentual))}
        selecionados={itensSelecionados}
        limite={perfil?.ehAdmin ? null : perfil?.descontoMaximo ?? 0}
        aoFechar={() => setModalDescontoAberto(false)}
        aoAplicar={aplicarDesconto}
      />
      <ModalLiberacaoDesconto
        mensagem={liberacaoFinalizar}
        textoAcao="Liberar e fechar pedido"
        aoLiberar={(liberacao) => finalizar(liberacao)}
        aoCancelar={() => setLiberacaoFinalizar(null)}
      />
      <ModalFotoProduto item={fotoAberta} aoFechar={fecharFoto} />
      <ModalEnviarWhatsapp envio={envioWhatsapp} aoFechar={fecharEnvioWhatsapp} />
      {documentoImpressao
        ? createPortal(
            <div className="documento-impressao">
              <DocumentoOrcamento dados={documentoImpressao} />
            </div>,
            document.body
          )
        : null}
      <ModalCopiarPedido
        aberto={modalCopiarAberto}
        aoFechar={() => setModalCopiarAberto(false)}
        aoCopiar={copiarPedido}
      />
    </div>
  )
}
