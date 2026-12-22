'use client'

/**
 * Relatórios › Comissão — comissão de cada vendedor no período, pela regra de
 * Pessoas › Salários › aba "Comissão de vendas". O vendedor vê só a própria.
 */
import { Fragment, useCallback, useEffect, useState } from 'react'
import { ProtegerRota } from '@/components/compartilhado/proteger-rota'
import { Button } from '@/components/ui/button'
import { CardPadrao } from '@/components/ui/card-padrao'
import { TituloPagina } from '@/components/ui/titulo-pagina'
import { Aviso, mensagemDeErroApi } from '@/components/pessoas/comum'
import { BotaoCsv, Indicador, Periodo, hojeIso, inicioDoMes, moeda } from '@/components/relatorios/comum'
import { clienteHttp } from '@/services/api'
import { textosDaSobra, type SobraComissao } from '@/lib/vendas/sobra-comissao'

type Vendedor = {
  vendedorId: string
  nome: string
  quantidadePedidos: number
  vendas: number
  devolucoes: number
  baseRegra: number
  /** Vendido em produtos com percentual próprio na regra. */
  baseEspecial: number
  comissao: number
  /** Desconto trazido do mês anterior e o que passa para o seguinte (só quando o período é um mês). */
  sobraComissao?: SobraComissao | null
  contrachequeFechado?: boolean
  /** Vendido em produtos sem "Gera comissão" ou para clientes sem comissão (não entra em regra nenhuma). */
  baseSemComissao?: number
  regra: string
  pedidos: { id: string; numero: string; data: string; cliente: string; valor: number }[]
}
type Relatorio = {
  config: { regras: number }
  descontoTrazidoIncluido?: boolean
  vendedores: Vendedor[]
  totais: { vendas: number; comissao: number }
}

function Conteudo() {
  const [inicio, setInicio] = useState(inicioDoMes())
  const [fim, setFim] = useState(hojeIso())
  const [dados, setDados] = useState<Relatorio | null>(null)
  const [erro, setErro] = useState('')
  const [aberto, setAberto] = useState<string | null>(null)

  const carregar = useCallback(async () => {
    setErro('')
    try {
      const { data } = await clienteHttp.get<Relatorio>('/relatorios/comissao', { params: { inicio, fim } })
      setDados(data)
    } catch (e) {
      setErro(mensagemDeErroApi(e, 'Não foi possível calcular a comissão.'))
    }
  }, [inicio, fim])

  useEffect(() => {
    void carregar()
  }, [carregar])

  const csv: (string | number)[][] = [['Vendedor', 'Pedidos', 'Vendas', 'Devoluções', 'Base da regra', 'Base com % próprio', 'Desconto trazido do mês anterior', 'Comissão', 'Desconto que passa para o mês seguinte', 'Regra']]
  dados?.vendedores.forEach((v) => csv.push([v.nome, v.quantidadePedidos, v.vendas, v.devolucoes, v.baseRegra, v.baseEspecial, v.sobraComissao?.trazido ?? '', v.comissao, v.sobraComissao?.sobra ?? '', v.regra]))

  return (
    <div className="min-w-0 space-y-6">
      <TituloPagina caminho="Relatórios > Comissão">Comissão de vendas</TituloPagina>
      <CardPadrao titulo="Período" acoes={<BotaoCsv nome={`comissao_${inicio}_${fim}.csv`} linhas={csv} />}>
        <Periodo inicio={inicio} fim={fim} aoMudarInicio={setInicio} aoMudarFim={setFim} />
        {dados && (
          <p className="mt-3 text-xs text-muted-foreground">
            {`${dados.config.regras} regra${dados.config.regras === 1 ? '' : 's'} de comissão`}
            {' · quando a venda conta (pagamento ou fechamento) depende da regra de cada vendedor, na coluna “Regra”'}
            {' · só produtos marcados “Gera comissão” e clientes que calculam comissão · devoluções descontadas'}. Para mudar: Pessoas › Salários › aba “Comissão
            de vendas”.
          </p>
        )}
        {dados && (
          <p className="mt-2 text-sm" role="status">
            {dados.descontoTrazidoIncluido
              ? 'Quando as devoluções passam das vendas, a comissão do mês é zero e o desconto que sobra passa para o mês seguinte.'
              : 'O desconto de comissão trazido do mês anterior não está neste cálculo. Para vê-lo, escolha um mês só, a partir do dia 1º, de dezembro de 2026 em diante.'}
          </p>
        )}
      </CardPadrao>

      {erro && <Aviso tipo="erro">{erro}</Aviso>}
      {dados && (
        <>
          <section aria-label="Totais" className="grid grid-cols-2 gap-3 md:grid-cols-3">
            <Indicador rotulo="Vendas do período" valor={moeda(dados.totais.vendas)} />
            <Indicador rotulo="Comissão total" valor={moeda(dados.totais.comissao)} />
            <Indicador rotulo="Vendedores com venda" valor={String(dados.vendedores.length)} />
          </section>
          <CardPadrao titulo="Por vendedor">
            {dados.vendedores.length === 0 ? (
              <p className="text-sm text-muted-foreground">Nenhuma venda no período.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[820px] text-sm">
                  <caption className="sr-only">Comissão por vendedor</caption>
                  <thead>
                    <tr className="border-b border-border text-left text-muted-foreground">
                      <th className="px-2 py-2 font-medium">Vendedor</th>
                      <th className="px-2 py-2 text-right font-medium">Pedidos</th>
                      <th className="px-2 py-2 text-right font-medium">Vendas</th>
                      <th className="px-2 py-2 text-right font-medium">Devoluções</th>
                      <th className="px-2 py-2 text-right font-medium">Base</th>
                      <th className="px-2 py-2 text-right font-medium">Comissão</th>
                      <th className="px-2 py-2 font-medium">Regra</th>
                      <th className="px-2 py-2 font-medium">Pedidos</th>
                    </tr>
                  </thead>
                  <tbody>
                    {dados.vendedores.map((v) => (
                      <Fragment key={v.vendedorId}>
                        <tr className="border-b border-border/60">
                          <td className="px-2 py-2 font-medium">{v.nome}</td>
                          <td className="px-2 py-2 text-right tabular-nums">{v.quantidadePedidos}</td>
                          <td className="px-2 py-2 text-right tabular-nums">{moeda(v.vendas)}</td>
                          <td className="px-2 py-2 text-right tabular-nums">{moeda(v.devolucoes)}</td>
                          <td className="px-2 py-2 text-right tabular-nums">
                            {moeda(v.baseRegra)}
                            {!!v.baseEspecial && <span className="block text-xs text-muted-foreground">+ {moeda(v.baseEspecial)} em produtos com % próprio</span>}
                            {!!v.baseSemComissao && <span className="block text-xs text-muted-foreground">{moeda(v.baseSemComissao)} sem comissão</span>}
                          </td>
                          <td className="px-2 py-2 text-right font-semibold tabular-nums">
                            {moeda(v.comissao)}
                            {v.contrachequeFechado && (
                              <span className="block max-w-72 text-xs font-normal">Contracheque deste mês já fechado: para pagamento e desconto, vale o que está escrito nele.</span>
                            )}
                            {textosDaSobra(v.sobraComissao).map((t) => (
                              <span key={t} className="block max-w-72 text-xs font-normal">{t}</span>
                            ))}
                          </td>
                          <td className="px-2 py-2 text-xs">{v.regra}</td>
                          <td className="px-2 py-2">
                            <Button type="button" variant="outline" size="sm" name={`ver-pedidos-${v.vendedorId}`} aria-expanded={aberto === v.vendedorId} onClick={() => setAberto(aberto === v.vendedorId ? null : v.vendedorId)}>
                              {aberto === v.vendedorId ? 'Esconder' : 'Ver pedidos'}
                            </Button>
                          </td>
                        </tr>
                        {aberto === v.vendedorId && (
                          <tr className="border-b border-border/60 bg-muted/30">
                            <td colSpan={8} className="px-4 py-2">
                              <ul className="space-y-1 text-xs">
                                {v.pedidos.map((p) => (
                                  <li key={p.id}>
                                    Pedido {p.numero} · {p.data.split('-').reverse().join('/')} · {p.cliente} · {moeda(p.valor)}
                                  </li>
                                ))}
                              </ul>
                            </td>
                          </tr>
                        )}
                      </Fragment>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </CardPadrao>
        </>
      )}
    </div>
  )
}

export default function PaginaRelatorioComissao() {
  return (
    <ProtegerRota chaveDaPagina="relatorio-comissao">
      <Conteudo />
    </ProtegerRota>
  )
}
