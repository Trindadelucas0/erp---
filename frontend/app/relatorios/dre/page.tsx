'use client'

/**
 * Relatórios › DRE — Demonstrativo de Resultado pelo plano financeiro.
 * Competência: pela data de emissão das contas. Caixa: pelas baixas (o que entrou e saiu).
 * Mostra também a margem bruta estimada das vendas (custo dos produtos vendidos).
 */
import { useCallback, useEffect, useState } from 'react'
import { ProtegerRota } from '@/components/compartilhado/proteger-rota'
import { CardPadrao } from '@/components/ui/card-padrao'
import { TituloPagina } from '@/components/ui/titulo-pagina'
import { classesCampo } from '@/components/ui/classes-campo'
import { Aviso, mensagemDeErroApi } from '@/components/pessoas/comum'
import { BotaoCsv, Indicador, Periodo, hojeIso, inicioDoMes, moeda } from '@/components/relatorios/comum'
import { clienteHttp } from '@/services/api'

type Linha = { id: string; codigo: string; nome: string; tipo: string; nivel: number; valor: number }
type Dre = {
  linhas: Linha[]
  semPlano: { receita: number; despesa: number }
  receitas: number
  despesas: number
  resultado: number
  vendas: {
    receita: number
    custoEstimado: number | null
    margemEstimada: number | null
    margemPercentual: number | null
    itensSemCusto: number
  }
}

function Conteudo() {
  const [inicio, setInicio] = useState(inicioDoMes())
  const [fim, setFim] = useState(hojeIso())
  const [regime, setRegime] = useState<'competencia' | 'caixa'>('competencia')
  const [dre, setDre] = useState<Dre | null>(null)
  const [erro, setErro] = useState('')

  const carregar = useCallback(async () => {
    setErro('')
    try {
      const { data } = await clienteHttp.get<Dre>('/relatorios/dre', { params: { inicio, fim, regime } })
      setDre(data)
    } catch (e) {
      setErro(mensagemDeErroApi(e, 'Não foi possível montar o DRE.'))
    }
  }, [inicio, fim, regime])

  useEffect(() => {
    void carregar()
  }, [carregar])

  const csv: (string | number)[][] = [['Código', 'Conta', 'Tipo', 'Valor']]
  dre?.linhas.forEach((l) => csv.push([l.codigo, `${'  '.repeat(l.nivel)}${l.nome}`, l.tipo, l.valor]))
  if (dre) csv.push(['', 'Resultado do período', '', dre.resultado])

  return (
    <div className="min-w-0 space-y-6">
      <TituloPagina caminho="Relatórios > DRE">DRE — Demonstrativo de Resultado</TituloPagina>
      <CardPadrao titulo="Período" acoes={<BotaoCsv nome={`dre_${inicio}_${fim}.csv`} linhas={csv} />}>
        <Periodo inicio={inicio} fim={fim} aoMudarInicio={setInicio} aoMudarFim={setFim}>
          <div className="space-y-1">
            <label htmlFor="dre-regime" className="text-sm font-medium">
              Regime
            </label>
            <select id="dre-regime" name="dre-regime" className={classesCampo} value={regime} onChange={(e) => setRegime(e.target.value as 'competencia' | 'caixa')}>
              <option value="competencia">Competência (data de emissão)</option>
              <option value="caixa">Caixa (pagamentos e recebimentos)</option>
            </select>
          </div>
        </Periodo>
      </CardPadrao>

      {erro && <Aviso tipo="erro">{erro}</Aviso>}
      {dre && (
        <>
          <section aria-label="Resumo do resultado" className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <Indicador rotulo="Receitas" valor={moeda(dre.receitas)} />
            <Indicador rotulo="Despesas" valor={moeda(dre.despesas)} />
            <Indicador rotulo="Resultado" valor={moeda(dre.resultado)} tom={dre.resultado >= 0 ? 'bom' : 'ruim'} detalhe={dre.resultado >= 0 ? 'Lucro no período' : 'Prejuízo no período'} />
            <Indicador
              rotulo="Margem bruta das vendas (estimada)"
              valor={dre.vendas.margemPercentual == null ? '—' : `${dre.vendas.margemPercentual.toLocaleString('pt-BR')}%`}
              detalhe={
                dre.vendas.custoEstimado == null
                  ? `${moeda(dre.vendas.receita)} vendidos - custo ainda não informado`
                  : `${moeda(dre.vendas.receita)} vendidos - ${moeda(dre.vendas.custoEstimado)} de custo`
              }
            />
          </section>

          <CardPadrao titulo="Demonstrativo por plano financeiro">
            <div className="overflow-x-auto">
              <table className="w-full min-w-[560px] text-sm">
                <caption className="sr-only">DRE por plano financeiro</caption>
                <thead>
                  <tr className="border-b border-border text-left text-muted-foreground">
                    <th className="px-2 py-2 font-medium">Código</th>
                    <th className="px-2 py-2 font-medium">Conta</th>
                    <th className="px-2 py-2 text-right font-medium">Valor</th>
                  </tr>
                </thead>
                <tbody>
                  {dre.linhas.map((l) => (
                    <tr key={l.id} className={`border-b border-border/60 ${l.nivel === 0 ? 'bg-muted/40 font-semibold' : ''}`}>
                      <td className="px-2 py-1.5 font-mono text-xs">{l.codigo}</td>
                      <td className="px-2 py-1.5" style={{ paddingLeft: `${0.5 + l.nivel * 1.25}rem` }}>
                        {l.nome}
                      </td>
                      <td className={`px-2 py-1.5 text-right tabular-nums ${l.tipo === 'despesa' && l.valor ? 'text-destructive' : ''}`}>
                        {l.tipo === 'despesa' && l.valor ? `(${moeda(l.valor)})` : moeda(l.valor)}
                      </td>
                    </tr>
                  ))}
                  {(dre.semPlano.receita > 0 || dre.semPlano.despesa > 0) && (
                    <tr className="border-b border-border/60">
                      <td className="px-2 py-1.5" />
                      <td className="px-2 py-1.5">Sem plano financeiro (receitas {moeda(dre.semPlano.receita)} / despesas {moeda(dre.semPlano.despesa)})</td>
                      <td className="px-2 py-1.5 text-right tabular-nums">{moeda(dre.semPlano.receita - dre.semPlano.despesa)}</td>
                    </tr>
                  )}
                  <tr className="font-semibold">
                    <td className="px-2 py-2" />
                    <td className="px-2 py-2">Resultado do período</td>
                    <td className={`px-2 py-2 text-right tabular-nums ${dre.resultado < 0 ? 'text-destructive' : ''}`}>{moeda(dre.resultado)}</td>
                  </tr>
                </tbody>
              </table>
            </div>
            <p className="mt-3 text-xs text-muted-foreground">
              Entram as contas a pagar e a receber pelo plano financeiro (planos marcados “Mostrar na DRE”). A margem bruta usa o custo do produto
              no dia da venda (ou o custo atual, nos pedidos antigos) e é só uma estimativa: não substitui a apuração do contador.
            </p>
          </CardPadrao>
        </>
      )}
    </div>
  )
}

export default function PaginaDre() {
  return (
    <ProtegerRota chaveDaPagina="relatorio-dre">
      <Conteudo />
    </ProtegerRota>
  )
}
