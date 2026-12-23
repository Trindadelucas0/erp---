'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useRouterComTransicao as useRouter } from '@/components/compartilhado/provedor-transicao-telas'
import { AlertTriangle, ArrowLeft, CheckCircle2, Copy, Eraser, History, ImageIcon, MessageCircle, Paperclip, Percent, Printer, Sparkles, Trash2, Truck } from 'lucide-react'
import { ModalConfirmacao } from '@/components/compartilhado/modal-confirmacao'
import { Modal } from '@/components/ui/modal'
import { assinaturaDoOrcamento, pendenciasParaFechar, previaBoletos, textoPreviaBoletos } from '@/lib/vendas/formulario-orcamento'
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
  erroFobSemValor,
  erroFreteNaoPermitido,
  exigeAgendamento,
  freteParaPreencher,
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
import { useSessaoDoUsuario } from '@/components/compartilhado/sessao-do-usuario'
import { ModalDescontoOrcamento } from '@/components/orcamentos/modal-desconto-orcamento'
import { ModalTipoEntregaItens } from '@/components/orcamentos/modal-tipo-entrega-itens'
import { ModalLiberacaoDesconto, descontoAcimaDoLimite } from '@/components/orcamentos/campos-liberacao-desconto'
import type { LiberacaoDesconto } from '@/lib/descontos'
import type { CombinadoPagamento } from '@/lib/vendas/combinado-pagamento'
import { ModalFecharPedido } from '@/components/orcamentos/modal-fechar-pedido'
import { ModalCopiarPedido } from '@/components/orcamentos/modal-copiar-pedido'
import { ModalUltimosPrecos, type ProdutoUltimosPrecos } from '@/components/orcamentos/modal-ultimos-precos'
import { ReceberNoOrcamento } from '@/components/orcamentos/receber-no-orcamento'
import { AvisoTravaDoPix, useTravaDoPix } from '@/components/orcamentos/trava-pix-orcamento'
import { AvisoLinkCartao, PainelGerarLinkCartao, useLinkCartaoDoOrcamento } from '@/components/orcamentos/link-cartao-orcamento'
import { BadgeStatus } from '@/components/ui/badge-status'
import { BotaoPrimario } from '@/components/ui/botao-primario'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { classesCampoCompacto } from '@/components/ui/classes-campo'
import { InputPadrao } from '@/components/ui/input-padrao'
import { Label } from '@/components/ui/label'
import { SelectPadrao } from '@/components/ui/select-padrao'
import { TextareaPadrao } from '@/components/ui/textarea-padrao'
import { TituloPagina } from '@/components/ui/titulo-pagina'
import { BuscaProdutoOrcamento, type BuscaProdutoOrcamentoRef } from '@/components/orcamentos/busca-produto-orcamento'
import {
  ENDERECO_ORCAMENTO_VAZIO,
  deOrcamentoApi,
  montarCorpoOrcamento,
  comNumeroEValidade,
  enderecoDoCep,
  orcamentoEmBranco,
  type EnderecoOrcamento,
  type OrcamentoApi,
} from '@/lib/orcamento-api'
import { mascaraCep } from '@/lib/documentos'
import {
  MENSAGEM_CLIENTE_NAO_APROVADO,
  MENSAGEM_CLIENTE_INATIVO,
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
import { BuscaCliente } from '@/components/compartilhado/busca-cliente'
import { cidadeUf, documentoComRotulo } from '@/lib/busca-cliente'
import { somenteDigitos } from '@/lib/normalizar-busca'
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
  enderecosDoCliente,
  faltaEnderecoDeEntrega,
  type EnderecoCadastroCliente,
  type OpcaoEnderecoCliente,
  entregaSemFrete,
  entregaSemEndereco,
  exigeObservacaoInterna,
  faltaObservacaoInterna,
  linhaPreenchida,
  opcoesTipoEntregaOrcamento,
  resumoPorTipoEntrega,
  rotuloTipoEntrega,
  tipoEntregaDoItem,
  padraoPelaHierarquia,
  trocarPadraoDeEntrega,
  tiposDeEntregaDoOrcamento,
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
import { notificarAberturaDropdownCatalogo, useInstanciaDropdownCatalogo } from '@/lib/dropdown-catalogo'
import { clienteHttp } from '@/services/api'
import { cn } from '@/lib/utils'
import { chaveDoEndereco } from '@/lib/ponto-entrega'
import { useLiberacao, usePermissao } from '@/hooks/use-permissao'
import { CHAVE_ACAO_APOS_SALVAR, type AcaoAoAbrir, type AcaoAposSalvar } from '@/lib/orcamento-acao-ao-abrir'
import { useVendedores } from '@/hooks/use-vendedores'
import { useTelaLarga } from '@/hooks/use-tela-larga'
import { CampoDecimal } from '@/components/ui/campo-decimal'
import { textoDoNumero } from '@/lib/numero-brasileiro'

const LIMITE_MENSAGEM = 1000
const CHAVE_MODAL_FINALIZADO = 'erp.orcamento.finalizado'
/** Ação (imprimir/enviar) a terminar depois que o orçamento novo é salvo e a tela vai para o endereço dele. */

type ClienteLista = {
  id: string
  codigo?: number | null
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
  ativo?: boolean | null
  enderecos?: EnderecoCadastroCliente[] | null
}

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

function varianteStatusOrcamento(status: string) {
  if (status === 'convertido') return 'sucesso' as const
  if (status === 'expirado' || status === 'perdido') return 'inativo' as const
  return 'pendente' as const
}

const MENSAGEM_CLIENTE_ANTES_DOS_ITENS =
  'Escolha o cliente antes de incluir produtos: preço e tributos podem mudar conforme o cliente.'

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
  // Fechar pedido: Criar + a caixa "Fechar pedido" do cargo (a mesma regra do servidor e da lista).
  const liberadoParaFechar = useLiberacao('orcamentos', 'finalizar')
  const podeFecharPedido = podeCriar && liberadoParaFechar
  // Receber Pix (QR Code) e cartão (TEF) aqui mesmo: liberação do cargo, começa desligada.
  const liberacaoReceber = useLiberacao('orcamentos', 'receber')
  const podeReceberAqui = podeCriar && liberacaoReceber
  const [receberAberto, setReceberAberto] = useState(false)
  // Popup "Como o cliente vai pagar": id do orçamento já gravado; o combinado fica guardado para a janela de liberação de desconto.
  const [fecharPedidoId, setFecharPedidoId] = useState<string | null>(null)
  const combinadoPendente = useRef<{ id: string; combinado: CombinadoPagamento } | null>(null)
  const fecharPopupDoPedido = useCallback(() => setFecharPedidoId(null), [])
  const [linkCartaoAberto, setLinkCartaoAberto] = useState(false)
  const podeEnviarAoCliente = useLiberacao('orcamentos', 'enviar')
  const podeUsarCredito = useLiberacao('orcamentos', 'campo:credito')
  const [idGravado, setIdGravado] = useState(orcamentoId ?? '')
  const podeGravar = idGravado ? podeEditar : podeCriar
  const [orcamento, setOrcamento] = useState<OrcamentoLayout>(
    () => iniciais?.orcamento ?? orcamentoEmBranco()
  )
  // Endereço e cálculo do frete no mapa ficam recolhidos; Anexos e Histórico abrem em janela.
  const [enderecoAberto, setEnderecoAberto] = useState(false)
  const [listaEnderecosAberta, setListaEnderecosAberta] = useState(false)
  /** O mapa avisa enquanto o frete automático está a caminho; salvar e fechar esperam. */
  const freteACaminho = useRef(false)
  const [janela, setJanela] = useState<'anexos' | 'historico' | null>(null)
  const [confirmarSaida, setConfirmarSaida] = useState(false)
  /** Padrão de entrega escolhido à mão que espera confirmação (os itens têm tipos diferentes). */
  const [padraoEntregaPendente, setPadraoEntregaPendente] = useState<string | null>(null)
  // Tela larga: o resumo fica fixo ao lado; nas estreitas, uma barra no rodapé mantém total e ações à vista.
  const telaLarga = useTelaLarga()
  const [ultimoPedido, setUltimoPedido] = useState<{ id: string; numero: string; data: string; total: number } | null>(null)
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
  // Com um cliente já escolhido, a busca só reaparece ao pedir para trocar.
  const [trocandoCliente, setTrocandoCliente] = useState(false)
  const instanciaCliente = useInstanciaDropdownCatalogo()
  // Ao reabrir a busca, relê os clientes (no máximo a cada 15 s): quem acabou de ser cadastrado
  // em outra aba aparece sem recarregar o orçamento. Falha aqui não apaga a lista que já está na tela.
  const clientesLidosEmRef = useRef(0)
  function atualizarClientes() {
    if (!clientesConsultados || Date.now() - clientesLidosEmRef.current < 15_000) return
    clientesLidosEmRef.current = Date.now()
    clienteHttp
      .get<{ clientes: ClienteLista[] }>('/clientes')
      .then(({ data }) => {
        if (Array.isArray(data.clientes)) setClientes(data.clientes)
      })
      .catch(() => undefined)
  }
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
  // Tipo de entrega por item: as regras (data, frete, endereço, observação) olham todos os tipos do orçamento.
  const tiposEntrega = tiposDeEntregaDoOrcamento(orcamento)
  const temVariosTipos = tiposEntrega.length > 1
  const tipoQueAgenda = tiposEntrega.some(exigeAgendamento) ? 'entregar' : ''
  const tipoQueObserva = tiposEntrega.find(exigeObservacaoInterna) ?? ''
  const erroAgendamento = erroAgendamentoEntrega(
    tipoQueAgenda,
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
  const buscaProdutoRef = useRef<BuscaProdutoOrcamentoRef>(null)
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
  // O estoque não é gravado no orçamento (muda o tempo todo): item que veio do orçamento salvo busca o saldo atual.
  const estoquesEmBusca = useRef(new Set<string>())
  const idsSemEstoque = Array.from(
    new Set(orcamento.itens.filter((i) => i.produtoId && i.estoque == null).map((i) => i.produtoId as string))
  ).join(',')
  useEffect(() => {
    if (!idsSemEstoque) return
    for (const id of idsSemEstoque.split(',')) {
      if (estoquesEmBusca.current.has(id)) continue
      estoquesEmBusca.current.add(id)
      clienteHttp
        .get<{ qtdDisponivel?: number }>(`/estoque/${id}/saldos`)
        .then(({ data }) => {
          const estoque = Number(data.qtdDisponivel ?? 0)
          if (!Number.isFinite(estoque)) return
          setOrcamento((atual) => ({
            ...atual,
            itens: atual.itens.map((i) => (i.produtoId === id && i.estoque == null ? { ...i, estoque } : i)),
          }))
        })
        // Sem resposta, a coluna continua com "—" (estoque não informado).
        .catch(() => {})
        .finally(() => estoquesEmBusca.current.delete(id))
    }
  }, [idsSemEstoque])
  const [modalFinalizadoAberto, setModalFinalizadoAberto] = useState(false)
  const [modalDescontoAberto, setModalDescontoAberto] = useState(false)
  const [modalEntregaAberto, setModalEntregaAberto] = useState(false)
  const itensPreenchidos = useMemo(() => orcamento.itens.filter(linhaPreenchida), [orcamento.itens])
  const [ultimosPrecosDe, setUltimosPrecosDe] = useState<ProdutoUltimosPrecos | null>(null)
  // Itens que ficaram sem estoque disponível depois que o orçamento foi feito (outro vendeu ou reservou).
  const [faltasEstoque, setFaltasEstoque] = useState<string[]>([])
  const [versaoGravada, setVersaoGravada] = useState(0)
  /** Mensagem da API quando o desconto passa do limite ao fechar (abre a janela de liberação). */
  const [liberacaoFinalizar, setLiberacaoFinalizar] = useState<string | null>(null)
  const [modalCopiarAberto, setModalCopiarAberto] = useState(false)
  const [modalIaAberto, setModalIaAberto] = useState(false)
  const [itensSelecionados, setItensSelecionados] = useState<string[]>([])
  const [fotoAberta, setFotoAberta] = useState<FotoProdutoAberta | null>(null)
  const fecharFoto = useCallback(() => setFotoAberta(null), [])
  // Pix em aberto (enviado ao cliente ou já pago): o orçamento não se altera até o Pix ser cancelado no banco.
  const recarregarQuandoPixSumir = useRef<() => void>(() => undefined)
  const travaPix = useTravaDoPix(idGravado || null, () => recarregarQuandoPixSumir.current())
  // Link de cartão em aberto: a mesma trava do Pix.
  const linkCartao = useLinkCartaoDoOrcamento(idGravado || null, () => recarregarQuandoPixSumir.current())
  // Recebimento (ou link de cartão) aberto nesta tela: o valor a cobrar é o do orçamento salvo,
  // então nada muda aqui até o recebimento ser cancelado — senão a tela e a cobrança divergem.
  const recebendoAqui = receberAberto || linkCartaoAberto
  const bloqueado =
    orcamento.status === 'expirado' || orcamento.status === 'convertido' || orcamento.status === 'perdido' || !!travaPix.pix || !!linkCartao.link || recebendoAqui
  const statusDoOrcamento = orcamento.status
  useEffect(() => {
    if (!idGravado || statusDoOrcamento !== 'em_aberto') {
      setFaltasEstoque([])
      return
    }
    let vivo = true
    const conferir = () =>
      clienteHttp
        .get<{ faltas: string[] }>(`/orcamentos/${idGravado}/estoque`)
        .then((r) => vivo && setFaltasEstoque(r.data.faltas ?? []))
        .catch(() => undefined)
    void conferir()
    // O estoque muda enquanto se negocia: confere de novo a cada minuto e ao abrir o recebimento.
    const relogio = window.setInterval(conferir, 60_000)
    return () => {
      vivo = false
      window.clearInterval(relogio)
    }
  }, [idGravado, statusDoOrcamento, versaoGravada, receberAberto, linkCartaoAberto])
  const semFrete = tiposEntrega.every(entregaSemFrete)
  // Frete (Parâmetros de vendas): só os tipos permitidos; o já gravado fora deles aparece marcado.
  const erroFrete = erroFreteNaoPermitido(parametrosVendas, orcamento.frete, !semFrete)
  // FOB sem valor (quando Parâmetros de vendas não permite): não impede salvar, só fechar o pedido.
  const erroFobSemFrete = erroFobSemValor(parametrosVendas, orcamento.frete, orcamento.valorFrete, !semFrete)
  const opcoesFrete = useMemo(
    () =>
      OPCOES_FRETE.filter((o) => parametrosVendas.fretesPermitidos.some((f) => f === o.value) || o.value === orcamento.frete).map((o) =>
        parametrosVendas.fretesPermitidos.some((f) => f === o.value) ? o : { ...o, label: `${o.label} (não permitido)` }
      ),
    [parametrosVendas.fretesPermitidos, orcamento.frete]
  )
  // Frete padrão: entra sozinho quando o orçamento passa a ter frete (ou ao abrir) e o campo está em branco.
  const fretePadraoEntrega = parametrosVendas.fretePadraoEntrega
  useEffect(() => {
    if (bloqueado) return
    setOrcamento((atual) => {
      const padrao = freteParaPreencher({ fretePadraoEntrega }, atual.frete, !semFrete)
      return padrao ? { ...atual, frete: padrao } : atual
    })
  }, [bloqueado, semFrete, fretePadraoEntrega])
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
  const semEndereco = tiposEntrega.every(entregaSemEndereco)
  const gruposEntrega = useMemo(() => resumoPorTipoEntrega(orcamento), [orcamento])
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
  const idsProdutosNoOrcamento = useMemo(() => orcamento.itens.map((item) => item.produtoId).filter((id): id is string => !!id), [orcamento.itens])
  const todosItensSelecionados =
    idsItens.length > 0 && idsItens.every((id) => itensSelecionados.includes(id))
  const algunsItensSelecionados =
    !todosItensSelecionados && idsItens.some((id) => itensSelecionados.includes(id))

  // Alterações não salvas: compara o que está na tela com o que foi gravado por último.
  const assinatura = useMemo(
    () => assinaturaDoOrcamento(orcamento, endereco, complementares, observacoes),
    [orcamento, endereco, complementares, observacoes]
  )
  const [assinaturaSalva, setAssinaturaSalva] = useState<string | null>(null)
  const marcarComoSalvo = useRef(Boolean(orcamentoId))
  useEffect(() => {
    if (!marcarComoSalvo.current) return
    marcarComoSalvo.current = false
    setAssinaturaSalva(assinatura)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- a assinatura só vira "a salva" logo depois de gravar (versaoGravada)
  }, [assinatura, versaoGravada])

  // F2 devolve o foco à busca de produto, de qualquer ponto da tela.
  useEffect(() => {
    const aoApertar = (evento: KeyboardEvent) => {
      if (evento.key !== 'F2') return
      let busca = document.getElementById('busca-produto-orcamento')
      // Sem cliente a busca de produto fica travada: o F2 leva para a escolha do cliente.
      if (busca instanceof HTMLInputElement && busca.disabled) {
        busca = document.getElementById('busca-cliente-orcamento') ?? document.getElementById('cliente-nome')
      }
      if (!(busca instanceof HTMLInputElement) || busca.disabled) return
      evento.preventDefault()
      busca.scrollIntoView({ block: 'center' })
      busca.focus({ preventScroll: true })
    }
    window.addEventListener('keydown', aoApertar)
    return () => window.removeEventListener('keydown', aoApertar)
  }, [])

  // Último pedido do cliente escolhido (cartão do cliente).
  const codigoClienteUltimoPedido = orcamento.clienteCodigo
  const documentoUltimoPedido = orcamento.cnpj
  useEffect(() => {
    setUltimoPedido(null)
    if (!documentoClienteCredito) return
    let ativo = true
    clienteHttp
      .get<{ pedido: { id: string; numero: string; data: string; total: number } | null }>('/orcamentos/ultimo-pedido', {
        params: { documento: documentoUltimoPedido, cliente: codigoClienteUltimoPedido },
      })
      .then(({ data }) => {
        if (ativo) setUltimoPedido(data.pedido ?? null)
      })
      .catch(() => undefined)
    return () => {
      ativo = false
    }
  }, [documentoClienteCredito, documentoUltimoPedido, codigoClienteUltimoPedido])

  // O recebimento abre abaixo dos blocos: a tela vai até ele.
  useEffect(() => {
    if (!receberAberto && !linkCartaoAberto) return
    const quadro = requestAnimationFrame(() => document.getElementById('bloco-recebimento')?.scrollIntoView({ block: 'start', behavior: 'smooth' }))
    return () => cancelAnimationFrame(quadro)
  }, [receberAberto, linkCartaoAberto])
  // Cadastro do cliente que está no orçamento (pelo documento), para mostrar código e cidade no resumo.
  const clienteDoCadastro = useMemo(() => {
    const documento = somenteDigitos(orcamento.cnpj || orcamento.clienteCodigo || '')
    if (!documento) return null
    return clientes.find((c) => somenteDigitos(String(c.cnpj || c.cpf || '')) === documento) ?? null
  }, [clientes, orcamento.cnpj, orcamento.clienteCodigo])

  useEffect(() => {
    if (orcamentoId || iniciais) return
    let cancelado = false
    clienteHttp
      .get<{ numero: string; validadeOrcamentoDias: number }>('/orcamentos/proximo-numero')
      .then(({ data }) => {
        if (cancelado) return
        // Só número e validade: em rede lenta a pessoa já pode ter escolhido cliente e itens.
        setOrcamento((atual) => comNumeroEValidade(atual, data))
      })
      .catch(() => undefined)
    return () => {
      cancelado = true
    }
  }, [orcamentoId, iniciais])

  useEffect(() => {
    if (orcamentoId || iniciais) return
    // Cargo que só trabalha com os próprios orçamentos: nasce no nome da pessoa (o campo fica travado).
    const vendedorId = vendedorIdNovoOrcamento(perfil?.usuario) || (perfil?.soMeusOrcamentos ? (perfil.usuario?.id ?? '') : '')
    if (!vendedorId) return
    setOrcamento((atual) => (atual.vendedorId ? atual : { ...atual, vendedorId }))
  }, [orcamentoId, iniciais, perfil?.usuario, perfil?.soMeusOrcamentos])

  useEffect(() => {
    if (!orcamentoId || typeof window === 'undefined') return
    try {
      const pendente = sessionStorage.getItem(CHAVE_MODAL_FINALIZADO)
      if (pendente === orcamentoId) {
        sessionStorage.removeItem(CHAVE_MODAL_FINALIZADO)
        setModalFinalizadoAberto(true)
      }
      // Orçamento novo salvo ao clicar em Imprimir/Enviar: a tela foi para o endereço do orçamento
      // salvo e aqui termina a ação pedida (o orçamento acabou de ser gravado; não grava de novo).
      const acao = sessionStorage.getItem(CHAVE_ACAO_APOS_SALVAR)
      if (acao) {
        const { id, acao: qual } = JSON.parse(acao) as { id?: string; acao?: AcaoAoAbrir }
        if (id === orcamentoId) {
          sessionStorage.removeItem(CHAVE_ACAO_APOS_SALVAR)
          if (qual === 'imprimir') void executarComOcupado(() => abrirImpressao(orcamentoId), 'Não foi possível preparar a impressão do orçamento.')
          if (qual === 'enviar') void executarComOcupado(() => abrirEnvio(orcamentoId), 'Não foi possível preparar o envio ao cliente.')
          if (qual === 'receber') setReceberAberto(true)
          // Vindo da lista de orçamentos: as mesmas conferências do botão Receber desta tela.
          if (qual === 'receber-conferindo' && podeReceberAqui) receberAqui()
          if (qual === 'link-cartao') setLinkCartaoAberto(true)
          if (qual === 'fechar') setFecharPedidoId(orcamentoId)
        }
      }
    } catch {
      /* storage bloqueado ou valor inválido */
    }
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
        clientesLidosEmRef.current = Date.now()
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
        setEndereco((atual) => enderecoDoCep(atual, dados))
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
    marcarComoSalvo.current = true
    setVersaoGravada((v) => v + 1)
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
    setTrocandoCliente(false)
    clienteEnderecoRef.current = null
    // O endereço e o frete calculado eram do cliente anterior: saem junto com ele.
    cepConsultado.current = null
    setEndereco({ ...ENDERECO_ORCAMENTO_VAZIO })
    setMensagemCep('')
    setOrcamento((atual) => ({
      ...atual,
      ...CLIENTE_ORCAMENTO_VAZIO,
      creditoUsado: 0,
      calculoFrete: null,
      valorFrete: atual.calculoFrete ? 0 : atual.valorFrete,
    }))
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
      : cliente.ativo === false
        ? MENSAGEM_CLIENTE_INATIVO
        : !parametrosVendas.permitirVendaPessoaFisica && ehPessoaFisica(cliente)
          ? MENSAGEM_VENDA_PF_BLOQUEADA
          : ''
    if (motivo) {
      setClienteRecusado({ nome: cliente.nome, motivo })
      mostrarAviso(motivo, true)
      return
    }
    setClienteRecusado(null)
    clienteEnderecoRef.current = cliente
    // Trocou de cliente: o crédito marcado era do anterior.
    setOrcamento((atual) => ({ ...atual, ...aplicarClienteNoOrcamento(cliente), creditoUsado: 0 }))
    aplicarEnderecoDoCliente(cliente)
    setTrocandoCliente(false)
    // Cliente novo com itens já na tela: o preço de cada item é buscado de novo.
    if (orcamento.itens.some((item) => item.produtoId)) void recalcularPrecosDosItens(cliente.nome)
  }

  /** Busca de novo o preço de cada item (cadastro ou promoção vigente). Quantidade, desconto e entrega ficam como estão. */
  async function recalcularPrecosDosItens(nomeCliente: string) {
    const ids = Array.from(new Set(orcamento.itens.map((item) => item.produtoId).filter((id): id is string => Boolean(id))))
    if (ids.length === 0) return
    setOcupado(true)
    try {
      const [promocoes, ...produtos] = await Promise.all([
        clienteHttp
          .get<{ precos: Record<string, { preco: number }> }>('/promocoes/vigentes')
          .then((r) => r.data.precos ?? {})
          .catch(() => ({}) as Record<string, { preco: number }>),
        ...ids.map((id) =>
          clienteHttp
            .get<{ produto: Record<string, unknown> }>(`/produtos/${id}`)
            .then((r) => r.data.produto)
            .catch(() => null)
        ),
      ])
      const precos = new Map<string, number>()
      let semResposta = 0
      ids.forEach((id, indice) => {
        const produto = produtos[indice]
        const promocao = promocoes[id]
        if (promocao) precos.set(id, promocao.preco)
        else if (produto && produto.precoVenda != null && Number.isFinite(Number(produto.precoVenda))) precos.set(id, Number(produto.precoVenda))
        else semResposta += 1
      })
      const mudaram = orcamento.itens.filter((item) => item.produtoId && precos.has(item.produtoId) && precos.get(item.produtoId) !== item.precoUnitario).length
      setOrcamento((atual) => ({
        ...atual,
        itens: atual.itens.map((item) => {
          const preco = item.produtoId ? precos.get(item.produtoId) : undefined
          return preco == null || preco === item.precoUnitario ? item : { ...item, precoUnitario: preco }
        }),
      }))
      mostrarAviso(
        `Cliente trocado para ${nomeCliente}: preços conferidos de novo. ` +
          (mudaram === 0 ? 'Nenhum preço mudou.' : `${mudaram} ${mudaram === 1 ? 'item mudou' : 'itens mudaram'} de preço; confira o total.`) +
          (semResposta > 0 ? ` ${semResposta} ${semResposta === 1 ? 'item ficou' : 'itens ficaram'} com o preço anterior porque o cadastro não respondeu.` : ''),
        semResposta > 0
      )
    } finally {
      setOcupado(false)
    }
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
    if (faltaCliente) {
      mostrarAviso(MENSAGEM_CLIENTE_ANTES_DOS_ITENS, true)
      return
    }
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

  /** Produto escolhido na busca entra no fim do orçamento (Enter fecha a busca; Insert a mantém aberta). */
  async function adicionarProduto(produtoId: string) {
    // A busca não desliga enquanto a tela está ocupada (salvando, por exemplo): quem segura é esta trava.
    if (ocupado || bloqueado) return
    // Produto só entra depois do cliente: preço e tributo podem depender de quem compra.
    if (faltaCliente) {
      mostrarAviso(MENSAGEM_CLIENTE_ANTES_DOS_ITENS, true)
      return
    }
    // O mesmo produto não entra duas vezes: avisa e aponta a linha que já existe.
    const linhaExistente = linhaDoProduto(orcamento.itens, produtoId)
    if (linhaExistente) {
      mostrarAviso(avisoProdutoRepetido(orcamento.itens[linhaExistente - 1], linhaExistente), true)
      return
    }
    setOcupado(true)
    try {
      const novaLinha = await montarLinhaProduto(produtoId)
      // Proteção contra duplo clique: confere de novo com a lista atual antes de incluir.
      setOrcamento((atual) => (linhaDoProduto(atual.itens, novaLinha.produtoId) ? atual : { ...atual, itens: [...atual.itens, novaLinha] }))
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

  /**
   * Troca os itens e acerta o padrão de entrega pelo item de nível mais alto (hierarquia: No ato <
   * A retirar < Entregar < Por encomenda). Avisa na tela quando o padrão muda sozinho.
   */
  function gravarItensComHierarquia(novosItens: (itens: ItemOrcamentoLayout[]) => ItemOrcamentoLayout[]) {
    const previsto = padraoPelaHierarquia({ prazoEntrega: orcamento.prazoEntrega, itens: novosItens(orcamento.itens) }).prazoEntrega
    if (previsto !== orcamento.prazoEntrega) {
      mostrarAviso(
        `O tipo de entrega do pedido passou de "${rotuloTipoEntrega(orcamento.prazoEntrega)}" para "${rotuloTipoEntrega(previsto)}": ele acompanha o item de nível mais alto.`
      )
    }
    setOrcamento((atual) => ({ ...atual, ...padraoPelaHierarquia({ prazoEntrega: atual.prazoEntrega, itens: novosItens(atual.itens) }) }))
  }

  /** Tipo escolhido para cada item na janela "Entrega por item". */
  function aplicarTiposDeEntrega(tipos: Record<string, string>) {
    gravarItensComHierarquia((itens) => itens.map((item) => (item.id in tipos ? { ...item, tipoEntrega: tipos[item.id] } : item)))
    setModalEntregaAberto(false)
  }

  /** Padrão trocado à mão: todos os itens passam a seguir o novo. Com tipos misturados, pede confirmação antes. */
  function escolherPadraoDeEntrega(novo: string) {
    if (novo === orcamento.prazoEntrega) return
    if (tiposEntrega.length > 1) return setPadraoEntregaPendente(novo)
    mostrarAviso('')
    setOrcamento((atual) => ({ ...atual, ...trocarPadraoDeEntrega(atual, novo) }))
  }

  function removerLinha(id: string) {
    gravarItensComHierarquia((itens) => itens.filter((item) => item.id !== id))
    setItensSelecionados((atual) => atual.filter((itemId) => itemId !== id))
  }

  function limparItens() {
    if (!window.confirm('Remover todos os itens do orçamento?')) return
    setOrcamento((atual) => ({ ...atual, itens: [] }))
    setItensSelecionados([])
  }

  async function aplicarDesconto(percentual: number, itemIds: string[] | null, liberacao?: LiberacaoDesconto) {
    if (!podeEditar) return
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
      const { data } = await clienteHttp.post<{ orcamento: OrcamentoApi; avisoCopia?: string | null }>(
        `/orcamentos/${gravado.id}/copiar-pedido`,
        { pedidoVendaId }
      )
      aplicarGravado(data.orcamento)
      if (data.avisoCopia) mostrarAviso(data.avisoCopia)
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
    const semObservacao = faltaObservacaoInterna(tipoQueObserva, observacoes)
    if (semObservacao) {
      setMostrarErroObservacao(true)
      mostrarAviso(semObservacao, true)
      document.getElementById('observacao-interna')?.focus()
      throw new ErroValidacaoOrcamento(semObservacao)
    }
    if (erroFrete) {
      mostrarAviso(erroFrete, true)
      document.getElementById('orcamento-frete')?.focus()
      throw new ErroValidacaoOrcamento(erroFrete)
    }
    if (erroAgendamento) {
      setErroAgendamentoVisivel(true)
      mostrarAviso(erroAgendamento, true)
      document.getElementById('data-entrega')?.focus()
      throw new ErroValidacaoOrcamento(erroAgendamento)
    }
    // Frete pela rota ainda sendo calculado: gravar agora levaria frete zero (ou o do endereço anterior).
    if (!semFrete && freteACaminho.current) {
      const espera = 'O frete pela rota ainda está sendo calculado. Aguarde alguns segundos e tente de novo.'
      mostrarAviso(espera, true)
      throw new ErroValidacaoOrcamento(espera)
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

  /** Lista de orçamentos, na aba "Aguardando recebimento", com o aviso do pedido fechado. */
  function irParaAguardandoRecebimento(numero?: string | number | null) {
    roteador.push(`/orcamentos?visao=aguardando${numero ? `&fechado=${encodeURIComponent(String(numero))}` : ''}`)
  }

  function fecharModalFinalizado() {
    setModalFinalizadoAberto(false)
    irParaAguardandoRecebimento(orcamento.numero)
  }

  /** Abre o recebimento do vendedor (Pix/TEF) nesta tela; antes grava o que estiver em edição. */
  function receberAqui() {
    setModalFinalizadoAberto(false)
    void executarComOcupado(async () => {
      const id = await garantirGravado('receber')
      if (id) setReceberAberto(true)
    }, 'Não foi possível abrir o recebimento.')
  }

  /** Pagamento recebido: recarrega o orçamento (agora convertido em pedido pago). */
  async function recarregarDepoisDeReceber() {
    if (!idGravado) return
    try {
      const { data } = await clienteHttp.get<{ orcamento: OrcamentoApi }>(`/orcamentos/${idGravado}`)
      aplicarGravado(data.orcamento)
    } catch {
      /* o aviso do recebimento já está na tela; o orçamento atualiza ao reabrir */
    }
  }
  recarregarQuandoPixSumir.current = () => void recarregarDepoisDeReceber()

  /**
   * Fecha o pedido com o combinado do pagamento. O orçamento foi gravado ao abrir o popup, que mostra
   * o que está salvo: aqui não grava de novo. Devolve o erro para o popup mostrar ('' = fechou ou
   * passou para a janela de liberação). Com `liberacao`, falhas voltam para a janela de liberação.
   */
  async function finalizar(id: string, combinado: CombinadoPagamento, liberacao?: LiberacaoDesconto): Promise<string> {
    combinadoPendente.current = { id, combinado }
    setOcupado(true)
    try {
      const { data } = await clienteHttp.post<{ orcamento: OrcamentoApi }>(
        `/orcamentos/${id}/finalizar`,
        { combinado, ...(liberacao ? { liberacao } : {}) }
      )
      setFecharPedidoId(null)
      setLiberacaoFinalizar(null)
      aplicarGravado(data.orcamento)
      setAviso('')
      setAvisoErro(false)
      // Quem não recebe na tela do orçamento não tem mais o que fazer aqui: vai direto para a
      // lista, em "Aguardando recebimento". Quem recebe (Pix/TEF) escolhe no aviso.
      if (!podeReceberAqui) {
        irParaAguardandoRecebimento(data.orcamento.numero)
        return ''
      }
      if (!orcamentoId) {
        try {
          sessionStorage.setItem(CHAVE_MODAL_FINALIZADO, id)
        } catch {
          /* storage bloqueado */
        }
        roteador.replace(`/orcamentos/${id}`)
        return ''
      }
      setModalFinalizadoAberto(true)
      return ''
    } catch (erro) {
      if (liberacao) throw erro
      const acima = descontoAcimaDoLimite(erro)
      if (!acima) return extrairMensagemApi(erro, 'Não foi possível fechar o pedido.')
      setFecharPedidoId(null)
      setLiberacaoFinalizar(acima)
      return ''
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
    try {
      sessionStorage.setItem(CHAVE_ACAO_APOS_SALVAR, JSON.stringify({ id: gravado.id, acao }))
    } catch {
      /* storage bloqueado: abre o orçamento salvo e o usuário clica de novo */
    }
    roteador.replace(`/orcamentos/${gravado.id}`)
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

  const detalhesDoCliente = [
    clienteDoCadastro?.nomeFantasia ? `Fantasia: ${clienteDoCadastro.nomeFantasia}` : '',
    clienteDoCadastro ? documentoComRotulo(clienteDoCadastro) : orcamento.cnpj,
    clienteDoCadastro ? cidadeUf(clienteDoCadastro) : '',
  ]
    .filter(Boolean)
    .join(' · ')

  // ── Painel de resumo: a pagar, previsão dos boletos, pendências e alterações não salvas ──
  const aPagar = Math.round((resumo.total - creditoAplicado) * 100) / 100
  const boletosPrevistos = aceitaBoleto ? previaBoletos(aPagar, orcamento.prazosBoleto, hojeCivil) : null
  const pendencias = bloqueado
    ? []
    : pendenciasParaFechar({
        clienteNome: orcamento.clienteNome,
        qtdItens: itensPreenchidos.length,
        temCondicao: Boolean(orcamento.condicaoPagamentoId || orcamento.condicaoPagamento),
        faltaParametroBoleto: aceitaBoleto && !orcamento.parametroBoletoId,
        erroAgendamento,
        erroFrete,
        erroFobSemFrete,
        faltaObservacao: faltaObservacaoInterna(tipoQueObserva, observacoes),
        faltaEndereco: faltaEnderecoDeEntrega(tiposEntrega.includes('entregar'), endereco),
        erroProdutosRepetidos: erroProdutosRepetidos(orcamento.itens),
        quantidadesInvalidas: orcamento.itens.flatMap((item) => {
          const avisoQtd = avisoQuantidadeForaDoMultiplo(item)
          return avisoQtd ? [`${item.descricao || item.codigo}: ${avisoQtd}`] : []
        }),
        faltasEstoque,
        itensAcimaDoEstoque: itensPreenchidos
          .filter((item) => tipoEntregaDoItem(item, orcamento.prazoEntrega) !== 'por_encomenda' && situacaoEstoque(item.estoque, item.quantidade) === 'sem')
          .map((item) => item.descricao || item.codigo),
      })
  // O estoque conferido no servidor pode estar defasado (confere a cada minuto): quem decide é o servidor ao fechar.
  const bloqueiosDaTela = pendencias.filter((p) => p.bloqueia && !p.id.startsWith('estoque-'))
  const pendenciaDe = (...alvos: string[]) => pendencias.some((p) => alvos.includes(p.alvo))
  const alteracoesNaoSalvas = !bloqueado && !!idGravado && assinaturaSalva !== null && assinaturaSalva !== assinatura
  const temOQuePerder = !bloqueado && (alteracoesNaoSalvas || (!idGravado && (!!orcamento.clienteNome.trim() || orcamento.itens.length > 0)))
  const enderecoResumido = [
    [endereco.logradouro, endereco.numero].filter(Boolean).join(', '),
    endereco.bairro,
    [endereco.cidade, endereco.uf].filter(Boolean).join('/'),
  ]
    .filter(Boolean)
    .join(' · ')

  // Endereços do cadastro do cliente do orçamento: o principal (o da nota) e os de entrega.
  const opcoesEndereco = clienteDoCadastro ? enderecosDoCliente(clienteDoCadastro) : []
  const chaveEnderecoAtual = chaveDoEndereco(endereco)
  const opcaoEnderecoAtual = chaveEnderecoAtual ? opcoesEndereco.find((o) => chaveDoEndereco(o.endereco) === chaveEnderecoAtual) : undefined
  const seloEndereco = opcaoEnderecoAtual
    ? opcaoEnderecoAtual.principal
      ? 'Principal · vai na nota'
      : `Entrega · ${opcaoEnderecoAtual.nome}`
    : chaveEnderecoAtual && clienteDoCadastro
      ? 'Endereço novo · entra no cadastro do cliente quando o pedido for pago'
      : ''
  const calculoFrete = orcamento.calculoFrete
  const situacaoFrete = !enderecoResumido
    ? ''
    : calculoFrete && Math.abs(orcamento.valorFrete - calculoFrete.valorCalculado) < 0.005
      ? `Rota de ${calculoFrete.distanciaKm.toLocaleString('pt-BR')} km · frete de ${orcamento.valorFrete.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })} já no orçamento`
      : endereco.latitude != null && endereco.longitude != null
        ? orcamento.valorFrete > 0
          ? 'Frete digitado à mão, diferente do calculado pela rota (compare em “Ver no mapa”)'
          : 'Ponto marcado no mapa · frete pela rota ainda não aplicado (confira em “Ver no mapa”)'
        : 'Aguardando localizar o endereço no mapa (confira em “Ver no mapa” se demorar)'

  function escolherEnderecoDoCliente(opcao: OpcaoEnderecoCliente) {
    const digitos = opcao.endereco.cep.replace(/\D/g, '')
    cepConsultado.current = digitos.length === 8 ? digitos : null
    // Endereço novo no orçamento: sem o ponto do anterior (o mapa localiza ou usa o ponto guardado).
    setEndereco({ ...opcao.endereco })
    setMensagemCep('')
    setListaEnderecosAberta(false)
  }

  function digitarOutroEndereco() {
    cepConsultado.current = null
    setEndereco({ ...ENDERECO_ORCAMENTO_VAZIO })
    setMensagemCep('')
    setListaEnderecosAberta(false)
    setEnderecoAberto(true)
    window.setTimeout(() => document.getElementById('entrega-cep')?.focus(), 50)
  }

  /** Leva a tela até o campo (ou bloco) de uma pendência e põe o foco nele. */
  function irPara(alvo: string) {
    requestAnimationFrame(() => {
      // No bloco do cliente, o foco vai direto para a busca (quando ela está na tela).
      const campoCliente = () => document.getElementById('busca-cliente-orcamento') ?? document.getElementById('cliente-nome')
      let elemento = (alvo === 'bloco-cliente' ? campoCliente() : null) ?? document.getElementById(alvo)
      // Campo travado (busca de produto sem cliente): leva para o cliente, que é o que falta.
      if (elemento instanceof HTMLInputElement && elemento.disabled) elemento = campoCliente() ?? elemento
      if (!elemento) return
      elemento.scrollIntoView({ block: 'center', behavior: 'smooth' })
      elemento.focus({ preventScroll: true })
    })
  }

  function fecharPedido() {
    const primeira = bloqueiosDaTela[0]
    if (primeira) {
      setMostrarErroObservacao(true)
      setErroAgendamentoVisivel(true)
      mostrarAviso(primeira.texto, true)
      irPara(primeira.alvo)
      return
    }
    // Grava antes: o popup mostra o total e as formas do que está salvo.
    void executarComOcupado(async () => {
      const id = await garantirGravado('fechar')
      if (id) setFecharPedidoId(id)
    }, 'Não foi possível fechar o pedido.')
  }

  function sair() {
    if (temOQuePerder) setConfirmarSaida(true)
    else roteador.push('/orcamentos')
  }

  function removerSelecionados() {
    gravarItensComHierarquia((itens) => itens.filter((item) => !itensSelecionados.includes(item.id)))
    setItensSelecionados([])
  }

  // Aparece junto das ações (no resumo ou na barra do rodapé), que é onde a pessoa está olhando ao salvar.
  const avisoNaTela = aviso ? (
    <p
      id="orcamento-aviso"
      className={cn('rounded-md px-3 py-2 text-sm print:hidden', avisoErro ? 'bg-destructive/10 text-destructive' : 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400')}
      role={avisoErro ? 'alert' : 'status'}
    >
      {aviso}
    </p>
  ) : null

  // Regra: os produtos só entram depois de o cliente ser escolhido (ou digitado, no cliente sem cadastro).
  const faltaCliente = !bloqueado && !orcamento.clienteNome.trim()
  const fecharDesabilitado = ocupado || bloqueado || !podeGravar || !podeFecharPedido
  // Botão desligado pelo acesso: o motivo fica escrito embaixo dele.
  const motivoNaoFecha = bloqueado
    ? ''
    : !podeFecharPedido
      ? 'Seu cargo não permite fechar pedido (em Pessoas › Cargos, tela Orçamentos: “Criar” e “Fechar pedido”).'
      : !podeGravar
        ? 'Seu cargo não permite alterar orçamentos, e o pedido só fecha depois de o orçamento ser salvo.'
        : ''
  // Validade vencida: o servidor recusa fechar e receber; a tela avisa antes de a pessoa tentar.
  const venceuEm = orcamento.status === 'em_aberto' && idGravado && /^\d{4}-\d{2}-\d{2}/.test(orcamento.validade) && orcamento.validade.slice(0, 10) < hojeCivil ? orcamento.validade.slice(0, 10) : ''
  const classeBloco = 'scroll-mt-4 rounded-lg border border-border bg-card p-4 outline-none'
  const tituloBloco = 'text-base font-semibold'

  return (
    <div className="min-w-0 space-y-4">
      <div className="min-w-0">
        <TituloPagina
          caminho={
            idGravado
              ? `Vendas > Orçamentos > ${orcamento.numero || 'Orçamento'}`
              : 'Vendas > Orçamentos > Novo orçamento'
          }
        >
          Orçamento nº {orcamento.numero || '—'}
        </TituloPagina>
        <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-2">
          <Button type="button" variant="outline" size="sm" name="voltar-para-orcamentos" className="print:hidden" onClick={sair}>
            <ArrowLeft className="mr-1 size-4" />
            Orçamentos
          </Button>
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
          <p id="orcamento-datas" className="text-sm text-muted-foreground">
            Criado em {formatarDataCivil(orcamento.data)} · válido até {formatarDataCivil(orcamento.validade)}
          </p>
          {venceuEm ? (
            <p id="orcamento-vencido" role="alert" className="basis-full rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm font-medium text-destructive print:hidden">
              Orçamento vencido em {formatarDataCivil(venceuEm)}: não dá para fechar o pedido nem receber. Reabra-o em Vendas › Orçamentos (botão “Reabrir negociação”); a validade é renovada e os preços são conferidos de novo.
            </p>
          ) : null}
          {bloqueado ? null : (
            <p
              id="orcamento-situacao-salvo"
              role="status"
              className={cn('text-sm font-medium print:hidden', alteracoesNaoSalvas || !idGravado ? 'text-amber-700 dark:text-amber-400' : 'text-muted-foreground')}
            >
              {!idGravado ? 'Ainda não salvo' : alteracoesNaoSalvas ? 'Alterações não salvas' : 'Tudo salvo'}
            </p>
          )}
          <div className="ml-auto flex flex-wrap items-center gap-2 print:hidden">
            <Button type="button" variant="outline" size="sm" name="abrir-anexos-orcamento" onClick={() => setJanela('anexos')}>
              <Paperclip className="mr-1 size-4" />
              Anexos
            </Button>
            <Button type="button" variant="outline" size="sm" name="abrir-historico-orcamento" onClick={() => setJanela('historico')}>
              <History className="mr-1 size-4" />
              Histórico{orcamento.historico.length ? ` (${orcamento.historico.length})` : ''}
            </Button>
          </div>
        </div>
      </div>

      {faltasEstoque.length > 0 ? (
        <div id="orcamento-sem-estoque" role="alert" className="rounded-md border border-destructive/50 bg-destructive/5 p-3 text-sm print:hidden">
          <p className="font-semibold text-destructive">Sem estoque disponível para fechar este orçamento agora</p>
          <ul className="mt-1 list-disc pl-5">
            {faltasEstoque.map((f) => (
              <li key={f}>{f}</li>
            ))}
          </ul>
          <p className="mt-1 text-muted-foreground">
            Outro pedido ou pagamento em andamento reservou a mercadoria. Ajuste a quantidade, troque o item ou mude o tipo de entrega para encomenda.
          </p>
        </div>
      ) : null}

      {travaPix.pix && orcamento.status !== 'convertido' ? (
        <AvisoTravaDoPix pix={travaPix.pix} trava={travaPix.trava} aoMudar={() => void travaPix.conferir()} />
      ) : null}

      {linkCartao.link && orcamento.status !== 'convertido' ? (
        <AvisoLinkCartao link={linkCartao.link} trava={linkCartao.trava} aoMudar={() => void linkCartao.conferir()} />
      ) : null}

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_17rem] xl:items-start">
        <div className="min-w-0 space-y-4">
          {/* ── 1. Cliente ── */}
          <section id="bloco-cliente" tabIndex={-1} aria-labelledby="titulo-bloco-cliente" className={classeBloco}>
            <div className="mb-3 flex flex-wrap items-center gap-2">
              <h2 id="titulo-bloco-cliente" className={tituloBloco}>Cliente</h2>
              {pendenciaDe('bloco-cliente') ? <BadgeStatus variante="pendente">Falta escolher</BadgeStatus> : null}
              <div className="ml-auto flex flex-wrap items-center gap-2 print:hidden">
                {modoCliente === 'buscar' && parametrosVendas.permitirClienteSemCadastro ? (
                  <Button type="button" size="sm" variant="outline" name="cliente-sem-cadastro" disabled={bloqueado} onClick={() => trocarModoCliente('digitar')}>
                    Cliente sem cadastro
                  </Button>
                ) : null}
                {modoCliente === 'digitar' ? (
                  <Button type="button" size="sm" variant="outline" name="buscar-cliente-cadastrado" disabled={bloqueado} onClick={() => trocarModoCliente('buscar')}>
                    Buscar cliente cadastrado
                  </Button>
                ) : null}
              </div>
            </div>
            {!parametrosVendas.permitirClienteSemCadastro && modoCliente === 'digitar' && !bloqueado ? (
              <p role="alert" className="mb-2 text-sm text-destructive">{MENSAGEM_CLIENTE_SEM_CADASTRO}</p>
            ) : null}
            {modoCliente === 'digitar' && !bloqueado && erroVendaPessoaFisica(parametrosVendas, orcamento) ? (
              <p id="orcamento-cliente-pf-bloqueado" role="alert" className="mb-2 text-sm text-destructive">
                {MENSAGEM_VENDA_PF_BLOQUEADA}
              </p>
            ) : null}
            {modoCliente === 'buscar' ? (
              orcamento.clienteNome && !trocandoCliente ? (
                <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
                  <div id="orcamento-cliente-escolhido" className="min-w-0 flex-1 basis-72">
                    <p className="flex flex-wrap items-center gap-2">
                      <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-xs font-medium tabular-nums text-muted-foreground" title="Código do cliente">
                        {clienteDoCadastro?.codigo ? `Cód. ${clienteDoCadastro.codigo}` : 'Sem código'}
                      </span>
                      <span className="min-w-0 break-words text-base font-semibold">{orcamento.clienteNome}</span>
                    </p>
                    {detalhesDoCliente || orcamento.telefone ? (
                      <p id="orcamento-cliente-detalhes" className="mt-1 text-xs text-muted-foreground">
                        {[detalhesDoCliente, orcamento.telefone].filter(Boolean).join(' · ')}
                      </p>
                    ) : null}
                  </div>
                  {documentoClienteCredito ? (
                    <div id="orcamento-cliente-credito" className="text-sm">
                      <p className="text-xs text-muted-foreground">Crédito do cliente</p>
                      <p className="font-semibold tabular-nums">{saldoCredito > 0 ? `${formatarMoeda(saldoCredito)} disponível` : 'Sem crédito'}</p>
                    </div>
                  ) : null}
                  <div id="orcamento-cliente-ultimo-pedido" className="text-sm">
                    <p className="text-xs text-muted-foreground">Último pedido</p>
                    {ultimoPedido ? (
                      <p>
                        <span className="font-semibold tabular-nums">{formatarMoeda(ultimoPedido.total)}</span>{' '}
                        <span className="text-muted-foreground">
                          em {formatarDataCivil(ultimoPedido.data)} · nº {ultimoPedido.numero}
                        </span>
                      </p>
                    ) : (
                      <p className="text-muted-foreground">Nenhum pedido ainda</p>
                    )}
                  </div>
                  <div className="flex flex-wrap gap-2 print:hidden">
                    <Button
                      type="button"
                      id="trocar-cliente-orcamento"
                      name="trocar-cliente"
                      variant="outline"
                      size="sm"
                      disabled={bloqueado}
                      onClick={() => {
                        setClienteRecusado(null)
                        setTrocandoCliente(true)
                      }}
                    >
                      Trocar cliente
                    </Button>
                  </div>
                </div>
              ) : (
                <div className="space-y-1.5">
                  <BuscaCliente
                    id="busca-cliente-orcamento"
                    name="busca-cliente"
                    clientes={clientes}
                    consultados={clientesConsultados}
                    erro={erroClientes}
                    desabilitado={bloqueado}
                    focoAoMontar={trocandoCliente}
                    hrefCadastro="/clientes"
                    aoAbrir={() => {
                      notificarAberturaDropdownCatalogo(instanciaCliente)
                      atualizarClientes()
                    }}
                    aoEscolher={escolherCliente}
                    avisos={(cliente) => [
                      ...(!clienteLiberadoParaVenda(cliente.statusAprovacao) ? [`Não aprovado: ${rotuloStatusAprovacao(cliente.statusAprovacao)}`] : []),
                      ...(cliente.ativo === false ? ['Inativo no cadastro'] : []),
                      ...(!parametrosVendas.permitirVendaPessoaFisica && ehPessoaFisica(cliente) ? ['Pessoa física: venda não permitida'] : []),
                    ]}
                  />
                  {clienteRecusado && (
                    <p id="orcamento-cliente-nao-aprovado" role="alert" className="text-sm font-medium text-destructive">
                      {clienteRecusado.motivo} ({clienteRecusado.nome})
                    </p>
                  )}
                  {trocandoCliente && orcamento.clienteNome ? (
                    <Button type="button" name="manter-cliente" variant="ghost" size="sm" onClick={() => setTrocandoCliente(false)}>
                      Manter {orcamento.clienteNome}
                    </Button>
                  ) : null}
                </div>
              )
            ) : (
              <div className="max-w-xl">
                <InputPadrao
                  rotulo="Cliente"
                  name="cliente-nome"
                  value={orcamento.clienteNome}
                  disabled={bloqueado}
                  onChange={(evento) => atualizar('clienteNome', evento.target.value)}
                />
              </div>
            )}
          </section>

          {/* ── 2. Itens ── */}
          <section id="bloco-itens" tabIndex={-1} aria-labelledby="titulo-bloco-itens" className={classeBloco}>
            <div className="mb-3 flex flex-wrap items-center gap-2">
              <h2 id="titulo-bloco-itens" className={tituloBloco}>Itens</h2>
              <p id="orcamento-contagem-itens" className="text-sm text-muted-foreground">
                {resumo.qtdItens} {resumo.qtdItens === 1 ? 'item' : 'itens'} · quantidade total {formatarQuantidade(resumo.qtdTotal)}
              </p>
              {pendenciaDe('bloco-itens', 'busca-produto-orcamento') ? <BadgeStatus variante="pendente">Tem pendência</BadgeStatus> : null}
              {/* No celular os botões formam uma grade de 2 colunas, todos da mesma largura. */}
              <div className="ml-auto flex flex-wrap items-center gap-2 max-sm:ml-0 max-sm:grid max-sm:w-full max-sm:grid-cols-2 max-sm:[&_button]:min-h-10 max-sm:[&_button]:justify-start max-sm:[&_button]:px-2 print:hidden">
                <Button type="button" name="importar-pedido-ia" variant="outline" size="sm" title="Importar pedido com IA" onClick={() => setModalIaAberto(true)} disabled={ocupado || bloqueado || faltaCliente}>
                  <Sparkles className="mr-1 size-4" />
                  Importar com IA
                </Button>
                <Button type="button" name="copiar-pedido-anterior" variant="outline" size="sm" title="Trazer os itens de um pedido de venda já feito" onClick={() => setModalCopiarAberto(true)} disabled={ocupado || bloqueado || !podeEditar || faltaCliente}>
                  <Copy className="mr-1 size-4" />
                  Copiar um pedido
                </Button>
                <Button type="button" name="aplicar-descontos" variant="outline" size="sm" title="Aplicar descontos" onClick={() => setModalDescontoAberto(true)} disabled={ocupado || bloqueado || !podeEditar}>
                  <Percent className="mr-1 size-4" />
                  Desconto
                </Button>
                <Button type="button" name="tipo-entrega-itens" variant="outline" size="sm" title="Escolher o tipo de entrega de cada item" onClick={() => setModalEntregaAberto(true)} disabled={bloqueado || itensPreenchidos.length === 0}>
                  <Truck className="mr-1 size-4" />
                  Entrega por item
                </Button>
                <Button type="button" name="limpar-itens" variant="outline" size="sm" onClick={limparItens} disabled={bloqueado || orcamento.itens.length === 0}>
                  <Eraser className="mr-1 size-4" />
                  Limpar itens
                </Button>
              </div>
            </div>

            {faltaCliente ? (
              <div id="itens-aguardando-cliente" role="status" className="mb-3 flex flex-wrap items-center gap-3 rounded-md border border-amber-500/50 bg-amber-500/10 px-3 py-2 text-sm print:hidden">
                <p className="min-w-0 flex-1 basis-64">{MENSAGEM_CLIENTE_ANTES_DOS_ITENS}</p>
                <Button type="button" variant="outline" size="sm" name="ir-para-cliente" onClick={() => irPara('bloco-cliente')}>
                  Escolher o cliente
                </Button>
              </div>
            ) : null}
            <div className="print:hidden">
              {/* A busca ocupa a linha toda: o produto entra com Enter ou com um clique na lista. */}
              {/* Não desliga enquanto um item entra (ocupado): o foco fica no campo para o próximo produto. */}
              <BuscaProdutoOrcamento
                ref={buscaProdutoRef}
                id="busca-produto-orcamento"
                desabilitado={bloqueado || faltaCliente}
                idsNoOrcamento={idsProdutosNoOrcamento}
                aoAdicionar={(produto) => adicionarProduto(produto.id)}
              />
            </div>

            {/* Dica de teclado: não aparece no celular. */}
            <p id="dica-setas-quantidade" className="mt-2 text-xs text-muted-foreground max-sm:hidden print:hidden">
              F2 volta para a busca de produto. Na quantidade, as setas ↑ e ↓ passam para o item de cima ou de baixo.
            </p>

            {orcamento.itens.length === 0 ? (
              <p id="orcamento-sem-itens" className="mt-3 rounded-md border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
                {faltaCliente ? 'Nenhum item ainda. Escolha o cliente para liberar a busca de produto.' : 'Nenhum item ainda. Busque um produto acima e aperte Enter para incluir.'}
              </p>
            ) : (
              <div className="mt-2 min-w-0 overflow-x-auto">
                {/* No celular cada item vira um cartão (sem rolagem lateral); a partir de 640px é a tabela. */}
                <table data-sem-cartoes className="w-full text-sm max-sm:block sm:min-w-[720px]">
                  <caption className="sr-only">Itens do orçamento</caption>
                  <thead className="max-sm:block">
                    {/* No celular o cabeçalho mostra só o "Selecionar todos". */}
                    <tr className="border-b text-left text-xs text-muted-foreground max-sm:block max-sm:border-b-0 max-sm:[&>th:not(:first-child)]:hidden">
                      <th className="w-8 px-2 py-2 font-medium max-sm:flex max-sm:w-full max-sm:items-center max-sm:gap-2">
                        <Checkbox
                          checked={todosItensSelecionados ? true : algunsItensSelecionados ? 'indeterminate' : false}
                          onCheckedChange={(marcado) => setItensSelecionados(marcado === true ? idsItens : [])}
                          aria-label="Selecionar todos os itens"
                          id="selecionar-todos-itens"
                          className="max-sm:size-5"
                        />
                        <label htmlFor="selecionar-todos-itens" className="flex-1 py-1 text-sm sm:hidden">Selecionar todos</label>
                      </th>
                      <th className="px-2 py-2 font-medium">Produto</th>
                      <th className="px-2 py-2 font-medium">Estoque</th>
                      <th className="px-2 py-2 font-medium">Quantidade</th>
                      <th className="whitespace-nowrap px-2 py-2 text-right font-medium">Preço unit.</th>
                      <th className="px-2 py-2 text-right font-medium">Total</th>
                      <th className="px-2 py-2 font-medium print:hidden">
                        <span className="sr-only">Ações</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody className="max-sm:block max-sm:space-y-2">
                    {orcamento.itens.map((item, indice) => {
                      const naCondicao = itemNaCondicao(item, orcamento.ajusteCondicaoPercentual)
                      const tipoDoItem = tipoEntregaDoItem(item, orcamento.prazoEntrega)
                      const situacao = situacaoEstoque(item.estoque, item.quantidade)
                      const unidade = item.unidade.toLowerCase()
                      const marcado = itensSelecionados.includes(item.id)
                      return (
                        <tr
                          key={item.id}
                          className={cn(
                            'border-b border-border/70 align-middle max-sm:flex max-sm:flex-wrap max-sm:items-center max-sm:gap-x-2 max-sm:gap-y-2 max-sm:rounded-md max-sm:border max-sm:p-2 max-sm:[&>td]:p-0',
                            marcado && 'bg-primary/5'
                          )}
                        >
                          <td className="px-2 py-2 max-sm:order-1">
                            <Checkbox
                              checked={marcado}
                              onCheckedChange={(valor) =>
                                setItensSelecionados((atual) => (valor === true ? [...new Set([...atual, item.id])] : atual.filter((id) => id !== item.id)))
                              }
                              aria-label={`Selecionar ${item.descricao}`}
                              className="max-sm:size-5"
                            />
                          </td>
                          <td className="px-2 py-2 max-sm:order-2 max-sm:min-w-0 max-sm:flex-1">
                            <div className="flex items-center gap-3">
                              {item.produtoId || item.miniatura ? (
                                <button
                                  type="button"
                                  className="flex size-11 shrink-0 items-center justify-center overflow-hidden rounded border border-border bg-muted text-muted-foreground hover:border-primary print:hidden"
                                  aria-label={`Ver foto de ${item.descricao}`}
                                  title="Ver foto do produto"
                                  onClick={() => setFotoAberta({ produtoId: item.produtoId || null, descricao: item.descricao, miniatura: item.miniatura || null })}
                                >
                                  {item.miniatura ? <img src={item.miniatura} alt="" className="size-full object-cover" /> : <ImageIcon className="size-4" aria-hidden />}
                                </button>
                              ) : null}
                              <div className="min-w-0">
                                <p className="font-medium">{item.descricao}</p>
                                <p className="text-xs text-muted-foreground">
                                  {item.codigo ? `SKU ${item.codigo}` : 'Sem SKU'}
                                  {item.marca ? ` · ${item.marca}` : ''}
                                </p>
                                <div className="mt-1 flex flex-wrap items-center gap-2">
                                  {/* Só aparece no item que sai de um jeito diferente do padrão do orçamento. */}
                                  {tipoDoItem !== orcamento.prazoEntrega ? (
                                    <span className="rounded border border-primary/40 bg-primary/10 px-1.5 py-0.5 text-xs font-medium">
                                      Entrega: {rotuloTipoEntrega(tipoDoItem)}
                                    </span>
                                  ) : null}
                                  <button
                                    type="button"
                                    name="ultimos-precos"
                                    className="text-xs font-medium text-primary underline-offset-2 hover:underline print:hidden"
                                    aria-label={`Últimos preços de ${item.descricao} para este cliente`}
                                    onClick={() =>
                                      setUltimosPrecosDe({
                                        produtoId: item.produtoId ?? null,
                                        codigo: item.codigo,
                                        descricao: item.descricao,
                                        precoAtual: valorLiquidoUnitario(naCondicao),
                                      })
                                    }
                                  >
                                    Últimos preços
                                  </button>
                                </div>
                              </div>
                            </div>
                          </td>
                          <td className="px-2 py-2 max-sm:order-4 max-sm:basis-full">
                            {/* Ponto colorido + estoque atual; a explicação da cor fica no title e para leitores de tela. */}
                            <span className="flex items-center gap-2 whitespace-nowrap" title={rotuloSituacaoEstoque(situacao, item.estoque, item.quantidade)}>
                              <span className="text-xs text-muted-foreground sm:hidden" aria-hidden>Estoque:</span>
                              <span className={cn('size-3 shrink-0 rounded-full', classePontoEstoque(situacao))} aria-hidden />
                              <span className="tabular-nums" aria-hidden>
                                {item.estoque != null ? `${formatarEstoque(item.estoque)} ${unidade}` : '—'}
                              </span>
                              <span className="sr-only">{rotuloSituacaoEstoque(situacao, item.estoque, item.quantidade)}</span>
                            </span>
                          </td>
                          {/* Largura fixa: o número digitado não empurra as outras colunas. */}
                          <td className="w-32 px-2 py-2 max-sm:order-5 max-sm:w-auto">
                            <p className="mb-0.5 text-xs text-muted-foreground sm:hidden" aria-hidden>Quantidade</p>
                            <div className="flex w-28 items-center gap-1">
                              <CampoDecimal
                                id={`quantidade-linha-${indice + 1}`}
                                name={`quantidade-linha-${indice + 1}`}
                                aria-label={`Quantidade da linha ${indice + 1}`}
                                aria-describedby="dica-setas-quantidade"
                                onFocus={(evento) => evento.currentTarget.select()}
                                onKeyDown={(evento) => {
                                  // ↑ ↓ vão para a quantidade do item de cima/baixo (como numa planilha).
                                  if (evento.key !== 'ArrowDown' && evento.key !== 'ArrowUp') return
                                  const destino = document.getElementById(`quantidade-linha-${indice + 1 + (evento.key === 'ArrowDown' ? 1 : -1)}`)
                                  if (!(destino instanceof HTMLInputElement)) return
                                  evento.preventDefault()
                                  destino.focus()
                                }}
                                className={cn(classesCampoCompacto, 'w-20 min-w-0 shrink-0 text-right tabular-nums', avisoQuantidadeForaDoMultiplo(item) && 'border-destructive')}
                                valor={item.quantidade}
                                disabled={bloqueado}
                                aoMudar={(quantidade) => atualizarItem(item.id, { quantidade: quantidade ?? 0 })}
                              />
                              <span className="min-w-0 truncate text-xs text-muted-foreground">{unidade}</span>
                            </div>
                            {avisoQuantidadeForaDoMultiplo(item) ? <p className="mt-1 w-28 text-xs text-destructive">{avisoQuantidadeForaDoMultiplo(item)}</p> : null}
                          </td>
                          <td className="whitespace-nowrap px-2 py-2 text-right tabular-nums max-sm:order-6 max-sm:ml-auto">
                            <p className="mb-0.5 text-xs text-muted-foreground sm:hidden" aria-hidden>Preço unit.</p>
                            {/* O preço que vale (com desconto); o cheio aparece riscado se houver desconto. */}
                            <p>{formatarMoeda(valorLiquidoUnitario(naCondicao))}</p>
                            {item.percentualDesconto ? (
                              <p className="text-xs text-muted-foreground">
                                <s>{formatarMoeda(naCondicao.precoUnitario)}</s> −{item.percentualDesconto.toLocaleString('pt-BR')}%
                              </p>
                            ) : null}
                          </td>
                          <td className="whitespace-nowrap px-2 py-2 text-right tabular-nums max-sm:order-7 max-sm:min-w-20">
                            <p className="mb-0.5 text-xs text-muted-foreground sm:hidden" aria-hidden>Total</p>
                            <p className="font-semibold">{formatarMoeda(totalLinha(naCondicao))}</p>
                            {item.valorSt ? <p className="text-xs text-muted-foreground">+ ST {formatarMoeda(item.valorSt)}</p> : null}
                          </td>
                          <td className="px-2 py-2 text-right max-sm:order-3 print:hidden">
                            <Button
                              type="button"
                              variant="outline"
                              name="remover-item"
                              className="size-10 p-0"
                              disabled={bloqueado}
                              title="Remover item"
                              aria-label={`Remover ${item.descricao}`}
                              onClick={() => removerLinha(item.id)}
                            >
                              <Trash2 className="size-4" aria-hidden />
                            </Button>
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            )}

            {itensSelecionados.length > 0 ? (
              <div id="barra-itens-marcados" className="mt-3 flex flex-wrap items-center gap-2 rounded-md border border-primary/40 bg-primary/5 p-2 text-sm print:hidden">
                <p className="font-medium" role="status">
                  {itensSelecionados.length} {itensSelecionados.length === 1 ? 'item marcado' : 'itens marcados'}:
                </p>
                <Button type="button" size="sm" variant="outline" name="desconto-nos-marcados" disabled={ocupado || bloqueado || !podeEditar} onClick={() => setModalDescontoAberto(true)}>
                  Aplicar desconto
                </Button>
                <Button type="button" size="sm" variant="outline" name="entrega-dos-marcados" disabled={bloqueado} onClick={() => setModalEntregaAberto(true)}>
                  Mudar tipo de entrega
                </Button>
                <Button type="button" size="sm" variant="outline" name="remover-marcados" disabled={bloqueado} onClick={removerSelecionados}>
                  Remover
                </Button>
                <Button type="button" size="sm" variant="ghost" name="desmarcar-itens" className="ml-auto" onClick={() => setItensSelecionados([])}>
                  Desmarcar
                </Button>
              </div>
            ) : null}

            {temVariosTipos ? (
              <section aria-labelledby="titulo-resumo-entrega" className="mt-3 rounded-md border p-3 text-sm">
                <h3 id="titulo-resumo-entrega" className="mb-1 font-medium">Resumo por tipo de entrega</h3>
                <ul className="flex flex-wrap gap-x-6 gap-y-1">
                  {gruposEntrega.map((g) => (
                    <li key={g.tipo}>
                      {g.rotulo}: <strong className="tabular-nums">{g.qtdItens} {g.qtdItens === 1 ? 'item' : 'itens'}</strong> — <span className="tabular-nums">{formatarMoeda(g.total)}</span>
                    </li>
                  ))}
                </ul>
                <p className="mt-1 text-xs text-muted-foreground">Um pagamento só. Cada tipo de entrega sai com a sua nota fiscal.</p>
              </section>
            ) : null}
          </section>

          {/* ── 3. Entrega ── */}
          <section id="bloco-entrega" tabIndex={-1} aria-labelledby="titulo-bloco-entrega" className={cn(classeBloco, 'print:hidden')}>
            <div className="mb-3 flex flex-wrap items-center gap-2">
              <h2 id="titulo-bloco-entrega" className={tituloBloco}>Entrega</h2>
              {pendenciaDe('data-entrega', 'orcamento-frete') ? <BadgeStatus variante="pendente">Falta preencher</BadgeStatus> : null}
            </div>
            {/* Grade de 12 colunas: os campos de baixo ficam sob os de cima, todos com a mesma altura. */}
            <div className="grid grid-cols-1 items-start gap-x-4 gap-y-3 sm:grid-cols-2 lg:grid-cols-12">
              <div className="min-w-0 space-y-1.5 sm:col-span-2 lg:col-span-6">
                <p id="rotulo-tipo-entrega" className="text-sm font-semibold leading-none text-foreground">Tipo de entrega</p>
                {/* No celular: grade 2 × 2, com a borda do grupo servindo de divisória. */}
                <div className="flex flex-wrap overflow-hidden rounded-md border border-input max-sm:grid max-sm:grid-cols-2 max-sm:gap-px max-sm:bg-input max-sm:[&>button]:border-r-0" role="radiogroup" aria-labelledby="rotulo-tipo-entrega">
                  {opcoesTipoEntrega.map((opcao) => {
                    const escolhido = orcamento.prazoEntrega === opcao.value
                    return (
                      <button
                        key={opcao.value}
                        type="button"
                        role="radio"
                        name="tipo-entrega"
                        value={opcao.value}
                        aria-checked={escolhido}
                        disabled={bloqueado}
                        className={cn(
                          // 2px a menos: a borda do grupo completa os 40px dos outros campos.
                          'h-[calc(2.5rem-2px)] flex-auto whitespace-nowrap border-r border-input px-3 text-sm font-medium last:border-r-0 disabled:cursor-not-allowed disabled:opacity-60',
                          escolhido ? 'bg-primary text-primary-foreground' : 'bg-background hover:bg-muted'
                        )}
                        onClick={() => escolherPadraoDeEntrega(opcao.value)}
                      >
                        {opcao.label}
                      </button>
                    )
                  })}
                </div>
              </div>
              {tipoQueAgenda ? (
                <>
                  <div className="min-w-0 lg:col-span-3">
                    <InputPadrao
                      className="h-10"
                      rotulo={`Data (até ${rotuloAgendamento(dataLimiteEntrega, null)})`}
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
                  </div>
                  <div className="min-w-0 lg:col-span-3">
                    <SelectPadrao
                      className="h-10"
                      rotulo="Período da entrega"
                      id="periodo-entrega"
                      obrigatorio
                      valor={orcamento.periodoEntrega ?? ''}
                      aoMudar={(valor) => atualizar('periodoEntrega', valor)}
                      opcoes={OPCOES_PERIODO_ENTREGA}
                      placeholder="Manhã ou tarde"
                      disabled={bloqueado}
                    />
                  </div>
                </>
              ) : null}
              {semFrete ? null : (
                <>
                  <div className="min-w-0 lg:col-span-6">
                    <SelectPadrao
                      className="h-10"
                      rotulo="Frete"
                      valor={orcamento.frete}
                      aoMudar={(valor) => atualizar('frete', valor)}
                      id="orcamento-frete"
                      opcoes={opcoesFrete}
                      disabled={bloqueado}
                      mensagemDeErro={!bloqueado && erroFrete ? erroFrete : undefined}
                    />
                  </div>
                  <div className="min-w-0 space-y-1.5 lg:col-span-3">
                    <Label htmlFor="orcamento-valor-frete">Valor do frete</Label>
                    <CampoDecimal
                      id="orcamento-valor-frete"
                      name="valor-frete"
                      className={cn(classesCampoCompacto, 'h-10 w-full text-right')}
                      disabled={bloqueado}
                      valor={orcamento.valorFrete}
                      aoMudar={(v) => atualizar('valorFrete', v ?? 0)}
                      aria-invalid={!bloqueado && erroFobSemFrete ? true : undefined}
                      aria-describedby={!bloqueado && erroFobSemFrete ? 'erro-valor-frete' : undefined}
                    />
                    {!bloqueado && erroFobSemFrete ? (
                      <p id="erro-valor-frete" role="alert" className="text-xs text-destructive">
                        Frete FOB: preencha o valor para fechar o pedido.
                      </p>
                    ) : null}
                  </div>
                </>
              )}
            </div>
            {semEndereco ? (
              <p className="mt-3 text-sm text-muted-foreground">Neste tipo de entrega o cliente leva a mercadoria: não há endereço nem frete.</p>
            ) : (
              <div className="mt-3 space-y-3">
                <div className="flex flex-wrap items-center gap-2 rounded-md border border-border bg-muted/30 px-3 py-2">
                  <div className="min-w-0 flex-1 max-sm:basis-full">
                    <p className="text-xs text-muted-foreground">
                      Endereço de entrega
                      {seloEndereco ? (
                        <span id="orcamento-endereco-selo" className="ml-2 rounded bg-muted px-1.5 py-0.5 text-xs font-medium text-foreground">
                          {seloEndereco}
                        </span>
                      ) : null}
                    </p>
                    <p id="orcamento-endereco-resumo" className="break-words text-sm font-medium">
                      {enderecoResumido || 'Não informado'}
                    </p>
                    {situacaoFrete ? (
                      <p id="orcamento-endereco-frete" className="text-xs text-muted-foreground">
                        {situacaoFrete}
                      </p>
                    ) : null}
                  </div>
                  {opcoesEndereco.length > 0 && !bloqueado ? (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      name="trocar-endereco-entrega"
                      className="max-sm:flex-1"
                      aria-expanded={listaEnderecosAberta}
                      aria-controls="lista-enderecos-cliente"
                      onClick={() => setListaEnderecosAberta((aberta) => !aberta)}
                    >
                      {listaEnderecosAberta ? 'Fechar lista' : 'Trocar endereço'}
                    </Button>
                  ) : null}
                  <Button type="button" variant="outline" size="sm" name="alterar-endereco-entrega" className="max-sm:flex-1" aria-expanded={enderecoAberto} onClick={() => setEnderecoAberto((aberto) => !aberto)}>
                    {enderecoAberto ? 'Recolher mapa' : enderecoResumido ? 'Ver no mapa' : 'Informar endereço'}
                  </Button>
                </div>
                {listaEnderecosAberta && opcoesEndereco.length > 0 && !bloqueado ? (
                  <div id="lista-enderecos-cliente" role="radiogroup" aria-label="Endereços do cliente" className="space-y-1 rounded-md border border-border p-1">
                    {opcoesEndereco.map((opcao) => {
                      const escolhido = opcao === opcaoEnderecoAtual
                      return (
                        <button
                          key={opcao.chave}
                          type="button"
                          role="radio"
                          aria-checked={escolhido}
                          name={`endereco-cliente-${opcao.chave}`}
                          onClick={() => escolherEnderecoDoCliente(opcao)}
                          className={cn(
                            'flex min-h-10 w-full flex-wrap items-center gap-x-3 gap-y-1 rounded px-2 py-2 text-left text-sm hover:bg-accent',
                            escolhido && 'bg-accent font-medium'
                          )}
                        >
                          <span className="rounded bg-muted px-1.5 py-0.5 text-xs font-medium">{opcao.principal ? 'Principal · vai na nota' : opcao.nome}</span>
                          <span className="min-w-0 flex-1 break-words max-sm:basis-full">{opcao.linha}</span>
                          <span className={cn('text-xs', opcao.temPonto ? 'text-emerald-700' : 'text-muted-foreground')}>
                            {opcao.temPonto ? 'Ponto guardado no mapa' : 'Sem ponto no mapa'}
                          </span>
                          {escolhido ? <span className="text-xs">Escolhido</span> : null}
                        </button>
                      )
                    })}
                    <button
                      type="button"
                      role="radio"
                      aria-checked={!opcaoEnderecoAtual && !!enderecoResumido}
                      name="endereco-cliente-outro"
                      onClick={digitarOutroEndereco}
                      className="flex min-h-10 w-full items-center gap-x-3 gap-y-1 rounded px-2 py-2 text-left text-sm hover:bg-accent max-sm:flex-wrap"
                    >
                      <span className="rounded bg-muted px-1.5 py-0.5 text-xs font-medium">Outro endereço</span>
                      <span className="min-w-0 flex-1 max-sm:basis-full">Digitar um endereço novo (entra no cadastro do cliente quando o pedido for pago)</span>
                    </button>
                  </div>
                ) : null}
                {/* O mapa fica montado mesmo recolhido: é ele que localiza o endereço e calcula o frete sozinho. */}
                <div className={cn('space-y-3', !enderecoAberto && 'hidden')}>
                  <div className="space-y-3">
                    {opcoesEndereco.length === 0 ? (
                      <Button type="button" variant="outline" size="sm" name="usar-endereco-do-cadastro" disabled={bloqueado} onClick={usarEnderecoDoCadastro}>
                        Usar endereço do cadastro
                      </Button>
                    ) : null}
                    <div className="grid grid-cols-2 gap-3 max-sm:[&>*:first-child]:col-span-2 lg:grid-cols-3">
                      <InputPadrao
                        rotulo="CEP"
                        id="entrega-cep"
                        name="entrega-cep"
                        disabled={bloqueado}
                        value={endereco.cep}
                        mensagemDeErro={mensagemCep || undefined}
                        onChange={(evento) => setEndereco((atual) => ({ ...atual, cep: mascaraCep(evento.target.value) }))}
                      />
                      <div className="col-span-2">
                        <InputPadrao
                          rotulo="Logradouro"
                          name="entrega-logradouro"
                          disabled={bloqueado}
                          value={endereco.logradouro}
                          onChange={(evento) => setEndereco((atual) => ({ ...atual, logradouro: evento.target.value }))}
                        />
                      </div>
                      <InputPadrao
                        rotulo="Número"
                        name="entrega-numero"
                        disabled={bloqueado}
                        value={endereco.numero}
                        onChange={(evento) => setEndereco((atual) => ({ ...atual, numero: evento.target.value }))}
                      />
                      <InputPadrao
                        rotulo="Bairro"
                        name="entrega-bairro"
                        disabled={bloqueado}
                        value={endereco.bairro}
                        onChange={(evento) => setEndereco((atual) => ({ ...atual, bairro: evento.target.value }))}
                      />
                      <InputPadrao
                        rotulo="Cidade"
                        name="entrega-cidade"
                        disabled={bloqueado}
                        value={endereco.cidade}
                        onChange={(evento) => setEndereco((atual) => ({ ...atual, cidade: evento.target.value }))}
                      />
                      <InputPadrao
                        rotulo="UF"
                        name="entrega-uf"
                        disabled={bloqueado}
                        value={endereco.uf}
                        onChange={(evento) => setEndereco((atual) => ({ ...atual, uf: evento.target.value }))}
                      />
                    </div>
                    <EntregaMapaOrcamento
                      // Só o que vai no veículo: item "No ato" ou "A retirar" o cliente leva, não pesa no frete.
                      itens={orcamento.itens.filter((item) => !entregaSemFrete(tipoEntregaDoItem(item, orcamento.prazoEntrega)))}
                      endereco={endereco}
                      aoMudarEndereco={setEndereco}
                      calculo={orcamento.calculoFrete}
                      aoMudarCalculo={(c) =>
                        setOrcamento((atual) =>
                          // Cálculo desfeito (endereço ou ponto mudou): o frete que veio dele sai junto, até a rota nova.
                          !c && atual.calculoFrete && Math.abs(atual.valorFrete - atual.calculoFrete.valorCalculado) < 0.005
                            ? { ...atual, calculoFrete: c, valorFrete: 0 }
                            : { ...atual, calculoFrete: c }
                        )
                      }
                      aoPrecisarDeAtencao={() => setEnderecoAberto(true)}
                      aoMudarFreteACaminho={(aCaminho) => {
                        freteACaminho.current = aCaminho
                      }}
                      valorFreteAtual={orcamento.valorFrete}
                      clienteDocumento={orcamento.clienteCodigo || orcamento.cnpj}
                      aoUsarValorFrete={(valor) => {
                        atualizar('valorFrete', valor)
                        // Erro na tela (ex.: falta a data da entrega) não é trocado pelo aviso do frete.
                        if (!avisoErro) mostrarAviso(`Frete de ${valor.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })} aplicado ao orçamento.`)
                      }}
                      bloqueado={bloqueado}
                    />
                  </div>
                </div>
              </div>
            )}
          </section>

          {/* ── 4. Observações ── */}
          <section id="bloco-observacoes" tabIndex={-1} aria-labelledby="titulo-bloco-observacoes" className={cn(classeBloco, 'print:hidden')}>
            <div className="mb-3 flex flex-wrap items-center gap-2">
              <h2 id="titulo-bloco-observacoes" className={tituloBloco}>Observações</h2>
              {pendenciaDe('observacao-interna') ? <BadgeStatus variante="pendente">Falta a observação interna</BadgeStatus> : null}
            </div>
            <div className="grid gap-3 lg:grid-cols-3">
              <div className="space-y-1">
                <TextareaPadrao
                  rotulo="Mensagem para o cliente"
                  name="mensagem-cliente"
                  disabled={bloqueado}
                  maxLength={LIMITE_MENSAGEM}
                  value={orcamento.mensagem}
                  onChange={(evento) => atualizar('mensagem', evento.target.value)}
                />
                <p className="flex justify-between gap-2 text-xs text-muted-foreground">
                  <span>Sai no orçamento enviado ao cliente.</span>
                  <span className="tabular-nums">
                    {orcamento.mensagem.length}/{LIMITE_MENSAGEM}
                  </span>
                </p>
              </div>
              <div className="space-y-1">
                <TextareaPadrao
                  id="observacao-interna"
                  rotulo={tipoQueObserva ? 'Observação interna (obrigatória)' : 'Observação interna'}
                  name="observacao-interna"
                  value={observacoes}
                  disabled={bloqueado}
                  mensagemDeErro={mostrarErroObservacao ? faltaObservacaoInterna(tipoQueObserva, observacoes) ?? undefined : undefined}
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
          </section>

          {/* ── Recebimento (Pix, cartão ou link) aberto nesta tela ── */}
          <div id="bloco-recebimento" className="scroll-mt-4 space-y-4 empty:hidden">
            {recebendoAqui && idGravado && orcamento.status === 'em_aberto' ? (
              <p id="orcamento-travado-recebimento" role="status" className="rounded-md border border-amber-600/40 bg-amber-50 p-3 text-sm dark:bg-amber-950/30 print:hidden">
                Orçamento travado enquanto o recebimento está aberto: o valor a receber é o do orçamento salvo. Para alterar itens, descontos ou
                condição, clique em <strong>{receberAberto ? 'Cancelar recebimento' : 'Fechar'}</strong> no quadro abaixo, altere e abra o recebimento de novo.
              </p>
            ) : null}

            {receberAberto && idGravado ? (
              <ReceberNoOrcamento
                orcamentoId={idGravado}
                aoReceber={() => void recarregarDepoisDeReceber()}
                aoFechar={() => setReceberAberto(false)}
                aoMudarPix={() => void travaPix.conferir()}
                aoPedirLinkCartao={() => {
                  setReceberAberto(false)
                  setLinkCartaoAberto(true)
                }}
                linkCartaoBloqueio={
                  linkCartao.link
                    ? 'Este orçamento já tem um link de cartão em aberto (veja no alto da tela).'
                    : travaPix.pix
                      ? 'Há um Pix em aberto neste orçamento: cancele o Pix antes de enviar o link de cartão.'
                      : orcamento.status === 'convertido'
                        ? 'Este orçamento já virou pedido.'
                        : ''
                }
              />
            ) : null}

            {linkCartaoAberto && idGravado && !linkCartao.link ? (
              <PainelGerarLinkCartao
                orcamentoId={idGravado}
                aoGerar={() => {
                  setLinkCartaoAberto(false)
                  void linkCartao.conferir()
                  window.scrollTo({ top: 0 })
                }}
                aoFechar={() => setLinkCartaoAberto(false)}
              />
            ) : null}
          </div>
        </div>

        {/* ── Resumo: total, pagamento, pendências e ações (fica à vista enquanto a página rola) ── */}
        <aside aria-label="Resumo do orçamento" className="space-y-4 rounded-lg border border-border bg-card p-4 xl:sticky xl:top-4 xl:max-h-[calc(100vh-2rem)] xl:overflow-y-auto">
          <div>
            <p className="text-xs text-muted-foreground">{creditoAplicado > 0 ? 'A pagar' : 'Total do orçamento'}</p>
            <p id="orcamento-total" className="text-3xl font-bold tabular-nums">{formatarMoeda(creditoAplicado > 0 ? aPagar : resumo.total)}</p>
          </div>
          <dl className="space-y-1 text-sm">
            <div className="flex justify-between gap-3">
              <dt className="text-muted-foreground">Produtos</dt>
              <dd className="tabular-nums">{formatarMoeda(resumo.subtotal)}</dd>
            </div>
            {resumo.descontoTotal ? (
              <div className="flex justify-between gap-3 text-destructive">
                <dt>Descontos</dt>
                <dd className="tabular-nums">- {formatarMoeda(resumo.descontoTotal)}</dd>
              </div>
            ) : null}
            {semFrete ? null : (
              <div className="flex justify-between gap-3">
                <dt className="text-muted-foreground">Frete</dt>
                <dd className="tabular-nums">{formatarMoeda(orcamento.valorFrete)}</dd>
              </div>
            )}
            {orcamento.outrasDespesas ? (
              <div className="flex justify-between gap-3">
                <dt className="text-muted-foreground">Outras despesas</dt>
                <dd className="tabular-nums">{formatarMoeda(orcamento.outrasDespesas)}</dd>
              </div>
            ) : null}
            {resumo.totalSt ? (
              <div className="flex justify-between gap-3">
                <dt className="text-muted-foreground">ST</dt>
                <dd className="tabular-nums">{formatarMoeda(resumo.totalSt)}</dd>
              </div>
            ) : null}
            {creditoAplicado > 0 ? (
              <>
                <div className="flex justify-between gap-3 border-t border-border pt-1 font-medium">
                  <dt>Total do orçamento</dt>
                  <dd className="tabular-nums">{formatarMoeda(resumo.total)}</dd>
                </div>
                <div className="flex justify-between gap-3 text-emerald-700 dark:text-emerald-400">
                  <dt>Crédito do cliente</dt>
                  <dd className="tabular-nums">- {formatarMoeda(creditoAplicado)}</dd>
                </div>
              </>
            ) : null}
          </dl>
          {orcamento.ajusteCondicaoPercentual ? (
            <p role="status" className="text-xs text-muted-foreground">
              Preços com {orcamento.ajusteCondicaoPercentual > 0 ? 'acréscimo' : 'desconto'} de{' '}
              {Math.abs(orcamento.ajusteCondicaoPercentual).toLocaleString('pt-BR')}%{' '}
              {orcamento.parcelasEscolhidas ? `do crédito em ${orcamento.parcelasEscolhidas}x` : 'da condição de pagamento'}.
            </p>
          ) : null}
          {documentoClienteCredito && (saldoCredito > 0 || creditoAplicado > 0) ? (
            <div className="space-y-2 rounded-md border border-emerald-600/40 bg-emerald-500/10 p-3 print:hidden">
              <p className="text-sm" role="status">
                {creditoAplicado > 0
                  ? `Usando ${formatarMoeda(creditoAplicado)} do crédito do cliente.`
                  : `O cliente tem ${formatarMoeda(saldoCredito)} de crédito.`}{' '}
                <span className="text-xs text-muted-foreground">No recebimento entra como forma de pagamento “Crédito do cliente”.</span>
                {!podeUsarCredito ? <span className="text-xs text-muted-foreground"> Seu acesso não permite usar o crédito do cliente.</span> : null}
              </p>
              {creditoAplicado > 0 ? (
                <Button type="button" variant="outline" size="sm" className="w-full" name="nao-usar-credito-cliente" disabled={bloqueado} onClick={() => atualizar('creditoUsado', 0)}>
                  Não usar o crédito
                </Button>
              ) : (
                <Button
                  type="button"
                  size="sm"
                  className="w-full"
                  name="usar-credito-cliente"
                  disabled={bloqueado || !podeUsarCredito || saldoCredito <= 0 || resumo.total <= 0}
                  onClick={() => atualizar('creditoUsado', Math.min(saldoCredito, resumo.total))}
                >
                  Usar crédito do cliente
                </Button>
              )}
            </div>
          ) : null}

          <section aria-labelledby="titulo-bloco-pagamento" className="space-y-3 border-t border-border pt-3 print:hidden">
            <h2 id="titulo-bloco-pagamento" className={tituloBloco}>Pagamento</h2>
            <SelectPadrao
              rotulo="Condição de pagamento"
              id="orcamento-condicao-pagamento"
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
            {aceitaBoleto ? (
              <>
                <SelectPadrao
                  rotulo="Parâmetro de boleto"
                  id="orcamento-parametro-boleto"
                  obrigatorio
                  valor={orcamento.parametroBoletoId ?? ''}
                  aoMudar={(id) => atualizar('parametroBoletoId', id)}
                  opcoes={
                    orcamento.parametroBoletoId && !opcoesPagamento.boletos.some((b) => b.id === orcamento.parametroBoletoId)
                      ? [...opcoesPagamento.boletos.map((b) => ({ value: b.id, label: b.nome })), { value: orcamento.parametroBoletoId, label: 'Parâmetro salvo (indisponível)' }]
                      : opcoesPagamento.boletos.map((b) => ({ value: b.id, label: b.nome }))
                  }
                  placeholder={carregandoPagamento ? 'Carregando…' : 'Escolha um parâmetro ativo'}
                  disabled={bloqueado || carregandoPagamento}
                />
                <InputPadrao
                  rotulo="Prazos em dias"
                  name="prazos-boleto"
                  placeholder="28/56/84"
                  value={prazosTexto}
                  // Com condição cadastrada, os prazos são os dela (o servidor grava os da condição).
                  readOnly={!!orcamento.condicaoPagamentoId}
                  className={orcamento.condicaoPagamentoId ? 'bg-muted' : undefined}
                  disabled={bloqueado}
                  onChange={(e) => {
                    const texto = e.target.value
                    setPrazosTexto(texto)
                    atualizar('prazosBoleto', /^\s*\d+(\s*\/\s*\d+)*\s*$/.test(texto) ? texto.split('/').map(Number) : [])
                  }}
                />
                {boletosPrevistos ? (
                  <p id="orcamento-previsao-boletos" className="text-xs text-muted-foreground">
                    Previsão: {textoPreviaBoletos(boletosPrevistos, formatarMoeda)}.
                  </p>
                ) : null}
              </>
            ) : null}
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
            {orcamento.condicaoPagamento === 'cartao_credito' && !orcamento.condicaoPagamentoId ? (
              <SelectPadrao
                rotulo="Quantidade de parcelas"
                obrigatorio
                valor={orcamento.parcelasCredito ? String(orcamento.parcelasCredito) : ''}
                aoMudar={(valor) => atualizar('parcelasCredito', Number(valor))}
                opcoes={
                  orcamento.parcelasCredito && !opcoesPagamento.parcelasCredito.includes(orcamento.parcelasCredito)
                    ? [...opcoesPagamento.parcelasCredito.map((n) => ({ value: String(n), label: n + 'x' })), { value: String(orcamento.parcelasCredito), label: orcamento.parcelasCredito + 'x (indisponível)' }]
                    : opcoesPagamento.parcelasCredito.map((n) => ({ value: String(n), label: n + 'x' }))
                }
                placeholder={carregandoPagamento ? 'Carregando…' : 'Selecione'}
                disabled={bloqueado || carregandoPagamento}
              />
            ) : null}
            {erroPagamento ? <p role="alert" className="text-sm text-destructive">{erroPagamento}</p> : null}
            {!carregandoPagamento && aceitaBoleto && !opcoesPagamento.boletos.length ? (
              <p role="status" className="text-xs text-muted-foreground">Cadastre um parâmetro ativo em Configurações → Integrações → Boleto.</p>
            ) : null}
            {!carregandoPagamento && aceitaCredito && !opcoesPagamento.parcelasCredito.length ? (
              <p role="status" className="text-xs text-muted-foreground">Configure um cartão de crédito ativo e suas parcelas em Configurações → Financeiro → Cartões de Pagamento.</p>
            ) : null}
            <SelectPadrao
              rotulo="Vendedor"
              id="orcamento-vendedor"
              valor={orcamento.vendedorId}
              aoMudar={(valor) => atualizar('vendedorId', valor)}
              opcoes={opcoesVendedor}
              disabled={bloqueado || !!perfil?.soMeusOrcamentos}
              placeholder="Selecione"
            />
            {perfil?.soMeusOrcamentos && !bloqueado ? (
              <p className="text-xs text-muted-foreground">Seu cargo trabalha só com os próprios orçamentos: o vendedor não pode ser trocado.</p>
            ) : null}
          </section>

          {bloqueado ? null : (
            <section id="bloco-pendencias" tabIndex={-1} aria-labelledby="titulo-bloco-pendencias" className="scroll-mt-4 space-y-2 border-t border-border pt-3 outline-none print:hidden">
              <h2 id="titulo-bloco-pendencias" className={tituloBloco}>
                {pendencias.length ? `Falta para fechar o pedido (${pendencias.length})` : 'Pronto para fechar o pedido'}
              </h2>
              {pendencias.length ? (
                <ul className="space-y-1.5 text-sm">
                  {pendencias.map((p) => (
                    <li key={p.id} className="flex items-start gap-2">
                      <AlertTriangle className={cn('mt-0.5 size-4 shrink-0', p.bloqueia ? 'text-destructive' : 'text-amber-600 dark:text-amber-400')} aria-hidden />
                      <span className="min-w-0 flex-1">
                        <span className="sr-only">{p.bloqueia ? 'Obrigatório: ' : 'Atenção: '}</span>
                        {p.texto}{' '}
                        <button type="button" name={`ir-para-${p.id}`} aria-label={`Ir para o campo: ${p.texto}`} className="font-medium text-primary underline-offset-2 hover:underline max-sm:block" onClick={() => irPara(p.alvo)}>
                          Ir para o campo
                        </button>
                      </span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="flex items-center gap-2 text-sm text-muted-foreground">
                  <CheckCircle2 className="size-4 text-emerald-600 dark:text-emerald-400" aria-hidden />
                  Cliente, itens, pagamento e entrega estão preenchidos.
                </p>
              )}
            </section>
          )}

          <div className="space-y-2 border-t border-border pt-3 print:hidden [&_button]:min-h-11">
            {telaLarga ? avisoNaTela : null}
            <BotaoPrimario
              type="button"
              name="fechar-pedido"
              className="w-full sm:w-full"
              onClick={fecharPedido}
              aria-describedby={motivoNaoFecha ? 'motivo-nao-fecha-pedido' : undefined}
              disabled={fecharDesabilitado}
            >
              Fechar pedido
            </BotaoPrimario>
            {motivoNaoFecha ? (
              <p id="motivo-nao-fecha-pedido" className="text-xs text-muted-foreground">
                {motivoNaoFecha}
              </p>
            ) : null}
            {podeReceberAqui ? (
              <Button
                type="button"
                variant="outline"
                className="h-auto min-h-9 w-full whitespace-normal py-1.5"
                name="receber-no-orcamento"
                onClick={receberAqui}
                title="Receber Pix (QR Code do banco), cartão (TEF) ou enviar link de cartão de crédito"
                disabled={ocupado || receberAberto || linkCartaoAberto || orcamento.status === 'expirado' || orcamento.status === 'perdido' || !orcamento.clienteNome.trim() || orcamento.itens.length === 0}
              >
                Receber agora (Pix ou cartão)
              </Button>
            ) : null}
            {/* Painel estreito: Salvar e Enviar ocupam a linha inteira; Imprimir e Sair dividem a última. */}
            <div className="grid grid-cols-2 gap-2">
              <Button type="button" variant="outline" className="col-span-2" name="salvar-orcamento" onClick={() => void salvar()} disabled={ocupado || bloqueado || !podeGravar}>
                Salvar orçamento
              </Button>
              <Button
                type="button"
                variant="outline"
                className="col-span-2"
                name="enviar-ao-cliente"
                onClick={() => void enviarAoCliente()}
                disabled={ocupado || !podeEnviarAoCliente || (!bloqueado && !podeGravar)}
                title={podeEnviarAoCliente ? undefined : 'Seu acesso não permite enviar o orçamento ao cliente'}
              >
                <MessageCircle className="size-4" />
                Enviar ao cliente
              </Button>
              <Button type="button" variant="outline" name="imprimir-orcamento" onClick={() => void imprimir()} disabled={ocupado}>
                <Printer className="size-4" />
                Imprimir
              </Button>
              <Button
                type="button"
                variant="outline"
                name="sair-do-orcamento"
                onClick={sair}
                aria-label={temOQuePerder ? 'Sair sem salvar' : 'Sair'}
                title={temOQuePerder ? 'Há alterações não salvas: a tela pede confirmação antes de sair' : undefined}
              >
                Sair
              </Button>
            </div>
          </div>
        </aside>
      </div>

      {/* Em tela estreita o resumo fica no fim da página: esta barra mantém total e ações à vista. */}
      {telaLarga ? null : (
      <div id="barra-resumo-orcamento" className="sticky bottom-14 z-30 space-y-2 rounded-lg border border-border bg-card p-3 shadow-lg max-sm:p-2 print:hidden">
        {avisoNaTela}
        {/* No celular: total e pendências numa linha, os dois botões lado a lado na de baixo. */}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <div className="max-sm:flex max-sm:items-baseline max-sm:gap-2">
            <p className="text-xs text-muted-foreground">{creditoAplicado > 0 ? 'A pagar' : 'Total'}</p>
            <p className="text-lg font-bold tabular-nums">{formatarMoeda(creditoAplicado > 0 ? aPagar : resumo.total)}</p>
          </div>
          {pendencias.length ? (
            <Button type="button" variant="outline" size="sm" name="ver-pendencias" className="max-sm:ml-auto" onClick={() => irPara('bloco-pendencias')}>
              {pendencias.length} {pendencias.length === 1 ? 'pendência' : 'pendências'} · Ver
            </Button>
          ) : null}
          <div className="ml-auto flex flex-wrap gap-2 max-sm:ml-0 max-sm:grid max-sm:w-full max-sm:grid-cols-2 [&_button]:min-h-11">
            <Button type="button" variant="outline" name="salvar-orcamento-barra" onClick={() => void salvar()} disabled={ocupado || bloqueado || !podeGravar}>
              Salvar orçamento
            </Button>
            <BotaoPrimario type="button" name="fechar-pedido-barra" onClick={fecharPedido} title={motivoNaoFecha || undefined} disabled={fecharDesabilitado}>
              Fechar pedido
            </BotaoPrimario>
          </div>
        </div>
      </div>
      )}

      <Modal aberto={janela === 'anexos'} aoFechar={() => setJanela(null)} titulo="Anexos do orçamento" largura="2xl">
        <AnexosContaReceber contaId={idGravado || null} apiBase="/orcamentos" descricao="Arquivos relacionados a este orçamento." somenteLeitura={bloqueado} />
      </Modal>
      <Modal aberto={janela === 'historico'} aoFechar={() => setJanela(null)} titulo="Histórico do orçamento" largura="2xl">
        <ul className="space-y-2">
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
      </Modal>
      <ModalConfirmacao
        aberto={padraoEntregaPendente !== null}
        titulo={`Mudar o tipo de entrega para "${rotuloTipoEntrega(padraoEntregaPendente ?? '')}"?`}
        mensagem={`Hoje os itens têm tipos de entrega diferentes. Se você mudar o padrão do pedido, todos os itens passam para "${rotuloTipoEntrega(padraoEntregaPendente ?? '')}".`}
        textoConfirmar="Mudar todos os itens"
        textoCancelar="Cancelar"
        aoConfirmar={() => {
          const novo = padraoEntregaPendente
          if (novo) setOrcamento((atual) => ({ ...atual, ...trocarPadraoDeEntrega(atual, novo) }))
          mostrarAviso('')
          setPadraoEntregaPendente(null)
        }}
        aoCancelar={() => setPadraoEntregaPendente(null)}
      />
      <ModalConfirmacao
        aberto={confirmarSaida}
        mensagem="As alterações que não foram salvas neste orçamento serão perdidas."
        aoConfirmar={() => roteador.push('/orcamentos')}
        aoCancelar={() => setConfirmarSaida(false)}
      />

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
              {podeReceberAqui
                ? 'O pedido foi fechado com sucesso. Receba aqui em Pix (QR Code) ou cartão (TEF), ou conduza o cliente ao caixa para as outras formas. O orçamento fica em “Aguardando recebimento” até o pagamento.'
                : 'O pedido foi fechado com sucesso. Conduza o cliente ao caixa para pagamento.'}
            </p>
            <div className="mt-6 flex flex-wrap items-center justify-end gap-2">
              {podeReceberAqui ? (
                <Button type="button" variant="outline" name="receber-agora-pedido-fechado" className="min-h-11" onClick={receberAqui}>
                  Receber agora (Pix ou cartão)
                </Button>
              ) : null}
              <BotaoPrimario type="button" name="fechar-aviso-pedido-fechado" className="min-h-11" onClick={fecharModalFinalizado} autoFocus>
                Ir para Aguardando recebimento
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
      {modalEntregaAberto ? (
        <ModalTipoEntregaItens
          itens={itensPreenchidos}
          padrao={orcamento.prazoEntrega}
          desabilitado={bloqueado}
          aoFechar={() => setModalEntregaAberto(false)}
          aoAplicar={aplicarTiposDeEntrega}
        />
      ) : null}
      <ModalDescontoOrcamento
        aberto={modalDescontoAberto}
        itens={orcamento.itens.map((item) => itemNaCondicao(item, orcamento.ajusteCondicaoPercentual))}
        selecionados={itensSelecionados}
        limite={perfil?.ehAdmin ? null : perfil?.descontoMaximo ?? 0}
        aoFechar={() => setModalDescontoAberto(false)}
        aoAplicar={aplicarDesconto}
      />
      <ModalFecharPedido orcamentoId={fecharPedidoId} aoFechar={fecharPopupDoPedido} aoConfirmar={(combinado) => (fecharPedidoId ? finalizar(fecharPedidoId, combinado) : Promise.resolve(''))} />
      <ModalLiberacaoDesconto
        mensagem={liberacaoFinalizar}
        textoAcao="Liberar e fechar pedido"
        aoLiberar={async (liberacao) => {
          const pendente = combinadoPendente.current
          if (pendente) await finalizar(pendente.id, pendente.combinado, liberacao)
        }}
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
      <ModalUltimosPrecos
        produto={ultimosPrecosDe}
        documentoCliente={orcamento.cnpj}
        codigoCliente={orcamento.clienteCodigo}
        clienteNome={orcamento.clienteNome}
        aoFechar={() => setUltimosPrecosDe(null)}
      />
      <ModalCopiarPedido
        aberto={modalCopiarAberto}
        aoFechar={() => setModalCopiarAberto(false)}
        aoCopiar={copiarPedido}
      />
    </div>
  )
}
