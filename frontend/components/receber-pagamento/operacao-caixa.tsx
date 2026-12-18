'use client'

import { useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { CardPadrao } from '@/components/ui/card-padrao'
import { InputPadrao } from '@/components/ui/input-padrao'
import { SelectPadrao } from '@/components/ui/select-padrao'
import { extrairMensagemApi } from '@/lib/extrair-mensagem-api'
import { FORMAS_PAGAMENTO_UI } from '@/lib/receber-pagamento-desenvolvimento'
import { formatarMoeda } from '@/lib/receber-pagamento-orcamento'
import { clienteHttp } from '@/services/api'
import { Checkbox } from '@/components/ui/checkbox'
import { Label } from '@/components/ui/label'

export type SituacaoCaixa = {
  turno: { id: string; numero: number; carteira: string; valorAbertura: string; valorVendas: string } | null
  contas: { id: string; nome: string; tipo: string }[]
  planos: { id: string; nome: string; codigo: string }[]
  cartoes: { id: string; nomeExibicao: string; tipo: string; permitirParcelamento: boolean; taxas: { numeroParcelas: number }[] }[]
  tef: { ativo: boolean; enderecoLocal: string; permitirContingencia: boolean }
}
export type PagamentoConfirmado = { forma: string; valor: string; valorEntregue: string | null }
const base = '/receber-pagamento'
const formas = [
  ...FORMAS_PAGAMENTO_UI.filter((opcao) => opcao.valor !== 'boleto'),
  { valor: 'credito_cliente', rotulo: 'Crédito do cliente' },
] as const
const opcoesContas = (caixa: SituacaoCaixa, tipo: string) => caixa.contas.filter((c) => c.tipo === tipo).map((c) => ({ value: c.id, label: c.nome }))
const valor = (texto: string) => /^\d{1,12}([,.]\d{1,2})?$/.test(texto.trim()) ? Number(texto.replace(',', '.')) : Number.NaN
const centavos = (n: number) => Math.round(n * 100)

export function TurnoCaixaCard({ caixa, aoMudar }: { caixa: SituacaoCaixa; aoMudar: () => void }) {
  const [carteiraId, setCarteira] = useState('')
  const [abertura, setAbertura] = useState('0,00')
  const [contado, setContado] = useState('')
  const [erro, setErro] = useState('')
  const [aviso, setAviso] = useState('')
  const [gravando, setGravando] = useState(false)
  const turno = caixa.turno
  return <CardPadrao titulo="Turno do caixa" className="print:hidden">
    {erro && <p className="text-destructive" role="alert">{erro}</p>}
    {aviso && <p role="status">{aviso}</p>}
    <form className="mt-2 flex flex-wrap items-end gap-3" onSubmit={async (e) => {
      e.preventDefault()
      setGravando(true)
      setErro('')
      setAviso('')
      try {
        if (turno) {
          const { data } = await clienteHttp.post<{ diferenca: string }>(base + '/caixa/turnos/' + turno.id + '/fechar', { valorContado: contado })
          setAviso('Turno fechado. Diferença na contagem: ' + formatarMoeda(Number(data.diferenca)) + '.')
          setContado('')
        } else {
          await clienteHttp.post(base + '/caixa/turnos', { carteiraId, valorAbertura: abertura })
          setAviso('Turno aberto.')
        }
        aoMudar()
      } catch (falha) {
        setErro(extrairMensagemApi(falha, 'Não foi possível atualizar o turno.'))
      } finally { setGravando(false) }
    }}>
      {turno ? <>
        <p className="w-full text-sm">Turno {turno.numero} · {turno.carteira} · Abertura {formatarMoeda(Number(turno.valorAbertura))} · Vendas em dinheiro {formatarMoeda(Number(turno.valorVendas))}</p>
        <InputPadrao rotulo="Valor contado" inputMode="decimal" value={contado} onChange={(e) => setContado(e.target.value)} required />
      </> : <>
        <SelectPadrao rotulo="Carteira" valor={carteiraId} aoMudar={setCarteira} opcoes={opcoesContas(caixa, 'caixa')} />
        <InputPadrao rotulo="Valor de abertura" inputMode="decimal" value={abertura} onChange={(e) => setAbertura(e.target.value)} required />
      </>}
      <Button type="submit" disabled={gravando || (turno ? !Number.isFinite(valor(contado)) : !carteiraId || !Number.isFinite(valor(abertura)))}>
        {turno ? 'Fechar turno' : 'Abrir turno'}
      </Button>
    </form>
  </CardPadrao>
}

type Forma = 'dinheiro' | 'pix' | 'cartao_credito' | 'cartao_debito' | 'credito_cliente'
type Parte = { chave: number; forma: Forma; valor: string; entregue: string; contaId: string; cartaoId: string; parcelas: string }
const novaParte = (chave: number, forma: Forma, valor: string): Parte =>
  ({ chave, forma, valor, entregue: valor, contaId: '', cartaoId: '', parcelas: '' })

export function FormularioOperacaoCaixa({ caixa, orcamentoId, total, inicialmente, aoReceber }: {
  caixa: SituacaoCaixa; orcamentoId: string; total: number; inicialmente: string
  aoReceber: (venda: { formaPagamento: string; pagamentos: PagamentoConfirmado[]; separacoes: number[] }) => void
}) {
  const [partes, setPartes] = useState<Parte[]>(() => [novaParte(0, formas.some((f) => f.valor === inicialmente) ? inicialmente as Forma : 'dinheiro', total.toFixed(2))])
  const proximaChave = useRef(1)
  const tentativa = useRef<{ assinatura: string; id: string } | null>(null)
  const [planoId, setPlano] = useState('')
  const [observacao, setObservacao] = useState('')
  const [erro, setErro] = useState('')
  const [gravando, setGravando] = useState(false)
  const [saldoCredito, setSaldoCredito] = useState(0)
  const [usarContingencia, setUsarContingencia] = useState(false)
  useEffect(() => {
    const controle = new AbortController()
    clienteHttp.get<{ saldo: string }>(base + '/orcamentos/' + orcamentoId + '/credito', { signal: controle.signal })
      .then(({ data }) => { if (!controle.signal.aborted) setSaldoCredito(Number(data.saldo)) })
      .catch((falha) => { if (!controle.signal.aborted) setErro(extrairMensagemApi(falha, 'Não foi possível consultar o crédito.')) })
    return () => controle.abort()
  }, [orcamentoId])
  const opcoesFormas = formas.filter((f) => f.valor !== 'credito_cliente' || saldoCredito > 0)
  const usados = new Set(partes.map((p) => p.forma))
  const totalInformado = partes.reduce((s, p) => s + centavos(valor(p.valor)), 0)
  const pagamentos = partes.map((p) => {
    const comum = { forma: p.forma, valor: p.valor }
    if (p.forma === 'credito_cliente') return comum
    if (p.forma === 'dinheiro') return { ...comum, valorEntregue: p.entregue }
    if (p.forma === 'pix') return { ...comum, contaId: p.contaId }
    if (p.forma === 'cartao_credito') return { ...comum, cartaoId: p.cartaoId, parcelas: Number(p.parcelas) }
    return { ...comum, cartaoId: p.cartaoId }
  })
  const pronto = planoId && totalInformado === centavos(total) && partes.every((p) => {
    if (!(valor(p.valor) > 0)) return false
    if (p.forma === 'credito_cliente') return centavos(valor(p.valor)) <= centavos(saldoCredito)
    if (p.forma === 'dinheiro') return caixa.turno && valor(p.entregue) >= valor(p.valor)
    if (p.forma === 'pix') return p.contaId
    return p.cartaoId && (p.forma !== 'cartao_credito' || Number(p.parcelas) > 0)
  })
  function mudar(chave: number, valores: Partial<Parte>) {
    setPartes((atuais) => atuais.map((p) => p.chave === chave ? { ...p, ...valores } : p))
  }
  return <form className="mt-4 space-y-3" onSubmit={async (e) => {
    e.preventDefault()
    if (!pronto || gravando) return
    setGravando(true)
    setErro('')
    const assinatura = JSON.stringify({ planoId, observacao, pagamentos, usarContingencia })
    if (tentativa.current?.assinatura !== assinatura) tentativa.current = { assinatura, id: crypto.randomUUID() }
    const operacaoId = tentativa.current.id
    let pagamentosConfirmados = pagamentos
    try {
      if (caixa.tef.ativo && !usarContingencia) {
        pagamentosConfirmados = await Promise.all(pagamentos.map(async (pagamento) => {
          if (pagamento.forma !== 'cartao_credito' && pagamento.forma !== 'cartao_debito') return pagamento
          const resposta = await fetch(caixa.tef.enderecoLocal.replace(/\/$/, '') + '/transacoes', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ operacaoId, forma: pagamento.forma, valor: pagamento.valor, parcelas: 'parcelas' in pagamento ? pagamento.parcelas : 1 }) })
          if (!resposta.ok) throw new Error('TEF recusou a transação')
          const retorno = await resposta.json() as { id?: string; transacaoId?: string }
          const tefTransacaoId = retorno.transacaoId ?? retorno.id
          if (!tefTransacaoId) throw new Error('TEF não retornou o identificador')
          return { ...pagamento, tefTransacaoId }
        }))
      } else if (caixa.tef.ativo && usarContingencia) {
        pagamentosConfirmados = pagamentos.map((pagamento) => pagamento.forma === 'cartao_credito' || pagamento.forma === 'cartao_debito' ? { ...pagamento, contingenciaTef: true } : pagamento)
      }
    } catch (falha) {
      setErro(falha instanceof Error ? falha.message : 'Não foi possível confirmar a transação no TEF.')
      setGravando(false)
      return
    }
    const corpo = { planoId, observacao, pagamentos: pagamentosConfirmados }
    try {
      const { data } = await clienteHttp.post<{ venda: Parameters<typeof aoReceber>[0] }>(
        base + '/orcamentos/' + orcamentoId + '/caixa', { ...corpo, operacaoId },
      )
      aoReceber(data.venda)
    } catch (falha) {
      setErro(extrairMensagemApi(falha, 'Não foi possível receber o pagamento.'))
    } finally { setGravando(false) }
  }}>
    <SelectPadrao rotulo="Plano de receita" valor={planoId} aoMudar={setPlano} disabled={gravando}
      opcoes={caixa.planos.map((p) => ({ value: p.id, label: p.codigo + ' · ' + p.nome }))} />
    {!caixa.planos.length && <p className="text-sm">Cadastre um plano de receita ativo para registrar o recebimento.</p>}
    {partes.map((p, i) => {
      const cartoes = caixa.cartoes.filter((c) => c.tipo === (p.forma === 'cartao_debito' ? 'debito' : 'credito'))
      const cartao = cartoes.find((c) => c.id === p.cartaoId)
      const parcelas = cartao?.taxas.filter((t) => cartao.permitirParcelamento || t.numeroParcelas === 1)
        .sort((a, b) => a.numeroParcelas - b.numeroParcelas).map((t) => ({ value: String(t.numeroParcelas), label: t.numeroParcelas + 'x' })) ?? []
      return <fieldset className="grid gap-2 rounded-md border p-3 sm:grid-cols-2" key={p.chave}>
        <legend className="px-1 text-sm">{partes.length === 1 ? 'Pagamento' : 'Parte ' + (i + 1)}</legend>
        <SelectPadrao id={`forma-caixa-${p.chave}`} rotulo="Forma de pagamento" valor={p.forma} disabled={gravando}
          aoMudar={(forma) => mudar(p.chave, novaParte(p.chave, forma as Forma, p.valor))}
          opcoes={opcoesFormas.filter((f) => f.valor === p.forma || !usados.has(f.valor as Forma)).map((f) => ({ value: f.valor, label: f.rotulo }))} />
        <InputPadrao id={`valor-caixa-${p.chave}`} rotulo="Valor da parte" value={p.valor} inputMode="decimal"
          onChange={(e) => mudar(p.chave, { valor: e.target.value })} disabled={gravando} required />
        {p.forma === 'dinheiro' && <>
          <InputPadrao id={`entregue-caixa-${p.chave}`} rotulo="Valor entregue" value={p.entregue} inputMode="decimal"
            onChange={(e) => mudar(p.chave, { entregue: e.target.value })} disabled={gravando} required />
          <p className="self-end text-sm">{caixa.turno
            ? 'Troco: ' + formatarMoeda(Math.max(0, (valor(p.entregue) || 0) - (valor(p.valor) || 0)))
            : 'Abra o turno antes de receber dinheiro.'}</p>
        </>}
        {p.forma === 'pix' && <SelectPadrao id={`conta-caixa-${p.chave}`} rotulo="Conta que recebeu o Pix" valor={p.contaId}
          aoMudar={(contaId) => mudar(p.chave, { contaId })} opcoes={opcoesContas(caixa, 'bancaria')} disabled={gravando} />}
        {p.forma === 'credito_cliente' && <p className="self-end text-sm">Saldo disponível: {formatarMoeda(saldoCredito)}</p>}
        {(p.forma === 'cartao_credito' || p.forma === 'cartao_debito') && <SelectPadrao id={`cartao-caixa-${p.chave}`} rotulo="Cartão aprovado na maquininha"
          valor={p.cartaoId} aoMudar={(cartaoId) => mudar(p.chave, { cartaoId, parcelas: '' })}
          opcoes={cartoes.map((c) => ({ value: c.id, label: c.nomeExibicao }))} disabled={gravando} />}
        {p.forma === 'cartao_credito' && <SelectPadrao id={`parcelas-caixa-${p.chave}`} rotulo="Parcelas" valor={p.parcelas}
          aoMudar={(parcelas) => mudar(p.chave, { parcelas })} opcoes={parcelas} disabled={gravando || !cartao} />}
        {partes.length > 1 && <Button type="button" variant="outline" disabled={gravando}
          onClick={() => setPartes((atuais) => atuais.filter((x) => x.chave !== p.chave))}>Remover parte</Button>}
      </fieldset>
    })}
    <InputPadrao rotulo="Observações" value={observacao} maxLength={500} disabled={gravando} onChange={(e) => setObservacao(e.target.value)} />
    {caixa.tef.ativo && caixa.tef.permitirContingencia && <Label className="flex items-center gap-2"><Checkbox checked={usarContingencia} onCheckedChange={(v) => setUsarContingencia(v === true)} />Registrar cartões em contingência (TEF indisponível)</Label>}
    {partes.length > 1 && <p className="text-sm">Total informado: {formatarMoeda(Number.isFinite(totalInformado) ? totalInformado / 100 : 0)}</p>}
    {erro && <p className="text-destructive" role="alert">{erro}</p>}
    <div className="flex flex-wrap gap-2">
      <Button type="button" variant="outline" disabled={gravando || partes.length === 3} onClick={() => {
        const forma = opcoesFormas.find((f) => !usados.has(f.valor as Forma))
        if (forma) setPartes((atuais) => [...atuais, novaParte(proximaChave.current++, forma.valor as Forma, '')])
      }}>Adicionar forma de pagamento</Button>
      <Button type="submit" disabled={gravando || !pronto}>{gravando ? 'Recebendo…' : 'Receber pagamento'}</Button>
    </div>
  </form>
}
