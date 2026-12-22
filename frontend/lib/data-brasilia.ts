/**
 * Dia e mês no horário de Brasília. Um instante gravado com `toISOString()` está em UTC: cortar os
 * primeiros 10 caracteres dá o dia seguinte para tudo o que acontece depois das 21h. Para saber
 * em que dia (ou mês) algo aconteceu, use estas funções no lugar de `.slice(0, 10)`.
 */
const FORMATO = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' })

function formatar(d: Date): string {
  const p = Object.fromEntries(FORMATO.formatToParts(d).map((x) => [x.type, x.value]))
  return `${p.year}-${p.month}-${p.day}`
}

/**
 * Dia (AAAA-MM-DD) de uma data ou de um instante; '' quando não há data. Data sem hora, ou com
 * meia-noite UTC cravada (data pura gravada como instante), é o próprio dia: não se converte.
 */
export function diaBrasilia(valor: unknown): string {
  if (valor instanceof Date) return Number.isNaN(valor.getTime()) ? '' : formatar(valor)
  const texto = String(valor ?? '').trim()
  if (!/^\d{4}-\d{2}-\d{2}/.test(texto)) return ''
  const temFuso = /T\d{2}:\d{2}.*(Z|[+-]\d{2}:?\d{2})$/i.test(texto)
  if (!temFuso || /T00:00(:00(\.0+)?)?(Z|\+00:?00)$/i.test(texto)) return texto.slice(0, 10)
  const d = new Date(texto)
  return Number.isNaN(d.getTime()) ? texto.slice(0, 10) : formatar(d)
}

/** Mês (AAAA-MM) de uma data ou de um instante; '' quando não há data. */
export function mesBrasilia(valor: unknown): string {
  return diaBrasilia(valor).slice(0, 7)
}

/** Hoje (AAAA-MM-DD) em Brasília. */
export function hojeBrasilia(agora = new Date()): string {
  return formatar(agora)
}