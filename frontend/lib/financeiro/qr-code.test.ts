import { describe, expect, it } from 'vitest'
import { bitsDeFormato, bitsDeVersao, capacidadeEmBytes, correcaoReedSolomon, gerarQrCode, qrCodeEmSvg } from '@/lib/financeiro/qr-code'

// Um "copia e cola" de Pix com o tamanho dos de verdade (não existe em banco nenhum).
const PIX =
  '00020101021226930014br.gov.bcb.pix2571spi-qrcode.bancointer.com.br/spi/pj/v2/cobv/0123456789abcdef0123456789abcdef5204000053039865406123.455802BR5913EMPRESA TESTE6008BRASILIA62070503***6304ABCD'

/** Leitor mínimo, escrito à parte do gerador: desenhos fixos → formato → máscara → codewords → texto. */
function lerQrCode(m: boolean[][]): { texto: string; mascara: number; versao: number } {
  const n = m.length
  const versao = (n - 17) / 4
  const fixo = Array.from({ length: n }, () => new Array<boolean>(n).fill(false))
  const marcar = (x0: number, y0: number, x1: number, y1: number) => {
    for (let y = Math.max(0, y0); y <= Math.min(n - 1, y1); y++) for (let x = Math.max(0, x0); x <= Math.min(n - 1, x1); x++) fixo[y][x] = true
  }
  marcar(0, 0, 8, 8)
  marcar(n - 8, 0, n - 1, 8)
  marcar(0, n - 8, 8, n - 1)
  marcar(6, 0, 6, n - 1)
  marcar(0, 6, n - 1, 6)
  if (versao >= 2) {
    const quantidade = Math.floor(versao / 7) + 2
    const passo = versao === 32 ? 26 : Math.ceil((versao * 4 + 4) / (quantidade * 2 - 2)) * 2
    const pos = [6]
    for (let p = n - 7; pos.length < quantidade; p -= passo) pos.splice(1, 0, p)
    for (const cy of pos) {
      for (const cx of pos) {
        const canto = (cx === 6 && cy === 6) || (cx === 6 && cy === n - 7) || (cx === n - 7 && cy === 6)
        if (!canto) marcar(cx - 2, cy - 2, cx + 2, cy + 2)
      }
    }
  }
  if (versao >= 7) {
    marcar(n - 11, 0, n - 9, 5)
    marcar(0, n - 11, 5, n - 9)
  }

  // Formato: os 15 bits em volta do localizador de cima à esquerda.
  const posicoes: [number, number][] = [
    [8, 0], [8, 1], [8, 2], [8, 3], [8, 4], [8, 5], [8, 7], [8, 8], [7, 8], [5, 8], [4, 8], [3, 8], [2, 8], [1, 8], [0, 8],
  ]
  const formato = posicoes.reduce((v, [x, y], i) => v | ((m[y][x] ? 1 : 0) << i), 0)
  const mascara = [0, 1, 2, 3, 4, 5, 6, 7].find((k) => bitsDeFormato(k) === formato)
  if (mascara === undefined) throw new Error('formato ilegível')
  const mascaras: ((x: number, y: number) => boolean)[] = [
    (x, y) => (x + y) % 2 === 0,
    (_x, y) => y % 2 === 0,
    (x) => x % 3 === 0,
    (x, y) => (x + y) % 3 === 0,
    (x, y) => (Math.floor(y / 2) + Math.floor(x / 3)) % 2 === 0,
    (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
    (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0,
    (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
  ]

  const bits: number[] = []
  let sobe = true
  for (let coluna = n - 1; coluna >= 1; coluna -= 2) {
    if (coluna === 6) coluna = 5
    for (let passo = 0; passo < n; passo++) {
      const y = sobe ? n - 1 - passo : passo
      for (const x of [coluna, coluna - 1]) {
        if (fixo[y][x]) continue
        bits.push((m[y][x] !== mascaras[mascara](x, y)) ? 1 : 0)
      }
    }
    sobe = !sobe
  }
  const codewords: number[] = []
  for (let i = 0; i + 8 <= bits.length; i += 8) codewords.push(bits.slice(i, i + 8).reduce((v, b) => (v << 1) | b, 0))

  // Desfaz a intercalação (tabelas do nível M escritas aqui de novo, só para as versões do teste).
  const blocosPorVersao: Record<number, [number, number]> = {
    1: [1, 10], 2: [1, 16], 3: [1, 26], 4: [2, 18], 5: [2, 24], 6: [4, 16], 7: [4, 18], 8: [4, 22], 9: [5, 22], 10: [5, 26], 11: [5, 30], 12: [8, 22], 13: [9, 22],
  }
  const [blocos, ecc] = blocosPorVersao[versao]
  const total = codewords.length
  const curtos = blocos - (total % blocos)
  const dadosCurto = Math.floor(total / blocos) - ecc
  const partes = Array.from({ length: blocos }, () => ({ dados: [] as number[], correcao: [] as number[] }))
  let k = 0
  for (let i = 0; i < dadosCurto + 1; i++) {
    for (let j = 0; j < blocos; j++) {
      if (i === dadosCurto && j < curtos) continue
      partes[j].dados.push(codewords[k++])
    }
  }
  for (let i = 0; i < ecc; i++) for (let j = 0; j < blocos; j++) partes[j].correcao.push(codewords[k++])
  // Cada bloco tem de bater com a correção de erro recalculada.
  for (const parte of partes) expect(correcaoReedSolomon(parte.dados, ecc)).toEqual(parte.correcao)

  const dados = partes.flatMap((p) => p.dados)
  const fluxo = dados.flatMap((b) => [7, 6, 5, 4, 3, 2, 1, 0].map((i) => (b >>> i) & 1))
  const ler = (inicio: number, tamanho: number) => fluxo.slice(inicio, inicio + tamanho).reduce((v, b) => (v << 1) | b, 0)
  expect(ler(0, 4)).toBe(0b0100)
  const bitsDoTamanho = versao <= 9 ? 8 : 16
  const tamanho = ler(4, bitsDoTamanho)
  const bytes = Array.from({ length: tamanho }, (_, i) => ler(4 + bitsDoTamanho + i * 8, 8))
  return { texto: new TextDecoder().decode(new Uint8Array(bytes)), mascara, versao }
}

describe('QR Code', () => {
  it('correção de erro confere com o exemplo conhecido do padrão (HELLO WORLD, 1-M)', () => {
    const dados = [32, 91, 11, 120, 209, 114, 220, 77, 67, 64, 236, 17, 236, 17, 236, 17]
    expect(correcaoReedSolomon(dados, 10)).toEqual([196, 35, 39, 119, 235, 215, 231, 226, 93, 23])
  })

  it('formato e versão conferem com os valores tabelados', () => {
    expect(bitsDeFormato(0)).toBe(0b101010000010010)
    expect(bitsDeFormato(5)).toBe(0b100000011001110)
    expect(bitsDeVersao(7)).toBe(0x07c94)
    expect(bitsDeVersao(12)).toBe(0x0c762)
  })

  it('capacidade em bytes do nível M', () => {
    expect(capacidadeEmBytes(1)).toBe(16)
    expect(capacidadeEmBytes(2)).toBe(28)
    expect(capacidadeEmBytes(10)).toBe(216)
    expect(capacidadeEmBytes(40)).toBe(2334)
  })

  it('escolhe a menor versão em que o texto cabe', () => {
    expect(gerarQrCode('a'.repeat(14)).versao).toBe(1) // 16 bytes − 12 bits de cabeçalho
    expect(gerarQrCode('a'.repeat(15)).versao).toBe(2)
    expect(gerarQrCode('a'.repeat(180)).versao).toBe(9)
    expect(gerarQrCode('a'.repeat(181)).versao).toBe(10)
    expect(() => gerarQrCode('a'.repeat(3000))).toThrow()
  })

  it('o que é gerado é lido de volta, em todas as máscaras e em vários tamanhos', () => {
    for (const texto of ['Pix', 'ç á ü — acentos', 'a'.repeat(100), 'b'.repeat(150), PIX, 'c'.repeat(250), 'd'.repeat(320)]) {
      for (let mascara = 0; mascara < 8; mascara++) {
        const qr = gerarQrCode(texto, mascara)
        expect(qr.modulos.length).toBe(qr.versao * 4 + 17)
        const lido = lerQrCode(qr.modulos)
        expect(lido.mascara).toBe(mascara)
        expect(lido.texto).toBe(texto)
      }
    }
  })

  it('tem os três localizadores, o módulo escuro fixo e a máscara escolhida sozinha é legível', () => {
    const { modulos, versao } = gerarQrCode(PIX)
    const n = modulos.length
    expect(versao).toBeGreaterThanOrEqual(9)
    for (const [x, y] of [[0, 0], [n - 7, 0], [0, n - 7]]) {
      expect(modulos[y].slice(x, x + 7)).toEqual([true, true, true, true, true, true, true])
      expect(modulos[y + 1].slice(x, x + 7)).toEqual([true, false, false, false, false, false, true])
      expect(modulos[y + 3].slice(x, x + 7)).toEqual([true, false, true, true, true, false, true])
    }
    expect(modulos[n - 8][8]).toBe(true)
    expect(lerQrCode(modulos).texto).toBe(PIX)
  })

  it('o SVG tem a margem clara e um quadrado por módulo escuro', () => {
    const svg = qrCodeEmSvg('Pix')
    expect(svg).toContain('viewBox="0 0 29 29"')
    const escuros = gerarQrCode('Pix').modulos.flat().filter(Boolean).length
    expect(svg.match(/h1v1h-1z/g)?.length).toBe(escuros)
  })
})
