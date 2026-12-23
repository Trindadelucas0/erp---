'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Check, HandCoins, Lock, Printer, Search } from 'lucide-react'
import { ComprovanteRecebimento } from '@/components/receber-pagamento/comprovante-recebimento'
import { ProtegerRota } from '@/components/compartilhado/proteger-rota'
import { useSessaoDoUsuario } from '@/components/compartilhado/sessao-do-usuario'
import { BadgeStatus } from '@/components/ui/badge-status'
import { BotaoPrimario } from '@/components/ui/botao-primario'
import { Button } from '@/components/ui/button'
import { CardPadrao } from '@/components/ui/card-padrao'
import { InputPadrao } from '@/components/ui/input-padrao'
import { TituloPagina } from '@/components/ui/titulo-pagina'
import { Modal } from '@/components/ui/modal'
import { DetalheNota } from '@/components/notas-fiscais/detalhe-nota'
import type { NotaFiscal } from '@/lib/notas-fiscais'
import { useLiberacao, usePermissao } from '@/hooks/use-permissao'
import { extrairMensagemApi } from '@/lib/extrair-mensagem-api'
import {
  CHAVE_AVISO,
  FORMAS_PAGAMENTO_UI,
  FORMA_CREDITO_CLIENTE,
  fraseSeparacoes,
  rotuloFormaPagamento,
  type FormaPagamentoUi,
} from '@/lib/receber-pagamento-desenvolvimento'
import {
  formaPadraoDoOrcamento,
  formatarMoeda,
  itensDoOrcamento,
  parcelasOferecidas,
  totalLinhaOrcamento,
  type OrcamentoListaReceber,
  type OrcamentoRecebimento,
} from '@/lib/receber-pagamento-orcamento'
import { custoConhecido, normalizarRegrasPagamento, recusaFormaMaisCara, recusaFormaNoCaixa } from '@/lib/financeiro/regras-pagamento'
import {
  CONFIGURACAO_TEF_PADRAO,
  TEXTO_ESTADO_TEF,
  formaUsaTef,
  normalizarConfiguracaoTef,
  type ConfiguracaoTef,
  type DadosTef,
  type EstadoTef,
} from '@/lib/financeiro/tef'
import { criarClienteTef, novoIdTransacaoTef } from '@/lib/tef/cliente-tef'
import { ICONE_DA_FORMA } from '@/components/receber-pagamento/icone-da-forma'
import { PixQrCodeDoCaixa, type PixDoCaixa } from '@/components/receber-pagamento/pix-qr-code'
import { classesCampo, classesCampoLista } from '@/components/ui/classes-campo'
import { nomeDoVendedor } from '@/lib/orcamento-layout'
import { useVendedores } from '@/hooks/use-vendedores'
import { AVISO_VENDA_GRAVADA_SEM_RESPOSTA, AVISO_VENDA_INCERTA, situacaoDaVendaAposFalha } from '@/lib/venda-apos-falha'
import { clienteHttp } from '@/services/api'
import { cn } from '@/lib/utils'
import { TurnoCaixaCard, type TurnoCaixa } from '@/components/receber-pagamento/turno-caixa'
import {
  PagamentoDividido,
  cartaoDaParte,
  conferirPartesNaTela,
  lerReais,
  parteVazia,
  type ParteTela,
} from '@/components/receber-pagamento/pagamento-dividido'
import {
  calcularRecebiveisCartao,
  cartaoAceitaParcelas,
  cartaoDaBandeira,
  escolherCartao,
  rotuloCartao,
  tipoCartaoDaForma,
  type ConfigCartao,
  type RecebiveisCartao,
} from '@/lib/financeiro/recebimento-cartao'
import { rotuloCombinado } from '@/lib/vendas/combinado-pagamento'
import { rotuloBancoParametro } from '@/lib/parametros-boleto'

type FinanceiroDaVenda = {
  turnoCaixa: { numero: number } | null
  cartoes: (RecebiveisCartao & { nome: string })[]
  boletos: { codigo: string; vencimento: string; valor: number; linhaDigitavel: string; situacao?: string; banco?: string | null; simulado?: boolean; erro?: string }[]
}

function dataBr(iso: string) {
  const [a, m, d] = iso.slice(0, 10).split('-')
  return `${d}/${m}/${a}`
}

function hojeIsoLocal() {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

const arred2 = (v: number) => Math.round(v * 100) / 100
const reaisBr = (v: number) => v.toFixed(2).replace('.', ',')

/** Texto do que o recebimento gerou no financeiro (turno, recebíveis do cartão, boletos). */
function fraseFinanceiro(f: FinanceiroDaVenda | undefined): string {
  if (!f) return ''
  const partes: string[] = []
  if (f.turnoCaixa) partes.push(`Dinheiro lançado no turno do caixa nº ${f.turnoCaixa.numero}.`)
  for (const cartao of f.cartoes ?? []) {
    const datas = cartao.parcelas.map((p) => `${dataBr(p.vencimento)} ${formatarMoeda(p.valorLiquido)}`).join('; ')
    partes.push(
      `Cartão ${cartao.nome} (${formatarMoeda(cartao.totalBruto)}): ${cartao.parcelas.length} conta(s) a receber da adquirente, retenção ${formatarMoeda(cartao.totalRetido)}, líquido ${formatarMoeda(cartao.totalLiquido)} (${datas}).`
    )
  }
  if (f.boletos.length) {
    const descrever = (b: FinanceiroDaVenda['boletos'][number]) => `${b.codigo} vence ${dataBr(b.vencimento)} ${formatarMoeda(b.valor)}`
    // Boleto de teste (banco sem integração) x boleto registrado no banco de verdade.
    const deTeste = f.boletos.filter((b) => b.simulado !== false)
    const emitidos = f.boletos.filter((b) => b.simulado === false && (b.situacao === 'emitido' || b.situacao === 'pago'))
    const aCaminho = f.boletos.filter((b) => b.simulado === false && (b.situacao === 'processando' || b.situacao === 'pendente'))
    const comFalha = f.boletos.filter((b) => b.simulado === false && b.situacao === 'falha')
    const ondeVer = 'Configurações › Integrações › Bancos (Boletos emitidos)'
    if (deTeste.length) partes.push(`Boleto(s) de teste gerado(s): ${deTeste.map((b) => `${descrever(b)}, linha ${b.linhaDigitavel}`).join('; ')}.`)
    if (emitidos.length) {
      partes.push(`Boleto(s) emitido(s) no ${rotuloBancoParametro(emitidos[0].banco)}: ${emitidos.map((b) => `${descrever(b)}, linha ${b.linhaDigitavel}`).join('; ')}. O PDF fica em ${ondeVer}.`)
    }
    if (aCaminho.length) {
      partes.push(`Boleto(s) ainda em processamento no banco: ${aCaminho.map(descrever).join('; ')}. Em instantes a linha digitável e o PDF aparecem em ${ondeVer}.`)
    }
    if (comFalha.length) {
      partes.push(`ATENÇÃO: a venda foi gravada, mas o banco não emitiu o(s) boleto(s): ${comFalha.map((b) => `${descrever(b)} — ${b.erro ?? 'erro do banco'}`).join('; ')}. Tente de novo em ${ondeVer}.`)
    }
  }
  return partes.join(' ')
}

/**
 * Opção do grupo "Forma de pagamento": um cartão com ícone e a situação escrita. O rádio nativo
 * continua lá (fora da vista), ligado ao rótulo — teclado e leitor de tela funcionam igual.
 */
function OpcaoForma({
  id,
  rotulo,
  nota,
  marcada,
  bloqueada,
  destaque,
  larga,
  aoEscolher,
}: {
  /** Forma negociada no orçamento: linha inteira, no topo, com a situação em selo. */
  destaque?: boolean
  /** Ocupa a linha inteira, com borda tracejada (dividir o pagamento). */
  larga?: boolean
  id: string
  rotulo: string
  /** Situação da forma: negociada, bloqueada (com o motivo curto), saldo… */
  nota?: string
  marcada: boolean
  bloqueada?: boolean
  aoEscolher: () => void
}) {
  const valor = id.replace('receber-forma-', '')
  const Icone = bloqueada ? Lock : ICONE_DA_FORMA[valor] ?? HandCoins
  return (
    <label
      htmlFor={id}
      className={cn(
        'relative flex min-h-12 cursor-pointer items-center gap-3 rounded-lg border border-border px-3 py-2.5 text-sm transition-colors',
        'has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring',
        (destaque || larga) && 'sm:col-span-2',
        destaque && 'border-primary/60 max-sm:flex-wrap',
        larga && !marcada && 'border-dashed',
        !bloqueada && !marcada && 'hover:bg-muted/50',
        marcada && 'border-primary bg-primary/5 ring-1 ring-primary',
        bloqueada && 'cursor-not-allowed bg-muted/40 text-muted-foreground'
      )}
    >
      <input type="radio" id={id} name="receber-forma" value={valor} className="sr-only" checked={marcada} disabled={bloqueada} onChange={aoEscolher} />
      <span
        className={cn(
          'flex size-9 shrink-0 items-center justify-center rounded-md',
          marcada ? 'bg-primary text-primary-foreground' : bloqueada ? 'bg-muted text-muted-foreground' : 'bg-muted text-foreground'
        )}
        aria-hidden
      >
        <Icone className="size-5" />
      </span>
      <span className={cn('min-w-0 flex-1', destaque && 'max-sm:basis-[60%]')}>
        <span className={cn('block font-medium', destaque && 'text-base font-semibold')}>{rotulo}</span>
        {nota && !destaque ? <span className={cn('block text-xs', bloqueada ? 'text-destructive' : 'text-muted-foreground')}>{nota}</span> : null}
      </span>
      {destaque && nota ? <span className="shrink-0 rounded-full bg-primary/10 px-2.5 py-0.5 text-xs font-semibold text-primary">{nota}</span> : null}
      {marcada ? (
        <span className="flex shrink-0 items-center gap-1 text-xs font-semibold text-primary max-sm:ml-auto">
          <Check className="size-4" aria-hidden />
          Escolhida
        </span>
      ) : null}
    </label>
  )
}

function ConteudoDaPagina() {
  const vendedores = useVendedores()
  const { perfil } = useSessaoDoUsuario()
  const podeCriar = usePermissao('vendas:create')
  const liberacaoTurno = useLiberacao('receber-pagamento', 'turno')
  const podeOperarTurno = podeCriar && liberacaoTurno
  const [lista, setLista] = useState<OrcamentoListaReceber[]>([])
  const [filtro, setFiltro] = useState('')
  const [selecionadoId, setSelecionadoId] = useState<string | null>(null)
  const [detalhe, setDetalhe] = useState<OrcamentoRecebimento | null>(null)
  const [forma, setForma] = useState<FormaPagamentoUi>('dinheiro')
  const [valorRecebido, setValorRecebido] = useState('')
  const [erro, setErro] = useState('')
  const [erroReceber, setErroReceber] = useState('')
  const [carregando, setCarregando] = useState(true)
  const [carregandoDetalhe, setCarregandoDetalhe] = useState(false)
  const [gravando, setGravando] = useState(false)
  const [aviso, setAviso] = useState('')
  const [ultimaFormaPaga, setUltimaFormaPaga] = useState<string | null>(null)
  const [notaEmitida, setNotaEmitida] = useState<NotaFiscal | null>(null)
  const [turnoAberto, setTurnoAberto] = useState<TurnoCaixa | null>(null)
  const [versaoTurno, setVersaoTurno] = useState(0)
  const [cartoes, setCartoes] = useState<ConfigCartao[]>([])
  const [cartaoId, setCartaoId] = useState('')
  const [dividir, setDividir] = useState(false)
  const [partes, setPartes] = useState<ParteTela[]>([])
  // Forma "Crédito do cliente" sozinha: o crédito cobre o pedido inteiro.
  const [pagaComCredito, setPagaComCredito] = useState(false)
  // Parcelas do cartão de crédito (o valor é o do orçamento em qualquer parcela).
  const [parcelas, setParcelas] = useState<number | null>(null)
  // TEF (pinpad): configuração, situação da transação e contingência (maquininha avulsa).
  const [configTef, setConfigTef] = useState<ConfiguracaoTef>(CONFIGURACAO_TEF_PADRAO)
  const [estadoTef, setEstadoTef] = useState<EstadoTef>('ocioso')
  const [mensagemTef, setMensagemTef] = useState('')
  const [transacaoTef, setTransacaoTef] = useState<string | null>(null)
  const [semTef, setSemTef] = useState(false)
  const [comprovanteTef, setComprovanteTef] = useState('')
  // Itens do orçamento ficam escondidos até o caixa pedir (tela mais limpa).
  const [mostrarItens, setMostrarItens] = useState(false)
  // Combinado com o vendedor: as outras formas ficam escondidas até o cliente mudar de ideia.
  const [mudouAForma, setMudouAForma] = useState(false)
  const clienteTef = useMemo(() => criarClienteTef(configTef), [configTef])

  useEffect(() => {
    clienteHttp
      .get<{ cartoes: ConfigCartao[] }>('/cartoes-pagamento')
      .then(({ data }) => setCartoes(data.cartoes ?? []))
      .catch(() => setCartoes([]))
    clienteHttp
      .get<{ tef: ConfiguracaoTef }>('/receber-pagamento/tef')
      .then(({ data }) => setConfigTef(normalizarConfiguracaoTef(data.tef)))
      .catch(() => setConfigTef(CONFIGURACAO_TEF_PADRAO))
  }, [])

  // Pix por QR Code (Configurações › Integrações › Bancos): o caixa gera o QR Code e o banco confirma.
  const [pixCaixa, setPixCaixa] = useState<{ ativo: boolean; motivo: string; simulado?: boolean }>({ ativo: false, motivo: '' })
  const [linkCartao, setLinkCartao] = useState<{ ativo: boolean; motivo: string; simulado: boolean } | null>(null)
  const [pixQr, setPixQr] = useState<PixDoCaixa | null>(null)
  const [pixSemQr, setPixSemQr] = useState(false)
  const [pixSemQrMotivo, setPixSemQrMotivo] = useState('')
  const [pixRodada, setPixRodada] = useState(0)
  // Dividido já pago: as partes com os valores, para o comprovante.
  const [partesPagas, setPartesPagas] = useState<{ rotulo: string; valor: number }[]>([])
  // TEF no pagamento dividido: qual parte está no pinpad agora.
  const [parteNoPinpad, setParteNoPinpad] = useState<number | null>(null)
  useEffect(() => {
    clienteHttp
      .get<{ ativo: boolean; motivo: string; simulado?: boolean }>('/receber-pagamento/pix')
      .then(({ data }) => setPixCaixa({ ativo: data.ativo === true, motivo: data.motivo ?? '', simulado: data.simulado === true }))
      .catch(() => setPixCaixa({ ativo: false, motivo: '' }))
    clienteHttp
      .get<{ ativo: boolean; motivo: string; simulado?: boolean }>('/receber-pagamento/link-cartao')
      .then(({ data }) => setLinkCartao({ ativo: data.ativo === true, motivo: data.motivo ?? '', simulado: data.simulado === true }))
      .catch(() => setLinkCartao(null))
  }, [])

  /** Volta o TEF e o QR Code do Pix ao estado inicial (troca de forma ou de orçamento). */
  function zerarTef() {
    setPixQr(null)
    setPixSemQr(false)
    setPixSemQrMotivo('')
    setParteNoPinpad(null)
    setPixRodada((n) => n + 1)
    setEstadoTef('ocioso')
    setMensagemTef('')
    setTransacaoTef(null)
    setSemTef(false)
    setComprovanteTef('')
  }

  const empresaNome = useMemo(() => {
    const empresaId = typeof window !== 'undefined' ? localStorage.getItem('empresaAtivaId') : null
    const empresas = perfil?.empresas ?? []
    const ativa = empresas.find((e) => e.company.id === empresaId) ?? empresas[0]
    return ativa?.company.name ?? 'Empresa'
  }, [perfil])

  const carregar = useCallback(() => {
    setCarregando(true)
    setErro('')
    clienteHttp
      .get<{ orcamentos: OrcamentoListaReceber[] }>('/receber-pagamento/a-receber')
      .then((aReceber) => setLista(aReceber.data.orcamentos ?? []))
      .catch((falha: unknown) => {
        setErro(extrairMensagemApi(falha, 'Não foi possível carregar os orçamentos.'))
      })
      .finally(() => setCarregando(false))
  }, [])

  useEffect(() => {
    const texto = sessionStorage.getItem(CHAVE_AVISO)
    if (texto) {
      sessionStorage.removeItem(CHAVE_AVISO)
      setAviso(texto)
    }
    carregar()
  }, [carregar])

  const filtrados = useMemo(() => {
    const termo = filtro.trim().toLowerCase()
    if (!termo) return lista
    const digitos = termo.replace(/\D/g, '')
    return lista.filter(
      (item) =>
        item.numero.toLowerCase().includes(termo) ||
        item.clienteNome.toLowerCase().includes(termo) ||
        // CNPJ/CPF: a partir de 3 dígitos, com ou sem pontuação.
        (digitos.length >= 3 && String(item.clienteDocumento ?? '').replace(/\D/g, '').includes(digitos))
    )
  }, [filtro, lista])
  const totalDaLista = useMemo(() => arred2(filtrados.reduce((s, item) => s + (Number(item.total) || 0), 0)), [filtrados])
  // Tela estreita: o pagamento fica embaixo da lista; ao abrir um orçamento, leva a pessoa até ele.
  const painelRef = useRef<HTMLDivElement>(null)
  const detalheId = detalhe?.id
  useEffect(() => {
    if (!detalheId || carregandoDetalhe || window.matchMedia?.('(min-width: 1280px)').matches) return
    painelRef.current?.scrollIntoView?.({ block: 'start' })
  }, [detalheId, carregandoDetalhe])

  const itemAberto = useMemo(() => lista.find((item) => item.id === selecionadoId) ?? null, [lista, selecionadoId])

  // ─── Regras de custo da forma (Parâmetros de vendas) ───────────────────────
  const regras = useMemo(() => normalizarRegrasPagamento(detalhe?.regrasPagamento), [detalhe])
  const negociado = detalhe?.pagamentoNegociado ?? null
  const custos = detalhe?.custoCondicao ?? null
  const combinado = detalhe?.combinadoPagamento ?? null
  const hoje = hojeIsoLocal()
  /** Recusa (texto) se a forma/parcelas custa mais para a empresa que o negociado. */
  const maisCaraQueNegociado = useCallback(
    (f: string, n: number | null) => recusaFormaMaisCara(regras, negociado, custos, f, n),
    [regras, negociado, custos]
  )

  // O valor do pedido vem do orçamento e não muda no caixa, em nenhuma forma ou parcela.
  const totalAReceber = detalhe?.total ?? 0
  const percentualDoOrcamento = Number(detalhe?.ajusteCondicaoPercentual) || 0
  // Cartão: qual configuração (bandeira/adquirente) e, no crédito, em quantas parcelas.
  const tipoCartao = tipoCartaoDaForma(forma)
  const cartoesDoTipo = useMemo(() => cartoes.filter((c) => c.tipo === tipoCartao && c.ativo !== false), [cartoes, tipoCartao])
  const parcelasDoCredito = !pagaComCredito && forma === 'cartao_credito' ? parcelas ?? 1 : null
  const cartaoEscolhido = escolherCartao(cartoesDoTipo, cartaoId, parcelasDoCredito ?? 1)
  const opcoesParcelas = detalhe && forma === 'cartao_credito' ? parcelasOferecidas(detalhe, cartaoEscolhido?.taxas ?? []) : []
  // Forma que vai para o comprovante.
  const formaDoComprovante: string = pagaComCredito ? FORMA_CREDITO_CLIENTE : forma
  /** Recusa (texto) se a forma não é a da condição e não pode substituí-la (boleto, custo maior ou sem custo). */
  const foraDaCondicao = useCallback(
    (f: string, n: number | null) => (detalhe ? recusaFormaNoCaixa(regras, detalhe.formasPagamento, negociado, custos, f, n) : ''),
    [detalhe, regras, negociado, custos]
  )
  const recusaForma = foraDaCondicao(forma, parcelasDoCredito)
  // Custo para a empresa maior que o negociado (custos da condição): o vendedor ajusta o orçamento.
  const recusaMaisCara = detalhe ? maisCaraQueNegociado(forma, parcelasDoCredito) : ''

  /** Situação de cada forma no grupo: negociada, não aceita na condição ou mais cara que a negociada. */
  function situacaoDaForma(f: FormaPagamentoUi): { bloqueada: boolean; nota: string } {
    if (!detalhe) return { bloqueada: false, nota: '' }
    // Crédito: bloqueia o cartão inteiro só se nem em 1x ele cabe no negociado.
    const n = f === 'cartao_credito' ? 1 : null
    const fora = foraDaCondicao(f, n)
    if (fora && f === 'boleto') return { bloqueada: true, nota: 'Bloqueada: só quando a condição do orçamento é boleto.' }
    if (fora && custos && custoConhecido(custos, f, n) === null) return { bloqueada: true, nota: 'Bloqueada: sem condição cadastrada para esta forma.' }
    if (fora || maisCaraQueNegociado(f, n)) {
      return { bloqueada: true, nota: `Bloqueada: custa mais que o negociado (${negociado?.rotulo}).` }
    }
    if (negociado?.forma === f) return { bloqueada: false, nota: `Negociado no orçamento${f === 'cartao_credito' && negociado.parcelas ? ` (até ${negociado.parcelas}x)` : ''}` }
    return { bloqueada: false, nota: '' }
  }

  // Cartão: quanto fica retido pela adquirente.
  const previaCartao =
    tipoCartao && cartaoEscolhido && totalAReceber > 0 ? calcularRecebiveisCartao(cartaoEscolhido, totalAReceber, parcelasDoCredito ?? 1, hoje) : null
  const recusaCartao = !tipoCartao
    ? ''
    : !cartaoEscolhido
      ? `Nenhum cartão de ${tipoCartao === 'debito' ? 'débito' : 'crédito'} ativo. Cadastre em Configurações › Financeiro › Cartões de pagamento.`
      : previaCartao && 'erro' in previaCartao
        ? previaCartao.erro
        : ''
  const recusaDinheiro = forma === 'dinheiro' && !turnoAberto ? 'Abra o turno do caixa (no alto da tela) para receber em dinheiro.' : ''

  const recebidoEmDinheiro = lerReais(valorRecebido)
  const troco = forma === 'dinheiro' && Number.isFinite(recebidoEmDinheiro) ? Math.max(0, arred2(recebidoEmDinheiro - totalAReceber)) : 0

  // Pagamento dividido (até 3 formas): o mesmo total do orçamento.
  const totalDividido = totalAReceber
  const creditoDisponivel = detalhe?.creditoDisponivel ?? 0
  const creditoBloqueado = detalhe?.creditoBloqueado ?? 0
  const problemasDividido = useMemo(() => {
    if (!dividir || !detalhe) return []
    // Crédito do cliente vale em qualquer condição.
    const recusas = partes
      .map((p) => (p.forma === FORMA_CREDITO_CLIENTE ? '' : foraDaCondicao(p.forma, p.forma === 'cartao_credito' ? p.numeroParcelas : null)))
      .filter(Boolean)
    const { problemas } = conferirPartesNaTela(partes, totalDividido, cartoes, !!turnoAberto, hoje, creditoDisponivel, maisCaraQueNegociado)
    return [...new Set([...recusas, ...problemas])]
  }, [dividir, detalhe, partes, totalDividido, cartoes, turnoAberto, creditoDisponivel, maisCaraQueNegociado, foraDaCondicao, hoje])

  // Crédito do cliente neste pagamento e o saldo que continua com ele (baixa parcial).
  const creditoNasPartes = dividir && partes.some((p) => p.forma === FORMA_CREDITO_CLIENTE)
  const creditoNoPagamento = pagaComCredito
    ? totalDividido
    : dividir
      ? partes.reduce((s, p) => (p.forma === FORMA_CREDITO_CLIENTE && Number.isFinite(lerReais(p.valor)) ? s + lerReais(p.valor) : s), 0)
      : 0
  const saldoCreditoDepois = Math.max(0, arred2(creditoDisponivel - creditoNoPagamento))
  const creditoCobreTudo = creditoDisponivel + 0.005 >= totalDividido

  // Pix com o cliente (em aberto ou já pago): trocar de forma agora deixaria o cliente pagar duas vezes.
  const pixComCliente = pixQr?.situacao === 'ativa' || pixQr?.situacao === 'paga'
  function trocaBarradaPeloPix() {
    if (!pixComCliente) return false
    setErroReceber(
      pixQr?.situacao === 'paga'
        ? 'O cliente já pagou o Pix deste orçamento: conclua o recebimento com ele.'
        : 'Há um Pix em aberto com o cliente. Cancele o Pix (botão "Cancelar este Pix") antes de trocar a forma de pagamento.'
    )
    return true
  }

  function escolherForma(f: FormaPagamentoUi) {
    if (trocaBarradaPeloPix()) return
    setDividir(false)
    setPagaComCredito(false)
    setErroReceber('')
    zerarTef()
    setForma(f)
  }

  function escolherDividir() {
    if (trocaBarradaPeloPix()) return
    setDividir(true)
    setPagaComCredito(false)
    setErroReceber('')
    zerarTef()
    setPartes([{ ...parteVazia(forma), valor: '' }, parteVazia(forma === 'dinheiro' ? 'pix' : 'dinheiro')])
  }

  /**
   * Crédito do cliente como forma de pagamento. Cobre o pedido: paga sozinho (o que sobra
   * continua de crédito). Não cobre: vira a primeira parte e o resto vai na forma escolhida.
   */
  function usarCreditoDoCliente(orc: OrcamentoRecebimento, formaDoResto: FormaPagamentoUi, valorPedido?: number, aoAbrir = false) {
    const total = orc.total
    const disponivel = orc.creditoDisponivel ?? 0
    const valor = arred2(Math.min(valorPedido ?? disponivel, disponivel, total))
    // Ao abrir outro orçamento, o Pix que ainda está na memória da tela é do anterior: não trava este.
    if (!(valor > 0) || (!aoAbrir && trocaBarradaPeloPix())) return
    const resto = arred2(total - valor)
    setErroReceber('')
    if (resto <= 0) {
      setDividir(false)
      setPartes([])
      setPagaComCredito(true)
      return
    }
    setPagaComCredito(false)
    setDividir(true)
    setPartes([
      { ...parteVazia(FORMA_CREDITO_CLIENTE), valor: reaisBr(valor) },
      { ...parteVazia(formaDoResto), valor: reaisBr(resto) },
    ])
  }

  /** Preenche o pagamento como o cliente combinou com o vendedor (o caixa confere e recebe). */
  function aplicarCombinado(orc: OrcamentoRecebimento) {
    const combinadas = orc.combinadoPagamento?.partes ?? []
    if (!combinadas.length) return
    const [unica] = combinadas
    setErroReceber('')
    setMudouAForma(false)
    setPagaComCredito(combinadas.length === 1 && unica.forma === FORMA_CREDITO_CLIENTE)
    setDividir(combinadas.length > 1)
    setPartes(
      combinadas.length > 1
        ? combinadas.map((p) => ({ ...parteVazia(p.forma), valor: reaisBr(p.valor), numeroParcelas: p.numeroParcelas ?? 1, valorRecebido: p.trocoPara ? reaisBr(p.trocoPara) : '' }))
        : []
    )
    if (combinadas.length > 1 || unica.forma === FORMA_CREDITO_CLIENTE) return
    setForma(unica.forma)
    setParcelas(unica.numeroParcelas)
    setValorRecebido(reaisBr(unica.trocoPara ?? orc.total))
  }

  // TEF: o cartão passa no pinpad (salvo contingência). No dividido, cada parte em cartão é uma
  // transação, uma depois da outra; se uma for negada, as já aprovadas são desfeitas.
  const usaTef = configTef.ativo && formaUsaTef(forma) && !dividir && !pagaComCredito && !semTef
  const dividirComCartao = dividir && partes.some((p) => formaUsaTef(p.forma))
  const usaTefNoDividido = configTef.ativo && dividirComCartao && !semTef
  const contingenciaTef = configTef.ativo && semTef && ((formaUsaTef(forma) && !dividir && !pagaComCredito) || dividirComCartao)
  // Pix dentro do dividido: QR Code do valor da parte, confirmado pelo banco antes de receber.
  const partePix = dividir ? partes.find((p) => p.forma === 'pix') : undefined
  const valorDoPixDaParte = partePix ? arred2(lerReais(partePix.valor)) : NaN
  const usaPixQrNoDividido = pixCaixa.ativo && !!partePix && !pixSemQr && Number.isFinite(valorDoPixDaParte) && valorDoPixDaParte > 0 && valorDoPixDaParte < totalAReceber
  const temPixNoPagamento = (forma === 'pix' && !dividir && !pagaComCredito) || !!partePix
  const tefEmAndamento = estadoTef === 'aguardando_cartao' || estadoTef === 'processando'
  // Pix numa forma só, com o QR Code ligado: só recebe depois que o banco confirma (salvo "sem QR Code").
  const pixNumaForma = forma === 'pix' && !dividir && !pagaComCredito
  const usaPixQr = pixCaixa.ativo && pixNumaForma && !pixSemQr
  const faltaMotivoDoPix = pixCaixa.ativo && temPixNoPagamento && pixSemQr && pixSemQrMotivo.trim().length < 5

  // O que falta para receber, escrito ao lado do botão.
  const motivoBloqueio = (() => {
    if (!detalhe) return ''
    if (!podeCriar) return 'Você não tem permissão para receber pagamentos.'
    if (faltaMotivoDoPix) return 'Escreva por que o Pix foi recebido sem o QR Code (ex.: cliente pagou pela chave e o valor entrou no extrato).'
    if (dividir && problemasDividido.length) return problemasDividido[0]
    if (usaPixQrNoDividido && pixQr?.situacao !== 'paga') {
      return pixQr?.situacao === 'ativa'
        ? 'O banco ainda não confirmou o Pix da parte. Assim que o cliente pagar, o botão Receber libera sozinho.'
        : `Gere o QR Code do Pix da parte (${formatarMoeda(valorDoPixDaParte)}) e aguarde o banco confirmar.`
    }
    if (dividir) return ''
    if (pagaComCredito) return creditoCobreTudo ? '' : 'O crédito do cliente não cobre o pedido.'
    if (recusaForma || recusaMaisCara || recusaCartao || recusaDinheiro) return recusaForma || recusaMaisCara || recusaCartao || recusaDinheiro
    if (forma === 'dinheiro' && !(Number.isFinite(recebidoEmDinheiro) && recebidoEmDinheiro + 0.0001 >= totalAReceber)) {
      return `Informe o valor recebido em dinheiro: ${formatarMoeda(totalAReceber)} ou mais.`
    }
    if (usaPixQr && pixQr?.situacao !== 'paga') {
      return pixQr?.situacao === 'ativa'
        ? 'O banco ainda não confirmou o Pix. Assim que o cliente pagar, o recebimento é concluído sozinho.'
        : 'Gere o QR Code do Pix e aguarde o banco confirmar o pagamento.'
    }
    return ''
  })()
  const podeReceber = !!detalhe && !motivoBloqueio

  // Orçamento pedido por último: a resposta atrasada de outro não pode trocar o que está na tela.
  const pedidoDeDetalhe = useRef(0)
  async function carregarDetalhe(id: string, condicao: string) {
    const pedido = ++pedidoDeDetalhe.current
    const passou = () => pedido !== pedidoDeDetalhe.current
    // Enquanto o novo carrega, o anterior não fica na tela para ser recebido por engano.
    setDetalhe(null)
    setCarregandoDetalhe(true)
    setErroReceber('')
    setSelecionadoId(id)
    setUltimaFormaPaga(null)
    setPartesPagas([])
    setMostrarItens(false)
    zerarTef()
    try {
      const { data } = await clienteHttp.get<{ orcamento: OrcamentoRecebimento }>(`/receber-pagamento/orcamentos/${id}`)
      if (passou()) return
      const orc = data.orcamento
      setDetalhe(orc)
      const cond = condicao || orc.condicaoPagamento
      const neg = orc.pagamentoNegociado ?? null
      // Abre na forma combinada; se ela ficou mais cara que o negociado, abre na negociada.
      let formaPadrao = formaPadraoDoOrcamento(cond, orc.formasPagamento ?? [])
      const regrasDoOrc = normalizarRegrasPagamento(orc.regrasPagamento)
      const parcelasPadrao = orc.parcelasEscolhidas ?? null
      // O vendedor escolheu as parcelas do crédito: o caixa já abre no cartão de crédito.
      if (parcelasPadrao && neg?.forma === 'cartao_credito') formaPadrao = 'cartao_credito'
      if (neg && recusaFormaMaisCara(regrasDoOrc, neg, orc.custoCondicao, formaPadrao, formaPadrao === 'cartao_credito' ? parcelasPadrao ?? 1 : null)) {
        const daNegociada = FORMAS_PAGAMENTO_UI.find((f) => f.valor === neg.forma)?.valor
        if (daNegociada) formaPadrao = daNegociada
      }
      setForma(formaPadrao)
      setValorRecebido(reaisBr(orc.total))
      setParcelas(parcelasPadrao)
      setDividir(false)
      setPartes([])
      setPagaComCredito(false)
      // O vendedor marcou "Usar crédito do cliente" no orçamento: já abre com o crédito.
      if ((orc.creditoUsado ?? 0) > 0 && (orc.creditoDisponivel ?? 0) > 0) {
        usarCreditoDoCliente(orc, formaPadrao, orc.creditoUsado, true)
      }
      setMudouAForma(false)
      aplicarCombinado(orc)
      // Pix que já está com o cliente (enviado pelo vendedor ou gerado antes aqui): a tela retoma nele.
      const doOrcamento = await clienteHttp
        .get<{ pix: { valor: number } | null }>(`/receber-pagamento/pix/orcamento/${id}`)
        .then((r) => r.data.pix)
        .catch(() => null)
      if (passou()) return
      if (doOrcamento) {
        const valorDoPix = arred2(Number(doOrcamento.valor) || 0)
        // O Pix que já está com o cliente vence o combinado, a não ser que seja a própria parte em Pix dele.
        const doCombinado = orc.combinadoPagamento?.partes.some((p) => p.forma === 'pix' && Math.round(p.valor * 100) === Math.round(valorDoPix * 100))
        if (doCombinado) return
        if (orc.combinadoPagamento) setMudouAForma(true)
        if (Math.round(valorDoPix * 100) === Math.round(orc.total * 100)) {
          setDividir(false)
          setPagaComCredito(false)
          setForma('pix')
        } else if (valorDoPix > 0 && valorDoPix < orc.total) {
          setPagaComCredito(false)
          setDividir(true)
          setPartes([
            { ...parteVazia('pix'), valor: reaisBr(valorDoPix) },
            { ...parteVazia(formaPadrao === 'pix' ? 'dinheiro' : formaPadrao), valor: reaisBr(arred2(orc.total - valorDoPix)) },
          ])
        }
      }
    } catch (falha: unknown) {
      if (passou()) return
      setDetalhe(null)
      setErroReceber(extrairMensagemApi(falha, 'Não foi possível abrir o orçamento.'))
    } finally {
      if (!passou()) setCarregandoDetalhe(false)
    }
  }

  async function receberPagamento() {
    if (!detalhe || !podeReceber || tefEmAndamento) return
    setGravando(true)
    setErroReceber('')
    // TEF aprovado nesta tentativa (um por cartão): se a venda não for gravada, tudo é desfeito.
    const tefAprovados: string[] = []
    const desfazerTef = async () => {
      const feitos = await Promise.all(tefAprovados.map((t) => clienteTef.desfazer(t).then(() => true, () => false)))
      tefAprovados.length = 0
      return feitos.every(Boolean)
    }
    try {
      const corpo: {
        formaPagamento?: FormaPagamentoUi
        origem: 'caixa'
        totalEsperado?: number
        valorRecebido?: number
        numeroParcelas?: number
        cartaoId?: string
        pagamentos?: {
          forma: string
          valor: number
          cartaoId?: string
          numeroParcelas?: number
          valorRecebido?: number
          tef?: Omit<DadosTef, 'provedor' | 'aprovadoEm'>
          pixCobrancaId?: string
        }[]
        pixSemQrMotivo?: string
        tef?: Omit<DadosTef, 'provedor' | 'aprovadoEm'>
        contingenciaTef?: boolean
        pixCobrancaId?: string
      } = dividir
        ? {
            origem: 'caixa',
            pagamentos: partes.map((p) => {
              const valor = lerReais(p.valor)
              const cartao = cartaoDaParte(p, cartoes)
              return {
                forma: p.forma,
                valor,
                ...(cartao ? { cartaoId: cartao.id } : {}),
                ...(p.forma === 'cartao_credito' ? { numeroParcelas: p.numeroParcelas } : {}),
                ...(p.forma === 'dinheiro' && p.valorRecebido.trim() ? { valorRecebido: lerReais(p.valorRecebido) } : {}),
                ...(p.forma === 'pix' && usaPixQrNoDividido && pixQr ? { pixCobrancaId: pixQr.id } : {}),
              }
            }),
          }
        : pagaComCredito
          ? { origem: 'caixa', pagamentos: [{ forma: FORMA_CREDITO_CLIENTE, valor: totalDividido }] }
          : { formaPagamento: forma, origem: 'caixa' }
      // O servidor recusa se o orçamento mudou depois de aberto aqui (o vendedor alterou, por exemplo).
      corpo.totalEsperado = totalAReceber
      const umaForma = !dividir && !pagaComCredito
      const formaPaga = dividir ? partes.map((p) => p.forma).join('+') : formaDoComprovante
      if (umaForma && parcelasDoCredito) corpo.numeroParcelas = parcelasDoCredito
      if (umaForma && tipoCartao && cartaoEscolhido) corpo.cartaoId = cartaoEscolhido.id
      if (umaForma && forma === 'dinheiro') corpo.valorRecebido = recebidoEmDinheiro
      const fraseCredito =
        creditoNoPagamento > 0
          ? `Crédito do cliente usado: ${formatarMoeda(creditoNoPagamento)}. Saldo de crédito que fica para o cliente: ${formatarMoeda(saldoCreditoDepois)}.`
          : ''
      if (contingenciaTef) corpo.contingenciaTef = true
      if (usaPixQr && pixQr) corpo.pixCobrancaId = pixQr.id
      if (pixCaixa.ativo && temPixNoPagamento && pixSemQr) corpo.pixSemQrMotivo = pixSemQrMotivo.trim()
      const comprovantes: string[] = []
      const frasesTef: string[] = []

      // Antes de cobrar qualquer cartão: o orçamento salvo ainda tem o valor mostrado aqui?
      if (usaTefNoDividido || (usaTef && formaUsaTef(forma))) {
        const atual = await clienteHttp.get<{ orcamento: OrcamentoRecebimento }>(`/receber-pagamento/orcamentos/${detalhe.id}`)
        const totalAgora = atual.data.orcamento.total ?? 0
        if (Math.round(totalAgora * 100) !== Math.round(totalAReceber * 100)) {
          setErroReceber(
            `O orçamento nº ${detalhe.numero} foi alterado depois de aberto aqui (era ${formatarMoeda(totalAReceber)}, agora ${formatarMoeda(totalAgora)}). Feche e abra o orçamento de novo para receber o valor certo. Nada foi cobrado.`
          )
          return
        }
        const semEstoque = atual.data.orcamento.semEstoque ?? []
        if (semEstoque.length) {
          setErroReceber(`Sem estoque disponível: ${semEstoque.join('; ')}. Nada foi cobrado.`)
          return
        }
        // Link de cartão com o cliente: deixa de valer antes de cobrar no pinpad. Já pago ou não cancelado, para aqui.
        await clienteHttp.post(`/receber-pagamento/orcamentos/${detalhe.id}/encerrar-link`, {})
      }

      // Dividido: cada cartão passa no pinpad, um por vez; negou um, desfaz os anteriores.
      if (usaTefNoDividido && corpo.pagamentos) {
        for (const [i, p] of partes.entries()) {
          if (!formaUsaTef(p.forma)) continue
          const parcelasDaParte = p.forma === 'cartao_credito' ? p.numeroParcelas : 1
          const transacaoId = novoIdTransacaoTef()
          setParteNoPinpad(i)
          setTransacaoTef(transacaoId)
          setMensagemTef('')
          setEstadoTef('aguardando_cartao')
          const resposta = await clienteTef.iniciar(
            { transacaoId, forma: p.forma, valor: arred2(lerReais(p.valor)), parcelas: parcelasDaParte, referencia: `Orçamento ${detalhe.numero} (parte ${i + 1})` },
            (estado, mensagem) => {
              setEstadoTef(estado)
              setMensagemTef(mensagem ?? '')
            }
          )
          setEstadoTef(resposta.estado)
          if (resposta.estado !== 'aprovada') {
            const desfeitas = tefAprovados.length ? await desfazerTef() : true
            setMensagemTef(
              `Parte ${i + 1}: ${resposta.mensagem || TEXTO_ESTADO_TEF[resposta.estado]}${
                i > 0 ? (desfeitas ? ' Os cartões já aprovados foram desfeitos: o cliente não foi cobrado.' : ' ATENÇÃO: o TEF não respondeu ao desfazimento de um cartão já aprovado; estorne no sistema do TEF.') : ''
              }`
            )
            return
          }
          tefAprovados.push(transacaoId)
          comprovantes.push(resposta.comprovanteCliente)
          frasesTef.push(`Parte ${i + 1}: TEF aprovado, NSU ${resposta.nsu}, autorização ${resposta.codigoAutorizacao}${resposta.bandeira ? `, ${resposta.bandeira}` : ''}.`)
          const tipoDaParte = tipoCartaoDaForma(p.forma)
          const daBandeira = cartaoDaBandeira(cartoes.filter((c) => c.tipo === tipoDaParte && c.ativo !== false), resposta.bandeira, parcelasDaParte)
          if (daBandeira) corpo.pagamentos[i].cartaoId = daBandeira.id
          corpo.pagamentos[i].tef = {
            transacaoId,
            nsu: resposta.nsu,
            codigoAutorizacao: resposta.codigoAutorizacao,
            bandeira: resposta.bandeira,
            comprovanteCliente: resposta.comprovanteCliente,
            comprovanteLoja: resposta.comprovanteLoja,
          }
        }
        setParteNoPinpad(null)
        setComprovanteTef(comprovantes.filter(Boolean).join('\n\n'))
      }

      // 1ª fase do TEF: o cliente passa o cartão no pinpad.
      if (usaTef && formaUsaTef(forma)) {
        const transacaoId = novoIdTransacaoTef()
        setTransacaoTef(transacaoId)
        setMensagemTef('')
        setEstadoTef('aguardando_cartao')
        const resposta = await clienteTef.iniciar(
          { transacaoId, forma, valor: totalAReceber, parcelas: parcelasDoCredito ?? 1, referencia: `Orçamento ${detalhe.numero}` },
          (estado, mensagem) => {
            setEstadoTef(estado)
            setMensagemTef(mensagem ?? '')
          }
        )
        setEstadoTef(resposta.estado)
        setMensagemTef(resposta.mensagem ?? '')
        if (resposta.estado !== 'aprovada') return
        tefAprovados.push(transacaoId)
        setComprovanteTef(resposta.comprovanteCliente)
        // A bandeira vem do pinpad: o recebível usa o cartão cadastrado dela (sem cadastro, a escolha automática).
        const daBandeira = cartaoDaBandeira(cartoesDoTipo, resposta.bandeira, parcelasDoCredito ?? 1)
        if (daBandeira) corpo.cartaoId = daBandeira.id
        corpo.tef = {
          transacaoId,
          nsu: resposta.nsu,
          codigoAutorizacao: resposta.codigoAutorizacao,
          bandeira: resposta.bandeira,
          comprovanteCliente: resposta.comprovanteCliente,
          comprovanteLoja: resposta.comprovanteLoja,
        }
      }

      const { data } = await clienteHttp.post<{
        venda: { separacoes: number[]; numero?: number; nota?: NotaFiscal | null; avisoNota?: string | null; financeiro?: FinanceiroDaVenda }
      }>(`/receber-pagamento/orcamentos/${detalhe.id}`, corpo)
      // 2ª fase do TEF: venda gravada → confirma a transação.
      let fraseTef = corpo.tef ? `TEF aprovado: NSU ${corpo.tef.nsu}, autorização ${corpo.tef.codigoAutorizacao}${corpo.tef.bandeira ? `, ${corpo.tef.bandeira}` : ''}.` : ''
      if (frasesTef.length) fraseTef = frasesTef.join(' ')
      if (tefAprovados.length) {
        const confirmadas = await Promise.all(tefAprovados.map((t) => clienteTef.confirmar(t).then(() => true, () => false)))
        if (!confirmadas.every(Boolean)) fraseTef += ' Atenção: o TEF não confirmou uma transação; confira no sistema do TEF antes de liberar o cliente.'
        tefAprovados.length = 0
      }
      if (corpo.contingenciaTef) fraseTef = 'Cartão recebido em contingência (maquininha avulsa, sem TEF).'
      if (corpo.pixCobrancaId) fraseTef = 'Pix do QR Code confirmado pelo banco.'
      if (corpo.pagamentos?.some((p) => p.pixCobrancaId)) fraseTef = `${fraseTef} Pix do QR Code confirmado pelo banco.`.trim()
      if (corpo.pixSemQrMotivo) fraseTef = `${fraseTef} Pix recebido sem QR Code (motivo registrado).`.trim()
      setPartesPagas(dividir ? partes.map((p) => ({ rotulo: rotuloFormaPagamento(p.forma) + (p.forma === 'cartao_credito' && p.numeroParcelas > 1 ? ` ${p.numeroParcelas}x` : ''), valor: arred2(lerReais(p.valor)) })) : [])
      setUltimaFormaPaga(formaPaga)
      const v = data.venda
      // Entrega no ato: a nota sai no pagamento e é impressa aqui. Senão, sai na saída do estoque.
      setAviso(
        [
          v.numero ? `Pagamento recebido. Pedido de venda nº ${v.numero} criado.` : 'Pagamento recebido.',
          fraseTef,
          v.nota ? `Nota fiscal nº ${v.nota.numero} emitida.` : v.avisoNota ?? '',
          fraseFinanceiro(v.financeiro),
          fraseCredito,
          fraseSeparacoes(v.separacoes ?? []),
        ]
          .filter(Boolean)
          .join(' ')
      )
      carregar()
      if (formaPaga.split('+').includes('dinheiro')) setVersaoTurno((n) => n + 1)
      if (v.nota) {
        setNotaEmitida(v.nota)
        window.setTimeout(() => window.print(), 400)
      } else {
        window.setTimeout(() => window.print(), 300)
      }
    } catch (falha: unknown) {
      const motivo = extrairMensagemApi(falha, 'Não foi possível receber o pagamento.')
      if (tefAprovados.length) {
        // Sem resposta do servidor a venda pode ter sido gravada: confere antes de desfazer o cartão.
        const situacao = await situacaoDaVendaAposFalha(falha, () =>
          clienteHttp.get<{ orcamento: OrcamentoRecebimento }>(`/receber-pagamento/orcamentos/${detalhe.id}`).then((r) => !!r.data.orcamento.jaRecebido)
        )
        if (situacao === 'gravada') {
          const confirmadas = await Promise.all(tefAprovados.map((t) => clienteTef.confirmar(t).then(() => true, () => false)))
          tefAprovados.length = 0
          setParteNoPinpad(null)
          setAviso(
            AVISO_VENDA_GRAVADA_SEM_RESPOSTA +
              (confirmadas.every(Boolean) ? '' : ' Atenção: o TEF não confirmou uma transação; confira no sistema do TEF.')
          )
          carregar()
          return
        }
        if (situacao === 'incerta') {
          tefAprovados.length = 0
          setParteNoPinpad(null)
          setEstadoTef('erro')
          setMensagemTef(AVISO_VENDA_INCERTA)
          setErroReceber(motivo)
          return
        }
        // A venda não foi gravada: desfaz o TEF para o cliente não ser cobrado.
        const desfeita = await desfazerTef()
        setParteNoPinpad(null)
        setEstadoTef(desfeita ? 'cancelada' : 'erro')
        setMensagemTef(
          desfeita
            ? 'A venda não foi gravada e a transação TEF foi desfeita: o cliente não foi cobrado.'
            : 'A venda não foi gravada e o TEF não respondeu ao desfazimento: estorne a transação no sistema do TEF.'
        )
      }
      setErroReceber(motivo)
    } finally {
      setGravando(false)
    }
  }

  async function cancelarNoPinpad() {
    if (!transacaoTef) return
    await clienteTef.cancelar(transacaoTef).catch(() => undefined)
    setMensagemTef('Cancelamento pedido ao pinpad…')
  }

  // Situação dos meios de pagamento (o que está ligado, o que falta e onde se configura).
  const cartoesAtivos = (tipo: string) => cartoes.filter((c) => c.tipo === tipo && c.ativo !== false).length
  const meios: { nome: string; ligado: boolean; atencao?: boolean; detalhe: string; onde: string }[] = [
    { nome: 'Pix por QR Code', ligado: pixCaixa.ativo, atencao: pixCaixa.ativo && pixCaixa.simulado === true, detalhe: pixCaixa.simulado ? 'DE TESTE (homologação): não vai ao banco; confirme pelo botão da tela' : pixCaixa.ativo ? 'o banco confirma o pagamento sozinho' : pixCaixa.motivo || 'nenhum banco com Pix ligado', onde: 'Configurações › Integrações › Bancos' },
    {
      nome: 'TEF (pinpad)',
      ligado: configTef.ativo,
      atencao: configTef.ativo && configTef.provedor === 'simulador',
      detalhe: !configTef.ativo
        ? 'cartão só na maquininha avulsa (POS)'
        : configTef.provedor === 'simulador'
          ? 'SIMULADOR: aprova sem cobrar o cartão de verdade'
          : configTef.permitirContingencia
            ? 'com contingência na maquininha avulsa'
            : 'sem contingência',
      onde: 'Configurações › Integrações › TEF',
    },
    {
      nome: 'Cartões cadastrados',
      ligado: cartoesAtivos('credito') > 0 && cartoesAtivos('debito') > 0,
      detalhe: `${cartoesAtivos('credito')} de crédito e ${cartoesAtivos('debito')} de débito ativos`,
      onde: 'Configurações › Financeiro › Cartões de pagamento',
    },
    {
      nome: 'Link de cartão',
      ligado: linkCartao?.ativo === true,
      atencao: linkCartao?.ativo === true && linkCartao.simulado,
      detalhe: linkCartao?.ativo ? (linkCartao.simulado ? 'SIMULADO: não cobra o cartão de verdade' : 'o vendedor envia pelo orçamento') : linkCartao?.motivo || 'não configurado',
      onde: 'Configurações › Integrações › Link de cartão',
    },
  ]
  const pago = !!ultimaFormaPaga
  const linkDoSelecionado = lista.find((item) => item.id === selecionadoId)?.linkSituacao ?? null

  // Pix numa forma só: quando o banco confirma, o recebimento é concluído sozinho (uma vez por cobrança).
  const pixConcluidoSozinho = useRef<string | null>(null)
  useEffect(() => {
    if (!usaPixQr || pixQr?.situacao !== 'paga' || pago || gravando || !podeReceber || pixConcluidoSozinho.current === pixQr.id) return
    pixConcluidoSozinho.current = pixQr.id
    void receberPagamento()
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reage só ao Pix confirmado
  }, [usaPixQr, pixQr, pago, gravando, podeReceber])
  const totalDoPagamento = totalAReceber

  return (
    <div className="min-w-0 space-y-6">
      <TituloPagina caminho="Vendas > Receber pagamento" subtitulo="Escolha o orçamento, confira a forma negociada e receba.">
        Receber pagamento
      </TituloPagina>

      {aviso ? (
        <p className="rounded-md border border-emerald-600/40 bg-emerald-50 p-3 text-sm text-foreground dark:bg-emerald-950/30" role="status">
          {aviso}
        </p>
      ) : null}

      <TurnoCaixaCard podeOperar={podeOperarTurno} aoMudar={setTurnoAberto} versao={versaoTurno}>
        <details id="receber-meios" className="text-sm">
          <summary className="min-h-6 cursor-pointer">
            <span className="font-medium">
              Meios de pagamento: {meios.filter((m) => m.ligado).length} de {meios.length} ligados
            </span>
            {meios.some((m) => m.atencao) ? ' (há avisos)' : ''}
            <span className="text-muted-foreground"> — clique para ver</span>
          </summary>
          <ul className="mt-2 space-y-1">
            {meios.map((m) => (
              <li key={m.nome}>
                <span className="font-medium">{m.nome}:</span>{' '}
                <span className={m.ligado && !m.atencao ? 'text-emerald-700 dark:text-emerald-400' : 'text-amber-800 dark:text-amber-300'}>{m.ligado ? 'ligado' : 'desligado'}</span>
                {m.detalhe ? ` — ${m.detalhe}` : ''} <span className="text-muted-foreground">({m.onde})</span>
              </li>
            ))}
          </ul>
        </details>
      </TurnoCaixaCard>

      <div className="grid gap-6 xl:grid-cols-[1fr_1.1fr]">
        <CardPadrao
          titulo={carregando || erro ? 'A receber' : `A receber (${filtrados.length})`}
          acoes={
            !carregando && !erro && filtrados.length > 0 ? (
              <p className="text-sm text-muted-foreground" id="receber-total-lista">
                Total: <strong className="tabular-nums text-foreground">{formatarMoeda(totalDaLista)}</strong>
              </p>
            ) : undefined
          }
        >
          <div className="mb-4 space-y-1.5 print:hidden">
            <label htmlFor="receber-buscar" className="text-sm font-medium">
              Buscar orçamento
            </label>
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
              <input
                id="receber-buscar"
                name="receber-buscar"
                type="text"
                autoComplete="off"
                autoFocus
                value={filtro}
                onChange={(evento) => setFiltro(evento.target.value)}
                placeholder="Nº, cliente ou CPF/CNPJ"
                className={cn(classesCampoLista, 'h-10 pl-9')}
              />
            </div>
          </div>
          {erro ? (
            <div className="space-y-2">
              <p className="text-sm text-destructive" role="alert">
                {erro}
              </p>
              <Button type="button" variant="outline" onClick={carregar}>
                Tentar de novo
              </Button>
            </div>
          ) : carregando ? (
            <p className="text-sm text-muted-foreground">Carregando…</p>
          ) : filtrados.length === 0 ? (
            <p className="text-sm text-muted-foreground">{filtro.trim() ? 'Nenhum orçamento com essa busca.' : 'Nenhum orçamento a receber.'}</p>
          ) : (
            <ul aria-label="Orçamentos a receber" className="space-y-2">
              {filtrados.map((item) => {
                const aberto = selecionadoId === item.id
                const vendedor = nomeDoVendedor(item.vendedorId, vendedores)
                return (
                  <li key={item.id}>
                    {/* A linha inteira é o botão: alvo grande, sem ícone solto. */}
                    <button
                      type="button"
                      name={`receber-abrir-${item.numero}`}
                      aria-label={`${aberto ? 'Orçamento aberto' : 'Receber orçamento'} ${item.numero}, ${item.clienteNome}, ${formatarMoeda(item.total)}`}
                      aria-current={aberto ? 'true' : undefined}
                      onClick={() => void carregarDetalhe(item.id, item.condicaoPagamento)}
                      className={cn(
                        'flex w-full items-center justify-between gap-3 rounded-md border border-border px-3 py-2.5 text-left text-sm max-sm:flex-wrap max-sm:gap-y-2',
                        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                        aberto ? 'border-primary bg-primary/10' : 'hover:bg-muted/50'
                      )}
                    >
                      <span className="min-w-0 max-sm:w-full">
                        <span className="block truncate font-medium max-sm:whitespace-normal">
                          Nº {item.numero} · {item.clienteNumero ? `${item.clienteNumero} - ` : ''}
                          {item.clienteNome}
                        </span>
                        <span className="block truncate text-xs text-muted-foreground max-sm:whitespace-normal">
                          {[dataBr(item.data), vendedor && vendedor !== '—' ? vendedor : '', item.condicaoPagamentoNome || ''].filter(Boolean).join(' · ')}
                        </span>
                        {item.pixSituacao || item.linkSituacao || item.vencido ? (
                          <span className="mt-1 flex flex-wrap gap-1.5">
                            {item.pixSituacao ? (
                              <BadgeStatus variante={item.pixSituacao === 'paga' ? 'ativo' : 'pendente'}>{item.pixSituacao === 'paga' ? 'Pix já pago' : 'Pix com o cliente'}</BadgeStatus>
                            ) : null}
                            {item.linkSituacao ? (
                              <BadgeStatus variante={item.linkSituacao === 'paga' ? 'ativo' : 'pendente'}>{item.linkSituacao === 'paga' ? 'Link de cartão pago' : 'Link de cartão enviado'}</BadgeStatus>
                            ) : null}
                            {item.vencido ? <BadgeStatus variante="pendente">Orçamento vencido</BadgeStatus> : null}
                          </span>
                        ) : null}
                      </span>
                      <span className="flex shrink-0 items-center gap-3 max-sm:w-full max-sm:justify-between">
                        <span className="whitespace-nowrap font-semibold tabular-nums">{formatarMoeda(item.total)}</span>
                        <span
                          className={cn(
                            'inline-flex h-8 items-center gap-1 rounded-md border px-2.5 text-xs font-medium',
                            aberto ? 'border-primary bg-primary text-primary-foreground' : 'border-border bg-background'
                          )}
                        >
                          {aberto ? null : <HandCoins className="size-3.5" aria-hidden />}
                          {aberto ? 'Aberto' : 'Receber'}
                        </span>
                      </span>
                    </button>
                  </li>
                )
              })}
            </ul>
          )}
        </CardPadrao>

        <div ref={painelRef} className="grid min-w-0 scroll-mt-4">
        <CardPadrao titulo={detalhe ? `Orçamento nº ${detalhe.numero}` : 'Pagamento'}>
          {carregandoDetalhe ? (
            <p className="text-sm text-muted-foreground">Carregando…</p>
          ) : !detalhe ? (
            erroReceber ? (
              <p className="text-sm text-destructive" role="alert">
                {erroReceber}
              </p>
            ) : (
              <div id="receber-painel-vazio" className="flex flex-col items-center gap-2 rounded-md border border-dashed border-border px-4 py-10 text-center">
                <HandCoins className="size-8 text-muted-foreground" aria-hidden />
                <p className="text-sm font-medium">Nenhum orçamento aberto</p>
                <p className="max-w-sm text-sm text-muted-foreground">
                  Clique num orçamento da lista para abrir aqui. Você confere o total e a forma negociada e recebe.
                </p>
              </div>
            )
          ) : (
            <>
              <div className="print:hidden">
                <div className="space-y-5 pb-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-base font-semibold">
                      {itemAberto?.clienteNumero ? `${itemAberto.clienteNumero} - ` : ''}
                      {detalhe.clienteNome}
                    </p>
                    <p className="text-sm text-muted-foreground">
                      {dataBr(detalhe.data)} · Vendedor: {nomeDoVendedor(detalhe.vendedorId, vendedores)}
                    </p>
                    <p className="text-sm" id="receber-condicao-orcamento">
                      <span className="text-muted-foreground">Condição de pagamento: </span>
                      <strong>{detalhe.condicaoPagamentoNome || 'sem condição cadastrada'}</strong>
                    </p>
                  </div>
                  <div className="rounded-md bg-muted px-4 py-2 text-right">
                    <p className="text-xs text-muted-foreground">Total a receber</p>
                    <p className="text-2xl font-bold tabular-nums text-primary" role="status">
                      {formatarMoeda(totalDoPagamento)}
                    </p>
                  </div>
                </div>

                <div>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    name="receber-mostrar-itens"
                    aria-expanded={mostrarItens}
                    aria-controls="receber-itens"
                    onClick={() => setMostrarItens((v) => !v)}
                  >
                    {mostrarItens ? 'Esconder itens' : `Mostrar itens (${detalhe.itens?.length ?? 0})`}
                  </Button>
                  {mostrarItens ? (
                  <div id="receber-itens" className="mt-3">
                  <h3 className="mb-2 text-sm font-semibold">Itens</h3>
                  <ul className="space-y-2 text-sm">
                    {itensDoOrcamento(detalhe).map((item, i) => (
                      <li key={item.id ?? i} className="flex justify-between gap-2 border-b border-border/60 pb-1">
                        <span>
                          {item.descricao || item.codigo} · {item.quantidade} × {formatarMoeda(item.precoUnitario)}
                        </span>
                        <span className="whitespace-nowrap">{formatarMoeda(totalLinhaOrcamento(item))}</span>
                      </li>
                    ))}
                  </ul>
                  <p role="status" className="mt-2 text-sm text-muted-foreground">
                    Valor do orçamento
                    {percentualDoOrcamento
                      ? `, com ${percentualDoOrcamento > 0 ? 'acréscimo' : 'desconto'} de ${Math.abs(percentualDoOrcamento).toLocaleString('pt-BR')}% da condição negociada`
                      : ''}
                    . Não muda no caixa, em nenhuma forma de pagamento.
                  </p>
                  </div>
                  ) : null}
                </div>

                {!pago && linkDoSelecionado ? (
                  <p id="receber-aviso-link" className="rounded-md border border-amber-600/40 bg-amber-50 p-3 text-sm dark:bg-amber-950/30" role="status">
                    {linkDoSelecionado === 'paga'
                      ? 'O cliente já pagou o link de cartão deste orçamento: o recebimento é concluído pelo link (Vendas › Orçamentos, quadro Links de cartão), não aqui.'
                      : 'O vendedor enviou um link de cartão deste orçamento ao cliente. Ao receber aqui, o link é cancelado antes de a venda ser gravada. Se ele já tiver sido pago ou não puder ser cancelado, nada é recebido e o motivo aparece na tela.'}
                  </p>
                ) : null}
                {pago ? (
                  <p className="rounded-md border border-emerald-600/40 bg-emerald-50 p-3 text-sm font-medium dark:bg-emerald-950/30" role="status">
                    Pagamento recebido em{' '}
                    {partesPagas.length ? partesPagas.map((p) => `${p.rotulo} ${formatarMoeda(p.valor)}`).join(' + ') : rotuloFormaPagamento(ultimaFormaPaga)}. O comprovante está
                    abaixo.
                  </p>
                ) : (
                  <>
                    {creditoDisponivel > 0 || creditoBloqueado > 0 ? (
                      <div className="space-y-1 rounded-md border border-emerald-600/40 bg-emerald-50 p-3 text-sm dark:bg-emerald-950/30" role="status">
                        {creditoDisponivel > 0 ? (
                          <p>
                            O cliente tem <strong>{formatarMoeda(creditoDisponivel)}</strong> de crédito (devolução).{' '}
                            {creditoCobreTudo
                              ? `Cobre o pedido; sobram ${formatarMoeda(Math.max(0, arred2(creditoDisponivel - totalDividido)))} de crédito.`
                              : `Não cobre o pedido: faltam ${formatarMoeda(arred2(totalDividido - creditoDisponivel))}, que vão em outra forma de pagamento.`}
                          </p>
                        ) : null}
                        {creditoBloqueado > 0 ? (
                          <p>
                            <strong>{formatarMoeda(creditoBloqueado)}</strong> de crédito do cliente não podem ser usados neste orçamento: vieram de
                            venda paga em forma mais cara que a negociada{negociado ? ` (${negociado.rotulo})` : ''}.
                          </p>
                        ) : null}
                      </div>
                    ) : null}

                    {combinado ? (
                      <section id="receber-combinado" aria-labelledby="receber-combinado-titulo" className="rounded-md border-2 border-primary bg-primary/5 px-4 py-3">
                        <h3 id="receber-combinado-titulo" className="text-sm font-semibold">
                          Combinado com o vendedor
                        </h3>
                        <ul className="divide-y divide-primary/20">
                          {combinado.partes.map((p) => {
                            const Icone = ICONE_DA_FORMA[p.forma] ?? HandCoins
                            return (
                            <li key={p.forma} className="flex items-center gap-3 py-1.5 text-base font-semibold">
                              <Icone className="size-5 shrink-0 text-primary" aria-hidden />
                              <span className="min-w-0 flex-1">
                                {rotuloCombinado(p.forma, p.numeroParcelas)}
                                {p.trocoPara ? (
                                  <span className="block text-sm font-normal">
                                    Troco para {formatarMoeda(p.trocoPara)}: separe {formatarMoeda(arred2(p.trocoPara - p.valor))}
                                  </span>
                                ) : null}
                              </span>
                              <span className="shrink-0 tabular-nums">{formatarMoeda(p.valor)}</span>
                            </li>
                            )
                          })}
                        </ul>
                        {combinado.recado ? (
                          <p className="border-t border-primary/20 pt-2 text-sm break-words">
                            <strong>Recado:</strong> {combinado.recado}
                          </p>
                        ) : null}
                        <p className="mt-1 text-xs text-muted-foreground">
                          {mudouAForma ? 'O cliente mudou: escolha abaixo como ele vai pagar.' : 'O pagamento já está preenchido assim. Confira e receba.'}
                        </p>
                      </section>
                    ) : null}

                    {combinado && !mudouAForma ? null : (
                    <fieldset>
                      <legend className="mb-2 text-sm font-semibold">Forma de pagamento</legend>
                      <div className="grid gap-2 sm:grid-cols-2">
                        {[...FORMAS_PAGAMENTO_UI]
                          .sort((a, b) => Number(negociado?.forma === b.valor) - Number(negociado?.forma === a.valor))
                          .map((opcao) => {
                          const situacao = situacaoDaForma(opcao.valor)
                          return (
                            <OpcaoForma
                              key={opcao.valor}
                              destaque={negociado?.forma === opcao.valor && !situacao.bloqueada}
                              id={`receber-forma-${opcao.valor}`}
                              rotulo={opcao.rotulo}
                              nota={situacao.nota}
                              bloqueada={situacao.bloqueada}
                              marcada={!dividir && !pagaComCredito && forma === opcao.valor}
                              aoEscolher={() => escolherForma(opcao.valor)}
                            />
                          )
                        })}
                        {creditoDisponivel > 0 ? (
                          <OpcaoForma
                            id="receber-forma-credito_cliente"
                            rotulo={`Crédito do cliente (${formatarMoeda(creditoDisponivel)})`}
                            nota={creditoCobreTudo ? 'Paga o pedido inteiro; o que sobra continua de crédito.' : 'Não cobre o pedido: o resto vai em outra forma.'}
                            marcada={pagaComCredito || creditoNasPartes}
                            aoEscolher={() => usarCreditoDoCliente(detalhe, forma)}
                          />
                        ) : null}
                        <OpcaoForma
                          id="receber-forma-dividir"
                          larga
                          rotulo="Dividir em até 3 formas"
                          nota="Ex.: dinheiro e cartão, ou dois cartões."
                          marcada={dividir && !creditoNasPartes}
                          aoEscolher={escolherDividir}
                        />
                      </div>
                    </fieldset>
                    )}

                    {dividir ? (
                      <div>
                        <p className="text-sm text-muted-foreground">Divida o total de {formatarMoeda(totalDividido)} em até 3 formas.</p>
                        <fieldset disabled={pixComCliente || gravando} className="min-w-0">
                        <legend className="sr-only">Partes do pagamento</legend>
                        <PagamentoDividido
                          partes={partes}
                          aoMudar={setPartes}
                          total={totalDividido}
                          cartoes={cartoes}
                          parcelasMaximas={detalhe.formasPagamento?.length ? parcelasOferecidas(detalhe, []).length : 0}
                          hoje={hoje}
                          creditoDisponivel={creditoDisponivel}
                        />
                        </fieldset>
                        {pixComCliente ? (
                          <p className="mt-2 text-sm text-muted-foreground" role="status">
                            {pixQr?.situacao === 'paga'
                              ? 'O Pix da parte já foi pago: as partes não mudam mais. Clique em Receber.'
                              : 'Há um Pix em aberto com o cliente: para mudar as partes, cancele o Pix antes.'}
                          </p>
                        ) : null}
                        {partes.some((p) => p.forma === 'boleto') ? (
                          <p className="mt-2 text-sm text-muted-foreground">
                            A parte em boleto sai pelo banco padrão de Configurações › Integrações › Bancos.
                          </p>
                        ) : null}
                        {creditoNoPagamento > 0 ? (
                          <p className="mt-2 text-sm" role="status">
                            Crédito do cliente usado: <strong>{formatarMoeda(creditoNoPagamento)}</strong>. Saldo de crédito que fica para o cliente:{' '}
                            <strong>{formatarMoeda(saldoCreditoDepois)}</strong>.
                          </p>
                        ) : null}
                        {problemasDividido.length ? (
                          <ul className="mt-3 list-disc space-y-1 pl-5 text-sm text-destructive" role="alert">
                            {problemasDividido.map((t) => (
                              <li key={t}>{t}</li>
                            ))}
                          </ul>
                        ) : null}
                      </div>
                    ) : pagaComCredito ? (
                      <div className="space-y-1 text-sm" role="status">
                        <p>
                          Crédito disponível do cliente: <strong>{formatarMoeda(creditoDisponivel)}</strong>
                        </p>
                        <p>
                          Crédito usado neste pedido: <strong>{formatarMoeda(totalDividido)}</strong>
                        </p>
                        <p>
                          Saldo de crédito que fica para o cliente: <strong>{formatarMoeda(saldoCreditoDepois)}</strong>
                        </p>
                      </div>
                    ) : (
                      <div className="space-y-3">
                        {forma === 'cartao_credito' && opcoesParcelas.length ? (
                          <div className="max-w-md space-y-1">
                            <label htmlFor="receber-parcelas-credito" className="text-sm font-medium">
                              Parcelas no crédito
                            </label>
                            <select
                              id="receber-parcelas-credito"
                              name="receber-parcelas-credito"
                              className={classesCampo}
                              value={String(parcelasDoCredito ?? 1)}
                              onChange={(e) => setParcelas(Number(e.target.value))}
                            >
                              {/* Parcelas combinadas que este cartão não tem cadastradas: a tela mostra o que vai ser enviado. */}
                              {parcelasDoCredito && !opcoesParcelas.some((o) => o.numeroParcelas === parcelasDoCredito) ? (
                                <option value={String(parcelasDoCredito)}>
                                  {parcelasDoCredito}x — este cartão não tem taxa cadastrada para {parcelasDoCredito}x: escolha outra parcela ou outro cartão
                                </option>
                              ) : null}
                              {/* Só a condição e o custo dela travam parcelas; a bandeira não. */}
                              {opcoesParcelas.map(({ numeroParcelas: n }) => {
                                const maisCara = !!maisCaraQueNegociado('cartao_credito', n)
                                return (
                                  <option key={n} value={String(n)} disabled={maisCara}>
                                    {n}x de {formatarMoeda(arred2(totalAReceber / n))} (total {formatarMoeda(totalAReceber)})
                                    {maisCara ? ' — bloqueado: custo maior que o negociado' : ''}
                                  </option>
                                )
                              })}
                            </select>
                            <p className="text-xs text-muted-foreground">
                              O total é o do orçamento em qualquer parcela. Parcelas de custo maior para a empresa que o negociado ficam
                              bloqueadas: o vendedor precisa ajustar o orçamento.
                            </p>
                          </div>
                        ) : null}

                        {tipoCartao && usaTef ? (
                          <p className="text-sm text-muted-foreground" role="status">
                            A bandeira vem do pinpad ao passar o cartão.
                          </p>
                        ) : null}
                        {/* Bandeira manual só na maquininha avulsa (sem TEF ou em contingência); com TEF, vem do pinpad. */}
                        {tipoCartao && !usaTef && cartoesDoTipo.length ? (
                          <div className="max-w-md space-y-1">
                            <label htmlFor="receber-cartao" className="text-sm font-medium">
                              Cartão (bandeira e adquirente)
                            </label>
                            <select
                              id="receber-cartao"
                              name="receber-cartao"
                              className={classesCampo}
                              value={cartaoEscolhido?.id ?? ''}
                              onChange={(e) => setCartaoId(e.target.value)}
                            >
                              {cartoesDoTipo.map((c) => (
                                <option key={c.id} value={c.id}>
                                  {rotuloCartao(c)}
                                  {cartaoAceitaParcelas(c, parcelasDoCredito ?? 1) ? '' : ` — sem taxa cadastrada para ${parcelasDoCredito ?? 1}x`}
                                </option>
                              ))}
                            </select>
                          </div>
                        ) : null}
                        {!usaTef && previaCartao && !('erro' in previaCartao) ? (
                          <p className="text-sm text-muted-foreground" role="status">
                            Retenção do cartão: {previaCartao.taxa.taxaPercentual.toLocaleString('pt-BR')}%
                            {previaCartao.taxa.valorFixo ? ` + ${formatarMoeda(previaCartao.taxa.valorFixo)}` : ''} ={' '}
                            {formatarMoeda(previaCartao.totalRetido)}. A adquirente paga {formatarMoeda(previaCartao.totalLiquido)}:{' '}
                            {previaCartao.parcelas.map((p) => `${dataBr(p.vencimento)} ${formatarMoeda(p.valorLiquido)}`).join('; ')}.
                            {previaCartao.aviso ? <span className="mt-1 block text-amber-700 dark:text-amber-400">Atenção: {previaCartao.aviso}</span> : null}
                          </p>
                        ) : null}
                        {forma === 'boleto' ? (
                          <p className="text-sm text-muted-foreground">
                            Ao receber, o boleto sai pelo banco padrão de Configurações › Integrações › Bancos. Se o banco estiver em homologação, o
                            boleto é de teste (sem registro no banco).
                          </p>
                        ) : null}

                        {forma === 'dinheiro' ? (
                          <div className="grid gap-3 sm:grid-cols-2">
                            <InputPadrao
                              rotulo="Valor recebido em dinheiro (R$)"
                              id="receber-valor-recebido"
                              name="receber-valor-recebido"
                              inputMode="decimal"
                              value={valorRecebido}
                              onChange={(evento) => setValorRecebido(evento.target.value)}
                            />
                            <InputPadrao
                              rotulo="Troco"
                              id="receber-troco"
                              name="receber-troco"
                              value={formatarMoeda(troco)}
                              readOnly
                              className="bg-muted font-semibold"
                            />
                          </div>
                        ) : null}
                      </div>
                    )}

                    {configTef.ativo && ((formaUsaTef(forma) && !dividir && !pagaComCredito) || dividirComCartao) ? (
                      <div className="space-y-2 text-sm">
                        {/* Compacto: a situação do pinpad só aparece quando há algo a dizer (passando, aprovado, negado…). */}
                        {dividirComCartao && !semTef && estadoTef === 'ocioso' ? (
                          <p role="status" className="text-muted-foreground">
                            Ao clicar em Receber, cada cartão passa no pinpad, um por vez. Se um for negado, os já aprovados são desfeitos.
                          </p>
                        ) : null}
                        {semTef ? (
                          <p role="status" className="text-muted-foreground">Passe o cartão na POS e depois clique em Receber.</p>
                        ) : estadoTef === 'ocioso' ? null : (
                          <p
                            role="status"
                            aria-live="polite"
                            className={cn(
                              estadoTef === 'aprovada' && 'font-medium text-emerald-700 dark:text-emerald-400',
                              (estadoTef === 'negada' || estadoTef === 'erro') && 'font-medium text-destructive'
                            )}
                          >
                            TEF{parteNoPinpad != null ? ` (parte ${parteNoPinpad + 1})` : ''}: {TEXTO_ESTADO_TEF[estadoTef]}
                            {mensagemTef ? ` ${mensagemTef}` : ''}
                          </p>
                        )}
                        {!semTef && (estadoTef === 'negada' || estadoTef === 'erro' || estadoTef === 'cancelada') ? (
                          <p className="text-muted-foreground">Clique em Receber para passar o cartão de novo, ou escolha outra forma de pagamento.</p>
                        ) : null}
                        {tefEmAndamento ? (
                          <Button type="button" variant="outline" name="receber-tef-cancelar" onClick={() => void cancelarNoPinpad()}>
                            Cancelar no pinpad
                          </Button>
                        ) : null}
                        {configTef.permitirContingencia && !tefEmAndamento ? (
                          <label htmlFor="receber-sem-tef" className="flex w-fit cursor-pointer items-center gap-2">
                            <input
                              type="checkbox"
                              id="receber-sem-tef"
                              name="receber-sem-tef"
                              className="h-4 w-4"
                              checked={semTef}
                              onChange={(e) => {
                                setSemTef(e.target.checked)
                                setEstadoTef('ocioso')
                                setMensagemTef('')
                              }}
                            />
                            <span>TEF com problema, passar na POS</span>
                          </label>
                        ) : null}
                      </div>
                    ) : null}
                    {pixCaixa.ativo && (pixNumaForma || (!!partePix && Number.isFinite(valorDoPixDaParte) && valorDoPixDaParte > 0 && valorDoPixDaParte < totalAReceber)) ? (
                      <div className="space-y-2 text-sm">
                        {pixSemQr ? (
                          <p role="status" className="text-muted-foreground">
                            Sem QR Code: confira você mesmo no banco se o Pix entrou e depois clique em Receber.
                          </p>
                        ) : (
                          <PixQrCodeDoCaixa
                            key={`${detalhe.id}-${pixRodada}-${partePix ? valorDoPixDaParte : 'total'}`}
                            orcamentoId={detalhe.id}
                            total={totalAReceber}
                            valor={partePix ? valorDoPixDaParte : undefined}
                            valorFormatado={formatarMoeda(partePix ? valorDoPixDaParte : totalAReceber)}
                            aoMudar={setPixQr}
                            depoisDePago={partePix ? 'Clique em Receber para as outras partes.' : 'O recebimento é concluído sozinho.'}
                          />
                        )}
                        {pixComCliente && !pixSemQr ? null : (
                          <label htmlFor="receber-pix-sem-qr" className="flex w-fit cursor-pointer items-center gap-2">
                            <input
                              type="checkbox"
                              id="receber-pix-sem-qr"
                              name="receber-pix-sem-qr"
                              className="h-4 w-4"
                              checked={pixSemQr}
                              onChange={(e) => {
                                setPixSemQr(e.target.checked)
                                setPixSemQrMotivo('')
                                setPixQr(null)
                              }}
                            />
                            <span>O cliente pagou o Pix de outro jeito (sem o QR Code)</span>
                          </label>
                        )}
                        {pixSemQr ? (
                          <InputPadrao
                            rotulo="Por que sem o QR Code (fica registrado na venda)"
                            id="receber-pix-sem-qr-motivo"
                            name="receber-pix-sem-qr-motivo"
                            value={pixSemQrMotivo}
                            maxLength={200}
                            placeholder="Ex.: pagou pela chave; conferi o valor no extrato do banco"
                            onChange={(evento) => setPixSemQrMotivo(evento.target.value)}
                          />
                        ) : null}
                      </div>
                    ) : null}
                    {!pixCaixa.ativo && pixCaixa.motivo && temPixNoPagamento ? (
                      <p className="text-sm text-amber-800 dark:text-amber-300" role="status">
                        {pixCaixa.motivo}
                      </p>
                    ) : null}

                    {erroReceber ? (
                      <p className="text-sm text-destructive" role="alert">
                        {erroReceber}
                      </p>
                    ) : null}
                    {motivoBloqueio && (!dividir || !problemasDividido.includes(motivoBloqueio)) ? (
                      <p className="text-sm text-destructive" role="alert">
                        Ainda não dá para receber: {motivoBloqueio}
                      </p>
                    ) : null}
                  </>
                )}

                </div>

                {/* Sem rolagem interna nos painéis: a página inteira rola e o Receber fica no fim do painel. */}
                <div id="receber-barra" className="flex flex-wrap items-center gap-2 border-t border-border pt-3">
                  {pago ? null : (
                    <BotaoPrimario
                      type="button"
                      name="receber-confirmar"
                      className="h-11 min-w-0 flex-1 text-base"
                      disabled={gravando || !podeReceber}
                      onClick={() => void receberPagamento()}
                    >
                      {tefEmAndamento
                        ? 'Aguardando o pinpad…'
                        : gravando
                          ? 'Recebendo…'
                          : usaTef
                            ? `Receber ${formatarMoeda(totalDoPagamento)} no TEF`
                            : `Receber ${formatarMoeda(totalDoPagamento)} · ${dividir ? 'Dividido' : rotuloFormaPagamento(formaDoComprovante)}`}
                    </BotaoPrimario>
                  )}
                  {combinado && !pago ? (
                    <Button
                      type="button"
                      variant="outline"
                      name={mudouAForma ? 'receber-voltar-combinado' : 'receber-mudar-forma'}
                      className="h-11"
                      disabled={gravando || tefEmAndamento}
                      onClick={() => {
                        if (!mudouAForma) return setMudouAForma(true)
                        if (trocaBarradaPeloPix()) return
                        zerarTef()
                        aplicarCombinado(detalhe)
                      }}
                    >
                      {mudouAForma ? 'Voltar ao combinado' : 'Cliente mudou a forma'}
                    </Button>
                  ) : null}
                  <Button type="button" variant="outline" name="receber-imprimir" className="h-11" onClick={() => window.print()}>
                    <Printer className="mr-1 size-4" />
                    {pago ? 'Imprimir comprovante' : 'Imprimir prévia'}
                  </Button>
                </div>
              </div>

              {pago ? (
                <div className="mt-6 border-t pt-4">
                  <ComprovanteRecebimento
                    homologacao={perfil?.homologacao === true}
                    empresaNome={empresaNome}
                    orcamento={detalhe}
                    formaPagamento={ultimaFormaPaga}
                    numeroParcelas={parcelasDoCredito}
                    valorRecebido={ultimaFormaPaga === 'dinheiro' ? recebidoEmDinheiro : null}
                    comprovanteTef={comprovanteTef}
                    partes={partesPagas}
                    pago
                  />
                </div>
              ) : (
                <div className="hidden print:block">
                  <ComprovanteRecebimento
                    homologacao={perfil?.homologacao === true}
                    empresaNome={empresaNome}
                    orcamento={detalhe}
                    formaPagamento={formaDoComprovante}
                    numeroParcelas={parcelasDoCredito}
                    valorRecebido={formaDoComprovante === 'dinheiro' && Number.isFinite(recebidoEmDinheiro) ? recebidoEmDinheiro : null}
                    pago={false}
                  />
                </div>
              )}
            </>
          )}
        </CardPadrao>
        </div>
      </div>

      <Modal
        aberto={!!notaEmitida}
        aoFechar={() => setNotaEmitida(null)}
        titulo={notaEmitida ? `Nota fiscal nº ${notaEmitida.numero} emitida` : 'Nota fiscal'}
        descricao="Entrega no ato: a nota sai no pagamento. Imprima e entregue ao cliente."
        largura="5xl"
        rodape={
          <>
            <Button type="button" variant="outline" onClick={() => window.print()}>
              <Printer className="size-4" />
              Imprimir nota
            </Button>
            <Button type="button" onClick={() => setNotaEmitida(null)}>
              Fechar
            </Button>
          </>
        }
      >
        {notaEmitida && <DetalheNota nota={notaEmitida} />}
      </Modal>
    </div>
  )
}

export default function PaginaReceberPagamento() {
  return (
    <ProtegerRota chaveDaPagina="receber-pagamento">
      <ConteudoDaPagina />
    </ProtegerRota>
  )
}
