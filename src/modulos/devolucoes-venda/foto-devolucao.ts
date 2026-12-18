import { mkdir, readFile, unlink, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { z } from 'zod'
import { ErroDaAplicacao } from '../../compartilhado/erros/ErroDaAplicacao.js'

const id = z.string().uuid()
export const fotoDevolucaoEsquema = z.object({
  mimeType: z.enum(['image/jpeg', 'image/png']),
  base64: z.string().min(4).max(4194304),
}).strict()
type Arquivo = { companyId: string; devolucaoId: string; fotoId: string }

function caminhoFoto({ companyId, devolucaoId, fotoId }: Arquivo) {
  if (![companyId, devolucaoId, fotoId].every((valor) => id.safeParse(valor).success)) {
    throw new ErroDaAplicacao('Foto não encontrada.', 404)
  }
  return path.join(process.cwd(), 'uploads', 'devolucoes-venda', companyId, devolucaoId, fotoId)
}

export function validarFotoDevolucao(foto: z.output<typeof fotoDevolucaoEsquema>) {
  const bytes = Buffer.from(foto.base64, 'base64')
  const assinatura = foto.mimeType === 'image/jpeg' ? Buffer.from([255, 216, 255]) : Buffer.from([137,80,78,71,13,10,26,10])
  if (bytes.length <= assinatura.length || bytes.length > 3145728 ||
      !bytes.subarray(0, assinatura.length).equals(assinatura) || bytes.toString('base64') !== foto.base64) {
    throw new ErroDaAplicacao('Envie uma foto JPG ou PNG válida de até 3 MB.', 400)
  }
  return bytes
}

export async function salvarFotoDevolucao(chave: Arquivo, foto: Buffer) {
  const arquivo = caminhoFoto(chave)
  await mkdir(path.dirname(arquivo), { recursive: true, mode: 0o700 })
  await writeFile(arquivo, foto, { flag: 'wx', mode: 0o600 })
}

export async function lerFotoDevolucao(chave: Arquivo) {
  try {
    return await readFile(caminhoFoto(chave))
  } catch (erro) {
    if ((erro as NodeJS.ErrnoException).code !== 'ENOENT') throw erro
    throw new ErroDaAplicacao('Foto não encontrada.', 404)
  }
}

export async function removerFotoDevolucao(chave: Arquivo) {
  try { await unlink(caminhoFoto(chave)) } catch (erro) {
    if ((erro as NodeJS.ErrnoException).code !== 'ENOENT') throw erro
  }
}
