/**
 * Edição de cadastro: manda para o servidor só o que a pessoa mudou.
 *
 * - Campo que ela não tocou não vai: se outra pessoa mudou o preço enquanto a tela estava aberta,
 *   salvar outra coisa não desfaz o preço novo.
 * - Campo opcional apagado vai como `null`: sem isso ele sairia do JSON e o valor antigo ficaria.
 */
export function somenteAlterado(original: Record<string, unknown>, atual: Record<string, unknown>): Record<string, unknown> {
  const igual = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null)
  const mudou: Record<string, unknown> = {}
  for (const chave of new Set([...Object.keys(original), ...Object.keys(atual)])) {
    if (!igual(original[chave], atual[chave])) mudou[chave] = atual[chave] ?? null
  }
  return mudou
}
