import { Prisma } from '@prisma/client'
import { clientePrisma as db } from '../../compartilhado/banco-dados/cliente-prisma.js'

export async function calcularPremiacoesRh(companyId: string, funcionarioId: string, cargoId: string, competencia: string) {
  const regras = await db.regraPremiacaoRh.findMany({ where: { companyId, ativo: true, cargos: { some: { companyId, cargoId } } }, orderBy: { nome: 'asc' } })
  const lancamentos = await db.desempenhoLancamento.findMany({ where: { companyId, funcionarioId, competencia }, select: { metricaId: true, valor: true } })
  const valores = new Map(lancamentos.map(l => [l.metricaId, Number(l.valor)]))
  const aprovadas: typeof regras = [], avisos: string[] = []
  for (const regra of regras) {
    let ok = false
    if (regra.tipo === 'assiduidade') ok = (valores.get('assiduidade') ?? 0) >= Number(regra.assiduidadeMinima ?? 100)
      && (regra.pontualidadeMinima == null || (valores.get('pontualidade') ?? 0) >= Number(regra.pontualidadeMinima))
    if (regra.tipo === 'meta_vendas') ok = (valores.get(regra.baseMetaVendas === 'empresa' ? 'meta_vendas_empresa' : 'meta_vendas_vendedor') ?? 0) >= Number(regra.atingimentoMinimo ?? 100)
    if (regra.tipo === 'meta_separacao') ok = (valores.get(regra.indicadorSeparacao ?? '') ?? 0) >= Number(regra.metaSeparacao ?? 0)
    if (ok) aprovadas.push(regra); else avisos.push(`${regra.nome}: condição não atingida ou indicador ainda não conferido.`)
  }
  return { valor: aprovadas.reduce((s, r) => s.plus(r.valor), new Prisma.Decimal(0)), regras: aprovadas.map(r => r.nome), avisos }
}
