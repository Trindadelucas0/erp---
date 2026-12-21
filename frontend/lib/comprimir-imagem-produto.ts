/**
 * Foto de produto no navegador: recorte quadrado + compressão (Canvas, WebP ou JPEG).
 *
 * A foto principal mantém os pixels do recorte até 1600 px de lado: o peso cai pela qualidade,
 * não pelo tamanho. Só fotos maiores que isso são reduzidas (para 1600 px).
 */

const LIMITE_UPLOAD_BYTES = 25 * 1024 * 1024
const ALVO_MINIATURA_BYTES = 40 * 1024
const ALVO_PRINCIPAL_BYTES = 220 * 1024
const LADO_MINIATURA_PX = 256
export const LADO_MAXIMO_PRINCIPAL_PX = 1600
const QUALIDADE_INICIAL = 0.86
const QUALIDADE_MINIMA = 0.4
const PASSO_QUALIDADE = 0.06
/** Zoom máximo do recorte (3 = o quadrado pega um terço do lado menor da foto). */
export const ZOOM_MAXIMO_RECORTE = 3

export type ImagemComprimida = {
  dataUrl: string
  bytes: number
  largura: number
  altura: number
}

export type ResultadoCompressaoProduto = {
  principal: ImagemComprimida
  miniatura: ImagemComprimida
  tamanhoOriginal: number
  feedback: string
}

/** Quadrado dentro da foto original, em pixels da foto. */
export type RecorteQuadrado = { x: number; y: number; lado: number }

export function formatarTamanho(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1).replace('.', ',')} MB`
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`
  return `${bytes} B`
}

/** Mantém o quadrado dentro da foto (lado entre 1 px e o lado menor da foto). */
export function ajustarRecorte(recorte: RecorteQuadrado, largura: number, altura: number): RecorteQuadrado {
  const menor = Math.max(1, Math.min(largura, altura))
  const lado = Math.min(menor, Math.max(1, recorte.lado))
  return {
    lado,
    x: Math.min(Math.max(0, recorte.x), Math.max(0, largura - lado)),
    y: Math.min(Math.max(0, recorte.y), Math.max(0, altura - lado)),
  }
}

/** Recorte inicial: o maior quadrado possível, no centro da foto. */
export function recorteCentral(largura: number, altura: number): RecorteQuadrado {
  const lado = Math.max(1, Math.min(largura, altura))
  return { lado, x: (largura - lado) / 2, y: (altura - lado) / 2 }
}

/** Novo recorte para um zoom (1 = lado menor inteiro), mantendo o centro do recorte atual. */
export function recorteComZoom(atual: RecorteQuadrado, zoom: number, largura: number, altura: number): RecorteQuadrado {
  const z = Math.min(ZOOM_MAXIMO_RECORTE, Math.max(1, zoom))
  const lado = Math.min(largura, altura) / z
  const centroX = atual.x + atual.lado / 2
  const centroY = atual.y + atual.lado / 2
  return ajustarRecorte({ lado, x: centroX - lado / 2, y: centroY - lado / 2 }, largura, altura)
}

/** Lado da foto principal gravada: os pixels do recorte, até o máximo. */
export function ladoDeSaida(ladoRecorte: number): number {
  return Math.max(1, Math.min(LADO_MAXIMO_PRINCIPAL_PX, Math.round(ladoRecorte)))
}

export function validarArquivoDeFoto(file: { type: string; size: number }): string | null {
  if (!file.type.startsWith('image/')) return 'Selecione um arquivo de imagem (JPEG, PNG ou WebP).'
  if (file.size > LIMITE_UPLOAD_BYTES) {
    return `Arquivo muito grande (${formatarTamanho(file.size)}). Limite: ${formatarTamanho(LIMITE_UPLOAD_BYTES)}.`
  }
  return null
}

export function carregarImagemDeArquivo(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file)
    const img = new Image()
    img.onload = () => {
      URL.revokeObjectURL(url)
      resolve(img)
    }
    img.onerror = () => {
      URL.revokeObjectURL(url)
      reject(new Error('Não foi possível ler a imagem. Escolha um arquivo JPEG, PNG ou WebP.'))
    }
    img.src = url
  })
}

function bytesDoDataUrl(dataUrl: string): number {
  const virgula = dataUrl.indexOf(',')
  return Math.round((dataUrl.length - virgula - 1) * 0.75)
}

/** Desenha o recorte num quadrado de `lado` px e baixa a qualidade até caber no alvo de bytes. */
function comprimirRecorte(img: HTMLImageElement, recorte: RecorteQuadrado, lado: number, alvoBytes: number): ImagemComprimida {
  const canvas = document.createElement('canvas')
  canvas.width = lado
  canvas.height = lado
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Este navegador não consegue preparar a foto (Canvas indisponível).')
  // Fundo branco: PNG com transparência não vira preto.
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, lado, lado)
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(img, recorte.x, recorte.y, recorte.lado, recorte.lado, 0, 0, lado, lado)

  // WebP pesa menos na mesma qualidade; navegador que não gera WebP devolve PNG e cai no JPEG.
  const tipo = canvas.toDataURL('image/webp', QUALIDADE_INICIAL).startsWith('data:image/webp') ? 'image/webp' : 'image/jpeg'
  let qualidade = QUALIDADE_INICIAL
  let dataUrl = canvas.toDataURL(tipo, qualidade)
  while (bytesDoDataUrl(dataUrl) > alvoBytes && qualidade - PASSO_QUALIDADE >= QUALIDADE_MINIMA - 1e-9) {
    qualidade -= PASSO_QUALIDADE
    dataUrl = canvas.toDataURL(tipo, qualidade)
  }
  return { dataUrl, bytes: bytesDoDataUrl(dataUrl), largura: lado, altura: lado }
}

/** Recorta a foto em quadrado e gera a principal e a miniatura já comprimidas. */
export function comprimirFotoRecortada(img: HTMLImageElement, recorte: RecorteQuadrado, tamanhoOriginal: number): ResultadoCompressaoProduto {
  const r = ajustarRecorte(recorte, img.naturalWidth || img.width, img.naturalHeight || img.height)
  const lado = ladoDeSaida(r.lado)
  const principal = comprimirRecorte(img, r, lado, ALVO_PRINCIPAL_BYTES)
  const miniatura = comprimirRecorte(img, r, Math.min(LADO_MINIATURA_PX, lado), ALVO_MINIATURA_BYTES)
  const resolucao = r.lado > LADO_MAXIMO_PRINCIPAL_PX + 0.5 ? `limitada a ${LADO_MAXIMO_PRINCIPAL_PX} px` : 'resolução mantida'
  const origem = tamanhoOriginal > 0 ? `${formatarTamanho(tamanhoOriginal)} → ` : ''
  return {
    principal,
    miniatura,
    tamanhoOriginal,
    feedback: `${origem}${formatarTamanho(principal.bytes)} · ${lado} × ${lado} px (${resolucao})`,
  }
}

/** Sem ajuste manual: recorte quadrado no centro da foto. */
export async function comprimirImagemProduto(file: File): Promise<ResultadoCompressaoProduto> {
  const problema = validarArquivoDeFoto(file)
  if (problema) throw new Error(problema)
  const img = await carregarImagemDeArquivo(file)
  return comprimirFotoRecortada(img, recorteCentral(img.naturalWidth, img.naturalHeight), file.size)
}
