'use client'

/**
 * Relatórios › Vendas — pedidos de venda do período: faturamento, descontos, devoluções,
 * margem, ticket médio, e as vendas por dia, vendedor, produto, cliente e condição de
 * pagamento, mais a lista de pedidos. O vendedor vê só as próprias vendas.
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { ProtegerRota } from '@/components/compartilhado/proteger-rota'
import { Abas } from '@/components/ui/abas'
import { CardPadrao } from '@/components/ui/card-padrao'
import { TituloPagina } from '@/components/ui/titulo-pagina'
import { Aviso, mensagemDeErroApi } from '@/components/pessoas/comum'
import { BotaoCsv, Indicador, Periodo, hojeIso, inicioDoMes, moeda } from '@/components/relatorios/comum'
import { clienteHttp } from '@/services/api'

type Relatorio = {
  periodo: { inicio: string; fim: string }
  somenteProprias: boolean
  totais: {
    pedidos: number
    itensVendidos: number
    faturamento: number
    descontos: number
    devolucoes: number
    liquido: number
    custo: number
    margem: number
    margemPercentual: number
    ticketMedio: number
  }
  porDia: { data: string; pedidos: number; valor: number }[]
  porVendedor: { vendedorId: string; nome: string; pedidos: number; valor: number; devolucoes: number; ticketMedio: number }[]
  porProduto: { codigo: string; descricao: string; quantidade: number; valor: number; custo: number; margem: number; margemPercentual: number }[]
  porCliente: { nome: string; pedidos: number; valor: number }[]
  porPagamento: { forma: string; pedidos: number; valor: number }[]
  recebidoPeloVendedor?: { recebidoPor: string; forma: string; pedidos: number; valor: number }[]
  pedidos: { id: string; numero: string; data: string; cliente: string; vendedor: string; pagamento: string; itens: number; valor: number }[]
}

type Aba = 'dia' | 'vendedor' | 'produto' | 'cliente' | 'pagamento' | 'recebidoVendedor' | 'pedidos'

const dataBr = (iso: string) => iso.split('-').reverse().join('/')
const numeroBr = (v: number) => v.toLocaleString('pt-BR', { maximumFractionDigits: 2 })
const pct = (v: number) => `${v.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%`

/** Tabela simples: cabeçalhos e linhas já formatadas; números alinhados à direita. */
function Tabela({ titulo, cabecalhos, direita, linhas }: { titulo: string; cabecalhos: string[]; direita: number[]; linhas: (string | number)[][] }) {
  if (!linhas.length) return <p className="text-sm text-muted-foreground">Nenhuma venda no período.</p>
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[640px] text-sm">
        <caption className="sr-only">{titulo}</caption>
        <thead>
          <tr className="border-b border-border text-left text-muted-foreground">
            {cabecalhos.map((c, i) => (
              <th key={c} scope="col" className={`px-2 py-2 font-medium ${direita.includes(i) ? 'text-right' : ''}`}>
                {c}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {linhas.map((l, i) => (
            <tr key={i} className="border-b border-border/60 last:border-0">
              {l.map((v, j) => (
                <td key={j} className={`px-2 py-2 ${direita.includes(j) ? 'text-right tabular-nums' : ''} ${j === 0 ? 'font-medium' : ''}`}>
                  {v}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

/** Vendas por dia em barras horizontais (o valor fica escrito ao lado de cada barra). */
function BarrasPorDia({ dias }: { dias: Relatorio['porDia'] }) {
  if (!dias.length) return <p className="text-sm text-muted-foreground">Nenhuma venda no período.</p>
  const maior = Math.max(...dias.map((d) => d.valor), 1)
  return (
    <ul className="space-y-1.5" aria-label="Vendas por dia">
      {dias.map((d) => (
        <li key={d.data} className="grid grid-cols-[5.5rem_1fr_auto] items-center gap-3 text-sm max-sm:grid-cols-[1fr_auto] max-sm:gap-y-1">
          <span className="tabular-nums text-muted-foreground">{dataBr(d.data)}</span>
          <span className="h-5 rounded-sm bg-muted max-sm:order-last max-sm:col-span-2 max-sm:h-2.5" aria-hidden="true">
            <span className="block h-full rounded-sm bg-primary/80" style={{ width: `${Math.max(2, (d.valor / maior) * 100)}%` }} />
          </span>
          <span className="whitespace-nowrap tabular-nums">
            {moeda(d.valor)} <span className="text-xs text-muted-foreground">· {d.pedidos} pedido{d.pedidos > 1 ? 's' : ''}</span>
          </span>
        </li>
      ))}
    </ul>
  )
}

function Conteudo() {
  const [inicio, setInicio] = useState(inicioDoMes())
  const [fim, setFim] = useState(hojeIso())
  const [dados, setDados] = useState<Relatorio | null>(null)
  const [erro, setErro] = useState('')
  const [aba, setAba] = useState<Aba>('dia')

  const carregar = useCallback(async () => {
    setErro('')
    try {
      const { data } = await clienteHttp.get<Relatorio>('/relatorios/vendas', { params: { inicio, fim } })
      setDados(data)
    } catch (e) {
      setErro(mensagemDeErroApi(e, 'Não foi possível montar o relatório de vendas.'))
    }
  }, [inicio, fim])

  useEffect(() => {
    void carregar()
  }, [carregar])

  // Linhas de cada aba (servem para a tela e para o CSV).
  const secoes = useMemo(() => {
    if (!dados) return null
    return {
      dia: {
        titulo: 'Vendas por dia',
        cabecalhos: ['Data', 'Pedidos', 'Valor'],
        direita: [1, 2],
        linhas: dados.porDia.map((d) => [dataBr(d.data), d.pedidos, moeda(d.valor)]),
        csv: dados.porDia.map((d) => [d.data, d.pedidos, d.valor]),
      },
      vendedor: {
        titulo: 'Vendas por vendedor',
        cabecalhos: ['Vendedor', 'Pedidos', 'Vendas', 'Ticket médio', 'Devoluções'],
        direita: [1, 2, 3, 4],
        linhas: dados.porVendedor.map((v) => [v.nome, v.pedidos, moeda(v.valor), moeda(v.ticketMedio), moeda(v.devolucoes)]),
        csv: dados.porVendedor.map((v) => [v.nome, v.pedidos, v.valor, v.ticketMedio, v.devolucoes]),
      },
      produto: {
        titulo: 'Vendas por produto',
        cabecalhos: ['Código', 'Produto', 'Quantidade', 'Vendas', 'Custo', 'Margem', 'Margem %'],
        direita: [2, 3, 4, 5, 6],
        linhas: dados.porProduto.map((p) => [p.codigo, p.descricao, numeroBr(p.quantidade), moeda(p.valor), moeda(p.custo), moeda(p.margem), pct(p.margemPercentual)]),
        csv: dados.porProduto.map((p) => [p.codigo, p.descricao, p.quantidade, p.valor, p.custo, p.margem, p.margemPercentual]),
      },
      cliente: {
        titulo: 'Vendas por cliente',
        cabecalhos: ['Cliente', 'Pedidos', 'Vendas'],
        direita: [1, 2],
        linhas: dados.porCliente.map((c) => [c.nome, c.pedidos, moeda(c.valor)]),
        csv: dados.porCliente.map((c) => [c.nome, c.pedidos, c.valor]),
      },
      pagamento: {
        titulo: 'Vendas por condição de pagamento',
        cabecalhos: ['Condição de pagamento', 'Pedidos', 'Vendas', '% das vendas'],
        direita: [1, 2, 3],
        linhas: dados.porPagamento.map((x) => [x.forma, x.pedidos, moeda(x.valor), pct(dados.totais.faturamento ? (x.valor / dados.totais.faturamento) * 100 : 0)]),
        csv: dados.porPagamento.map((x) => [x.forma, x.pedidos, x.valor]),
      },
      recebidoVendedor: {
        titulo: 'Recebido pelo vendedor (Pix e cartão no orçamento)',
        cabecalhos: ['Quem recebeu', 'Forma', 'Pedidos', 'Valor recebido'],
        direita: [2, 3],
        linhas: (dados.recebidoPeloVendedor ?? []).map((x) => [x.recebidoPor, x.forma, x.pedidos, moeda(x.valor)]),
        csv: (dados.recebidoPeloVendedor ?? []).map((x) => [x.recebidoPor, x.forma, x.pedidos, x.valor]),
      },
      pedidos: {
        titulo: 'Pedidos do período',
        cabecalhos: ['Pedido', 'Data', 'Cliente', 'Vendedor', 'Pagamento', 'Itens', 'Valor'],
        direita: [5, 6],
        linhas: dados.pedidos.map((x) => [x.numero, dataBr(x.data), x.cliente, x.vendedor, x.pagamento, numeroBr(x.itens), moeda(x.valor)]),
        csv: dados.pedidos.map((x) => [x.numero, x.data, x.cliente, x.vendedor, x.pagamento, x.itens, x.valor]),
      },
    } satisfies Record<Aba, { titulo: string; cabecalhos: string[]; direita: number[]; linhas: (string | number)[][]; csv: (string | number)[][] }>
  }, [dados])

  const atual = secoes?.[aba]

  return (
    <div className="min-w-0 space-y-6">
      <TituloPagina caminho="Relatórios > Vendas">Relatório de vendas</TituloPagina>
      <CardPadrao titulo="Período" descricao="Pedidos de venda pela data do pedido, sem os cancelados. Valores dos produtos, sem frete.">
        <Periodo inicio={inicio} fim={fim} aoMudarInicio={setInicio} aoMudarFim={setFim} />
        {dados?.somenteProprias && <p className="mt-3 text-xs text-muted-foreground">Você está vendo só as suas vendas.</p>}
      </CardPadrao>

      {erro && <Aviso tipo="erro">{erro}</Aviso>}
      {dados && secoes && atual && (
        <>
          <section aria-label="Totais do período" className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <Indicador rotulo="Faturamento" valor={moeda(dados.totais.faturamento)} detalhe={`${dados.totais.pedidos} pedido${dados.totais.pedidos === 1 ? '' : 's'}`} />
            <Indicador rotulo="Ticket médio" valor={moeda(dados.totais.ticketMedio)} detalhe={`${numeroBr(dados.totais.itensVendidos)} itens vendidos`} />
            <Indicador rotulo="Devoluções" valor={moeda(dados.totais.devolucoes)} detalhe={`Líquido: ${moeda(dados.totais.liquido)}`} tom={dados.totais.devolucoes ? 'alerta' : undefined} />
            <Indicador
              rotulo="Margem bruta (estimada)"
              valor={moeda(dados.totais.margem)}
              detalhe={`${pct(dados.totais.margemPercentual)} · descontos dados: ${moeda(dados.totais.descontos)}`}
              tom={dados.totais.margem < 0 ? 'ruim' : 'bom'}
            />
          </section>

          <CardPadrao
            titulo={atual.titulo}
            acoes={<BotaoCsv nome={`vendas_${aba}_${inicio}_${fim}.csv`} linhas={[atual.cabecalhos, ...atual.csv]} />}
          >
            <div className="space-y-4">
              <Abas
                abaAtiva={aba}
                aoMudar={(id) => setAba(id as Aba)}
                abas={[
                  { id: 'dia', rotulo: 'Por dia' },
                  { id: 'vendedor', rotulo: 'Por vendedor', contador: dados.porVendedor.length },
                  { id: 'produto', rotulo: 'Por produto', contador: dados.porProduto.length },
                  { id: 'cliente', rotulo: 'Por cliente', contador: dados.porCliente.length },
                  { id: 'pagamento', rotulo: 'Por pagamento' },
                  { id: 'recebidoVendedor', rotulo: 'Recebido pelo vendedor', contador: dados.recebidoPeloVendedor?.length ?? 0 },
                  { id: 'pedidos', rotulo: 'Pedidos', contador: dados.pedidos.length },
                ]}
              />
              {aba === 'dia' ? (
                <>
                  <BarrasPorDia dias={dados.porDia} />
                  <details>
                    <summary className="cursor-pointer text-xs text-muted-foreground">Ver em tabela</summary>
                    <div className="pt-2">
                      <Tabela titulo={atual.titulo} cabecalhos={atual.cabecalhos} direita={atual.direita} linhas={atual.linhas} />
                    </div>
                  </details>
                </>
              ) : (
                <Tabela titulo={atual.titulo} cabecalhos={atual.cabecalhos} direita={atual.direita} linhas={atual.linhas} />
              )}
              {aba === 'recebidoVendedor' && (
                <p className="text-xs text-muted-foreground">
                  Pagamentos que o vendedor recebeu na tela do orçamento, pela data do recebimento e com o total do pedido (com frete). Pix confirmado pelo banco e cartão aprovado no TEF: não entram na gaveta nem no fechamento do turno do caixa.
                </p>
              )}
              {aba === 'produto' && (
                <p className="text-xs text-muted-foreground">Margem estimada pelo custo do produto no momento da venda (ou o custo atual do cadastro, nos pedidos antigos).</p>
              )}
            </div>
          </CardPadrao>
        </>
      )}
    </div>
  )
}

export default function PaginaRelatorioVendas() {
  return (
    <ProtegerRota chaveDaPagina="relatorio-vendas">
      <Conteudo />
    </ProtegerRota>
  )
}
