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
import { Copy, FileText, History, MessageSquarePlus, Plus, RotateCcw, ShoppingCart, ThumbsDown } from 'lucide-react'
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
import { classesCampo } from '@/components/ui/classes-campo'
import { usePermissao } from '@/hooks/use-permissao'
import { useSessaoDoUsuario } from '@/components/compartilhado/sessao-do-usuario'
import { extrairMensagemApi } from '@/lib/extrair-mensagem-api'
import { somenteDigitos, textosContemTodosTermos } from '@/lib/normalizar-busca'
import { nomeCurto } from '@/lib/nome-curto'
import { formatarDataCivil } from '@/lib/orcamento-layout'
import { descreverAlteracoes, type AlteracaoPreco } from '@/lib/vendas/reabrir-orcamento'
import { formatarMoeda } from '@/lib/pedido-compra-shared'
import { clienteHttp } from '@/services/api'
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
type Visao = 'abertos' | 'agendados' | 'vencidos' | 'ganhos' | 'perdidos' | 'todos'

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
  const [copiarAberto, setCopiarAberto] = useState(false)
  const [busca, setBusca] = useState('')
  const [orcamentos, setOrcamentos] = useState<Orcamento[]>([])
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
  const hoje = hojeIso()

  const carregar = useCallback(() => {
    setCarregando(true)
    setErro('')
    return clienteHttp
      .get<{ orcamentos: Orcamento[] }>('/orcamentos')
      .then(({ data }) => setOrcamentos(data.orcamentos))
      .catch((falha: unknown) => setErro(extrairMensagemApi(falha, 'Não foi possível carregar os orçamentos.')))
      .finally(() => setCarregando(false))
  }, [])

  useEffect(() => {
    void carregar()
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

  const comSituacao = useMemo(
    () => visiveis.map((o) => ({ o, situacao: situacaoCrm(o, hoje), crm: crmDo(o), proximo: proximoContatoAgendado(o, hoje) })),
    [visiveis, hoje]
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
      // Aba "Em aberto": os que têm contato agendado ficam só na aba "Contato agendado".
      abertosSemAgenda: negociacao.filter((x) => !x.proximo).length,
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
    const alvo: Record<Exclude<Visao, 'abertos' | 'agendados' | 'todos'>, SituacaoCrm> = { vencidos: 'vencido', ganhos: 'ganho', perdidos: 'perdido' }
    if (visao === 'abertos') return comSituacao.filter((x) => x.situacao === 'negociacao' && !x.proximo)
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
      setAviso('Pedido fechado. O orçamento foi para “Fechados”.')
      await carregar()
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
   * Ações numa linha só: a principal (Fechar pedido) com texto; as demais como ícones com nome
   * acessível (aria-label) e dica ao passar o mouse (title).
   */
  function Acoes({ o, situacao }: { o: Orcamento; situacao: SituacaoCrm }) {
    const icone = 'size-8 shrink-0'
    return (
      <div className="flex flex-nowrap items-center gap-1">
        {podeAprovar && situacao === 'negociacao' && (
          <Button
            type="button"
            size="sm"
            className="shrink-0 whitespace-nowrap"
            name={`fechar-pedido-${o.numero}`}
            disabled={finalizandoId === o.id}
            onClick={() => setConfirmarFinalizar({ id: o.id, numero: o.numero })}
          >
            <ShoppingCart className="mr-1 size-4" aria-hidden="true" />
            {finalizandoId === o.id ? 'Fechando…' : 'Fechar pedido'}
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
          <CampoBuscaLista
            nomeCampo="busca-lista-orcamentos"
            rotulo="Busca"
            className="sm:max-w-xs"
            placeholder="Nº, cliente ou CPF/CNPJ"
            value={busca}
            onChange={(evento) => setBusca(evento.target.value)}
          />
          {variosVendedores && (
            <div className="space-y-1">
              <label htmlFor="filtro-vendedor" className="text-sm font-medium">
                Vendedor
              </label>
              <select id="filtro-vendedor" name="filtro-vendedor" className={classesCampo} value={vendedorFiltro} onChange={(e) => setVendedorFiltro(e.target.value)}>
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

        <Abas abas={abasVisao} abaAtiva={visao} aoMudar={(id) => setVisao(id as Visao)} />

        {aviso ? (
          <p className="my-3 text-sm text-primary" role="status">
            {aviso}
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
                ? 'Nenhum orçamento em aberto sem contato agendado. Os agendados estão na aba "Contato agendado".'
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
                {filtrados.map(({ o, situacao, crm, proximo }) => (
                  <tr key={o.id} className="border-b border-border/70 align-middle">
                    <td className="px-2 py-3 font-medium">{o.numero}</td>
                    <td className="px-2 py-3">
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
                      <BadgeStatus variante={VARIANTE_SITUACAO[situacao]}>{ROTULO_SITUACAO_CRM[situacao]}</BadgeStatus>
                      {crm.perda && (
                        <p className="mt-1 max-w-xs text-xs text-muted-foreground">
                          {rotuloMotivo(crm.perda.motivo)}: {crm.perda.detalhe}
                        </p>
                      )}
                    </td>
                    <td className="px-2 py-3 text-right tabular-nums">{formatarMoeda(o.total)}</td>
                    <td className="px-2 py-3">
                      <Acoes o={o} situacao={situacao} />
                    </td>
                  </tr>
                ))}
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
