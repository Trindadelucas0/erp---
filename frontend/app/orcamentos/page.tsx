'use client'

/**
 * Vendas › Orçamentos — o CRM do vendedor.
 *
 * O vendedor vê só os orçamentos dele (o servidor filtra; Administrador e demais cargos
 * veem todos, com filtro por vendedor). Lista dos orçamentos em aberto (sem funil por etapa),
 * registro de cada contato com o próximo contato agendado, e justificativa obrigatória
 * dos orçamentos que não fecharam (motivo de perda), inclusive os vencidos.
 */
import { FormEvent, useCallback, useEffect, useMemo, useState } from 'react'
import { useRouterComTransicao as useRouter } from '@/components/compartilhado/provedor-transicao-telas'
import { ReguaMetaVendedor, type MinhaMeta } from '@/components/orcamentos/regua-meta-vendedor'
import { ModalCopiarOrcamento } from '@/components/orcamentos/modal-copiar-orcamento'
import { Copy, CreditCard, FileText, History, MessageSquarePlus, Plus, RotateCcw, ShoppingCart, ThumbsDown, Undo2 } from 'lucide-react'
import { atualizarPixAguardando } from '@/lib/pix-aguardando'
import { ModalConfirmacao } from '@/components/compartilhado/modal-confirmacao'
import { ProtegerRota } from '@/components/compartilhado/proteger-rota'
import { CampoBuscaLista } from '@/components/compartilhado/campo-busca-lista'
import { Abas } from '@/components/ui/abas'
import { BadgeStatus } from '@/components/ui/badge-status'
import { BotaoPrimario } from '@/components/ui/botao-primario'
import { Button } from '@/components/ui/button'
import { CardPadrao } from '@/components/ui/card-padrao'
import { Modal } from '@/components/ui/modal'
import { TituloPagina } from '@/components/ui/titulo-pagina'
import { Label } from '@/components/ui/label'
import { classesCampo, classesCampoLista } from '@/components/ui/classes-campo'
import { usePermissao } from '@/hooks/use-permissao'
import { usePodeReceberNoOrcamento } from '@/components/orcamentos/pix-aguardando'
import { marcarAcaoAoAbrirOrcamento } from '@/lib/orcamento-acao-ao-abrir'
import { useSessaoDoUsuario } from '@/components/compartilhado/sessao-do-usuario'
import { extrairMensagemApi } from '@/lib/extrair-mensagem-api'
import { somenteDigitos, textosContemTodosTermos } from '@/lib/normalizar-busca'
import { nomeCurto } from '@/lib/nome-curto'
import { formatarDataCivil } from '@/lib/orcamento-layout'
import { descreverAlteracoes, type AlteracaoPreco } from '@/lib/vendas/reabrir-orcamento'
import { formatarMoeda } from '@/lib/pedido-compra-shared'
import { clienteHttp } from '@/services/api'
import { QuadroPixAguardando } from '@/components/orcamentos/pix-aguardando'
import { QuadroLinksCartao } from '@/components/orcamentos/link-cartao-orcamento'
import { ModalLiberacaoDesconto, descontoAcimaDoLimite } from '@/components/orcamentos/campos-liberacao-desconto'
import type { LiberacaoDesconto } from '@/lib/descontos'
import {
  MOTIVOS_PERDA,
  ROTULO_SITUACAO_CRM,
  contatoAtrasado,
  crmDo,
  proximoContatoAgendado,
  rotuloMotivo,
  situacaoCrm,
  type CrmOrcamento,
  type EtapaCrm,
  type SituacaoCrm,
} from '@/lib/vendas/crm'

type Orcamento = {
  id: string
  numero: string
  clienteNome: string
  data: string
  validade?: string | null
  status: string
  total: number
  vendedorId?: string
  /** CPF ou CNPJ do cliente (o campo guarda os dois). */
  cnpj?: string | null
  crm?: Partial<CrmOrcamento> | null
}

/** Nº, nome do cliente ou CPF/CNPJ (com ou sem pontuação). */
function combinaBusca(o: Orcamento, busca: string): boolean {
  if (textosContemTodosTermos([o.numero, o.clienteNome, o.cnpj], busca)) return true
  const digitos = somenteDigitos(busca)
  return digitos.length >= 3 && !!o.cnpj && somenteDigitos(o.cnpj).includes(digitos)
}
type Usuario = { id: string; name?: string; nome?: string }
type Visao = 'abertos' | 'aguardando' | 'agendados' | 'vencidos' | 'ganhos' | 'perdidos' | 'todos'

/** Onde o recebimento do orçamento está parado (GET /orcamentos/aguardando-recebimento). */
type Aguardando = {
  orcamentoId: string
  tipo: 'caixa' | 'pix' | 'link'
  descricao: string
  desde: string
  expiraEm: string
  pedidoNumero: string
  podeCancelar: boolean
  motivoNaoCancela: string
}

const INTERVALO_AGUARDANDO_MS = 20_000

const diaEHora = (iso: string) => {
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })
}

/** O que acontece ao cancelar, conforme onde o recebimento está parado. */
function efeitoDoCancelamento(a: Aguardando): string {
  if (a.tipo === 'caixa') return `O pedido nº ${a.pedidoNumero} é cancelado, o estoque reservado é liberado e o orçamento volta para “Orçamentos em aberto”.`
  if (a.tipo === 'pix') return 'O QR Code enviado ao cliente deixa de valer e o orçamento volta para “Orçamentos em aberto”.'
  return 'O link de cartão enviado ao cliente deixa de valer e o orçamento volta para “Orçamentos em aberto”.'
}

function hojeIso() {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

function diasAte(data: string, hoje: string) {
  return Math.round((Date.parse(`${data.slice(0, 10)}T12:00:00`) - Date.parse(`${hoje}T12:00:00`)) / 86_400_000)
}

const VARIANTE_SITUACAO: Record<SituacaoCrm, 'info' | 'pendente' | 'sucesso' | 'inativo'> = {
  negociacao: 'info',
  vencido: 'pendente',
  ganho: 'sucesso',
  perdido: 'inativo',
}

function Indicador({ rotulo, valor, detalhe, destaque }: { rotulo: string; valor: string; detalhe?: string; destaque?: boolean }) {
  return (
    <div className={`rounded-md border p-3 ${destaque ? 'border-amber-500/60 bg-amber-500/5' : 'border-border'}`}>
      <p className="text-xs text-muted-foreground">{rotulo}</p>
      <p className="text-xl font-semibold tabular-nums">{valor}</p>
      {detalhe && <p className="text-xs text-muted-foreground">{detalhe}</p>}
    </div>
  )
}

function ConteudoDaPagina() {
  const roteador = useRouter()
  const { perfil } = useSessaoDoUsuario()
  const podeAprovar = usePermissao('vendas:approve')
  const podeCriar = usePermissao('vendas:create')
  const podeReceberAqui = usePodeReceberNoOrcamento()
  const [copiarAberto, setCopiarAberto] = useState(false)
  const [busca, setBusca] = useState('')
  const [orcamentos, setOrcamentos] = useState<Orcamento[]>([])
  /** Código do cliente pelo CNPJ/CPF (só dígitos): o orçamento guarda o documento, não o código. */
  const [codigoPorDocumento, setCodigoPorDocumento] = useState<Map<string, number>>(new Map())
  const [usuarios, setUsuarios] = useState<Usuario[]>([])
  const [vendedorFiltro, setVendedorFiltro] = useState('')
  const [visao, setVisao] = useState<Visao>('abertos')
  const [erro, setErro] = useState('')
  const [aviso, setAviso] = useState('')
  const [carregando, setCarregando] = useState(true)
  const [finalizandoId, setFinalizandoId] = useState<string | null>(null)
  const [confirmarFinalizar, setConfirmarFinalizar] = useState<{ id: string; numero: string } | null>(null)
  const [liberacaoPendente, setLiberacaoPendente] = useState<{ id: string; mensagem: string } | null>(null)
  // Modais do CRM
  const [contato, setContato] = useState<Orcamento | null>(null)
  const [perda, setPerda] = useState<Orcamento | null>(null)
  const [reabrir, setReabrir] = useState<Orcamento | null>(null)
  const [historico, setHistorico] = useState<Orcamento | null>(null)
  const [textoContato, setTextoContato] = useState('')
  const [etapaContato, setEtapaContato] = useState<EtapaCrm>('novo')
  const [proximoContato, setProximoContato] = useState('')
  const [motivo, setMotivo] = useState('')
  const [detalhe, setDetalhe] = useState('')
  const [erroModal, setErroModal] = useState('')
  const [minhaMeta, setMinhaMeta] = useState<MinhaMeta | null>(null)
  const [enviando, setEnviando] = useState(false)
  // Aba "Aguardando recebimento"
  const [aguardando, setAguardando] = useState<Aguardando[]>([])
  // Erro do último cancelamento pedido e erro da conferência da lista (some quando ela volta a responder).
  const [erroAguardando, setErroAguardando] = useState('')
  const [erroListaAguardando, setErroListaAguardando] = useState('')
  const [cancelarRecebimento, setCancelarRecebimento] = useState<{ o: Orcamento; a: Aguardando } | null>(null)
  const [cancelandoId, setCancelandoId] = useState<string | null>(null)
  const hoje = hojeIso()

  const carregarAguardando = useCallback(
    () =>
      clienteHttp
        .get<{ aguardando: Aguardando[] }>('/orcamentos/aguardando-recebimento')
        .then(({ data }) => {
          const nova = data.aguardando ?? []
          // Sem mudança, mantém a mesma lista: a tela não é redesenhada a cada conferência.
          setAguardando((atual) => (JSON.stringify(atual) === JSON.stringify(nova) ? atual : nova))
          setErroListaAguardando('')
        })
        .catch((falha: unknown) => setErroListaAguardando(extrairMensagemApi(falha, 'Não foi possível conferir os orçamentos aguardando recebimento.'))),
    []
  )

  const carregar = useCallback(() => {
    setCarregando(true)
    setErro('')
    void carregarAguardando()
    return clienteHttp
      .get<{ orcamentos: Orcamento[] }>('/orcamentos')
      .then(({ data }) => setOrcamentos(data.orcamentos))
      .catch((falha: unknown) => setErro(extrairMensagemApi(falha, 'Não foi possível carregar os orçamentos.')))
      .finally(() => setCarregando(false))
  }, [carregarAguardando])

  // O caixa recebe (ou o cliente paga o Pix/link) com esta tela aberta: confere de tempos em tempos.
  useEffect(() => {
    const relogio = window.setInterval(() => void carregarAguardando(), INTERVALO_AGUARDANDO_MS)
    return () => window.clearInterval(relogio)
  }, [carregarAguardando])

  // Quem acabou de fechar um pedido na tela do orçamento chega aqui já em "Aguardando recebimento".
  useEffect(() => {
    const parametros = new URLSearchParams(window.location.search)
    if (parametros.get('visao') !== 'aguardando') return
    setVisao('aguardando')
    const numero = parametros.get('fechado')
    if (numero) setAviso(`Pedido do orçamento ${numero} fechado. Ele fica em “Aguardando recebimento” até o cliente pagar.`)
    // O endereço só é limpo quando a pessoa troca de aba (a tela pode montar mais de uma vez ao abrir).
  }, [])

  function mudarVisao(nova: Visao) {
    setVisao(nova)
    if (window.location.search) window.history.replaceState(window.history.state, '', window.location.pathname)
  }

  useEffect(() => {
    void carregar()
    // Códigos dos clientes, para a coluna Cliente. Se falhar, a lista só fica sem o código.
    clienteHttp
      .get<{ clientes: { codigo?: number | null; cnpj?: string | null; cpf?: string | null }[] }>('/clientes')
      .then(({ data }) => {
        const mapa = new Map<string, number>()
        for (const c of data.clientes ?? []) {
          const documento = somenteDigitos(String(c.cnpj || c.cpf || ''))
          if (documento && c.codigo) mapa.set(documento, Number(c.codigo))
        }
        setCodigoPorDocumento(mapa)
      })
      .catch(() => setCodigoPorDocumento(new Map()))
    // Meta do mês de quem está logado (Configurações › Vendas › Metas de Vendas).
    clienteHttp
      .get<MinhaMeta>('/metas-vendas/minha')
      .then(({ data }) => setMinhaMeta(data))
      .catch(() => setMinhaMeta(null))
    clienteHttp
      .get<{ usuarios: Usuario[] }>('/users')
      .then(({ data }) => setUsuarios(data.usuarios ?? []))
      .catch(() => setUsuarios([]))
  }, [carregar])

  const nomeVendedor = useCallback((id?: string) => {
    const u = usuarios.find((x) => x.id === id)
    return u?.nome ?? u?.name ?? '—'
  }, [usuarios])

  const vendedoresNaLista = useMemo(() => [...new Set(orcamentos.map((o) => o.vendedorId).filter(Boolean))] as string[], [orcamentos])
  const variosVendedores = vendedoresNaLista.length > 1 || (!!perfil?.ehAdmin && vendedoresNaLista.length > 0)

  const visiveis = useMemo(
    () =>
      orcamentos.filter(
        (o) => (!vendedorFiltro || o.vendedorId === vendedorFiltro) && combinaBusca(o, busca)
      ),
    [orcamentos, vendedorFiltro, busca]
  )

  const aguardandoPorOrcamento = useMemo(() => new Map(aguardando.map((a) => [a.orcamentoId, a])), [aguardando])

  const comSituacao = useMemo(
    () =>
      visiveis.map((o) => ({
        o,
        situacao: situacaoCrm(o, hoje),
        crm: crmDo(o),
        proximo: proximoContatoAgendado(o, hoje),
        aguardando: aguardandoPorOrcamento.get(o.id) ?? null,
      })),
    [visiveis, hoje, aguardandoPorOrcamento]
  )

  const indicadores = useMemo(() => {
    const mes = hoje.slice(0, 7)
    const negociacao = comSituacao.filter((x) => x.situacao === 'negociacao')
    const ganhosMes = comSituacao.filter((x) => x.situacao === 'ganho' && String(x.o.data).startsWith(mes))
    const perdidosMes = comSituacao.filter((x) => x.situacao === 'perdido' && (x.crm.perda?.em ?? '').startsWith(mes))
    const encerrados = ganhosMes.length + perdidosMes.length
    return {
      negociacao: negociacao.length,
      valorNegociacao: negociacao.reduce((s, x) => s + Number(x.o.total || 0), 0),
      vencidos: comSituacao.filter((x) => x.situacao === 'vencido').length,
      atrasados: comSituacao.filter((x) => contatoAtrasado(x.o, hoje)).length,
      agendados: comSituacao.filter((x) => x.proximo).length,
      // Aba "Em aberto": os que têm contato agendado ficam só na aba "Contato agendado", e os que
      // têm Pix ou link enviado ao cliente, só na aba "Aguardando recebimento".
      abertosSemAgenda: negociacao.filter((x) => !x.proximo && !x.aguardando).length,
      aguardando: comSituacao.filter((x) => x.aguardando).length,
      ganhosMes: ganhosMes.length,
      valorGanhosMes: ganhosMes.reduce((s, x) => s + Number(x.o.total || 0), 0),
      perdidosMes: perdidosMes.length,
      conversao: encerrados ? Math.round((ganhosMes.length / encerrados) * 100) : null,
    }
  }, [comSituacao, hoje])

  const filtrados = useMemo(() => {
    if (visao === 'todos') return comSituacao
    // Contato agendado: do mais próximo (ou atrasado) para o mais distante.
    if (visao === 'agendados') return comSituacao.filter((x) => x.proximo).sort((a, b) => a.proximo.localeCompare(b.proximo))
    // Aguardando recebimento: do que espera há mais tempo para o mais recente.
    if (visao === 'aguardando') return comSituacao.filter((x) => x.aguardando).sort((a, b) => (a.aguardando?.desde ?? '').localeCompare(b.aguardando?.desde ?? ''))
    const alvo: Record<Exclude<Visao, 'abertos' | 'aguardando' | 'agendados' | 'todos'>, SituacaoCrm> = { vencidos: 'vencido', ganhos: 'ganho', perdidos: 'perdido' }
    if (visao === 'abertos') return comSituacao.filter((x) => x.situacao === 'negociacao' && !x.proximo && !x.aguardando)
    // Fechados: só os pedidos já recebidos; o que ainda espera o caixa fica em "Aguardando recebimento".
    if (visao === 'ganhos') return comSituacao.filter((x) => x.situacao === 'ganho' && !x.aguardando)
    return comSituacao.filter((x) => x.situacao === alvo[visao])
  }, [comSituacao, visao])

  // "Próximo contato" só onde pode haver agenda: Em aberto (sem agenda), Ganhos e Perdidos não têm.
  const mostrarProximo = visao === 'agendados' || visao === 'vencidos' || visao === 'todos'

  async function executarFinalizar(id: string, liberacao?: LiberacaoDesconto) {
    setFinalizandoId(id)
    setErro('')
    setAviso('')
    try {
      await clienteHttp.post(`/orcamentos/${id}/finalizar`, liberacao ? { liberacao } : {})
      setLiberacaoPendente(null)
      setAviso('Pedido fechado. O orçamento fica em “Aguardando recebimento” até o cliente pagar.')
      await carregar()
      setVisao('aguardando')
    } catch (falha: unknown) {
      if (liberacao) throw falha
      const acima = descontoAcimaDoLimite(falha)
      if (acima) setLiberacaoPendente({ id, mensagem: acima })
      else setErro(extrairMensagemApi(falha, 'Não foi possível fechar o pedido.'))
    } finally {
      setFinalizandoId(null)
      setConfirmarFinalizar(null)
    }
  }

  async function executarCancelarRecebimento(o: Orcamento) {
    setCancelandoId(o.id)
    setCancelarRecebimento(null)
    setErro('')
    setErroAguardando('')
    setAviso('')
    try {
      await clienteHttp.post(`/orcamentos/${o.id}/cancelar-recebimento`, {})
      const vencido = !!o.validade && o.validade.slice(0, 10) < hoje
      setAviso(
        `Recebimento do orçamento ${o.numero} cancelado. ` +
          (vencido ? 'Ele voltou a ficar em aberto; como a validade já passou, está na aba “Vencidos para justificar”.' : 'Ele voltou para “Orçamentos em aberto”.')
      )
      void atualizarPixAguardando()
    } catch (falha: unknown) {
      setErroAguardando(extrairMensagemApi(falha, 'Não foi possível cancelar o recebimento.'))
    } finally {
      setCancelandoId(null)
      await carregar()
    }
  }

  function abrirContato(o: Orcamento) {
    const crm = crmDo(o)
    setContato(o)
    setTextoContato('')
    setEtapaContato(crm.etapa)
    setProximoContato(crm.proximoContato ?? '')
    setErroModal('')
  }

  function abrirPerda(o: Orcamento) {
    setPerda(o)
    setMotivo('')
    setDetalhe('')
    setErroModal('')
  }

  function abrirReabrir(o: Orcamento) {
    setReabrir(o)
    setErroModal('')
  }

  type RespostaAcao = { orcamento?: Orcamento; precosAlterados?: AlteracaoPreco[] }

  async function enviarAcao(
    o: Orcamento,
    acao: 'crm' | 'perder' | 'reabrir',
    corpo: Record<string, unknown>,
    sucesso: string | ((resposta: RespostaAcao) => string)
  ) {
    setEnviando(true)
    setErroModal('')
    try {
      const { data } = await clienteHttp.post<RespostaAcao>(`/orcamentos/${o.id}/${acao}`, corpo)
      setAviso(typeof sucesso === 'function' ? sucesso(data ?? {}) : sucesso)
      setContato(null)
      setPerda(null)
      setReabrir(null)
      await carregar()
    } catch (falha) {
      setErroModal(extrairMensagemApi(falha, 'Não foi possível registrar.'))
    } finally {
      setEnviando(false)
    }
  }

  function salvarContato(e: FormEvent) {
    e.preventDefault()
    if (!contato) return
    const crm = crmDo(contato)
    if (!textoContato.trim() && etapaContato === crm.etapa && proximoContato === (crm.proximoContato ?? '')) {
      return setErroModal('Escreva o que foi conversado, mude a etapa ou agende o próximo contato.')
    }
    void enviarAcao(contato, 'crm', { texto: textoContato.trim(), etapa: etapaContato, proximoContato: proximoContato || null }, `Contato do orçamento ${contato.numero} registrado.`)
  }

  function salvarPerda(e: FormEvent) {
    e.preventDefault()
    if (!perda) return
    if (!motivo) return setErroModal('Escolha o motivo.')
    if (detalhe.trim().length < 5) return setErroModal('Explique em poucas palavras o que aconteceu.')
    void enviarAcao(perda, 'perder', { motivo, detalhe: detalhe.trim() }, `Orçamento ${perda.numero} marcado como perdido. Justificativa registrada.`)
  }

  function salvarReabrir(e: FormEvent) {
    e.preventDefault()
    if (!reabrir) return
    // Validade padrão e preços atualizados: o servidor decide; aqui só mostra o resultado.
    void enviarAcao(reabrir, 'reabrir', {}, (r) => {
      const validade = r.orcamento?.validade ? formatarDataCivil(r.orcamento.validade) : ''
      const alterados = r.precosAlterados ?? []
      return (
        `Orçamento ${reabrir.numero} reaberto${validade ? `, válido até ${validade}` : ''}. ` +
        (alterados.length ? `Preços atualizados: ${descreverAlteracoes(alterados)}.` : 'Preços conferidos: nenhum mudou.')
      )
    })
  }

  /**
   * Ações numa linha só, todas como ícones com nome acessível (aria-label) e dica ao passar o mouse
   * (title); as principais (Fechar pedido e Receber) na cor de destaque.
   */
  function Acoes({ o, situacao, aguardando: espera }: { o: Orcamento; situacao: SituacaoCrm; aguardando: Aguardando | null }) {
    const icone = 'size-8 shrink-0'
    // Aba "Aguardando recebimento": abrir, cancelar o recebimento e ver o histórico.
    if (visao === 'aguardando' && espera) {
      return (
        <div className="flex flex-nowrap items-center gap-1">
          <Button
            type="button"
            variant="outline"
            size="icon"
            className={icone}
            name={`abrir-orcamento-${o.numero}`}
            aria-label={`Abrir orçamento ${o.numero}`}
            title="Abrir"
            onClick={() => roteador.push(`/orcamentos/${o.id}`)}
          >
            <FileText className="size-4" aria-hidden="true" />
          </Button>
          <Button
            type="button"
            variant="outline"
            className="min-h-9 whitespace-nowrap text-destructive"
            name={`cancelar-recebimento-${o.numero}`}
            aria-label={`Cancelar o recebimento do orçamento ${o.numero}`}
            disabled={!espera.podeCancelar || cancelandoId === o.id}
            onClick={() => setCancelarRecebimento({ o, a: espera })}
          >
            <Undo2 className="mr-1 size-4" aria-hidden="true" />
            {cancelandoId === o.id ? 'Cancelando…' : 'Cancelar recebimento'}
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className={icone}
            name={`historico-orcamento-${o.numero}`}
            aria-label={`Histórico do orçamento ${o.numero}`}
            title="Histórico"
            onClick={() => setHistorico(o)}
          >
            <History className="size-4" aria-hidden="true" />
          </Button>
        </div>
      )
    }
    return (
      <div className="flex flex-nowrap items-center gap-1">
        {podeAprovar && situacao === 'negociacao' && (
          <Button
            type="button"
            size="icon"
            className={icone}
            name={`fechar-pedido-${o.numero}`}
            aria-label={finalizandoId === o.id ? `Fechando o pedido do orçamento ${o.numero}…` : `Fechar pedido do orçamento ${o.numero}`}
            title={finalizandoId === o.id ? 'Fechando…' : 'Fechar pedido'}
            disabled={finalizandoId === o.id}
            onClick={() => setConfirmarFinalizar({ id: o.id, numero: o.numero })}
          >
            <ShoppingCart className="size-4" aria-hidden="true" />
          </Button>
        )}
        {podeReceberAqui && situacao === 'negociacao' && (
          <Button
            type="button"
            size="icon"
            className={icone}
            name={`receber-orcamento-${o.numero}`}
            aria-label={`Receber o orçamento ${o.numero} (Pix, cartão ou link de cartão)`}
            title="Receber: Pix (QR Code), cartão (TEF) ou link de cartão"
            disabled={finalizandoId === o.id}
            onClick={() => {
              marcarAcaoAoAbrirOrcamento(o.id, 'receber-conferindo')
              roteador.push(`/orcamentos/${o.id}`)
            }}
          >
            <CreditCard className="size-4" aria-hidden="true" />
          </Button>
        )}
        <Button
          type="button"
          variant="outline"
          size="icon"
          className={icone}
          name={`abrir-orcamento-${o.numero}`}
          aria-label={`Abrir orçamento ${o.numero}`}
          title="Abrir"
          onClick={() => roteador.push(`/orcamentos/${o.id}`)}
        >
          <FileText className="size-4" aria-hidden="true" />
        </Button>
        {situacao === 'negociacao' && (
          <Button
            type="button"
            variant="outline"
            size="icon"
            className={icone}
            name={`contato-orcamento-${o.numero}`}
            aria-label={`Registrar contato do orçamento ${o.numero}`}
            title="Registrar contato"
            onClick={() => abrirContato(o)}
          >
            <MessageSquarePlus className="size-4" aria-hidden="true" />
          </Button>
        )}
        {(situacao === 'negociacao' || situacao === 'vencido') && (
          <Button
            type="button"
            variant="outline"
            size="icon"
            className={`${icone} text-destructive`}
            name={`perder-orcamento-${o.numero}`}
            aria-label={situacao === 'vencido' ? `Justificar que o orçamento ${o.numero} não fechou` : `Orçamento ${o.numero} não fechou`}
            title={situacao === 'vencido' ? 'Justificar: não fechou' : 'Não fechou'}
            onClick={() => abrirPerda(o)}
          >
            <ThumbsDown className="size-4" aria-hidden="true" />
          </Button>
        )}
        {(situacao === 'vencido' || situacao === 'perdido') && (
          <Button
            type="button"
            variant="outline"
            size="icon"
            className={icone}
            name={`reabrir-orcamento-${o.numero}`}
            aria-label={`Reabrir negociação do orçamento ${o.numero}`}
            title="Reabrir negociação"
            onClick={() => abrirReabrir(o)}
          >
            <RotateCcw className="size-4" aria-hidden="true" />
          </Button>
        )}
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className={icone}
          name={`historico-orcamento-${o.numero}`}
          aria-label={`Histórico do orçamento ${o.numero}`}
          title="Histórico"
          onClick={() => setHistorico(o)}
        >
          <History className="size-4" aria-hidden="true" />
        </Button>
      </div>
    )
  }

  const abasVisao = [
    { id: 'abertos', rotulo: `Orçamentos em aberto (${indicadores.abertosSemAgenda})` },
    { id: 'aguardando', rotulo: `Aguardando recebimento (${indicadores.aguardando})` },
    { id: 'agendados', rotulo: `Contato agendado (${indicadores.agendados})` },
    { id: 'vencidos', rotulo: `Vencidos para justificar (${indicadores.vencidos})` },
    { id: 'ganhos', rotulo: 'Fechados' },
    { id: 'perdidos', rotulo: 'Perdidos' },
    { id: 'todos', rotulo: 'Todos' },
  ]

  return (
    <div className="min-w-0 space-y-6">
      <TituloPagina caminho="Vendas > Orçamentos">Orçamentos</TituloPagina>

      <ReguaMetaVendedor dados={minhaMeta} />

      <QuadroPixAguardando />

      <QuadroLinksCartao />

      <section aria-label="Indicadores dos orçamentos" className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <Indicador rotulo="Em aberto" valor={String(indicadores.negociacao)} detalhe={formatarMoeda(indicadores.valorNegociacao)} />
        <Indicador rotulo="Vencidos para justificar" valor={String(indicadores.vencidos)} destaque={indicadores.vencidos > 0} />
        <Indicador rotulo="Contatos atrasados" valor={String(indicadores.atrasados)} destaque={indicadores.atrasados > 0} />
        <Indicador rotulo="Fechados no mês" valor={String(indicadores.ganhosMes)} detalhe={formatarMoeda(indicadores.valorGanhosMes)} />
        <Indicador rotulo="Perdidos no mês" valor={String(indicadores.perdidosMes)} />
        <Indicador rotulo="Conversão no mês" valor={indicadores.conversao == null ? '—' : `${indicadores.conversao}%`} detalhe="fechados ÷ (fechados + perdidos)" />
      </section>

      <CardPadrao
        titulo={perfil?.ehAdmin ? 'Orçamentos' : 'Meus orçamentos'}
        acoes={
          <BotaoPrimario type="button" name="novo-orcamento" onClick={() => roteador.push('/orcamentos/novo')}>
            <Plus className="mr-1 inline size-4" />
            Novo orçamento
          </BotaoPrimario>
        }
      >
        <div className="mb-3 flex flex-wrap items-end gap-3 print:hidden">
          {/* Largura fixa: sem ela o campo encolhe e corta o texto de exemplo. */}
          <div className="w-full sm:w-72">
            <CampoBuscaLista
              nomeCampo="busca-lista-orcamentos"
              rotulo="Busca"
              placeholder="Nº, cliente ou CPF/CNPJ"
              value={busca}
              onChange={(evento) => setBusca(evento.target.value)}
            />
          </div>
          {variosVendedores && (
            <div className="w-full space-y-1.5 sm:w-64">
              <Label htmlFor="filtro-vendedor">Vendedor</Label>
              <select id="filtro-vendedor" name="filtro-vendedor" className={classesCampoLista} value={vendedorFiltro} onChange={(e) => setVendedorFiltro(e.target.value)}>
                <option value="">Todos os vendedores</option>
                {vendedoresNaLista.map((id) => (
                  <option key={id} value={id}>
                    {nomeVendedor(id)}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>

        <Abas abas={abasVisao} abaAtiva={visao} aoMudar={(id) => mudarVisao(id as Visao)} />

        {aviso ? (
          <p className="my-3 text-sm text-primary" role="status">
            {aviso}
          </p>
        ) : null}

        {erroAguardando || erroListaAguardando ? (
          <p className="my-3 text-sm text-destructive" role="alert" id="erro-aguardando-recebimento">
            {erroAguardando || erroListaAguardando}
          </p>
        ) : null}

        {erro ? (
          <p className="mt-3 text-sm text-destructive" role="alert">
            {erro}
          </p>
        ) : carregando ? (
          <p className="mt-3 text-sm text-muted-foreground">Carregando…</p>
        ) : filtrados.length === 0 ? (
          <p className="mt-3 text-sm text-muted-foreground">
            {visao === 'vencidos'
              ? 'Nenhum orçamento vencido sem justificativa.'
              : visao === 'abertos'
                ? 'Nenhum orçamento em aberto sem contato agendado. Os agendados estão na aba "Contato agendado" e os que têm Pix ou link enviado, na aba "Aguardando recebimento".'
                : visao === 'aguardando'
                  ? 'Nenhum orçamento aguardando recebimento. Aparecem aqui os pedidos fechados que o cliente ainda não pagou no caixa e os orçamentos com Pix (QR Code) ou link de cartão enviado ao cliente.'
                  : visao === 'ganhos'
                    ? 'Nenhum pedido recebido. Os pedidos fechados que ainda não foram pagos estão na aba "Aguardando recebimento".'
                    : visao === 'agendados'
                      ? 'Nenhum orçamento com contato agendado. Agende pelo botão "Registrar contato" de cada orçamento.'
                      : 'Nenhum orçamento.'}
          </p>
        ) : (
          <div className="mt-3 min-w-0 overflow-x-auto">
            {visao === 'vencidos' && (
              <p className="mb-2 text-sm">Estes orçamentos passaram da validade sem fechar. Justifique por que não fecharam ou reabra com uma nova validade.</p>
            )}
            <table className="w-full min-w-[820px] text-sm">
              <caption className="sr-only">Lista de orçamentos</caption>
              <thead>
                <tr className="border-b text-left text-muted-foreground">
                  <th className="px-2 py-2 font-medium">Nº</th>
                  <th className="w-[32%] px-2 py-2 font-medium">Cliente</th>
                  {variosVendedores && <th className="px-2 py-2 font-medium">Vendedor</th>}
                  <th className="px-2 py-2 font-medium">Data</th>
                  <th className="px-2 py-2 font-medium">Validade</th>
                  {mostrarProximo && <th className="px-2 py-2 font-medium">Próximo contato</th>}
                  <th className="px-2 py-2 font-medium">Situação</th>
                  <th className="px-2 py-2 text-right font-medium">Total</th>
                  <th className="px-2 py-2 font-medium">Ações</th>
                </tr>
              </thead>
              <tbody>
                {filtrados.map(({ o, situacao, crm, proximo, aguardando: espera }) => {
                  const codigoCliente = o.cnpj ? codigoPorDocumento.get(somenteDigitos(o.cnpj)) : undefined
                  return (
                  <tr key={o.id} className="border-b border-border/70 align-middle">
                    <td className="px-2 py-3 font-medium">{o.numero}</td>
                    <td className="px-2 py-3">
                      {codigoCliente ? (
                        <span className="mr-1.5 tabular-nums text-muted-foreground" title="Código do cliente" data-codigo-cliente>
                          {codigoCliente} -
                        </span>
                      ) : null}
                      {o.clienteNome}
                      {o.cnpj ? <span className="block text-xs text-muted-foreground">{o.cnpj}</span> : null}
                    </td>
                    {variosVendedores && (
                      <td className="whitespace-nowrap px-2 py-3" title={nomeVendedor(o.vendedorId)}>
                        {nomeCurto(nomeVendedor(o.vendedorId))}
                      </td>
                    )}
                    <td className="px-2 py-3">{formatarDataCivil(o.data)}</td>
                    <td className="px-2 py-3">
                      {o.validade ? (
                        // No dia do vencimento a data fica em vermelho (o "vence hoje" fica só para leitor de tela).
                        situacao === 'negociacao' && o.validade.slice(0, 10) === hoje ? (
                          <span className="font-semibold text-destructive" title="Vence hoje">
                            {formatarDataCivil(o.validade)}
                            <span className="sr-only"> (vence hoje)</span>
                          </span>
                        ) : (
                          formatarDataCivil(o.validade)
                        )
                      ) : (
                        '—'
                      )}
                    </td>
                    {mostrarProximo && <td className="whitespace-nowrap px-2 py-3">
                      {proximo ? (
                        proximo < hoje ? (
                          <span className="font-semibold text-destructive">
                            {formatarDataCivil(proximo)} <span className="text-xs">(atrasado)</span>
                          </span>
                        ) : proximo === hoje ? (
                          <span className="font-semibold text-amber-600 dark:text-amber-400">
                            {formatarDataCivil(proximo)} <span className="text-xs">(hoje)</span>
                          </span>
                        ) : (
                          formatarDataCivil(proximo)
                        )
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </td>}
                    <td className="px-2 py-3">
                      {espera ? (
                        <div className="max-w-xs space-y-0.5" data-aguardando-recebimento={espera.tipo}>
                          <BadgeStatus variante="pendente">Aguardando recebimento</BadgeStatus>
                          {/* Parado no caixa: o selo já diz tudo; a frase só aparece para Pix e link de cartão. */}
                          {espera.tipo !== 'caixa' ? <p className="text-xs">{espera.descricao}.</p> : null}
                          <p className="text-xs text-muted-foreground">
                            {diaEHora(espera.desde) ? `Desde ${diaEHora(espera.desde)}.` : ''}
                            {espera.expiraEm && diaEHora(espera.expiraEm) ? ` Vale até ${diaEHora(espera.expiraEm)}.` : ''}
                          </p>
                          {visao === 'aguardando' && !espera.podeCancelar && espera.motivoNaoCancela ? (
                            <p className="text-xs text-destructive">Não dá para cancelar: {espera.motivoNaoCancela}</p>
                          ) : null}
                        </div>
                      ) : (
                        <BadgeStatus variante={VARIANTE_SITUACAO[situacao]}>{ROTULO_SITUACAO_CRM[situacao]}</BadgeStatus>
                      )}
                      {crm.perda && (
                        <p className="mt-1 max-w-xs text-xs text-muted-foreground">
                          {rotuloMotivo(crm.perda.motivo)}: {crm.perda.detalhe}
                        </p>
                      )}
                    </td>
                    <td className="px-2 py-3 text-right tabular-nums">{formatarMoeda(o.total)}</td>
                    <td className="px-2 py-3">
                      <Acoes o={o} situacao={situacao} aguardando={espera} />
                    </td>
                  </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}

        {podeCriar && (
          <div className="mt-4 flex justify-start border-t border-border pt-4 print:hidden">
            <Button type="button" variant="outline" name="copiar-orcamento-outro-vendedor" onClick={() => setCopiarAberto(true)}>
              <Copy className="mr-1 inline size-4" aria-hidden />
              Copiar orçamento de outro vendedor
            </Button>
          </div>
        )}
      </CardPadrao>

      <ModalCopiarOrcamento
        aberto={copiarAberto}
        aoFechar={() => setCopiarAberto(false)}
        aoCopiar={(copia) => {
          setCopiarAberto(false)
          // Abre a cópia para o vendedor conferir e fechar o pedido.
          roteador.push(`/orcamentos/${copia.id}`)
        }}
      />

      <Modal
        aberto={!!contato}
        aoFechar={() => !enviando && setContato(null)}
        titulo={contato ? `Registrar contato — orçamento ${contato.numero}` : ''}
        descricao={contato?.clienteNome}
        largura="lg"
        rodape={
          <>
            <Button type="button" variant="outline" onClick={() => setContato(null)} disabled={enviando}>
              Cancelar
            </Button>
            <BotaoPrimario type="submit" form="form-contato" name="salvar-contato" disabled={enviando}>
              {enviando ? 'Salvando...' : 'Salvar contato'}
            </BotaoPrimario>
          </>
        }
      >
        <form id="form-contato" className="space-y-3" onSubmit={salvarContato} noValidate>
          {erroModal && <p role="alert" className="text-sm text-destructive">{erroModal}</p>}
          <div className="space-y-1">
            <label htmlFor="contato-texto" className="text-sm font-medium">
              O que foi conversado
            </label>
            <textarea id="contato-texto" name="contato-texto" rows={3} className={classesCampo + ' h-auto'} value={textoContato} onChange={(e) => setTextoContato(e.target.value)} placeholder="Ex.: cliente pediu desconto à vista; vai decidir na sexta" />
          </div>
          <div className="sm:w-1/2">
            <div className="space-y-1">
              <label htmlFor="contato-proximo" className="text-sm font-medium">
                Próximo contato
              </label>
              <input id="contato-proximo" name="contato-proximo" type="date" className={classesCampo} value={proximoContato} onChange={(e) => setProximoContato(e.target.value)} />
            </div>
          </div>
        </form>
      </Modal>

      <Modal
        aberto={!!perda}
        aoFechar={() => !enviando && setPerda(null)}
        titulo={perda ? `Por que o orçamento ${perda.numero} não fechou?` : ''}
        descricao="A justificativa é obrigatória e fica no histórico. Ajuda a entender por que as vendas se perdem."
        largura="lg"
        rodape={
          <>
            <Button type="button" variant="outline" onClick={() => setPerda(null)} disabled={enviando}>
              Cancelar
            </Button>
            <BotaoPrimario type="submit" form="form-perda" name="confirmar-perda" disabled={enviando}>
              {enviando ? 'Salvando...' : 'Registrar que não fechou'}
            </BotaoPrimario>
          </>
        }
      >
        <form id="form-perda" className="space-y-3" onSubmit={salvarPerda} noValidate>
          {erroModal && <p role="alert" className="text-sm text-destructive">{erroModal}</p>}
          <div className="space-y-1">
            <label htmlFor="perda-motivo" className="text-sm font-medium">
              Motivo (obrigatório)
            </label>
            <select id="perda-motivo" name="perda-motivo" className={classesCampo} value={motivo} onChange={(e) => setMotivo(e.target.value)}>
              <option value="">Escolha o motivo</option>
              {MOTIVOS_PERDA.map((m) => (
                <option key={m.valor} value={m.valor}>
                  {m.rotulo}
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-1">
            <label htmlFor="perda-detalhe" className="text-sm font-medium">
              O que aconteceu (obrigatório)
            </label>
            <textarea id="perda-detalhe" name="perda-detalhe" rows={3} className={classesCampo + ' h-auto'} value={detalhe} onChange={(e) => setDetalhe(e.target.value)} placeholder="Ex.: concorrente ofereceu 8% a menos e entrega amanhã" />
          </div>
        </form>
      </Modal>

      <Modal
        aberto={!!reabrir}
        aoFechar={() => !enviando && setReabrir(null)}
        titulo={reabrir ? `Reabrir a negociação do orçamento ${reabrir.numero}` : ''}
        descricao="O orçamento volta para “Orçamentos em aberto”."
        largura="md"
        rodape={
          <>
            <Button type="button" variant="outline" onClick={() => setReabrir(null)} disabled={enviando}>
              Cancelar
            </Button>
            <BotaoPrimario type="submit" form="form-reabrir" name="confirmar-reabrir" disabled={enviando}>
              Reabrir
            </BotaoPrimario>
          </>
        }
      >
        <form id="form-reabrir" className="space-y-3" onSubmit={salvarReabrir} noValidate>
          {erroModal && <p role="alert" className="text-sm text-destructive">{erroModal}</p>}
          <ul className="list-disc space-y-1 pl-5 text-sm">
            <li>A validade passa a ser a padrão das configurações, contada a partir de hoje.</li>
            <li>Os preços dos produtos são conferidos com o cadastro atual (ou a promoção vigente): o que mudou é atualizado no orçamento.</li>
          </ul>
          <p className="text-xs text-muted-foreground">Depois de reabrir, aparece quais preços mudaram. Confira antes de enviar de novo ao cliente.</p>
        </form>
      </Modal>

      <Modal
        aberto={!!historico}
        aoFechar={() => setHistorico(null)}
        titulo={historico ? `Histórico do orçamento ${historico.numero}` : ''}
        descricao={historico?.clienteNome}
        largura="lg"
        rodape={
          <Button type="button" variant="outline" onClick={() => setHistorico(null)}>
            Fechar
          </Button>
        }
      >
        {historico && (
          <ol className="space-y-2 text-sm">
            {crmDo(historico).interacoes.length === 0 && <li className="text-muted-foreground">Sem registros ainda.</li>}
            {[...crmDo(historico).interacoes].reverse().map((i, idx) => (
              <li key={idx} className="rounded-md border border-border p-2">
                <p className="text-xs text-muted-foreground">
                  {new Date(i.em).toLocaleString('pt-BR')} · {i.por}
                </p>
                <p>{i.texto}</p>
              </li>
            ))}
          </ol>
        )}
      </Modal>

      <ModalConfirmacao
        aberto={confirmarFinalizar !== null}
        titulo="Fechar pedido?"
        mensagem={confirmarFinalizar ? `O orçamento ${confirmarFinalizar.numero} vira pedido de venda e fica bloqueado para edição.` : ''}
        textoConfirmar="Fechar pedido"
        textoCancelar="Cancelar"
        aoConfirmar={() => {
          if (confirmarFinalizar) void executarFinalizar(confirmarFinalizar.id)
        }}
        aoCancelar={() => setConfirmarFinalizar(null)}
      />
      <ModalConfirmacao
        aberto={cancelarRecebimento !== null}
        titulo={cancelarRecebimento ? `Cancelar o recebimento do orçamento ${cancelarRecebimento.o.numero}?` : ''}
        mensagem={cancelarRecebimento ? efeitoDoCancelamento(cancelarRecebimento.a) : ''}
        textoConfirmar="Cancelar recebimento"
        textoCancelar="Voltar"
        aoConfirmar={() => {
          if (cancelarRecebimento) void executarCancelarRecebimento(cancelarRecebimento.o)
        }}
        aoCancelar={() => setCancelarRecebimento(null)}
      />
      <ModalLiberacaoDesconto
        mensagem={liberacaoPendente?.mensagem ?? null}
        textoAcao="Liberar e fechar pedido"
        aoLiberar={(liberacao) => (liberacaoPendente ? executarFinalizar(liberacaoPendente.id, liberacao) : Promise.resolve())}
        aoCancelar={() => setLiberacaoPendente(null)}
      />
    </div>
  )
}

export default function PaginaOrcamentos() {
  return (
    <ProtegerRota chaveDaPagina="orcamentos">
      <ConteudoDaPagina />
    </ProtegerRota>
  )
}
