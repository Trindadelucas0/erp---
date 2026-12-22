'use client'

/**
 * Configurações › Financeiro › Condições de Pagamento — cadastro das condições que o orçamento
 * oferece. Cada condição tem UMA forma de pagamento e fica em três partes:
 *  1. Forma e prazo (prazos do boleto ou máximo de parcelas do crédito);
 *  2. Valores: o que o cliente paga (acréscimo/desconto) e o que a empresa gasta para receber
 *     (custo) — no crédito, uma tabela com as duas colunas por parcela — com a simulação em
 *     uma venda de R$ 100,00;
 *  3. Disponibilidade (ativa).
 * No caixa, o cliente pode pagar em outra forma de custo igual ou menor (regras-pagamento).
 */
import { FormEvent, useCallback, useEffect, useState } from 'react'
import { LinhaTabelaClicavel } from '@/components/compartilhado/linha-tabela-clicavel'
import { BotaoPrimario } from '@/components/ui/botao-primario'
import { Button } from '@/components/ui/button'
import { CardPadrao } from '@/components/ui/card-padrao'
import { Modal } from '@/components/ui/modal'
import { classesCampo } from '@/components/ui/classes-campo'
import { Aviso, LinhaVazia, LinhasCarregando, Th, mensagemDeErroApi } from '@/components/pessoas/comum'
import { usePermissao } from '@/hooks/use-permissao'
import { clienteHttp } from '@/services/api'
import {
  FORMAS_PAGAMENTO,
  descreverCondicao,
  formaPrincipal,
  lerPrazos,
  limparCondicao,
  precoNaCondicao,
  rotuloForma,
  rotuloFormas,
  validarCondicao,
  type CondicaoPagamento,
  type FormaPagamento,
} from '@/lib/financeiro/condicoes-pagamento'
import { lerNumeroBr, numeroIlegivel } from '@/lib/numero-brasileiro'

type TipoAjuste = 'nenhum' | 'acrescimo' | 'desconto'
type Form = {
  nome: string
  forma: FormaPagamento | ''
  /** Cadastro antigo com várias formas: mostradas num aviso ao editar. */
  formasAntigas: FormaPagamento[]
  prazos: string
  parcelasMax: string
  /** Acréscimo ao cliente de cada parcela, em texto (posição 0 = 1x); guarda as 24 para não perder ao mudar o máximo. */
  acrescimos: string[]
  tipoAjuste: TipoAjuste
  ajuste: string
  /** Custo para a empresa (%) nas formas sem parcela. */
  custo: string
  /** Custo para a empresa (%) de cada parcela do crédito (posição 0 = 1x); guarda as 24. */
  custos: string[]
  ativa: boolean
}

const MAX_PARCELAS = 24
const VALOR_SIMULACAO = 100
const FORM_VAZIO: Form = {
  nome: '',
  forma: '',
  formasAntigas: [],
  prazos: '',
  parcelasMax: '',
  acrescimos: Array(MAX_PARCELAS).fill(''),
  tipoAjuste: 'nenhum',
  ajuste: '',
  custo: '',
  custos: Array(MAX_PARCELAS).fill(''),
  ativa: true,
}

const textoPercentual = (v: number) => (v ? String(v).replace('.', ',') : '')
const lerPercentual = (t: string) => lerNumeroBr(t) ?? 0
const pct = (v: number) => `${v.toLocaleString('pt-BR')}%`
const moeda = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
const arred2 = (v: number) => Math.round(v * 100) / 100

type CartaoCredito = { id: string; nomeExibicao: string; tipo: string; ativo: boolean; taxas: Array<{ numeroParcelas: number; taxaPercentual: number }> }

function paraForm(c: CondicaoPagamento): Form {
  return {
    nome: c.nome,
    forma: formaPrincipal(c.formas) ?? '',
    formasAntigas: c.formas.length > 1 ? [...c.formas] : [],
    prazos: c.prazos.join('/'),
    parcelasMax: c.parcelasMax ? String(c.parcelasMax) : '',
    acrescimos: Array.from({ length: MAX_PARCELAS }, (_, i) => textoPercentual(c.acrescimoParcelas[i] ?? 0)),
    tipoAjuste: c.ajustePercentual > 0 ? 'acrescimo' : c.ajustePercentual < 0 ? 'desconto' : 'nenhum',
    ajuste: c.ajustePercentual ? String(Math.abs(c.ajustePercentual)).replace('.', ',') : '',
    custo: textoPercentual(c.custoPercentual ?? 0),
    custos: Array.from({ length: MAX_PARCELAS }, (_, i) => textoPercentual(c.custoParcelas?.[i] ?? 0)),
    ativa: c.ativa,
  }
}

function deForm(f: Form, id: string): { condicao: CondicaoPagamento; erroPrazos: boolean } {
  const prazos = lerPrazos(f.prazos)
  const valor = lerPercentual(f.ajuste)
  const condicao = limparCondicao(
    {
      nome: f.nome,
      formas: f.forma ? [f.forma] : [],
      prazos: prazos ?? [],
      parcelasMax: Number(f.parcelasMax),
      acrescimoParcelas: f.acrescimos.map(lerPercentual),
      ajustePercentual: f.tipoAjuste === 'acrescimo' ? valor : f.tipoAjuste === 'desconto' ? -valor : 0,
      custoPercentual: lerPercentual(f.custo),
      custoParcelas: f.custos.map(lerPercentual),
      ativa: f.ativa,
    },
    id
  )
  return { condicao, erroPrazos: f.forma === 'boleto' && prazos === null }
}

// ─── Colunas da lista ────────────────────────────────────────────────────────

/** "Formas": a da condição; cadastro antigo com várias avisa para escolher uma. */
function textoForma(c: CondicaoPagamento): string {
  if (c.formas.length > 1) return `${rotuloFormas(c.formas)} (cadastro antigo: edite para escolher uma)`
  return c.formas[0] ? rotuloForma(c.formas[0]) : '—'
}

function textoPrazos(c: CondicaoPagamento): string {
  const partes: string[] = []
  if (c.formas.includes('boleto') && c.prazos.length) partes.push(`${c.prazos.join('/')} dias`)
  if (c.formas.includes('cartao_credito') && c.parcelasMax) partes.push(c.parcelasMax === 1 ? '1x' : `1x a ${c.parcelasMax}x`)
  return partes.join(' · ') || 'À vista'
}

/** Faixa de uma tabela por parcela: "0%", "2%", "0% a 8%". */
function faixa(valores: readonly number[]): string {
  if (!valores.length) return '0%'
  const min = Math.min(...valores)
  const max = Math.max(...valores)
  return min === max ? pct(min) : `${pct(min)} a ${pct(max)}`
}

function textoAjuste(c: CondicaoPagamento): string {
  const partes: string[] = []
  if (c.formas.includes('cartao_credito') && c.acrescimoParcelas.some((v) => v)) partes.push(`crédito: acréscimo de ${faixa(c.acrescimoParcelas)}`)
  if (c.ajustePercentual > 0) partes.push(`acréscimo de ${pct(c.ajustePercentual)}`)
  if (c.ajustePercentual < 0) partes.push(`desconto de ${pct(Math.abs(c.ajustePercentual))}`)
  return partes.join(' · ') || 'Nenhum'
}

function textoCusto(c: CondicaoPagamento): string {
  const soCredito = c.formas.length === 1 && c.formas[0] === 'cartao_credito'
  if (soCredito) return faixa(c.custoParcelas)
  if (c.formas.includes('cartao_credito')) return `${pct(c.custoPercentual)} · crédito ${faixa(c.custoParcelas)}`
  return pct(c.custoPercentual)
}

// ─── Simulação ───────────────────────────────────────────────────────────────

/** Venda de R$ 100,00 nos produtos: o que o cliente paga e o que a empresa recebe. */
function simular(ajustePercentual: number, custoPercentual: number) {
  const clientePaga = precoNaCondicao(VALOR_SIMULACAO, ajustePercentual)
  const empresaGasta = arred2((clientePaga * custoPercentual) / 100)
  return { clientePaga, empresaGasta, empresaRecebe: arred2(clientePaga - empresaGasta) }
}

export function PainelCondicoesPagamento() {
  const podeEditar = usePermissao('configuracoes:edit')
  const [lista, setLista] = useState<CondicaoPagamento[] | null>(null)
  const [erroLista, setErroLista] = useState('')
  const [mensagem, setMensagem] = useState('')
  const [aberta, setAberta] = useState<CondicaoPagamento | 'nova' | null>(null)
  const [form, setForm] = useState<Form>(FORM_VAZIO)
  const [erro, setErro] = useState('')
  const [salvando, setSalvando] = useState(false)
  const [confirmarExclusao, setConfirmarExclusao] = useState(false)

  const carregar = useCallback(async () => {
    try {
      const { data } = await clienteHttp.get<{ condicoes: CondicaoPagamento[] }>('/condicoes-pagamento')
      setLista(data.condicoes ?? [])
      setErroLista('')
    } catch (e) {
      setErroLista(mensagemDeErroApi(e, 'Não foi possível carregar as condições de pagamento.'))
    }
  }, [])

  useEffect(() => {
    void carregar()
  }, [carregar])

  // Cartões de crédito ativos, para preencher a tabela com as taxas da maquininha.
  const [cartoes, setCartoes] = useState<CartaoCredito[]>([])
  const [cartaoCopiar, setCartaoCopiar] = useState('')
  useEffect(() => {
    clienteHttp
      .get<{ cartoes: CartaoCredito[] }>('/cartoes-pagamento')
      .then(({ data }) => {
        const credito = (data.cartoes ?? []).filter((c) => c.tipo === 'credito' && c.ativo !== false && c.taxas?.length)
        setCartoes(credito)
        setCartaoCopiar((atual) => atual || credito[0]?.id || '')
      })
      .catch(() => setCartoes([]))
  }, [])

  /** Preenche uma coluna da tabela (acréscimo ao cliente ou custo da empresa) com as taxas do cartão. */
  function copiarTaxas(coluna: 'acrescimos' | 'custos') {
    const cartao = cartoes.find((c) => c.id === cartaoCopiar)
    if (!cartao) return
    const valores = form[coluna].map((atual, i) => {
      const taxa = cartao.taxas.find((t) => t.numeroParcelas === i + 1)
      return taxa ? textoPercentual(arred2(taxa.taxaPercentual)) : atual
    })
    const max = Math.max(...cartao.taxas.map((t) => t.numeroParcelas))
    setForm({ ...form, [coluna]: valores, parcelasMax: form.parcelasMax || String(Math.min(MAX_PARCELAS, max)) })
  }

  function abrir(c?: CondicaoPagamento) {
    setAberta(c ?? 'nova')
    setForm(c ? paraForm(c) : FORM_VAZIO)
    setErro('')
    setConfirmarExclusao(false)
  }

  const editando = aberta && aberta !== 'nova' ? aberta : null
  const previa = deForm(form, editando?.id ?? 'nova')
  const parcelasMaxForm = Math.min(MAX_PARCELAS, Math.max(0, Math.floor(Number(form.parcelasMax)) || 0))
  const ehCredito = form.forma === 'cartao_credito'
  const simulacaoGeral = simular(previa.condicao.ajustePercentual, previa.condicao.custoPercentual)

  async function salvar(e: FormEvent) {
    e.preventDefault()
    if (previa.erroPrazos) return setErro('Prazos inválidos: use números separados por barra (ex.: 30/60/90).')
    const percentuais = [form.tipoAjuste === 'nenhum' ? '' : form.ajuste, form.custo, ...form.acrescimos, ...form.custos]
    const ilegivel = percentuais.find(numeroIlegivel)
    if (ilegivel !== undefined) return setErro(`Percentual inválido: “${ilegivel}”. Use só números (ex.: 3,5).`)
    const msg = validarCondicao(previa.condicao, lista ?? [])
    if (msg) return setErro(msg)
    setSalvando(true)
    setErro('')
    try {
      if (editando) await clienteHttp.put(`/condicoes-pagamento/${editando.id}`, previa.condicao)
      else await clienteHttp.post('/condicoes-pagamento', previa.condicao)
      setAberta(null)
      setMensagem(`Condição “${previa.condicao.nome}” salva.`)
      await carregar()
    } catch (err) {
      setErro(mensagemDeErroApi(err, 'Não foi possível salvar a condição.'))
    } finally {
      setSalvando(false)
    }
  }

  async function excluir() {
    if (!editando) return
    if (!confirmarExclusao) return setConfirmarExclusao(true)
    setSalvando(true)
    setErro('')
    try {
      await clienteHttp.delete(`/condicoes-pagamento/${editando.id}`)
      setAberta(null)
      setMensagem(`Condição “${editando.nome}” excluída.`)
      await carregar()
    } catch (err) {
      setErro(mensagemDeErroApi(err, 'Não foi possível excluir a condição.'))
    } finally {
      setSalvando(false)
    }
  }

  return (
    <CardPadrao
      titulo="Condições de pagamento"
      descricao="Cada condição tem uma forma de pagamento, o que o cliente paga nela e o que a empresa gasta para receber. No caixa, o cliente pode pagar em outra forma de custo igual ou menor."
      acoes={
        podeEditar ? (
          <BotaoPrimario type="button" name="nova-condicao-pagamento" onClick={() => abrir()}>
            + Nova condição
          </BotaoPrimario>
        ) : undefined
      }
    >
      <div className="space-y-3">
        {mensagem && <Aviso tipo="sucesso">{mensagem}</Aviso>}
        {erroLista && <Aviso tipo="erro">{erroLista}</Aviso>}
        <div className="overflow-x-auto rounded-md border border-border">
          <table className="w-full min-w-[720px] text-sm">
            <caption className="sr-only">Condições de pagamento</caption>
            <thead>
              <tr className="border-b border-border bg-muted/50">
                <Th>Condição</Th>
                <Th>Forma</Th>
                <Th>Parcelas / prazos</Th>
                <Th>Ajuste ao cliente</Th>
                <Th>Custo da empresa</Th>
                <Th>Situação</Th>
              </tr>
            </thead>
            <tbody>
              {lista === null && !erroLista && <LinhasCarregando colunas={6} />}
              {lista && !lista.length && <LinhaVazia colunas={6}>Nenhuma condição. Clique em “+ Nova condição”.</LinhaVazia>}
              {lista?.map((c) => (
                <LinhaTabelaClicavel key={c.id} aoClicar={() => abrir(c)} ariaLabel={`Abrir condição ${c.nome}`} desabilitada={!podeEditar}>
                  <td className="px-2 py-2 font-medium">{c.nome}</td>
                  <td className="px-2 py-2">{textoForma(c)}</td>
                  <td className="px-2 py-2 text-muted-foreground">{textoPrazos(c)}</td>
                  <td className="px-2 py-2 text-muted-foreground">{textoAjuste(c)}</td>
                  <td className="px-2 py-2 text-muted-foreground">{textoCusto(c)}</td>
                  <td className="px-2 py-2">{c.ativa ? 'Ativa' : <span className="text-muted-foreground">Inativa</span>}</td>
                </LinhaTabelaClicavel>
              ))}
            </tbody>
          </table>
        </div>
        <p className="text-xs text-muted-foreground">
          Condição inativa não aparece para escolher no orçamento, mas os orçamentos antigos continuam com ela. O custo de cada forma também
          vale para o caixa decidir se o cliente pode trocar de forma.
        </p>
      </div>

      <Modal
        aberto={!!aberta}
        aoFechar={() => !salvando && setAberta(null)}
        titulo={editando ? `Editar condição — ${editando.nome}` : 'Nova condição de pagamento'}
        largura="2xl"
        rodape={
          <>
            {editando && (
              <Button type="button" variant="outline" name="excluir-condicao-pagamento" className="mr-auto text-destructive" onClick={() => void excluir()} disabled={salvando}>
                {confirmarExclusao ? 'Confirmar exclusão' : 'Excluir condição'}
              </Button>
            )}
            <Button type="button" variant="outline" name="cancelar-condicao-pagamento" onClick={() => setAberta(null)} disabled={salvando}>
              Cancelar
            </Button>
            <BotaoPrimario type="submit" form="form-condicao-pagamento" name="salvar-condicao-pagamento" disabled={salvando}>
              {salvando ? 'Salvando...' : 'Salvar condição'}
            </BotaoPrimario>
          </>
        }
      >
        <form id="form-condicao-pagamento" onSubmit={(e) => void salvar(e)} noValidate className="space-y-5">
          {erro && <Aviso tipo="erro">{erro}</Aviso>}
          {confirmarExclusao && (
            <Aviso tipo="erro">Clique em “Confirmar exclusão” para apagar esta condição. Se algum orçamento usa ela, desmarque “Ativa” em vez de excluir.</Aviso>
          )}
          {form.formasAntigas.length ? (
            <Aviso tipo="alerta">
              Esta condição aceitava várias formas ({rotuloFormas(form.formasAntigas)}). Agora cada condição tem uma forma só: escolhida{' '}
              {form.forma ? rotuloForma(form.forma) : 'nenhuma'}. No caixa, as outras formas continuam aceitas quando custam para a empresa igual
              ou menos que o negociado.
            </Aviso>
          ) : null}

          <div className="space-y-1">
            <label htmlFor="condicao-nome" className="text-sm font-medium">
              Nome<span className="text-destructive"> *</span>
            </label>
            <input
              id="condicao-nome"
              name="condicao-nome"
              className={classesCampo}
              maxLength={60}
              placeholder="Ex.: Boleto 30/60/90, Pix à vista com 5% de desconto"
              value={form.nome}
              onChange={(e) => setForm({ ...form, nome: e.target.value })}
            />
          </div>

          {/* 1. Forma e prazo */}
          <fieldset className="space-y-3 rounded-md border border-border p-3">
            <legend className="px-1 text-sm font-semibold">1. Forma de pagamento e prazo</legend>
            <div className="flex flex-wrap gap-x-5 gap-y-2" role="radiogroup" aria-label="Forma de pagamento">
              {FORMAS_PAGAMENTO.map((f) => (
                <div key={f.valor} className="flex items-center gap-2">
                  <input
                    id={`condicao-forma-${f.valor}`}
                    name="condicao-forma"
                    type="radio"
                    className="size-4"
                    value={f.valor}
                    checked={form.forma === f.valor}
                    onChange={() => setForm({ ...form, forma: f.valor })}
                  />
                  <label htmlFor={`condicao-forma-${f.valor}`} className="text-sm">
                    {f.rotulo}
                  </label>
                </div>
              ))}
            </div>
            {form.forma === 'boleto' && (
              <div className="space-y-1 sm:w-64">
                <label htmlFor="condicao-prazos" className="text-sm font-medium">
                  Prazos do boleto em dias<span className="text-destructive"> *</span>
                </label>
                <input id="condicao-prazos" name="condicao-prazos" className={classesCampo} placeholder="Ex.: 30/60/90" value={form.prazos} onChange={(e) => setForm({ ...form, prazos: e.target.value })} />
              </div>
            )}
            {ehCredito && (
              <div className="space-y-1 sm:w-64">
                <label htmlFor="condicao-parcelas-max" className="text-sm font-medium">
                  Máximo de parcelas<span className="text-destructive"> *</span>
                </label>
                <input
                  id="condicao-parcelas-max"
                  name="condicao-parcelas-max"
                  type="number"
                  min={1}
                  max={MAX_PARCELAS}
                  className={classesCampo}
                  placeholder="Ex.: 10"
                  value={form.parcelasMax}
                  onChange={(e) => setForm({ ...form, parcelasMax: e.target.value })}
                />
                <p className="text-xs text-muted-foreground">De 1 a 24. O vendedor escolhe as parcelas no orçamento, até este máximo.</p>
              </div>
            )}
            {!form.forma && <p className="text-sm text-muted-foreground">Escolha a forma para ver os campos de prazo e valores.</p>}
          </fieldset>

          {/* 2. Valores: o que o cliente paga e o que a empresa gasta */}
          {form.forma && (
            <fieldset className="space-y-3 rounded-md border border-border p-3">
              <legend className="px-1 text-sm font-semibold">2. Valores: o que o cliente paga e o que a empresa gasta</legend>
              {ehCredito ? (
                parcelasMaxForm >= 1 ? (
                  <>
                    {cartoes.length ? (
                      <div className="flex flex-wrap items-end gap-2">
                        <div className="space-y-1">
                          <label htmlFor="condicao-cartao-copiar" className="text-sm font-medium">
                            Taxas do cartão
                          </label>
                          <select
                            id="condicao-cartao-copiar"
                            name="condicao-cartao-copiar"
                            className={`${classesCampo} w-52`}
                            value={cartaoCopiar}
                            onChange={(e) => setCartaoCopiar(e.target.value)}
                          >
                            {cartoes.map((c) => (
                              <option key={c.id} value={c.id}>
                                {c.nomeExibicao}
                              </option>
                            ))}
                          </select>
                        </div>
                        <Button type="button" variant="outline" name="copiar-taxas-como-custo" onClick={() => copiarTaxas('custos')}>
                          Usar como custo da empresa
                        </Button>
                        <Button type="button" variant="outline" name="copiar-taxas-como-acrescimo" onClick={() => copiarTaxas('acrescimos')}>
                          Repassar ao cliente
                        </Button>
                      </div>
                    ) : (
                      <p className="text-xs text-muted-foreground">
                        Para preencher com as taxas da maquininha, cadastre um cartão de crédito em Configurações › Financeiro › Cartões de Pagamento.
                      </p>
                    )}
                    <div className="overflow-x-auto">
                      <table className="w-full min-w-[560px] text-sm">
                        <caption className="sr-only">Acréscimo ao cliente e custo da empresa por parcela, com a simulação em uma venda de R$ 100,00</caption>
                        <thead>
                          <tr className="border-b border-border text-left text-muted-foreground">
                            <th className="px-2 py-1 font-medium">Parcelas</th>
                            <th className="px-2 py-1 font-medium">Acréscimo ao cliente (%)</th>
                            <th className="px-2 py-1 font-medium">Custo para a empresa (%)</th>
                            <th className="px-2 py-1 font-medium">Em R$ 100,00: cliente paga</th>
                            <th className="px-2 py-1 font-medium">Empresa recebe</th>
                          </tr>
                        </thead>
                        <tbody>
                          {Array.from({ length: parcelasMaxForm }, (_, i) => {
                            const n = i + 1
                            const sim = simular(previa.condicao.acrescimoParcelas[i] ?? 0, previa.condicao.custoParcelas[i] ?? 0)
                            return (
                              <tr key={n} className="border-b border-border/60">
                                <th scope="row" className="px-2 py-1 text-left font-medium">
                                  {n}x
                                </th>
                                <td className="px-2 py-1">
                                  <input
                                    id={`condicao-acrescimo-${n}x`}
                                    name={`condicao-acrescimo-${n}x`}
                                    inputMode="decimal"
                                    aria-label={`Acréscimo ao cliente em ${n}x (%)`}
                                    className={`${classesCampo} w-24`}
                                    placeholder="0"
                                    value={form.acrescimos[i]}
                                    onChange={(e) => {
                                      const acrescimos = [...form.acrescimos]
                                      acrescimos[i] = e.target.value
                                      setForm({ ...form, acrescimos })
                                    }}
                                  />
                                </td>
                                <td className="px-2 py-1">
                                  <input
                                    id={`condicao-custo-${n}x`}
                                    name={`condicao-custo-${n}x`}
                                    inputMode="decimal"
                                    aria-label={`Custo para a empresa em ${n}x (%)`}
                                    className={`${classesCampo} w-24`}
                                    placeholder="0"
                                    value={form.custos[i]}
                                    onChange={(e) => {
                                      const custos = [...form.custos]
                                      custos[i] = e.target.value
                                      setForm({ ...form, custos })
                                    }}
                                  />
                                </td>
                                <td className="px-2 py-1 whitespace-nowrap">
                                  {moeda(sim.clientePaga)}
                                  {n > 1 ? <span className="text-muted-foreground"> ({n}x de {moeda(arred2(sim.clientePaga / n))})</span> : null}
                                </td>
                                <td className="px-2 py-1 whitespace-nowrap">{moeda(sim.empresaRecebe)}</td>
                              </tr>
                            )
                          })}
                        </tbody>
                      </table>
                    </div>
                    <p className="text-xs text-muted-foreground">
                      Acréscimo: entra no preço do orçamento quando o vendedor escolhe aquelas parcelas. Custo: quanto a empresa paga para
                      receber (a taxa da maquininha). No caixa, o cliente não paga em parcelas de custo maior que o negociado.
                    </p>
                  </>
                ) : (
                  <p className="text-sm text-muted-foreground">Informe o máximo de parcelas para preencher a tabela.</p>
                )
              ) : (
                <>
                  <div className="grid gap-4 sm:grid-cols-2">
                    <fieldset className="space-y-2">
                      <legend className="text-sm font-medium">Acréscimo ou desconto ao cliente</legend>
                      <div className="flex flex-wrap gap-4">
                        {(
                          [
                            ['nenhum', 'Nenhum'],
                            ['acrescimo', 'Acréscimo'],
                            ['desconto', 'Desconto'],
                          ] as const
                        ).map(([valor, rotulo]) => (
                          <div key={valor} className="flex items-center gap-2">
                            <input
                              id={`condicao-ajuste-${valor}`}
                              name="condicao-tipo-ajuste"
                              type="radio"
                              className="size-4"
                              checked={form.tipoAjuste === valor}
                              onChange={() => setForm({ ...form, tipoAjuste: valor, ajuste: valor === 'nenhum' ? '' : form.ajuste })}
                            />
                            <label htmlFor={`condicao-ajuste-${valor}`} className="text-sm">
                              {rotulo}
                            </label>
                          </div>
                        ))}
                      </div>
                      {form.tipoAjuste !== 'nenhum' && (
                        <div className="space-y-1 sm:w-40">
                          <label htmlFor="condicao-ajuste" className="text-sm font-medium">
                            {form.tipoAjuste === 'acrescimo' ? 'Acréscimo (%)' : 'Desconto (%)'}
                          </label>
                          <input id="condicao-ajuste" name="condicao-ajuste" inputMode="decimal" className={classesCampo} placeholder="Ex.: 5" value={form.ajuste} onChange={(e) => setForm({ ...form, ajuste: e.target.value })} />
                        </div>
                      )}
                      <p className="text-xs text-muted-foreground">Sobre o valor dos produtos do orçamento (já com os descontos dos itens).</p>
                    </fieldset>
                    <div className="space-y-1">
                      <label htmlFor="condicao-custo" className="text-sm font-medium">
                        Custo para a empresa (%)
                      </label>
                      <input id="condicao-custo" name="condicao-custo" inputMode="decimal" className={`${classesCampo} sm:w-40`} placeholder="0" value={form.custo} onChange={(e) => setForm({ ...form, custo: e.target.value })} />
                      <p className="text-xs text-muted-foreground">Quanto a empresa paga para receber nesta forma (taxa do boleto, do débito, do Pix…).</p>
                    </div>
                  </div>
                  <p className="rounded-md bg-muted/50 p-2 text-sm" role="status" id="condicao-simulacao">
                    <strong>Simulação</strong> em uma venda de {moeda(VALOR_SIMULACAO)}: o cliente paga {moeda(simulacaoGeral.clientePaga)}; a empresa gasta{' '}
                    {moeda(simulacaoGeral.empresaGasta)} e recebe {moeda(simulacaoGeral.empresaRecebe)}.
                  </p>
                </>
              )}
            </fieldset>
          )}

          {/* 3. Disponibilidade */}
          <fieldset className="space-y-2 rounded-md border border-border p-3">
            <legend className="px-1 text-sm font-semibold">3. Disponibilidade</legend>
            <div className="flex items-start gap-2">
              <input id="condicao-ativa" name="condicao-ativa" type="checkbox" className="mt-0.5 size-4" checked={form.ativa} onChange={(e) => setForm({ ...form, ativa: e.target.checked })} />
              <label htmlFor="condicao-ativa" className="text-sm">
                Ativa
                <span className="block text-xs text-muted-foreground">Desmarcada: não aparece para escolher no orçamento, e o custo dela não conta no caixa.</span>
              </label>
            </div>
          </fieldset>

          <p className="text-sm" role="status">
            <strong>Resumo:</strong> {form.forma ? descreverCondicao(previa.condicao) : 'Escolha a forma de pagamento.'}
          </p>
        </form>
      </Modal>
    </CardPadrao>
  )
}
