/**
 * Salário mínimo oficial pela série 1619 do SGS (Banco Central), gratuita e sem chave.
 * O BC só publica o valor novo depois que ele entra em vigor (às vezes com alguns dias
 * de atraso em janeiro), então o sistema só sugere: quem confirma e salva é o RH.
 */
/**
 * Série de janeiro do ano passado até o fim do ano que vem. (A forma "/ultimos/N" aceita
 * no máximo 20 e, com N alto, o BC às vezes responde 304 sem corpo.)
 */
export function urlSalarioMinimoBc(hoje = new Date()): string {
  const ano = hoje.getFullYear()
  return `https://api.bcb.gov.br/dados/serie/bcdata.sgs.1619/dados?formato=json&dataInicial=01/01/${ano - 1}&dataFinal=31/12/${ano + 1}`
}

export type SalarioMinimoOficial = {
  valor: number
  /** Primeiro mês (AAAA-MM-DD) em que o valor atual aparece na série. */
  vigenteDesde: string
  /** Último mês publicado na série (AAAA-MM-DD). */
  ultimaReferencia: string
}

function dataIso(br: unknown): string | null {
  const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(String(br ?? '').trim())
  return m ? `${m[3]}-${m[2]}-${m[1]}` : null
}

/** Lê a resposta da API do BC ([{ data: 'dd/mm/aaaa', valor: '1621.00' }, ...]). */
export function interpretarSerieSalarioMinimo(json: unknown): SalarioMinimoOficial | null {
  if (!Array.isArray(json)) return null
  const pontos = json
    .map((p) => ({ data: dataIso((p as Record<string, unknown>)?.data), valor: Number((p as Record<string, unknown>)?.valor) }))
    .filter((p): p is { data: string; valor: number } => !!p.data && Number.isFinite(p.valor) && p.valor > 0)
    .sort((a, b) => a.data.localeCompare(b.data))
  if (!pontos.length) return null
  const ultimo = pontos[pontos.length - 1]
  let desde = ultimo.data
  for (let i = pontos.length - 2; i >= 0 && pontos[i].valor === ultimo.valor; i--) desde = pontos[i].data
  return { valor: ultimo.valor, vigenteDesde: desde, ultimaReferencia: ultimo.data }
}
