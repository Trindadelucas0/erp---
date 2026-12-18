export type Metrica = { id: string; nome: string; fonte: string; unidade: string; meta: number; maiorMelhor: boolean }
export type Lancamento = { id: string; funcionarioId: string; competencia: string; metricaId: string; valor: number }

export function atingimento(metrica: Metrica, realizado: number | null): number | null {
  if (realizado == null || !Number.isFinite(realizado) || metrica.meta <= 0) return null
  const proporcao = metrica.maiorMelhor ? realizado / metrica.meta : realizado > 0 ? metrica.meta / realizado : 2
  return Math.round(Math.max(0, Math.min(proporcao, 2)) * 1000) / 10
}

export function notaManual(metricas: Metrica[], lancamentos: Lancamento[]): number | null {
  const notas = metricas.filter((m) => m.fonte === 'manual').map((m) => atingimento(m, lancamentos.find((l) => l.metricaId === m.id)?.valor ?? null))
    .filter((nota): nota is number => nota !== null)
  return notas.length ? Math.round((notas.reduce((a, b) => a + Math.min(b, 100), 0) / notas.length) * 10) / 10 : null
}
