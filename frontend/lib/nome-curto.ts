/** Primeiro e segundo nome: "Gustavo Henrique Braga Feliciano" → "Gustavo Henrique". */
export function nomeCurto(nome: string | null | undefined): string {
  return (nome ?? '').trim().split(/\s+/).slice(0, 2).join(' ')
}
