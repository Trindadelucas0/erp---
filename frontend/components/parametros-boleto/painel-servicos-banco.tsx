'use client'

import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { ChevronDown, ChevronUp, Pencil, Save } from 'lucide-react'
import { clienteHttp } from '@/services/api'
import { extrairMensagemApi } from '@/lib/extrair-mensagem-api'
import { CardPadrao } from '@/components/ui/card-padrao'
import { Button } from '@/components/ui/button'
import { BotaoPrimario } from '@/components/ui/botao-primario'
import { InputPadrao } from '@/components/ui/input-padrao'
import { Label } from '@/components/ui/label'
import { cn } from '@/lib/utils'
import { rotuloAmbienteParametro, rotuloBancoParametro, type ParametroBoletoListaItem } from '@/lib/parametros-boleto'
import { formatarMoedaInput, formatarPercentualBr, parseNumeroBr } from '@/components/cartoes-pagamento/tipos-cartao'

type Props = {
  conexoes: ParametroBoletoListaItem[]
  podeEditar: boolean
  /** Recarrega a lista de bancos conectados depois de salvar. */
  aoMudar: () => Promise<void> | void
  /** Abre o cadastro do banco conectado (onde ficam a conta do sistema e a chave Pix). */
  aoEditarBanco: (id: string) => void
}

type Aviso = { tipo: 'ok' | 'erro'; texto: string } | null

const CLASSE_SELECT = 'flex h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm disabled:cursor-not-allowed disabled:opacity-60'
const CLASSE_CAIXINHA = 'h-4 w-4 rounded border-input accent-primary'

const rotuloDaConexao = (c: ParametroBoletoListaItem) => `${c.nome} (${rotuloBancoParametro(c.banco)} · ${rotuloAmbienteParametro(c.ambiente)})`
const moeda = (v: number | null | undefined) => (v == null || !Number.isFinite(v) ? '' : formatarMoedaInput(v))
const percentual = (v: number | null | undefined) => (v == null || !Number.isFinite(v) ? '' : formatarPercentualBr(v))
const inteiro = (v: number | null | undefined) => (v == null || !Number.isFinite(v) ? '' : String(v))
const numeroOuNada = (texto: string, ler: (t: string) => number) => {
  if (!texto.trim()) return null
  const n = ler(texto)
  return Number.isNaN(n) ? null : n
}

function dataHora(iso: string | null | undefined) {
  const d = iso ? new Date(iso) : null
  return d && !Number.isNaN(d.getTime()) ? d.toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : ''
}

/** A situação do serviço escrita, com cor só de reforço. */
function Situacao({ tom, children }: { tom: 'ok' | 'atencao' | 'desligado'; children: ReactNode }) {
  return (
    <p
      role="status"
      className={cn(
        'text-sm font-medium',
        tom === 'ok' && 'text-emerald-700 dark:text-emerald-400',
        tom === 'atencao' && 'text-amber-800 dark:text-amber-300',
        tom === 'desligado' && 'text-muted-foreground'
      )}
    >
      {children}
    </p>
  )
}

function MensagemDoServico({ aviso }: { aviso: Aviso }) {
  if (!aviso) return null
  return (
    <p role={aviso.tipo === 'erro' ? 'alert' : 'status'} className={cn('text-sm', aviso.tipo === 'erro' ? 'text-destructive' : 'text-emerald-700 dark:text-emerald-400')}>
      {aviso.texto}
    </p>
  )
}

/** Moldura de uma linha de serviço: o que é à esquerda, o banco escolhido à direita, detalhes embaixo. */
function LinhaDeServico({
  codigo,
  titulo,
  descricao,
  situacao,
  seletor,
  children,
}: {
  codigo: string
  titulo: string
  descricao: string
  situacao: ReactNode
  seletor: ReactNode
  children?: ReactNode
}) {
  return (
    <section data-servico={codigo} aria-label={titulo} className="space-y-4 py-5 first:pt-0 last:pb-0">
      <div className="grid gap-4 md:grid-cols-[minmax(0,1fr)_minmax(260px,340px)] md:items-start">
        <div className="space-y-1">
          <h3 className="text-base font-semibold">{titulo}</h3>
          <p className="text-sm text-muted-foreground">{descricao}</p>
          {situacao}
        </div>
        <div>{seletor}</div>
      </div>
      {children}
    </section>
  )
}

function SeletorDeBanco({
  rotulo,
  id,
  name,
  valor,
  aoMudar,
  opcoes,
  disabled,
}: {
  rotulo: string
  id: string
  name: string
  valor: string
  aoMudar: (v: string) => void
  opcoes: ParametroBoletoListaItem[]
  disabled: boolean
}) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{rotulo}</Label>
      <select id={id} name={name} value={valor} onChange={(e) => aoMudar(e.target.value)} disabled={disabled} className={CLASSE_SELECT}>
        <option value="">Não usar</option>
        {opcoes.map((c) => (
          <option key={c.id} value={c.id}>
            {rotuloDaConexao(c)}
          </option>
        ))}
      </select>
      {opcoes.length === 0 && <p className="text-xs text-muted-foreground">Nenhum banco conectado e ativo oferece este serviço ainda.</p>}
    </div>
  )
}

// ─── Pix por QR Code ─────────────────────────────────────────────────────────

/** A conta e a chave que o serviço usa: vêm do cadastro do banco conectado, só para ler. */
function DadosDoBanco({
  banco,
  mostrarChave,
  podeEditar,
  aoEditarBanco,
}: {
  banco: ParametroBoletoListaItem
  mostrarChave?: boolean
  podeEditar: boolean
  aoEditarBanco: (id: string) => void
}) {
  const semConta = !banco.contaId
  const semChave = mostrarChave && !banco.pixChave
  return (
    <div data-dados-do-banco={banco.id} className="space-y-2 rounded-md border border-border px-3 py-3 text-sm">
      <p>
        <span className="font-medium">Conta do sistema:</span>{' '}
        {banco.contaNome ?? (banco.contasEmConflito?.length ? `a escolher (os serviços usavam ${banco.contasEmConflito.join(' e ')})` : 'não informada')}
        {mostrarChave && (
          <>
            {' · '}
            <span className="font-medium">Chave Pix:</span> {banco.pixChave || 'não informada'}
          </>
        )}
      </p>
      <p className="text-xs text-muted-foreground">Vêm do cadastro do banco conectado. Para mudar, edite o banco.</p>
      {(semConta || semChave) && (
        <p role="alert" className="text-sm text-amber-800 dark:text-amber-300">
          Falta {[semChave ? 'a chave Pix' : '', semConta ? 'a conta do sistema' : ''].filter(Boolean).join(' e ')} no cadastro de {banco.nome}.
        </p>
      )}
      {banco.ambiente === 'homologacao' && banco.integrado && (
        <p role="status" className="text-sm font-medium text-amber-800 dark:text-amber-300">
          Atenção: {banco.nome} está em Homologação (ambiente de testes). Não movimenta dinheiro de verdade.
        </p>
      )}
      {podeEditar && (
        <Button type="button" variant="outline" size="sm" aria-label={`Editar o banco ${banco.nome}`} onClick={() => aoEditarBanco(banco.id)}>
          <Pencil className="mr-1 h-3.5 w-3.5" aria-hidden />
          Editar o banco
        </Button>
      )}
    </div>
  )
}

function ServicoPix({ conexoes, podeEditar, aoMudar, aoEditarBanco }: Props) {
  const opcoes = conexoes.filter((c) => c.ativo && c.pixDisponivel)
  const salvo = conexoes.find((c) => c.pixAtivo) ?? null
  const salvoId = salvo?.id ?? ''
  // Sem banco não há cadastro para guardar a chave: ela fica na empresa.
  const [empresa, setEmpresa] = useState<{ contaPixId: string; chavePix: string } | null>(null)
  const [contas, setContas] = useState<{ id: string; nome: string; ativo: boolean }[]>([])
  const [bancoId, setBancoId] = useState(salvoId)
  const [chave, setChave] = useState('')
  const [contaId, setContaId] = useState('')
  const [salvando, setSalvando] = useState(false)
  const [aviso, setAviso] = useState<Aviso>(null)

  const chaveGravada = empresa?.chavePix ?? ''
  const contaGravada = empresa?.contaPixId ?? ''

  const carregarEmpresa = useCallback(async () => {
    try {
      const [pix, todas] = await Promise.all([
        clienteHttp.get<{ contaPixId: string | null; chavePix?: string | null }>('/contas/conta-pix'),
        clienteHttp.get<{ contas: { id: string; nome?: string; ativo?: boolean; tipo?: string }[] }>('/contas', { params: { incluirInativos: true } }),
      ])
      const gravada = pix.data.contaPixId ?? ''
      setEmpresa({ contaPixId: gravada, chavePix: pix.data.chavePix ?? '' })
      // Bancárias ativas, mais a já gravada (mesmo inativa) para o campo não mudar sozinho.
      setContas(
        (todas.data.contas ?? [])
          .filter((c) => (c.ativo !== false && c.tipo !== 'caixa') || c.id === gravada)
          .map((c) => ({ id: c.id, nome: String(c.nome ?? c.id), ativo: c.ativo !== false }))
      )
    } catch (err) {
      setAviso({ tipo: 'erro', texto: extrairMensagemApi(err, 'Não foi possível carregar a chave e a conta do Pix.') })
    }
  }, [])

  useEffect(() => {
    void carregarEmpresa()
  }, [carregarEmpresa])

  // Acompanha o que está gravado (depois de salvar ou de recarregar a lista).
  useEffect(() => {
    setBancoId(salvoId)
    setChave(chaveGravada)
    setContaId(contaGravada)
  }, [salvoId, chaveGravada, contaGravada])

  const escolhido = conexoes.find((c) => c.id === bancoId) ?? null
  const semBancoMudou = !bancoId && empresa !== null && (chave.trim() !== chaveGravada || contaId !== contaGravada)
  const mudou = bancoId !== salvoId || semBancoMudou
  const faltaChave = !!escolhido && !escolhido.pixChave

  async function salvar() {
    setSalvando(true)
    setAviso(null)
    try {
      await clienteHttp.put('/parametros-boleto/servicos', bancoId ? { servico: 'pix', parametroId: bancoId } : { servico: 'pix', parametroId: null, pixChave: chave.trim(), contaPixId: contaId || null })
      await Promise.all([aoMudar(), carregarEmpresa()])
      setAviso({ tipo: 'ok', texto: bancoId ? 'Pix salvo: o caixa e o vendedor geram o QR Code por este banco.' : 'Pix salvo, sem QR Code pelo banco.' })
    } catch (err) {
      setAviso({ tipo: 'erro', texto: extrairMensagemApi(err, 'Não foi possível salvar o Pix.') })
    } finally {
      setSalvando(false)
    }
  }

  const situacao = !salvo ? (
    <Situacao tom="desligado">Sem banco: o caixa recebe o Pix sem QR Code.</Situacao>
  ) : !salvo.ativo ? (
    <Situacao tom="atencao">Parado: o banco escolhido ({salvo.nome}) está desativado.</Situacao>
  ) : salvo.pixFaltas?.length ? (
    <Situacao tom="atencao">Ainda não funciona. Falta: {salvo.pixFaltas.join(', ')}.</Situacao>
  ) : (
    <Situacao tom="ok">Ligado: sai pelo {salvo.nome}.</Situacao>
  )

  return (
    <LinhaDeServico
      codigo="pix"
      titulo="Pix: recebimento"
      descricao="Com um banco escolhido, o caixa e o vendedor (na tela do orçamento) geram o QR Code do valor da venda e o sistema confere no banco se o cliente pagou."
      situacao={situacao}
      seletor={<SeletorDeBanco rotulo="Banco do Pix por QR Code" id="servico-pix-banco" name="servicoPixBanco" valor={bancoId} aoMudar={(id) => { setBancoId(id); setAviso(null) }} opcoes={opcoes} disabled={!podeEditar} />}
    >
      {escolhido ? (
        <DadosDoBanco banco={escolhido} mostrarChave podeEditar={podeEditar} aoEditarBanco={aoEditarBanco} />
      ) : (
        <div className="space-y-2">
          <p className="text-sm text-muted-foreground">Sem banco, não há QR Code: o caixa confirma o Pix na mão pela chave abaixo, e o vendedor não recebe Pix (só o caixa).</p>
          <div className="grid gap-4 sm:grid-cols-2">
            <InputPadrao
              id="servico-pix-chave"
              name="pixChave"
              rotulo="Chave Pix da empresa"
              value={chave}
              onChange={(e) => { setChave(e.target.value); setAviso(null) }}
              disabled={!podeEditar || empresa === null}
              maxLength={77}
              placeholder="CNPJ, e-mail, celular ou chave aleatória"
              autoComplete="off"
            />
            <div className="space-y-1.5">
              <Label htmlFor="servico-pix-conta">Conta do sistema que recebe o Pix</Label>
              <select id="servico-pix-conta" name="contaPixId" value={contaId} onChange={(e) => { setContaId(e.target.value); setAviso(null) }} disabled={!podeEditar || empresa === null} className={CLASSE_SELECT}>
                <option value="">Nenhuma (o Pix do caixa não entra em Movimentações)</option>
                {!!contaGravada && !contas.some((c) => c.id === contaGravada) && <option value={contaGravada}>Conta não encontrada</option>}
                {contas.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.nome}
                    {c.ativo ? '' : ' (inativa)'}
                  </option>
                ))}
              </select>
            </div>
          </div>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <BotaoPrimario type="button" name="salvar-servico-pix" disabled={!podeEditar || salvando || !mudou || faltaChave} onClick={() => void salvar()}>
          <Save className="mr-2 h-4 w-4" aria-hidden />
          {salvando ? 'Salvando…' : 'Salvar Pix'}
        </BotaoPrimario>
        {mudou && !faltaChave && <p className="text-sm text-amber-800 dark:text-amber-300">Alteração ainda não salva.</p>}
        {faltaChave && <p className="text-sm text-amber-800 dark:text-amber-300">Cadastre a chave Pix no banco para poder escolhê-lo.</p>}
      </div>
      <MensagemDoServico aviso={aviso} />
    </LinhaDeServico>
  )
}

// ─── Boleto ──────────────────────────────────────────────────────────────────
type RegrasBoleto = {
  valorMinimo: string
  valorMaximo: string
  prazoMedioMaximoDias: string
  permitirParcelamento: boolean
  quantidadeMaximaParcelas: string
  multaAtrasoPercentual: string
  jurosAtrasoPercentualDia: string
  permitirPagamentoAposVencimento: boolean
  diasMaximosAposVencimento: string
  negativarAutomaticamente: boolean
  diasParaNegativar: string
}

function regrasDe(c: ParametroBoletoListaItem | null | undefined): RegrasBoleto {
  return {
    valorMinimo: moeda(c?.valorMinimo),
    valorMaximo: moeda(c?.valorMaximo),
    prazoMedioMaximoDias: inteiro(c?.prazoMedioMaximoDias),
    permitirParcelamento: c?.permitirParcelamento === true,
    quantidadeMaximaParcelas: inteiro(c?.quantidadeMaximaParcelas),
    multaAtrasoPercentual: percentual(c?.multaAtrasoPercentual),
    jurosAtrasoPercentualDia: percentual(c?.jurosAtrasoPercentualDia),
    permitirPagamentoAposVencimento: c?.permitirPagamentoAposVencimento === true,
    diasMaximosAposVencimento: inteiro(c?.diasMaximosAposVencimento),
    negativarAutomaticamente: c?.negativarAutomaticamente === true,
    diasParaNegativar: inteiro(c?.diasParaNegativar),
  }
}

/** As regras em uma frase, para ler sem abrir. */
function resumoDasRegras(r: RegrasBoleto): string {
  const partes = [
    r.permitirParcelamento ? `parcela em até ${r.quantidadeMaximaParcelas || '?'}x` : 'sem parcelamento',
    r.multaAtrasoPercentual ? `multa de ${r.multaAtrasoPercentual}%` : 'sem multa',
    r.jurosAtrasoPercentualDia ? `juros de ${r.jurosAtrasoPercentualDia}% ao mês` : 'sem juros',
  ]
  if (r.valorMinimo) partes.push(`mínimo de R$ ${r.valorMinimo}`)
  if (r.valorMaximo) partes.push(`máximo de R$ ${r.valorMaximo}`)
  return partes.join(' · ')
}

function ServicoBoleto({ conexoes, podeEditar, aoMudar, aoEditarBanco }: Props) {
  const opcoes = conexoes.filter((c) => c.ativo)
  const salvo = conexoes.find((c) => c.padrao) ?? null
  const salvoId = salvo?.id ?? ''
  const [bancoId, setBancoId] = useState(salvoId)
  const [regras, setRegras] = useState<RegrasBoleto>(() => regrasDe(salvo))
  const [abertas, setAbertas] = useState(false)
  const [salvando, setSalvando] = useState(false)
  const [ativandoAviso, setAtivandoAviso] = useState(false)
  const [mexeu, setMexeu] = useState(false)
  const [aviso, setAviso] = useState<Aviso>(null)

  const assinatura = JSON.stringify(regrasDe(salvo))
  useEffect(() => {
    setBancoId(salvoId)
    setRegras(JSON.parse(assinatura) as RegrasBoleto)
    setMexeu(false)
  }, [salvoId, assinatura])

  const escolhido = conexoes.find((c) => c.id === bancoId) ?? null
  const integrado = escolhido?.integrado === true
  const mudou = mexeu || bancoId !== salvoId

  function escolher(id: string) {
    setBancoId(id)
    setRegras(regrasDe(conexoes.find((c) => c.id === id)))
    setMexeu(false)
    setAviso(null)
  }

  function mudar<K extends keyof RegrasBoleto>(campo: K, valor: RegrasBoleto[K]) {
    setRegras((r) => ({ ...r, [campo]: valor }))
    setMexeu(true)
    setAviso(null)
  }

  async function salvar() {
    setSalvando(true)
    setAviso(null)
    try {
      const dias = (t: string) => numeroOuNada(t, (x) => parseInt(x, 10))
      await clienteHttp.put('/parametros-boleto/servicos', {
        servico: 'boleto',
        parametroId: bancoId || null,
        ...(bancoId
          ? {
              valorMinimo: numeroOuNada(regras.valorMinimo, parseNumeroBr),
              valorMaximo: numeroOuNada(regras.valorMaximo, parseNumeroBr),
              prazoMedioMaximoDias: dias(regras.prazoMedioMaximoDias),
              permitirParcelamento: regras.permitirParcelamento,
              quantidadeMaximaParcelas: dias(regras.quantidadeMaximaParcelas),
              multaAtrasoPercentual: numeroOuNada(regras.multaAtrasoPercentual, parseNumeroBr),
              jurosAtrasoPercentualDia: numeroOuNada(regras.jurosAtrasoPercentualDia, parseNumeroBr),
              permitirPagamentoAposVencimento: regras.permitirPagamentoAposVencimento,
              diasMaximosAposVencimento: dias(regras.diasMaximosAposVencimento),
              negativarAutomaticamente: regras.negativarAutomaticamente,
              diasParaNegativar: dias(regras.diasParaNegativar),
            }
          : {}),
      })
      await aoMudar()
      setMexeu(false)
      setAviso({ tipo: 'ok', texto: bancoId ? 'Boleto salvo.' : 'Boleto desligado: as vendas no boleto ficam sem banco.' })
    } catch (err) {
      setAviso({ tipo: 'erro', texto: extrairMensagemApi(err, 'Não foi possível salvar o boleto.') })
    } finally {
      setSalvando(false)
    }
  }

  async function ativarAviso() {
    if (!salvo) return
    setAtivandoAviso(true)
    setAviso(null)
    try {
      await clienteHttp.post(`/parametros-boleto/${salvo.id}/aviso-banco`)
      await aoMudar()
      setAviso({ tipo: 'ok', texto: 'Baixa automática ativada: o banco vai avisar o sistema a cada pagamento.' })
    } catch (err) {
      setAviso({ tipo: 'erro', texto: extrairMensagemApi(err, 'Não foi possível ativar a baixa automática.') })
    } finally {
      setAtivandoAviso(false)
    }
  }

  const situacao = !salvo ? (
    <Situacao tom="desligado">Desligado: nenhum banco emite os boletos das vendas.</Situacao>
  ) : !salvo.ativo ? (
    <Situacao tom="atencao">Parado: o banco escolhido ({salvo.nome}) está desativado.</Situacao>
  ) : !salvo.integrado ? (
    <Situacao tom="atencao">Só boleto de teste: {rotuloBancoParametro(salvo.banco)} ainda não tem integração.</Situacao>
  ) : salvo.faltas?.length ? (
    <Situacao tom="atencao">Ainda não emite. Falta: {salvo.faltas.join(', ')}.</Situacao>
  ) : (
    <Situacao tom="ok">Ligado: sai pelo {salvo.nome}.</Situacao>
  )

  return (
    <LinhaDeServico
      codigo="boleto"
      titulo="Boleto"
      descricao="Emite o boleto das vendas no banco, busca o PDF e dá baixa no título quando o cliente paga."
      situacao={situacao}
      seletor={<SeletorDeBanco rotulo="Banco do boleto" id="servico-boleto-banco" name="servicoBoletoBanco" valor={bancoId} aoMudar={escolher} opcoes={opcoes} disabled={!podeEditar} />}
    >
      {bancoId && (
        <div className="space-y-4">
          {integrado && escolhido && <DadosDoBanco banco={escolhido} podeEditar={podeEditar} aoEditarBanco={aoEditarBanco} />}

          <div className="rounded-md border border-border">
            <div className="flex flex-wrap items-center justify-between gap-3 px-3 py-2">
              <p className="min-w-0 text-sm">
                <span className="font-medium">Regras do boleto:</span> <span className="text-muted-foreground">{resumoDasRegras(regras)}</span>
              </p>
              <Button type="button" name="boleto-mostrar-regras" variant="outline" size="sm" aria-expanded={abertas} aria-controls="boleto-regras" onClick={() => setAbertas((v) => !v)}>
                {abertas ? <ChevronUp className="mr-1 h-4 w-4" aria-hidden /> : <ChevronDown className="mr-1 h-4 w-4" aria-hidden />}
                {abertas ? 'Fechar regras' : 'Alterar regras'}
              </Button>
            </div>
            {abertas && (
              <div id="boleto-regras" className="space-y-5 border-t border-border px-3 py-4">
                <fieldset className="space-y-3">
                  <legend className="text-sm font-medium">Limites</legend>
                  <div className="grid gap-4 sm:grid-cols-3">
                    <InputPadrao id="boleto-valor-minimo" name="valorMinimo" rotulo="Valor mínimo (R$)" value={regras.valorMinimo} onChange={(e) => mudar('valorMinimo', e.target.value)} disabled={!podeEditar} placeholder="0,00" />
                    <InputPadrao id="boleto-valor-maximo" name="valorMaximo" rotulo="Valor máximo (R$)" value={regras.valorMaximo} onChange={(e) => mudar('valorMaximo', e.target.value)} disabled={!podeEditar} placeholder="0,00" />
                    <InputPadrao id="boleto-prazo-medio" name="prazoMedioMaximoDias" rotulo="Prazo médio máximo (dias)" type="number" min={1} value={regras.prazoMedioMaximoDias} onChange={(e) => mudar('prazoMedioMaximoDias', e.target.value)} disabled={!podeEditar} />
                  </div>
                </fieldset>

                <fieldset className="space-y-3">
                  <legend className="text-sm font-medium">Parcelamento</legend>
                  <label htmlFor="boleto-permitir-parcelamento" className="flex w-fit cursor-pointer items-center gap-2 text-sm">
                    <input id="boleto-permitir-parcelamento" name="permitirParcelamento" type="checkbox" checked={regras.permitirParcelamento} onChange={(e) => mudar('permitirParcelamento', e.target.checked)} disabled={!podeEditar} className={CLASSE_CAIXINHA} />
                    Permitir parcelamento
                  </label>
                  <div className="sm:max-w-xs">
                    <InputPadrao id="boleto-max-parcelas" name="quantidadeMaximaParcelas" rotulo="Quantidade máxima de parcelas" type="number" min={1} value={regras.quantidadeMaximaParcelas} onChange={(e) => mudar('quantidadeMaximaParcelas', e.target.value)} disabled={!podeEditar || !regras.permitirParcelamento} />
                  </div>
                </fieldset>

                <fieldset className="space-y-3">
                  <legend className="text-sm font-medium">Atraso</legend>
                  <div className="grid gap-4 sm:grid-cols-3">
                    <InputPadrao id="boleto-multa" name="multaAtrasoPercentual" rotulo="Multa por atraso (%)" value={regras.multaAtrasoPercentual} onChange={(e) => mudar('multaAtrasoPercentual', e.target.value)} disabled={!podeEditar} placeholder="0,00" />
                    <InputPadrao id="boleto-juros" name="jurosAtrasoPercentualDia" rotulo="Juros por atraso (% ao mês)" value={regras.jurosAtrasoPercentualDia} onChange={(e) => mudar('jurosAtrasoPercentualDia', e.target.value)} disabled={!podeEditar} placeholder="0,0000" />
                  </div>
                  <label htmlFor="boleto-pagar-apos-vencimento" className="flex w-fit cursor-pointer items-center gap-2 text-sm">
                    <input id="boleto-pagar-apos-vencimento" name="permitirPagamentoAposVencimento" type="checkbox" checked={regras.permitirPagamentoAposVencimento} onChange={(e) => mudar('permitirPagamentoAposVencimento', e.target.checked)} disabled={!podeEditar} className={CLASSE_CAIXINHA} />
                    Permitir pagamento após o vencimento
                  </label>
                  <div className="sm:max-w-xs">
                    <InputPadrao id="boleto-dias-apos-vencimento" name="diasMaximosAposVencimento" rotulo="Dias máximos após o vencimento" type="number" min={1} value={regras.diasMaximosAposVencimento} onChange={(e) => mudar('diasMaximosAposVencimento', e.target.value)} disabled={!podeEditar || !regras.permitirPagamentoAposVencimento} />
                  </div>
                  <label htmlFor="boleto-negativar" className="flex w-fit cursor-pointer items-center gap-2 text-sm">
                    <input id="boleto-negativar" name="negativarAutomaticamente" type="checkbox" checked={regras.negativarAutomaticamente} onChange={(e) => mudar('negativarAutomaticamente', e.target.checked)} disabled={!podeEditar} className={CLASSE_CAIXINHA} />
                    Negativar automaticamente
                  </label>
                  <div className="sm:max-w-xs">
                    <InputPadrao id="boleto-dias-negativar" name="diasParaNegativar" rotulo="Negativar depois de quantos dias" type="number" min={1} value={regras.diasParaNegativar} onChange={(e) => mudar('diasParaNegativar', e.target.value)} disabled={!podeEditar || !regras.negativarAutomaticamente} />
                  </div>
                </fieldset>
              </div>
            )}
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <BotaoPrimario type="button" name="salvar-servico-boleto" disabled={!podeEditar || salvando || !mudou} onClick={() => void salvar()}>
          <Save className="mr-2 h-4 w-4" aria-hidden />
          {salvando ? 'Salvando…' : 'Salvar boleto'}
        </BotaoPrimario>
        {mudou && <p className="text-sm text-amber-800 dark:text-amber-300">Alteração ainda não salva.</p>}
      </div>
      <MensagemDoServico aviso={aviso} />

      {salvo?.integrado && !mudou && (
        <div className="space-y-2 rounded-md border border-border px-3 py-3">
          <p className="text-sm font-medium">Baixa automática (aviso do banco)</p>
          <p className="text-sm text-muted-foreground">
            {salvo.avisoAtivoEm
              ? `Ativa desde ${dataHora(salvo.avisoAtivoEm)}: o banco avisa ${salvo.avisoEndereco ?? 'o sistema'} quando um boleto é pago, cancelado ou expira.`
              : 'Desligada. O sistema confere os boletos no banco a cada 10 minutos de uso e pelo botão "Conferir no banco". Ativando, a baixa acontece na hora do pagamento.'}
          </p>
          <Button type="button" name="ativar-aviso-banco" variant="outline" size="sm" disabled={!podeEditar || ativandoAviso || (salvo.faltas?.length ?? 0) > 0} onClick={() => void ativarAviso()}>
            {ativandoAviso ? 'Ativando…' : salvo.avisoAtivoEm ? 'Cadastrar o aviso de novo no banco' : 'Ativar baixa automática'}
          </Button>
        </div>
      )}
    </LinhaDeServico>
  )
}

// ─── Extrato e saldo ─────────────────────────────────────────────────────────

function ServicoExtrato({ conexoes, podeEditar, aoMudar, aoEditarBanco }: Props) {
  // Extrato é por conta: cada banco conectado liga o seu.
  const bancos = conexoes.filter((c) => c.extratoDisponivel && (c.ativo || c.extratoAtivo))
  const ligados = bancos.filter((c) => c.extratoAtivo && c.ativo)
  const [salvandoId, setSalvandoId] = useState('')
  const [aviso, setAviso] = useState<Aviso>(null)

  async function alternar(banco: ParametroBoletoListaItem, ligar: boolean) {
    setSalvandoId(banco.id)
    setAviso(null)
    try {
      await clienteHttp.put('/parametros-boleto/servicos', { servico: 'extrato', parametroId: banco.id, ativo: ligar })
      await aoMudar()
      setAviso({ tipo: 'ok', texto: ligar ? `Extrato de ${banco.nome} ligado. Use em Financeiro › Conciliação bancária, na conta ${banco.contaNome ?? 'dele'}.` : `Extrato de ${banco.nome} desligado.` })
    } catch (err) {
      setAviso({ tipo: 'erro', texto: extrairMensagemApi(err, 'Não foi possível salvar o extrato.') })
    } finally {
      setSalvandoId('')
    }
  }

  const comFalta = ligados.find((c) => c.extratoFaltas?.length)
  const situacao = !ligados.length ? (
    <Situacao tom="desligado">Desligado: o extrato entra só por arquivo (CSV ou OFX).</Situacao>
  ) : comFalta ? (
    <Situacao tom="atencao">
      {comFalta.nome} ainda não funciona. Falta: {comFalta.extratoFaltas?.join(', ')}.
    </Situacao>
  ) : (
    <Situacao tom="ok">Ligado em: {ligados.map((c) => c.nome).join(', ')}.</Situacao>
  )

  return (
    <LinhaDeServico
      codigo="extrato"
      titulo="Extrato e saldo"
      descricao="A conciliação bancária busca os lançamentos e o saldo direto no banco, sem importar arquivo. Cada banco conectado alimenta a conta do sistema dele."
      situacao={situacao}
      seletor={null}
    >
      {bancos.length === 0 ? (
        <p className="text-sm text-muted-foreground">Nenhum banco conectado e ativo oferece este serviço ainda.</p>
      ) : (
        <ul aria-label="Extrato e saldo por banco conectado" className="divide-y divide-border rounded-md border border-border">
          {bancos.map((banco) => {
            const semConta = !banco.contaId
            return (
              <li key={banco.id} data-extrato-banco={banco.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-3 py-3">
                <label htmlFor={`servico-extrato-${banco.id}`} className="flex min-w-[min(220px,100%)] flex-1 cursor-pointer items-center gap-2 text-sm">
                  <input
                    id={`servico-extrato-${banco.id}`}
                    name={`servicoExtrato-${banco.id}`}
                    type="checkbox"
                    checked={banco.extratoAtivo === true}
                    onChange={(e) => void alternar(banco, e.target.checked)}
                    disabled={!podeEditar || salvandoId !== '' || (semConta && !banco.extratoAtivo) || !banco.ativo}
                    className={CLASSE_CAIXINHA}
                  />
                  <span>
                    <span className="font-medium">Buscar o extrato de {rotuloDaConexao(banco)}</span>
                    <span className="block text-muted-foreground">
                      {semConta ? 'Sem conta do sistema: informe a conta no cadastro do banco para ligar.' : `Entra na conta ${banco.contaNome ?? 'do sistema'}.`}
                      {!banco.ativo ? ' Banco desativado.' : ''}
                      {banco.ambiente === 'homologacao' ? ' Homologação: dados do ambiente de testes.' : ''}
                    </span>
                  </span>
                </label>
                {podeEditar && semConta && (
                  <Button type="button" variant="outline" size="sm" aria-label={`Editar o banco ${banco.nome}`} onClick={() => aoEditarBanco(banco.id)}>
                    <Pencil className="mr-1 h-3.5 w-3.5" aria-hidden />
                    Editar o banco
                  </Button>
                )}
              </li>
            )
          })}
        </ul>
      )}
      <p className="text-xs text-muted-foreground">Marcar ou desmarcar já salva. No banco, a integração precisa da permissão de consultar extrato e saldo.</p>
      <MensagemDoServico aviso={aviso} />
    </LinhaDeServico>
  )
}

// ─── Painel ──────────────────────────────────────────────────────────────────
/** Parte de baixo da tela Bancos: cada serviço e o banco conectado que cuida dele. */
export function PainelServicosBanco(props: Props) {
  return (
    <CardPadrao titulo="Serviços" descricao="Para cada serviço, escolha qual banco conectado cuida dele. A conta do sistema e a chave Pix vêm do cadastro do banco: aqui é só a escolha.">
      <div className="divide-y divide-border">
        <ServicoPix {...props} />
        <ServicoBoleto {...props} />
        <ServicoExtrato {...props} />
      </div>
    </CardPadrao>
  )
}
