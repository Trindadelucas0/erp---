'use client'

import { useEffect, useRef, useState } from 'react'
import { CreditCard } from 'lucide-react'
import { PixQrCodeDoCaixa, type PixDoCaixa } from '@/components/receber-pagamento/pix-qr-code'
import { lerReais } from '@/components/receber-pagamento/pagamento-dividido'
import { BotaoPrimario } from '@/components/ui/botao-primario'
import { Button } from '@/components/ui/button'
import { classesCampo } from '@/components/ui/classes-campo'
import { extrairMensagemApi } from '@/lib/extrair-mensagem-api'
import { calcularRecebiveisCartao, cartaoDaBandeira, escolherCartao, tipoCartaoDaForma, type ConfigCartao } from '@/lib/financeiro/recebimento-cartao'
import { FORMAS_DO_VENDEDOR, ROTULO_FORMA_DO_VENDEDOR, type FormaDoVendedor } from '@/lib/financeiro/recebimento-vendedor'
import { TEXTO_ESTADO_TEF, type EstadoTef } from '@/lib/financeiro/tef'
import { formatarMoeda, parcelasOferecidas, type OrcamentoRecebimento } from '@/lib/receber-pagamento-orcamento'
import { novoIdTransacaoTef, type ClienteTef } from '@/lib/tef/cliente-tef'
import { AVISO_VENDA_GRAVADA_SEM_RESPOSTA, AVISO_VENDA_INCERTA, situacaoDaVendaAposFalha } from '@/lib/venda-apos-falha'
import { clienteHttp } from '@/services/api'

export const MAXIMO_PARTES_DO_VENDEDOR = 3

export type VendaRecebida = {
  id?: string
  numero?: number
  separacoes?: number[]
  nota?: { numero?: number | string } | null
  avisoNota?: string | null
}

type Parte = { forma: FormaDoVendedor; valor: string; parcelas: number }

/** Cartão já aprovado no pinpad nesta tentativa: confirmado se a venda gravar, desfeito se não. */
type Aprovada = {
  indice: number
  transacaoId: string
  cartaoId: string | null
  nsu: string
  codigoAutorizacao: string
  bandeira: string
  comprovanteCliente: string
  comprovanteLoja: string
}

/** montando: escolhendo as partes · cartoes: passando no pinpad · pix: esperando o Pix · gravando: fechando a venda. */
type Etapa = 'montando' | 'cartoes' | 'pix' | 'gravando'

type Props = {
  detalhe: OrcamentoRecebimento
  total: number
  cartoes: ConfigCartao[]
  clienteTef: ClienteTef
  /** Por que a forma (e as parcelas, no crédito) não pode ser usada aqui, ou ''. */
  bloqueioDaForma: (forma: FormaDoVendedor, parcelas: number | null) => string
  aoReceber: (venda: VendaRecebida, resumo: { formas: string; fraseMeio: string; comprovante: string }) => void
  /** true enquanto há cartão aprovado ou Pix em aberto: a tela não deixa fechar o painel. */
  aoOcupado: (ocupado: boolean) => void
  /** O QR Code da parte em Pix foi gerado, pago ou cancelado: a tela do orçamento confere a trava. */
  aoMudarPix: () => void
  /** Pix de parte que já está com o cliente (gerado antes): a parte em Pix abre com esse valor. */
  pixInicial?: number
}

const arred = (v: number) => Math.round(v * 100) / 100
const valorBr = (v: number) => v.toFixed(2).replace('.', ',')
const hojeIso = () => {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
const valorDe = (p: Parte) => {
  const v = lerReais(p.valor)
  return Number.isFinite(v) ? arred(v) : NaN
}

/**
 * Pagamento dividido pelo vendedor: 2 a 3 formas entre cartão (TEF) e Pix (QR Code do banco).
 * Os cartões passam primeiro, um por vez; o Pix (um só) fica por último, com QR Code só do valor
 * da parte. Se um cartão for negado ou o Pix não sair, os cartões já aprovados são desfeitos no
 * TEF e o cliente não é cobrado. A venda só é gravada com todas as partes confirmadas.
 */
export function ReceberDivididoDoVendedor({ detalhe, total, cartoes, clienteTef, bloqueioDaForma, aoReceber, aoOcupado, aoMudarPix, pixInicial }: Props) {
  const [partes, setPartes] = useState<Parte[]>(() =>
    pixInicial && pixInicial > 0 && pixInicial < total
      ? [
          { forma: 'cartao_credito', valor: valorBr(arred(total - pixInicial)), parcelas: 1 },
          { forma: 'pix', valor: valorBr(pixInicial), parcelas: 1 },
        ]
      : [
          { forma: 'cartao_credito', valor: '', parcelas: 1 },
          { forma: 'pix', valor: '', parcelas: 1 },
        ]
  )
  const [etapa, setEtapa] = useState<Etapa>('montando')
  const [parteNoPinpad, setParteNoPinpad] = useState<number | null>(null)
  const [estadoTef, setEstadoTef] = useState<EstadoTef>('ocioso')
  const [mensagemTef, setMensagemTef] = useState('')
  const [transacaoTef, setTransacaoTef] = useState<string | null>(null)
  const [aprovadas, setAprovadas] = useState<Aprovada[]>([])
  const [pixQr, setPixQr] = useState<PixDoCaixa | null>(null)
  const [pixRodada, setPixRodada] = useState(0)
  const [cancelando, setCancelando] = useState(false)
  const [erro, setErro] = useState('')
  const aprovadasRef = useRef<Aprovada[]>([])
  const concluido = useRef(false)
  const tefRef = useRef(clienteTef)
  tefRef.current = clienteTef
  const avisarOcupado = useRef(aoOcupado)
  avisarOcupado.current = aoOcupado
  const avisarPix = useRef(aoMudarPix)
  avisarPix.current = aoMudarPix

  const ocupado = etapa !== 'montando'
  useEffect(() => {
    avisarOcupado.current(ocupado)
  }, [ocupado])

  const marcaDoPix = pixQr ? `${pixQr.id}:${pixQr.situacao}` : ''
  useEffect(() => {
    avisarPix.current()
  }, [marcaDoPix])

  // Saiu da tela com cartão aprovado e a venda sem gravar: desfaz, para o cliente não ser cobrado.
  useEffect(
    () => () => {
      avisarOcupado.current(false)
      if (concluido.current) return
      for (const a of aprovadasRef.current) void tefRef.current.desfazer(a.transacaoId).catch(() => undefined)
    },
    []
  )

  const hoje = hojeIso()
  const cartaoDaParte = (p: Parte) => {
    const tipo = tipoCartaoDaForma(p.forma)
    if (!tipo) return null
    return escolherCartao(cartoes.filter((c) => c.tipo === tipo && c.ativo !== false), '', p.forma === 'cartao_credito' ? p.parcelas : 1)
  }
  const parcelasDaParte = (p: Parte) => (p.forma === 'cartao_credito' ? parcelasOferecidas(detalhe, cartaoDaParte(p)?.taxas ?? []) : [])

  const soma = arred(partes.reduce((s, p) => s + (Number.isFinite(valorDe(p)) ? valorDe(p) : 0), 0))
  const falta = arred(total - soma)
  const problemas: string[] = []
  partes.forEach((p, i) => {
    const n = i + 1
    const valor = valorDe(p)
    if (!Number.isFinite(valor) || valor <= 0) {
      problemas.push(`Informe o valor da parte ${n}.`)
      return
    }
    const bloqueio = bloqueioDaForma(p.forma, p.forma === 'cartao_credito' ? p.parcelas : null)
    if (bloqueio) {
      problemas.push(`Parte ${n}: ${bloqueio}`)
      return
    }
    if (tipoCartaoDaForma(p.forma)) {
      const cartao = cartaoDaParte(p)
      if (!cartao) problemas.push(`Parte ${n}: nenhum cartão de ${p.forma === 'cartao_debito' ? 'débito' : 'crédito'} ativo. Cadastre em Configurações › Financeiro › Cartões de pagamento.`)
      else {
        const previa = calcularRecebiveisCartao(cartao, valor, p.forma === 'cartao_credito' ? p.parcelas : 1, hoje)
        if ('erro' in previa) problemas.push(`Parte ${n}: ${previa.erro}`)
      }
    }
  })
  if (partes.filter((p) => p.forma === 'pix').length > 1) problemas.push('Use o Pix em uma parte só (os cartões passam primeiro e o Pix fica por último).')
  if (Math.abs(falta) > 0.005 && !problemas.some((t) => t.startsWith('Informe o valor'))) {
    problemas.push(falta > 0 ? `Faltam ${formatarMoeda(falta)} para fechar o total.` : `As formas passam ${formatarMoeda(-falta)} do total.`)
  }

  const indicePix = partes.findIndex((p) => p.forma === 'pix')
  const valorDoPix = indicePix >= 0 ? valorDe(partes[indicePix]) : 0

  function mudar(i: number, patch: Partial<Parte>) {
    setErro('')
    setPartes((atual) => atual.map((p, j) => (j === i ? { ...p, ...patch } : p)))
  }

  function usarRestante(i: number) {
    const outras = arred(partes.reduce((s, p, j) => (j === i || !Number.isFinite(valorDe(p)) ? s : s + valorDe(p)), 0))
    const resto = arred(total - outras)
    if (resto > 0) mudar(i, { valor: valorBr(resto) })
  }

  function guardarAprovadas(lista: Aprovada[]) {
    aprovadasRef.current = lista
    setAprovadas(lista)
  }

  /** Desfaz no TEF os cartões aprovados; devolve a frase para a tela. */
  async function desfazerCartoes(): Promise<string> {
    const lista = aprovadasRef.current
    if (!lista.length) return ''
    const feitos = await Promise.all(lista.map((a) => tefRef.current.desfazer(a.transacaoId).then(() => true, () => false)))
    guardarAprovadas([])
    return feitos.every(Boolean)
      ? ` ${lista.length > 1 ? 'Os cartões aprovados foram desfeitos' : 'O cartão aprovado foi desfeito'} no TEF: o cliente não foi cobrado.`
      : ' ATENÇÃO: o TEF não respondeu ao desfazimento de um cartão já aprovado. Estorne a transação no sistema do TEF antes de liberar o cliente.'
  }

  async function voltarAoInicio(motivo: string) {
    const frase = await desfazerCartoes()
    setEtapa('montando')
    setParteNoPinpad(null)
    setEstadoTef('ocioso')
    setMensagemTef('')
    setTransacaoTef(null)
    setPixQr(null)
    setPixRodada((n) => n + 1)
    setErro(motivo + frase)
  }

  async function gravar(pixCobrancaId: string | null) {
    setEtapa('gravando')
    const lista = aprovadasRef.current
    const corpo = {
      origem: 'vendedor',
      totalEsperado: total,
      pagamentos: partes.map((p, i) => {
        const aprovada = lista.find((a) => a.indice === i)
        const base = { forma: p.forma, valor: valorDe(p) }
        if (p.forma === 'pix') return { ...base, pixCobrancaId }
        return {
          ...base,
          numeroParcelas: p.forma === 'cartao_credito' ? p.parcelas : 1,
          cartaoId: aprovada?.cartaoId ?? undefined,
          tef: aprovada
            ? {
                transacaoId: aprovada.transacaoId,
                nsu: aprovada.nsu,
                codigoAutorizacao: aprovada.codigoAutorizacao,
                bandeira: aprovada.bandeira,
                comprovanteCliente: aprovada.comprovanteCliente,
                comprovanteLoja: aprovada.comprovanteLoja,
              }
            : undefined,
        }
      }),
    }
    try {
      const { data } = await clienteHttp.post<{ venda: VendaRecebida }>(`/receber-pagamento/orcamentos/${detalhe.id}`, corpo)
      // Venda gravada: confirma cada transação TEF.
      const confirmadas = await Promise.all(lista.map((a) => tefRef.current.confirmar(a.transacaoId).then(() => true, () => false)))
      concluido.current = true
      const fraseTef = lista.map((a) => `TEF aprovado: NSU ${a.nsu}, autorização ${a.codigoAutorizacao}${a.bandeira ? `, ${a.bandeira}` : ''}.`).join(' ')
      const frasePix = pixCobrancaId ? ' Pix do QR Code confirmado pelo banco.' : ''
      const aviso = confirmadas.every(Boolean) ? '' : ' Atenção: o TEF não confirmou uma das transações; confira no sistema do TEF antes de liberar o cliente.'
      aoReceber(data.venda, {
        formas: partes.map((p) => `${ROTULO_FORMA_DO_VENDEDOR[p.forma]} ${formatarMoeda(valorDe(p))}`).join(' + '),
        fraseMeio: `${fraseTef}${frasePix}${aviso}`.trim(),
        comprovante: lista.map((a) => a.comprovanteCliente).filter(Boolean).join('\n\n'),
      })
      guardarAprovadas([])
      setEtapa('montando')
    } catch (falha: unknown) {
      const motivo = extrairMensagemApi(falha, 'Não foi possível receber o pagamento.')
      if (lista.length) {
        // Sem resposta do servidor a venda pode ter sido gravada: confere antes de desfazer os cartões.
        const situacao = await situacaoDaVendaAposFalha(falha, () =>
          clienteHttp.get<{ orcamento: OrcamentoRecebimento }>(`/receber-pagamento/orcamentos/${detalhe.id}`).then((r) => !!r.data.orcamento.jaRecebido)
        )
        if (situacao !== 'recusada') {
          // Daqui em diante estes cartões não são desfeitos sozinhos (nem ao fechar o painel).
          guardarAprovadas([])
          setEtapa('montando')
          if (situacao === 'gravada') {
            concluido.current = true
            const confirmadas = await Promise.all(lista.map((a) => tefRef.current.confirmar(a.transacaoId).then(() => true, () => false)))
            aoReceber(
              {},
              {
                formas: partes.map((p) => `${ROTULO_FORMA_DO_VENDEDOR[p.forma]} ${formatarMoeda(valorDe(p))}`).join(' + '),
                fraseMeio: AVISO_VENDA_GRAVADA_SEM_RESPOSTA + (confirmadas.every(Boolean) ? '' : ' Atenção: o TEF não confirmou uma das transações; confira no sistema do TEF.'),
                comprovante: lista.map((a) => a.comprovanteCliente).filter(Boolean).join('\n\n'),
              }
            )
          } else {
            setErro(`${AVISO_VENDA_INCERTA} (${motivo})`)
          }
          return
        }
      }
      const pixPago = pixCobrancaId
        ? ` O Pix de ${formatarMoeda(valorDoPix)} já foi pago pelo cliente e continua guardado neste orçamento: resolva o motivo acima e receba de novo, com o Pix neste mesmo valor (ou peça ao Administrador a devolução).`
        : ''
      await voltarAoInicio(`A venda não foi gravada: ${motivo}${pixPago}`)
    }
  }

  /** Trava do duplo clique: a etapa só muda depois da conferência no servidor, e o cartão passaria duas vezes. */
  const iniciando = useRef(false)
  const [conferindo, setConferindo] = useState(false)
  async function comecar() {
    if (iniciando.current || problemas.length || etapa !== 'montando') return
    iniciando.current = true
    setConferindo(true)
    try {
      await cobrarAsPartes()
    } finally {
      iniciando.current = false
      setConferindo(false)
    }
  }

  async function cobrarAsPartes() {
    setErro('')
    // Antes de cobrar qualquer cartão: o orçamento salvo ainda tem o valor mostrado aqui?
    if (partes.some((p) => p.forma !== 'pix')) {
      try {
        const atual = await clienteHttp.get<{ orcamento: OrcamentoRecebimento }>(`/receber-pagamento/orcamentos/${detalhe.id}`)
        if (Math.round((atual.data.orcamento.total ?? 0) * 100) !== Math.round(total * 100)) {
          setErro(`O orçamento foi alterado: o total agora é ${formatarMoeda(atual.data.orcamento.total ?? 0)}. Feche e abra o recebimento de novo. Nada foi cobrado.`)
          return
        }
        // Link de cartão com o cliente: deixa de valer antes de cobrar no pinpad. Já pago ou não cancelado, para aqui.
        await clienteHttp.post(`/receber-pagamento/orcamentos/${detalhe.id}/encerrar-link`, {})
      } catch (falha: unknown) {
        setErro(`${extrairMensagemApi(falha, 'Não foi possível conferir o orçamento antes de cobrar.')} Nada foi cobrado.`)
        return
      }
    }
    setEtapa('cartoes')
    guardarAprovadas([])
    for (const [i, p] of partes.entries()) {
      if (p.forma === 'pix') continue
      const parcelas = p.forma === 'cartao_credito' ? p.parcelas : 1
      const transacaoId = novoIdTransacaoTef()
      setParteNoPinpad(i)
      setTransacaoTef(transacaoId)
      setMensagemTef('')
      setEstadoTef('aguardando_cartao')
      const resposta = await clienteTef
        .iniciar({ transacaoId, forma: p.forma, valor: valorDe(p), parcelas, referencia: `Orçamento ${detalhe.numero} (parte ${i + 1})` }, (estado, mensagem) => {
          setEstadoTef(estado)
          setMensagemTef(mensagem ?? '')
        })
        .catch((): { estado: 'erro'; mensagem: string } => ({ estado: 'erro', mensagem: 'Falha na comunicação com o TEF.' }))
      setEstadoTef(resposta.estado)
      if (resposta.estado !== 'aprovada') {
        await voltarAoInicio(`Parte ${i + 1} (${ROTULO_FORMA_DO_VENDEDOR[p.forma]}): ${resposta.mensagem || TEXTO_ESTADO_TEF[resposta.estado]}`)
        return
      }
      // A bandeira vem do pinpad: o recebível usa o cartão cadastrado dela.
      const tipo = tipoCartaoDaForma(p.forma)
      const doTipo = cartoes.filter((c) => c.tipo === tipo && c.ativo !== false)
      const cartao = cartaoDaBandeira(doTipo, resposta.bandeira, parcelas) ?? cartaoDaParte(p)
      guardarAprovadas([
        ...aprovadasRef.current,
        {
          indice: i,
          transacaoId,
          cartaoId: cartao?.id ?? null,
          nsu: resposta.nsu,
          codigoAutorizacao: resposta.codigoAutorizacao,
          bandeira: resposta.bandeira,
          comprovanteCliente: resposta.comprovanteCliente,
          comprovanteLoja: resposta.comprovanteLoja,
        },
      ])
    }
    setParteNoPinpad(null)
    setTransacaoTef(null)
    if (indicePix >= 0) {
      setPixQr(null)
      setPixRodada((n) => n + 1)
      setEtapa('pix')
      return
    }
    await gravar(null)
  }

  // Pix (a última parte): pago → grava a venda; cancelado ou vencido → desfaz os cartões.
  const pixTratado = useRef('')
  useEffect(() => {
    if (etapa !== 'pix' || !pixQr || pixTratado.current === marcaDoPix) return
    if (pixQr.situacao === 'paga') {
      pixTratado.current = marcaDoPix
      void gravar(pixQr.id)
    } else if (pixQr.situacao === 'cancelada' || pixQr.situacao === 'expirada') {
      pixTratado.current = marcaDoPix
      void voltarAoInicio(pixQr.situacao === 'expirada' ? 'O QR Code do Pix venceu sem pagamento.' : 'O Pix foi cancelado.')
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reage só à mudança do Pix
  }, [etapa, marcaDoPix])

  async function cancelarNoPinpad() {
    if (!transacaoTef) return
    await clienteTef.cancelar(transacaoTef).catch(() => undefined)
    setMensagemTef('Cancelamento pedido ao pinpad…')
  }

  /** Na espera do Pix: cancela o QR Code no banco (se já foi gerado) e desfaz os cartões. */
  async function desistirDoPix() {
    setCancelando(true)
    try {
      if (pixQr?.situacao === 'ativa') {
        const { data } = await clienteHttp.post<{ pix: PixDoCaixa }>(`/receber-pagamento/pix/${pixQr.id}/cancelar`, {})
        setPixQr(data.pix)
        // O efeito acima trata o Pix cancelado (desfaz os cartões e volta ao início).
        return
      }
      if (pixQr?.situacao === 'paga') return
      await voltarAoInicio('Pagamento dividido cancelado.')
    } catch (falha: unknown) {
      // Ex.: o cliente acabou de pagar; a conferência do banco conclui a venda em seguida.
      setErro(extrairMensagemApi(falha, 'Não foi possível cancelar o Pix agora. Tente de novo em instantes.'))
    } finally {
      setCancelando(false)
    }
  }

  const tefEmAndamento = estadoTef === 'aguardando_cartao' || estadoTef === 'processando'
  const recebidoAteAgora = arred(
    partes.reduce((s, p, i) => (aprovadas.some((a) => a.indice === i) || (p.forma === 'pix' && pixQr?.situacao === 'paga') ? s + valorDe(p) : s), 0)
  )

  return (
    <div id="receber-vendedor-dividido" className="space-y-4" data-etapa={etapa}>
      <p className="text-sm text-muted-foreground">
        Divida entre cartões (TEF) e Pix (QR Code), em até {MAXIMO_PARTES_DO_VENDEDOR} partes. Os cartões passam primeiro no pinpad, um por vez; o Pix fica por
        último. Se uma parte falhar, os cartões já aprovados são desfeitos e o cliente não é cobrado. O cliente precisa estar presente.
      </p>

      <fieldset className={ocupado ? 'hidden' : 'space-y-3'} disabled={ocupado || conferindo}>
        <legend className="text-sm font-medium">Partes do pagamento</legend>
        {partes.map((parte, i) => {
          const n = i + 1
          const opcoesParcelas = parcelasDaParte(parte)
          const valor = valorDe(parte)
          const aprovada = aprovadas.find((a) => a.indice === i)
          return (
            <div key={i} className="rounded-md border border-border p-3">
              <p className="mb-2 text-sm font-medium">
                Parte {n}
                {aprovada ? <span className="ml-2 font-normal text-emerald-700 dark:text-emerald-400">— cartão aprovado (NSU {aprovada.nsu})</span> : null}
              </p>
              <div className="grid gap-3 sm:grid-cols-3">
                <div className="space-y-1">
                  <label htmlFor={`dividido-parte-${n}-forma`} className="text-sm font-medium">
                    Forma da parte {n}
                  </label>
                  <select
                    id={`dividido-parte-${n}-forma`}
                    name={`dividido-parte-${n}-forma`}
                    className={classesCampo}
                    value={parte.forma}
                    onChange={(e) => mudar(i, { forma: e.target.value as FormaDoVendedor, parcelas: 1 })}
                  >
                    {FORMAS_DO_VENDEDOR.map((f) => (
                      <option key={f} value={f}>
                        {ROTULO_FORMA_DO_VENDEDOR[f]}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1">
                  <label htmlFor={`dividido-parte-${n}-valor`} className="text-sm font-medium">
                    Valor da parte {n} (R$)
                  </label>
                  <div className="flex gap-2">
                    <input
                      id={`dividido-parte-${n}-valor`}
                      name={`dividido-parte-${n}-valor`}
                      inputMode="decimal"
                      className={classesCampo}
                      value={parte.valor}
                      placeholder="0,00"
                      onChange={(e) => mudar(i, { valor: e.target.value })}
                    />
                    <Button type="button" variant="outline" className="h-10 shrink-0" name={`dividido-parte-${n}-restante`} onClick={() => usarRestante(i)}>
                      Usar o que falta
                    </Button>
                  </div>
                </div>
                {opcoesParcelas.length ? (
                  <div className="space-y-1">
                    <label htmlFor={`dividido-parte-${n}-parcelas`} className="text-sm font-medium">
                      Parcelas da parte {n}
                    </label>
                    <select
                      id={`dividido-parte-${n}-parcelas`}
                      name={`dividido-parte-${n}-parcelas`}
                      className={classesCampo}
                      value={parte.parcelas}
                      onChange={(e) => mudar(i, { parcelas: Number(e.target.value) || 1 })}
                    >
                      {opcoesParcelas.map((o) => {
                        const cara = bloqueioDaForma('cartao_credito', o.numeroParcelas)
                        return (
                          <option key={o.numeroParcelas} value={o.numeroParcelas} disabled={!!cara}>
                            {o.numeroParcelas}x{Number.isFinite(valor) && valor > 0 ? ` de ${formatarMoeda(arred(valor / o.numeroParcelas))}` : ''}
                            {cara ? ' — bloqueada (custa mais que o negociado)' : ''}
                          </option>
                        )
                      })}
                    </select>
                  </div>
                ) : null}
              </div>
              {partes.length > 2 ? (
                <Button type="button" variant="outline" size="sm" className="mt-2" name={`dividido-parte-${n}-remover`} onClick={() => setPartes((atual) => atual.filter((_, j) => j !== i))}>
                  Remover parte {n}
                </Button>
              ) : null}
            </div>
          )
        })}
        <div className="flex flex-wrap items-center gap-3">
          {partes.length < MAXIMO_PARTES_DO_VENDEDOR ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              name="dividido-adicionar-parte"
              onClick={() => setPartes((atual) => [...atual, { forma: 'cartao_credito', valor: '', parcelas: 1 }])}
            >
              Adicionar forma
            </Button>
          ) : null}
          <p id="dividido-soma" className="text-sm" role="status">
            Soma das partes: {formatarMoeda(soma)} de {formatarMoeda(total)}
            {Math.abs(falta) <= 0.005 ? ' (fechou).' : falta > 0 ? ` (faltam ${formatarMoeda(falta)}).` : ` (passou ${formatarMoeda(-falta)}).`}
          </p>
        </div>
      </fieldset>

      {etapa === 'montando' && problemas.length ? (
        <ul id="dividido-problemas" role="status" className="list-disc space-y-1 pl-5 text-sm text-muted-foreground">
          {problemas.map((texto) => (
            <li key={texto}>{texto}</li>
          ))}
        </ul>
      ) : null}

      {etapa === 'montando' ? (
        <BotaoPrimario type="button" name="dividido-receber" className="min-h-11" disabled={problemas.length > 0 || conferindo} onClick={() => void comecar()}>
          <CreditCard className="mr-1 size-4" aria-hidden />
          Receber {formatarMoeda(total)} em {partes.length} partes
        </BotaoPrimario>
      ) : null}

      {etapa !== 'montando' ? (
        <div id="dividido-andamento" className="rounded-md border border-border">
          <ul className="divide-y divide-border text-sm">
            {partes.map((p, i) => {
              const aprovada = aprovadas.find((a) => a.indice === i)
              const situacao =
                p.forma === 'pix'
                  ? pixQr?.situacao === 'paga'
                    ? 'Pago'
                    : etapa === 'pix'
                      ? pixQr?.situacao === 'ativa'
                        ? 'Aguardando o cliente pagar'
                        : 'Gere o QR Code'
                      : 'Depois dos cartões'
                  : aprovada
                    ? `Aprovado · NSU ${aprovada.nsu}`
                    : parteNoPinpad === i
                      ? 'No pinpad agora'
                      : 'Aguardando a vez'
              const feita = !!aprovada || (p.forma === 'pix' && pixQr?.situacao === 'paga')
              return (
                <li key={i} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                  <span>
                    Parte {i + 1} · {ROTULO_FORMA_DO_VENDEDOR[p.forma]}
                    {p.forma === 'cartao_credito' ? ` ${p.parcelas}x` : ''} · <strong>{formatarMoeda(valorDe(p))}</strong>
                  </span>
                  <span className={feita ? 'font-medium text-emerald-700 dark:text-emerald-400' : 'text-muted-foreground'}>{situacao}</span>
                </li>
              )
            })}
          </ul>
          <p role="status" className="border-t border-border px-3 py-2 text-sm">
            Recebido {formatarMoeda(recebidoAteAgora)} de {formatarMoeda(total)}
            {arred(total - recebidoAteAgora) > 0 ? ` · falta ${formatarMoeda(arred(total - recebidoAteAgora))}` : ''}
          </p>
        </div>
      ) : null}

      {etapa === 'cartoes' ? (
        <div className="space-y-2 rounded-md border border-border p-3 text-sm" data-tef-estado={estadoTef}>
          <p id="dividido-tef-estado" role="status" aria-live="polite" className="font-medium">
            {parteNoPinpad != null
              ? `Parte ${parteNoPinpad + 1} — ${ROTULO_FORMA_DO_VENDEDOR[partes[parteNoPinpad].forma]} de ${formatarMoeda(valorDe(partes[parteNoPinpad]))}: `
              : ''}
            {mensagemTef || TEXTO_ESTADO_TEF[estadoTef]}
          </p>
          {tefEmAndamento ? (
            <Button type="button" variant="outline" name="dividido-tef-cancelar" className="min-h-11" onClick={() => void cancelarNoPinpad()}>
              Cancelar no pinpad
            </Button>
          ) : null}
        </div>
      ) : null}

      {etapa === 'pix' ? (
        <div className="space-y-3">
          <p id="dividido-pix-estado" role="status" className="text-sm font-medium">
            {aprovadas.length > 1 ? 'Cartões aprovados' : 'Cartão aprovado'}. Falta o Pix de {formatarMoeda(valorDoPix)}: gere o QR Code e aguarde o cliente pagar. Não saia desta
            tela até o banco confirmar.
          </p>
          <PixQrCodeDoCaixa
            key={`${detalhe.id}-dividido-${pixRodada}`}
            orcamentoId={detalhe.id}
            valor={valorDoPix}
            valorFormatado={formatarMoeda(valorDoPix)}
            aoMudar={setPixQr}
            depoisDePago="O recebimento é concluído sozinho."
            doVendedor
          />
          <Button type="button" variant="outline" name="dividido-desistir" className="min-h-11" disabled={cancelando || pixQr?.situacao === 'paga'} onClick={() => void desistirDoPix()}>
            {cancelando ? 'Cancelando…' : 'Cancelar o pagamento dividido (desfaz os cartões)'}
          </Button>
        </div>
      ) : null}

      {etapa === 'gravando' ? (
        <p role="status" className="text-sm text-muted-foreground">
          Gravando o recebimento…
        </p>
      ) : null}

      {erro ? (
        <p id="dividido-erro" role="alert" className="text-sm font-medium text-destructive">
          {erro}
        </p>
      ) : null}
    </div>
  )
}
