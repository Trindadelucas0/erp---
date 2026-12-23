/**
 * Anexos de um registro (uma peça só para todas as telas):
 *
 *   GET    /:recurso/:id/:acao                      → { anexos }
 *   POST   /:recurso/:id/:acao                      → { nomeArquivo, mimeType, base64Arquivo } → { anexo }
 *   GET    /:recurso/:id/:acao/:anexoId/download    → o arquivo
 *   DELETE /:recurso/:id/:acao/:anexoId             → apaga só o anexo (nunca o registro)
 *
 * :acao é "anexos" em contas a pagar, contas a receber e orçamentos, e "anexos-fornecedor" no pedido de compra.
 *
 * O arquivo fica em dados/anexos (entra na cópia diária) com o id do anexo como nome; o nome que a
 * pessoa deu só é usado para baixar. No banco ficam os dados do anexo, na coleção "anexos", fora do
 * registro: as listas não ficam pesadas e a gravação do registro não apaga anexo.
 * Quem pode: lib/autorizacao.ts (ler = a tela do registro; anexar e excluir = "Editar").
 */
import { promises as fs } from 'fs'
import path from 'path'
import { alterarBanco, colecao, lerBanco, novoId, type Banco, type Registro } from '@/lib/servidor/banco-json'
import { MIME_TIPOS_ANEXO_FORNECEDOR } from '@/lib/anexo-fornecedor'
import { ErroLogistica } from '@/lib/servidor/logistica'
import { donoDoOrcamento, ehVendedorRestrito } from '@/lib/servidor/vendas-gestao'

const MB = 1024 * 1024
const FOTO_OU_PDF = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp']
const MAXIMO_POR_REGISTRO = 20

type Regra = { colecao: string; acao: string; tipos: readonly string[]; tiposEscritos: string; limiteMb: number }

const REGRAS: Record<string, Regra> = {
  'contas-a-pagar': { colecao: 'contasAPagar', acao: 'anexos', tipos: FOTO_OU_PDF, tiposEscritos: 'PDF, JPG, PNG ou WEBP', limiteMb: 2 },
  'contas-a-receber': { colecao: 'contasAReceber', acao: 'anexos', tipos: FOTO_OU_PDF, tiposEscritos: 'PDF, JPG, PNG ou WEBP', limiteMb: 2 },
  orcamentos: { colecao: 'orcamentos', acao: 'anexos', tipos: FOTO_OU_PDF, tiposEscritos: 'PDF, JPG, PNG ou WEBP', limiteMb: 2 },
  'pedidos-compra': {
    colecao: 'pedidosCompra',
    acao: 'anexos-fornecedor',
    tipos: MIME_TIPOS_ANEXO_FORNECEDOR,
    tiposEscritos: 'PDF, XLSX, XLS ou CSV',
    limiteMb: 5,
  },
}

const PASTA = path.join(process.cwd(), 'dados', 'anexos')
const caminhoDo = (anexo: Registro) => path.join(PASTA, String(anexo.id).replace(/[^0-9a-z-]/gi, ''))

type Resposta = { corpo: unknown; status?: number } | { arquivo: { conteudo: Buffer; nome: string; mimeType: string } }
const falha = (mensagem: string, status = 400) => ({ corpo: { mensagem }, status })

/** Nome para mostrar e baixar: sem pasta, sem caractere de controle, com tamanho limitado (mantém a extensão). */
export function nomeDeArquivoSeguro(nome: unknown): string {
  const limpo = String(nome ?? '')
    .replace(/[\u0000-\u001f\u007f\\/:*?"<>|]/g, '_')
    .replace(/^[.\s]+/, '')
    .trim()
  if (limpo.length <= 120) return limpo || 'arquivo'
  const extensao = /\.[a-z0-9]{1,5}$/i.exec(limpo)?.[0] ?? ''
  return limpo.slice(0, 120 - extensao.length) + extensao
}

/** O conteúdo é mesmo do tipo informado (o nome e o tipo vêm de fora e podem mentir). */
export function conteudoConfere(conteudo: Buffer, tipo: string): boolean {
  const inicio = conteudo.subarray(0, 12)
  const hex = inicio.toString('hex')
  switch (tipo) {
    case 'application/pdf':
      return conteudo.subarray(0, 1024).includes('%PDF-')
    case 'image/jpeg':
      return hex.startsWith('ffd8ff')
    case 'image/png':
      return hex.startsWith('89504e47')
    case 'image/webp':
      return inicio.toString('latin1', 0, 4) === 'RIFF' && inicio.toString('latin1', 8, 12) === 'WEBP'
    case 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet':
      return hex.startsWith('504b0304')
    case 'application/vnd.ms-excel':
      // O Windows informa este tipo também para CSV.
      return hex.startsWith('d0cf11e0') || !conteudo.includes(0)
    case 'text/csv':
      return !conteudo.includes(0)
    default:
      return false
  }
}

// ─── Foto do comprovante de entrega ──────────────────────────────────────────

const LIMITE_FOTO_BYTES = 1 * MB

/** Grava a foto (data URL JPEG, já reduzida no celular) e devolve o id do arquivo. */
export async function guardarFotoDaEntrega(dataUrl: string): Promise<string> {
  const base64 = /^data:image\/jpeg;base64,([A-Za-z0-9+/]+=*)$/.exec(dataUrl)?.[1] ?? ''
  const conteudo = Buffer.from(base64, 'base64')
  if (!conteudo.length || conteudo.length > LIMITE_FOTO_BYTES || !conteudoConfere(conteudo, 'image/jpeg')) throw new ErroLogistica('A foto não pôde ser lida. Tire de novo.')
  const id = novoId()
  await fs.mkdir(PASTA, { recursive: true })
  await fs.writeFile(caminhoDo({ id }), conteudo)
  return id
}

export const apagarFotoDaEntrega = (id: string) => fs.unlink(caminhoDo({ id })).catch(() => undefined)

export async function lerFotoDaEntrega(id: string | null | undefined): Promise<Buffer | null> {
  return id ? fs.readFile(caminhoDo({ id })).catch(() => null) : null
}

const doRegistro = (banco: Banco, colecaoDoRegistro: string, id: string) =>
  colecao(banco, 'anexos').filter((a) => a.colecao === colecaoDoRegistro && a.registroId === id)

/** Como o anexo sai para a tela (do mais novo para o mais antigo). */
function paraTela(anexo: Registro) {
  return {
    id: anexo.id,
    nomeArquivo: anexo.nomeArquivo,
    mimeType: anexo.mimeType,
    tamanhoBytes: anexo.tamanhoBytes,
    createdAt: anexo.createdAt,
    enviadoEm: anexo.createdAt,
    usuario: anexo.usuario ?? null,
    ...(anexo.colecao === 'pedidosCompra'
      ? {
          tipoAnexo: 'documento_fornecedor',
          anexoOrigemId: null,
          conferidoEm: anexo.conferidoEm ?? null,
          statusConferencia: anexo.statusConferencia ?? 'pendente',
          motivoAjuste: anexo.motivoAjuste ?? null,
          relatorioConferencia: null,
        }
      : {}),
  }
}

/** Pedido de compra com os documentos do fornecedor (só os dados, sem o arquivo). */
export function comAnexosDoPedido(banco: Banco, pedido: Registro): Registro {
  return { ...pedido, anexosFornecedor: doRegistro(banco, 'pedidosCompra', String(pedido.id)).map(paraTela).reverse() }
}

/** Anexo de um pedido de compra, para aprovar ou pedir ajuste. */
export function anexoDoPedido(banco: Banco, pedidoId: string, anexoId: string): Registro | undefined {
  return doRegistro(banco, 'pedidosCompra', pedidoId).find((a) => a.id === anexoId)
}

export const documentosDoPedido = (banco: Banco, pedidoId: string) => doRegistro(banco, 'pedidosCompra', pedidoId)

/** Registro excluído: os anexos dele saem junto. */
export async function apagarAnexosDoRegistro(segmentos: string[]): Promise<void> {
  const [recurso, id, acao] = segmentos
  const regra = REGRAS[recurso]
  if (!regra || !id || acao) return
  if (!doRegistro(await lerBanco(), regra.colecao, id).length) return
  const apagados = await alterarBanco((banco) => {
    const lista = doRegistro(banco, regra.colecao, id)
    banco.anexos = colecao(banco, 'anexos').filter((a) => !lista.includes(a))
    return lista
  })
  await Promise.all(apagados.map((a) => fs.unlink(caminhoDo(a)).catch(() => undefined)))
}

/** Situação em que o registro não aceita mais mudança nos anexos, ou ''. */
function travaDoRegistro(recurso: string, registro: Registro): string {
  if (registro.status !== 'cancelado') return ''
  return recurso === 'pedidos-compra' ? 'O pedido de compra está cancelado: os documentos ficam só para consulta.' : 'O registro está cancelado: os anexos ficam só para consulta.'
}

/** Devolve null quando a rota não é de anexo. */
export async function tratarAnexos(metodo: string, segmentos: string[], corpo: Record<string, unknown>, usuario: Registro): Promise<Resposta | null> {
  const [recurso, id, acao, anexoId, extra] = segmentos
  const regra = REGRAS[recurso]
  if (!regra || !id || acao !== regra.acao || segmentos.length > 5) return null
  // Aprovar documento e pedir ajuste são do pedido de compra (lib/servidor/pedido-compra-envio.ts).
  if (extra && extra !== 'download') return null

  const achar = (banco: Banco) => {
    const registro = colecao(banco, regra.colecao).find((r) => r.id === id)
    if (!registro) return null
    // Vendedor com escopo "só os meus" não abre os anexos do orçamento de outro.
    if (recurso === 'orcamentos' && ehVendedorRestrito(banco, usuario) && donoDoOrcamento(registro) !== usuario.id) return null
    return registro
  }
  const naoAchado = () => falha('Registro não encontrado.', 404)

  if (metodo === 'GET') {
    const banco = await lerBanco()
    if (!achar(banco)) return naoAchado()
    const anexos = doRegistro(banco, regra.colecao, id)
    if (!anexoId) return { corpo: { anexos: anexos.map(paraTela).reverse() } }
    const anexo = anexos.find((a) => a.id === anexoId)
    if (!anexo) return falha('Anexo não encontrado.', 404)
    if (extra !== 'download') return { corpo: { anexo: paraTela(anexo) } }
    try {
      return { arquivo: { conteudo: await fs.readFile(caminhoDo(anexo)), nome: String(anexo.nomeArquivo), mimeType: String(anexo.mimeType) } }
    } catch {
      return falha('O arquivo não está mais no servidor.', 404)
    }
  }

  if (metodo === 'POST' && !anexoId) {
    const mimeType = String(corpo.mimeType ?? '').toLowerCase()
    const base64 = String(corpo.base64Arquivo ?? '').replace(/^data:[^,]*,/, '').replace(/\s/g, '')
    // O arquivo não vai para o registro de auditoria: lá ficam o nome, o tipo e quem anexou.
    delete corpo.base64Arquivo
    if (!regra.tipos.includes(mimeType)) return falha(`Tipo de arquivo não permitido. Envie ${regra.tiposEscritos}.`)
    if (!base64 || !/^[A-Za-z0-9+/]+=*$/.test(base64)) return falha('O arquivo está vazio ou não pôde ser lido. Escolha de novo.')
    if ((base64.length * 3) / 4 > regra.limiteMb * MB * 1.01) return falha(`O arquivo passa de ${regra.limiteMb} MB. Envie um arquivo menor.`, 413)
    const conteudo = Buffer.from(base64, 'base64')
    if (!conteudoConfere(conteudo, mimeType)) return falha(`O conteúdo do arquivo não confere com o tipo dele. Envie ${regra.tiposEscritos}.`)

    const anexo: Registro = {
      id: novoId(),
      colecao: regra.colecao,
      registroId: id,
      nomeArquivo: nomeDeArquivoSeguro(corpo.nomeArquivo),
      mimeType,
      tamanhoBytes: conteudo.length,
      createdAt: new Date().toISOString(),
      usuario: { id: String(usuario.id), name: String(usuario.nome ?? '') },
    }
    await fs.mkdir(PASTA, { recursive: true })
    await fs.writeFile(caminhoDo(anexo), conteudo)
    const recusa = await alterarBanco((banco) => {
      const registro = achar(banco)
      if (!registro) return naoAchado()
      const trava = travaDoRegistro(recurso, registro)
      if (trava) return falha(trava, 409)
      if (doRegistro(banco, regra.colecao, id).length >= MAXIMO_POR_REGISTRO) return falha(`No máximo ${MAXIMO_POR_REGISTRO} anexos por registro. Exclua um antes.`, 409)
      colecao(banco, 'anexos').push(anexo)
      return null
    }).catch(async (e) => {
      await fs.unlink(caminhoDo(anexo)).catch(() => undefined)
      throw e
    })
    if (recusa) {
      await fs.unlink(caminhoDo(anexo)).catch(() => undefined)
      return recusa
    }
    return { corpo: { anexo: paraTela(anexo) }, status: 201 }
  }

  if (metodo === 'DELETE' && anexoId && !extra) {
    const resultado = await alterarBanco((banco) => {
      const registro = achar(banco)
      if (!registro) return naoAchado()
      const trava = travaDoRegistro(recurso, registro)
      if (trava) return falha(trava, 409)
      const anexos = colecao(banco, 'anexos')
      const indice = anexos.findIndex((a) => a.id === anexoId && a.registroId === id && a.colecao === regra.colecao)
      if (indice < 0) return falha('Anexo não encontrado.', 404)
      if (anexos[indice].statusConferencia === 'aprovado') return falha('Este documento já foi aprovado e não pode ser excluído.', 409)
      return { removido: anexos.splice(indice, 1)[0] }
    })
    if (!('removido' in resultado)) return resultado
    await fs.unlink(caminhoDo(resultado.removido)).catch(() => undefined)
    return { corpo: { ok: true } }
  }

  return falha('Esta ação não existe para os anexos. Nada foi gravado.', 404)
}
