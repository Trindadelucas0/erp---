export function normalizarTempoTransicaoTelas(valor: string | undefined): number {
  if (!valor?.trim()) return 0

  const tempo = Number(valor)
  if (!Number.isFinite(tempo) || tempo < 0) return 0

  return Math.floor(tempo)
}

