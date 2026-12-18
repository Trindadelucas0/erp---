/**
 * Gerador de QR Code (ISO/IEC 18004), sem biblioteca: modo byte, correção de erro nível M,
 * versões 1 a 40. Usado para o "Pix copia e cola" virar imagem no caixa.
 *
 * `gerarQrCode(texto)` devolve a matriz de módulos (true = escuro), sem a margem.
 */

// Tabelas do padrão para o nível M (índice = versão; posição 0 não é usada).
const ECC_POR_BLOCO = [
  -1, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24, 28, 28, 26, 26, 26, 26, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28,
  28, 28, 28, 28,
]
const BLOCOS = [
  -1, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10, 10, 11, 13, 14, 16, 17, 17, 18, 20, 21, 23, 25, 26, 28, 29, 31, 33, 35, 37, 38, 40, 43, 45, 47,
  49,
]
/** Bits do nível M na informação de formato. */
const BITS_NIVEL_M = 0

/** Multiplicação no corpo GF(2^8) com o polinômio 0x11D. */
function multiplicar(x: number, y: number): number {
  let z = 0
  for (let i = 7; i >= 0; i--) {
    z = (z << 1) ^ ((z >>> 7) * 0x11d)
    z ^= ((y >>> i) & 1) * x
  }
  return z
}

function divisorReedSolomon(grau: number): number[] {
  const resultado = new Array<number>(grau).fill(0)
  resultado[grau - 1] = 1
  let raiz = 1
  for (let i = 0; i < grau; i++) {
    for (let j = 0; j < grau; j++) {
      resultado[j] = multiplicar(resultado[j], raiz)
      if (j + 1 < grau) resultado[j] ^= resultado[j + 1]
    }
    raiz = multiplicar(raiz, 0x02)
  }
  return resultado
}

/** Bytes de correção de erro (Reed-Solomon) de um bloco de dados. */
export function correcaoReedSolomon(dados: number[], grau: number): number[] {
  const divisor = divisorReedSolomon(grau)
  const resto = new Array<number>(grau).fill(0)
  for (const b of dados) {
    const fator = b ^ (resto.shift() as number)
    resto.push(0)
    divisor.forEach((coef, i) => {
      resto[i] ^= multiplicar(coef, fator)
    })
  }
  return resto
}

function posicoesDeAlinhamento(versao: number): number[] {
  if (versao === 1) return []
  const tamanho = versao * 4 + 17
  const quantidade = Math.floor(versao / 7) + 2
  const passo = versao === 32 ? 26 : Math.ceil((versao * 4 + 4) / (quantidade * 2 - 2)) * 2
  const resultado = [6]
  for (let pos = tamanho - 7; resultado.length < quantidade; pos -= passo) resultado.splice(1, 0, pos)
  return resultado
}

/** Módulos que sobram para dados + correção (em bits), descontados os desenhos fixos. */
function modulosDeDados(versao: number): number {
  let resultado = (16 * versao + 128) * versao + 64
  if (versao >= 2) {
    const alinhamentos = Math.floor(versao / 7) + 2
    resultado -= (25 * alinhamentos - 10) * alinhamentos - 55
    if (versao >= 7) resultado -= 36
  }
  return resultado
}

/** Bytes de dados que cabem na versão (nível M). */
export function capacidadeEmBytes(versao: number): number {
  return Math.floor(modulosDeDados(versao) / 8) - ECC_POR_BLOCO[versao] * BLOCOS[versao]
}

const MASCARAS: ((x: number, y: number) => boolean)[] = [
  (x, y) => (x + y) % 2 === 0,
  (_x, y) => y % 2 === 0,
  (x) => x % 3 === 0,
  (x, y) => (x + y) % 3 === 0,
  (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0,
  (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
  (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0,
  (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
]

/** Os 15 bits da informação de formato (nível M + máscara), com BCH e a máscara fixa. */
export function bitsDeFormato(mascara: number): number {
  const dados = (BITS_NIVEL_M << 3) | mascara
  let resto = dados
  for (let i = 0; i < 10; i++) resto = (resto << 1) ^ ((resto >>> 9) * 0x537)
  return ((dados << 10) | resto) ^ 0x5412
}

/** Os 18 bits da informação de versão (versões 7 ou mais). */
export function bitsDeVersao(versao: number): number {
  let resto = versao
  for (let i = 0; i < 12; i++) resto = (resto << 1) ^ ((resto >>> 11) * 0x1f25)
  return (versao << 12) | resto
}

/** Codewords finais (dados + correção, já intercalados) de um texto em modo byte. */
export function codewordsDoTexto(bytes: number[], versao: number): number[] {
  const capacidadeBits = capacidadeEmBytes(versao) * 8
  const bits: number[] = []
  const acrescentar = (valor: number, tamanho: number) => {
    for (let i = tamanho - 1; i >= 0; i--) bits.push((valor >>> i) & 1)
  }
  acrescentar(0b0100, 4) // modo byte
  acrescentar(bytes.length, versao <= 9 ? 8 : 16)
  for (const b of bytes) acrescentar(b, 8)
  acrescentar(0, Math.min(4, capacidadeBits - bits.length))
  acrescentar(0, (8 - (bits.length % 8)) % 8)
  for (let enchimento = 0xec; bits.length < capacidadeBits; enchimento ^= 0xec ^ 0x11) acrescentar(enchimento, 8)
  const dados: number[] = []
  for (let i = 0; i < bits.length; i += 8) dados.push(bits.slice(i, i + 8).reduce((v, b) => (v << 1) | b, 0))

  // Divide em blocos, calcula a correção de cada um e intercala.
  const blocos = BLOCOS[versao]
  const ecc = ECC_POR_BLOCO[versao]
  const total = Math.floor(modulosDeDados(versao) / 8)
  const blocosCurtos = blocos - (total % blocos)
  const tamanhoCurto = Math.floor(total / blocos)
  const partes: number[][] = []
  for (let i = 0, k = 0; i < blocos; i++) {
    const parte = dados.slice(k, k + tamanhoCurto - ecc + (i < blocosCurtos ? 0 : 1))
    k += parte.length
    const correcao = correcaoReedSolomon(parte, ecc)
    // Bloco curto ganha um espaço vazio para todos terem o mesmo comprimento ao intercalar.
    if (i < blocosCurtos) parte.push(-1)
    partes.push(parte.concat(correcao))
  }
  const resultado: number[] = []
  for (let i = 0; i < partes[0].length; i++) {
    partes.forEach((parte, j) => {
      if (i !== tamanhoCurto - ecc || j >= blocosCurtos) resultado.push(parte[i])
    })
  }
  return resultado
}

function pontuacao(m: boolean[][]): number {
  const n = m.length
  let pontos = 0
  const corrida = (linha: (i: number) => boolean) => {
    let cor = false
    let tamanho = 0
    const historico = [0, 0, 0, 0, 0, 0, 0]
    const empurrar = (t: number) => {
      if (historico[0] === 0) t += n // borda clara antes do primeiro escuro
      historico.pop()
      historico.unshift(t)
    }
    const padroes = () => {
      const u = historico[1]
      const nucleo = u > 0 && historico[2] === u && historico[3] === u * 3 && historico[4] === u && historico[5] === u
      return (nucleo && historico[0] >= u * 4 && historico[6] >= u ? 1 : 0) + (nucleo && historico[6] >= u * 4 && historico[0] >= u ? 1 : 0)
    }
    for (let i = 0; i < n; i++) {
      if (linha(i) === cor) {
        tamanho++
        if (tamanho === 5) pontos += 3
        else if (tamanho > 5) pontos++
      } else {
        empurrar(tamanho)
        if (!cor) pontos += padroes() * 40
        cor = linha(i)
        tamanho = 1
      }
    }
    // Fecha a linha: a borda clara conta como continuação.
    if (cor) {
      empurrar(tamanho)
      tamanho = 0
    }
    tamanho += n
    empurrar(tamanho)
    pontos += padroes() * 40
  }
  for (let y = 0; y < n; y++) corrida((x) => m[y][x])
  for (let x = 0; x < n; x++) corrida((y) => m[y][x])
  for (let y = 0; y < n - 1; y++) {
    for (let x = 0; x < n - 1; x++) {
      const c = m[y][x]
      if (c === m[y][x + 1] && c === m[y + 1][x] && c === m[y + 1][x + 1]) pontos += 3
    }
  }
  let escuros = 0
  for (const linha of m) for (const c of linha) if (c) escuros++
  const totalModulos = n * n
  pontos += (Math.ceil(Math.abs(escuros * 20 - totalModulos * 10) / totalModulos) - 1) * 10
  return pontos
}

export type QrCode = { versao: number; mascara: number; modulos: boolean[][] }

/** Monta o QR Code do texto. `mascaraFixa` só serve aos testes. */
export function gerarQrCode(texto: string, mascaraFixa?: number): QrCode {
  const bytes = Array.from(new TextEncoder().encode(texto))
  let versao = 1
  // Cabeçalho: 4 bits do modo + 8 ou 16 do comprimento.
  while (versao <= 40 && bytes.length * 8 + 4 + (versao <= 9 ? 8 : 16) > capacidadeEmBytes(versao) * 8) versao++
  if (versao > 40) throw new Error('Texto longo demais para um QR Code.')

  const n = versao * 4 + 17
  const modulos = Array.from({ length: n }, () => new Array<boolean>(n).fill(false))
  const fixo = Array.from({ length: n }, () => new Array<boolean>(n).fill(false))
  const fixar = (x: number, y: number, escuro: boolean) => {
    modulos[y][x] = escuro
    fixo[y][x] = true
  }

  // Linhas de sincronismo.
  for (let i = 0; i < n; i++) {
    fixar(6, i, i % 2 === 0)
    fixar(i, 6, i % 2 === 0)
  }
  // Três localizadores (com a borda clara em volta).
  for (const [cx, cy] of [
    [3, 3],
    [n - 4, 3],
    [3, n - 4],
  ]) {
    for (let dy = -4; dy <= 4; dy++) {
      for (let dx = -4; dx <= 4; dx++) {
        const x = cx + dx
        const y = cy + dy
        if (x < 0 || x >= n || y < 0 || y >= n) continue
        const d = Math.max(Math.abs(dx), Math.abs(dy))
        fixar(x, y, d !== 2 && d !== 4)
      }
    }
  }
  // Alinhamentos (menos nos cantos dos localizadores).
  const alinhamentos = posicoesDeAlinhamento(versao)
  alinhamentos.forEach((cy, i) => {
    alinhamentos.forEach((cx, j) => {
      const ultimo = alinhamentos.length - 1
      if ((i === 0 && j === 0) || (i === 0 && j === ultimo) || (i === ultimo && j === 0)) return
      for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) fixar(cx + dx, cy + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1)
    })
  })

  const desenharFormato = (mascara: number) => {
    const bits = bitsDeFormato(mascara)
    const bit = (i: number) => ((bits >>> i) & 1) !== 0
    for (let i = 0; i <= 5; i++) fixar(8, i, bit(i))
    fixar(8, 7, bit(6))
    fixar(8, 8, bit(7))
    fixar(7, 8, bit(8))
    for (let i = 9; i < 15; i++) fixar(14 - i, 8, bit(i))
    for (let i = 0; i < 8; i++) fixar(n - 1 - i, 8, bit(i))
    for (let i = 8; i < 15; i++) fixar(8, n - 15 + i, bit(i))
    fixar(8, n - 8, true)
  }
  desenharFormato(0) // reserva os módulos; o valor certo entra depois de escolher a máscara
  if (versao >= 7) {
    const bits = bitsDeVersao(versao)
    for (let i = 0; i < 18; i++) {
      const escuro = ((bits >>> i) & 1) !== 0
      const a = n - 11 + (i % 3)
      const b = Math.floor(i / 3)
      fixar(a, b, escuro)
      fixar(b, a, escuro)
    }
  }

  // Dados em zigue-zague, de baixo para cima, da direita para a esquerda.
  const codewords = codewordsDoTexto(bytes, versao)
  let indice = 0
  for (let direita = n - 1; direita >= 1; direita -= 2) {
    if (direita === 6) direita = 5
    for (let vertical = 0; vertical < n; vertical++) {
      for (let j = 0; j < 2; j++) {
        const x = direita - j
        const sobe = ((direita + 1) & 2) === 0
        const y = sobe ? n - 1 - vertical : vertical
        if (!fixo[y][x] && indice < codewords.length * 8) {
          modulos[y][x] = ((codewords[indice >>> 3] >>> (7 - (indice & 7))) & 1) !== 0
          indice++
        }
      }
    }
  }

  const aplicar = (mascara: number) => {
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (!fixo[y][x] && MASCARAS[mascara](x, y)) modulos[y][x] = !modulos[y][x]
  }
  let escolhida = mascaraFixa ?? -1
  if (escolhida < 0) {
    let menor = Infinity
    for (let m = 0; m < 8; m++) {
      aplicar(m)
      desenharFormato(m)
      const p = pontuacao(modulos)
      if (p < menor) {
        menor = p
        escolhida = m
      }
      aplicar(m) // desfaz
    }
  }
  aplicar(escolhida)
  desenharFormato(escolhida)
  return { versao, mascara: escolhida, modulos }
}

/** O QR Code em SVG (um <path> só), com a margem clara que os leitores pedem. */
export function qrCodeEmSvg(texto: string, margem = 4): string {
  const { modulos } = gerarQrCode(texto)
  const n = modulos.length
  const lado = n + margem * 2
  let caminho = ''
  modulos.forEach((linha, y) => {
    linha.forEach((escuro, x) => {
      if (escuro) caminho += `M${x + margem},${y + margem}h1v1h-1z`
    })
  })
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${lado} ${lado}" shape-rendering="crispEdges"><rect width="${lado}" height="${lado}" fill="#fff"/><path d="${caminho}" fill="#000"/></svg>`
}
