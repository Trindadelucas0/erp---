/**
 * Reduz a foto no navegador antes de mandar: lado maior de até 640 px, JPEG qualidade 0,6
 * (costuma ficar entre 30 e 80 KB). Se ainda passar do limite, reduz mais.
 */
import { TAMANHO_MAXIMO_FOTO } from '@/lib/devolucoes'

export const LADO_MAXIMO_FOTO = 640

/** Novo tamanho mantendo a proporção, com o lado maior até `maximo`. */
export function dimensoesReduzidas(largura: number, altura: number, maximo = LADO_MAXIMO_FOTO): { largura: number; altura: number } {
  if (largura <= 0 || altura <= 0) return { largura: 0, altura: 0 }
  const escala = Math.min(1, maximo / Math.max(largura, altura))
  return { largura: Math.round(largura * escala), altura: Math.round(altura * escala) }
}

function carregarImagem(arquivo: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(arquivo)
    const img = new Image()
    img.onload = () => {
      URL.revokeObjectURL(url)
      resolve(img)
    }
    img.onerror = () => {
      URL.revokeObjectURL(url)
      reject(new Error('Não foi possível ler a foto. Tire de novo.'))
    }
    img.src = url
  })
}

export async function reduzirFoto(arquivo: File): Promise<string> {
  if (!arquivo.type.startsWith('image/')) throw new Error('Escolha uma imagem (foto da mercadoria).')
  const img = await carregarImagem(arquivo)
  for (const [lado, qualidade] of [
    [LADO_MAXIMO_FOTO, 0.6],
    [480, 0.5],
    [360, 0.45],
  ] as const) {
    const { largura, altura } = dimensoesReduzidas(img.naturalWidth, img.naturalHeight, lado)
    const canvas = document.createElement('canvas')
    canvas.width = largura
    canvas.height = altura
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('Este navegador não consegue reduzir a foto.')
    ctx.drawImage(img, 0, 0, largura, altura)
    const dataUrl = canvas.toDataURL('image/jpeg', qualidade)
    if (dataUrl.length <= TAMANHO_MAXIMO_FOTO) return dataUrl
  }
  throw new Error('A foto ficou grande demais mesmo reduzida. Tire de novo, mais perto da mercadoria.')
}
