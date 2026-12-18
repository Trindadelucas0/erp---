'use client'

/**
 * Relatórios › Estoque — posição e valor do estoque, giro, cobertura e curva ABC.
 *   Zerado: sem saldo físico. Sem giro: nenhuma venda em 90 dias.
 *   Cobertura baixa: o disponível dura menos de 7 dias no ritmo de venda dos últimos 30.
 *   Curva ABC pelo valor em estoque (custo): A = 80% do valor, B = 15%, C = 5%.
 */
import { useEffect, useMemo, useState } from 'react'
import { ProtegerRota } from '@/components/compartilhado/proteger-rota'
import { CardPadrao } from '@/components/ui/card-padrao'
import { TituloPagina } from '@/components/ui/titulo-pagina'
import { classesCampo } from '@/components/ui/classes-campo'
import { Aviso, mensagemDeErroApi } from '@/components/pessoas/comum'
import { BotaoCsv, Indicador, moeda } from '@/components/relatorios/comum'
import { clienteHttp } from '@/services/api'

type Linha = {
  id: string
  sku: string
  nome: string
  unidade: string
  fisico: number
  reservado: number
  disponivel: number
  custo: number
  venda: number
  valorCusto: number
  valorVenda: number
  vendidos30: number
  coberturaDias: number | null
  situacao: 'zerado' | 'sem_giro' | 'cobertura_baixa' | 'ok'
  curva: 'A' | 'B' | 'C'
}
type Relatorio = {
  data: string
  linhas: Linha[]
  totais: { produtos: number; valorCusto: number; valorVenda: number; zerados: number; semGiro: number; coberturaBaixa: number }
}

const ROTULO_SITUACAO: Record<Linha['situacao'], string> = {
  zerado: 'Zerado',
  sem_giro: 'Sem giro (90 dias)',
  cobertura_baixa: 'Cobertura baixa',
  ok: 'Normal',
}

function Conteudo() {
  const [dados, setDados] = useState<Relatorio | null>(null)
  const [erro, setErro] = useState('')
  const [filtro, setFiltro] = useState<'' | Linha['situacao']>('')
  const [curva, setCurva] = useState<'' | Linha['curva']>('')
  const [busca, setBusca] = useState('')

  useEffect(() => {
    clienteHttp
      .get<Relatorio>('/relatorios/estoque')
      .then(({ data }) => setDados(data))
      .catch((e) => setErro(mensagemDeErroApi(e, 'Não foi possível montar o relatório de estoque.')))
  }, [])

  const linhas = useMemo(
    () =>
      (dados?.linhas ?? []).filter(
        (l) =>
          (!filtro || l.situacao === filtro) &&
          (!curva || l.curva === curva) &&
          (!busca.trim() || `${l.sku} ${l.nome}`.toLowerCase().includes(busca.trim().toLowerCase()))
      ),
    [dados, filtro, curva, busca]
  )

  const csv: (string | number)[][] = [['SKU', 'Produto', 'Un', 'Físico', 'Reservado', 'Disponível', 'Custo', 'Valor em estoque (custo)', 'Valor de venda', 'Vendidos 30 dias', 'Cobertura (dias)', 'Curva', 'Situação']]
  linhas.forEach((l) => csv.push([l.sku, l.nome, l.unidade, l.fisico, l.reservado, l.disponivel, l.custo, l.valorCusto, l.valorVenda, l.vendidos30, l.coberturaDias ?? '', l.curva, ROTULO_SITUACAO[l.situacao]]))

  return (
    <div className="min-w-0 space-y-6">
      <TituloPagina caminho="Relatórios > Estoque">Estoque</TituloPagina>
      {erro && <Aviso tipo="erro">{erro}</Aviso>}
      {dados && (
        <>
          <section aria-label="Totais do estoque" className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
            <Indicador rotulo="Produtos" valor={String(dados.totais.produtos)} />
            <Indicador rotulo="Valor em estoque (custo)" valor={moeda(dados.totais.valorCusto)} />
            <Indicador rotulo="Valor de venda" valor={moeda(dados.totais.valorVenda)} />
            <Indicador rotulo="Zerados" valor={String(dados.totais.zerados)} tom={dados.totais.zerados ? 'alerta' : undefined} />
            <Indicador rotulo="Sem giro (90 dias)" valor={String(dados.totais.semGiro)} tom={dados.totais.semGiro ? 'alerta' : undefined} />
            <Indicador rotulo="Cobertura baixa (< 7 dias)" valor={String(dados.totais.coberturaBaixa)} tom={dados.totais.coberturaBaixa ? 'alerta' : undefined} />
          </section>
          <CardPadrao titulo="Posição por produto" acoes={<BotaoCsv nome={`estoque_${dados.data}.csv`} linhas={csv} />}>
            <div className="mb-3 flex flex-wrap items-end gap-3 print:hidden">
              <div className="space-y-1">
                <label htmlFor="estoque-busca" className="text-sm font-medium">
                  Buscar
                </label>
                <input id="estoque-busca" name="estoque-busca" className={classesCampo} value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="SKU ou nome" />
              </div>
              <div className="space-y-1">
                <label htmlFor="estoque-situacao" className="text-sm font-medium">
                  Situação
                </label>
                <select id="estoque-situacao" name="estoque-situacao" className={classesCampo} value={filtro} onChange={(e) => setFiltro(e.target.value as typeof filtro)}>
                  <option value="">Todas</option>
                  {Object.entries(ROTULO_SITUACAO).map(([v, r]) => (
                    <option key={v} value={v}>
                      {r}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1">
                <label htmlFor="estoque-curva" className="text-sm font-medium">
                  Curva ABC
                </label>
                <select id="estoque-curva" name="estoque-curva" className={classesCampo} value={curva} onChange={(e) => setCurva(e.target.value as typeof curva)}>
                  <option value="">Todas</option>
                  <option value="A">A (80% do valor)</option>
                  <option value="B">B (15%)</option>
                  <option value="C">C (5%)</option>
                </select>
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[980px] text-sm">
                <caption className="sr-only">Posição do estoque por produto</caption>
                <thead>
                  <tr className="border-b border-border text-left text-muted-foreground">
                    <th className="px-2 py-2 font-medium">Produto</th>
                    <th className="px-2 py-2 text-right font-medium">Físico</th>
                    <th className="px-2 py-2 text-right font-medium">Reservado</th>
                    <th className="px-2 py-2 text-right font-medium">Disponível</th>
                    <th className="px-2 py-2 text-right font-medium">Custo unit.</th>
                    <th className="px-2 py-2 text-right font-medium">Valor (custo)</th>
                    <th className="px-2 py-2 text-right font-medium">Vendidos 30d</th>
                    <th className="px-2 py-2 text-right font-medium">Cobertura</th>
                    <th className="px-2 py-2 font-medium">Curva</th>
                    <th className="px-2 py-2 font-medium">Situação</th>
                  </tr>
                </thead>
                <tbody>
                  {linhas.length === 0 && (
                    <tr>
                      <td colSpan={10} className="px-2 py-4 text-muted-foreground">
                        Nenhum produto com estes filtros.
                      </td>
                    </tr>
                  )}
                  {linhas.map((l) => (
                    <tr key={l.id} className="border-b border-border/60">
                      <td className="px-2 py-2">
                        <span className="font-medium">{l.nome}</span>
                        <span className="block font-mono text-xs text-muted-foreground">{l.sku}</span>
                      </td>
                      <td className="px-2 py-2 text-right tabular-nums">
                        {l.fisico} {l.unidade}
                      </td>
                      <td className="px-2 py-2 text-right tabular-nums">{l.reservado}</td>
                      <td className="px-2 py-2 text-right tabular-nums">{l.disponivel}</td>
                      <td className="px-2 py-2 text-right tabular-nums">{moeda(l.custo)}</td>
                      <td className="px-2 py-2 text-right tabular-nums">{moeda(l.valorCusto)}</td>
                      <td className="px-2 py-2 text-right tabular-nums">{l.vendidos30}</td>
                      <td className="px-2 py-2 text-right tabular-nums">{l.coberturaDias == null ? '—' : `${l.coberturaDias} dias`}</td>
                      <td className="px-2 py-2 font-semibold">{l.curva}</td>
                      <td className={`px-2 py-2 ${l.situacao === 'ok' ? '' : 'font-medium text-amber-700 dark:text-amber-400'}`}>{ROTULO_SITUACAO[l.situacao]}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </CardPadrao>
        </>
      )}
    </div>
  )
}

export default function PaginaRelatorioEstoque() {
  return (
    <ProtegerRota chaveDaPagina="relatorio-estoque">
      <Conteudo />
    </ProtegerRota>
  )
}
