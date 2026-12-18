import { mkdir, open, readFile, unlink } from 'node:fs/promises'
import path from 'node:path'
import { z } from 'zod'
import { ErroDaAplicacao } from '../../compartilhado/erros/ErroDaAplicacao.js'

export const tiposDocumento = [
  'rg', 'cpf', 'ctps', 'titulo', 'certidao', 'divorcio', 'certidao_filhos', 'cpf_dependentes',
  'escolaridade_filhos', 'vacinacao_filhos', 'residencia', 'escolaridade', 'aso', 'foto',
] as const

const formatos = {
  'application/pdf': { assinatura: Buffer.from('%PDF-'), limite: 5 * 1024 * 1024 },
  'image/jpeg': { assinatura: Buffer.from([0xff, 0xd8, 0xff]), limite: 3 * 1024 * 1024 },
  'image/png': { assinatura: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), limite: 3 * 1024 * 1024 },
}

export const esquemaArquivoAdmissao = z.object({
  tipoDocumento: z.enum(tiposDocumento),
  nomeOriginal: z.string().trim().min(1).max(180).regex(/^[^/\\\u0000-\u001f\u007f]+$/u),
  mimeType: z.enum(['application/pdf', 'image/jpeg', 'image/png']),
  base64: z.string().min(4).max(7_000_000),
}).strict()

export function validarBytesAnexo(dados: z.output<typeof esquemaArquivoAdmissao>) {
  const arquivo = Buffer.from(dados.base64, 'base64')
  const { assinatura, limite } = formatos[dados.mimeType]
  if (arquivo.length <= assinatura.length || arquivo.length > limite ||
      !arquivo.subarray(0, assinatura.length).equals(assinatura) || arquivo.toString('base64') !== dados.base64) {
    throw new ErroDaAplicacao('Envie um PDF, JPG ou PNG válido dentro do limite de tamanho.', 400)
  }
  if (dados.tipoDocumento === 'foto' && dados.mimeType === 'application/pdf') {
    throw new ErroDaAplicacao('Envie a foto em JPG ou PNG.', 400)
  }
  return arquivo
}

type ChaveArquivo = { companyId: string; admissaoId: string; id: string }

function caminhoAnexo({ companyId, admissaoId, id }: ChaveArquivo) {
  if (![companyId, admissaoId, id].every((valor) => z.string().uuid().safeParse(valor).success)) {
    throw new ErroDaAplicacao('Anexo não encontrado.', 404)
  }
  return path.join(process.cwd(), 'uploads', 'admissoes-rh', companyId, admissaoId, id)
}

export async function gravarAnexo(chave: ChaveArquivo, arquivo: Buffer) {
  const caminho = caminhoAnexo(chave)
  await mkdir(path.dirname(caminho), { recursive: true, mode: 0o700 })
  const descritor = await open(caminho, 'wx', 0o600)
  try {
    await descritor.writeFile(arquivo)
  } catch (erro) {
    await descritor.close()
    await removerAnexo(chave)
    throw erro
  }
  await descritor.close()
}

export async function lerAnexo(chave: ChaveArquivo) {
  try {
    return await readFile(caminhoAnexo(chave))
  } catch (erro) {
    if ((erro as NodeJS.ErrnoException).code !== 'ENOENT') throw erro
    throw new ErroDaAplicacao('Anexo não encontrado.', 404)
  }
}

export async function removerAnexo(chave: ChaveArquivo) {
  try {
    await unlink(caminhoAnexo(chave))
  } catch (erro) {
    if ((erro as NodeJS.ErrnoException).code !== 'ENOENT') throw erro
  }
}
