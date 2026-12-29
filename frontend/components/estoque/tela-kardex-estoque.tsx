'use client'

/**
 * Logística › Estoque e endereços › Histórico: o que entrou e saiu do estoque de um produto.
 * Os movimentos são sempre do estoque físico; em Disponível e Fiscal a tela mostra a conta de agora.
 */
import Link from 'next/link'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import { useSessaoDoUsuario } from '@/components/compartilhado/sessao-do-usuario'
import { BuscaProdutoEstoque, type ProdutoBuscaEstoque } from '@/components/estoque/busca-produto-estoque'
import { ModalAjusteInventario } from '@/components/estoque/modal-ajuste-inventario'
import { documentoDoMovimento, MovimentosDoHistorico } from '@/components/estoque/movimentos-do-historico'
import { AvisoDaTela, EscolhaEmBotoes, type AvisoTela } from '@/components/estoque/pecas-estoque'
import { baixarCsv } from '@/components/relatorios/comum'
import { Button } from '@/components/ui/button'
import { classesCampo } from '@/components/ui/classes-campo'
import { TituloPagina } from '@/components/ui/titulo-pagina'
import { usePermissao } from '@/hooks/use-permissao'
import { diaIso, formatarDataHoraKardex, formatarMoedaKardex, tipoEstoqueVisaoValido, type RespostaKardex, type TipoEstoqueVisao } from '@/lib/estoque'
import { extrairMensagemApi } from '@/lib/extrair-mensagem-api'
import { filtrarAbasPagina } from '@/lib/filtrar-abas-pagina'
import { formatarQtd } from '@/lib/missoes-separacao'
import { clienteHttp } from '@/services/api'
import { cn } from '@/lib/utils'

const TIPOS: { valor: TipoEstoqueVisao; rotulo: string }[] = [
  { valor: 'fisico', rotulo: 'Físico' },
  { valor: 'disponivel', rotulo: 'Disponível' },
  { valor: 'fiscal', rotulo: 'Fiscal' },
]
type Periodo = 'hoje' | '7' | '30' | 'datas'
const PERIODOS: { valor: Periodo; rotulo: string }[] = [
  { valor: 'hoje', rotulo: 'Hoje' },
  { valor: '7', rotulo: '7 dias' },
  { valor: '30', rotulo: '30 dias' },
  { valor: 'datas', rotulo: 'Escolher datas' },
]
const EXPLICACAO: Record<TipoEstoqueVisao, string> = {
  fisico: 'Físico é o que está no depósito.',
  disponivel: 'Disponível é o físico menos o que já foi prometido a pedidos e o que está bloqueado. Embaixo, os movimentos do estoque físico.',
  fiscal: 'Fiscal é o que as notas mostram. Hoje o sistema usa o mesmo número do físico. Embaixo, os movimentos do estoque físico.',
}
const diaMes = (iso: string) => iso.split('-').slice(1).reverse().join('/')

export function TelaKardexEstoque() {
  const parametros = useSearchParams()
  const { perfil } = useSessaoDoUsuario()
  const podeAjustar = usePermissao('estoque:edit')
  const temTela = (chave: string) => !!perfil && (perfil.ehAdmin || perfil.paginasPermitidas.some((p) => p.chave === chave))
  const tipos = useMemo(() => {
    const permitidas = filtrarAbasPagina(perfil, 'estoque', TIPOS.map((t) => ({ id: t.valor, rotulo: t.rotulo })))
    return TIPOS.filter((t) => permitidas.some((p) => p.id === t.valor))
  }, [perfil])

  const tipoPedido = parametros.get('tipoEstoque')
  const produtoPedido = parametros.get('produtoId')?.trim() ?? ''
  const [tipoEscolhido, setTipoEscolhido] = useState<TipoEstoqueVisao>(tipoEstoqueVisaoValido(tipoPedido) ? tipoPedido : 'fisico')
  const tipo = tipos.some((t) => t.valor === tipoEscolhido) ? tipoEscolhido : tipos[0]?.valor ?? 'fisico'
  const [produto, setProduto] = useState<ProdutoBuscaEstoque | null>(null)
  const [periodo, setPeriodo] = useState<Periodo>('7')
  const [datas, setDatas] = useState({ de: diaIso(30), ate: diaIso() })
  const [dados, setDados] = useState<RespostaKardex | null>(null)
  const [erro, setErro] = useState('')
  const [aviso, setAviso] = useState<AvisoTela>(null)
  const [ajustando, setAjustando] = useState(false)
  const [versao, setVersao] = useState(0)

  const { de, ate } = periodo === 'datas' ? datas : { de: diaIso(periodo === 'hoje' ? 0 : Number(periodo)), ate: diaIso() }

  // Quem chega por "Ver histórico" já vem com o produto.
  useEffect(() => {
    if (!produtoPedido) return
    let valida = true
    clienteHttp
      .get<{ produto: ProdutoBuscaEstoque }>(`/estoque/${encodeURIComponent(produtoPedido)}/saldos`)
      .then(({ data }) => valida && setProduto(data.produto))
      .catch((falha) => valida && setErro(extrairMensagemApi(falha, 'Não foi possível abrir o produto.')))
    return () => {
      valida = false
    }
  }, [produtoPedido])

  const produtoId = produto?.id
  useEffect(() => {
    setDados(null)
    setErro('')
    if (!produtoId) return
    let valida = true
    clienteHttp
      .get<RespostaKardex>('/estoque/kardex', { params: { produtoId, de, ate, tipoEstoque: tipo } })
      .then(({ data }) => valida && setDados(data))
      .catch((falha) => valida && setErro(extrairMensagemApi(falha, 'Não foi possível carregar o histórico.')))
    return () => {
      valida = false
    }
  }, [produtoId, de, ate, tipo, versao])

  const aoSelecionar = useCallback((p: ProdutoBuscaEstoque | null) => {
    setProduto(p)
    setAviso(null)
  }, [])

  const linhas = useMemo(() => [...(dados?.linhas ?? [])].reverse(), [dados])
  const ateHoje = ate >= diaIso()
  const s = dados?.saldos
  const quadros: { rotulo: string; valor: string; cor?: string }[] = !dados || !s
    ? []
    : tipo === 'fisico'
      ? [
          { rotulo: `Tinha em ${diaMes(de)}`, valor: formatarQtd(dados.saldoInicial) },
          { rotulo: 'Entrou', valor: `${dados.totais.entrada ? '+' : ''}${formatarQtd(dados.totais.entrada)}`, cor: 'text-emerald-700 dark:text-emerald-400' },
          { rotulo: 'Saiu', valor: `${dados.totais.saida ? '−' : ''}${formatarQtd(dados.totais.saida)}`, cor: 'text-red-700 dark:text-red-400' },
          { rotulo: ateHoje ? 'Tem agora' : `Ficou em ${diaMes(ate)}`, valor: formatarQtd(ateHoje ? s.qtdFisica : dados.saldoFinal) },
        ]
      : tipo === 'disponivel'
        ? [
            { rotulo: 'No depósito agora', valor: formatarQtd(s.qtdFisica) },
            { rotulo: 'Prometido a pedidos', valor: formatarQtd(s.qtdReservada) },
            { rotulo: 'Bloqueado', valor: formatarQtd(s.qtdBloqueada) },
            { rotulo: 'Livre para vender', valor: formatarQtd(s.qtdDisponivel) },
          ]
        : [{ rotulo: 'Fiscal agora', valor: formatarQtd(s.qtdFiscal) }]

  function baixar() {
    if (!dados) return
    baixarCsv(`historico-${(dados.produto.sku || dados.produto.nomeVenda).replace(/[^\p{L}\p{N}-]+/gu, '-')}-${de}-a-${ate}.csv`, [
      ['Quando', 'O que aconteceu', 'Documento', 'Quem', 'Cliente ou fornecedor', 'Motivo', 'Entrou', 'Saiu', 'Ficou'],
      ...linhas.map((l) => [formatarDataHoraKardex(l.data), l.movimento, documentoDoMovimento(l), l.usuarioNome ?? '', l.parceiroNome ?? '', l.motivo ?? l.observacao ?? '', l.qtdEntrada ?? '', l.qtdSaida ?? '', l.saldo]),
    ])
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <TituloPagina>Histórico do estoque</TituloPagina>
        <div className="flex flex-wrap gap-2">
          {podeAjustar ? (
            <Button type="button" name="ajuste-de-inventario" variant="outline" className="h-11" disabled={!dados} onClick={() => setAjustando(true)}>
              Ajuste de inventário
            </Button>
          ) : null}
          <Button type="button" name="baixar-planilha" variant="outline" className="h-11" disabled={!linhas.length} onClick={baixar}>
            Baixar planilha
          </Button>
        </div>
      </div>

      <div className="grid items-start gap-x-6 gap-y-4 xl:grid-cols-[minmax(16rem,1fr)_auto_auto]">
        <BuscaProdutoEstoque valor={produto} aoSelecionar={aoSelecionar} />
        <EscolhaEmBotoes nome="periodo" rotulo="Período" mostrarRotulo opcoes={PERIODOS} valor={periodo} aoMudar={setPeriodo} />
        {tipos.length > 1 ? <EscolhaEmBotoes nome="tipo-estoque" rotulo="Estoque" mostrarRotulo opcoes={tipos} valor={tipo} aoMudar={setTipoEscolhido} /> : null}
      </div>
      {periodo === 'datas' ? (
        <div className="grid max-w-md grid-cols-2 gap-3">
          <div className="space-y-1.5">
            <label htmlFor="historico-de" className="text-sm font-medium">
              De
            </label>
            <input id="historico-de" name="historico-de" type="date" className={cn(classesCampo, 'h-11')} max={datas.ate} value={datas.de} onChange={(e) => e.target.value && setDatas({ ...datas, de: e.target.value })} />
          </div>
          <div className="space-y-1.5">
            <label htmlFor="historico-ate" className="text-sm font-medium">
              Até
            </label>
            <input id="historico-ate" name="historico-ate" type="date" className={cn(classesCampo, 'h-11')} min={datas.de} value={datas.ate} onChange={(e) => e.target.value && setDatas({ ...datas, ate: e.target.value })} />
          </div>
        </div>
      ) : null}

      <AvisoDaTela aviso={erro ? { tipo: 'erro', texto: erro } : aviso} />
      {!produto && !erro ? <p className="rounded-lg border border-border bg-card px-4 py-6 text-sm">{produtoPedido ? 'Abrindo o produto…' : 'Escolha um produto para ver o que entrou e saiu do estoque dele.'}</p> : null}
      {produto && !dados && !erro ? <p className="text-sm text-muted-foreground">Carregando o histórico…</p> : null}

      {dados && s ? (
        <>
          <p className="text-sm text-muted-foreground">{EXPLICACAO[tipo]}</p>
          <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-border bg-border lg:grid-flow-col lg:grid-cols-none lg:auto-cols-fr">
            {quadros.map((q) => (
              <div key={q.rotulo} className="bg-card px-5 py-3">
                <dt className="text-sm text-muted-foreground">{q.rotulo}</dt>
                <dd className={cn('text-2xl font-semibold tabular-nums', q.cor)}>
                  {q.valor} <span className="text-sm font-normal text-muted-foreground">{dados.produto.unidade}</span>
                </dd>
              </div>
            ))}
          </dl>
          {s.qtdBloqueada > 0 && tipo !== 'fiscal' ? (
            <p role="status" className="rounded-md bg-amber-500/20 px-3 py-2 text-sm text-amber-950 dark:text-amber-100">
              {formatarQtd(s.qtdBloqueada)} {dados.produto.unidade} não podem ser vendidos agora: estão na avaria ou em endereço bloqueado.
            </p>
          ) : null}
          <MovimentosDoHistorico key={`${produtoId}|${de}|${ate}`} linhas={linhas} />
          <DadosDoProduto dados={dados} veSaldos={temTela('saldos-endereco')} veCadastro={temTela('produtos')} />
        </>
      ) : null}

      {produto && dados ? (
        <ModalAjusteInventario
          aberto={ajustando}
          produtoId={produto.id}
          produtoRotulo={produto.nomeVenda}
          fisicoAtual={dados.saldos.qtdFisica}
          precoCustoAtual={dados.produto.precoCusto}
          fornecedores={dados.fornecedores}
          aoFechar={() => setAjustando(false)}
          aoSalvar={(texto) => {
            setAviso({ tipo: 'ok', texto: texto ?? 'Ajuste de inventário gravado.' })
            setVersao((v) => v + 1)
          }}
        />
      ) : null}
    </div>
  )
}

/** Resumo por tipo de movimento e dados do cadastro: ficam fechados, para quem precisa conferir. */
function DadosDoProduto({ dados, veSaldos, veCadastro }: { dados: RespostaKardex; veSaldos: boolean; veCadastro: boolean }) {
  const p = dados.produto
  const id = encodeURIComponent(p.id)
  const marcas = [!p.ativo && 'Inativo', !p.controlaEstoque && 'Não controla estoque', p.bloqueadoVenda && 'Bloqueado para venda', p.permiteEstoqueNegativo && 'Permite estoque negativo'].filter(Boolean)
  const campos: [string, string | null][] = [
    ['Código (SKU)', p.sku],
    ['Código de barras', p.codigoBarras],
    ['Marca', p.marca],
    ['Unidade', p.unidade],
    ['Múltiplo de venda', formatarQtd(p.multiploVenda)],
    ['Nome na compra', p.nomeCompra],
    ['NCM', p.ncm],
    ['Origem fiscal', p.codigoOrigem],
    ...(p.precoCusto == null ? [] : [['Custo atual', formatarMoedaKardex(p.precoCusto)] as [string, string]]),
  ]
  return (
    <details className="rounded-lg border border-border bg-card px-4 py-1 text-sm">
      <summary className="cursor-pointer py-3 font-semibold">Resumo por tipo e dados do produto</summary>
      <div className="space-y-4 pb-3">
        {marcas.length ? <p className="font-medium">{marcas.join(', ')}.</p> : null}
        {dados.resumoPorTipo.length ? (
          <table className="w-full max-w-xl">
            <caption className="pb-1 text-left font-semibold">No período, por tipo de movimento</caption>
            <thead>
              <tr className="border-b border-border text-left text-muted-foreground">
                <th className="py-2 font-medium">Tipo</th>
                <th className="py-2 text-right font-medium">Entrou</th>
                <th className="py-2 text-right font-medium">Saiu</th>
                <th className="py-2 text-right font-medium">Diferença</th>
              </tr>
            </thead>
            <tbody>
              {dados.resumoPorTipo.map((r) => (
                <tr key={r.tipoMovimento} className="border-b border-border last:border-0">
                  <td className="py-2">{r.tipoRotulo}</td>
                  <td className="py-2 text-right tabular-nums">{formatarQtd(r.entradas)}</td>
                  <td className="py-2 text-right tabular-nums">{formatarQtd(r.saidas)}</td>
                  <td className="py-2 text-right tabular-nums">{formatarQtd(r.saldo)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : null}
        <dl className="grid gap-3 sm:grid-cols-3">
          {campos.map(([rotulo, valor]) => (
            <div key={rotulo}>
              <dt className="text-muted-foreground">{rotulo}</dt>
              <dd className="break-words">{valor?.trim() || 'não informado'}</dd>
            </div>
          ))}
        </dl>
        <div className="flex flex-wrap gap-2">
          {veSaldos ? (
            <Button asChild variant="outline" className="h-11">
              <Link href={`/saldos-endereco?produtoId=${id}`}>Ver onde está</Link>
            </Button>
          ) : null}
          {veCadastro ? (
            <Button asChild variant="outline" className="h-11">
              <Link href={`/produtos?id=${id}&aba=logistica`}>Abrir cadastro</Link>
            </Button>
          ) : null}
        </div>
      </div>
    </details>
  )
}
