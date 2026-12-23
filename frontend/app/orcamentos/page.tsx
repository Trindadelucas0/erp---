'use client'

/**
 * Vendas › Orçamentos — a fila de trabalho do vendedor.
 *
 * A tela abre em "Para fazer hoje": o que está atrasado, o que é de hoje e o que vem nos próximos
 * dias, cada linha com o motivo escrito e a ação principal. As etapas (Em negociação, Aguardando
 * recebimento, Fechados, Perdidos, Todos) trocam a lista; clicar numa linha abre o painel do
 * orçamento, com o registro de contato, as ações e o histórico.
 *
 * O vendedor vê só os orçamentos dele (o servidor filtra); os demais veem todos, com filtro por
 * vendedor. A lista vem resumida de GET /orcamentos/painel (encerrados só do período escolhido).
 */
import { diaBrasilia } from '@/lib/data-brasilia'
import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useRouterComTransicao as useRouter } from '@/components/compartilhado/provedor-transicao-telas'
import { ReguaMetaVendedor, type MinhaMeta } from '@/components/orcamentos/regua-meta-vendedor'
import { MinhaComissao } from '@/components/orcamentos/minha-comissao'
import { ModalFecharPedido } from '@/components/orcamentos/modal-fechar-pedido'
import { ModalCopiarOrcamento } from '@/components/orcamentos/modal-copiar-orcamento'
import { PainelDoOrcamento } from '@/components/orcamentos/painel-do-orcamento'
import { Copy, Plus } from 'lucide-react'
import { atualizarPixAguardando } from '@/lib/pix-aguardando'
import { ModalConfirmacao } from '@/components/compartilhado/modal-confirmacao'
import { ProtegerRota } from '@/components/compartilhado/proteger-rota'
import { CampoBuscaLista } from '@/components/compartilhado/campo-busca-lista'
import { BotaoPrimario } from '@/components/ui/botao-primario'
import { Button } from '@/components/ui/button'
import { Modal } from '@/components/ui/modal'
import { TituloPagina } from '@/components/ui/titulo-pagina'
import { Label } from '@/components/ui/label'
import { classesCampo, classesCampoLista } from '@/components/ui/classes-campo'
import { useLiberacao, usePermissao } from '@/hooks/use-permissao'
import { useTelaLarga } from '@/hooks/use-tela-larga'
import { usePodeReceberNoOrcamento } from '@/components/orcamentos/pix-aguardando'
import { marcarAcaoAoAbrirOrcamento } from '@/lib/orcamento-acao-ao-abrir'
import { useSessaoDoUsuario } from '@/components/compartilhado/sessao-do-usuario'
import { extrairMensagemApi } from '@/lib/extrair-mensagem-api'
import { somenteDigitos, textosContemTodosTermos } from '@/lib/normalizar-busca'
import { formatarDataCivil } from '@/lib/orcamento-layout'
import { descreverAlteracoes, type AlteracaoPreco } from '@/lib/vendas/reabrir-orcamento'
import { formatarMoeda } from '@/lib/pedido-compra-shared'
import { clienteHttp } from '@/services/api'
import { QuadroPixAguardando } from '@/components/orcamentos/pix-aguardando'
import { QuadroLinksCartao } from '@/components/orcamentos/link-cartao-orcamento'
import { ModalLiberacaoDesconto, descontoAcimaDoLimite } from '@/components/orcamentos/campos-liberacao-desconto'
import type { LiberacaoDesconto } from '@/lib/descontos'
import type { CombinadoPagamento } from '@/lib/vendas/combinado-pagamento'
import { MOTIVOS_PERDA, crmDo, proximoContatoAgendado, rotuloMotivo, situacaoCrm, type SituacaoCrm } from '@/lib/vendas/crm'
import {
  PERIODOS_PAINEL,
  ROTULO_GRUPO_FILA,
  carteiraContraMeta,
  dataDeEncerramento,
  diasAte,
  inicioDoPeriodo,
  itemDaFila,
  prazoEmPalavras,
  resumoDoMes,
  ultimoContato,
  type AguardandoPainel,
  type GrupoFila,
  type ItemFila,
  type OrcamentoPainel,
  type PeriodoPainel,
} from '@/lib/vendas/painel-orcamentos'
import { cn } from '@/lib/utils'

type Etapa = 'fila' | 'negociacao' | 'aguardando' | 'ganhos' | 'perdidos' | 'todos'

/** Um orçamento da lista com tudo o que a tela calcula sobre ele. */
type Linha = {
  o: OrcamentoPainel
  situacao: SituacaoCrm
  proximo: string
  aguardando: AguardandoPainel | null
  fila: ItemFila | null
}

const INTERVALO_AGUARDANDO_MS = 20_000
const LINHAS_POR_VEZ = 40
const TITULO_DA_LISTA: Record<Etapa, string> = {
  fila: 'Para fazer hoje',
  negociacao: 'Em negociação',
  aguardando: 'Aguardando recebimento',
  ganhos: 'Fechados',
  perdidos: 'Perdidos',
  todos: 'Todos',
}
const GRUPOS_DA_FILA: GrupoFila[] = ['atrasados', 'hoje', 'proximos']
const COR_DO_GRUPO: Record<GrupoFila, string> = {
  atrasados: 'text-destructive',
  hoje: 'text-amber-600 dark:text-amber-400',
  proximos: '',
}

/** Nº, nome do cliente ou CPF/CNPJ (com ou sem pontuação). */
function combinaBusca(o: OrcamentoPainel, busca: string): boolean {
  if (textosContemTodosTermos([o.numero, o.clienteNome, o.cnpj], busca)) return true
  const digitos = somenteDigitos(busca)
  return digitos.length >= 3 && !!o.cnpj && somenteDigitos(o.cnpj).includes(digitos)
}

/** O que acontece ao cancelar, conforme onde o recebimento está parado. */
function efeitoDoCancelamento(a: AguardandoPainel): string {
  if (a.tipo === 'caixa') return `O pedido nº ${a.pedidoNumero} é cancelado, o estoque reservado é liberado e o orçamento volta para “Em negociação”.`
  if (a.tipo === 'pix') return 'O QR Code enviado ao cliente deixa de valer e o orçamento volta para “Em negociação”.'
  return 'O link de cartão enviado ao cliente deixa de valer e o orçamento volta para “Em negociação”.'
}

function hojeIso() {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

const diaEMes = (data: string) => `${data.slice(8, 10)}/${data.slice(5, 7)}`

/** Selo com o motivo ou a situação, sempre escrito (a cor só reforça). */
function Selo({ tom, children }: { tom: 'urgente' | 'hoje' | 'espera' | 'bom' | 'neutro'; children: React.ReactNode }) {
  const cores = {
    urgente: 'bg-destructive/15 text-destructive',
    hoje: 'bg-amber-500/15 text-amber-700 dark:text-amber-300',
    espera: 'bg-blue-500/15 text-blue-700 dark:text-blue-300',
    bom: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300',
    neutro: 'bg-muted text-muted-foreground',
  }
  return <span className={cn('inline-block rounded-md px-2 py-0.5 text-xs font-semibold', cores[tom])}>{children}</span>
}

function ConteudoDaPagina() {
  const roteador = useRouter()
  const { perfil } = useSessaoDoUsuario()
  const podeCriar = usePermissao('vendas:create')
  // Fechar pedido: a mesma regra do servidor e do formulário (Criar + a caixa "Fechar pedido" do cargo).
  const liberadoParaFechar = useLiberacao('orcamentos', 'finalizar')
  const podeFechar = podeCriar && liberadoParaFechar
  const podeReceberAqui = usePodeReceberNoOrcamento()
  const telaLarga = useTelaLarga()
  const [copiarAberto, setCopiarAberto] = useState(false)
  const [busca, setBusca] = useState('')
  const [orcamentos, setOrcamentos] = useState<OrcamentoPainel[]>([])
  const [aguardando, setAguardando] = useState<AguardandoPainel[]>([])
  const [periodo, setPeriodo] = useState<PeriodoPainel>('mes')
  const [vendedorFiltro, setVendedorFiltro] = useState('')
  const [etapa, setEtapa] = useState<Etapa>('fila')
  const [selecionadoId, setSelecionadoId] = useState<string | null>(null)
  const [pedirFocoContato, setPedirFocoContato] = useState(0)
  const [limite, setLimite] = useState(LINHAS_POR_VEZ)
  const [erro, setErro] = useState('')
  const [aviso, setAviso] = useState('')
  const [carregando, setCarregando] = useState(true)
  const [ocupadoId, setOcupadoId] = useState<string | null>(null)
  const [confirmarFinalizar, setConfirmarFinalizar] = useState<string | null>(null)
  const [liberacaoPendente, setLiberacaoPendente] = useState<{ id: string; mensagem: string; combinado: CombinadoPagamento } | null>(null)
  const [perda, setPerda] = useState<OrcamentoPainel | null>(null)
  const [reabrir, setReabrir] = useState<OrcamentoPainel | null>(null)
  const [motivo, setMotivo] = useState('')
  const [detalhe, setDetalhe] = useState('')
  const [erroModal, setErroModal] = useState('')
  const [enviando, setEnviando] = useState(false)
  const [minhaMeta, setMinhaMeta] = useState<MinhaMeta | null>(null)
  const [metaAberta, setMetaAberta] = useState(false)
  const [erroListaAguardando, setErroListaAguardando] = useState('')
  const [cancelarRecebimento, setCancelarRecebimento] = useState<{ o: OrcamentoPainel; a: AguardandoPainel } | null>(null)
  const fecharPopupDoPedido = useCallback(() => setConfirmarFinalizar(null), [])
  const hoje = hojeIso()
  const aguardandoAtual = useRef<AguardandoPainel[]>([])
  aguardandoAtual.current = aguardando

  const carregar = useCallback(
    (qualPeriodo: PeriodoPainel, comAviso = true) => {
      if (comAviso) setCarregando(true)
      setErro('')
      return clienteHttp
        .get<{ orcamentos: OrcamentoPainel[]; aguardando: AguardandoPainel[] }>(`/orcamentos/painel?periodo=${qualPeriodo}`)
        .then(({ data }) => {
          setOrcamentos(data.orcamentos ?? [])
          setAguardando(data.aguardando ?? [])
          setErroListaAguardando('')
        })
        .catch((falha: unknown) => setErro(extrairMensagemApi(falha, 'Não foi possível carregar os orçamentos.')))
        .finally(() => setCarregando(false))
    },
    []
  )

  useEffect(() => {
    void carregar(periodo)
  }, [carregar, periodo])

  // O caixa recebe (ou o cliente paga o Pix/link) com esta tela aberta: confere de tempos em tempos.
  // Quando a espera muda, a lista é buscada de novo (o orçamento mudou de etapa).
  useEffect(() => {
    const relogio = window.setInterval(() => {
      clienteHttp
        .get<{ aguardando: AguardandoPainel[] }>('/orcamentos/aguardando-recebimento')
        .then(({ data }) => {
          const nova = data.aguardando ?? []
          setErroListaAguardando('')
          // Sem mudança, nada é redesenhado; com mudança, a lista vem de novo (o orçamento trocou de etapa).
          if (JSON.stringify(aguardandoAtual.current) !== JSON.stringify(nova)) void carregar(periodo, false)
        })
        .catch((falha: unknown) => setErroListaAguardando(extrairMensagemApi(falha, 'Não foi possível conferir os orçamentos aguardando recebimento.')))
    }, INTERVALO_AGUARDANDO_MS)
    return () => window.clearInterval(relogio)
  }, [carregar, periodo])

  useEffect(() => {
    // Quem acabou de fechar um pedido na tela do orçamento chega aqui já em "Aguardando recebimento".
    const parametros = new URLSearchParams(window.location.search)
    if (parametros.get('visao') === 'aguardando') {
      setEtapa('aguardando')
      const numero = parametros.get('fechado')
      if (numero) setAviso(`Pedido do orçamento ${numero} fechado. Ele fica em “Aguardando recebimento” até o cliente pagar.`)
    }
    // Meta do mês de quem está logado (Configurações › Vendas › Metas de Vendas).
    clienteHttp
      .get<MinhaMeta>('/metas-vendas/minha')
      .then(({ data }) => setMinhaMeta(data))
      .catch(() => setMinhaMeta(null))
  }, [])

  function mudarEtapa(nova: Etapa) {
    setEtapa(nova)
    setLimite(LINHAS_POR_VEZ)
    setSelecionadoId(null)
    // O endereço só é limpo quando a pessoa troca de etapa (a tela pode montar mais de uma vez ao abrir).
    if (window.location.search) window.history.replaceState(window.history.state, '', window.location.pathname)
  }

  const vendedores = useMemo(() => {
    const mapa = new Map<string, string>()
    for (const o of orcamentos) if (o.vendedorId) mapa.set(o.vendedorId, o.vendedorNome)
    return [...mapa].map(([id, nome]) => ({ id, nome })).sort((a, b) => a.nome.localeCompare(b.nome))
  }, [orcamentos])
  const variosVendedores = vendedores.length > 1 || (!!perfil?.ehAdmin && vendedores.length > 0)

  const aguardandoPorOrcamento = useMemo(() => new Map(aguardando.map((a) => [a.orcamentoId, a])), [aguardando])

  /** Todos os orçamentos do vendedor escolhido, já com situação e motivo na fila. */
  const linhas = useMemo<Linha[]>(
    () =>
      orcamentos
        .filter((o) => !vendedorFiltro || o.vendedorId === vendedorFiltro)
        .map((o) => {
          const espera = aguardandoPorOrcamento.get(o.id) ?? null
          return { o, situacao: situacaoCrm(o, hoje), proximo: proximoContatoAgendado(o, hoje), aguardando: espera, fila: itemDaFila(o, hoje, espera) }
        }),
    [orcamentos, vendedorFiltro, aguardandoPorOrcamento, hoje]
  )

  // Fechado que ainda espera o pagamento não conta como "fechado no mês": é o mesmo critério da lista da etapa.
  const resumo = useMemo(() => resumoDoMes(linhas.filter((l) => !(l.situacao === 'ganho' && l.aguardando)).map((l) => l.o), hoje), [linhas, hoje])

  const porEtapa = useMemo(() => {
    const desde = inicioDoPeriodo(periodo, hoje)
    const noPeriodo = (l: Linha) => !desde || dataDeEncerramento(l.o) >= desde
    return {
      fila: linhas.filter((l) => l.fila).sort((a, b) => a.fila!.ordem - b.fila!.ordem || (Number(b.o.total) || 0) - (Number(a.o.total) || 0)),
      negociacao: linhas.filter((l) => l.situacao === 'negociacao' && !l.aguardando),
      // Do que espera há mais tempo para o mais recente.
      aguardando: linhas.filter((l) => l.aguardando).sort((a, b) => (a.aguardando?.desde ?? '').localeCompare(b.aguardando?.desde ?? '')),
      // Fechados: só os pedidos já recebidos; o que ainda espera o caixa fica em "Aguardando recebimento".
      ganhos: linhas.filter((l) => l.situacao === 'ganho' && !l.aguardando && noPeriodo(l)),
      perdidos: linhas.filter((l) => l.situacao === 'perdido' && noPeriodo(l)),
      todos: linhas,
    } satisfies Record<Etapa, Linha[]>
  }, [linhas, periodo, hoje])

  const buscando = busca.trim().length > 0
  // Com busca, procura em todas as etapas: quem digita o número quer achar o orçamento onde ele estiver.
  const lista = useMemo(() => (buscando ? linhas.filter((l) => combinaBusca(l.o, busca)) : porEtapa[etapa]), [buscando, linhas, busca, porEtapa, etapa])
  const emGrupos = etapa === 'fila' && !buscando
  const visiveis = emGrupos ? lista : lista.slice(0, limite)

  const selecionada = useMemo(() => {
    const escolhida = selecionadoId ? linhas.find((l) => l.o.id === selecionadoId) : undefined
    // Na tela larga o painel nunca fica vazio: sem escolha, mostra o primeiro da lista.
    return escolhida ?? (telaLarga ? lista[0] : undefined) ?? null
  }, [selecionadoId, linhas, telaLarga, lista])

  function escolher(l: Linha, focarContato = false) {
    setSelecionadoId(l.o.id)
    if (focarContato) setPedirFocoContato((n) => n + 1)
  }

  /** Fecha o pedido; devolve o erro para o popup mostrar ('' = fechou ou passou para a janela de liberação). */
  async function executarFinalizar(id: string, combinado: CombinadoPagamento, liberacao?: LiberacaoDesconto): Promise<string> {
    setOcupadoId(id)
    setErro('')
    setAviso('')
    try {
      await clienteHttp.post(`/orcamentos/${id}/finalizar`, { combinado, ...(liberacao ? { liberacao } : {}) })
      setConfirmarFinalizar(null)
      setLiberacaoPendente(null)
      setAviso('Pedido fechado. O orçamento fica em “Aguardando recebimento” até o cliente pagar.')
      await carregar(periodo, false)
      setEtapa('aguardando')
      return ''
    } catch (falha: unknown) {
      if (liberacao) throw falha
      const acima = descontoAcimaDoLimite(falha)
      if (!acima) return extrairMensagemApi(falha, 'Não foi possível fechar o pedido.')
      setConfirmarFinalizar(null)
      setLiberacaoPendente({ id, mensagem: acima, combinado })
      return ''
    } finally {
      setOcupadoId(null)
    }
  }

  async function executarCancelarRecebimento(o: OrcamentoPainel) {
    setOcupadoId(o.id)
    setCancelarRecebimento(null)
    setErro('')
    setAviso('')
    try {
      await clienteHttp.post(`/orcamentos/${o.id}/cancelar-recebimento`, {})
      const vencido = !!o.validade && o.validade.slice(0, 10) < hoje
      setAviso(
        `Recebimento do orçamento ${o.numero} cancelado. ` +
          (vencido ? 'Ele voltou a ficar em aberto; como a validade já passou, está em “Para fazer hoje”, nos atrasados.' : 'Ele voltou para “Em negociação”.')
      )
      void atualizarPixAguardando()
    } catch (falha: unknown) {
      setErro(extrairMensagemApi(falha, 'Não foi possível cancelar o recebimento.'))
    } finally {
      setOcupadoId(null)
      await carregar(periodo, false)
    }
  }

  async function salvarContato(o: OrcamentoPainel, texto: string, proximoContato: string): Promise<string> {
    setAviso('')
    try {
      await clienteHttp.post(`/orcamentos/${o.id}/crm`, { texto, etapa: crmDo(o).etapa, proximoContato: proximoContato || null })
      setAviso(
        `Contato do orçamento ${o.numero} registrado.` + (proximoContato ? ` Próximo contato em ${formatarDataCivil(proximoContato)}.` : ' Sem próximo contato agendado.')
      )
      await carregar(periodo, false)
      return ''
    } catch (falha) {
      return extrairMensagemApi(falha, 'Não foi possível registrar o contato.')
    }
  }

  function abrirPerda(o: OrcamentoPainel) {
    setPerda(o)
    setMotivo('')
    setDetalhe('')
    setErroModal('')
  }

  type RespostaAcao = { orcamento?: { validade?: string | null }; precosAlterados?: AlteracaoPreco[] }

  async function enviarAcao(o: OrcamentoPainel, acao: 'perder' | 'reabrir', corpo: Record<string, unknown>, sucesso: (resposta: RespostaAcao) => string) {
    setEnviando(true)
    setErroModal('')
    try {
      const { data } = await clienteHttp.post<RespostaAcao>(`/orcamentos/${o.id}/${acao}`, corpo)
      setAviso(sucesso(data ?? {}))
      setPerda(null)
      setReabrir(null)
      await carregar(periodo, false)
    } catch (falha) {
      setErroModal(extrairMensagemApi(falha, 'Não foi possível registrar.'))
    } finally {
      setEnviando(false)
    }
  }

  function salvarPerda(e: FormEvent) {
    e.preventDefault()
    if (!perda) return
    if (!motivo) return setErroModal('Escolha o motivo.')
    if (detalhe.trim().length < 5) return setErroModal('Explique em poucas palavras o que aconteceu.')
    void enviarAcao(perda, 'perder', { motivo, detalhe: detalhe.trim() }, () => `Orçamento ${perda.numero} marcado como perdido. Justificativa registrada.`)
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

  function receber(o: OrcamentoPainel) {
    marcarAcaoAoAbrirOrcamento(o.id, 'receber-conferindo')
    roteador.push(`/orcamentos/${o.id}`)
  }

  function enviarAoCliente(o: OrcamentoPainel) {
    marcarAcaoAoAbrirOrcamento(o.id, 'enviar')
    roteador.push(`/orcamentos/${o.id}`)
  }

  /** Motivo (na fila) ou situação do orçamento, escrito no selo da linha. */
  function seloDaLinha(l: Linha) {
    if (l.fila && (emGrupos || l.fila.grupo !== 'proximos')) {
      const tom = l.fila.grupo === 'atrasados' ? 'urgente' : l.fila.motivo === 'recebimento_enviado' ? 'espera' : l.fila.grupo === 'hoje' ? 'hoje' : 'neutro'
      return <Selo tom={tom}>{l.fila.texto}</Selo>
    }
    if (l.aguardando) return <Selo tom="espera">Aguardando recebimento{l.aguardando.tipo === 'caixa' ? ' no caixa' : ''}</Selo>
    if (l.situacao === 'ganho') return <Selo tom="bom">Fechado</Selo>
    if (l.situacao === 'perdido') return <Selo tom="neutro">Perdido{l.o.crm?.perda ? `: ${rotuloMotivo(l.o.crm.perda.motivo)}` : ''}</Selo>
    if (l.proximo) return <Selo tom="neutro">Contato em {diaEMes(l.proximo)}</Selo>
    return <Selo tom="neutro">Em negociação</Selo>
  }

  /** A ação principal da linha, com texto; as demais ficam no painel do orçamento. */
  function acoesDaLinha(l: Linha) {
    const { o } = l
    const ocupado = ocupadoId === o.id
    const destaque = !l.fila || l.fila.grupo !== 'proximos'
    const botaoContato = (
      <Button type="button" variant={destaque && l.fila ? 'default' : 'outline'} name={`contato-orcamento-${o.numero}`} aria-label={`Registrar contato do orçamento ${o.numero}`} onClick={() => escolher(l, true)}>
        Registrar contato
      </Button>
    )
    if (l.aguardando) {
      return (
        <Button
          type="button"
          variant="outline"
          className="text-destructive"
          name={`cancelar-recebimento-${o.numero}`}
          aria-label={`Cancelar o recebimento do orçamento ${o.numero}`}
          title={l.aguardando.podeCancelar ? undefined : l.aguardando.motivoNaoCancela}
          disabled={!l.aguardando.podeCancelar || ocupado}
          onClick={() => setCancelarRecebimento({ o, a: l.aguardando! })}
        >
          {ocupado ? 'Cancelando…' : 'Cancelar recebimento'}
        </Button>
      )
    }
    if (l.situacao === 'vencido') {
      return (
        <>
          <Button type="button" variant="outline" name={`reabrir-orcamento-${o.numero}`} aria-label={`Reabrir negociação do orçamento ${o.numero}`} onClick={() => { setReabrir(o); setErroModal('') }}>
            Reabrir
          </Button>
          <Button type="button" name={`perder-orcamento-${o.numero}`} aria-label={`Justificar que o orçamento ${o.numero} não fechou`} onClick={() => abrirPerda(o)}>
            Justificar
          </Button>
        </>
      )
    }
    if (l.situacao === 'perdido') {
      return (
        <Button type="button" variant="outline" name={`reabrir-orcamento-${o.numero}`} aria-label={`Reabrir negociação do orçamento ${o.numero}`} onClick={() => { setReabrir(o); setErroModal('') }}>
          Reabrir
        </Button>
      )
    }
    if (l.situacao === 'ganho') {
      return (
        <Button type="button" variant="outline" name={`abrir-orcamento-${o.numero}`} aria-label={`Abrir orçamento ${o.numero}`} onClick={() => roteador.push(`/orcamentos/${o.id}`)}>
          Abrir
        </Button>
      )
    }
    if (l.fila?.acao === 'fechar' && podeFechar) {
      return (
        <Button type="button" name={`fechar-pedido-${o.numero}`} aria-label={`Fechar pedido do orçamento ${o.numero}`} disabled={ocupado} onClick={() => setConfirmarFinalizar(o.id)}>
          {ocupado ? 'Fechando…' : 'Fechar pedido'}
        </Button>
      )
    }
    return botaoContato
  }

  function linhaDaLista(l: Linha) {
    const { o } = l
    const contato = l.situacao === 'negociacao' || l.situacao === 'vencido' ? ultimoContato(o) : null
    const escolhida = selecionada?.o.id === o.id
    const idade = -diasAte(o.data, hoje)
    return (
      <li
        key={o.id}
        data-testid={`orcamento-${o.numero}`}
        data-selecionado={escolhida || undefined}
        className={cn('grid items-center gap-x-4 gap-y-2 border-b border-border/70 px-4 py-3 last:border-b-0 md:grid-cols-[minmax(0,1fr)_auto_auto]', escolhida && 'bg-primary/5 shadow-[inset_3px_0_0_var(--primary)]')}
      >
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <button
              type="button"
              name={`selecionar-orcamento-${o.numero}`}
              aria-pressed={escolhida}
              aria-label={`Ver o orçamento ${o.numero}, de ${o.clienteNome}`}
              className="min-h-7 text-left font-semibold hover:underline"
              onClick={() => escolher(l)}
            >
              {o.numero} · {o.codigoCliente ? <span className="tabular-nums text-muted-foreground" data-codigo-cliente>{o.codigoCliente} - </span> : null}
              {o.clienteNome}
            </button>
            {seloDaLinha(l)}
          </div>
          <p className="text-xs text-muted-foreground">
            {o.validade
              ? l.situacao === 'negociacao' || l.situacao === 'vencido'
                ? `Validade ${formatarDataCivil(o.validade)} (${prazoEmPalavras(o.validade, hoje)})`
                : `Validade ${formatarDataCivil(o.validade)}`
              : 'Sem validade'}
            {Number.isFinite(idade) ? ` · ${idade <= 0 ? 'criado hoje' : idade === 1 ? 'criado ontem' : `criado há ${idade} dias`}` : ''}
            {variosVendedores ? ` · ${o.vendedorNome}` : ''}
            {l.aguardando && l.aguardando.tipo !== 'caixa' ? ` · ${l.aguardando.descricao}` : ''}
            {l.aguardando?.tipo === 'caixa' ? ` · pedido nº ${l.aguardando.pedidoNumero}` : ''}
          </p>
          {contato ? (
            <p className="border-l-2 border-border pl-2 text-xs">
              Último contato, {diaEMes(diaBrasilia(contato.em))}: “{contato.texto}”
            </p>
          ) : l.situacao === 'negociacao' && !l.aguardando ? (
            <p className="text-xs text-muted-foreground">Sem contato registrado.</p>
          ) : null}
          {l.situacao === 'perdido' && o.crm?.perda?.detalhe ? <p className="border-l-2 border-border pl-2 text-xs">{o.crm.perda.detalhe}</p> : null}
          {l.aguardando && !l.aguardando.podeCancelar && l.aguardando.motivoNaoCancela ? (
            <p className="text-xs text-destructive">Não dá para cancelar: {l.aguardando.motivoNaoCancela}</p>
          ) : null}
        </div>
        <div className="md:text-right">
          <p className="font-semibold tabular-nums">{formatarMoeda(o.total)}</p>
          <p className="text-xs text-muted-foreground">{o.qtdItens === 1 ? '1 item' : `${o.qtdItens} itens`}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2 md:justify-end">{acoesDaLinha(l)}</div>
      </li>
    )
  }

  const meta = minhaMeta?.meta && minhaMeta.meta > 0 ? minhaMeta : null
  const faltaDaMeta = meta ? Math.max(0, Math.round((meta.meta! - meta.realizado) * 100) / 100) : 0
  // Em negociação = o que ainda depende do vendedor (sem o que já espera o pagamento do cliente).
  const valorEmNegociacao = porEtapa.negociacao.reduce((s, l) => s + (Number(l.o.total) || 0), 0)
  const fraseCarteira = carteiraContraMeta(meta?.meta ?? null, meta?.realizado ?? 0, valorEmNegociacao)

  const etapas: { id: Etapa; rotulo: string; valor: string; detalhe: string; cor?: string }[] = [
    { id: 'fila', rotulo: 'Para fazer hoje', valor: String(porEtapa.fila.length), detalhe: 'contatos, vencimentos e justificativas', cor: porEtapa.fila.some((l) => l.fila?.grupo === 'atrasados') ? 'text-destructive' : undefined },
    { id: 'negociacao', rotulo: 'Em negociação', valor: String(porEtapa.negociacao.length), detalhe: formatarMoeda(valorEmNegociacao) },
    { id: 'aguardando', rotulo: 'Aguardando recebimento', valor: String(porEtapa.aguardando.length), detalhe: `${formatarMoeda(porEtapa.aguardando.reduce((s, l) => s + (Number(l.o.total) || 0), 0))} · caixa, Pix e link` },
    { id: 'ganhos', rotulo: 'Fechados no mês', valor: String(resumo.ganhos), detalhe: formatarMoeda(resumo.valorGanhos) },
    { id: 'perdidos', rotulo: 'Perdidos no mês', valor: String(resumo.perdidos), detalhe: formatarMoeda(resumo.valorPerdidos) },
    { id: 'todos', rotulo: 'Todos', valor: String(porEtapa.todos.length), detalhe: 'encerrados conforme o período' },
  ]
  const comPeriodo = !buscando && (etapa === 'ganhos' || etapa === 'perdidos' || etapa === 'todos')
  const rotuloDaEtapa = etapas.find((e) => e.id === etapa)?.rotulo ?? ''

  const vazio =
    buscando
      ? 'Nenhum orçamento encontrado com essa busca. Fechados e perdidos mais antigos aparecem ao escolher um período maior na etapa “Todos”.'
      : etapa === 'fila'
        ? 'Nada para fazer hoje: nenhum contato agendado ou atrasado, nenhum orçamento vencendo e nenhum vencido sem justificativa.'
        : etapa === 'negociacao'
          ? 'Nenhum orçamento em negociação. Comece por “Novo orçamento”.'
          : etapa === 'aguardando'
            ? 'Nenhum orçamento aguardando recebimento. Aparecem aqui os pedidos fechados que o cliente ainda não pagou no caixa e os orçamentos com Pix (QR Code) ou link de cartão enviado ao cliente.'
            : etapa === 'ganhos'
              ? 'Nenhum pedido recebido no período. Os pedidos fechados que ainda não foram pagos estão em “Aguardando recebimento”.'
              : etapa === 'perdidos'
                ? 'Nenhum orçamento perdido no período.'
                : 'Nenhum orçamento.'

  const painel = selecionada ? (
    <PainelDoOrcamento
      orcamento={selecionada.o}
      situacao={selecionada.situacao}
      motivoNaFila={selecionada.fila?.texto ?? ''}
      aguardando={selecionada.aguardando}
      hoje={hoje}
      mostrarVendedor={variosVendedores}
      podeFecharPedido={podeFechar}
      podeReceber={podeReceberAqui}
      ocupado={ocupadoId === selecionada.o.id}
      pedirFocoContato={pedirFocoContato}
      aoSalvarContato={(texto, proximoContato) => salvarContato(selecionada.o, texto, proximoContato)}
      aoAbrir={() => roteador.push(`/orcamentos/${selecionada.o.id}`)}
      aoEnviar={() => enviarAoCliente(selecionada.o)}
      aoFecharPedido={() => setConfirmarFinalizar(selecionada.o.id)}
      aoReceber={() => receber(selecionada.o)}
      aoNaoFechou={() => abrirPerda(selecionada.o)}
      aoReabrir={() => {
        setReabrir(selecionada.o)
        setErroModal('')
      }}
      aoCancelarRecebimento={() => selecionada.aguardando && setCancelarRecebimento({ o: selecionada.o, a: selecionada.aguardando })}
    />
  ) : null

  return (
    <div className="min-w-0 space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <div className="mr-auto">
          <TituloPagina caminho="Vendas > Orçamentos">Orçamentos</TituloPagina>
        </div>
        <div className="w-full sm:w-72 print:hidden">
          <CampoBuscaLista nomeCampo="busca-lista-orcamentos" rotulo="Busca" placeholder="Nº, cliente ou CPF/CNPJ" value={busca} onChange={(evento) => setBusca(evento.target.value)} />
        </div>
        {variosVendedores && (
          <div className="w-full space-y-1.5 sm:w-56 print:hidden">
            <Label htmlFor="filtro-vendedor">Vendedor</Label>
            <select id="filtro-vendedor" name="filtro-vendedor" className={classesCampoLista} value={vendedorFiltro} onChange={(e) => setVendedorFiltro(e.target.value)}>
              <option value="">Todos os vendedores</option>
              {vendedores.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.nome}
                </option>
              ))}
            </select>
          </div>
        )}
        {podeCriar && (
          <Button type="button" variant="outline" name="copiar-orcamento-outro-vendedor" className="print:hidden" onClick={() => setCopiarAberto(true)}>
            <Copy className="mr-1 inline size-4" aria-hidden />
            Copiar de outro vendedor
          </Button>
        )}
        <BotaoPrimario type="button" name="novo-orcamento" className="print:hidden" onClick={() => roteador.push('/orcamentos/novo')}>
          <Plus className="mr-1 inline size-4" aria-hidden />
          Novo orçamento
        </BotaoPrimario>
      </div>

      <section aria-label="Meta e resultado do mês" className="grid divide-y divide-border rounded-lg border border-border bg-card md:grid-cols-2 md:divide-x md:divide-y-0 xl:grid-cols-[1.5fr_1fr_1fr_1fr]" data-testid="resumo-do-mes">
        <div className="p-4">
          <div className="flex items-center justify-between gap-3">
            <p className="text-xs text-muted-foreground">Minha meta do mês</p>
            <MinhaComissao />
          </div>
          {meta ? (
            <>
              <p className="text-xl font-semibold tabular-nums">
                {formatarMoeda(meta.realizado)}{' '}
                <span className="text-sm font-normal text-muted-foreground">
                  de {formatarMoeda(meta.meta!)} · {(meta.percentual ?? 0).toLocaleString('pt-BR')}%
                </span>
              </p>
              <div
                className="my-2 h-2.5 overflow-hidden rounded-full bg-muted"
                role="progressbar"
                aria-label="Percentual da meta alcançado"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={Math.min(100, meta.percentual ?? 0)}
              >
                <div className={cn('h-full rounded-full', (meta.percentual ?? 0) >= 100 ? 'bg-emerald-600' : (meta.percentual ?? 0) >= 70 ? 'bg-amber-500' : 'bg-destructive')} style={{ width: `${Math.min(100, meta.percentual ?? 0)}%` }} />
              </div>
              <p className="text-xs text-muted-foreground">
                {faltaDaMeta <= 0 ? 'Meta batida.' : `Faltam ${formatarMoeda(faltaDaMeta)}${meta.faltaPorDia ? ` · ${formatarMoeda(meta.faltaPorDia)} por dia até o fim do mês` : ''}.`}{' '}
                <button type="button" name="ver-detalhes-meta" className="underline" aria-expanded={metaAberta} onClick={() => setMetaAberta((v) => !v)}>
                  {metaAberta ? 'Ocultar detalhes' : 'Ver detalhes'}
                </button>
              </p>
            </>
          ) : (
            <p className="mt-1 text-sm text-muted-foreground">Nenhuma meta cadastrada para você neste mês.</p>
          )}
        </div>
        <div className="p-4">
          <p className="text-xs text-muted-foreground">Em negociação</p>
          <p className="text-xl font-semibold tabular-nums">{formatarMoeda(valorEmNegociacao)}</p>
          <p className="text-xs text-muted-foreground">{fraseCarteira || (porEtapa.negociacao.length === 1 ? '1 orçamento em aberto' : `${porEtapa.negociacao.length} orçamentos em aberto`)}</p>
        </div>
        <div className="p-4">
          <p className="text-xs text-muted-foreground">Conversão no mês</p>
          <p className="text-xl font-semibold tabular-nums">{resumo.conversao == null ? '—' : `${resumo.conversao}%`}</p>
          <p className="text-xs text-muted-foreground">
            {resumo.ganhos} {resumo.ganhos === 1 ? 'fechado' : 'fechados'} · {resumo.perdidos} {resumo.perdidos === 1 ? 'perdido' : 'perdidos'}
          </p>
        </div>
        <div className="p-4">
          <p className="text-xs text-muted-foreground">Principal motivo de perda no mês</p>
          <p className="mt-1 font-semibold">{resumo.principalMotivo ? rotuloMotivo(resumo.principalMotivo.motivo) : '—'}</p>
          <p className="text-xs text-muted-foreground">
            {resumo.principalMotivo ? `${resumo.principalMotivo.quantidade} de ${resumo.perdidos} ${resumo.perdidos === 1 ? 'perdido' : 'perdidos'} no mês` : 'Nenhum orçamento perdido no mês.'}
          </p>
        </div>
      </section>
      {metaAberta ? <ReguaMetaVendedor dados={minhaMeta} /> : null}

      <QuadroPixAguardando />

      <QuadroLinksCartao />

      <nav aria-label="Etapas dos orçamentos" className="grid grid-cols-2 gap-2 md:grid-cols-3 xl:grid-cols-6">
        {etapas.map((e) => {
          const ativa = !buscando && etapa === e.id
          return (
            <button
              key={e.id}
              type="button"
              name={`etapa-${e.id}`}
              aria-pressed={ativa}
              onClick={() => {
                setBusca('')
                mudarEtapa(e.id)
              }}
              className={cn('rounded-lg border p-3 text-left hover:bg-muted/50', ativa ? 'border-2 border-primary bg-primary/5' : 'border-border bg-card')}
            >
              <span className={cn('block text-xs', e.cor ?? 'text-muted-foreground')}>{e.rotulo}</span>
              <span className="block text-xl font-semibold tabular-nums">{e.valor}</span>
              <span className="block text-xs text-muted-foreground">{e.detalhe}</span>
            </button>
          )
        })}
      </nav>

      {aviso ? (
        <p className="text-sm text-primary" role="status">
          {aviso}
        </p>
      ) : null}
      {erroListaAguardando ? (
        <p className="text-sm text-destructive" role="alert" id="erro-aguardando-recebimento">
          {erroListaAguardando}
        </p>
      ) : null}
      {erro ? (
        <p className="text-sm text-destructive" role="alert">
          {erro}
        </p>
      ) : null}

      <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_420px]">
        <section aria-label={buscando ? 'Resultado da busca' : rotuloDaEtapa} className="min-w-0 overflow-hidden rounded-lg border border-border bg-card" data-testid="lista-orcamentos">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-2.5">
            <h2 className="text-sm font-semibold">
              {buscando ? `Resultado da busca em todas as etapas (${lista.length})` : `${TITULO_DA_LISTA[etapa]} (${lista.length})`}
            </h2>
            {comPeriodo ? (
              <div className="flex items-center gap-2">
                <Label htmlFor="filtro-periodo" className="text-xs text-muted-foreground">
                  Fechados e perdidos de
                </Label>
                <select id="filtro-periodo" name="filtro-periodo" className={classesCampoLista + ' w-auto'} value={periodo} onChange={(e) => setPeriodo(e.target.value as PeriodoPainel)}>
                  {PERIODOS_PAINEL.map((p) => (
                    <option key={p.valor} value={p.valor}>
                      {p.rotulo}
                    </option>
                  ))}
                </select>
              </div>
            ) : null}
          </div>

          {carregando ? (
            <p className="px-4 py-6 text-sm text-muted-foreground">Carregando…</p>
          ) : lista.length === 0 ? (
            <p className="px-4 py-6 text-sm text-muted-foreground">{vazio}</p>
          ) : emGrupos ? (
            GRUPOS_DA_FILA.map((grupo) => {
              const doGrupo = lista.filter((l) => l.fila?.grupo === grupo)
              if (doGrupo.length === 0) return null
              return (
                <div key={grupo} data-testid={`fila-${grupo}`}>
                  <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-border bg-muted/40 px-4 py-2">
                    <h3 className={cn('text-sm font-semibold', COR_DO_GRUPO[grupo])}>
                      {ROTULO_GRUPO_FILA[grupo].titulo} · {doGrupo.length}
                    </h3>
                    <span className="text-xs text-muted-foreground">{ROTULO_GRUPO_FILA[grupo].ajuda}</span>
                  </div>
                  <ul>{doGrupo.map(linhaDaLista)}</ul>
                </div>
              )
            })
          ) : (
            <>
              <ul>{visiveis.map(linhaDaLista)}</ul>
              {lista.length > visiveis.length ? (
                <div className="border-t border-border px-4 py-3">
                  <Button type="button" variant="outline" name="mostrar-mais-orcamentos" onClick={() => setLimite((n) => n + LINHAS_POR_VEZ)}>
                    Mostrar mais {Math.min(LINHAS_POR_VEZ, lista.length - visiveis.length)} (faltam {lista.length - visiveis.length})
                  </Button>
                </div>
              ) : null}
            </>
          )}
        </section>

        {telaLarga ? (
          <aside aria-label="Orçamento escolhido" className="sticky top-4 max-h-[calc(100vh-2rem)] overflow-y-auto rounded-lg border border-border bg-card p-4">
            {painel ?? <p className="text-sm text-muted-foreground">Clique num orçamento da lista para ver o resumo, registrar contato e agir.</p>}
          </aside>
        ) : null}
      </div>

      {!telaLarga ? (
        <Modal
          aberto={!!selecionadoId && !!selecionada}
          aoFechar={() => setSelecionadoId(null)}
          titulo={selecionada ? `Orçamento ${selecionada.o.numero}` : ''}
          descricao={selecionada?.o.clienteNome}
          largura="lg"
          rodape={
            <Button type="button" variant="outline" name="fechar-painel-orcamento" onClick={() => setSelecionadoId(null)}>
              Fechar
            </Button>
          }
        >
          {painel}
        </Modal>
      ) : null}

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
        aberto={!!perda}
        aoFechar={() => !enviando && setPerda(null)}
        titulo={perda ? `Por que o orçamento ${perda.numero} não fechou?` : ''}
        descricao="A justificativa é obrigatória e fica no histórico. Ajuda a entender por que as vendas se perdem."
        largura="lg"
        camada="superior"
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
        descricao="O orçamento volta para “Em negociação”."
        largura="md"
        camada="superior"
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

      <ModalFecharPedido
        orcamentoId={confirmarFinalizar}
        aoFechar={fecharPopupDoPedido}
        aoConfirmar={(combinado) => (confirmarFinalizar ? executarFinalizar(confirmarFinalizar, combinado) : Promise.resolve(''))}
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
        aoLiberar={async (liberacao) => {
          if (liberacaoPendente) await executarFinalizar(liberacaoPendente.id, liberacaoPendente.combinado, liberacao)
        }}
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
