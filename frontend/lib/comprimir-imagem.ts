/**
 * Comprime a foto de um documento no próprio aparelho antes de enviar.
 * Reduz o maior lado para até 1600 px (ainda legível para conferir o documento) e
 * grava em JPEG com qualidade 0,75. Uma foto de celular de 3 a 8 MB costuma ficar
 * entre 200 e 500 KB. Só roda no navegador.
 */
export const LADO_MAXIMO_FOTO = 1600
export const QUALIDADE_FOTO = 0.75

export type FotoComprimida = { blob: Blob; nome: string; tipo: 'image/jpeg' }

async function decodificar(arquivo: File): Promise<{ largura: number; altura: number; desenhar: (ctx: CanvasRenderingContext2D, l: number, a: number) => void; liberar: () => void }> {
  if (typeof createImageBitmap === 'function') {
    try {
      // Respeita a orientação da foto (celular em pé/deitado).
      const bitmap = await createImageBitmap(arquivo, { imageOrientation: 'from-image' })
      return { largura: bitmap.width, altura: bitmap.height, desenhar: (ctx, l, a) => ctx.drawImage(bitmap, 0, 0, l, a), liberar: () => bitmap.close() }
    } catch {
      // Cai para o <img> abaixo.
    }
  }
  const url = URL.createObjectURL(arquivo)
  const img = new Image()
  await new Promise<void>((resolve, reject) => {
    img.onload = () => resolve()
    img.onerror = () => reject(new Error('imagem'))
    img.src = url
  }).catch(() => {
    URL.revokeObjectURL(url)
    throw new Error('Não foi possível ler esta foto. Tire outra foto ou envie em PDF.')
  })
  return { largura: img.naturalWidth, altura: img.naturalHeight, desenhar: (ctx, l, a) => ctx.drawImage(img, 0, 0, l, a), liberar: () => URL.revokeObjectURL(url) }
}

export async function comprimirFoto(arquivo: File): Promise<FotoComprimida> {
  const imagem = await decodificar(arquivo)
  try {
    if (!imagem.largura || !imagem.altura) throw new Error('Não foi possível ler esta foto. Tire outra foto ou envie em PDF.')
    const escala = Math.min(1, LADO_MAXIMO_FOTO / Math.max(imagem.largura, imagem.altura))
    const largura = Math.max(1, Math.round(imagem.largura * escala))
    const altura = Math.max(1, Math.round(imagem.altura * escala))
    const canvas = document.createElement('canvas')
    canvas.width = largura
    canvas.height = altura
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('Este navegador não conseguiu preparar a foto. Envie em PDF.')
    // Fundo branco: PNG com transparência não fica preto no JPEG.
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(0, 0, largura, altura)
    imagem.desenhar(ctx, largura, altura)
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', QUALIDADE_FOTO))
    if (!blob) throw new Error('Não foi possível comprimir a foto. Envie em PDF.')
    const nome = `${arquivo.name.replace(/\.[^.]+$/, '') || 'foto'}.jpg`
    return { blob, nome, tipo: 'image/jpeg' }
  } finally {
    imagem.liberar()
  }
}
