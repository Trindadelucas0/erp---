'use client'

/**
 * Configurações › Compras: Limite de compras (orçamento do mês) e Metas de compras.
 * Cada seção tem a configuração e o acompanhamento do mês (comprometido / realizado).
 * Regras em lib/compras-gestao.ts.
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Button } from '@/components/ui/button'
import { BotaoPrimario } from '@/components/ui/botao-primario'
import { CardPadrao } from '@/components/ui/card-padrao'
import { classesCampo } from '@/components/ui/classes-campo'
import { Aviso, Th, mensagemDeErroApi, useColecao } from '@/components/pessoas/comum'
import { clienteHttp } from '@/services/api'
import { CartaoAutomacaoCompras } from '@/components/configuracoes/cartao-automacao-compras'
import { formatarMoeda } from '@/lib/rh/folha'
import { cn } from '@/lib/utils'
import {
  CONFIG_COMPRAS_PADRAO,
  DEFINICAO_METAS,
  POLITICAS_LIMITE,
  ROTULO_SITUACAO,
  validarConfigCompras,
  type ChaveMeta,
  type ConfigCompras,
  type PoliticaLimite,
  type SituacaoLimite,
  type UsoLimite,
} from '@/lib/compras-gestao'

export type SecaoCompras = 'limites' | 'metas'

type Acompanhamento = {
  competencia: string
  pedidosNoMes: number
  totalCompras: number
  faturamentoMes: number
  valorEstoque: number
  geral: UsoLimite
  fornecedores: (UsoLimite & { fornecedorId: string; fornecedorNome: string; valorMensal: number })[]
  marcas: (UsoLimite & { marca: string; valorMensal: number })[]
  metas: { chave: ChaveMeta; rotulo: string; unidade: string; sentido: 'minimo' | 'maximo'; ajuda: string; meta: number | null; realizado: number | null; atingida: boolean | null }[]
  volumeFornecedores: { fornecedorId: string; fornecedorNome: string; valorMensal: number; realizado: number; percentual: number | null; falta: number }[]
}

type Fornecedor = { id: string; nome?: string; nomeFantasia?: string; ativo?: boolean }
type Produto = { marca?: string }

/** Formulário: números como texto (vírgula decimal). */
type FormLinha = { chave: string; id: string; nome: string; valor: string }

const textoNumero = (v: number | null | undefined) => (v == null ? '' : String(v).replace('.', ','))
const mesAtual = () => {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
}
const proximosMeses = (n: number) => {
  const d = new Date()
  return Array.from({ length: n }, (_, i) => {
    const m = new Date(d.getFullYear(), d.getMonth() + i, 1)
    return `${m.getFullYear()}-${String(m.getMonth() + 1).padStart(2, '0')}`
  })
}
const rotuloMes = (mes: string) => {
  const [a, m] = mes.split('-').map(Number)
  return new Date(a, m - 1, 1).toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' })
}
let seq = 0
const novaChave = () => `l${Date.now()}${seq++}`

const COR_SITUACAO: Record<SituacaoLimite, string> = {
  sem_limite: 'text-muted-foreground',
  ok: 'text-emerald-700',
  alerta: 'text-amber-700 font-semibold',
  estourado: 'text-destructive font-semibold',
}

function BarraUso({ uso }: { uso: UsoLimite }) {
  if (uso.percentual == null) return null
  const largura = Math.min(100, uso.percentual)
  return (
    <div className="h-2 w-full overflow-hidden rounded-full bg-muted" aria-hidden>
      <div
        className={cn('h-full', uso.situacao === 'estourado' ? 'bg-destructive' : uso.situacao === 'alerta' ? 'bg-amber-500' : 'bg-emerald-600')}
        style={{ width: `${largura}%` }}
      />
    </div>
  )
}

function LinhasEditaveis({
  id,
  titulo,
  descricao,
  linhas,
  aoMudar,
  opcoes,
  rotuloItem,
  rotuloValor,
  desabilitado,
}: {
  id: string
  titulo: string
  descricao: string
  linhas: FormLinha[]
  aoMudar: (l: FormLinha[]) => void
  opcoes: { valor: string; rotulo: string }[]
  rotuloItem: string
  rotuloValor: string
  desabilitado: boolean
}) {
  const alterar = (chave: string, parcial: Partial<FormLinha>) => aoMudar(linhas.map((l) => (l.chave === chave ? { ...l, ...parcial } : l)))
  return (
    <fieldset className="space-y-2 rounded-md border border-border p-3" disabled={desabilitado}>
      <legend className="px-1 text-sm font-medium">{titulo}</legend>
      <p className="text-xs text-muted-foreground">{descricao}</p>
      {linhas.map((l, n) => (
        <div key={l.chave} className="grid gap-2 sm:grid-cols-[1fr_12rem_auto] sm:items-end">
          <div className="space-y-1">
            <label htmlFor={`${id}-${n}-item`} className="text-xs font-medium">
              {rotuloItem} {n + 1}
            </label>
            <select
              id={`${id}-${n}-item`}
              name={`${id}-${n}-item`}
              value={l.id}
              onChange={(e) => alterar(l.chave, { id: e.target.value, nome: opcoes.find((o) => o.valor === e.target.value)?.rotulo ?? e.target.value })}
              className={classesCampo}
            >
              <option value="">Escolha…</option>
              {opcoes.map((o) => (
                <option key={o.valor} value={o.valor}>
                  {o.rotulo}
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-1">
            <label htmlFor={`${id}-${n}-valor`} className="text-xs font-medium">
              {rotuloValor}
            </label>
            <input id={`${id}-${n}-valor`} name={`${id}-${n}-valor`} inputMode="decimal" value={l.valor} onChange={(e) => alterar(l.chave, { valor: e.target.value.replace(/[^\d,.]/g, '') })} placeholder="R$" className={classesCampo} />
          </div>
          <Button type="button" variant="outline" size="sm" onClick={() => aoMudar(linhas.filter((x) => x.chave !== l.chave))} aria-label={`Remover ${rotuloItem.toLowerCase()} ${n + 1}`}>
            Remover
          </Button>
        </div>
      ))}
      <Button type="button" variant="outline" size="sm" onClick={() => aoMudar([...linhas, { chave: novaChave(), id: '', nome: '', valor: '' }])}>
        + Adicionar {rotuloItem.toLowerCase()}
      </Button>
    </fieldset>
  )
}

export function PainelCompras({ secao, podeAlterar }: { secao: SecaoCompras; podeAlterar: boolean }) {
  const fornecedores = useColecao<Fornecedor>('/fornecedores', 'fornecedores')
  const produtos = useColecao<Produto>('/produtos', 'produtos')
  const [config, setConfig] = useState<ConfigCompras>(CONFIG_COMPRAS_PADRAO)
  const [competencia, setCompetencia] = useState(mesAtual())
  const [acomp, setAcomp] = useState<Acompanhamento | null>(null)
  const [erro, setErro] = useState('')
  const [mensagem, setMensagem] = useState('')
  const [salvando, setSalvando] = useState(false)

  // Formulário
  const [limitePadrao, setLimitePadrao] = useState('')
  const [porMes, setPorMes] = useState<Record<string, string>>({})
  const [politica, setPolitica] = useState<PoliticaLimite>('exigir_aprovacao')
  const [alcada, setAlcada] = useState('')
  const [alerta, setAlerta] = useState('80')
  const [limFornecedor, setLimFornecedor] = useState<FormLinha[]>([])
  const [limMarca, setLimMarca] = useState<FormLinha[]>([])
  const [metas, setMetas] = useState<Record<ChaveMeta, string>>({} as Record<ChaveMeta, string>)
  const [volumes, setVolumes] = useState<FormLinha[]>([])

  const [carregado, setCarregado] = useState(false)
  const preencher = useCallback((c: ConfigCompras) => {
    setCarregado(true)
    setConfig(c)
    setLimitePadrao(textoNumero(c.limiteMensalPadrao))
    setPorMes(Object.fromEntries(Object.entries(c.limitesPorMes).map(([m, v]) => [m, textoNumero(v)])))
    setPolitica(c.politica)
    setAlcada(textoNumero(c.alcadaAprovacao))
    setAlerta(textoNumero(c.alertaPercentual))
    setLimFornecedor(c.limitesFornecedor.map((l) => ({ chave: novaChave(), id: l.fornecedorId, nome: l.fornecedorNome, valor: textoNumero(l.valorMensal) })))
    setLimMarca(c.limitesMarca.map((l) => ({ chave: novaChave(), id: l.marca, nome: l.marca, valor: textoNumero(l.valorMensal) })))
    setMetas(Object.fromEntries(DEFINICAO_METAS.map((d) => [d.chave, textoNumero(c.metas[d.chave])])) as Record<ChaveMeta, string>)
    setVolumes(c.metasVolumeFornecedor.map((l) => ({ chave: novaChave(), id: l.fornecedorId, nome: l.fornecedorNome, valor: textoNumero(l.valorMensal) })))
  }, [])

  const carregarAcompanhamento = useCallback(async (mes: string) => {
    try {
      const { data } = await clienteHttp.get<Acompanhamento>('/configuracoes-compras/acompanhamento', { params: { competencia: mes } })
      setAcomp(data)
    } catch (falha) {
      setErro(mensagemDeErroApi(falha, 'Não foi possível carregar o acompanhamento.'))
    }
  }, [])

  useEffect(() => {
    clienteHttp
      .get<{ config: ConfigCompras }>('/configuracoes-compras')
      .then(({ data }) => preencher(data.config))
      .catch((falha) => setErro(mensagemDeErroApi(falha, 'Não foi possível carregar a configuração de compras.')))
  }, [preencher])

  useEffect(() => {
    void carregarAcompanhamento(competencia)
  }, [competencia, carregarAcompanhamento])

  const opcoesFornecedores = useMemo(
    () => fornecedores.itens.filter((f) => f.ativo !== false).map((f) => ({ valor: f.id, rotulo: f.nomeFantasia || f.nome || '' })).sort((a, b) => a.rotulo.localeCompare(b.rotulo, 'pt-BR')),
    [fornecedores.itens]
  )
  const opcoesMarcas = useMemo(
    () => [...new Set(produtos.itens.map((p) => (p.marca ?? '').trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'pt-BR')).map((m) => ({ valor: m, rotulo: m })),
    [produtos.itens]
  )
  const meses = useMemo(() => proximosMeses(12), [])

  async function salvar() {
    const montado = {
      ...config,
      limiteMensalPadrao: limitePadrao,
      limitesPorMes: porMes,
      politica,
      alcadaAprovacao: alcada,
      alertaPercentual: alerta,
      limitesFornecedor: limFornecedor.map((l) => ({ fornecedorId: l.id, fornecedorNome: l.nome, valorMensal: l.valor })),
      limitesMarca: limMarca.map((l) => ({ marca: l.id, valorMensal: l.valor })),
      metas,
      metasVolumeFornecedor: volumes.map((l) => ({ fornecedorId: l.id, fornecedorNome: l.nome, valorMensal: l.valor })),
    } as unknown as Record<string, unknown>
    const { erro: problema } = validarConfigCompras(montado)
    if (problema) {
      setErro(problema)
      setMensagem('')
      return
    }
    setSalvando(true)
    setErro('')
    try {
      const { data } = await clienteHttp.put<{ config: ConfigCompras }>('/configuracoes-compras', montado)
      preencher(data.config)
      setMensagem(secao === 'limites' ? 'Limites de compras salvos.' : 'Metas de compras salvas.')
      await carregarAcompanhamento(competencia)
    } catch (falha) {
      setErro(mensagemDeErroApi(falha, 'Não foi possível salvar.'))
    } finally {
      setSalvando(false)
    }
  }

  const seletorMes = (
    <div className="flex flex-wrap items-end gap-2">
      <div className="space-y-1">
        <label htmlFor={`competencia-${secao}`} className="text-xs font-medium">
          Mês do acompanhamento
        </label>
        <input id={`competencia-${secao}`} name={`competencia-${secao}`} type="month" value={competencia} onChange={(e) => e.target.value && setCompetencia(e.target.value)} className={cn(classesCampo, 'w-44')} />
      </div>
      <Button type="button" variant="outline" size="sm" onClick={() => void carregarAcompanhamento(competencia)}>
        Atualizar
      </Button>
    </div>
  )

  const cartaoAutomacao = carregado ? (
    <CartaoAutomacaoCompras
      key={config.automacao?.calculadoEm ?? 'sem-calculo'}
      config={config}
      podeAlterar={podeAlterar}
      aoAplicar={(c) => {
        preencher(c)
        void carregarAcompanhamento(competencia)
      }}
    />
  ) : null

  const botaoSalvar = podeAlterar ? (
    <div className="flex justify-end">
      <BotaoPrimario type="button" onClick={() => void salvar()} disabled={salvando}>
        {salvando ? 'Salvando...' : secao === 'limites' ? 'Salvar limites' : 'Salvar metas'}
      </BotaoPrimario>
    </div>
  ) : (
    <p className="text-sm text-muted-foreground">Somente leitura: alterar exige a permissão de editar Configurações.</p>
  )

  if (secao === 'limites') {
    return (
      <div className="space-y-4">
        {mensagem && <Aviso tipo="sucesso">{mensagem}</Aviso>}
        {erro && <Aviso tipo="erro">{erro}</Aviso>}

        {cartaoAutomacao}

        <CardPadrao titulo="Acompanhamento do limite" descricao="Comprometido = pedidos de compra aprovados no mês (aprovado, enviado, parcial ou recebido).">
          <div className="space-y-3">
            {seletorMes}
            {acomp && (
              <>
                <div className="space-y-1 rounded-md border border-border p-3">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <p className="font-medium">Geral — {rotuloMes(acomp.competencia)}</p>
                    <p className={COR_SITUACAO[acomp.geral.situacao]}>{ROTULO_SITUACAO[acomp.geral.situacao]}</p>
                  </div>
                  <p className="text-sm">
                    Comprometido <strong>{formatarMoeda(acomp.geral.comprometido)}</strong>
                    {acomp.geral.limite != null && (
                      <>
                        {' '}de {formatarMoeda(acomp.geral.limite)} ({acomp.geral.percentual?.toLocaleString('pt-BR')}%) · saldo{' '}
                        <strong className={acomp.geral.saldo != null && acomp.geral.saldo < 0 ? 'text-destructive' : ''}>{formatarMoeda(acomp.geral.saldo ?? 0)}</strong>
                      </>
                    )}
                    {' '}· {acomp.pedidosNoMes} pedido(s)
                  </p>
                  <BarraUso uso={acomp.geral} />
                </div>
                {(acomp.fornecedores.length > 0 || acomp.marcas.length > 0) && (
                  <div className="overflow-x-auto rounded-md border border-border">
                    <table className="w-full min-w-[640px] text-sm">
                      <caption className="sr-only">Limites por fornecedor e marca</caption>
                      <thead>
                        <tr className="border-b border-border bg-muted/50">
                          <Th>Limite</Th>
                          <Th className="text-right">Limite do mês</Th>
                          <Th className="text-right">Comprometido</Th>
                          <Th className="text-right">Saldo</Th>
                          <Th>Situação</Th>
                        </tr>
                      </thead>
                      <tbody>
                        {[
                          ...acomp.fornecedores.map((f) => ({ chave: `f-${f.fornecedorId}`, rotulo: `Fornecedor: ${f.fornecedorNome}`, uso: f as UsoLimite })),
                          ...acomp.marcas.map((m) => ({ chave: `m-${m.marca}`, rotulo: `Marca: ${m.marca}`, uso: m as UsoLimite })),
                        ].map((l) => (
                          <tr key={l.chave} className="border-b border-border last:border-0">
                            <td className="px-2 py-2">{l.rotulo}</td>
                            <td className="px-2 py-2 text-right tabular-nums">{formatarMoeda(l.uso.limite ?? 0)}</td>
                            <td className="px-2 py-2 text-right tabular-nums">{formatarMoeda(l.uso.comprometido)}</td>
                            <td className="px-2 py-2 text-right tabular-nums">{formatarMoeda(l.uso.saldo ?? 0)}</td>
                            <td className={cn('px-2 py-2', COR_SITUACAO[l.uso.situacao])}>
                              {ROTULO_SITUACAO[l.uso.situacao]} ({l.uso.percentual?.toLocaleString('pt-BR')}%)
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </>
            )}
          </div>
        </CardPadrao>

        <CardPadrao
          titulo="Limite de compras"
          descricao="Orçamento de compras do mês (Open-to-Buy). A aprovação do pedido de compra confere o limite geral, o do fornecedor e o das marcas do pedido."
        >
          <fieldset className="space-y-4" disabled={!podeAlterar || salvando}>
            <div className="grid gap-3 sm:grid-cols-3">
              <div className="space-y-1.5">
                <label htmlFor="limite-mensal-padrao" className="text-sm font-medium">
                  Limite mensal geral (R$)
                </label>
                <input id="limite-mensal-padrao" name="limite-mensal-padrao" inputMode="decimal" value={limitePadrao} onChange={(e) => setLimitePadrao(e.target.value.replace(/[^\d,.]/g, ''))} placeholder="Em branco = sem limite" className={classesCampo} />
                <p className="text-xs text-muted-foreground">Vale para todo mês sem valor próprio abaixo.</p>
              </div>
              <div className="space-y-1.5">
                <label htmlFor="alcada-aprovacao" className="text-sm font-medium">
                  Alçada por pedido (R$)
                </label>
                <input id="alcada-aprovacao" name="alcada-aprovacao" inputMode="decimal" value={alcada} onChange={(e) => setAlcada(e.target.value.replace(/[^\d,.]/g, ''))} placeholder="Em branco = sem alçada" className={classesCampo} />
                <p className="text-xs text-muted-foreground">Pedido acima deste valor só o Administrador aprova.</p>
              </div>
              <div className="space-y-1.5">
                <label htmlFor="alerta-percentual" className="text-sm font-medium">
                  Alertar ao atingir (%)
                </label>
                <input id="alerta-percentual" name="alerta-percentual" inputMode="numeric" value={alerta} onChange={(e) => setAlerta(e.target.value.replace(/[^\d]/g, '').slice(0, 3))} className={classesCampo} />
                <p className="text-xs text-muted-foreground">Mostra “Perto do limite” a partir deste uso.</p>
              </div>
            </div>
            <fieldset className="space-y-2 rounded-md border border-border p-3">
              <legend className="px-1 text-sm font-medium">Quando o pedido estoura o limite</legend>
              {POLITICAS_LIMITE.map((p) => (
                <label key={p.valor} htmlFor={`politica-${p.valor}`} className="flex items-start gap-2 text-sm">
                  <input id={`politica-${p.valor}`} name="politica-limite" type="radio" className="mt-0.5 size-4" checked={politica === p.valor} onChange={() => setPolitica(p.valor)} />
                  <span>
                    <strong>{p.rotulo}</strong> — {p.descricao}
                  </span>
                </label>
              ))}
            </fieldset>
            <fieldset className="space-y-2 rounded-md border border-border p-3">
              <legend className="px-1 text-sm font-medium">Limite próprio por mês (sazonalidade)</legend>
              <p className="text-xs text-muted-foreground">Ex.: compras maiores antes do fim de ano. Em branco = usa o limite mensal geral.</p>
              <div className="grid gap-2 sm:grid-cols-3 lg:grid-cols-4">
                {meses.map((m) => (
                  <div key={m} className="space-y-1">
                    <label htmlFor={`limite-mes-${m}`} className="text-xs font-medium capitalize">
                      {rotuloMes(m)}
                    </label>
                    <input
                      id={`limite-mes-${m}`}
                      name={`limite-mes-${m}`}
                      inputMode="decimal"
                      value={porMes[m] ?? ''}
                      onChange={(e) => setPorMes((atual) => ({ ...atual, [m]: e.target.value.replace(/[^\d,.]/g, '') }))}
                      placeholder={limitePadrao ? `padrão ${limitePadrao}` : 'sem limite'}
                      className={classesCampo}
                    />
                  </div>
                ))}
              </div>
            </fieldset>
            <LinhasEditaveis
              id="limite-fornecedor"
              titulo="Limite por fornecedor (mensal)"
              descricao="Evita concentrar compras num fornecedor só."
              linhas={limFornecedor}
              aoMudar={setLimFornecedor}
              opcoes={opcoesFornecedores}
              rotuloItem="Fornecedor"
              rotuloValor="Limite mensal (R$)"
              desabilitado={!podeAlterar || salvando}
            />
            <LinhasEditaveis
              id="limite-marca"
              titulo="Limite por marca (mensal)"
              descricao="Soma os itens da marca nos pedidos do mês."
              linhas={limMarca}
              aoMudar={setLimMarca}
              opcoes={opcoesMarcas}
              rotuloItem="Marca"
              rotuloValor="Limite mensal (R$)"
              desabilitado={!podeAlterar || salvando}
            />
          </fieldset>
          <div className="mt-4">{botaoSalvar}</div>
        </CardPadrao>
      </div>
    )
  }

  return (
    <div className="space-y-4">
      {mensagem && <Aviso tipo="sucesso">{mensagem}</Aviso>}
      {erro && <Aviso tipo="erro">{erro}</Aviso>}

      {cartaoAutomacao}

      <CardPadrao titulo="Acompanhamento das metas" descricao="Indicadores apurados no mês escolhido. Em branco = sem meta.">
        <div className="space-y-3">
          {seletorMes}
          {acomp && (
            <>
              <p className="text-sm text-muted-foreground">
                Compras do mês {formatarMoeda(acomp.totalCompras)} · vendas do mês {formatarMoeda(acomp.faturamentoMes)} · estoque hoje {formatarMoeda(acomp.valorEstoque)}
              </p>
              <div className="overflow-x-auto rounded-md border border-border">
                <table className="w-full min-w-[640px] text-sm">
                  <caption className="sr-only">Metas de compras do mês</caption>
                  <thead>
                    <tr className="border-b border-border bg-muted/50">
                      <Th>Indicador</Th>
                      <Th className="text-right">Meta</Th>
                      <Th className="text-right">Realizado</Th>
                      <Th>Situação</Th>
                    </tr>
                  </thead>
                  <tbody>
                    {acomp.metas.map((m) => (
                      <tr key={m.chave} className="border-b border-border last:border-0">
                        <td className="px-2 py-2">
                          {m.rotulo}
                          <span className="block text-xs text-muted-foreground">{m.ajuda}</span>
                        </td>
                        <td className="px-2 py-2 text-right tabular-nums">
                          {m.meta == null ? '—' : `${m.sentido === 'minimo' ? '≥' : '≤'} ${m.meta.toLocaleString('pt-BR')} ${m.unidade}`}
                        </td>
                        <td className="px-2 py-2 text-right tabular-nums">{m.realizado == null ? 'Sem dados' : `${m.realizado.toLocaleString('pt-BR')} ${m.unidade}`}</td>
                        <td className={cn('px-2 py-2', m.atingida === true ? 'text-emerald-700' : m.atingida === false ? 'font-semibold text-destructive' : 'text-muted-foreground')}>
                          {m.atingida === true ? 'Atingida' : m.atingida === false ? 'Não atingida' : m.meta == null ? 'Sem meta' : 'Sem dados'}
                        </td>
                      </tr>
                    ))}
                    {acomp.volumeFornecedores.map((v) => (
                      <tr key={v.fornecedorId} className="border-b border-border last:border-0">
                        <td className="px-2 py-2">
                          Volume com {v.fornecedorNome}
                          <span className="block text-xs text-muted-foreground">Acordo comercial / bonificação.</span>
                        </td>
                        <td className="px-2 py-2 text-right tabular-nums">≥ {formatarMoeda(v.valorMensal)}</td>
                        <td className="px-2 py-2 text-right tabular-nums">
                          {formatarMoeda(v.realizado)} ({v.percentual?.toLocaleString('pt-BR')}%)
                        </td>
                        <td className={cn('px-2 py-2', v.falta <= 0 ? 'text-emerald-700' : 'text-amber-700')}>{v.falta <= 0 ? 'Atingida' : `Faltam ${formatarMoeda(v.falta)}`}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      </CardPadrao>

      <CardPadrao titulo="Metas de compras" descricao="Indicadores usados na gestão de compras. Deixe em branco o que não quiser acompanhar.">
        <fieldset className="space-y-4" disabled={!podeAlterar || salvando}>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {DEFINICAO_METAS.map((d) => (
              <div key={d.chave} className="space-y-1.5">
                <label htmlFor={`meta-${d.chave}`} className="text-sm font-medium">
                  {d.rotulo} ({d.sentido === 'minimo' ? 'mínimo' : 'máximo'}, {d.unidade})
                </label>
                <input
                  id={`meta-${d.chave}`}
                  name={`meta-${d.chave}`}
                  inputMode="decimal"
                  value={metas[d.chave] ?? ''}
                  onChange={(e) => setMetas((m) => ({ ...m, [d.chave]: e.target.value.replace(/[^\d,.]/g, '') }))}
                  placeholder="Sem meta"
                  className={classesCampo}
                />
                <p className="text-xs text-muted-foreground">{d.ajuda}</p>
              </div>
            ))}
          </div>
          <LinhasEditaveis
            id="meta-volume"
            titulo="Meta de volume por fornecedor (mensal)"
            descricao="Valor que você combinou comprar do fornecedor no mês (ex.: para ganhar bonificação ou desconto por volume)."
            linhas={volumes}
            aoMudar={setVolumes}
            opcoes={opcoesFornecedores}
            rotuloItem="Fornecedor"
            rotuloValor="Meta mensal (R$)"
            desabilitado={!podeAlterar || salvando}
          />
        </fieldset>
        <div className="mt-4">{botaoSalvar}</div>
      </CardPadrao>
    </div>
  )
}
