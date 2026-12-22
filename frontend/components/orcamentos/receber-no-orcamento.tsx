'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { CreditCard, Link2, QrCode, Split, type LucideIcon } from 'lucide-react'
import { PixQrCodeDoCaixa, type PixDoCaixa } from '@/components/receber-pagamento/pix-qr-code'
import { ReceberDivididoDoVendedor, type VendaRecebida } from '@/components/orcamentos/receber-dividido'
import { BotaoPrimario } from '@/components/ui/botao-primario'
import { Button } from '@/components/ui/button'
import { CardPadrao } from '@/components/ui/card-padrao'
import { extrairMensagemApi } from '@/lib/extrair-mensagem-api'
import {
  calcularRecebiveisCartao,
  cartaoDaBandeira,
  escolherCartao,
  tipoCartaoDaForma,
  type ConfigCartao,
} from '@/lib/financeiro/recebimento-cartao'
import {
  FORMAS_DO_VENDEDOR,
  ROTULO_FORMA_DO_VENDEDOR,
  ehFormaDoVendedor,
  formaIndisponivelParaVendedor,
  type FormaDoVendedor,
} from '@/lib/financeiro/recebimento-vendedor'
import { normalizarRegrasPagamento, recusaFormaMaisCara, recusaFormaNoCaixa } from '@/lib/financeiro/regras-pagamento'
import {
  CONFIGURACAO_TEF_PADRAO,
  TEXTO_ESTADO_TEF,
  normalizarConfiguracaoTef,
  type ConfiguracaoTef,
  type DadosTef,
  type EstadoTef,
} from '@/lib/financeiro/tef'
import { fraseSeparacoes } from '@/lib/receber-pagamento-desenvolvimento'
import { formatarMoeda, parcelasOferecidas, type OrcamentoRecebimento } from '@/lib/receber-pagamento-orcamento'
import { criarClienteTef, novoIdTransacaoTef } from '@/lib/tef/cliente-tef'
import { concluirPixDoVendedor } from '@/lib/pix-aguardando'
import { cn } from '@/lib/utils'
import { AVISO_VENDA_GRAVADA_SEM_RESPOSTA, AVISO_VENDA_INCERTA, situacaoDaVendaAposFalha } from '@/lib/venda-apos-falha'
import { clienteHttp } from '@/services/api'

type Props = {
  orcamentoId: string
  /** Pagamento gravado: a tela do orçamento recarrega (o orçamento virou pedido pago). */
  aoReceber: () => void
  aoFechar: () => void
  /** O QR Code do Pix foi gerado, pago ou cancelado: a tela do orçamento confere a trava. */
  aoMudarPix?: () => void
  /** Abre o painel de gerar o link de cartão de crédito (pagamento à distância). Sem ele, a opção não aparece. */
  aoPedirLinkCartao?: () => void
  /** Por que o link de cartão não pode ser gerado agora (texto na tela), ou ''. */
  linkCartaoBloqueio?: string
}

/** Como o cliente vai pagar: uma forma, mais de uma (dividido) ou o link de cartão à distância. */
type Modo = FormaDoVendedor | 'dividido' | 'link'

const OPCOES: { modo: Modo; rotulo: string; detalhe: string; icone: LucideIcon }[] = [
  { modo: 'pix', rotulo: 'Pix', detalhe: 'QR Code do banco', icone: QrCode },
  { modo: 'cartao_debito', rotulo: 'Débito', detalhe: 'Cartão no pinpad', icone: CreditCard },
  { modo: 'cartao_credito', rotulo: 'Crédito', detalhe: 'Cartão no pinpad', icone: CreditCard },
  { modo: 'dividido', rotulo: 'Mais de uma forma', detalhe: 'Cartões e Pix', icone: Split },
  { modo: 'link', rotulo: 'Link de cartão', detalhe: 'Cliente à distância', icone: Link2 },
]

function hojeIsoLocal() {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/** Motivo do bloqueio em poucas palavras, para caber no botão da forma (o texto inteiro fica abaixo). */
function motivoCurto(texto: string): string {
  if (/custa mais/i.test(texto)) return 'mais cara que o negociado'
  if (/não tem custo cadastrado|sem condição/i.test(texto)) return 'sem condição cadastrada'
  if (/TEF/i.test(texto)) return 'TEF desligado'
  if (/Pix/i.test(texto)) return 'Pix do banco desligado'
  if (/condição/i.test(texto)) return 'fora da condição do orçamento'
  return 'indisponível agora'
}

const TituloDoPasso = ({ numero, children }: { numero: number; children: React.ReactNode }) => (
  <p className="flex items-center gap-2 text-sm font-semibold">
    <span aria-hidden className="flex size-6 items-center justify-center rounded-full bg-primary/10 text-xs text-primary">
      {numero}
    </span>
    {children}
  </p>
)

/**
 * Recebimento pelo vendedor, dentro da tela do orçamento, em três passos: como o cliente vai pagar,
 * o detalhe da forma e receber. Só Pix pelo QR Code do banco, cartão pelo TEF (uma forma ou mais de
 * uma) e link de cartão à distância (lib/financeiro/recebimento-vendedor). O resto vai ao caixa.
 */
export function ReceberNoOrcamento({ orcamentoId, aoReceber, aoFechar, aoMudarPix, aoPedirLinkCartao, linkCartaoBloqueio = '' }: Props) {
  const [detalhe, setDetalhe] = useState<OrcamentoRecebimento | null>(null)
  const [carregando, setCarregando] = useState(true)
  const [erroCarga, setErroCarga] = useState('')
  const [cartoes, setCartoes] = useState<ConfigCartao[]>([])
  const [configTef, setConfigTef] = useState<ConfiguracaoTef>(CONFIGURACAO_TEF_PADRAO)
  const [pixBanco, setPixBanco] = useState<{ ativo: boolean; motivo: string }>({ ativo: false, motivo: '' })
  // Pix que já estava com o cliente ao abrir (gerado antes): o painel retoma de onde parou.
  const [pixAoAbrir, setPixAoAbrir] = useState<{ valor: number } | null>(null)
  const [modo, setModo] = useState<Modo | ''>('')
  const [parcelas, setParcelas] = useState(1)
  const [pixQr, setPixQr] = useState<PixDoCaixa | null>(null)
  const [pixRodada, setPixRodada] = useState(0)
  const [estadoTef, setEstadoTef] = useState<EstadoTef>('ocioso')
  const [mensagemTef, setMensagemTef] = useState('')
  const [transacaoTef, setTransacaoTef] = useState<string | null>(null)
  const [comprovanteTef, setComprovanteTef] = useState('')
  const [gravando, setGravando] = useState(false)
  const [erro, setErro] = useState('')
  const [recebido, setRecebido] = useState<{ texto: string; pedidoId: string | null; numero: number | null } | null>(null)
  const [divididoOcupado, setDivididoOcupado] = useState(false)
  const clienteTef = useMemo(() => criarClienteTef(configTef), [configTef])
  const caixaRef = useRef<HTMLDivElement>(null)
  const avisarRecebido = useRef(aoReceber)
  avisarRecebido.current = aoReceber
  const avisarPix = useRef(aoMudarPix)
  avisarPix.current = aoMudarPix
  const marcaDoPix = pixQr ? `${pixQr.id}:${pixQr.situacao}` : ''
  useEffect(() => {
    avisarPix.current?.()
  }, [marcaDoPix])

  useEffect(() => {
    caixaRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
  }, [])

  useEffect(() => {
    let ativo = true
    setCarregando(true)
    setErroCarga('')
    Promise.all([
      clienteHttp.get<{ orcamento: OrcamentoRecebimento }>(`/receber-pagamento/orcamentos/${orcamentoId}`),
      clienteHttp.get<{ tef: ConfiguracaoTef }>('/receber-pagamento/tef').catch(() => null),
      clienteHttp.get<{ ativo: boolean; motivo: string }>('/receber-pagamento/pix').catch(() => null),
      clienteHttp.get<{ cartoes: ConfigCartao[] }>('/cartoes-pagamento').catch(() => null),
      clienteHttp.get<{ pix: { valor: number } | null }>(`/receber-pagamento/pix/orcamento/${orcamentoId}`).catch(() => null),
    ])
      .then(([orc, tef, pix, listaCartoes, pixDoOrcamento]) => {
        if (!ativo) return
        setDetalhe(orc.data.orcamento)
        setConfigTef(tef ? normalizarConfiguracaoTef(tef.data.tef) : CONFIGURACAO_TEF_PADRAO)
        setPixBanco({ ativo: pix?.data.ativo === true, motivo: pix?.data.motivo ?? '' })
        setCartoes(listaCartoes?.data.cartoes ?? [])
        setParcelas(orc.data.orcamento.parcelasEscolhidas ?? 1)
        setPixAoAbrir(pixDoOrcamento?.data.pix ? { valor: Number(pixDoOrcamento.data.pix.valor) || 0 } : null)
      })
      .catch((falha: unknown) => {
        if (ativo) setErroCarga(extrairMensagemApi(falha, 'Não foi possível abrir o recebimento deste orçamento.'))
      })
      .finally(() => {
        if (ativo) setCarregando(false)
      })
    return () => {
      ativo = false
    }
  }, [orcamentoId])

  const total = detalhe?.total ?? 0
  const regras = useMemo(() => normalizarRegrasPagamento(detalhe?.regrasPagamento), [detalhe])
  const negociado = detalhe?.pagamentoNegociado ?? null
  const custos = detalhe?.custoCondicao ?? null
  const usaCredito = (detalhe?.creditoUsado ?? 0) > 0
  const forma: FormaDoVendedor | '' = modo && ehFormaDoVendedor(modo) ? modo : ''

  /** Por que a forma não pode ser usada aqui (texto), ou ''. */
  const bloqueioDaForma = useCallback(
    (f: FormaDoVendedor, n: number | null): string => {
      if (!detalhe) return ''
      const indisponivel = formaIndisponivelParaVendedor(f, { pixAtivo: pixBanco.ativo, tefAtivo: configTef.ativo })
      if (indisponivel) return f === 'pix' && pixBanco.motivo ? `${indisponivel} (${pixBanco.motivo})` : indisponivel
      return (
        recusaFormaNoCaixa(regras, detalhe.formasPagamento ?? [], negociado, custos, f, n) || recusaFormaMaisCara(regras, negociado, custos, f, n)
      )
    },
    [detalhe, pixBanco, configTef.ativo, regras, negociado, custos]
  )

  // Link de cartão: não junto com um Pix em aberto nem no meio do pagamento dividido.
  // O link é cartão de crédito: segue a condição do orçamento como o crédito (em 1x, a parcela mais barata),
  // só não depende do TEF. O servidor confere o mesmo ao gerar o link.
  const bloqueioDoLinkPelaCondicao = detalhe
    ? recusaFormaNoCaixa(regras, detalhe.formasPagamento ?? [], negociado, custos, 'cartao_credito', 1) ||
      recusaFormaMaisCara(regras, negociado, custos, 'cartao_credito', 1)
    : ''
  const bloqueioDoLink =
    linkCartaoBloqueio ||
    bloqueioDoLinkPelaCondicao ||
    (divididoOcupado ? 'Termine ou cancele o pagamento dividido antes de enviar o link de cartão.' : '') ||
    (pixQr?.situacao === 'ativa' ? 'Há um QR Code do Pix em aberto: cancele o Pix antes de enviar o link de cartão.' : '')

  /** Por que a opção não pode ser escolhida (texto inteiro), ou ''. */
  const bloqueioDoModo = useCallback(
    (m: Modo): string => {
      if (m === 'link') return linkCartaoBloqueio || bloqueioDoLinkPelaCondicao
      if (m === 'dividido') {
        const livres = FORMAS_DO_VENDEDOR.filter((f) => !bloqueioDaForma(f, f === 'cartao_credito' ? 1 : null))
        // Dividir pede ao menos um cartão liberado (dois cartões, ou cartão + Pix).
        return livres.some((f) => f !== 'pix') ? '' : 'Para dividir é preciso o cartão pelo TEF liberado neste orçamento. Encaminhe o cliente ao caixa.'
      }
      return bloqueioDaForma(m, m === 'cartao_credito' ? 1 : null)
    },
    [bloqueioDaForma, linkCartaoBloqueio, bloqueioDoLinkPelaCondicao]
  )

  // Abre retomando o Pix que já está com o cliente; senão, na forma negociada (ou na primeira liberada).
  useEffect(() => {
    if (!detalhe || modo) return
    if (pixAoAbrir) {
      setModo(Math.round(pixAoAbrir.valor * 100) === Math.round(total * 100) ? 'pix' : 'dividido')
      return
    }
    const livre = (f: FormaDoVendedor) => !bloqueioDaForma(f, f === 'cartao_credito' ? 1 : null)
    const daNegociada = FORMAS_DO_VENDEDOR.find((f) => f === negociado?.forma && livre(f))
    const primeira = daNegociada ?? FORMAS_DO_VENDEDOR.find(livre)
    if (primeira) setModo(primeira)
  }, [detalhe, modo, negociado, bloqueioDaForma, pixAoAbrir, total])

  const tipoCartao = forma ? tipoCartaoDaForma(forma) : null
  const cartoesDoTipo = useMemo(() => cartoes.filter((c) => c.tipo === tipoCartao && c.ativo !== false), [cartoes, tipoCartao])
  const parcelasDoCredito = forma === 'cartao_credito' ? parcelas : null
  const cartaoEscolhido = escolherCartao(cartoesDoTipo, '', parcelasDoCredito ?? 1)
  const opcoesParcelas = detalhe && forma === 'cartao_credito' ? parcelasOferecidas(detalhe, cartaoEscolhido?.taxas ?? []) : []
  const previaCartao =
    tipoCartao && cartaoEscolhido && total > 0 ? calcularRecebiveisCartao(cartaoEscolhido, total, parcelasDoCredito ?? 1, hojeIsoLocal()) : null
  const recusaCartao = !tipoCartao
    ? ''
    : !cartaoEscolhido
      ? `Nenhum cartão de ${tipoCartao === 'debito' ? 'débito' : 'crédito'} ativo. Cadastre em Configurações › Financeiro › Cartões de pagamento.`
      : previaCartao && 'erro' in previaCartao
        ? previaCartao.erro
        : ''

  const tefEmAndamento = estadoTef === 'aguardando_cartao' || estadoTef === 'processando'
  // Pix com o cliente (em aberto ou já pago): trocar de forma agora deixaria o cliente pagar duas vezes.
  const pixPreso = (forma === 'pix' && (pixQr?.situacao === 'ativa' || pixQr?.situacao === 'paga')) || (!modo && !!pixAoAbrir)
  const trocaTravada = gravando || tefEmAndamento || divididoOcupado || pixPreso
  const motivoBloqueio = (() => {
    if (!detalhe || !forma) return ''
    const daForma = bloqueioDaForma(forma, parcelasDoCredito)
    if (daForma) return daForma
    if (recusaCartao) return recusaCartao
    return ''
  })()

  function escolherModo(m: Modo) {
    if (trocaTravada || m === modo) return
    setModo(m)
    setErro('')
    setPixQr(null)
    setPixRodada((n) => n + 1)
    setEstadoTef('ocioso')
    setMensagemTef('')
    setTransacaoTef(null)
  }

  function mostrarRecebido(v: VendaRecebida, fraseMeio: string, formas?: string) {
    if (!forma && !formas) return
    setRecebido({
      pedidoId: v.id ?? null,
      numero: v.numero ?? null,
      texto: [
        `Pagamento de ${formatarMoeda(total)} recebido em ${formas ?? (forma ? ROTULO_FORMA_DO_VENDEDOR[forma] : '')}.${v.numero ? ` Pedido de venda nº ${v.numero}.` : ''}`,
        fraseMeio,
        v.nota ? `Nota fiscal nº ${v.nota.numero} emitida.` : v.avisoNota ?? '',
        fraseSeparacoes(v.separacoes ?? []),
      ]
        .filter(Boolean)
        .join(' '),
    })
    avisarRecebido.current()
  }

  const receber = useCallback(
    async (pixCobrancaId?: string) => {
      if (!detalhe || !forma || gravando) return
      setGravando(true)
      setErro('')
      // TEF aprovado nesta tentativa: se a venda não for gravada, a transação é desfeita.
      let tefAprovado: string | null = null
      try {
        const corpo: {
          formaPagamento: FormaDoVendedor
          origem: 'vendedor'
          totalEsperado: number
          numeroParcelas?: number
          cartaoId?: string
          tef?: Omit<DadosTef, 'provedor' | 'aprovadoEm'>
        } = { formaPagamento: forma, origem: 'vendedor', totalEsperado: total }
        if (forma === 'pix') {
          if (!pixCobrancaId) return
          // O mesmo caminho do "Pix aguardando": o Pix nunca é concluído duas vezes.
          const r = await concluirPixDoVendedor({ id: pixCobrancaId })
          if (!r.ok) {
            setErro(r.erro)
            return
          }
          mostrarRecebido(r.venda, 'Pix do QR Code confirmado pelo banco.')
          return
        } else {
          const numeroParcelas = forma === 'cartao_credito' ? parcelas : 1
          if (forma === 'cartao_credito') corpo.numeroParcelas = numeroParcelas
          if (cartaoEscolhido) corpo.cartaoId = cartaoEscolhido.id
          // Antes de cobrar o cartão: o orçamento salvo ainda tem o valor mostrado aqui?
          const atual = await clienteHttp.get<{ orcamento: OrcamentoRecebimento }>(`/receber-pagamento/orcamentos/${detalhe.id}`)
          if (Math.round((atual.data.orcamento.total ?? 0) * 100) !== Math.round(total * 100)) {
            setErro(
              `O orçamento foi alterado depois que o recebimento foi aberto (era ${formatarMoeda(total)}, agora ${formatarMoeda(atual.data.orcamento.total ?? 0)}). Clique em Cancelar recebimento e abra de novo. Nada foi cobrado.`
            )
            return
          }
          const semEstoque = atual.data.orcamento.semEstoque ?? []
          if (semEstoque.length) {
            setErro(`Sem estoque disponível: ${semEstoque.join('; ')}. Nada foi cobrado.`)
            return
          }
          // Link de cartão com o cliente: deixa de valer antes de cobrar no pinpad. Já pago ou não cancelado, para aqui.
          await clienteHttp.post(`/receber-pagamento/orcamentos/${detalhe.id}/encerrar-link`, {})
          // 1ª fase do TEF: o cliente passa o cartão no pinpad.
          const transacaoId = novoIdTransacaoTef()
          setTransacaoTef(transacaoId)
          setMensagemTef('')
          setEstadoTef('aguardando_cartao')
          const resposta = await clienteTef.iniciar(
            { transacaoId, forma, valor: total, parcelas: numeroParcelas, referencia: `Orçamento ${detalhe.numero}` },
            (estado, mensagem) => {
              setEstadoTef(estado)
              setMensagemTef(mensagem ?? '')
            }
          )
          setEstadoTef(resposta.estado)
          setMensagemTef(resposta.mensagem ?? '')
          if (resposta.estado !== 'aprovada') return
          tefAprovado = transacaoId
          setComprovanteTef(resposta.comprovanteCliente)
          // A bandeira vem do pinpad: o recebível usa o cartão cadastrado dela.
          const daBandeira = cartaoDaBandeira(cartoesDoTipo, resposta.bandeira, numeroParcelas)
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

        const { data } = await clienteHttp.post<{ venda: VendaRecebida }>(`/receber-pagamento/orcamentos/${detalhe.id}`, corpo)
        // 2ª fase do TEF: venda gravada → confirma a transação.
        let fraseMeio = corpo.tef
          ? `TEF aprovado: NSU ${corpo.tef.nsu}, autorização ${corpo.tef.codigoAutorizacao}${corpo.tef.bandeira ? `, ${corpo.tef.bandeira}` : ''}.`
          : ''
        if (tefAprovado) {
          const confirmada = await clienteTef.confirmar(tefAprovado).then(
            () => true,
            () => false
          )
          if (!confirmada) fraseMeio += ' Atenção: o TEF não confirmou a transação; confira no sistema do TEF antes de liberar o cliente.'
          tefAprovado = null
        }
        mostrarRecebido(data.venda, fraseMeio)
      } catch (falha: unknown) {
        const motivo = extrairMensagemApi(falha, 'Não foi possível receber o pagamento.')
        if (tefAprovado) {
          // Sem resposta do servidor a venda pode ter sido gravada: confere antes de desfazer o cartão.
          const situacao = await situacaoDaVendaAposFalha(falha, () =>
            clienteHttp.get<{ orcamento: OrcamentoRecebimento }>(`/receber-pagamento/orcamentos/${detalhe.id}`).then((r) => !!r.data.orcamento.jaRecebido)
          )
          if (situacao === 'gravada') {
            const confirmada = await clienteTef.confirmar(tefAprovado).then(
              () => true,
              () => false
            )
            mostrarRecebido({}, AVISO_VENDA_GRAVADA_SEM_RESPOSTA + (confirmada ? '' : ' Atenção: o TEF não confirmou a transação; confira no sistema do TEF.'))
            return
          }
          if (situacao === 'incerta') {
            setEstadoTef('erro')
            setMensagemTef(AVISO_VENDA_INCERTA)
            setErro(motivo)
            return
          }
          // A venda não foi gravada: desfaz o TEF para o cliente não ser cobrado.
          const desfeita = await clienteTef.desfazer(tefAprovado).then(
            () => true,
            () => false
          )
          setEstadoTef(desfeita ? 'cancelada' : 'erro')
          setMensagemTef(
            desfeita
              ? 'A venda não foi gravada e a transação TEF foi desfeita: o cliente não foi cobrado.'
              : 'A venda não foi gravada e o TEF não respondeu ao desfazimento: estorne a transação no sistema do TEF.'
          )
        }
        setErro(motivo)
      } finally {
        setGravando(false)
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- mostrarRecebido usa só o que já está aqui
    [detalhe, forma, gravando, parcelas, cartaoEscolhido, cartoesDoTipo, clienteTef, total]
  )

  // Pix: quando o banco confirma, conclui sozinho (uma vez por cobrança).
  const pixConcluido = useRef<string | null>(null)
  useEffect(() => {
    if (forma !== 'pix' || pixQr?.situacao !== 'paga' || recebido || pixConcluido.current === pixQr.id) return
    pixConcluido.current = pixQr.id
    void receber(pixQr.id)
  }, [forma, pixQr, recebido, receber])

  async function cancelarNoPinpad() {
    if (!transacaoTef) return
    await clienteTef.cancelar(transacaoTef).catch(() => undefined)
    setMensagemTef('Cancelamento pedido ao pinpad…')
  }

  const opcoes = OPCOES.filter((o) => o.modo !== 'link' || !!aoPedirLinkCartao).map((o) => ({ ...o, bloqueio: bloqueioDoModo(o.modo) }))
  const bloqueadas = opcoes.filter((o) => o.bloqueio)
  const nenhumaLivre = !!detalhe && opcoes.every((o) => o.bloqueio)

  return (
    <div ref={caixaRef} id="receber-no-orcamento" className="print:hidden">
      <CardPadrao
        titulo="Receber pagamento"
        acoes={
          <Button type="button" variant="outline" name="receber-vendedor-fechar" className="min-h-11" disabled={gravando || tefEmAndamento || divididoOcupado} onClick={aoFechar}>
            {recebido ? 'Fechar' : 'Cancelar recebimento'}
          </Button>
        }
      >
        {carregando ? (
          <p role="status" className="text-sm text-muted-foreground">
            Carregando o recebimento…
          </p>
        ) : erroCarga ? (
          <p role="alert" className="text-sm text-destructive">
            {erroCarga}
          </p>
        ) : recebido ? (
          <div className="space-y-3">
            <p id="receber-vendedor-resultado" role="status" className="rounded-md border border-emerald-600/40 bg-emerald-50 p-3 text-sm text-foreground dark:bg-emerald-950/30">
              {recebido.texto}
            </p>
            {comprovanteTef ? (
              <div className="space-y-1">
                <p className="text-sm font-medium">Comprovante do cartão (via do cliente)</p>
                <pre className="max-h-60 overflow-auto rounded-md border bg-muted p-2 text-xs">{comprovanteTef}</pre>
              </div>
            ) : null}
            {recebido.pedidoId ? (
              <a
                href={`/pedidos-venda/${recebido.pedidoId}`}
                className="inline-flex min-h-11 items-center rounded-md border border-input px-3 text-sm font-medium underline"
              >
                Abrir o pedido de venda{recebido.numero ? ` nº ${recebido.numero}` : ''} (nota fiscal e entrega)
              </a>
            ) : null}
          </div>
        ) : !detalhe ? null : detalhe.foraDeVenda ? (
          <p role="status" className="text-sm">
            Este orçamento não está mais em aberto (perdido, expirado ou cancelado): não dá para receber. Reabra o orçamento para vender.
          </p>
        ) : detalhe.jaRecebido ? (
          <p role="status" className="text-sm">
            Este orçamento já foi recebido.
          </p>
        ) : usaCredito ? (
          <p id="receber-vendedor-so-caixa" role="alert" className="text-sm text-destructive">
            Este orçamento usa crédito do cliente: o recebimento é só no caixa. Encaminhe o cliente ao caixa.
          </p>
        ) : (
          <div className="space-y-5">
            <div id="receber-vendedor-resumo" className="rounded-md bg-muted px-4 py-3">
              <p className="text-sm text-muted-foreground">
                Orçamento nº {detalhe.numero} · {detalhe.clienteNome}
              </p>
              <p className="text-2xl font-bold text-primary" role="status">
                {formatarMoeda(total)}
              </p>
              <p className="text-sm text-muted-foreground">
                {negociado?.rotulo ? `Negociado: ${negociado.rotulo}. ` : ''}O valor é o do orçamento e não muda aqui.
              </p>
            </div>

            <fieldset className="space-y-2" disabled={gravando || tefEmAndamento}>
              <legend className="mb-2">
                <TituloDoPasso numero={1}>Como o cliente vai pagar</TituloDoPasso>
              </legend>
              <div className="grid grid-cols-2 gap-2 max-[374px]:grid-cols-1 md:grid-cols-3 xl:grid-cols-5">
                {opcoes.map(({ modo: m, rotulo, detalhe: sub, icone: Icone, bloqueio }) => {
                  const id = `receber-vendedor-forma-${m}`
                  const marcada = modo === m
                  // Com Pix em aberto (ou no meio do dividido), só a opção atual fica ligada.
                  const travada = !!bloqueio || (trocaTravada && !marcada)
                  const nota = bloqueio
                    ? `Bloqueada: ${motivoCurto(bloqueio)}`
                    : negociado?.forma === m
                      ? `Negociado${m === 'cartao_credito' && negociado.parcelas ? ` (até ${negociado.parcelas}x)` : ''}`
                      : sub
                  return (
                    <label
                      key={m}
                      htmlFor={id}
                      title={bloqueio || undefined}
                      className={cn(
                        'flex min-h-20 cursor-pointer flex-col gap-1 rounded-md border border-border p-3 text-sm',
                        marcada && 'border-2 border-primary bg-primary/5',
                        travada && 'cursor-not-allowed bg-muted/50 text-muted-foreground'
                      )}
                    >
                      <span className="flex items-center gap-2">
                        <input
                          type="radio"
                          id={id}
                          name="receber-vendedor-forma"
                          value={m}
                          className="size-4 accent-primary"
                          checked={marcada}
                          disabled={travada}
                          onChange={() => escolherModo(m)}
                        />
                        <Icone className="size-5 shrink-0" aria-hidden />
                        <span className="font-medium">{rotulo}</span>
                      </span>
                      <span className={cn('text-xs', bloqueio ? 'text-destructive' : 'text-muted-foreground')}>{nota}</span>
                    </label>
                  )
                })}
              </div>
              {pixPreso ? (
                <p id="receber-vendedor-troca-travada" role="status" className="text-xs text-muted-foreground">
                  {pixQr?.situacao === 'paga'
                    ? 'O cliente já pagou o Pix: o recebimento é concluído em Pix.'
                    : 'Há um Pix com o cliente. Para receber de outra forma, cancele o Pix antes (botão "Cancelar este Pix", abaixo).'}
                </p>
              ) : null}
              {bloqueadas.length ? (
                <details className="text-xs text-muted-foreground">
                  <summary className="min-h-6 cursor-pointer">Por que há formas bloqueadas ({bloqueadas.length})</summary>
                  <ul className="mt-1 list-disc space-y-1 pl-5">
                    {bloqueadas.map((o) => (
                      <li key={o.modo}>
                        <span className="font-medium">{o.rotulo}:</span> {o.bloqueio}
                      </li>
                    ))}
                  </ul>
                </details>
              ) : null}
            </fieldset>

            {nenhumaLivre || !modo ? (
              <p id="receber-vendedor-sem-forma" role="alert" className="text-sm text-destructive">
                Nenhuma forma pode ser recebida aqui agora. Encaminhe o cliente ao caixa.
              </p>
            ) : null}

            {forma === 'cartao_credito' && opcoesParcelas.length ? (
              <fieldset className="space-y-2" disabled={gravando || tefEmAndamento}>
                <legend className="mb-2">
                  <TituloDoPasso numero={2}>Em quantas parcelas</TituloDoPasso>
                </legend>
                <div className="flex flex-wrap gap-2">
                  {opcoesParcelas.map((p) => {
                    const cara = bloqueioDaForma('cartao_credito', p.numeroParcelas)
                    const id = `receber-vendedor-parcelas-${p.numeroParcelas}`
                    const marcada = parcelas === p.numeroParcelas
                    return (
                      <label
                        key={p.numeroParcelas}
                        htmlFor={id}
                        title={cara || undefined}
                        className={cn(
                          'flex min-h-11 cursor-pointer items-center gap-2 rounded-md border border-border px-3 text-sm',
                          marcada && 'border-2 border-primary bg-primary/5',
                          cara && 'cursor-not-allowed bg-muted/50 text-muted-foreground'
                        )}
                      >
                        <input
                          type="radio"
                          id={id}
                          name="receber-vendedor-parcelas"
                          value={p.numeroParcelas}
                          className="size-4 accent-primary"
                          checked={marcada}
                          disabled={!!cara}
                          onChange={() => setParcelas(p.numeroParcelas)}
                        />
                        <span>
                          {p.numeroParcelas}x de {formatarMoeda(Math.round((total / p.numeroParcelas) * 100) / 100)}
                          {cara ? ' · bloqueada, custa mais' : ''}
                        </span>
                      </label>
                    )
                  })}
                </div>
              </fieldset>
            ) : null}

            {modo ? (
              <div className="space-y-3">
                <TituloDoPasso numero={forma === 'cartao_credito' && opcoesParcelas.length ? 3 : 2}>
                  {modo === 'link' ? 'Enviar o link' : modo === 'dividido' ? 'Dividir e receber' : 'Receber'}
                </TituloDoPasso>

                {modo === 'dividido' ? (
                  <ReceberDivididoDoVendedor
                    detalhe={detalhe}
                    total={total}
                    cartoes={cartoes}
                    clienteTef={clienteTef}
                    bloqueioDaForma={bloqueioDaForma}
                    pixInicial={pixAoAbrir && Math.round(pixAoAbrir.valor * 100) !== Math.round(total * 100) ? pixAoAbrir.valor : undefined}
                    aoOcupado={setDivididoOcupado}
                    aoMudarPix={() => avisarPix.current?.()}
                    aoReceber={(venda, resumo) => {
                      setComprovanteTef(resumo.comprovante)
                      mostrarRecebido(venda, resumo.fraseMeio, resumo.formas)
                    }}
                  />
                ) : null}

                {modo === 'link' ? (
                  <div id="receber-vendedor-link-cartao" className="space-y-2 rounded-md border border-border bg-muted/40 p-3 text-sm">
                    <p>O cliente recebe um link, paga com o cartão de crédito dele e o recebimento é concluído sozinho. Você pode continuar vendendo.</p>
                    <BotaoPrimario type="button" name="enviar-link-cartao" className="min-h-11 w-full sm:w-auto" disabled={!!bloqueioDoLink} onClick={aoPedirLinkCartao}>
                      <Link2 className="mr-1 size-4" aria-hidden />
                      Enviar link de cartão de {formatarMoeda(total)}
                    </BotaoPrimario>
                    {bloqueioDoLink ? (
                      <p id="receber-vendedor-link-cartao-motivo" role="status" className="text-xs text-muted-foreground">
                        {bloqueioDoLink}
                      </p>
                    ) : null}
                  </div>
                ) : null}

                {forma === 'pix' && !bloqueioDaForma('pix', null) ? (
                  <>
                    <PixQrCodeDoCaixa
                      key={`${detalhe.id}-${pixRodada}`}
                      orcamentoId={detalhe.id}
                      total={total}
                      valorFormatado={formatarMoeda(total)}
                      aoMudar={setPixQr}
                      depoisDePago="O recebimento é concluído sozinho."
                      doVendedor
                    />
                    {pixQr?.situacao === 'ativa' ? (
                      <p id="receber-vendedor-pix-distancia" className="rounded-md border border-border bg-muted/40 p-3 text-sm">
                        Cliente fora do balcão (WhatsApp)? Copie o código, envie a ele e pode sair desta tela e continuar vendendo: este orçamento fica em{' '}
                        <strong>Pix aguardando</strong> (no alto da tela e em Vendas › Orçamentos) e o recebimento é concluído sozinho quando o Pix cair.
                      </p>
                    ) : null}
                    {pixQr?.situacao === 'paga' && !gravando && erro ? (
                      <BotaoPrimario type="button" name="receber-vendedor-pix-concluir" className="min-h-11" onClick={() => void receber(pixQr.id)}>
                        Tentar concluir o recebimento do Pix de novo
                      </BotaoPrimario>
                    ) : null}
                  </>
                ) : null}

                {tipoCartao && !motivoBloqueio ? (
                  <div className="space-y-2 rounded-md border border-border bg-muted/40 p-3 text-sm" data-tef-estado={estadoTef}>
                    <BotaoPrimario type="button" name="receber-vendedor-tef" className="min-h-12 w-full text-base" disabled={gravando || tefEmAndamento} onClick={() => void receber()}>
                      <CreditCard className="mr-1 size-5" aria-hidden />
                      {tefEmAndamento ? 'Aguardando o pinpad…' : `Passar o cartão e receber ${formatarMoeda(total)}`}
                    </BotaoPrimario>
                    <p id="receber-vendedor-tef-estado" role="status" aria-live="polite" className="font-medium">
                      Situação: {mensagemTef || TEXTO_ESTADO_TEF[estadoTef]}
                    </p>
                    {tefEmAndamento ? (
                      <Button type="button" variant="outline" name="receber-vendedor-tef-cancelar" className="min-h-11" onClick={() => void cancelarNoPinpad()}>
                        Cancelar no pinpad
                      </Button>
                    ) : null}
                    <p className="text-xs text-muted-foreground">Se o TEF estiver fora do ar, não use a maquininha (POS) aqui: encaminhe o cliente ao caixa.</p>
                  </div>
                ) : null}

                {motivoBloqueio ? (
                  <p id="receber-vendedor-motivo" role="status" className="text-sm text-muted-foreground">
                    {motivoBloqueio}
                  </p>
                ) : null}
                {gravando && !tefEmAndamento ? (
                  <p role="status" className="text-sm text-muted-foreground">
                    Gravando o recebimento…
                  </p>
                ) : null}
                {erro ? (
                  <p id="receber-vendedor-erro" role="alert" className="text-sm font-medium text-destructive">
                    {erro}
                  </p>
                ) : null}
              </div>
            ) : null}

            <p className="text-xs text-muted-foreground">Dinheiro, boleto, crédito do cliente e maquininha (POS) são recebidos no caixa.</p>
          </div>
        )}
      </CardPadrao>
    </div>
  )
}
