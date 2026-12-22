/**
 * Leitor único de número digitado por gente, no padrão brasileiro.
 *
 * Regra do ponto:
 *   - com vírgula, a vírgula é o decimal e todo ponto é milhar ("1.500,00" = 1500);
 *   - sem vírgula, o ponto é milhar quando separa grupos de exatamente 3 algarismos
 *     ("1.500" = 1500, "1.234.567" = 1234567) e decimal nos outros casos ("4.50" = 4,5);
 *   - grupo que começa com zero é decimal ("0.500" = 0,5).
 *
 * Use só no que a pessoa digita. Número de máquina (XML da nota, valor gravado, resposta de banco)
 * tem ponto decimal sempre: leia com Number(). Para preencher um campo com um valor gravado, use
 * `textoDoNumero`, que escreve com vírgula: assim 1.234 (três casas) não volta como 1234.
 */

/** Aceita "R$", "%" e espaços. Vazio ou ilegível devolve null: quem chama avisa na tela, não descarta. */
export function lerNumeroBr(texto: unknown): number | null {
  const limpo = String(texto ?? '').replace(/R\$|%|\s/gi, '')
  if (!/\d/.test(limpo)) return null
  let normal: string
  if (limpo.includes(',')) {
    if (!/^-?[\d.]*,\d*$/.test(limpo)) return null
    normal = limpo.replace(/\./g, '').replace(',', '.')
  } else if (/^-?[1-9]\d{0,2}(\.\d{3})+$/.test(limpo)) {
    normal = limpo.replace(/\./g, '')
  } else {
    if (!/^-?\d*\.?\d*$/.test(limpo)) return null
    normal = limpo
  }
  const numero = Number(normal)
  return Number.isFinite(numero) ? numero : null
}

/** Campo opcional: vazio → null; preenchido e ilegível → NaN (quem valida mostra o erro). */
export function numeroOpcional(texto: unknown): number | null {
  if (String(texto ?? '').trim() === '') return null
  return lerNumeroBr(texto) ?? NaN
}

/** O que chega da tela na API: número já lido passa direto; texto digitado é lido aqui. Vazio ou ilegível → NaN. */
export function numeroRecebido(valor: unknown): number {
  return typeof valor === 'number' ? valor : (lerNumeroBr(valor) ?? NaN)
}

/** Preenchido com algo que não é número: o campo mostra erro em vez de gravar zero. */
export function numeroIlegivel(texto: unknown): boolean {
  return String(texto ?? '').trim() !== '' && lerNumeroBr(texto) === null
}

/** Valor gravado → texto do campo, com vírgula decimal e sem ponto de milhar (12.5 → "12,5"). */
export function textoDoNumero(valor: unknown): string {
  if (valor === null || valor === undefined || valor === '') return ''
  const numero = Number(valor)
  return Number.isFinite(numero) ? String(numero).replace('.', ',') : ''
}
