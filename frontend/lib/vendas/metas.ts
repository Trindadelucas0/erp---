/**
 * Metas de vendas (Configurações › Vendas › Metas de Vendas): meta geral da empresa e
 * meta de cada vendedor, por mês. O realizado é o valor dos produtos vendidos nos pedidos
 * do mês (sem frete, sem pedidos cancelados), menos as devoluções.
 */

export type MetaMes = {
  competencia: string
  geral: number | null
  porVendedor: Record<string, number>
  observacoes: string
  atualizadoEm?: string
  atualizadoPor?: string
}

export function metaVazia(competencia: string): MetaMes {
  return { competencia, geral: null, porVendedor: {}, observacoes: '' }
}

export function validarMeta(m: MetaMes): string {
  if (!/^\d{4}-\d{2}$/.test(m.competencia)) return 'Escolha o mês da meta.'
  if (m.geral != null && (!Number.isFinite(m.geral) || m.geral < 0)) return 'A meta geral não pode ser negativa.'
  for (const [id, valor] of Object.entries(m.porVendedor)) {
    if (!id) return 'Vendedor inválido.'
    if (!Number.isFinite(valor) || valor < 0) return 'A meta de cada vendedor não pode ser negativa.'
  }
  return ''
}

/** Avisos que não impedem salvar. */
export function avisosMeta(m: MetaMes): string[] {
  const avisos: string[] = []
  const soma = Object.values(m.porVendedor).reduce((s, v) => s + v, 0)
  if (m.geral != null && soma > 0 && Math.abs(soma - m.geral) >= 0.01) {
    avisos.push(
      soma > m.geral
        ? `A soma das metas dos vendedores (R$ ${soma.toLocaleString('pt-BR')}) passa da meta geral.`
        : `A soma das metas dos vendedores (R$ ${soma.toLocaleString('pt-BR')}) não chega à meta geral: falta R$ ${(m.geral - soma).toLocaleString('pt-BR')} para distribuir.`
    )
  }
  return avisos
}

export function diasDoMes(competencia: string): number {
  const [a, mes] = competencia.split('-').map(Number)
  return new Date(a, mes, 0).getDate()
}

export type Progresso = { meta: number | null; realizado: number; percentual: number | null; projecao: number | null; faltaPorDia: number | null }

/**
 * Percentual atingido, projeção no ritmo atual até o fim do mês e quanto falta vender
 * por dia restante. Mês passado: projeção = realizado. Mês futuro: sem projeção.
 */
export function progresso(meta: number | null, realizado: number, competencia: string, hoje: string): Progresso {
  const total = diasDoMes(competencia)
  const mesHoje = hoje.slice(0, 7)
  const diaHoje = Number(hoje.slice(8, 10))
  const percentual = meta && meta > 0 ? Math.round((realizado / meta) * 1000) / 10 : null
  if (competencia < mesHoje) return { meta, realizado, percentual, projecao: realizado, faltaPorDia: null }
  if (competencia > mesHoje) return { meta, realizado, percentual, projecao: null, faltaPorDia: meta ? Math.round((meta / total) * 100) / 100 : null }
  const projecao = Math.round((realizado / Math.max(1, diaHoje)) * total * 100) / 100
  const restantes = total - diaHoje + 1
  const faltaPorDia = meta && meta > realizado ? Math.round(((meta - realizado) / restantes) * 100) / 100 : meta ? 0 : null
  return { meta, realizado, percentual, projecao, faltaPorDia }
}
