'use client'

import { ChangeEvent, FormEvent, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useRouterComTransicao as useRouter } from '@/components/compartilhado/provedor-transicao-telas'
import { ArrowLeft, Loader2, MessageCircle, Plus, Printer } from 'lucide-react'
import type { PrazoPagamento } from '@/components/pedidos-compra/bloco-pagamento-prazos'
import { CampoNumeroCompra } from '@/components/pedidos-compra/campo-numero-compra'
import { ComboboxPessoa } from '@/components/pedidos-compra/combobox-pessoa'
import { ComboboxProduto } from '@/components/pedidos-compra/combobox-produto'
import { ItensPedidoCompra } from '@/components/pedidos-compra/itens-pedido-compra'
import { ModalCopiarPedido, ModalTrazerSugestao, type ItemParaTrazer } from '@/components/pedidos-compra/modais-trazer-itens'
import { PagamentoPedidoCompra } from '@/components/pedidos-compra/pagamento-pedido-compra'
import { ConfirmacaoComSenha } from '@/components/compartilhado/confirmacao-com-senha'
import { ModalConfirmacao } from '@/components/compartilhado/modal-confirmacao'
import { ModalConferenciaIa } from '@/components/pedidos-compra/modal-conferencia-ia'
import {
  AbaAvaliacaoPedido,
  type AnexoFornecedor,
} from '@/components/pedidos-compra/aba-avaliacao-pedido'
import {
  mensagemToastAvisoWhatsapp,
  processarAvisoWhatsappPortal,
  type AvisoWhatsappPortal,
} from '@/lib/whatsapp-portal'
import { clienteHttp } from '@/services/api'
import { usePermissao } from '@/hooks/use-permissao'
import { useSessaoDoUsuario } from '@/components/compartilhado/sessao-do-usuario'
import { TituloPagina } from '@/components/ui/titulo-pagina'
import { classesCampoBase } from '@/components/ui/classes-campo'
import { BotaoPrimario } from '@/components/ui/botao-primario'
import { Button } from '@/components/ui/button'
import { Modal } from '@/components/ui/modal'
import { InputPadrao } from '@/components/ui/input-padrao'
import { SelectPadrao } from '@/components/ui/select-padrao'
import { Label } from '@/components/ui/label'
import { cn } from '@/lib/utils'
import { BadgeStatus } from '@/components/ui/badge-status'
import { Abas } from '@/components/ui/abas'
import { extrairMensagemApi } from '@/lib/extrair-mensagem-api'
import { validarArquivoAnexoFornecedor } from '@/lib/anexo-fornecedor'
import {
  montarPrazosParaPayload,
  prazosValoresIguais,
  sincronizarValoresParcelasComTotal,
  validarSomaParcelasManual,
} from '@/lib/parcelas-pagamento-pedido'
import { calcularVencimentoPorDias, formatarDataBr } from '@/lib/prazos-pagamento'
import { fatorDaLinha } from '@/lib/embalagem-compra'
import {
  obterVinculoFornecedor,
  preencherItemComProduto,
  recalcularCodigoUnidadeItem,
  resolverItensPorEmbalagem,
} from '@/lib/preencher-item-pedido-compra'
import {
  assinaturaDoPedido,
  pendenciasDoPedido,
  precoSugeridoDeCompra,
  progressoPedidoMinimo,
  totaisDoPedido,
  type PendenciaDoPedido,
} from '@/lib/pedido-compra-tela'
import {
  formatarPedido,
  podeConcluirPedido,
  rotuloStatusUi,
  varianteStatusUi,
} from '@/lib/status-pedido-compra'
import {
  AVISO_BAIXA_CREDITO_NF,
  AVISO_CONFERENCIA_NF,
  MODALIDADES,
  TIPOS_COMPRA,
  TIPOS_PENDENCIA,
  calcularTotalItem,
  creditoVazio,
  exigeDadosTransporte,
  formVazio,
  formatarData,
  formatarDataIso,
  formatarMoeda,
  itemVazio,
  mapearPrazosDoPedido,
  normalizarModalidadeTransporte,
  condicaoDePrazosForm,
  aplicarPrazosFornecedorNoForm,
  aplicarModalidadeTransportePadraoNoForm,
  parseNum,
  pedidoEditavel,
  pedidoExibeAbaAvaliacao,
  pendenciaVazia,
  type ContextoFornecedor,
  type HistoricoCompra,
  type ItemPedido,
  type ModoPedidoCompra,
  type PessoaOpcao,
  type ProdutoOpcao,
} from '@/lib/pedido-compra-shared'
import { CabecalhoColunaOrdenavel } from '@/components/ui/cabecalho-coluna-ordenavel'
import { useOrdenacaoColunas } from '@/hooks/use-ordenacao-colunas'
import { ordenarLista } from '@/lib/ordenacao-lista'

type Props = {
  modo: ModoPedidoCompra
  pedidoId?: string
}

const MENSAGEM_FORNECEDOR_ANTES_DOS_ITENS =
  'Escolha o fornecedor antes de incluir produtos: o preço, o código e a embalagem de cada item saem do cadastro dele.'

export function FormularioPedidoCompra({ modo, pedidoId }: Props) {
  const roteador = useRouter()
  const { estaAutenticado, carregando: carregandoSessao } = useSessaoDoUsuario()
  const podeCriar = usePermissao('compras:create')
  const podeEditar = usePermissao('compras:edit')
  const podeCancelar = usePermissao('compras:delete')

  const [fornecedores, setFornecedores] = useState<PessoaOpcao[]>([])
  const [transportadoras, setTransportadoras] = useState<PessoaOpcao[]>([])
  const [produtos, setProdutos] = useState<ProdutoOpcao[]>([])
  const [produtosBusca, setProdutosBusca] = useState<ProdutoOpcao[]>([])
  const [carregandoBuscaProdutos, setCarregandoBuscaProdutos] = useState(false)
  const [contexto, setContexto] = useState<ContextoFornecedor | null>(null)
  const [modalPendenciaAberto, setModalPendenciaAberto] = useState(false)
  const [modalCreditoAberto, setModalCreditoAberto] = useState(false)
  const [modalListaPendenciasAberto, setModalListaPendenciasAberto] = useState(false)
  const [modalListaCreditosAberto, setModalListaCreditosAberto] = useState(false)
  const [modalCancelarAberto, setModalCancelarAberto] = useState(false)
  const [modalEntradasAberto, setModalEntradasAberto] = useState(false)
  const [modalPedidosAbertosAberto, setModalPedidosAbertosAberto] = useState(false)
  const [modalHistoricoAberto, setModalHistoricoAberto] = useState(false)
  const [produtoHistoricoModal, setProdutoHistoricoModal] = useState('')
  const [textoMotivoCancelamento, setTextoMotivoCancelamento] = useState('')
  const [erroMotivoCancelamento, setErroMotivoCancelamento] = useState('')
  const [cancelandoPedido, setCancelandoPedido] = useState(false)
  const [formPendencia, setFormPendencia] = useState(pendenciaVazia)
  const [formCredito, setFormCredito] = useState(creditoVazio)
  const [salvandoPendencia, setSalvandoPendencia] = useState(false)
  const [salvandoCredito, setSalvandoCredito] = useState(false)
  const [erroModalPendencia, setErroModalPendencia] = useState('')
  const [erroModalCredito, setErroModalCredito] = useState('')
  const [mensagemPainelFornecedor, setMensagemPainelFornecedor] = useState('')
  const [numeroPedido, setNumeroPedido] = useState<number | undefined>()
  const [descricaoPedido, setDescricaoPedido] = useState('')
  const [portalLiberadoEm, setPortalLiberadoEm] = useState<string | null>(null)
  const [portalBloqueadoEm, setPortalBloqueadoEm] = useState<string | null>(null)
  const [anexosFornecedor, setAnexosFornecedor] = useState<AnexoFornecedor[]>([])
  const [liberandoPortal, setLiberandoPortal] = useState(false)
  const [voltandoParaRascunho, setVoltandoParaRascunho] = useState(false)
  const [confirmandoVoltarRascunho, setConfirmandoVoltarRascunho] = useState(false)
  const [mostrandoSenhaAprovacao, setMostrandoSenhaAprovacao] = useState(false)
  const [aprovandoPedido, setAprovandoPedido] = useState(false)
  const [erroAprovacao, setErroAprovacao] = useState('')
  const [mensagemPortal, setMensagemPortal] = useState('')
  const [abrindoWhatsapp, setAbrindoWhatsapp] = useState(false)
  const [mensagemDocumentos, setMensagemDocumentos] = useState('')
  const [enviandoAnexo, setEnviandoAnexo] = useState(false)
  const [anexoEmConferencia, setAnexoEmConferencia] = useState<AnexoFornecedor | null>(null)
  const [form, setForm] = useState(formVazio)
  const [salvando, setSalvando] = useState(false)
  const [carregandoPedido, setCarregandoPedido] = useState(modo !== 'novo')
  const [carregandoCatalogos, setCarregandoCatalogos] = useState(true)
  const [erro, setErro] = useState('')
  const [avisoTela, setAvisoTela] = useState('')
  const [estoques, setEstoques] = useState<Record<string, number>>({})
  const [trocandoFornecedor, setTrocandoFornecedor] = useState(false)
  const [modalCopiarAberto, setModalCopiarAberto] = useState(false)
  const [modalSugestaoAberto, setModalSugestaoAberto] = useState(false)
  const [confirmandoSaida, setConfirmandoSaida] = useState(false)
  const [confirmandoLimparItens, setConfirmandoLimparItens] = useState(false)
  const [imprimindo, setImprimindo] = useState(false)
  const [mostrarErros, setMostrarErros] = useState(false)
  /** Assinatura do pedido como está gravado (null = ainda não comparado). */
  const [assinaturaSalva, setAssinaturaSalva] = useState<string | null>(null)
  const [historicoProdutos, setHistoricoProdutos] = useState<Record<string, HistoricoCompra[]>>({})
  const historicoProdutosRef = useRef(historicoProdutos)
  historicoProdutosRef.current = historicoProdutos
  const { ordenacao: ordenacaoHistorico, alternarOrdenacao: alternarOrdenacaoHistorico } =
    useOrdenacaoColunas<'pedido' | 'fornecedor' | 'data' | 'quantidade' | 'preco' | 'custo'>()
  const [abaAtiva, setAbaAtiva] = useState<'pedido' | 'avaliacao'>('pedido')
  const requisicaoContextoRef = useRef(0)
  const requisicaoBuscaProdutosRef = useRef(0)
  const abaInicialDefinidaRef = useRef(false)
  const deveAplicarPrazosFornecedorRef = useRef(false)
  const catalogosProntosRef = useRef(false)
  const formRef = useRef(form)
  const produtosRef = useRef(produtos)
  formRef.current = form
  produtosRef.current = produtos

  const modoEdicao = modo !== 'novo'
  const pedidoBloqueado = modoEdicao && ['cancelado', 'recebido', 'aprovado'].includes(form.status)
  const modoVisualizacao =
    modo === 'visualizar' || (modo === 'editar' && (!pedidoEditavel(form.status) || !podeEditar))
  const somenteLeitura = modoVisualizacao || pedidoBloqueado
  const camposDesabilitados =
    somenteLeitura || carregandoCatalogos || (modoEdicao ? !podeEditar : !podeCriar)
  const podeSalvar = modoEdicao ? podeEditar : podeCriar
  // Registrar pendência ou crédito do fornecedor é gravação: o servidor pede a permissão de editar compras.
  const podeGerenciarCreditoPendencia = podeEditar
  const podeCancelarPedido = modoEdicao && podeCancelar && pedidoEditavel(form.status)
  const statusExibido = modoEdicao ? form.status : 'rascunho'
  const idAtual = pedidoId ?? ''
  const exibeAbaAvaliacao = modoEdicao && pedidoExibeAbaAvaliacao(form.status)

  const carregarCatalogos = useCallback(async () => {
    const mostrarLoading = !catalogosProntosRef.current
    if (mostrarLoading) setCarregandoCatalogos(true)
    try {
      const [resForn, resTrans] = await Promise.all([
        clienteHttp.get('/fornecedores'),
        clienteHttp.get('/transportadoras'),
      ])
      setFornecedores(
        (resForn.data.fornecedores ?? [])
          .filter((f: { ativo: boolean }) => f.ativo)
          .map((f: { id: string; nome: string }) => ({ id: f.id, nome: f.nome }))
      )
      setTransportadoras(
        (resTrans.data.transportadoras ?? [])
          .filter((t: { ativo: boolean }) => t.ativo)
          .map((t: { id: string; nome: string }) => ({ id: t.id, nome: t.nome }))
      )
      catalogosProntosRef.current = true
    } catch {
      setErro('Erro ao carregar catálogos.')
    } finally {
      if (mostrarLoading) setCarregandoCatalogos(false)
    }
  }, [])

  function mapearProdutoApiParaOpcao(p: {
    id: string
    nomeVenda: string
    sku: string | null
    urlFotoMiniatura?: string | null
    marca?: string | null
    unidade: string
    codigoBarras?: string | null
    embalagensMaster?: { codigoBarras?: string | null; quantidade?: number | null }[]
    codigoOrigem?: string | null
    precoCusto?: number | null
    bloqueadoCompra?: boolean
    fornecedores?: {
      fornecedorPessoaId: string
      codigoFornecedor: string | null
      unidadeEntrada: string | null
      multiploEntrada?: number | null
      multiplicadorEntrada?: number | null
    }[]
  }): ProdutoOpcao {
    return {
      id: p.id,
      nomeVenda: p.nomeVenda,
      sku: p.sku,
      urlFotoMiniatura: p.urlFotoMiniatura ?? null,
      marca: p.marca ?? '',
      unidade: p.unidade,
      codigoBarras: p.codigoBarras ?? null,
      codigosBarrasEmbalagem: (p.embalagensMaster ?? []).map((e) => e.codigoBarras ?? null),
      embalagensMaster: (p.embalagensMaster ?? []).map((e) => ({
        quantidade:
          e.quantidade == null || !Number.isFinite(Number(e.quantidade))
            ? null
            : Number(e.quantidade),
      })),
      codigoOrigem: p.codigoOrigem ?? null,
      precoCusto: p.precoCusto ?? null,
      bloqueadoCompra: p.bloqueadoCompra ?? false,
      fornecedores: (p.fornecedores ?? []).map((f) => ({
        fornecedorPessoaId: f.fornecedorPessoaId,
        codigoFornecedor: f.codigoFornecedor ?? null,
        unidadeEntrada: f.unidadeEntrada ?? null,
        multiploEntrada: f.multiploEntrada ?? null,
        multiplicadorEntrada: f.multiplicadorEntrada ?? null,
      })),
    }
  }

  const mesclarProdutosNoCache = useCallback((novos: ProdutoOpcao[]) => {
    if (!novos.length) return
    setProdutos((prev) => {
      const mapa = new Map(prev.map((p) => [p.id, p]))
      for (const produto of novos) {
        mapa.set(produto.id, produto)
      }
      return [...mapa.values()]
    })
  }, [])

  const buscarProdutosPedido = useCallback(
    async (termo: string) => {
      // Só a busca mais recente vale: resposta atrasada de um termo antigo não troca a lista.
      const requisicao = ++requisicaoBuscaProdutosRef.current
      setCarregandoBuscaProdutos(true)
      try {
        const params = new URLSearchParams({
          pagina: '1',
          limite: '50',
          incluirInativos: 'false',
        })
        if (termo.trim()) params.set('q', termo.trim())
        const { data } = await clienteHttp.get(`/produtos?${params}`)
        if (requisicao !== requisicaoBuscaProdutosRef.current) return
        const mapeados = (data.produtos ?? [])
          .filter((p: { ativo?: boolean; bloqueadoCompra?: boolean }) => p.ativo !== false)
          .map(mapearProdutoApiParaOpcao)
        setProdutosBusca(mapeados)
        mesclarProdutosNoCache(mapeados)
      } catch {
        if (requisicao === requisicaoBuscaProdutosRef.current) setProdutosBusca([])
      } finally {
        if (requisicao === requisicaoBuscaProdutosRef.current) setCarregandoBuscaProdutos(false)
      }
    },
    [mesclarProdutosNoCache]
  )

  const hidratarProdutosPorIds = useCallback(
    async (ids: string[]) => {
      const unicos = [...new Set(ids.filter(Boolean))]
      if (!unicos.length) return
      try {
        const params = new URLSearchParams({
          ids: unicos.join(','),
          incluirInativos: 'true',
        })
        const { data } = await clienteHttp.get(`/produtos?${params}`)
        const mapeados = (data.produtos ?? []).map(mapearProdutoApiParaOpcao)
        mesclarProdutosNoCache(mapeados)
      } catch {
        // mantém cache atual; itens ainda exibem produtoNome do pedido
      }
    },
    [mesclarProdutosNoCache]
  )
  const carregarContexto = useCallback(async (fornecedorId: string, aplicarPrazos = false) => {
    if (!fornecedorId) {
      setContexto(null)
      return
    }
    const requisicaoId = ++requisicaoContextoRef.current
    try {
      const { data } = await clienteHttp.get(`/pedidos-compra/fornecedor/${fornecedorId}/contexto`, {
        params: pedidoId ? { pedidoId } : undefined,
      })
      if (requisicaoId !== requisicaoContextoRef.current) return
      // Resposta sem as listas (servidor antigo): trata como fornecedor sem histórico em vez de quebrar a tela.
      setContexto({
        ...data,
        pedidosAbertos: data.pedidosAbertos ?? [],
        creditos: data.creditos ?? [],
        pendencias: data.pendencias ?? [],
        ultimasEntradas: data.ultimasEntradas ?? [],
        historicoComprasProduto: data.historicoComprasProduto ?? [],
      })
      if (aplicarPrazos) {
        const prazosFornecedor = (data.prazosPagamentoFornecedor ?? []) as number[]
        setForm((f) => ({
          ...f,
          ...aplicarPrazosFornecedorNoForm(prazosFornecedor, f.dataFaturamento),
          ...aplicarModalidadeTransportePadraoNoForm(data.modalidadeTransportePadrao),
        }))
      }
    } catch {
      if (requisicaoId !== requisicaoContextoRef.current) return
      setContexto(null)
    }
  }, [pedidoId])

  const carregarHistoricoProduto = useCallback(async (produtoId: string) => {
    if (!produtoId) return
    try {
      const { data } = await clienteHttp.get(`/pedidos-compra/produto/${produtoId}/historico`)
      setHistoricoProdutos((prev) => ({ ...prev, [produtoId]: data.historico ?? [] }))
    } catch {
      setHistoricoProdutos((prev) => ({ ...prev, [produtoId]: [] }))
    }
  }, [])

  const carregarPedidoNoForm = useCallback(
    async (id: string) => {
      const { data } = await clienteHttp.get(`/pedidos-compra/${id}`)
      const p = data.pedido
      const modalidadeTransporte = normalizarModalidadeTransporte(p.modalidadeTransporte)
      // Não zerar frete/transportadora no estado: a UI já oculta quando CIF.
      deveAplicarPrazosFornecedorRef.current = false
      setNumeroPedido(p.numero)
      setDescricaoPedido(p.descricao ?? '')
      setPortalLiberadoEm(p.portalLiberadoEm ?? null)
      setPortalBloqueadoEm(p.portalBloqueadoEm ?? null)
      setAnexosFornecedor(p.anexosFornecedor ?? [])
      setForm({
        fornecedorPessoaId: p.fornecedorPessoaId,
        transportadoraPessoaId: p.transportadoraPessoaId ?? '',
        modalidadeTransporte,
        condicaoPagamento: p.condicaoPagamento ?? '',
        tipoCompra: p.tipoCompra ?? 'revenda',
        dataFaturamento: formatarDataIso(p.dataFaturamento),
        previsaoEntrega: formatarDataIso(p.previsaoEntrega),
        valorFrete: p.valorFrete != null ? String(p.valorFrete) : '',
        valorFreteSugerido: p.valorFreteSugerido != null ? String(p.valorFreteSugerido) : '0',
        rateioParcelas: p.rateioParcelas ?? 'igual',
        prazos: Array.isArray(p.prazosPagamento) && p.prazosPagamento.length > 0
          ? mapearPrazosDoPedido(p.prazosPagamento as PrazoPagamento[], formatarDataIso(p.dataFaturamento))
          : [{ numero: 1, dias: '', vencimento: '', valor: '' }],
        observacoes: p.observacoes ?? '',
        observacoesInternas: p.observacoesInternas ?? '',
        creditoFornecedorId: p.creditoFornecedorId ?? '',
        creditoAplicado: p.creditoAplicado != null ? String(p.creditoAplicado) : '',
        status: p.status,
        motivoCancelamento: p.motivoCancelamento ?? '',
        itens: p.itens.map(
          (
            i: ItemPedido & {
              produtoNome: string
              produtoSku: string | null
              produtoMarca?: string | null
            }
          ) => ({
          id: i.id,
          produtoId: i.produtoId,
          produtoNome: i.produtoNome,
          produtoSku: i.produtoSku,
          produtoMarca: i.produtoMarca ?? null,
          codigoOriginal: i.codigoOriginal ?? '',
          quantidade: String(i.quantidade),
          unidade: i.unidade,
          precoUnitario: String(i.precoUnitario),
          percentualDesconto: i.percentualDesconto != null ? String(i.percentualDesconto) : '0',
          valorDesconto: i.valorDesconto != null ? String(i.valorDesconto) : '0',
          outrasDespesas: i.outrasDespesas != null ? String(i.outrasDespesas) : '0',
          previsaoEntrega: formatarDataIso(i.previsaoEntrega),
          itensPorEmbalagem: i.itensPorEmbalagem,
          total: i.total,
          totalLiquido: i.totalLiquido,
        })),
      })
      for (const item of p.itens) {
        if (item.produtoId) {
          void carregarHistoricoProduto(item.produtoId)
        }
      }
      const idsItens = (p.itens as { produtoId?: string }[])
        .map((i) => i.produtoId)
        .filter((id): id is string => Boolean(id))
      void hidratarProdutosPorIds(idsItens)
      // Ao abrir um pedido já enviado ao fornecedor, foca direto na avaliação —
      // é o que o comprador precisa resolver, sem depender do fornecedor conferir antes.
      if (!abaInicialDefinidaRef.current) {
        abaInicialDefinidaRef.current = true
        if (p.status === 'enviado') {
          setAbaAtiva('avaliacao')
        }
      }
      return p
    },
    [carregarHistoricoProduto, hidratarProdutosPorIds]
  )

  async function liberarPortalFornecedor() {
    if (!pedidoId) return
    setLiberandoPortal(true)
    setMensagemPortal('')
    try {
      const { data } = await clienteHttp.post(`/pedidos-compra/${pedidoId}/liberar-portal`)
      setPortalLiberadoEm(new Date().toISOString())
      setPortalBloqueadoEm(null)
      const aviso = data as AvisoWhatsappPortal
      processarAvisoWhatsappPortal(aviso)
      setMensagemPortal(mensagemToastAvisoWhatsapp(aviso, 'Enviado ao fornecedor'))
    } catch (e: unknown) {
      setMensagemPortal(extrairMensagemApi(e, 'Erro ao enviar o pedido ao fornecedor.'))
    } finally {
      setLiberandoPortal(false)
    }
  }

  async function abrirWhatsappCredenciaisFornecedor() {
    if (!pedidoId) {
      setErro('Salve o pedido antes de avisar o fornecedor pelo WhatsApp.')
      return
    }
    setAbrindoWhatsapp(true)
    setErro('')
    setMensagemPortal('')
    try {
      const { data } = await clienteHttp.get(`/pedidos-compra/${pedidoId}/whatsapp-credenciais`)
      const aviso = data as AvisoWhatsappPortal
      processarAvisoWhatsappPortal(aviso)
      if (!aviso.avisoWhatsappDisponivel || !aviso.telefonesWhatsapp?.length) {
        setMensagemPortal(
          aviso.mensagemAviso ??
            'Marque a opção WhatsApp em pelo menos um telefone do fornecedor.'
        )
      }
    } catch (e: unknown) {
      setErro(extrairMensagemApi(e, 'Erro ao abrir o WhatsApp do fornecedor.'))
    } finally {
      setAbrindoWhatsapp(false)
    }
  }

  async function voltarPedidoParaRascunho() {
    if (!pedidoId) return
    setVoltandoParaRascunho(true)
    setMensagemPortal('')
    try {
      const { data } = await clienteHttp.post(`/pedidos-compra/${pedidoId}/voltar-para-rascunho`)
      const p = data.pedido as {
        status?: string
        portalLiberadoEm?: string | null
        portalBloqueadoEm?: string | null
        anexosFornecedor?: AnexoFornecedor[]
      } | undefined
      // Preserva o formulário atual — só sincroniza status/portal (e anexos se vierem).
      setForm((f) => ({ ...f, status: p?.status ?? 'rascunho' }))
      if (p?.portalLiberadoEm !== undefined) {
        setPortalLiberadoEm(p.portalLiberadoEm ?? null)
      }
      setPortalBloqueadoEm(p?.portalBloqueadoEm ?? new Date().toISOString())
      if (Array.isArray(p?.anexosFornecedor)) {
        setAnexosFornecedor(p.anexosFornecedor)
      }
      setAbaAtiva('pedido')
      setMensagemPainelFornecedor(
        'Pedido voltou para rascunho. O portal do fornecedor foi bloqueado — envie novamente ao fornecedor após aprovar o pedido.'
      )
    } catch (e: unknown) {
      setMensagemPortal(extrairMensagemApi(e, 'Erro ao voltar o pedido para rascunho.'))
    } finally {
      setVoltandoParaRascunho(false)
    }
  }

  function lerArquivoComoBase64(arquivo: File): Promise<string> {
    return new Promise((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => {
        const resultado = reader.result as string
        resolve(resultado.includes(',') ? resultado.split(',')[1] : resultado)
      }
      reader.onerror = () => reject(new Error('Erro ao ler arquivo'))
      reader.readAsDataURL(arquivo)
    })
  }

  async function enviarAnexoFornecedorInterno(e: ChangeEvent<HTMLInputElement>) {
    const arquivo = e.target.files?.[0]
    e.target.value = ''
    if (!arquivo || !pedidoId) return

    const validacao = validarArquivoAnexoFornecedor(arquivo.name, arquivo.type)
    if ('erro' in validacao) {
      setMensagemDocumentos(validacao.erro)
      return
    }

    setEnviandoAnexo(true)
    setMensagemDocumentos('')
    try {
      const base64Arquivo = await lerArquivoComoBase64(arquivo)
      const { data } = await clienteHttp.post(`/pedidos-compra/${pedidoId}/anexos-fornecedor`, {
        nomeArquivo: arquivo.name,
        mimeType: validacao.mimeType,
        base64Arquivo,
      })
      setAnexosFornecedor((atual) => [
        {
          id: data.anexo.id,
          nomeArquivo: data.anexo.nomeArquivo,
          mimeType: validacao.mimeType,
          tamanhoBytes: arquivo.size,
          enviadoEm: data.anexo.enviadoEm,
          tipoAnexo: 'documento_fornecedor',
          anexoOrigemId: null,
          conferidoEm: null,
          statusConferencia: 'pendente',
          motivoAjuste: null,
          relatorioConferencia: null,
        },
        ...atual,
      ])
      setMensagemDocumentos(
        'Documento anexado. Você pode baixar, aprovar, solicitar ajuste ou conferir com IA (opcional).'
      )
    } catch (erro: unknown) {
      setMensagemDocumentos(extrairMensagemApi(erro, 'Erro ao enviar o documento.'))
    } finally {
      setEnviandoAnexo(false)
    }
  }

  async function baixarAnexoFornecedor(anexo: AnexoFornecedor) {
    if (!pedidoId) return
    const resposta = await clienteHttp.get(
      `/pedidos-compra/${pedidoId}/anexos-fornecedor/${anexo.id}/download`,
      { responseType: 'blob' }
    )
    const url = window.URL.createObjectURL(new Blob([resposta.data]))
    const link = document.createElement('a')
    link.href = url
    link.download = anexo.nomeArquivo
    document.body.appendChild(link)
    link.click()
    link.remove()
    window.URL.revokeObjectURL(url)
  }

  function removerAnexoDaLista(anexoId: string) {
    setAnexosFornecedor((atual) => atual.filter((a) => a.id !== anexoId))
  }

  async function confirmarAprovacaoPedido() {
    if (!pedidoId) return
    setAprovandoPedido(true)
    setErroAprovacao('')
    try {
      const { data } = await clienteHttp.post<{ avisoLimite?: string | null }>(`/pedidos-compra/${pedidoId}/aprovar`)
      setMostrandoSenhaAprovacao(false)
      setPortalBloqueadoEm(new Date().toISOString())
      setMensagemPortal(
        'Pedido aprovado. O fornecedor não tem mais acesso ao portal e o pedido segue no sistema.' +
          (data?.avisoLimite ? ` ${data.avisoLimite}` : '')
      )
      await carregarPedidoNoForm(pedidoId)
    } catch (e: unknown) {
      setErroAprovacao(extrairMensagemApi(e, 'Erro ao aprovar o pedido.'))
    } finally {
      setAprovandoPedido(false)
    }
  }

  useEffect(() => {
    if (carregandoSessao || !estaAutenticado) return
    void carregarCatalogos()
  }, [carregandoSessao, estaAutenticado, carregarCatalogos])

  useEffect(() => {
    if (carregandoSessao || !estaAutenticado) return
    if (modo === 'novo') {
      setCarregandoPedido(false)
      return
    }
    if (!pedidoId) {
      setErro('Pedido não informado.')
      setCarregandoPedido(false)
      return
    }
    setCarregandoPedido(true)
    setErro('')
    void carregarPedidoNoForm(pedidoId)
      .catch(() => setErro('Erro ao carregar pedido.'))
      .finally(() => setCarregandoPedido(false))
  }, [carregandoSessao, estaAutenticado, modo, pedidoId, carregarPedidoNoForm])

  useEffect(() => {
    if (!form.fornecedorPessoaId) {
      setContexto(null)
      return
    }
    const aplicarPrazos = deveAplicarPrazosFornecedorRef.current
    deveAplicarPrazosFornecedorRef.current = false
    void carregarContexto(form.fornecedorPessoaId, aplicarPrazos)
    // Re-hidrata produtos já usados para refletir vínculo/embalagem atualizados.
    const ids = [
      ...formRef.current.itens.map((i) => i.produtoId),
      ...produtosRef.current.map((p) => p.id),
    ]
    void hidratarProdutosPorIds(ids)
  }, [form.fornecedorPessoaId, carregarContexto, hidratarProdutosPorIds])
  function selecionarFornecedor(fornecedorId: string) {
    const mudou = fornecedorId !== form.fornecedorPessoaId
    if (!mudou) return

    if (!fornecedorId) {
      requisicaoContextoRef.current += 1
      setContexto(null)
      setForm((f) => ({
        ...f,
        fornecedorPessoaId: '',
        creditoFornecedorId: '',
        creditoAplicado: '',
        ...aplicarPrazosFornecedorNoForm([], f.dataFaturamento),
      }))
      return
    }

    deveAplicarPrazosFornecedorRef.current = true
    setForm((f) => ({
      ...f,
      fornecedorPessoaId: fornecedorId,
      creditoFornecedorId: '',
      creditoAplicado: '',
      itens: f.itens.map((item) => {
        if (!item.produtoId) return item
        const produto = produtos.find((p) => p.id === item.produtoId)
        if (!produto) return item
        // O preço digitado é da embalagem do fornecedor de antes: converte para a do novo.
        const antes = fatorDaLinha(item, produto, f.fornecedorPessoaId, descricaoPedido)
        const agora = resolverItensPorEmbalagem(produto, fornecedorId)
        const precoUnitario = antes === agora ? item.precoUnitario : String(Math.round((parseNum(item.precoUnitario) / antes) * agora * 10000) / 10000)
        return { ...recalcularCodigoUnidadeItem(item, produto, fornecedorId), precoUnitario, itensPorEmbalagem: agora }
      }),
    }))
  }

  function voltarParaLista(mensagem?: string) {
    const qs = mensagem ? `?mensagem=${encodeURIComponent(mensagem)}` : ''
    roteador.push(`/pedidos-compra${qs}`)
  }

  function abrirHistoricoProduto(produtoId: string) {
    setProdutoHistoricoModal(produtoId)
    void carregarHistoricoProduto(produtoId)
    setModalHistoricoAberto(true)
  }

  function atualizarPrazos(prazos: PrazoPagamento[]) {
    setForm((f) => ({
      ...f,
      prazos,
      condicaoPagamento: condicaoDePrazosForm(prazos),
    }))
  }

  /** Produtos pelo id, direto do servidor (e guardados no cache da tela). */
  async function buscarProdutosPorIds(ids: string[]): Promise<ProdutoOpcao[]> {
    const unicos = [...new Set(ids.filter(Boolean))]
    if (!unicos.length) return []
    const noCache = produtosRef.current.filter((p) => unicos.includes(p.id))
    if (noCache.length === unicos.length) return noCache
    const params = new URLSearchParams({ ids: unicos.join(','), incluirInativos: 'true' })
    const { data } = await clienteHttp.get(`/produtos?${params}`)
    const mapeados = ((data.produtos ?? []) as Parameters<typeof mapearProdutoApiParaOpcao>[0][])
      .filter((p) => unicos.includes(p.id))
      .map(mapearProdutoApiParaOpcao)
    mesclarProdutosNoCache(mapeados)
    return mapeados
  }

  /** Histórico de compras do produto (do cache da tela ou do servidor). */
  async function historicoDoProduto(produtoId: string): Promise<HistoricoCompra[]> {
    const guardado = historicoProdutosRef.current[produtoId]
    if (guardado !== undefined) return guardado
    try {
      const { data } = await clienteHttp.get(`/pedidos-compra/produto/${produtoId}/historico`)
      const historico = (data.historico ?? []) as HistoricoCompra[]
      setHistoricoProdutos((prev) => ({ ...prev, [produtoId]: historico }))
      return historico
    } catch {
      return []
    }
  }

  /** Linha nova do pedido para o produto: unidade e código do vínculo com o fornecedor e preço sugerido. */
  async function montarItemDoProduto(produto: ProdutoOpcao, dados: { quantidade?: number; precoUnitario?: number; percentualDesconto?: number; itensPorEmbalagem?: number; unidade?: string } = {}): Promise<ItemPedido> {
    // (a quantidade em `dados` já vem na unidade do pedido: embalagens do fornecedor)
    const historico = await historicoDoProduto(produto.id)
    const formAtual = formRef.current
    const base = preencherItemComProduto({ ...itemVazio(), previsaoEntrega: '' }, produto, formAtual.fornecedorPessoaId, '', historico)
    // Copiado de outro pedido: quantidade e preço são da embalagem de lá.
    const itensPorEmbalagem = dados.itensPorEmbalagem ?? resolverItensPorEmbalagem(produto, formAtual.fornecedorPessoaId)
    const sugerido = precoSugeridoDeCompra(formAtual.fornecedorPessoaId, produto.precoCusto, historico, itensPorEmbalagem)
    const vinculo = obterVinculoFornecedor(produto, formAtual.fornecedorPessoaId)
    const multiplo = Number(vinculo?.multiploEntrada) > 0 ? Number(vinculo?.multiploEntrada) : 1
    return {
      ...base,
      unidade: dados.itensPorEmbalagem && dados.unidade ? dados.unidade : base.unidade,
      itensPorEmbalagem,
      quantidade: String(dados.quantidade && dados.quantidade > 0 ? dados.quantidade : multiplo),
      precoUnitario: String(dados.precoUnitario ?? sugerido.valor),
      origemPreco: dados.precoUnitario != null ? '' : sugerido.origem,
      percentualDesconto: String(dados.percentualDesconto ?? 0),
    }
  }

  function focarCampo(id: string) {
    requestAnimationFrame(() => {
      const alvo = document.getElementById(id)
      if (!alvo) return
      // Bloco que só embrulha o campo (busca de fornecedor, transportadora): o foco vai para o campo de dentro.
      const ehCampo = alvo instanceof HTMLInputElement || alvo instanceof HTMLSelectElement || alvo instanceof HTMLTextAreaElement || alvo instanceof HTMLButtonElement
      const campo = ehCampo ? alvo : alvo.querySelector<HTMLElement>('input:not([disabled]), select:not([disabled]), textarea:not([disabled]), button:not([disabled])') ?? alvo
      alvo.scrollIntoView({ block: 'center', behavior: 'smooth' })
      campo.focus({ preventScroll: true })
      if (campo instanceof HTMLInputElement && campo.type === 'text') campo.select()
    })
  }

  /** Produto escolhido na busca: entra no fim da lista com a quantidade em foco. Repetido só ganha o foco. */
  async function incluirProduto(produto: ProdutoOpcao): Promise<string> {
    if (!formRef.current.fornecedorPessoaId) return MENSAGEM_FORNECEDOR_ANTES_DOS_ITENS
    if (produto.bloqueadoCompra) return `${produto.nomeVenda} está bloqueado para compra.`
    const posicaoExistente = formRef.current.itens.filter((i) => i.produtoId).findIndex((i) => i.produtoId === produto.id)
    if (posicaoExistente >= 0) {
      focarCampo(`quantidade-item-${posicaoExistente + 1}`)
      return `${produto.nomeVenda} já está no pedido: a quantidade dele ficou em foco para você ajustar.`
    }
    const item = await montarItemDoProduto(produto)
    setForm((f) => {
      if (f.itens.some((i) => i.produtoId === produto.id)) return f
      return { ...f, itens: [...f.itens.filter((i) => i.produtoId), item] }
    })
    // A linha nova só existe na tela depois de desenhada: procura a posição dela nesse momento.
    setTimeout(() => {
      const posicao = formRef.current.itens.filter((i) => i.produtoId).findIndex((i) => i.produtoId === produto.id)
      if (posicao >= 0) focarCampo(`quantidade-item-${posicao + 1}`)
    }, 0)
    const semVinculo = !obterVinculoFornecedor(produto, formRef.current.fornecedorPessoaId)
    if (!(Number(item.precoUnitario) > 0)) return `${produto.nomeVenda} não tem preço de compra anterior nem custo no cadastro: informe o preço.`
    return semVinculo ? `${produto.nomeVenda} não tem vínculo com este fornecedor no cadastro do produto (sem código do fornecedor e embalagem).` : ''
  }

  /** Itens vindos de outro pedido ou da sugestão: o que já está no pedido tem a quantidade (e o preço) trocados. */
  async function trazerItens(lista: ItemParaTrazer[], origem: string) {
    setModalCopiarAberto(false)
    setModalSugestaoAberto(false)
    setErro('')
    try {
      const produtosDaLista = await buscarProdutosPorIds(lista.map((l) => l.produtoId))
      const porId = new Map(produtosDaLista.map((p) => [p.id, p]))
      const novos: ItemPedido[] = []
      let fora = 0
      for (const linha of lista) {
        const produto = porId.get(linha.produtoId)
        if (!produto || produto.bloqueadoCompra || !(linha.quantidade > 0)) {
          fora++
          continue
        }
        // A sugestão vem em unidades de venda; o pedido é em embalagens do fornecedor (arredonda para cima).
        const porEmbalagem = linha.emUnidadesDeVenda ? resolverItensPorEmbalagem(produto, formRef.current.fornecedorPessoaId) : 1
        const quantidade = porEmbalagem > 1 ? Math.ceil(linha.quantidade / porEmbalagem) : linha.quantidade
        novos.push(await montarItemDoProduto(produto, { ...linha, quantidade }))
      }
      const porProduto = new Map(novos.map((n) => [n.produtoId, n]))
      const origemSemPreco = new Set(lista.filter((l) => l.precoUnitario == null).map((l) => l.produtoId))
      const jaNoPedido = new Set(formRef.current.itens.map((i) => i.produtoId))
      const trocados = novos.filter((n) => jaNoPedido.has(n.produtoId)).length
      // Quem já estava no pedido fica na mesma linha: a sugestão troca só a quantidade; a cópia de outro pedido troca também preço e desconto.
      setForm((f) => {
        const presentes = new Set(f.itens.map((i) => i.produtoId))
        const atualizados = f.itens
          .filter((i) => i.produtoId)
          .map((i) => {
            const novo = porProduto.get(i.produtoId)
            if (!novo) return i
            if (!origemSemPreco.has(i.produtoId)) return novo
            // A linha pode estar em outra embalagem (ou em unidades): converte a quantidade para a dela.
            const daLinha = fatorDaLinha(i, porId.get(i.produtoId), f.fornecedorPessoaId, descricaoPedido)
            const unidades = parseNum(novo.quantidade) * (novo.itensPorEmbalagem ?? 1)
            return { ...i, quantidade: String(Math.ceil(unidades / daLinha - 1e-9)) }
          })
        return { ...f, itens: [...atualizados, ...novos.filter((n) => !presentes.has(n.produtoId))] }
      })
      const partes = [`${novos.length} ${novos.length === 1 ? 'item trazido' : 'itens trazidos'} ${origem}.`]
      if (trocados > 0) partes.push(`${trocados} já ${trocados === 1 ? 'estava' : 'estavam'} no pedido e ${trocados === 1 ? 'foi atualizado' : 'foram atualizados'}.`)
      if (fora > 0) partes.push(`${fora} ${fora === 1 ? 'ficou' : 'ficaram'} de fora (produto bloqueado para compra, sem quantidade ou não encontrado).`)
      partes.push('Confira quantidades e preços.')
      setAvisoTela(partes.join(' '))
    } catch (err: unknown) {
      setErro(extrairMensagemApi(err, 'Não foi possível trazer os itens.'))
    }
  }

  function mudarItem(indice: number, mudanca: Partial<ItemPedido>) {
    setForm((f) => ({ ...f, itens: f.itens.map((item, i) => (i === indice ? { ...item, ...mudanca } : item)) }))
  }

  function removerItens(indices: number[]) {
    const remover = new Set(indices)
    setForm((f) => ({ ...f, itens: f.itens.filter((_, i) => !remover.has(i)) }))
  }

  const exibeDadosTransporte = exigeDadosTransporte(form.modalidadeTransporte)

  function mudarModalidadeTransporte(modalidade: string) {
    setForm((f) => {
      if (!exigeDadosTransporte(modalidade)) {
        return {
          ...f,
          modalidadeTransporte: modalidade,
          transportadoraPessoaId: '',
          valorFrete: '',
          valorFreteSugerido: '0',
        }
      }
      return { ...f, modalidadeTransporte: modalidade }
    })
  }

  function mudarDataFaturamento(dataFaturamento: string) {
    setForm((f) => {
      const prazos = f.prazos.map((p) => ({
        ...p,
        vencimento: calcularVencimentoPorDias(dataFaturamento, p.dias ?? ''),
      }))
      return { ...f, dataFaturamento, prazos, condicaoPagamento: condicaoDePrazosForm(prazos) }
    })
  }

  function aoSelecionarCredito(creditoId: string) {
    setForm((f) => {
      const credito = contexto?.creditos.find((c) => c.id === creditoId)
      return {
        ...f,
        creditoFornecedorId: creditoId,
        creditoAplicado: credito ? String(credito.saldo) : '',
      }
    })
  }

  function limparCredito() {
    setForm((f) => ({ ...f, creditoFornecedorId: '', creditoAplicado: '' }))
  }

  const creditoSelecionado = contexto?.creditos.find((c) => c.id === form.creditoFornecedorId)
  const saldoMaxCredito = creditoSelecionado?.saldo ?? 0
  const creditoNum = form.creditoAplicado ? parseNum(form.creditoAplicado) : 0
  // Pedido já gravado com crédito que o contexto ainda não trouxe: não acusa erro antes da hora.
  const creditoValido =
    !form.creditoFornecedorId ||
    !contexto ||
    (Number.isFinite(creditoNum) && creditoNum > 0 && creditoNum <= saldoMaxCredito + 0.004)
  const totais = totaisDoPedido(form, creditoValido)
  const totalLiquidoForm = totais.liquido
  const minimo = progressoPedidoMinimo(contexto?.pedidoMinimo, totais.itens)
  const pendenciasParaConcluir = pendenciasDoPedido({ form, totalLiquido: totalLiquidoForm, creditoValido, minimo })
  const bloqueiosParaConcluir = pendenciasParaConcluir.filter((p) => p.bloqueia)

  useEffect(() => {
    setForm((f) => {
      // Valores à mão que já fecham com o total ficam como estão (ao abrir o pedido não mudam por centavos).
      if (f.rateioParcelas === 'manual' && !validarSomaParcelasManual(f.prazos, totalLiquidoForm)) return f
      const prazosAtualizados = sincronizarValoresParcelasComTotal(
        f.prazos,
        f.rateioParcelas,
        totalLiquidoForm
      )
      if (prazosValoresIguais(f.prazos, prazosAtualizados)) return f
      return { ...f, prazos: prazosAtualizados }
    })
  }, [totalLiquidoForm])

  function mudarRateioParcelas(rateio: string) {
    setForm((f) => {
      const prazosAtualizados = sincronizarValoresParcelasComTotal(
        f.prazos,
        rateio,
        totalLiquidoForm
      )
      return { ...f, rateioParcelas: rateio, prazos: prazosAtualizados }
    })
  }

  // Estoque disponível dos produtos do pedido (um pedido só para os que ainda não foram consultados).
  const idsSemEstoque = form.itens
    .map((i) => i.produtoId)
    .filter((id) => id && !(id in estoques))
    .join(',')
  useEffect(() => {
    if (!idsSemEstoque) return
    let ativo = true
    clienteHttp
      .get<{ estoques: Record<string, number> }>('/pedidos-compra/estoque', { params: { ids: idsSemEstoque } })
      .then(({ data }) => {
        if (!ativo) return
        // Produto que o servidor não devolveu fica como 0 para não ser consultado de novo.
        const zerados = Object.fromEntries(idsSemEstoque.split(',').map((id) => [id, 0]))
        setEstoques((atual) => ({ ...atual, ...zerados, ...(data.estoques ?? {}) }))
      })
      .catch(() => undefined)
    return () => {
      ativo = false
    }
  }, [idsSemEstoque])

  // Alterações não salvas: compara o formulário com o que foi carregado (ou com o pedido novo em branco).
  const assinatura = assinaturaDoPedido(form)
  useEffect(() => {
    if (!carregandoPedido && assinaturaSalva === null) setAssinaturaSalva(assinatura)
  }, [carregandoPedido, assinaturaSalva, assinatura])
  const alteracoesNaoSalvas = !somenteLeitura && assinaturaSalva !== null && assinaturaSalva !== assinatura

  // Fechar a aba ou recarregar com alteração não salva pede confirmação do navegador.
  useEffect(() => {
    if (!alteracoesNaoSalvas) return
    const avisar = (evento: BeforeUnloadEvent) => evento.preventDefault()
    window.addEventListener('beforeunload', avisar)
    return () => window.removeEventListener('beforeunload', avisar)
  }, [alteracoesNaoSalvas])

  // Impressão: com o documento na página, abre a janela de impressão; ao fechar, o documento some.
  useEffect(() => {
    if (!imprimindo) return
    const limpar = () => setImprimindo(false)
    window.addEventListener('afterprint', limpar)
    const quadro = requestAnimationFrame(() => window.print())
    return () => {
      cancelAnimationFrame(quadro)
      window.removeEventListener('afterprint', limpar)
    }
  }, [imprimindo])

  function sair() {
    if (alteracoesNaoSalvas) {
      setConfirmandoSaida(true)
      return
    }
    voltarParaLista()
  }

  function montarPayload(concluir: boolean) {
    const creditoAplicadoNum = form.creditoAplicado ? parseNum(form.creditoAplicado) : null
    const prazosValidos = montarPrazosParaPayload(form.prazos, form.rateioParcelas, totalLiquidoForm)
    const exigeTransporte = exigeDadosTransporte(form.modalidadeTransporte)
    return {
      fornecedorPessoaId: form.fornecedorPessoaId,
      transportadoraPessoaId: exigeTransporte ? form.transportadoraPessoaId || null : null,
      modalidadeTransporte: form.modalidadeTransporte,
      // Texto apagado vai como '' (e não some do envio): assim o que estava gravado é mesmo limpo.
      condicaoPagamento: form.condicaoPagamento,
      tipoCompra: form.tipoCompra,
      dataFaturamento: form.dataFaturamento || null,
      previsaoEntrega: form.previsaoEntrega || null,
      valorFrete: exigeTransporte && form.valorFrete ? parseNum(form.valorFrete) : null,
      valorFreteSugerido:
        exigeTransporte && form.valorFreteSugerido ? parseNum(form.valorFreteSugerido) : null,
      prazosPagamento: prazosValidos && prazosValidos.length > 0 ? prazosValidos : null,
      rateioParcelas: form.rateioParcelas,
      observacoes: form.observacoes,
      observacoesInternas: form.observacoesInternas,
      concluir,
      creditoFornecedorId: form.creditoFornecedorId || null,
      creditoAplicado:
        form.creditoFornecedorId && creditoAplicadoNum != null && Number.isFinite(creditoAplicadoNum)
          ? creditoAplicadoNum
          : null,
      itens: form.itens
        .filter((item) => item.produtoId)
        .map((item, ordem) => ({
          produtoId: item.produtoId,
          codigoOriginal: item.codigoOriginal || null,
          quantidade: parseNum(item.quantidade),
          unidade: item.unidade,
          precoUnitario: parseNum(item.precoUnitario),
          percentualDesconto: parseNum(item.percentualDesconto) || null,
          valorDesconto: parseNum(item.valorDesconto) || null,
          outrasDespesas: parseNum(item.outrasDespesas) || null,
          previsaoEntrega: item.previsaoEntrega || null,
          itensPorEmbalagem: item.itensPorEmbalagem ?? null,
          ordem,
        })),
    }
  }

  async function executarSalvar(concluir: boolean) {
    setSalvando(true)
    erroEhDePendenciasRef.current = false
    setErro('')
    setAvisoTela('')
    try {
      const payload = montarPayload(concluir)
      if (modoEdicao && idAtual) {
        await clienteHttp.put(`/pedidos-compra/${idAtual}`, payload)
        // O que está na tela passou a ser o que está gravado (sair não pede mais confirmação).
        setAssinaturaSalva(assinaturaDoPedido(formRef.current))
        if (concluir) {
          abaInicialDefinidaRef.current = true
          await carregarPedidoNoForm(idAtual)
          setAssinaturaSalva(null)
          setAbaAtiva('avaliacao')
          setMensagemPortal('Pedido concluído e enviado para avaliação. Use "Enviar ao fornecedor" para liberar o portal.')
        } else {
          voltarParaLista(`${formatarPedido(numeroPedido ?? 0)} atualizado.`)
        }
      } else {
        const { data } = await clienteHttp.post('/pedidos-compra', payload)
        setAssinaturaSalva(assinaturaDoPedido(formRef.current))
        if (concluir && data.pedido?.id) {
          roteador.push(`/pedidos-compra/${data.pedido.id}?modo=editar`)
        } else {
          voltarParaLista(`${formatarPedido(data.pedido.numero)} criado.`)
        }
      }
    } catch (err: unknown) {
      setErro(extrairMensagemApi(err, 'Erro ao salvar pedido'))
    } finally {
      setSalvando(false)
    }
  }

  /**
   * Rascunho pede só o fornecedor e um produto. Concluir pede tudo o que está em "Falta para
   * concluir"; o que falta fica escrito no resumo e o primeiro campo recebe o foco.
   */
  async function aoSalvar(e?: FormEvent, concluir = false) {
    e?.preventDefault()
    if (salvando) return
    const bloqueios = concluir
      ? bloqueiosParaConcluir
      : bloqueiosParaConcluir.filter((p) => ['fornecedor', 'itens', 'credito', 'total'].includes(p.id) || p.id.startsWith('quantidade-'))
    if (bloqueios.length > 0) {
      setMostrarErros(true)
      erroEhDePendenciasRef.current = true
      setErro(
        bloqueios.length === 1
          ? bloqueios[0].texto
          : `${concluir ? 'Para concluir' : 'Para salvar'}, resolva ${bloqueios.length} pontos: ${bloqueios.map((p) => p.texto).join(' ')}`
      )
      irParaPendencia(bloqueios[0].campo)
      return
    }
    await executarSalvar(concluir)
  }

  // A faixa de erro com a lista do que falta some quando a lista muda (a pessoa resolveu um ponto).
  const erroEhDePendenciasRef = useRef(false)
  const chaveDosBloqueios = bloqueiosParaConcluir.map((p) => p.id).join('|')
  useEffect(() => {
    if (!erroEhDePendenciasRef.current) return
    erroEhDePendenciasRef.current = false
    setErro('')
  }, [chaveDosBloqueios])

  function irParaPendencia(campo: string) {
    if (campo === 'pedido-fornecedor') setTrocandoFornecedor(true)
    setAbaAtiva('pedido')
    focarCampo(campo)
  }


  async function registrarPendencia(e: FormEvent) {
    e.preventDefault()
    if (!form.fornecedorPessoaId || formPendencia.descricao.trim().length < 3) {
      setErroModalPendencia('Informe a descrição da pendência (mín. 3 caracteres).')
      return
    }
    setSalvandoPendencia(true)
    setErroModalPendencia('')
    try {
      await clienteHttp.post('/pedidos-compra/pendencias-fornecedor', {
        fornecedorPessoaId: form.fornecedorPessoaId,
        tipo: formPendencia.tipo,
        descricao: formPendencia.descricao.trim(),
        produtoId: formPendencia.produtoId || null,
      })
      setModalPendenciaAberto(false)
      setFormPendencia(pendenciaVazia)
      setMensagemPainelFornecedor('Pendência registrada.')
      await carregarContexto(form.fornecedorPessoaId)
    } catch (err: unknown) {
      setErroModalPendencia(extrairMensagemApi(err, 'Erro ao registrar pendência'))
    } finally {
      setSalvandoPendencia(false)
    }
  }

  async function registrarCredito(e: FormEvent) {
    e.preventDefault()
    if (!form.fornecedorPessoaId) return
    const valor = Number(formCredito.valor.replace(',', '.'))
    if (!Number.isFinite(valor) || valor <= 0) {
      setErroModalCredito('Informe um valor de crédito válido.')
      return
    }
    setSalvandoCredito(true)
    setErroModalCredito('')
    try {
      await clienteHttp.post('/pedidos-compra/creditos-fornecedor', {
        fornecedorPessoaId: form.fornecedorPessoaId,
        valor,
        origem: formCredito.origem || undefined,
        vencimento: formCredito.vencimento
          ? new Date(formCredito.vencimento).toISOString()
          : undefined,
      })
      setModalCreditoAberto(false)
      setFormCredito(creditoVazio)
      setMensagemPainelFornecedor('Crédito cadastrado.')
      await carregarContexto(form.fornecedorPessoaId)
    } catch (err: unknown) {
      setErroModalCredito(extrairMensagemApi(err, 'Erro ao cadastrar crédito'))
    } finally {
      setSalvandoCredito(false)
    }
  }

  async function resolverPendencia(id: string) {
    try {
      await clienteHttp.patch(`/pedidos-compra/pendencias-fornecedor/${id}`, { resolvido: true })
      if (form.fornecedorPessoaId) {
        await carregarContexto(form.fornecedorPessoaId)
      }
    } catch (err: unknown) {
      setErro(extrairMensagemApi(err, 'Erro ao resolver pendência'))
    }
  }

  async function confirmarCancelamentoPedido() {
    const motivo = textoMotivoCancelamento.trim()
    if (motivo.length < 3) {
      setErroMotivoCancelamento('Informe o motivo do cancelamento (mínimo 3 caracteres).')
      return
    }
    if (!idAtual) return

    setCancelandoPedido(true)
    setErroMotivoCancelamento('')
    try {
      await clienteHttp.patch(`/pedidos-compra/${idAtual}/cancelar`, { motivo })
      setModalCancelarAberto(false)
      voltarParaLista(`${formatarPedido(numeroPedido ?? 0)} cancelado.`)
    } catch (err: unknown) {
      setErroMotivoCancelamento(extrairMensagemApi(err, 'Erro ao cancelar pedido'))
    } finally {
      setCancelandoPedido(false)
    }
  }

  const titulo = modo === 'novo' || numeroPedido == null ? 'Novo pedido de compra' : `Pedido de compra nº ${numeroPedido}`
  const itensPreenchidos = form.itens.filter((i) => i.produtoId).length
  const totalPendencias = contexto?.pendencias.length ?? 0
  const totalSaldoCreditos =
    contexto?.creditos.reduce((soma, credito) => soma + credito.saldo, 0) ?? 0
  const pedidosAbertosDoFornecedor = contexto?.pedidosAbertos.filter((p) => p.id !== idAtual) ?? []
  const nomeFornecedor =
    contexto?.fornecedor?.nome || fornecedores.find((f) => f.id === form.fornecedorPessoaId)?.nome || ''
  const nomeTransportadora = transportadoras.find((t) => t.id === form.transportadoraPessoaId)?.nome ?? ''
  const podeAlterar = !somenteLeitura && podeSalvar
  const mostrarBuscaFornecedor = podeAlterar && (!form.fornecedorPessoaId || trocandoFornecedor)

  const pendenciasDoBloco = (ids: string[]) =>
    pendenciasParaConcluir.filter((p) => p.bloqueia && ids.some((id) => p.id === id || p.id.startsWith(`${id}-`)))
  const faltaNoFornecedor = pendenciasDoBloco(['fornecedor'])
  const faltaNosItens = pendenciasDoBloco(['itens', 'quantidade', 'preco', 'desconto'])
  const faltaNaEntrega = pendenciasDoBloco(['frete', 'transportadora', 'datas'])
  const faltaNoPagamento = pendenciasDoBloco(['prazos', 'vencimentos', 'parcelas', 'credito', 'total'])
  // Prazos digitados sem data de faturamento: os vencimentos ainda não existem (a data já está na lista do que falta).
  const pagamentoAguardaData = !form.dataFaturamento && form.prazos.some((p) => String(p.dias ?? '').trim() !== '' && !p.vencimento?.trim())
  const situacaoDoBloco = (faltas: PendenciaDoPedido[]) => (somenteLeitura ? 'neutro' : faltas.length ? 'pendente' : 'ok')
  // O texto em vermelho junto do campo só aparece depois de uma tentativa de concluir: pedido novo não abre cheio de erros.
  const erroDaPendencia = (id: string) => (somenteLeitura || !mostrarErros ? '' :pendenciasParaConcluir.find((p) => p.id === id && p.bloqueia)?.texto ?? '')
  const erroDatas = erroDaPendencia('datas')
  const erroNaPrevisao = erroDatas && !erroDatas.includes('tipo de compra') && (erroDatas.includes('entrega') || erroDatas.includes('anterior'))
  const erroNoFaturamento = erroDatas && !erroNaPrevisao && erroDatas.includes('faturamento')

  const historicoExibido = useMemo(() => {
    if (!produtoHistoricoModal) return []
    const lista = historicoProdutos[produtoHistoricoModal] ?? []
    return ordenarLista(lista, ordenacaoHistorico, (h, coluna) => {
      switch (coluna) {
        case 'pedido':
          return h.pedidoNumero
        case 'fornecedor':
          return h.fornecedorNome
        case 'data':
          return new Date(h.data)
        case 'quantidade':
          return h.quantidade
        case 'preco':
          return h.precoUnitario
        case 'custo':
          return h.precoCusto
      }
    })
  }, [produtoHistoricoModal, historicoProdutos, ordenacaoHistorico])

  if (carregandoPedido) {
    return (
      <div className="flex flex-col items-center justify-center gap-3 py-16 text-center">
        <Loader2 className="size-6 animate-spin text-primary" />
        <p className="text-sm text-muted-foreground">Carregando pedido...</p>
      </div>
    )
  }

  const botaoConcluir =
    podeAlterar && podeConcluirPedido(form.status) ? (
      <BotaoPrimario type="button" name="concluir-pedido" className="h-auto min-h-10 w-full whitespace-normal py-2" onClick={() => void aoSalvar(undefined, true)} disabled={salvando}>
        {salvando ? 'Salvando...' : 'Concluir e enviar para avaliação'}
      </BotaoPrimario>
    ) : null
  const botaoSalvar = podeAlterar ? (
    <Button type="button" variant="outline" name="salvar-pedido" className="w-full" onClick={() => void aoSalvar(undefined, false)} disabled={salvando}>
      {salvando ? 'Salvando...' : podeConcluirPedido(form.status) ? 'Salvar rascunho' : 'Salvar'}
    </Button>
  ) : null

  return (
    <div className="min-w-0 space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <Button type="button" variant="ghost" size="sm" name="voltar-para-pedidos" className="mb-2 -ml-2" onClick={sair}>
            <ArrowLeft className="mr-1 size-4" aria-hidden="true" />
            Pedidos de compra
          </Button>
          <TituloPagina
            caminho="Compras > Pedidos de Compra"
            subtitulo={modoVisualizacao ? 'Consulta dos dados do pedido (somente leitura)' : undefined}
            aoLadoDoTitulo={
              <BadgeStatus variante={varianteStatusUi(statusExibido)}>{rotuloStatusUi(statusExibido)}</BadgeStatus>
            }
          >
            {titulo}
          </TituloPagina>
        </div>
        {podeAlterar ? (
          <p
            id="situacao-do-salvamento"
            role="status"
            className={cn('pb-1 text-sm font-medium', alteracoesNaoSalvas || !modoEdicao ? 'text-amber-700 dark:text-amber-400' : 'text-muted-foreground')}
          >
            {alteracoesNaoSalvas ? 'Alterações não salvas' : modoEdicao ? 'Tudo salvo' : 'Pedido ainda não salvo'}
          </p>
        ) : null}
      </div>

      {carregandoCatalogos && (
        <div className="flex items-center gap-2 rounded-md bg-muted/50 px-3 py-2 text-sm text-muted-foreground">
          <Loader2 className="size-4 shrink-0 animate-spin text-primary" />
          Carregando fornecedores e transportadoras...
        </div>
      )}

      {erro && (
        <p id="erro-pedido-compra" role="alert" className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {erro}
        </p>
      )}
      {avisoTela && (
        <p id="aviso-pedido-compra" role="status" className="rounded-md bg-emerald-500/10 px-3 py-2 text-sm text-emerald-700 dark:text-emerald-400">
          {avisoTela}
        </p>
      )}

      {exibeAbaAvaliacao ? (
        <Abas
          abaAtiva={abaAtiva}
          aoMudar={(id) => setAbaAtiva(id as 'pedido' | 'avaliacao')}
          abas={[
            { id: 'pedido', rotulo: 'Pedido', contador: itensPreenchidos },
            { id: 'avaliacao', rotulo: 'Avaliação do pedido' },
          ]}
        />
      ) : null}

      {abaAtiva === 'pedido' || !exibeAbaAvaliacao ? (
        <form
          id="form-pedido-compra"
          className="grid min-w-0 items-start gap-4 xl:grid-cols-[minmax(0,1fr)_17rem]"
          onSubmit={(e) => {
            e.preventDefault()
            void aoSalvar(e, false)
          }}
        >
          <div className="min-w-0 space-y-4">
            <BlocoPedido
              numero={1}
              titulo="Fornecedor"
              situacao={situacaoDoBloco(faltaNoFornecedor)}
              etiqueta={faltaNoFornecedor[0]?.texto}
              acoes={
                <>
                  {form.fornecedorPessoaId && pedidoId ? (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      name="whatsapp-fornecedor"
                      title="Abrir WhatsApp com mensagem do pedido"
                      disabled={abrindoWhatsapp}
                      onClick={() => void abrirWhatsappCredenciaisFornecedor()}
                    >
                      <MessageCircle className="mr-1 size-4" aria-hidden="true" />
                      WhatsApp do fornecedor
                    </Button>
                  ) : null}
                  {podeAlterar && form.fornecedorPessoaId && !trocandoFornecedor ? (
                    <Button type="button" variant="outline" size="sm" name="trocar-fornecedor" onClick={() => { setTrocandoFornecedor(true); focarCampo('pedido-fornecedor') }}>
                      Trocar fornecedor
                    </Button>
                  ) : null}
                </>
              }
            >
              {mostrarBuscaFornecedor ? (
                <div id="pedido-fornecedor" className="space-y-1.5">
                  <ComboboxPessoa
                    rotulo="Fornecedor"
                    pessoas={fornecedores}
                    valor={form.fornecedorPessoaId}
                    aoMudar={(id) => {
                      // Na troca, o campo avisa "vazio" enquanto a pessoa digita: o fornecedor atual (com seus
                      // prazos e crédito) só sai quando outro é escolhido. Escolher o mesmo não muda nada.
                      if (trocandoFornecedor && form.fornecedorPessoaId && (!id || id === form.fornecedorPessoaId)) {
                        if (id) setTrocandoFornecedor(false)
                        return
                      }
                      selecionarFornecedor(id)
                      if (id) setTrocandoFornecedor(false)
                    }}
                    disabled={camposDesabilitados}
                    placeholder="Digite o nome do fornecedor..."
                    obrigatorio
                  />
                  <p className="text-xs text-muted-foreground">
                    {form.fornecedorPessoaId
                      ? 'Ao trocar, os itens continuam no pedido: confira os preços, que eram do fornecedor anterior. Prazos e tipo de frete passam a ser os do novo fornecedor.'
                      : 'O fornecedor vem primeiro: os preços, os prazos e o tipo de frete do pedido saem do cadastro dele.'}
                    {form.fornecedorPessoaId && trocandoFornecedor ? (
                      <button type="button" name="manter-fornecedor" className="ml-2 font-semibold text-primary hover:underline" onClick={() => setTrocandoFornecedor(false)}>
                        Manter {nomeFornecedor}
                      </button>
                    ) : null}
                  </p>
                </div>
              ) : null}

              {form.fornecedorPessoaId && !trocandoFornecedor ? (
                <div className="flex flex-wrap items-center gap-3">
                  <div className="min-w-[14rem] flex-1">
                    <p className="text-base font-semibold" id="pedido-fornecedor-nome">
                      {nomeFornecedor || 'Fornecedor'}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {[contexto?.fornecedor?.documento ? `CNPJ/CPF ${contexto.fornecedor.documento}` : '', contexto?.fornecedor?.cidade, contexto?.fornecedor?.telefone, contexto?.prazoEntregaDias ? `entrega em ${contexto.prazoEntregaDias} dias` : '']
                        .filter(Boolean)
                        .join(' · ') || (contexto ? 'Cadastro sem CNPJ, cidade e telefone.' : 'Carregando os dados do fornecedor…')}
                    </p>
                    {mensagemPainelFornecedor ? (
                      <p role="status" className="mt-1 rounded-md bg-primary/10 px-2 py-1 text-xs text-primary">
                        {mensagemPainelFornecedor}
                      </p>
                    ) : null}
                  </div>
                  {contexto ? (
                    <div className="flex flex-wrap gap-2 print:hidden">
                      <IndicadorFornecedor rotulo="Pedido mínimo" valor={contexto.pedidoMinimo ? formatarMoeda(contexto.pedidoMinimo) : 'Não definido'} />
                      <IndicadorFornecedor nome="ver-creditos" rotulo="Crédito conosco" valor={formatarMoeda(totalSaldoCreditos)} aoVer={() => setModalListaCreditosAberto(true)} />
                      <IndicadorFornecedor nome="ver-pendencias" rotulo="Pendências abertas" valor={String(totalPendencias)} alerta={totalPendencias > 0} aoVer={() => setModalListaPendenciasAberto(true)} />
                      <IndicadorFornecedor nome="ver-pedidos-abertos" rotulo="Pedidos em aberto" valor={String(pedidosAbertosDoFornecedor.length)} aoVer={() => setModalPedidosAbertosAberto(true)} />
                      <IndicadorFornecedor
                        nome="ver-ultimas-entradas"
                        rotulo="Últimas entradas"
                        valor={contexto.ultimasEntradas[0] ? formatarData(contexto.ultimasEntradas[0].data) : 'Nenhuma'}
                        aoVer={() => setModalEntradasAberto(true)}
                      />
                    </div>
                  ) : null}
                </div>
              ) : null}
            </BlocoPedido>

            <BlocoPedido
              numero={2}
              titulo="Itens"
              situacao={situacaoDoBloco(faltaNosItens)}
              etiqueta={faltaNosItens.length > 1 ? `${faltaNosItens.length} pontos a resolver` : faltaNosItens[0]?.texto}
              acoes={
                podeAlterar ? (
                  <>
                    <Button type="button" variant="outline" size="sm" name="trazer-da-sugestao" disabled={!form.fornecedorPessoaId} onClick={() => setModalSugestaoAberto(true)}>
                      Trazer da sugestão de compras
                    </Button>
                    <Button type="button" variant="outline" size="sm" name="copiar-de-outro-pedido" disabled={!form.fornecedorPessoaId} onClick={() => setModalCopiarAberto(true)}>
                      Copiar de outro pedido
                    </Button>
                    <Button type="button" variant="outline" size="sm" name="limpar-itens" disabled={itensPreenchidos === 0} onClick={() => setConfirmandoLimparItens(true)}>
                      Limpar itens
                    </Button>
                  </>
                ) : null
              }
            >
              <ItensPedidoCompra
                fornecedorPessoaId={form.fornecedorPessoaId}
                itens={form.itens}
                descricaoPedido={descricaoPedido}
                produtos={produtos}
                produtosBusca={produtosBusca}
                carregandoBusca={carregandoBuscaProdutos}
                estoques={estoques}
                somenteLeitura={!podeAlterar}
                motivoBloqueio={carregandoCatalogos ? 'Carregando os cadastros…' : form.fornecedorPessoaId ? '' : MENSAGEM_FORNECEDOR_ANTES_DOS_ITENS}
                aoBuscar={buscarProdutosPedido}
                aoIncluir={incluirProduto}
                aoMudarItem={mudarItem}
                aoRemover={removerItens}
                aoAbrirHistorico={abrirHistoricoProduto}
                aoIrParaFornecedor={() => irParaPendencia('pedido-fornecedor')}
              />
            </BlocoPedido>

            <BlocoPedido
              numero={3}
              titulo="Entrega e frete"
              situacao={situacaoDoBloco(faltaNaEntrega)}
              etiqueta={faltaNaEntrega.length > 1 ? `${faltaNaEntrega.length} pontos a resolver` : faltaNaEntrega[0]?.texto}
            >
              <div className="grid grid-cols-1 items-start gap-x-4 gap-y-3 sm:grid-cols-2 lg:grid-cols-12">
                <div className="space-y-1.5 sm:col-span-2 lg:col-span-8">
                  <p id="rotulo-tipo-frete" className="text-sm font-medium leading-none">
                    Tipo de frete <span className="text-destructive">*</span>
                  </p>
                  <div id="pedido-tipo-frete" role="radiogroup" aria-labelledby="rotulo-tipo-frete" tabIndex={-1} className="flex min-h-10 flex-wrap overflow-hidden rounded-md border border-input sm:flex-nowrap">
                    {[
                      { valor: 'CIF', rotulo: 'CIF (fornecedor paga)' },
                      { valor: 'FOB_NOTA', rotulo: 'FOB, frete na nota' },
                      { valor: 'FOB_CONHECIMENTO', rotulo: 'FOB, frete no conhecimento' },
                    ].map((opcao) => {
                      const marcado = form.modalidadeTransporte === opcao.valor
                      return (
                        <button
                          key={opcao.valor}
                          type="button"
                          role="radio"
                          name={`tipo-frete-${opcao.valor.toLowerCase()}`}
                          aria-checked={marcado}
                          disabled={camposDesabilitados}
                          className={cn(
                            'h-[calc(2.5rem-2px)] flex-auto whitespace-nowrap border-r border-input px-3 text-sm font-medium last:border-r-0 disabled:cursor-not-allowed',
                            marcado ? 'bg-primary text-primary-foreground' : 'bg-background hover:bg-accent disabled:opacity-60'
                          )}
                          onClick={() => mudarModalidadeTransporte(opcao.valor)}
                        >
                          {opcao.rotulo}
                        </button>
                      )
                    })}
                  </div>
                  {erroDaPendencia('frete') ? <p className="text-xs text-destructive">{erroDaPendencia('frete')}</p> : null}
                </div>
                <div className="space-y-1.5 sm:col-span-2 lg:col-span-4">
                  <Label htmlFor="pedido-tipo-compra">
                    Tipo de compra <span className="text-destructive">*</span>
                  </Label>
                  <select
                    id="pedido-tipo-compra"
                    name="tipo-compra"
                    className={cn(classesCampoBase, 'h-10')}
                    value={form.tipoCompra}
                    disabled={camposDesabilitados}
                    onChange={(e) => setForm((f) => ({ ...f, tipoCompra: e.target.value }))}
                  >
                    {TIPOS_COMPRA.map((tipo) => (
                      <option key={tipo.value} value={tipo.value}>
                        {tipo.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1.5 lg:col-span-3">
                  <Label htmlFor="pedido-data-faturamento">
                    Data de faturamento <span className="text-destructive">*</span>
                  </Label>
                  <input
                    id="pedido-data-faturamento"
                    name="data-faturamento"
                    type="date"
                    className={cn(classesCampoBase, 'h-10')}
                    aria-invalid={!!erroNoFaturamento}
                    value={form.dataFaturamento}
                    disabled={camposDesabilitados}
                    onChange={(e) => mudarDataFaturamento(e.target.value)}
                  />
                  {erroNoFaturamento ? <p className="text-xs text-destructive">{erroDatas}</p> : null}
                </div>
                <div className="space-y-1.5 lg:col-span-3">
                  <Label htmlFor="pedido-previsao-entrega">
                    Previsão de entrega <span className="text-destructive">*</span>
                  </Label>
                  <input
                    id="pedido-previsao-entrega"
                    name="previsao-entrega"
                    type="date"
                    className={cn(classesCampoBase, 'h-10')}
                    aria-invalid={!!erroNaPrevisao}
                    min={form.dataFaturamento || undefined}
                    value={form.previsaoEntrega}
                    disabled={camposDesabilitados}
                    onChange={(e) => setForm((f) => ({ ...f, previsaoEntrega: e.target.value }))}
                  />
                  {erroNaPrevisao ? <p className="text-xs text-destructive">{erroDatas}</p> : null}
                </div>

                {exibeDadosTransporte ? (
                  <>
                    <div id="pedido-transportadora" className="space-y-1.5 sm:col-span-2 lg:col-span-6">
                      {podeAlterar ? (
                        <ComboboxPessoa
                          rotulo="Transportadora"
                          pessoas={transportadoras}
                          valor={form.transportadoraPessoaId}
                          aoMudar={(v) => setForm((f) => ({ ...f, transportadoraPessoaId: v }))}
                          disabled={camposDesabilitados}
                          placeholder="Digite o nome da transportadora..."
                          obrigatorio
                        />
                      ) : (
                        <>
                          <p className="text-sm font-medium leading-none">Transportadora</p>
                          <p className="flex h-10 items-center text-sm">{nomeTransportadora || 'Não informada'}</p>
                        </>
                      )}
                      {erroDaPendencia('transportadora') ? <p className="text-xs text-destructive">{erroDaPendencia('transportadora')}</p> : null}
                    </div>
                    <div className="space-y-1.5 lg:col-span-3">
                      <Label htmlFor="pedido-valor-frete">Valor do frete (R$)</Label>
                      <CampoNumeroCompra
                        id="pedido-valor-frete"
                              dinheiro
                        name="valor-frete"
                        placeholder="0,00"
                        className={cn(classesCampoBase, 'h-10 text-right tabular-nums')}
                        disabled={camposDesabilitados}
                        valor={form.valorFrete}
                        aoMudar={(valor) => setForm((f) => ({ ...f, valorFrete: valor === '0' ? '' : valor }))}
                      />
                    </div>
                    <div className="space-y-1.5 lg:col-span-3">
                      <Label htmlFor="pedido-frete-sugerido">Frete sugerido (R$)</Label>
                      <CampoNumeroCompra
                        id="pedido-frete-sugerido"
                              dinheiro
                        name="frete-sugerido"
                        placeholder="0,00"
                        className={cn(classesCampoBase, 'h-10 text-right tabular-nums')}
                        disabled={camposDesabilitados}
                        valor={form.valorFreteSugerido}
                        aoMudar={(valor) => setForm((f) => ({ ...f, valorFreteSugerido: valor }))}
                      />
                    </div>
                  </>
                ) : null}
              </div>
            </BlocoPedido>

            <BlocoPedido
              numero={4}
              titulo="Pagamento"
              situacao={pagamentoAguardaData && !somenteLeitura ? 'pendente' : situacaoDoBloco(faltaNoPagamento)}
              etiqueta={
                faltaNoPagamento.length > 1
                  ? `${faltaNoPagamento.length} pontos a resolver`
                  : faltaNoPagamento[0]?.texto ?? 'Os vencimentos aparecem quando a data de faturamento for informada.'
              }
            >
              <PagamentoPedidoCompra
                prazos={form.prazos}
                rateioParcelas={form.rateioParcelas}
                dataFaturamento={form.dataFaturamento}
                totalLiquido={totalLiquidoForm}
                prazosDoFornecedor={contexto?.prazosPagamentoFornecedor ?? []}
                creditos={contexto?.creditos ?? []}
                creditoFornecedorId={form.creditoFornecedorId}
                creditoAplicado={form.creditoAplicado}
                saldoMaxCredito={saldoMaxCredito}
                creditoValido={creditoValido}
                avisoBaixaCredito={AVISO_BAIXA_CREDITO_NF}
                somenteLeitura={!podeAlterar}
                podeCadastrarCredito={podeGerenciarCreditoPendencia && !!form.fornecedorPessoaId}
                aoMudarPrazos={atualizarPrazos}
                aoMudarRateio={mudarRateioParcelas}
                aoUsarCredito={aoSelecionarCredito}
                aoMudarCreditoAplicado={(v) => setForm((f) => ({ ...f, creditoAplicado: v }))}
                aoTirarCredito={limparCredito}
                aoCadastrarCredito={() => {
                  setErroModalCredito('')
                  setMensagemPainelFornecedor('')
                  setFormCredito(creditoVazio)
                  setModalCreditoAberto(true)
                }}
              />
            </BlocoPedido>

            <BlocoPedido numero={5} titulo="Observações" situacao="neutro">
              <div className="grid gap-4 md:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="pedido-observacoes">
                    Observação para o fornecedor <span className="font-normal text-muted-foreground">· sai no pedido</span>
                  </Label>
                  <textarea
                    id="pedido-observacoes"
                    name="observacoes"
                    rows={3}
                    placeholder="Opcional"
                    className={cn(classesCampoBase, 'min-h-[4.5rem] resize-y py-2')}
                    value={form.observacoes}
                    disabled={camposDesabilitados}
                    onChange={(e) => setForm((f) => ({ ...f, observacoes: e.target.value }))}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="pedido-observacoes-internas">
                    Observação interna <span className="font-normal text-muted-foreground">· não é impressa</span>
                  </Label>
                  <textarea
                    id="pedido-observacoes-internas"
                    name="observacoes-internas"
                    rows={3}
                    placeholder="Opcional"
                    className={cn(classesCampoBase, 'min-h-[4.5rem] resize-y py-2')}
                    value={form.observacoesInternas}
                    disabled={camposDesabilitados}
                    onChange={(e) => setForm((f) => ({ ...f, observacoesInternas: e.target.value }))}
                  />
                </div>
              </div>
              {modoEdicao && form.status === 'cancelado' ? (
                <div className="mt-4 space-y-1.5">
                  <Label htmlFor="motivo-cancelamento">Motivo do cancelamento</Label>
                  <textarea
                    id="motivo-cancelamento"
                    name="motivo-cancelamento"
                    readOnly
                    value={form.motivoCancelamento || 'Não informado'}
                    rows={3}
                    className={cn(classesCampoBase, 'min-h-[4.5rem] resize-y bg-muted/30 py-2')}
                  />
                </div>
              ) : null}
            </BlocoPedido>
          </div>

          <aside aria-label="Resumo do pedido" className="min-w-0 space-y-3 rounded-xl border border-border bg-card p-4 xl:sticky xl:top-4">
            <div>
              <p className="text-xs text-muted-foreground">Total do pedido</p>
              <p id="total-do-pedido" className="text-3xl font-bold leading-tight tabular-nums">
                {formatarMoeda(totais.liquido)}
              </p>
            </div>
            <dl className="space-y-1 text-sm">
              <LinhaResumo rotulo="Produtos" valor={formatarMoeda(totais.produtos)} />
              {totais.descontos > 0.004 ? <LinhaResumo rotulo="Descontos" valor={`− ${formatarMoeda(totais.descontos)}`} tom="negativo" /> : null}
              {totais.outras > 0.004 ? <LinhaResumo rotulo="Outras despesas" valor={formatarMoeda(totais.outras)} /> : null}
              {exibeDadosTransporte ? <LinhaResumo rotulo="Frete (FOB)" valor={formatarMoeda(totais.frete)} /> : null}
              {totais.credito > 0 ? <LinhaResumo rotulo="Crédito usado" valor={`− ${formatarMoeda(totais.credito)}`} tom="positivo" /> : null}
            </dl>

            {minimo ? (
              <div className="border-t border-border pt-3 text-xs" id="pedido-minimo-do-fornecedor" role="status">
                <p className="text-sm font-semibold">Pedido mínimo do fornecedor</p>
                <div className="my-1.5 h-2 overflow-hidden rounded-full bg-muted" aria-hidden="true">
                  <div className={cn('h-full rounded-full', minimo.atingido ? 'bg-emerald-500' : 'bg-amber-500')} style={{ width: `${minimo.percentual}%` }} />
                </div>
                <p>
                  {formatarMoeda(minimo.valor)} de {formatarMoeda(minimo.minimo)} ·{' '}
                  {minimo.atingido ? (
                    <strong className="text-emerald-700 dark:text-emerald-400">mínimo atingido</strong>
                  ) : (
                    <strong className="text-amber-700 dark:text-amber-400">faltam {formatarMoeda(minimo.falta)}</strong>
                  )}
                </p>
                <p className="text-muted-foreground">Conta o valor dos itens, sem frete e sem crédito.</p>
              </div>
            ) : null}

            {podeAlterar && podeConcluirPedido(form.status) ? (
              <div className="border-t border-border pt-3" id="falta-para-concluir">
                <p className="text-sm font-semibold">{bloqueiosParaConcluir.length ? `Falta para concluir (${bloqueiosParaConcluir.length})` : 'Pronto para concluir'}</p>
                {pendenciasParaConcluir.length === 0 ? (
                  <p className="mt-1 text-xs text-muted-foreground">Nenhuma pendência.</p>
                ) : (
                  <ul className="mt-1 space-y-1.5 text-xs">
                    {pendenciasParaConcluir.map((p) => (
                      <li key={p.id} className="flex gap-1.5">
                        <span aria-hidden="true" className={cn('font-bold', p.bloqueia ? 'text-destructive' : 'text-amber-600')}>
                          !
                        </span>
                        <span>
                          {p.texto}{' '}
                          {p.bloqueia ? (
                            <button type="button" name={`ir-para-${p.id}`} className="font-semibold text-primary hover:underline" onClick={() => irParaPendencia(p.campo)}>
                              Ir para o campo
                            </button>
                          ) : null}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            ) : null}

            <div className="space-y-2 border-t border-border pt-3 print:hidden">
              {botaoConcluir}
              {botaoSalvar}
              {modoVisualizacao && podeEditar && !pedidoBloqueado && idAtual ? (
                <BotaoPrimario type="button" name="editar-pedido" className="w-full" onClick={() => roteador.push(`/pedidos-compra/${idAtual}?modo=editar`)}>
                  Editar
                </BotaoPrimario>
              ) : null}
              <div className="grid grid-cols-2 gap-2">
                <Button type="button" variant="outline" name="imprimir-pedido" disabled={itensPreenchidos === 0} onClick={() => setImprimindo(true)}>
                  <Printer className="mr-1 size-4" aria-hidden="true" />
                  Imprimir
                </Button>
                <Button type="button" variant="outline" name="sair-do-pedido" aria-label={alteracoesNaoSalvas ? 'Sair sem salvar' : 'Sair'} title={alteracoesNaoSalvas ? 'Há alterações não salvas' : undefined} onClick={sair}>
                  Sair
                </Button>
              </div>
              {podeCancelarPedido ? (
                <Button
                  type="button"
                  variant="outline"
                  name="cancelar-pedido"
                  className="w-full text-destructive hover:bg-destructive/10 hover:text-destructive"
                  onClick={() => {
                    setTextoMotivoCancelamento('')
                    setErroMotivoCancelamento('')
                    setModalCancelarAberto(true)
                  }}
                >
                  Cancelar pedido
                </Button>
              ) : null}
            </div>
            <p className="text-xs text-muted-foreground">{AVISO_CONFERENCIA_NF}</p>
          </aside>

          {podeAlterar ? (
            // A folga embaixo (pb-12) é o lugar do aviso flutuante "Pendências desta tela": ele não cobre os botões.
            <div className="sticky bottom-0 z-20 -mx-1 flex flex-wrap items-center gap-3 rounded-t-lg border border-border bg-card px-3 pb-12 pt-2 shadow-lg xl:hidden print:hidden" aria-label="Resumo rápido do pedido">
              <div>
                <p className="text-xs text-muted-foreground">Total</p>
                <p className="text-lg font-bold leading-tight tabular-nums">{formatarMoeda(totais.liquido)}</p>
              </div>
              {podeConcluirPedido(form.status) ? (
                <button
                  type="button"
                  name="ver-pendencias-do-pedido"
                  className={cn('rounded-md px-2 py-1 text-xs font-semibold', bloqueiosParaConcluir.length ? 'bg-amber-500/15 text-amber-800 dark:text-amber-300' : 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400')}
                  onClick={() => (bloqueiosParaConcluir[0] ? irParaPendencia(bloqueiosParaConcluir[0].campo) : focarCampo('falta-para-concluir'))}
                >
                  {bloqueiosParaConcluir.length ? `${bloqueiosParaConcluir.length} ${bloqueiosParaConcluir.length === 1 ? 'pendência' : 'pendências'} · Ver` : 'Pronto para concluir'}
                </button>
              ) : null}
              {minimo && !minimo.atingido ? <span className="text-xs text-muted-foreground">Mínimo: faltam {formatarMoeda(minimo.falta)}</span> : null}
              <div className="ml-auto flex flex-wrap gap-2">
                <Button type="button" variant="outline" name="salvar-pedido-barra" onClick={() => void aoSalvar(undefined, false)} disabled={salvando}>
                  {podeConcluirPedido(form.status) ? 'Salvar rascunho' : 'Salvar'}
                </Button>
                {podeConcluirPedido(form.status) ? (
                  <BotaoPrimario type="button" name="concluir-pedido-barra" onClick={() => void aoSalvar(undefined, true)} disabled={salvando}>
                    Concluir e enviar para avaliação
                  </BotaoPrimario>
                ) : null}
              </div>
            </div>
          ) : null}
        </form>
      ) : null}

      {abaAtiva === 'avaliacao' && exibeAbaAvaliacao && idAtual ? (
        <section className="rounded-xl border border-border bg-card p-4">
          <AbaAvaliacaoPedido
            pedidoId={idAtual}
            podeEditar={podeEditar}
            anexosFornecedor={anexosFornecedor}
            mensagemDocumentos={mensagemDocumentos}
            enviandoAnexo={enviandoAnexo}
            formatarData={formatarData}
            onEnviarAnexo={enviarAnexoFornecedorInterno}
            onBaixarAnexo={baixarAnexoFornecedor}
            onAbrirConferencia={setAnexoEmConferencia}
            onAnexoExcluido={removerAnexoDaLista}
            onAnexoDecidido={() => void carregarPedidoNoForm(idAtual)}
          />
          {mensagemPortal ? (
            <p role="status" className="mt-2 text-sm text-muted-foreground">
              {mensagemPortal}
            </p>
          ) : null}
          {erroAprovacao ? <p role="alert" className="mt-2 rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">{erroAprovacao}</p> : null}

          <div className="mt-4 flex flex-wrap items-center justify-end gap-2 border-t border-border pt-3">
            <Button type="button" variant="outline" name="sair-da-avaliacao" onClick={sair}>
              Sair
            </Button>
            {podeAlterar && podeEditar && form.status === 'enviado' ? (
              <>
                {!!portalLiberadoEm && !portalBloqueadoEm ? (
                  <>
                    <Button
                      type="button"
                      variant="outline"
                      name="voltar-para-rascunho"
                      onClick={() => setConfirmandoVoltarRascunho(true)}
                      disabled={voltandoParaRascunho || liberandoPortal || abrindoWhatsapp || aprovandoPedido}
                    >
                      {voltandoParaRascunho ? 'Voltando...' : 'Voltar para rascunho'}
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      name="enviar-credenciais"
                      onClick={() => void abrirWhatsappCredenciaisFornecedor()}
                      disabled={abrindoWhatsapp || liberandoPortal || voltandoParaRascunho || aprovandoPedido}
                    >
                      {abrindoWhatsapp ? 'Abrindo...' : 'Enviar credenciais'}
                    </Button>
                  </>
                ) : (
                  <Button
                    type="button"
                    variant="outline"
                    name="enviar-ao-fornecedor"
                    onClick={() => void liberarPortalFornecedor()}
                    disabled={liberandoPortal || voltandoParaRascunho || aprovandoPedido}
                  >
                    {liberandoPortal ? 'Enviando...' : 'Enviar ao fornecedor'}
                  </Button>
                )}
                <BotaoPrimario
                  type="button"
                  name="aprovar-pedido"
                  onClick={() => {
                    setErroAprovacao('')
                    setMostrandoSenhaAprovacao(true)
                  }}
                  disabled={
                    !anexosFornecedor.some((a) => a.tipoAnexo === 'documento_fornecedor' && a.statusConferencia === 'aprovado') ||
                    aprovandoPedido ||
                    liberandoPortal ||
                    voltandoParaRascunho
                  }
                >
                  Aprovar pedido (com senha)
                </BotaoPrimario>
              </>
            ) : null}
          </div>
          {podeAlterar && podeEditar && form.status === 'enviado' && !anexosFornecedor.some((a) => a.tipoAnexo === 'documento_fornecedor' && a.statusConferencia === 'aprovado') ? (
            <p className="mt-2 text-right text-xs text-muted-foreground">Para aprovar o pedido, aprove antes um documento do fornecedor nesta aba.</p>
          ) : null}
        </section>
      ) : null}

      <ModalCopiarPedido aberto={modalCopiarAberto} fornecedorPessoaId={form.fornecedorPessoaId} pedidoAtualId={idAtual} aoFechar={() => setModalCopiarAberto(false)} aoTrazer={(itens, origem) => void trazerItens(itens, origem)} />
      <ModalTrazerSugestao
        aberto={modalSugestaoAberto}
        fornecedorPessoaId={form.fornecedorPessoaId}
        idsNoPedido={form.itens.map((i) => i.produtoId).filter(Boolean)}
        aoFechar={() => setModalSugestaoAberto(false)}
        aoTrazer={(itens, origem) => void trazerItens(itens, origem)}
      />

      <ModalConfirmacao
        aberto={confirmandoSaida}
        titulo="Sair sem salvar?"
        mensagem="Há alterações neste pedido que ainda não foram salvas. Se sair agora, elas se perdem."
        textoConfirmar="Sair sem salvar"
        textoCancelar="Continuar no pedido"
        aoConfirmar={() => {
          setConfirmandoSaida(false)
          voltarParaLista()
        }}
        aoCancelar={() => setConfirmandoSaida(false)}
      />

      <ModalConfirmacao
        aberto={confirmandoLimparItens}
        titulo="Limpar os itens"
        mensagem={`Tirar ${itensPreenchidos === 1 ? 'o item' : `os ${itensPreenchidos} itens`} deste pedido? O fornecedor e os demais dados continuam.`}
        textoConfirmar="Limpar itens"
        textoCancelar="Cancelar"
        aoConfirmar={() => {
          setConfirmandoLimparItens(false)
          setForm((f) => ({ ...f, itens: [] }))
        }}
        aoCancelar={() => setConfirmandoLimparItens(false)}
      />

      {imprimindo
        ? createPortal(
            <div className="documento-impressao">
              <article className="mx-auto w-full bg-white p-0 text-[13px] leading-snug text-neutral-900">
                <header className="flex items-start justify-between gap-4 border-b-2 border-neutral-900 pb-3">
                  <div>
                    <h1 className="text-2xl font-bold">{titulo}</h1>
                    <p className="text-neutral-600">
                      {rotuloStatusUi(statusExibido)} · impresso em {new Date().toLocaleDateString('pt-BR')}
                    </p>
                  </div>
                  <div className="text-right">
                    <p className="text-lg font-bold">{nomeFornecedor}</p>
                    <p className="text-neutral-600">{[contexto?.fornecedor?.documento, contexto?.fornecedor?.cidade, contexto?.fornecedor?.telefone].filter(Boolean).join(' · ')}</p>
                  </div>
                </header>
                <section className="grid grid-cols-2 gap-x-6 gap-y-1 border-b border-neutral-300 py-3">
                  <p>
                    <strong>Tipo de frete:</strong> {MODALIDADES.find((m) => m.value === form.modalidadeTransporte)?.label ?? 'Não informado'}
                  </p>
                  <p>
                    <strong>Tipo de compra:</strong> {TIPOS_COMPRA.find((t) => t.value === form.tipoCompra)?.label ?? ''}
                  </p>
                  <p>
                    <strong>Faturamento:</strong> {form.dataFaturamento ? formatarDataBr(form.dataFaturamento) : 'Não informado'}
                  </p>
                  <p>
                    <strong>Previsão de entrega:</strong> {form.previsaoEntrega ? formatarDataBr(form.previsaoEntrega) : 'Não informada'}
                  </p>
                  {exibeDadosTransporte ? (
                    <p className="col-span-2">
                      <strong>Transportadora:</strong> {nomeTransportadora || 'Não informada'}
                    </p>
                  ) : null}
                </section>
                <table className="mt-3 w-full border-collapse text-[12px]">
                  <thead>
                    <tr className="border-b border-neutral-900 text-left">
                      <th className="py-1 pr-2">Cód. forn.</th>
                      <th className="py-1 pr-2">Produto</th>
                      <th className="py-1 pr-2 text-right">Qtd.</th>
                      <th className="py-1 pr-2">Un.</th>
                      <th className="py-1 pr-2 text-right">Preço</th>
                      <th className="py-1 pr-2 text-right">Desc.</th>
                      <th className="py-1 text-right">Total</th>
                    </tr>
                  </thead>
                  <tbody>
                    {form.itens
                      .filter((i) => i.produtoId)
                      .map((item, indice) => {
                        const { bruto, liquido } = calcularTotalItem(item)
                        return (
                          <tr key={indice} className="border-b border-neutral-300">
                            <td className="py-1 pr-2">{item.codigoOriginal || '—'}</td>
                            <td className="py-1 pr-2">
                              {item.produtoNome}
                              {item.produtoSku ? ` (SKU ${item.produtoSku})` : ''}
                            </td>
                            <td className="py-1 pr-2 text-right">{parseNum(item.quantidade).toLocaleString('pt-BR')}</td>
                            <td className="py-1 pr-2">{item.unidade}</td>
                            <td className="py-1 pr-2 text-right">{formatarMoeda(parseNum(item.precoUnitario))}</td>
                            <td className="py-1 pr-2 text-right">{bruto - liquido > 0.004 ? formatarMoeda(bruto - liquido) : '—'}</td>
                            <td className="py-1 text-right">{formatarMoeda(liquido)}</td>
                          </tr>
                        )
                      })}
                  </tbody>
                </table>
                <section className="mt-3 flex justify-between gap-6">
                  <div>
                    <p className="font-bold">Pagamento</p>
                    {form.prazos.filter((p) => p.vencimento).length === 0 ? (
                      <p>Prazos não informados.</p>
                    ) : (
                      montarPrazosParaPayload(form.prazos, form.rateioParcelas, totalLiquidoForm)?.map((p, indice, todas) => (
                        <p key={p.numero}>
                          {indice + 1} de {todas.length} · {formatarDataBr(p.vencimento)} · {formatarMoeda(p.valor)}
                        </p>
                      )) ?? <p>Prazos incompletos.</p>
                    )}
                  </div>
                  <div className="min-w-[14rem]">
                    <p className="flex justify-between">
                      <span>Produtos</span>
                      <span>{formatarMoeda(totais.produtos)}</span>
                    </p>
                    {totais.descontos > 0.004 ? (
                      <p className="flex justify-between">
                        <span>Descontos</span>
                        <span>− {formatarMoeda(totais.descontos)}</span>
                      </p>
                    ) : null}
                    {totais.outras > 0.004 ? (
                      <p className="flex justify-between">
                        <span>Outras despesas</span>
                        <span>{formatarMoeda(totais.outras)}</span>
                      </p>
                    ) : null}
                    {totais.frete > 0 ? (
                      <p className="flex justify-between">
                        <span>Frete</span>
                        <span>{formatarMoeda(totais.frete)}</span>
                      </p>
                    ) : null}
                    {totais.credito > 0 ? (
                      <p className="flex justify-between">
                        <span>Crédito</span>
                        <span>− {formatarMoeda(totais.credito)}</span>
                      </p>
                    ) : null}
                    <p className="mt-1 flex justify-between border-t border-neutral-900 pt-1 text-base font-bold">
                      <span>Total</span>
                      <span>{formatarMoeda(totais.liquido)}</span>
                    </p>
                  </div>
                </section>
                {form.observacoes ? (
                  <section className="mt-3 border-t border-neutral-300 pt-2">
                    <p className="font-bold">Observações</p>
                    <p className="whitespace-pre-wrap">{form.observacoes}</p>
                  </section>
                ) : null}
              </article>
            </div>,
            document.body
          )
        : null}


      <ModalConfirmacao
        aberto={confirmandoVoltarRascunho}
        titulo="Voltar pedido para rascunho"
        mensagem="Este pedido não ficará mais disponível ao fornecedor no portal. Quer continuar?"
        textoConfirmar={voltandoParaRascunho ? 'Voltando...' : 'Continuar'}
        textoCancelar="Cancelar"
        aoConfirmar={() => {
          setConfirmandoVoltarRascunho(false)
          void voltarPedidoParaRascunho()
        }}
        aoCancelar={() => setConfirmandoVoltarRascunho(false)}
      />

      <Modal
        aberto={mostrandoSenhaAprovacao}
        aoFechar={() => {
          if (!aprovandoPedido) {
            setMostrandoSenhaAprovacao(false)
            setErroAprovacao('')
          }
        }}
        titulo="Aprovar pedido"
        largura="md"
      >
        <div className="space-y-3">
          <p className="text-sm text-muted-foreground">
            Uma vez aprovado, o fornecedor não terá mais acesso ao portal deste pedido e o pedido
            seguirá no sistema como aprovado.
          </p>
          {erroAprovacao && (
            <p className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">
              {erroAprovacao}
            </p>
          )}
          <ConfirmacaoComSenha
            mensagem="Confirme sua senha para aprovar este pedido."
            onConfirmar={confirmarAprovacaoPedido}
            onCancelar={() => {
              setMostrandoSenhaAprovacao(false)
              setErroAprovacao('')
            }}
            carregandoExterno={aprovandoPedido}
          />
        </div>
      </Modal>

      <Modal
        aberto={modalCancelarAberto}
        aoFechar={() => setModalCancelarAberto(false)}
        titulo="Cancelar pedido"
        largura="md"
        rodape={
          <div className="flex w-full justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => setModalCancelarAberto(false)}
              disabled={cancelandoPedido}
            >
              Voltar
            </Button>
            <Button
              type="button"
              variant="destructive"
              onClick={() => void confirmarCancelamentoPedido()}
              disabled={cancelandoPedido}
            >
              {cancelandoPedido ? 'Cancelando...' : 'Confirmar cancelamento'}
            </Button>
          </div>
        }
      >
        <div className="space-y-2">
          <Label htmlFor="motivo-cancelar-pedido">Motivo do cancelamento *</Label>
          <textarea
            id="motivo-cancelar-pedido"
            name="motivo-cancelar-pedido"
            value={textoMotivoCancelamento}
            onChange={(e) => setTextoMotivoCancelamento(e.target.value)}
            rows={4}
            placeholder="Descreva o motivo do cancelamento"
            className={cn(
              classesCampoBase,
              'min-h-[6rem] resize-y py-2',
              erroMotivoCancelamento && 'border-destructive'
            )}
          />
          {erroMotivoCancelamento && (
            <p className="text-sm text-destructive">{erroMotivoCancelamento}</p>
          )}
          <p className="text-xs text-muted-foreground">
            O pedido será marcado como cancelado e não poderá mais ser editado.
          </p>
        </div>
      </Modal>

      <Modal
        aberto={modalListaPendenciasAberto}
        aoFechar={() => setModalListaPendenciasAberto(false)}
        titulo="Pendências do fornecedor"
        largura="lg"
      >
        <div className="space-y-4">
          {podeGerenciarCreditoPendencia && (
            <div className="flex justify-end">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  setModalListaPendenciasAberto(false)
                  setErroModalPendencia('')
                  setMensagemPainelFornecedor('')
                  setFormPendencia(pendenciaVazia)
                  setModalPendenciaAberto(true)
                }}
              >
                <Plus className="mr-1 size-4" />
                Nova pendência
              </Button>
            </div>
          )}
          {!contexto || contexto.pendencias.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              Nenhuma pendência aberta para este fornecedor.
            </p>
          ) : (
            <ul className="space-y-2 text-sm">
              {contexto.pendencias.map((p) => (
                <li
                  key={p.id}
                  className="flex items-start justify-between gap-3 rounded-md border border-border p-3"
                >
                  <div>
                    <p className="font-medium">
                      {TIPOS_PENDENCIA.find((t) => t.value === p.tipo)?.label ?? p.tipo}
                    </p>
                    <p className="text-muted-foreground">{p.descricao}</p>
                  </div>
                  {podeGerenciarCreditoPendencia && (
                    <button
                      type="button"
                      className="shrink-0 text-primary hover:underline"
                      onClick={() => void resolverPendencia(p.id)}
                    >
                      Resolver
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      </Modal>

      <Modal
        aberto={modalListaCreditosAberto}
        aoFechar={() => setModalListaCreditosAberto(false)}
        titulo="Créditos do fornecedor"
        largura="lg"
      >
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm">
              Saldo disponível:{' '}
              <strong className="tabular-nums">{formatarMoeda(totalSaldoCreditos)}</strong>
            </p>
            {podeGerenciarCreditoPendencia && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  setModalListaCreditosAberto(false)
                  setErroModalCredito('')
                  setMensagemPainelFornecedor('')
                  setFormCredito(creditoVazio)
                  setModalCreditoAberto(true)
                }}
              >
                <Plus className="mr-1 size-4" />
                Novo crédito
              </Button>
            )}
          </div>
          {!contexto || contexto.creditos.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              Nenhum crédito registrado para este fornecedor.
            </p>
          ) : (
            <ul className="space-y-2 text-sm">
              {contexto.creditos.map((c) => (
                <li key={c.id} className="rounded-md border border-border p-3">
                  <p className="font-medium tabular-nums">{formatarMoeda(c.saldo)}</p>
                  <p className="text-muted-foreground">{c.origem || 'Sem origem informada'}</p>
                </li>
              ))}
            </ul>
          )}
        </div>
      </Modal>

      <Modal
        aberto={modalPendenciaAberto}
        aoFechar={() => {
          setModalPendenciaAberto(false)
          setErroModalPendencia('')
        }}
        titulo="Registrar pendência"
        descricao="Cadastre uma pendência comercial do fornecedor (produto quebrado, defeito, crédito pendente etc.)."
        largura="md"
      >
        <form onSubmit={registrarPendencia} className="space-y-4">
          {erroModalPendencia && (
            <p className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">
              {erroModalPendencia}
            </p>
          )}
          <SelectPadrao
            rotulo="Tipo"
            valor={formPendencia.tipo}
            aoMudar={(v) => setFormPendencia((f) => ({ ...f, tipo: v }))}
            opcoes={TIPOS_PENDENCIA}
          />
          <InputPadrao
            rotulo="Descrição *"
            value={formPendencia.descricao}
            onChange={(e) => setFormPendencia((f) => ({ ...f, descricao: e.target.value }))}
          />
          <ComboboxProduto
            rotulo="Produto (opcional)"
            produtos={(() => {
              const mapa = new Map(produtos.map((p) => [p.id, p]))
              for (const p of produtosBusca) mapa.set(p.id, p)
              return [...mapa.values()]
            })()}
            valor={formPendencia.produtoId}
            aoMudar={(v) => setFormPendencia((f) => ({ ...f, produtoId: v }))}
            aoBuscar={buscarProdutosPedido}
            carregandoBusca={carregandoBuscaProdutos}
          />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setModalPendenciaAberto(false)}>
              Cancelar
            </Button>
            <BotaoPrimario type="submit" disabled={salvandoPendencia}>
              {salvandoPendencia ? 'Salvando...' : 'Registrar'}
            </BotaoPrimario>
          </div>
        </form>
      </Modal>

      <Modal
        aberto={modalCreditoAberto}
        aoFechar={() => {
          setModalCreditoAberto(false)
          setErroModalCredito('')
        }}
        titulo="Cadastrar crédito"
        descricao="Inclua um novo crédito para o fornecedor. Depois você poderá aplicá-lo na condição de pagamento."
        largura="md"
      >
        <form onSubmit={registrarCredito} className="space-y-4">
          {erroModalCredito && (
            <p className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">
              {erroModalCredito}
            </p>
          )}
          <InputPadrao
            rotulo="Valor (R$) *"
            value={formCredito.valor}
            onChange={(e) => setFormCredito((f) => ({ ...f, valor: e.target.value }))}
          />
          <InputPadrao
            rotulo="Origem"
            value={formCredito.origem}
            onChange={(e) => setFormCredito((f) => ({ ...f, origem: e.target.value }))}
            placeholder="Ex.: devolução NF 123"
          />
          <InputPadrao
            rotulo="Vencimento"
            type="date"
            value={formCredito.vencimento}
            onChange={(e) => setFormCredito((f) => ({ ...f, vencimento: e.target.value }))}
          />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setModalCreditoAberto(false)}>
              Cancelar
            </Button>
            <BotaoPrimario type="submit" disabled={salvandoCredito}>
              {salvandoCredito ? 'Salvando...' : 'Cadastrar'}
            </BotaoPrimario>
          </div>
        </form>
      </Modal>

      <Modal
        aberto={modalEntradasAberto}
        aoFechar={() => setModalEntradasAberto(false)}
        titulo="Últimas entradas do fornecedor"
        largura="lg"
      >
        {!contexto || contexto.ultimasEntradas.length === 0 ? (
          <p className="text-sm text-muted-foreground">Nenhuma entrada registrada para este fornecedor.</p>
        ) : (
          <ul className="space-y-2 text-sm">
            {contexto.ultimasEntradas.map((e) => (
              <li key={e.id} className="rounded-md border border-border p-3">
                <p className="font-medium">
                  {formatarPedido(e.numero, e.descricao ?? null)} — {rotuloStatusUi(e.status)}
                </p>
                <p className="text-muted-foreground">
                  {formatarData(e.data)} — {e.itens} item(ns) — {formatarMoeda(e.totalLiquido)}
                </p>
              </li>
            ))}
          </ul>
        )}
      </Modal>

      <Modal
        aberto={modalPedidosAbertosAberto}
        aoFechar={() => setModalPedidosAbertosAberto(false)}
        titulo="Pedidos de compra em aberto"
        largura="lg"
      >
        {!contexto ||
        contexto.pedidosAbertos.filter((p) => p.id !== idAtual).length === 0 ? (
          <p className="text-sm text-muted-foreground">Nenhum pedido em aberto para este fornecedor.</p>
        ) : (
          <ul className="space-y-2 text-sm">
            {contexto.pedidosAbertos
              .filter((p) => p.id !== idAtual)
              .map((p) => (
                <li key={p.id}>
                  <button
                    type="button"
                    className="w-full rounded-md border border-border p-3 text-left hover:bg-muted/30"
                    onClick={() => {
                      setModalPedidosAbertosAberto(false)
                      roteador.push(`/pedidos-compra/${p.id}?modo=editar`)
                    }}
                  >
                    <p className="font-medium">{formatarPedido(p.numero)}</p>
                    <p className="text-muted-foreground">{formatarMoeda(p.totalLiquido)}</p>
                  </button>
                </li>
              ))}
          </ul>
        )}
      </Modal>

      <Modal
        aberto={modalHistoricoAberto}
        aoFechar={() => setModalHistoricoAberto(false)}
        titulo="Histórico de compras e preço de custo"
        largura="lg"
      >
        {!produtoHistoricoModal ? (
          <p className="text-sm text-muted-foreground">Selecione um produto.</p>
        ) : historicoProdutos[produtoHistoricoModal] === undefined ? (
          <p className="text-sm text-muted-foreground">Carregando...</p>
        ) : historicoProdutos[produtoHistoricoModal].length === 0 ? (
          <p className="text-sm text-muted-foreground">Sem compras registradas para este produto.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b text-left text-muted-foreground">
                  <CabecalhoColunaOrdenavel className="py-2 pr-3" rotulo="Pedido" coluna="pedido" ordenacao={ordenacaoHistorico} onOrdenar={alternarOrdenacaoHistorico} />
                  <CabecalhoColunaOrdenavel className="py-2 pr-3" rotulo="Fornecedor" coluna="fornecedor" ordenacao={ordenacaoHistorico} onOrdenar={alternarOrdenacaoHistorico} />
                  <CabecalhoColunaOrdenavel className="py-2 pr-3" rotulo="Data" coluna="data" ordenacao={ordenacaoHistorico} onOrdenar={alternarOrdenacaoHistorico} />
                  <CabecalhoColunaOrdenavel className="py-2 pr-3" rotulo="Qtd" coluna="quantidade" ordenacao={ordenacaoHistorico} onOrdenar={alternarOrdenacaoHistorico} />
                  <CabecalhoColunaOrdenavel className="py-2 pr-3" rotulo="Preço unit." coluna="preco" ordenacao={ordenacaoHistorico} onOrdenar={alternarOrdenacaoHistorico} />
                  <CabecalhoColunaOrdenavel className="py-2" rotulo="Custo" coluna="custo" ordenacao={ordenacaoHistorico} onOrdenar={alternarOrdenacaoHistorico} />
                </tr>
              </thead>
              <tbody>
                {historicoExibido.map((h, i) => (
                  <tr key={i} className="border-b border-border">
                    <td className="py-2 pr-3">#{h.pedidoNumero}</td>
                    <td className="py-2 pr-3">{h.fornecedorNome}</td>
                    <td className="py-2 pr-3">{formatarData(h.data)}</td>
                    <td className="py-2 pr-3">{h.quantidade}</td>
                    <td className="py-2 pr-3">{formatarMoeda(h.precoUnitario)}</td>
                    <td className="py-2">{formatarMoeda(h.precoCusto)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Modal>

      {anexoEmConferencia && pedidoId && (
        <ModalConferenciaIa
          key={anexoEmConferencia.id}
          aberto
          pedidoId={pedidoId}
          anexoId={anexoEmConferencia.id}
          nomeArquivo={anexoEmConferencia.nomeArquivo}
          statusConferencia={anexoEmConferencia.statusConferencia}
          motivoAjuste={anexoEmConferencia.motivoAjuste}
          relatorioInicial={anexoEmConferencia.relatorioConferencia}
          aoFechar={() => setAnexoEmConferencia(null)}
          aoDecidir={() => void carregarPedidoNoForm(pedidoId)}
          aoConferirConcluida={() => void carregarPedidoNoForm(pedidoId)}
        />
      )}
    </div>
  )
}


/** Bloco numerado da tela: o número vira ✓ quando está completo e ! quando falta algo (com o texto do que falta). */
function BlocoPedido({
  numero,
  titulo,
  situacao,
  etiqueta,
  acoes,
  children,
}: {
  numero: number
  titulo: string
  situacao: 'ok' | 'pendente' | 'neutro'
  etiqueta?: string
  acoes?: ReactNode
  children: ReactNode
}) {
  return (
    <section aria-label={titulo} className="rounded-xl border border-border bg-card p-4">
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <span
          aria-hidden="true"
          className={cn(
            'flex size-6 shrink-0 items-center justify-center rounded-full text-xs font-bold',
            situacao === 'ok' && 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400',
            situacao === 'pendente' && 'bg-amber-500/20 text-amber-800 dark:text-amber-300',
            situacao === 'neutro' && 'bg-muted text-muted-foreground'
          )}
        >
          {situacao === 'ok' ? '✓' : situacao === 'pendente' ? '!' : numero}
        </span>
        <h2 className="text-base font-semibold">{titulo}</h2>
        {situacao === 'pendente' && etiqueta ? (
          <span className="rounded-md bg-amber-500/15 px-2 py-0.5 text-xs font-semibold text-amber-800 dark:text-amber-300">{etiqueta}</span>
        ) : situacao === 'ok' ? (
          <span className="sr-only">Completo</span>
        ) : null}
        {acoes ? <div className="ml-auto flex flex-wrap items-center gap-2 print:hidden">{acoes}</div> : null}
      </div>
      {children}
    </section>
  )
}

/** Número do fornecedor à vista (pedido mínimo, crédito, pendências...), com "Ver" quando abre a lista. */
function IndicadorFornecedor({ rotulo, valor, nome, alerta = false, aoVer }: { rotulo: string; valor: string; nome?: string; alerta?: boolean; aoVer?: () => void }) {
  const conteudo = (
    <>
      <span className="block text-xs text-muted-foreground">{rotulo}</span>
      <span className="flex items-baseline gap-1.5">
        <strong className={cn('tabular-nums', alerta && 'text-amber-700 dark:text-amber-400')}>{valor}</strong>
        {aoVer ? <span className="text-xs font-semibold text-primary">Ver</span> : null}
      </span>
    </>
  )
  const classes = 'rounded-md border border-border bg-muted/30 px-3 py-1.5 text-left text-sm'
  return aoVer ? (
    <button type="button" name={nome} aria-label={`${rotulo}: ${valor}. Ver`} className={cn(classes, 'hover:bg-accent')} onClick={aoVer}>
      {conteudo}
    </button>
  ) : (
    <div className={classes}>{conteudo}</div>
  )
}

function LinhaResumo({ rotulo, valor, tom }: { rotulo: string; valor: string; tom?: 'negativo' | 'positivo' }) {
  return (
    <div className="flex justify-between gap-2">
      <dt className="text-muted-foreground">{rotulo}</dt>
      <dd className={cn('tabular-nums', tom === 'negativo' && 'text-destructive', tom === 'positivo' && 'text-emerald-700 dark:text-emerald-400')}>{valor}</dd>
    </div>
  )
}
