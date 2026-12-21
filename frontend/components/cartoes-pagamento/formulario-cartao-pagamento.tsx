'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { Loader2, Plus, Save, Trash2 } from 'lucide-react'
import { clienteHttp } from '@/services/api'
import { BotaoPrimario } from '@/components/ui/botao-primario'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { InputPadrao } from '@/components/ui/input-padrao'
import { Label } from '@/components/ui/label'
import { SelectPadrao } from '@/components/ui/select-padrao'
import {
  ehNomePadraoBandeira,
  sugerirNomeExibicao,
  type CodigoBandeiraCartao,
  type TipoCartaoPagamento,
} from '@/lib/bandeiras-cartao'
import { extrairMensagemApi } from '@/lib/extrair-mensagem-api'
import { tipoCartaoTravado } from '@/lib/trava-tipo-cartao'
import { MAXIMO_PARCELAS_CARTAO, faixasDeParcelas } from '@/lib/financeiro/resumo-taxas-cartao'
import { SelectBandeiraCartao } from './select-bandeira-cartao'
import {
  formatarMoedaInput,
  formatarPercentualBr,
  parseNumeroBr,
  type AdquirenteLista,
  type CartaoPagamentoLista,
  type TaxaCartaoForm,
} from './tipos-cartao'

type Props = {
  registro: CartaoPagamentoLista | null
  aoCancelar: () => void
  aoSalvo: () => void
  podeSalvar: boolean
}

/** Débito costuma cair no dia seguinte; crédito, em 30 dias. Só valor inicial: dá para trocar. */
const PRAZO_INICIAL_DEBITO = 1
const PRAZO_INICIAL_CREDITO = 30

/** Vencimentos que a linha gera no contas a receber: 1ª parcela no prazo, as demais de 30 em 30 dias. */
function textoVencimentos(numeroParcelas: number, prazo: number | ''): string {
  if (prazo === '' || !Number.isFinite(Number(prazo))) return 'informe o prazo'
  const n = Math.max(1, Math.floor(Number(numeroParcelas)) || 1)
  const dias = Array.from({ length: n }, (_, i) => Number(prazo) + 30 * i)
  if (n === 1) return dias[0] === 1 ? 'recebe em 1 dia' : `recebe em ${dias[0]} dias`
  if (n <= 4) return `recebe em ${dias.slice(0, -1).join(', ')} e ${dias[n - 1]} dias`
  return `${n} parcelas, de 30 em 30 dias: de ${dias[0]} até ${dias[n - 1]} dias`
}

/** Linha nova: a taxa nasce em branco de propósito — taxa esquecida vira venda sem retenção. */
function taxaVazia(numeroParcelas: number, prazoDias: number = PRAZO_INICIAL_CREDITO): TaxaCartaoForm {
  return {
    numeroParcelas,
    taxaPercentual: '',
    prazoDias,
    valorFixo: '0,00',
  }
}

/** Linhas novas seguem o prazo da linha de 1x (o que a pessoa já ajustou). */
function prazoDasNovasLinhas(taxas: TaxaCartaoForm[]): number {
  const base = taxas.find((t) => t.numeroParcelas === 1) ?? taxas[0]
  return typeof base?.prazoDias === 'number' ? base.prazoDias : PRAZO_INICIAL_CREDITO
}

function mapearTaxasRegistro(
  taxasRegistro: CartaoPagamentoLista['taxas'] | undefined
): TaxaCartaoForm[] {
  if (!taxasRegistro?.length) return [taxaVazia(1)]
  return taxasRegistro.map((t) => ({
    numeroParcelas: t.numeroParcelas,
    taxaPercentual: formatarPercentualBr(t.taxaPercentual),
    prazoDias: t.prazoDias,
    valorFixo: formatarMoedaInput(t.valorFixo),
  }))
}

type RascunhoPorTipo = {
  credito: { taxas: TaxaCartaoForm[]; permitirParcelamento: boolean }
  debito: { taxas: TaxaCartaoForm[] }
}

function rascunhoInicial(registro: CartaoPagamentoLista | null): RascunhoPorTipo {
  const taxasIniciais = mapearTaxasRegistro(registro?.taxas)
  const tipoInicial = (registro?.tipo as TipoCartaoPagamento) || 'credito'
  const linhaDebito = [
    {
      ...(taxasIniciais[0] ?? taxaVazia(1)),
      numeroParcelas: 1,
    },
  ]
  if (tipoInicial === 'debito') {
    return {
      credito: { taxas: [taxaVazia(1)], permitirParcelamento: true },
      debito: { taxas: linhaDebito },
    }
  }
  return {
    credito: {
      taxas: taxasIniciais,
      permitirParcelamento: registro?.permitirParcelamento ?? true,
    },
    debito: { taxas: linhaDebito },
  }
}

export function FormularioCartaoPagamento({
  registro,
  aoCancelar,
  aoSalvo,
  podeSalvar,
}: Props) {
  const tipoInicial = (registro?.tipo as TipoCartaoPagamento) || 'credito'
  const [bandeira, setBandeira] = useState<CodigoBandeiraCartao | ''>(
    (registro?.bandeira as CodigoBandeiraCartao) || ''
  )
  const [tipo, setTipo] = useState<TipoCartaoPagamento>(tipoInicial)
  const [nomeExibicao, setNomeExibicao] = useState(registro?.nomeExibicao ?? '')
  const [nomeManual, setNomeManual] = useState(
    Boolean(registro?.nomeExibicao) && !ehNomePadraoBandeira(registro?.nomeExibicao ?? '')
  )
  const [ativo, setAtivo] = useState(registro?.ativo ?? true)
  const [adquirenteId, setAdquirenteId] = useState(registro?.adquirenteId ?? '')
  const [rascunhoPorTipo, setRascunhoPorTipo] = useState<RascunhoPorTipo>(() =>
    rascunhoInicial(registro)
  )
  const [permitirParcelamento, setPermitirParcelamento] = useState(
    tipoInicial === 'debito'
      ? false
      : (registro?.permitirParcelamento ?? true)
  )
  const [taxas, setTaxas] = useState<TaxaCartaoForm[]>(() =>
    tipoInicial === 'debito'
      ? rascunhoInicial(registro).debito.taxas
      : rascunhoInicial(registro).credito.taxas
  )
  const [visitouDebito, setVisitouDebito] = useState(tipoInicial === 'debito')
  const [adquirentes, setAdquirentes] = useState<AdquirenteLista[]>([])
  const [erro, setErro] = useState('')
  const [salvando, setSalvando] = useState(false)

  const [adquirentesCarregadas, setAdquirentesCarregadas] = useState(false)
  const [novaAdquirenteAberta, setNovaAdquirenteAberta] = useState(false)
  const [nomeNovaAdquirente, setNomeNovaAdquirente] = useState('')
  const [criandoAdquirente, setCriandoAdquirente] = useState(false)
  const [erroAdquirente, setErroAdquirente] = useState('')
  const [preencherAteN, setPreencherAteN] = useState('12')
  const [confirmarTaxaZero, setConfirmarTaxaZero] = useState(false)
  const [parcelasSemRetencao, setParcelasSemRetencao] = useState<number[]>([])

  const adquirenteDoRegistro = registro?.adquirenteId
  const carregarAdquirentes = useCallback(async (): Promise<AdquirenteLista[]> => {
    try {
      const { data } = await clienteHttp.get<{ adquirentes: AdquirenteLista[] }>(
        '/adquirentes',
        { params: { incluirInativos: true } }
      )
      const todos = data.adquirentes ?? []
      const ativos = todos.filter((a) => a.ativo)
      const atual = adquirenteDoRegistro
        ? todos.find((a) => a.id === adquirenteDoRegistro)
        : null
      const lista =
        atual && !atual.ativo ? [...ativos, atual] : ativos.length ? ativos : todos
      setAdquirentes(lista)
      return lista
    } catch {
      setAdquirentes([])
      return []
    } finally {
      setAdquirentesCarregadas(true)
    }
  }, [adquirenteDoRegistro])

  useEffect(() => {
    void carregarAdquirentes()
  }, [carregarAdquirentes])

  const opcoesAdquirente = useMemo(
    () =>
      adquirentes.map((a) => ({
        value: a.id,
        label: a.ativo ? a.nome : `${a.nome} (inativo)`,
      })),
    [adquirentes]
  )

  function aplicarBandeira(nova: CodigoBandeiraCartao) {
    setBandeira(nova)
    if (!nomeManual || !nomeExibicao.trim() || ehNomePadraoBandeira(nomeExibicao)) {
      setNomeExibicao(sugerirNomeExibicao(nova, tipo))
      setNomeManual(false)
    }
  }

  const tipoTravado = useMemo(
    () =>
      tipoCartaoTravado({
        cartaoJaSalvo: Boolean(registro),
        bandeira,
        nomeExibicao,
        adquirenteId,
        taxas,
      }),
    [registro, bandeira, nomeExibicao, adquirenteId, taxas]
  )

  function aplicarTipo(novo: TipoCartaoPagamento) {
    if (novo === tipo) return
    if (tipoTravado) return

    const creditoSalvo: RascunhoPorTipo['credito'] =
      tipo === 'credito'
        ? { taxas: taxas.map((t) => ({ ...t })), permitirParcelamento }
        : {
            taxas: rascunhoPorTipo.credito.taxas.map((t) => ({ ...t })),
            permitirParcelamento: rascunhoPorTipo.credito.permitirParcelamento,
          }

    const debitoSalvo: RascunhoPorTipo['debito'] =
      tipo === 'debito'
        ? { taxas: taxas.map((t) => ({ ...t, numeroParcelas: 1 })) }
        : {
            taxas: rascunhoPorTipo.debito.taxas.map((t) => ({
              ...t,
              numeroParcelas: 1,
            })),
          }

    let taxasNovas: TaxaCartaoForm[]
    let parcelamentoNovo = permitirParcelamento
    let debitoFinal = debitoSalvo
    let passouPeloDebito = visitouDebito

    if (novo === 'debito') {
      parcelamentoNovo = false
      if (visitouDebito) {
        taxasNovas = debitoSalvo.taxas.map((t) => ({ ...t, numeroParcelas: 1 }))
      } else {
        const baseCredito = creditoSalvo.taxas[0] ?? taxaVazia(1)
        taxasNovas = [
          {
            ...baseCredito,
            numeroParcelas: 1,
            // Cartão novo com o prazo ainda no padrão do crédito: troca pelo padrão do débito.
            prazoDias:
              !registro && baseCredito.prazoDias === PRAZO_INICIAL_CREDITO
                ? PRAZO_INICIAL_DEBITO
                : baseCredito.prazoDias,
          },
        ]
        passouPeloDebito = true
      }
      debitoFinal = { taxas: taxasNovas }
    } else {
      parcelamentoNovo = creditoSalvo.permitirParcelamento
      taxasNovas =
        creditoSalvo.taxas.length > 0
          ? creditoSalvo.taxas.map((t) => ({ ...t }))
          : [taxaVazia(1)]
    }

    setRascunhoPorTipo({
      credito: creditoSalvo,
      debito: debitoFinal,
    })
    setVisitouDebito(passouPeloDebito)
    setPermitirParcelamento(parcelamentoNovo)
    setTaxas(taxasNovas)
    setTipo(novo)

    const padraoAnterior = bandeira ? sugerirNomeExibicao(bandeira, tipo) : ''
    const aindaEhPadrao =
      !nomeExibicao.trim() ||
      nomeExibicao.trim() === padraoAnterior ||
      (!nomeManual && ehNomePadraoBandeira(nomeExibicao))
    if (bandeira && aindaEhPadrao) {
      setNomeExibicao(sugerirNomeExibicao(bandeira, novo))
      setNomeManual(false)
    }
  }
  function atualizarTaxa(indice: number, patch: Partial<TaxaCartaoForm>) {
    setConfirmarTaxaZero(false)
    setTaxas((atual) => atual.map((t, i) => (i === indice ? { ...t, ...patch } : t)))
  }

  const maiorParcela = taxas.reduce((acc, t) => Math.max(acc, t.numeroParcelas), 0)

  function adicionarParcela() {
    if (maiorParcela >= MAXIMO_PARCELAS_CARTAO) return
    setConfirmarTaxaZero(false)
    setTaxas((atual) => [...atual, taxaVazia(maiorParcela + 1, prazoDasNovasLinhas(atual))])
  }

  /** Cria de uma vez as linhas que faltam até Nx, com a taxa em branco para preencher. */
  function preencherAte() {
    const alvo = Math.floor(Number(preencherAteN))
    if (!(alvo >= 2 && alvo <= MAXIMO_PARCELAS_CARTAO)) {
      setErro(`Informe até quantas parcelas preencher: de 2 a ${MAXIMO_PARCELAS_CARTAO}.`)
      return
    }
    setErro('')
    setConfirmarTaxaZero(false)
    setTaxas((atual) => {
      const existentes = new Set(atual.map((t) => t.numeroParcelas))
      const prazo = prazoDasNovasLinhas(atual)
      const novas: TaxaCartaoForm[] = []
      for (let n = 1; n <= alvo; n += 1) if (!existentes.has(n)) novas.push(taxaVazia(n, prazo))
      return [...atual, ...novas].sort((a, b) => a.numeroParcelas - b.numeroParcelas)
    })
  }

  function removerParcela(indice: number) {
    setConfirmarTaxaZero(false)
    setTaxas((atual) => (atual.length <= 1 ? atual : atual.filter((_, i) => i !== indice)))
  }

  async function criarAdquirente() {
    const nome = nomeNovaAdquirente.trim()
    if (nome.length < 2) {
      setErroAdquirente('Informe o nome da adquirente.')
      return
    }
    setErroAdquirente('')
    setCriandoAdquirente(true)
    try {
      await clienteHttp.post('/adquirentes', { nome, ativo: true })
      const lista = await carregarAdquirentes()
      const criada = lista.find((a) => a.nome.trim().toLowerCase() === nome.toLowerCase())
      if (criada) setAdquirenteId(criada.id)
      setNovaAdquirenteAberta(false)
      setNomeNovaAdquirente('')
    } catch (err) {
      setErroAdquirente(extrairMensagemApi(err, 'Não foi possível cadastrar a adquirente.'))
    } finally {
      setCriandoAdquirente(false)
    }
  }

  async function salvar() {
    setErro('')
    if (!bandeira) {
      setErro('Selecione a bandeira')
      return
    }
    if (!adquirenteId) {
      setErro('Selecione a adquirente')
      return
    }
    if (nomeExibicao.trim().length < 2) {
      setErro('Informe o nome para exibição')
      return
    }

    const taxasPayload = []
    const semRetencao: number[] = []
    const vistas = new Set<number>()
    for (const t of taxas) {
      const nx = `${t.numeroParcelas}x`
      if (t.numeroParcelas > MAXIMO_PARCELAS_CARTAO) {
        setErro(`O máximo é ${MAXIMO_PARCELAS_CARTAO} parcelas (linha de ${nx}).`)
        return
      }
      if (vistas.has(t.numeroParcelas)) {
        setErro(`A linha de ${nx} aparece duas vezes.`)
        return
      }
      vistas.add(t.numeroParcelas)
      if (!t.taxaPercentual.trim()) {
        setErro(`Informe a taxa (%) de ${nx}. Se não há retenção, digite 0,00.`)
        return
      }
      const taxaPercentual = parseNumeroBr(t.taxaPercentual)
      const valorFixo = t.valorFixo.trim() ? parseNumeroBr(t.valorFixo) : 0
      if (!Number.isFinite(taxaPercentual) || taxaPercentual < 0 || taxaPercentual > 100) {
        setErro(`Taxa (%) inválida em ${nx}: use um número de 0 a 100.`)
        return
      }
      if (!Number.isFinite(valorFixo) || valorFixo < 0) {
        setErro(`Valor fixo inválido em ${nx}.`)
        return
      }
      if (taxaPercentual === 0 && valorFixo === 0) semRetencao.push(t.numeroParcelas)
      if (t.prazoDias === '') {
        setErro('Prazo inválido')
        return
      }
      const prazoDias = Number(t.prazoDias)
      if (!Number.isFinite(prazoDias)) {
        setErro('Prazo inválido')
        return
      }
      if (!Number.isInteger(prazoDias)) {
        setErro('Prazo deve ser inteiro')
        return
      }
      if (prazoDias < 0) {
        setErro('Prazo deve ser maior ou igual a zero')
        return
      }
      if (prazoDias > 365) {
        setErro('Prazo deve ser no máximo 365 dias')
        return
      }
      taxasPayload.push({
        numeroParcelas: t.numeroParcelas,
        taxaPercentual,
        prazoDias,
        valorFixo,
      })
    }

    // Taxa zero = conta a receber sem retenção. Pede uma confirmação escrita antes de gravar.
    if (semRetencao.length && !confirmarTaxaZero) {
      setParcelasSemRetencao(semRetencao)
      setConfirmarTaxaZero(true)
      return
    }

    const body = {
      bandeira,
      tipo,
      nomeExibicao: nomeExibicao.trim(),
      ativo,
      adquirenteId,
      permitirParcelamento: tipo === 'debito' ? false : permitirParcelamento,
      taxas: taxasPayload,
    }

    setSalvando(true)
    try {
      if (registro) {
        await clienteHttp.put(`/cartoes-pagamento/${registro.id}`, body)
      } else {
        await clienteHttp.post('/cartoes-pagamento', body)
      }
      aoSalvo()
    } catch (err) {
      setErro(extrairMensagemApi(err, 'Não foi possível salvar o cartão'))
    } finally {
      setSalvando(false)
    }
  }

  const mostrarParcelamento = tipo === 'credito'

  return (
    <div className="space-y-6 rounded-lg border border-border bg-card p-4 sm:p-6">
      <section className="space-y-4">
        <h3 className="text-base font-semibold">Dados do Cartão</h3>
        <div className="grid gap-4 sm:grid-cols-2">
          <SelectBandeiraCartao
            valor={bandeira}
            aoMudar={aplicarBandeira}
            obrigatorio
            disabled={!podeSalvar}
          />
          <div className="space-y-1.5">
            <Label id="rotulo-tipo-cartao">
              Tipo <span className="text-destructive">*</span>
            </Label>
            <div
              className="flex rounded-md border border-border p-1"
              role="group"
              aria-labelledby="rotulo-tipo-cartao"
              aria-describedby="aviso-tipo-cartao"
            >
              {(['credito', 'debito'] as const).map((opcao) => {
                const opcaoDesabilitada =
                  !podeSalvar || (tipoTravado && opcao !== tipo)
                return (
                  <button
                    key={opcao}
                    type="button"
                    name={`tipo-cartao-${opcao}`}
                    aria-pressed={tipo === opcao}
                    disabled={opcaoDesabilitada}
                    aria-disabled={opcaoDesabilitada}
                    onClick={() => aplicarTipo(opcao)}
                    className={`flex-1 rounded px-3 py-2 text-sm font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
                      tipo === opcao
                        ? 'bg-primary text-primary-foreground'
                        : 'text-muted-foreground hover:bg-muted'
                    }`}
                  >
                    {opcao === 'credito' ? 'Crédito' : 'Débito'}
                  </button>
                )
              })}
            </div>
            {/* Sempre na tela (só muda o texto): os campos de baixo não pulam de lugar. */}
            <p className="text-xs text-muted-foreground" id="aviso-tipo-cartao">
              {tipoTravado
                ? 'Cartão já salvo: o tipo não pode mais ser trocado.'
                : 'Pode trocar até salvar. Depois de salvo, o tipo fica travado.'}
            </p>
          </div>
          <InputPadrao
            rotulo="Nome para exibição *"
            name="nome-exibicao-cartao"
            value={nomeExibicao}
            disabled={!podeSalvar}
            onChange={(e) => {
              setNomeExibicao(e.target.value)
              setNomeManual(true)
            }}
            placeholder="Ex.: Mastercard Crédito"
            maxLength={80}
          />
          <div className="flex items-end justify-between gap-3 pb-1">
            <label className="flex items-center gap-2 text-sm font-medium">
              Ativo
              <button
                type="button"
                role="switch"
                name="cartao-ativo"
                aria-label={ativo ? 'Ativo: sim' : 'Ativo: não'}
                aria-checked={ativo}
                disabled={!podeSalvar}
                onClick={() => setAtivo((v) => !v)}
                className={`relative h-6 w-11 rounded-full transition-colors ${
                  ativo ? 'bg-primary' : 'bg-muted'
                }`}
              >
                <span
                  className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform ${
                    ativo ? 'left-5' : 'left-0.5'
                  }`}
                />
              </button>
            </label>
          </div>
          <div className="space-y-2 sm:col-span-2">
            <div className="flex flex-wrap items-end gap-2">
              <div className="min-w-[min(220px,100%)] flex-1">
                <SelectPadrao
                  id="adquirente-cartao"
                  rotulo="Adquirente / Operadora"
                  valor={adquirenteId}
                  aoMudar={setAdquirenteId}
                  opcoes={opcoesAdquirente}
                  placeholder="Selecionar..."
                  obrigatorio
                  disabled={!podeSalvar}
                />
              </div>
              {podeSalvar && !novaAdquirenteAberta && (
                <Button
                  type="button"
                  variant="outline"
                  name="nova-adquirente"
                  onClick={() => {
                    setNovaAdquirenteAberta(true)
                    setErroAdquirente('')
                  }}
                >
                  <Plus className="h-4 w-4" />
                  Nova adquirente
                </Button>
              )}
            </div>
            {adquirentesCarregadas && opcoesAdquirente.length === 0 && !novaAdquirenteAberta && (
              <p className="text-sm text-muted-foreground">
                Nenhuma adquirente cadastrada. Clique em “Nova adquirente” para criar a primeira
                sem sair desta tela.
              </p>
            )}
            {novaAdquirenteAberta && (
              <div className="flex flex-wrap items-end gap-2 rounded-md border border-border bg-muted/40 p-3">
                <div className="min-w-[min(220px,100%)] flex-1">
                  <InputPadrao
                    rotulo="Nome da nova adquirente"
                    name="nome-nova-adquirente"
                    value={nomeNovaAdquirente}
                    onChange={(e) => setNomeNovaAdquirente(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault()
                        void criarAdquirente()
                      }
                    }}
                    placeholder="Ex.: Stone"
                    maxLength={80}
                    autoFocus
                  />
                </div>
                <BotaoPrimario
                  type="button"
                  name="criar-adquirente"
                  disabled={criandoAdquirente}
                  onClick={() => void criarAdquirente()}
                >
                  {criandoAdquirente ? 'Criando...' : 'Criar e selecionar'}
                </BotaoPrimario>
                <Button
                  type="button"
                  variant="outline"
                  name="cancelar-nova-adquirente"
                  disabled={criandoAdquirente}
                  onClick={() => {
                    setNovaAdquirenteAberta(false)
                    setNomeNovaAdquirente('')
                    setErroAdquirente('')
                  }}
                >
                  Cancelar
                </Button>
                {erroAdquirente && (
                  <p className="w-full text-sm text-destructive" role="alert">
                    {erroAdquirente}
                  </p>
                )}
              </div>
            )}
          </div>
        </div>
      </section>

      <section className="space-y-4">
        <div className="border-b border-border">
          <div className="inline-flex border-b-2 border-primary px-1 pb-2 text-sm font-semibold text-primary">
            % Taxas
          </div>
        </div>

        <div className="rounded-md border border-border bg-muted/40 p-3 text-sm" id="explicacao-taxas-cartao">
          <p className="font-medium">Como estas taxas são usadas</p>
          <p className="mt-1 text-muted-foreground">
            Quando uma venda é recebida neste cartão, o contas a receber já nasce com a retenção
            descontada: total da venda × taxa (%) + valor fixo (uma vez por venda). A 1ª parcela
            vence no prazo da linha e as seguintes de 30 em 30 dias. Vale a linha com o mesmo
            número de parcelas da venda;{' '}
            <strong className="font-medium text-foreground">
              se não houver linha para aquele número de parcelas, a venda entra sem retenção.
            </strong>
          </p>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-sm font-medium">
              {mostrarParcelamento ? 'Parcelamento (crédito)' : 'Taxa (débito)'}
            </p>
            {mostrarParcelamento && (
              <label className="mt-2 flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  name="permitir-parcelamento"
                  checked={permitirParcelamento}
                  disabled={!podeSalvar}
                  onChange={(e) => {
                    const marcado = e.target.checked
                    setConfirmarTaxaZero(false)
                    setPermitirParcelamento(marcado)
                    if (!marcado) {
                      setTaxas((atual) => {
                        const primeira = atual.find((t) => t.numeroParcelas === 1) ?? atual[0]
                        return [
                          {
                            ...(primeira ?? taxaVazia(1)),
                            numeroParcelas: 1,
                          },
                        ]
                      })
                    }
                  }}
                  className="h-4 w-4 rounded border-input accent-primary"
                />
                Permitir parcelamento
              </label>
            )}
          </div>
          {mostrarParcelamento && permitirParcelamento && podeSalvar && (
            <div className="flex flex-wrap items-end gap-2">
              <div className="space-y-1">
                <Label htmlFor="preencher-ate-parcelas" className="text-xs">
                  Preencher até (parcelas)
                </Label>
                <div className="flex items-center gap-2">
                  <Input
                    id="preencher-ate-parcelas"
                    name="preencher-ate-parcelas"
                    type="number"
                    min={2}
                    max={MAXIMO_PARCELAS_CARTAO}
                    value={preencherAteN}
                    onChange={(e) => setPreencherAteN(e.target.value)}
                    className="h-9 w-20"
                  />
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    name="preencher-parcelas"
                    onClick={preencherAte}
                  >
                    Criar linhas até {preencherAteN || '…'}x
                  </Button>
                </div>
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                name="adicionar-parcela"
                disabled={maiorParcela >= MAXIMO_PARCELAS_CARTAO}
                onClick={adicionarParcela}
              >
                <Plus className="h-4 w-4" />
                Adicionar parcela
              </Button>
            </div>
          )}
        </div>

        <div className="overflow-x-auto rounded-lg border border-border">
          <table className="w-full min-w-[640px] text-sm">
            <thead className="bg-muted/40">
              <tr className="border-b border-border text-left">
                <th className="px-3 py-2 font-medium">Nº de parcelas</th>
                <th className="px-3 py-2 font-medium">Taxa (%)</th>
                <th className="px-3 py-2 font-medium">Prazo em dias</th>
                <th className="px-3 py-2 font-medium">Valor fixo por transação (R$)</th>
                <th className="px-3 py-2 font-medium">Ações</th>
              </tr>
            </thead>
            <tbody>
              {taxas.map((t, indice) => (
                // Chave pela posição: trocar o nº de parcelas não tira o cursor do campo.
                <tr key={indice} className="border-b border-border last:border-0">
                  <td className="px-3 py-2">
                    <Input
                      type="number"
                      name={`parcelas-linha-${indice + 1}`}
                      aria-label={`Nº de parcelas da linha ${indice + 1}`}
                      min={1}
                      max={MAXIMO_PARCELAS_CARTAO}
                      value={t.numeroParcelas}
                      disabled={!podeSalvar || tipo === 'debito' || !permitirParcelamento}
                      onChange={(e) =>
                        atualizarTaxa(indice, {
                          numeroParcelas: Math.min(
                            MAXIMO_PARCELAS_CARTAO,
                            Math.max(1, Math.floor(Number(e.target.value)) || 1)
                          ),
                        })
                      }
                      className="w-20"
                    />
                  </td>
                  <td className="px-3 py-2">
                    <div className="relative">
                      <Input
                        name={`taxa-${t.numeroParcelas}x`}
                        aria-label={`Taxa (%) de ${t.numeroParcelas}x`}
                        inputMode="decimal"
                        autoComplete="off"
                        placeholder="0,00"
                        value={t.taxaPercentual}
                        disabled={!podeSalvar}
                        onChange={(e) =>
                          atualizarTaxa(indice, { taxaPercentual: e.target.value })
                        }
                        className="pr-8"
                      />
                      <span className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-xs text-muted-foreground">
                        %
                      </span>
                    </div>
                  </td>
                  <td className="px-3 py-2">
                    <div className="flex items-center gap-3">
                      <Input
                        name={`prazo-${t.numeroParcelas}x`}
                        aria-label={`Prazo em dias de ${t.numeroParcelas}x`}
                        aria-describedby={`vencimentos-linha-${indice + 1}`}
                        inputMode="numeric"
                        autoComplete="off"
                        value={t.prazoDias}
                        disabled={!podeSalvar}
                        onChange={(e) => {
                          const bruto = e.target.value.replace(/\D/g, '')
                          atualizarTaxa(indice, {
                            prazoDias: bruto === '' ? '' : Number(bruto),
                          })
                        }}
                        className="w-20 shrink-0"
                      />
                      <span
                        id={`vencimentos-linha-${indice + 1}`}
                        className="text-xs text-muted-foreground"
                      >
                        {textoVencimentos(t.numeroParcelas, t.prazoDias)}
                      </span>
                    </div>
                  </td>
                  <td className="px-3 py-2">
                    <div className="relative">
                      <span className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 text-xs text-muted-foreground">
                        R$
                      </span>
                      <Input
                        name={`valor-fixo-${t.numeroParcelas}x`}
                        aria-label={`Valor fixo por transação de ${t.numeroParcelas}x`}
                        inputMode="decimal"
                        autoComplete="off"
                        value={t.valorFixo}
                        disabled={!podeSalvar}
                        onChange={(e) => atualizarTaxa(indice, { valorFixo: e.target.value })}
                        className="pl-8"
                      />
                    </div>
                  </td>
                  <td className="px-3 py-2">
                    {podeSalvar && (tipo === 'credito' && permitirParcelamento) && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="text-destructive hover:text-destructive"
                        name={`remover-${t.numeroParcelas}x`}
                        aria-label={`Remover a linha de ${t.numeroParcelas}x`}
                        onClick={() => removerParcela(indice)}
                        disabled={taxas.length <= 1}
                      >
                        <Trash2 className="h-4 w-4" />
                        Remover
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {erro && (
        <p className="text-sm text-destructive" role="alert" id="erro-cartao-pagamento">
          {erro}
        </p>
      )}

      {confirmarTaxaZero && (
        <div
          className="rounded-md border border-amber-500/60 bg-amber-50 p-3 text-sm text-amber-950 dark:bg-amber-950/30 dark:text-amber-100"
          role="alert"
          id="aviso-taxa-zero"
        >
          <p className="font-medium">
            Taxa zero em {faixasDeParcelas(parcelasSemRetencao)}: vendas nessas parcelas entram
            no contas a receber sem retenção.
          </p>
          <p className="mt-1">
            Se é isso mesmo, clique em “Salvar sem retenção”. Se não, corrija a taxa na tabela.
          </p>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-4">
        <Button type="button" variant="outline" name="cancelar-cartao" onClick={aoCancelar}>
          Cancelar
        </Button>
        {podeSalvar && (
          <BotaoPrimario
            type="button"
            name="salvar-cartao"
            disabled={salvando}
            onClick={() => void salvar()}
          >
            {salvando ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                Salvando...
              </>
            ) : (
              <>
                <Save className="h-4 w-4" />
                {confirmarTaxaZero ? 'Salvar sem retenção' : 'Salvar'}
              </>
            )}
          </BotaoPrimario>
        )}
      </div>
    </div>
  )
}
