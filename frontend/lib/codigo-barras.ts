/**
 * Código de barras Code 128 (conjunto B: letras, números e sinais), sem biblioteca.
 * Usado nas etiquetas de endereço, produto e volume. Cada símbolo tem 11 módulos
 * (3 barras e 3 espaços); o de parada tem 13.
 */

/** Larguras (barra, espaço, barra, espaço, barra, espaço) de cada valor de 0 a 105 e a parada (106). */
export const PADROES_CODE128: readonly string[] = [
  '212222', '222122', '222221', '121223', '121322', '131222', '122213', '122312', '132212', '221213',
  '221312', '231212', '112232', '122132', '122231', '113222', '123122', '123221', '223211', '221132',
  '221231', '213212', '223112', '312131', '311222', '321122', '321221', '312212', '322112', '322211',
  '212123', '212321', '232121', '111323', '131123', '131321', '112313', '132113', '132311', '211313',
  '231113', '231311', '112133', '112331', '132131', '113123', '113321', '133121', '313121', '211331',
  '231131', '213113', '213311', '213131', '311123', '311321', '331121', '312113', '312311', '332111',
  '314111', '221411', '431111', '111224', '111422', '121124', '121421', '141122', '141221', '112214',
  '112412', '122114', '122411', '142112', '142211', '241211', '221114', '413111', '241112', '134111',
  '111242', '121142', '121241', '114212', '124112', '124211', '411212', '421112', '421211', '212141',
  '214121', '412121', '111143', '111341', '131141', '114113', '114311', '411113', '411311', '113141',
  '114131', '311141', '411131', '211412', '211214', '211232', '2331112',
]

const INICIO_B = 104
const PARADA = 106

/** O texto cabe no conjunto B? (caracteres do espaço ao ~, sem acentos) */
export function cabeNoCode128(texto: string): boolean {
  return texto.length > 0 && [...texto].every((c) => c.charCodeAt(0) >= 32 && c.charCodeAt(0) <= 126)
}

/** Valores dos símbolos: início B, um por caractere, dígito verificador e parada. */
export function valoresCode128(texto: string): number[] {
  if (!cabeNoCode128(texto)) throw new Error('Código de barras: use só letras sem acento, números e sinais.')
  const dados = [...texto].map((c) => c.charCodeAt(0) - 32)
  const soma = dados.reduce((s, v, i) => s + v * (i + 1), INICIO_B)
  return [INICIO_B, ...dados, soma % 103, PARADA]
}

/** Barras do código: posição e largura em módulos de cada barra preta, e a largura total. */
export function barrasCode128(texto: string): { barras: { x: number; largura: number }[]; modulos: number } {
  const barras: { x: number; largura: number }[] = []
  let x = 0
  for (const valor of valoresCode128(texto)) {
    ;[...PADROES_CODE128[valor]].forEach((digito, i) => {
      const largura = Number(digito)
      // Posições pares são barras; ímpares são espaços.
      if (i % 2 === 0) barras.push({ x, largura })
      x += largura
    })
  }
  return { barras, modulos: x }
}
