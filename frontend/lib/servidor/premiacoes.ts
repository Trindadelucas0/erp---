/**
 * Prêmios do mês para o contracheque: junta o que cada premiação do cargo precisa
 * (ponto, metas de vendas, missões de separação) e devolve as linhas pagas e,
 * das que não pagaram, o motivo escrito.
 */
import { calcularIndicadores, type MissaoRegistro } from '@/lib/missoes-separacao'
import { realizadoDoPonto } from '@/lib/rh/desempenho'
import type { ApuracaoMes } from '@/lib/rh/ponto'
import { avaliarPremiacao, descreverCondicao, type RegraPremiacao, type ResultadoMesPremiacao } from '@/lib/rh/premiacoes'
import { colecao, type Banco } from '@/lib/servidor/banco-json'
import { realizadoDoMes } from '@/lib/servidor/vendas-gestao'
import type { MetaMes } from '@/lib/vendas/metas'

export type PremiosDoMes = {
  premios: { descricao: string; referencia: string; valor: number }[]
  avisos: string[]
}

const pct = (realizado: number, meta: number | null | undefined) => (meta && meta > 0 ? Math.round((realizado / meta) * 1000) / 10 : null)

function ultimoDia(competencia: string) {
  const [a, m] = competencia.split('-').map(Number)
  return `${competencia}-${String(new Date(a, m, 0).getDate()).padStart(2, '0')}`
}

/**
 * Prepara os dados do mês uma vez e devolve a função que apura cada funcionário
 * (o contracheque gera todos de uma vez).
 */
export function apuradorDePremios(banco: Banco, competencia: string) {
  const regras = (colecao(banco, 'regrasPremiacao') as unknown as RegraPremiacao[]).filter((r) => r.ativo !== false)
  let vendas: ReturnType<typeof realizadoDoMes> | null = null
  const meta = ((banco.metasVendas as Record<string, MetaMes> | undefined) ?? {})[competencia]
  const missoes = colecao(banco, 'missoesSeparacao') as unknown as MissaoRegistro[]
  const periodo = { de: `${competencia}-01`, ate: ultimoDia(competencia) }

  return (funcionarioId: string, cargoId: string | null | undefined, apuracao: ApuracaoMes | null): PremiosDoMes => {
    const doCargo = cargoId ? regras.filter((r) => (r.cargoIds ?? []).includes(cargoId)) : []
    if (!doCargo.length) return { premios: [], avisos: [] }
    const mes: ResultadoMesPremiacao = {
      assiduidade: realizadoDoPonto('assiduidade', apuracao),
      pontualidade: realizadoDoPonto('pontualidade', apuracao),
    }
    if (doCargo.some((r) => r.tipo === 'meta_vendas')) {
      vendas ??= realizadoDoMes(banco, competencia)
      mes.atingimentoVendedor = pct(vendas.porVendedor[funcionarioId] ?? 0, meta?.porVendedor?.[funcionarioId])
      mes.atingimentoEmpresa = pct(vendas.geral, meta?.geral)
    }
    if (doCargo.some((r) => r.tipo === 'meta_separacao')) {
      const ind = calcularIndicadores(missoes, periodo, funcionarioId)
      mes.separacao = ind.missoes
        ? {
            separacao_missoes: ind.missoes,
            separacao_itens_hora: ind.itensPorHora,
            separacao_no_prazo: ind.noPrazoPct,
            separacao_precisao: ind.precisaoPct,
          }
        : {}
    }
    const resultado: PremiosDoMes = { premios: [], avisos: [] }
    for (const r of doCargo) {
      const { ganha, motivo } = avaliarPremiacao(r, mes)
      if (ganha) resultado.premios.push({ descricao: `Prêmio: ${r.nome}`, referencia: motivo || descreverCondicao(r), valor: Number(r.valor) || 0 })
      else resultado.avisos.push(`Premiação “${r.nome}” não paga neste mês: ${motivo}`)
    }
    return resultado
  }
}
