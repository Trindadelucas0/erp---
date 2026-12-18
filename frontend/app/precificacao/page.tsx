'use client'

/**
 * Compras › Precificação: forma o preço de venda de vários produtos de uma vez.
 *
 * Uma linha por produto, com o custo de aquisição (última nota de entrada), os encargos da venda
 * (Parâmetros de Vendas ajustados pelo NCM), o preço atual e os dois campos de digitar: margem e
 * preço novo. Digitar um calcula o outro. Setas e Enter andam pela grade sem o mouse. Nada é
 * gravado enquanto se digita: o botão "Gravar preços" grava todos os alterados de uma vez.
 * Regras do cálculo em lib/precificacao.ts.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import Link from 'next/link'
import { ProtegerRota } from '@/components/compartilhado/proteger-rota'
import { BotaoPrimario } from '@/components/ui/botao-primario'
import { Button } from '@/components/ui/button'
import { CardPadrao } from '@/components/ui/card-padrao'
import { TituloPagina } from '@/components/ui/titulo-pagina'
import { extrairMensagemApi } from '@/lib/extrair-mensagem-api'
import {
  ARREDONDAMENTOS,
  formatarNumero,
  lerNumero,
  lucroAntesDoIr,
  margemDoPreco,
  precoDaMargem,
  type Arredondamento,
  type DadosPrecificacao,
  type LinhaPrecificacao,
} from '@/lib/precificacao'
import { cn } from '@/lib/utils'
import { clienteHttp } from '@/services/api'

type Edicao = { margem: string; preco: string }
type Campo = 'margem' | 'preco'

const POR_PAGINA = 100
const classeCampo =
  'h-9 w-full min-w-0 rounded-md border border-input bg-background px-2 text-right text-sm tabular-nums outline-none focus-visible:border-primary focus-visible:ring-2 focus-visible:ring-primary/20 disabled:cursor-not-allowed disabled:opacity-60'
const classeFiltro = 'h-10 min-w-0 rounded-md border border-input bg-background px-3 text-sm outline-none focus-visible:border-primary focus-visible:ring-2 focus-visible:ring-primary/20'
const moeda = (v: number | null | undefined) => (v == null ? '—' : formatarNumero(v))
const sinal = (v: number, texto: string) => `${v < 0 ? '−' : '+'} ${texto}`

function LinhaDetalhe({ rotulo, valor, forte }: { rotulo: string; valor: string; forte?: boolean }) {
  return (
    <div className={cn('flex justify-between gap-3 py-0.5', forte && 'mt-1 border-t border-border pt-1.5 font-medium')}>
      <dt className={forte ? '' : 'text-muted-foreground'}>{rotulo}</dt>
      <dd className="whitespace-nowrap tabular-nums">{valor}</dd>
    </div>
  )
}

function Detalhe({ linha, preco, margem }: { linha: LinhaPrecificacao; preco: number | null; margem: number | null }) {
  const d = linha.detalhe
  const parte = (percentual: number) => (preco ? formatarNumero((preco * percentual) / 100) : '—')
  // Margem líquida (a digitada) e, no Lucro Real, o lucro antes do IRPJ e da CSLL que a sustenta.
  const t = linha.encargos.sobreLucro
  const antesDoIr = margem == null ? null : lucroAntesDoIr(margem, linha.encargos)
  const impostoLucro = preco && margem != null && antesDoIr != null ? (preco * (antesDoIr - margem)) / 100 : null
  return (
    <div className="space-y-3 text-sm" id="precificacao-detalhe" aria-live="polite">
      <div className="rounded-md border border-border p-3">
        <h3 className="font-medium">Custo de aquisição</h3>
        <p className="mb-2 text-xs text-muted-foreground">
          {linha.nome} · {linha.origemTexto}
        </p>
        {d ? (
          <dl>
            <LinhaDetalhe rotulo="Preço de tabela" valor={formatarNumero(d.precoTabela)} />
            <LinhaDetalhe rotulo="Desconto" valor={sinal(-1, formatarNumero(d.desconto))} />
            <LinhaDetalhe rotulo="IPI" valor={sinal(1, formatarNumero(d.ipi))} />
            <LinhaDetalhe rotulo="Frete" valor={sinal(1, formatarNumero(d.frete))} />
            <LinhaDetalhe rotulo="Custos adicionais (outras despesas da nota)" valor={sinal(1, formatarNumero(d.outras))} />
            <LinhaDetalhe rotulo="ICMS ST (cobrado na nota)" valor={sinal(1, formatarNumero(d.st))} />
            {d.stGuia > 0 ? <LinhaDetalhe rotulo="ICMS ST (guia, calculado pela MVA)" valor={sinal(1, formatarNumero(d.stGuia))} /> : null}
            <LinhaDetalhe rotulo="Crédito de ICMS" valor={sinal(-1, formatarNumero(d.creditoIcms))} />
            {d.creditoPisCofins > 0 ? <LinhaDetalhe rotulo="Crédito de PIS/COFINS" valor={sinal(-1, formatarNumero(d.creditoPisCofins))} /> : null}
            <LinhaDetalhe
              rotulo={d.creditoCbsIbsCalculado ? 'Crédito de CBS (calculado pela alíquota)' : 'Crédito de CBS (destacado na nota)'}
              valor={sinal(-1, formatarNumero(d.creditoCbsIbs))}
            />
            <LinhaDetalhe rotulo="Custo de aquisição" valor={formatarNumero(linha.custo)} forte />
            {d.stSemMva ? (
              <p role="alert" className="mt-2 rounded-md border border-amber-500/60 bg-amber-50 px-2 py-1.5 text-xs dark:bg-amber-950/30">
                Produto com ST e nota sem ST destacado, mas o NCM está sem MVA: o ST da guia não entrou neste custo. Cadastre a MVA em
                Configurações › Fiscal › NCM.
              </p>
            ) : null}
          </dl>
        ) : (
          <dl>
            <LinhaDetalhe rotulo="Custo de aquisição" valor={linha.custo > 0 ? formatarNumero(linha.custo) : 'sem custo'} forte />
          </dl>
        )}
        <dl>
          <LinhaDetalhe rotulo="Custo médio do estoque" valor={moeda(linha.custoMedio)} />
          {linha.custoMudou ? <LinhaDetalhe rotulo="Custo quando o preço foi gravado" valor={moeda(linha.custoNoUltimoPreco)} /> : null}
        </dl>
      </div>
      <div className="rounded-md border border-border p-3">
        <h3 className="font-medium">Formação do preço de venda</h3>
        <p className="mb-2 text-xs text-muted-foreground">
          {linha.ncm ? `NCM ${linha.ncm} · ` : 'Produto sem NCM · '}
          {linha.ncmSituacao}
        </p>
        <dl>
          {linha.encargos.partes.map((x) => (
            <LinhaDetalhe key={x.rotulo} rotulo={`${x.rotulo} (${formatarNumero(x.valor)}%)`} valor={parte(x.valor)} />
          ))}
          <LinhaDetalhe rotulo={`Encargos da venda (${formatarNumero(linha.encargos.total)}%)`} valor={parte(linha.encargos.total)} forte />
          <LinhaDetalhe rotulo="Custo de aquisição" valor={linha.custo > 0 ? formatarNumero(linha.custo) : '—'} />
          {t > 0 ? (
            <>
              <LinhaDetalhe
                rotulo={`Lucro antes do IR (${antesDoIr == null ? '—' : `${formatarNumero(antesDoIr)}%`})`}
                valor={preco && antesDoIr != null ? formatarNumero((preco * antesDoIr) / 100) : '—'}
              />
              <LinhaDetalhe
                rotulo={`${linha.encargos.partesSobreLucro.map((x) => x.rotulo).join(' + ')} (${formatarNumero(t)}% do lucro)`}
                valor={impostoLucro == null ? '—' : sinal(-1, formatarNumero(impostoLucro))}
              />
            </>
          ) : null}
          <LinhaDetalhe
            rotulo={`${t > 0 ? 'Margem líquida' : 'Margem'} (${margem == null ? '—' : `${formatarNumero(margem)}%`})`}
            valor={preco && margem != null ? formatarNumero((preco * margem) / 100) : '—'}
          />
          <LinhaDetalhe rotulo="Preço de venda" valor={preco ? formatarNumero(preco) : '—'} forte />
        </dl>
      </div>
    </div>
  )
}

function Precificacao() {
  const [dados, setDados] = useState<DadosPrecificacao | null>(null)
  const [erro, setErro] = useState('')
  const [aviso, setAviso] = useState('')
  const [gravando, setGravando] = useState(false)
  const [edicoes, setEdicoes] = useState<Record<string, Edicao>>({})
  const [marcados, setMarcados] = useState<Set<string>>(new Set())
  const [atual, setAtual] = useState<string | null>(null)
  const [origem, setOrigem] = useState('todos')
  const [fornecedor, setFornecedor] = useState('')
  const [busca, setBusca] = useState('')
  const [margemEmMassa, setMargemEmMassa] = useState('')
  const [arredondamento, setArredondamento] = useState<Arredondamento>('nenhum')
  const [limite, setLimite] = useState(POR_PAGINA)
  const gradeRef = useRef<HTMLTableSectionElement>(null)

  const carregar = useCallback(async () => {
    try {
      const { data } = await clienteHttp.get<DadosPrecificacao>('/precificacao')
      setDados(data)
      setErro('')
    } catch (e) {
      setErro(extrairMensagemApi(e, 'Não foi possível carregar a precificação.'))
    }
  }, [])

  useEffect(() => {
    void carregar()
  }, [carregar])

  const porId = useMemo(() => new Map((dados?.linhas ?? []).map((l) => [l.produtoId, l])), [dados])
  const precoDe = useCallback(
    (l: LinhaPrecificacao) => {
      const e = edicoes[l.produtoId]
      return e ? lerNumero(e.preco) : l.precoAtual
    },
    [edicoes]
  )
  const margemDe = useCallback(
    (l: LinhaPrecificacao) => {
      const preco = precoDe(l)
      return preco && preco > 0 && l.custo > 0 ? margemDoPreco(l.custo, l.encargos, preco) : null
    },
    [precoDe]
  )
  const mudou = useCallback(
    (l: LinhaPrecificacao) => {
      if (!edicoes[l.produtoId]) return false
      const preco = precoDe(l)
      return preco != null && preco > 0 && Math.abs(preco - (l.precoAtual ?? 0)) >= 0.005
    },
    [edicoes, precoDe]
  )
  const abaixoDoMinimo = useCallback((m: number | null) => dados?.margemMinima != null && m != null && m < dados.margemMinima, [dados])

  const filtradas = useMemo(() => {
    if (!dados) return []
    const termo = busca.trim().toLowerCase()
    const daNota = origem.startsWith('nota:') ? new Set(dados.notas.find((n) => n.id === origem.slice(5))?.produtoIds ?? []) : null
    return dados.linhas.filter((l) => {
      if (daNota && !daNota.has(l.produtoId)) return false
      if (origem === 'sem-preco' && l.precoAtual) return false
      if (origem === 'abaixo' && !abaixoDoMinimo(l.margemAtual)) return false
      if (origem === 'custo-mudou' && !l.custoMudou) return false
      if (fornecedor && !l.fornecedorIds.includes(fornecedor)) return false
      if (termo && !`${l.nome} ${l.sku} ${l.marca}`.toLowerCase().includes(termo)) return false
      return true
    })
    // As edições não entram: uma linha não some da lista enquanto está sendo precificada.
  }, [dados, origem, fornecedor, busca, abaixoDoMinimo])

  useEffect(() => setLimite(POR_PAGINA), [origem, fornecedor, busca])
  const visiveis = useMemo(() => filtradas.slice(0, limite), [filtradas, limite])
  const alteradas = useMemo(() => (dados?.linhas ?? []).filter(mudou), [dados, mudou])
  const invalidas = useMemo(
    () => (dados?.linhas ?? []).filter((l) => edicoes[l.produtoId] && edicoes[l.produtoId].preco.trim() !== '' && !((precoDe(l) ?? 0) > 0)),
    [dados, edicoes, precoDe]
  )

  // Sair com preços digitados e não gravados: o navegador pergunta antes.
  useEffect(() => {
    if (!alteradas.length) return
    const avisar = (e: BeforeUnloadEvent) => e.preventDefault()
    window.addEventListener('beforeunload', avisar)
    return () => window.removeEventListener('beforeunload', avisar)
  }, [alteradas.length])

  const podeGravar = dados?.podeGravar === true
  const linhaAtual = (atual && porId.get(atual)) || visiveis[0] || null

  function digitar(l: LinhaPrecificacao, campo: Campo, texto: string) {
    setAviso('')
    const limpo = texto.replace(/[^\d.,-]/g, '')
    setEdicoes((antes) => {
      const numero = lerNumero(limpo)
      if (campo === 'margem') {
        const preco = numero != null && l.custo > 0 ? precoDaMargem(l.custo, l.encargos, numero, arredondamento) : null
        return { ...antes, [l.produtoId]: { margem: limpo, preco: preco == null ? '' : formatarNumero(preco) } }
      }
      const margem = numero != null && numero > 0 && l.custo > 0 ? margemDoPreco(l.custo, l.encargos, numero) : null
      return { ...antes, [l.produtoId]: { preco: limpo, margem: margem == null ? '' : formatarNumero(margem) } }
    })
  }

  /** Ao sair do campo, os dois textos ficam no formato final (a margem é a que o preço arredondado deixa). */
  function acertar(l: LinhaPrecificacao) {
    setEdicoes((antes) => {
      const e = antes[l.produtoId]
      if (!e) return antes
      const preco = lerNumero(e.preco)
      if (!(preco != null && preco > 0)) {
        // Campo apagado ou sem preço possível: a linha volta ao que estava.
        if (e.preco.trim() === '') {
          const { [l.produtoId]: _fora, ...resto } = antes
          return resto
        }
        return antes
      }
      const margem = l.custo > 0 ? margemDoPreco(l.custo, l.encargos, preco) : null
      const certo = { preco: formatarNumero(preco), margem: margem == null ? '' : formatarNumero(margem) }
      return certo.preco === e.preco && certo.margem === e.margem ? antes : { ...antes, [l.produtoId]: certo }
    })
  }

  function focar(indice: number, campo: Campo) {
    const alvo = gradeRef.current?.querySelector<HTMLInputElement>(`input[data-linha="${indice}"][data-campo="${campo}"]`)
    if (!alvo || alvo.disabled) return false
    alvo.focus()
    alvo.select()
    return true
  }

  /** Setas e Enter: cima/baixo trocam de produto na mesma coluna; esquerda/direita trocam de campo. */
  function teclar(e: KeyboardEvent<HTMLInputElement>, indice: number, campo: Campo) {
    const el = e.currentTarget
    const tudoSelecionado = el.selectionStart === 0 && el.selectionEnd === el.value.length
    const noInicio = tudoSelecionado || (el.selectionStart === 0 && el.selectionEnd === 0)
    const noFim = tudoSelecionado || (el.selectionStart === el.value.length && el.selectionEnd === el.value.length)
    let foi = false
    if (e.key === 'ArrowDown' || e.key === 'Enter') {
      for (let i = indice + 1; i < visiveis.length && !foi; i++) foi = focar(i, campo)
      if (e.key === 'Enter') foi = true
    } else if (e.key === 'ArrowUp') {
      for (let i = indice - 1; i >= 0 && !foi; i--) foi = focar(i, campo)
    } else if (e.key === 'ArrowRight' && campo === 'margem' && noFim) {
      foi = focar(indice, 'preco')
    } else if (e.key === 'ArrowLeft' && campo === 'preco' && noInicio) {
      foi = focar(indice, 'margem')
    } else if (e.key === 'Escape' && edicoes[visiveis[indice].produtoId]) {
      const id = visiveis[indice].produtoId
      setEdicoes(({ [id]: _fora, ...resto }) => resto)
      foi = true
    }
    if (foi) e.preventDefault()
  }

  function aplicarEmMassa() {
    const margem = lerNumero(margemEmMassa)
    if (margem == null) return setAviso('Informe a margem (%) para aplicar nos produtos marcados.')
    const alvos = filtradas.filter((l) => marcados.has(l.produtoId))
    if (!alvos.length) return setAviso('Marque ao menos um produto da lista.')
    let feitos = 0
    const novas: Record<string, Edicao> = {}
    for (const l of alvos) {
      const preco = l.custo > 0 ? precoDaMargem(l.custo, l.encargos, margem, arredondamento) : null
      if (preco == null) continue
      novas[l.produtoId] = { preco: formatarNumero(preco), margem: formatarNumero(margemDoPreco(l.custo, l.encargos, preco)) }
      feitos++
    }
    setEdicoes((antes) => ({ ...antes, ...novas }))
    const fora = alvos.length - feitos
    setAviso(`Margem de ${formatarNumero(margem)}% aplicada em ${feitos} produto(s).${fora ? ` ${fora} ficaram de fora: sem custo, ou encargos mais margem passam de 100%.` : ''} Confira e clique em Gravar preços.`)
  }

  async function gravar() {
    if (!alteradas.length || gravando) return
    if (invalidas.length) return setErro(`Corrija o preço de ${invalidas[0].nome}: precisa ser um valor maior que zero.`)
    setGravando(true)
    setErro('')
    try {
      const itens = alteradas.map((l) => ({ produtoId: l.produtoId, precoVenda: precoDe(l) }))
      const { data } = await clienteHttp.post<{ gravados: number }>('/precificacao/gravar', { itens })
      setEdicoes({})
      setMarcados(new Set())
      await carregar()
      setAviso(`${data.gravados} preço(s) de venda gravado(s).`)
    } catch (e) {
      setErro(extrairMensagemApi(e, 'Não foi possível gravar os preços. Nada foi alterado.'))
    } finally {
      setGravando(false)
    }
  }

  const todosMarcados = visiveis.length > 0 && visiveis.every((l) => marcados.has(l.produtoId))
  const marcarTodos = (ligar: boolean) =>
    setMarcados((antes) => {
      const novo = new Set(antes)
      for (const l of filtradas) if (ligar) novo.add(l.produtoId)
      else novo.delete(l.produtoId)
      return novo
    })
  const marcadosNaLista = filtradas.filter((l) => marcados.has(l.produtoId)).length

  const botaoGravar = (nome: string) => (
    <BotaoPrimario type="button" name={nome} className="min-h-11" disabled={!podeGravar || gravando || !alteradas.length} onClick={() => void gravar()}>
      {gravando ? 'Gravando…' : `Gravar preços (${alteradas.length})`}
    </BotaoPrimario>
  )

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <TituloPagina caminho="Compras > Precificação">Precificação</TituloPagina>
        {botaoGravar('gravar-precos')}
      </div>

      {erro ? (
        <p role="alert" id="precificacao-erro" className="rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm text-destructive">
          {erro}
        </p>
      ) : null}
      {aviso ? (
        <p role="status" id="precificacao-aviso" className="rounded-md border border-border bg-muted/50 px-3 py-2 text-sm">
          {aviso}
        </p>
      ) : null}
      {dados && !dados.parametrizacaoCadastrada ? (
        <p role="alert" className="rounded-md border border-amber-500/60 bg-amber-50 px-3 py-2 text-sm dark:bg-amber-950/30">
          Os custos da venda ainda não foram cadastrados, então os encargos estão zerados ou incompletos.{' '}
          <Link href="/configuracoes?aba=vendas" className="font-medium underline">
            Abrir Configurações › Vendas
          </Link>
        </p>
      ) : null}
      {dados?.faltaAliquotaCbs ? (
        <p role="alert" id="precificacao-falta-cbs" className="rounded-md border border-amber-500/60 bg-amber-50 px-3 py-2 text-sm dark:bg-amber-950/30">
          A alíquota da CBS não está cadastrada: os preços estão sendo formados sem a CBS na venda e sem o crédito dela na compra.{' '}
          <Link href="/configuracoes?aba=vendas" className="font-medium underline">
            Abrir Configurações › Vendas
          </Link>
        </p>
      ) : null}
      {dados && !podeGravar ? (
        <p role="note" className="rounded-md border border-border bg-muted/50 px-3 py-2 text-sm">
          Seu acesso a esta tela é só de consulta: dá para simular margem e preço, mas não gravar.
        </p>
      ) : null}

      <CardPadrao>
        <div className="space-y-3">
          <div className="grid gap-3 md:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_minmax(0,1.3fr)]">
            <div className="space-y-1">
              <label htmlFor="precificacao-origem" className="text-sm font-medium">
                Mostrar
              </label>
              <select id="precificacao-origem" name="origem" className={cn(classeFiltro, 'w-full')} value={origem} onChange={(e) => setOrigem(e.target.value)}>
                <option value="todos">Todos os produtos</option>
                <option value="sem-preco">Sem preço de venda</option>
                <option value="abaixo">Margem abaixo do mínimo</option>
                <option value="custo-mudou">Custo mudou desde o último preço</option>
                {dados?.notas.length ? (
                  <optgroup label="Produtos de uma nota de entrada">
                    {dados.notas.map((n) => (
                      <option key={n.id} value={`nota:${n.id}`}>
                        NF {n.numeroNota} · {n.fornecedorNome} · {n.data}
                      </option>
                    ))}
                  </optgroup>
                ) : null}
              </select>
            </div>
            <div className="space-y-1">
              <label htmlFor="precificacao-fornecedor" className="text-sm font-medium">
                Fornecedor
              </label>
              <select id="precificacao-fornecedor" name="fornecedor" className={cn(classeFiltro, 'w-full')} value={fornecedor} onChange={(e) => setFornecedor(e.target.value)}>
                <option value="">Todos</option>
                {dados?.fornecedores.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.nome}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1">
              <label htmlFor="precificacao-busca" className="text-sm font-medium">
                Buscar
              </label>
              <input
                id="precificacao-busca"
                name="busca"
                type="search"
                className={cn(classeFiltro, 'w-full')}
                placeholder="Nome, código ou marca"
                value={busca}
                onChange={(e) => setBusca(e.target.value)}
              />
            </div>
          </div>

          <fieldset className="flex flex-wrap items-end gap-3 rounded-md border border-border bg-muted/40 p-3" disabled={!dados}>
            <legend className="px-1 text-sm font-medium">Nos produtos marcados ({marcadosNaLista})</legend>
            <div className="space-y-1">
              <label htmlFor="precificacao-margem-massa" className="text-sm">
                Margem (%)
              </label>
              <input
                id="precificacao-margem-massa"
                name="margem-em-massa"
                inputMode="decimal"
                className={cn(classeFiltro, 'w-28 text-right')}
                value={margemEmMassa}
                onChange={(e) => setMargemEmMassa(e.target.value.replace(/[^\d.,-]/g, ''))}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') aplicarEmMassa()
                }}
              />
            </div>
            <div className="space-y-1">
              <label htmlFor="precificacao-arredondamento" className="text-sm">
                Arredondar o preço
              </label>
              <select
                id="precificacao-arredondamento"
                name="arredondamento"
                className={cn(classeFiltro, 'w-48')}
                value={arredondamento}
                onChange={(e) => setArredondamento(e.target.value as Arredondamento)}
              >
                {ARREDONDAMENTOS.map((a) => (
                  <option key={a.valor} value={a.valor}>
                    {a.rotulo}
                  </option>
                ))}
              </select>
            </div>
            <Button type="button" variant="outline" name="aplicar-margem" className="min-h-10" onClick={aplicarEmMassa}>
              Aplicar a margem
            </Button>
            <p className="basis-full text-xs text-muted-foreground">
              Na grade: digite a margem ou o preço, um calcula o outro. Setas para cima e para baixo (ou Enter) trocam de produto; setas para os
              lados trocam entre margem e preço; Esc desfaz a linha. O arredondamento também vale para a margem digitada na grade.
            </p>
          </fieldset>
        </div>
      </CardPadrao>

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_320px]">
        <CardPadrao>
          {!dados && !erro ? (
            <p role="status" className="py-6 text-center text-sm text-muted-foreground">
              Carregando produtos…
            </p>
          ) : null}
          {dados ? (
            <>
              <p className="mb-2 text-sm text-muted-foreground" id="precificacao-contagem" role="status">
                {filtradas.length} produto(s){filtradas.length > visiveis.length ? `, mostrando ${visiveis.length}` : ''}. Valores em R$ por unidade de estoque.
              </p>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[680px] border-collapse text-sm" aria-label="Precificação dos produtos">
                  <thead>
                    <tr className="border-b border-border text-muted-foreground">
                      <th className="w-9 px-1 py-2">
                        <input
                          type="checkbox"
                          id="precificacao-marcar-todos"
                          name="marcar-todos"
                          className="size-4"
                          checked={todosMarcados}
                          onChange={(e) => marcarTodos(e.target.checked)}
                          aria-label="Marcar todos os produtos da lista"
                        />
                      </th>
                      <th className="px-2 py-2 text-left font-medium">Produto</th>
                      <th className="w-20 px-2 py-2 text-right font-medium">Custo</th>
                      <th className="w-[72px] px-2 py-2 text-right font-medium">Encargos</th>
                      <th className="w-[88px] whitespace-nowrap px-2 py-2 text-right font-medium">Preço atual</th>
                      <th className="w-[84px] px-2 py-2 text-right font-medium">Margem %</th>
                      <th className="w-24 px-2 py-2 text-right font-medium">Preço novo</th>
                      <th className="w-[72px] px-2 py-2 text-right font-medium">Variação</th>
                    </tr>
                  </thead>
                  <tbody ref={gradeRef}>
                    {visiveis.map((l, i) => {
                      const e = edicoes[l.produtoId]
                      const preco = precoDe(l)
                      const margem = margemDe(l)
                      const alterada = mudou(l)
                      const variacao = alterada && l.precoAtual && preco ? (preco / l.precoAtual - 1) * 100 : null
                      const baixa = abaixoDoMinimo(margem)
                      const negativa = margem != null && margem < 0
                      const precoInvalido = !!e && e.preco.trim() !== '' && !((preco ?? 0) > 0)
                      const semCusto = !(l.custo > 0)
                      return (
                        <tr
                          key={l.produtoId}
                          data-produto={l.sku || l.produtoId}
                          data-alterado={alterada ? 'sim' : 'nao'}
                          className={cn('border-b border-border/60', linhaAtual?.produtoId === l.produtoId && 'bg-primary/5', alterada && 'font-medium')}
                          onClick={() => setAtual(l.produtoId)}
                        >
                          <td className="px-1 py-1 text-center">
                            <input
                              type="checkbox"
                              className="size-4"
                              name={`marcar-${l.sku || l.produtoId}`}
                              aria-label={`Marcar ${l.nome}`}
                              checked={marcados.has(l.produtoId)}
                              onChange={(ev) =>
                                setMarcados((antes) => {
                                  const novo = new Set(antes)
                                  if (ev.target.checked) novo.add(l.produtoId)
                                  else novo.delete(l.produtoId)
                                  return novo
                                })
                              }
                            />
                          </td>
                          <td className="max-w-0 px-2 py-1">
                            <div className="truncate" title={l.nome}>
                              {l.nome}
                            </div>
                            <div className="truncate text-xs font-normal text-muted-foreground">
                              {l.sku}
                              {l.marca ? ` · ${l.marca}` : ''}
                              {semCusto ? ' · sem custo' : l.origemCusto === 'cadastro' ? ' · custo do cadastro' : ''}
                              {l.custoMudou ? ' · custo mudou' : ''}
                              {l.detalhe?.stSemMva ? ' · ST sem MVA' : ''}
                              {baixa && !negativa ? ' · margem abaixo do mínimo' : ''}
                              {negativa ? ' · margem negativa' : ''}
                            </div>
                          </td>
                          <td className="px-2 py-1 text-right tabular-nums">{semCusto ? '—' : formatarNumero(l.custo)}</td>
                          <td className="px-2 py-1 text-right tabular-nums">{formatarNumero(l.encargos.total)}%</td>
                          <td className="px-2 py-1 text-right tabular-nums">{l.precoAtual ? formatarNumero(l.precoAtual) : <span className="whitespace-nowrap text-amber-700 dark:text-amber-400">sem preço</span>}</td>
                          <td className="px-1 py-1">
                            <label htmlFor={`margem-${l.produtoId}`} className="sr-only">
                              Margem % de {l.nome}
                            </label>
                            <input
                              id={`margem-${l.produtoId}`}
                              name={`margem-${l.sku || l.produtoId}`}
                              data-linha={i}
                              data-campo="margem"
                              inputMode="decimal"
                              autoComplete="off"
                              disabled={semCusto}
                              className={cn(classeCampo, (baixa || negativa) && 'border-destructive text-destructive')}
                              value={e ? e.margem : margem == null ? '' : formatarNumero(margem)}
                              onFocus={(ev) => {
                                setAtual(l.produtoId)
                                ev.currentTarget.select()
                              }}
                              onChange={(ev) => digitar(l, 'margem', ev.target.value)}
                              onBlur={() => acertar(l)}
                              onKeyDown={(ev) => teclar(ev, i, 'margem')}
                            />
                          </td>
                          <td className="px-1 py-1">
                            <label htmlFor={`preco-${l.produtoId}`} className="sr-only">
                              Preço novo de {l.nome}
                            </label>
                            <input
                              id={`preco-${l.produtoId}`}
                              name={`preco-${l.sku || l.produtoId}`}
                              data-linha={i}
                              data-campo="preco"
                              inputMode="decimal"
                              autoComplete="off"
                              aria-invalid={precoInvalido}
                              className={cn(classeCampo, precoInvalido && 'border-destructive')}
                              value={e ? e.preco : l.precoAtual ? formatarNumero(l.precoAtual) : ''}
                              onFocus={(ev) => {
                                setAtual(l.produtoId)
                                ev.currentTarget.select()
                              }}
                              onChange={(ev) => digitar(l, 'preco', ev.target.value)}
                              onBlur={() => acertar(l)}
                              onKeyDown={(ev) => teclar(ev, i, 'preco')}
                            />
                          </td>
                          <td className={cn('px-2 py-1 text-right tabular-nums', variacao == null ? 'text-muted-foreground' : variacao < 0 ? 'text-destructive' : 'text-emerald-700 dark:text-emerald-400')}>
                            {precoInvalido ? 'inválido' : !alterada ? '—' : variacao == null ? 'novo' : `${variacao > 0 ? '+' : '−'}${formatarNumero(Math.abs(variacao), 1)}%`}
                          </td>
                        </tr>
                      )
                    })}
                    {!visiveis.length ? (
                      <tr>
                        <td colSpan={8} className="px-4 py-8 text-center text-muted-foreground">
                          Nenhum produto com estes filtros.
                        </td>
                      </tr>
                    ) : null}
                  </tbody>
                </table>
              </div>
              <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
                {filtradas.length > visiveis.length ? (
                  <Button type="button" variant="outline" name="mostrar-mais" className="min-h-10" onClick={() => setLimite((n) => n + POR_PAGINA)}>
                    Mostrar mais {Math.min(POR_PAGINA, filtradas.length - visiveis.length)}
                  </Button>
                ) : (
                  <span />
                )}
                <div className="flex flex-wrap items-center gap-2">
                  {alteradas.length ? (
                    <Button
                      type="button"
                      variant="outline"
                      name="desfazer-tudo"
                      className="min-h-11"
                      disabled={gravando}
                      onClick={() => {
                        setEdicoes({})
                        setAviso('Alterações desfeitas. Nada foi gravado.')
                      }}
                    >
                      Desfazer tudo
                    </Button>
                  ) : null}
                  {botaoGravar('gravar-precos-rodape')}
                </div>
              </div>
            </>
          ) : null}
        </CardPadrao>

        <div className="xl:sticky xl:top-20 xl:self-start">
          <CardPadrao titulo="Custo e preço do produto">
            {linhaAtual ? (
              <Detalhe linha={linhaAtual} preco={(() => { const p = precoDe(linhaAtual); return p && p > 0 ? p : null })()} margem={margemDe(linhaAtual)} />
            ) : (
              <p className="text-sm text-muted-foreground">Clique em um produto para ver o custo aberto.</p>
            )}
          </CardPadrao>
        </div>
      </div>
    </div>
  )
}

export default function PaginaPrecificacao() {
  return (
    <ProtegerRota chaveDaPagina="precificacao">
      <Precificacao />
    </ProtegerRota>
  )
}
