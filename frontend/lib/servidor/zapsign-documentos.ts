/**
 * Contratos de clientes enviados para assinatura na ZapSign (PDF pronto, escolhido na tela).
 *
 *   GET  /zapsign/documentos              → { documentos } enviados, mais recentes primeiro
 *   POST /zapsign/documentos              → { nomeDocumento, clienteId, base64Pdf } envia ao e-mail do cliente
 *   POST /zapsign/documentos/sincronizar  → busca a situação dos que ainda não terminaram
 *
 * Só o Administrador. O PDF não é guardado aqui (fica na ZapSign) e o cadastro do cliente não muda:
 * o contrato pendente não impede a venda.
 */
import { clienteLiberadoParaVenda } from '@/lib/status-cliente'
import { alterarBanco, colecao, lerBanco, novoId, type Registro } from '@/lib/servidor/banco-json'
import { configZapsign, consultarDocumentoZapsign, criarDocumentoZapsign, type DocumentoZapsign } from '@/lib/servidor/zapsign'

type Resposta = { corpo: unknown; status?: number }
const falha = (mensagem: string, status = 400): Resposta => ({ corpo: { mensagem }, status })

type DocumentoSalvo = {
  id: string
  tokenZapsign: string
  nomeDocumento: string
  clienteId: string
  /** pending, signed, refused, expired ou deleted. */
  status: string
  sandbox: boolean
  signatarioNome: string
  signatarioEmail: string
  linkAssinatura: string | null
  assinadoEm: string | null
  criadoEm: string
  criadoPor: string
  atualizadoEm?: string
}

const TAMANHO_MAXIMO_PDF = 10 * 1024 * 1024
/** Situações que não mudam mais: não precisa perguntar de novo à ZapSign. */
const TERMINADOS = new Set(['signed', 'refused', 'expired', 'deleted'])

/** Clientes com envio em andamento: clique duplo não cria dois documentos (cada um pode ser cobrado). */
const emEnvio = new Set<string>()

function problemaDoPdf(base64: string): string {
  if (!base64) return 'Selecione o arquivo PDF.'
  if (Buffer.byteLength(base64, 'base64') > TAMANHO_MAXIMO_PDF) return 'O arquivo não pode ultrapassar 10 MB.'
  // Todo PDF começa com "%PDF-" (o padrão aceita algum texto antes, no primeiro 1 KB).
  if (!Buffer.from(base64.slice(0, 1368), 'base64').toString('latin1').includes('%PDF-')) return 'O arquivo escolhido não é um PDF.'
  return ''
}

const situacaoNoDocumento = (d: DocumentoZapsign) => ({ status: d.status || 'pending', assinadoEm: d.signatarios[0]?.assinadoEm ?? null })

export async function tratarDocumentosZapsign(
  metodo: string,
  resto: string[],
  corpo: Record<string, unknown>,
  quem: string,
  ehAdmin: boolean
): Promise<Resposta | null> {
  if (!ehAdmin) return falha('Só o Administrador vê e envia documentos para assinatura.', 403)

  if (metodo === 'GET' && !resto.length) {
    const documentos = [...(colecao(await lerBanco(), 'documentosZapsign') as unknown as DocumentoSalvo[])].sort((a, b) => b.criadoEm.localeCompare(a.criadoEm))
    return { corpo: { documentos } }
  }

  if (metodo === 'POST' && !resto.length) {
    const nomeDocumento = String(corpo.nomeDocumento ?? '').trim().slice(0, 255)
    const base64Pdf = String(corpo.base64Pdf ?? '').trim()
    if (nomeDocumento.length < 3) return falha('O nome do documento precisa ter pelo menos 3 letras.')
    const problema = problemaDoPdf(base64Pdf)
    if (problema) return falha(problema)
    const banco = await lerBanco()
    const cliente = colecao(banco, 'clientes').find((c) => c.id === corpo.clienteId)
    if (!cliente) return falha('Cliente não encontrado.', 404)
    const status = cliente.statusAprovacao as string | null | undefined
    if (!clienteLiberadoParaVenda(status) && status !== 'aguardando_assinatura') return falha('Aprove o cadastro do cliente antes de enviar o contrato.', 409)
    const nome = String(cliente.nome ?? '')
    const email = String(cliente.email ?? '').trim()
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return falha(`O cliente ${nome} não tem e-mail válido no cadastro. Corrija o cadastro antes de enviar.`)
    const clienteId = String(cliente.id)
    if (emEnvio.has(clienteId)) return falha('O contrato deste cliente já está sendo enviado. Aguarde alguns segundos.', 409)
    emEnvio.add(clienteId)
    try {
      const r = await criarDocumentoZapsign(banco, { nome: nomeDocumento, pdfBase64: base64Pdf, idExterno: `cliente-${clienteId}`, signatarios: [{ nome, email }] })
      if ('erro' in r) return falha(r.erro, 502)
      const documento: DocumentoSalvo = {
        id: novoId(),
        tokenZapsign: r.documento.token,
        nomeDocumento,
        clienteId,
        sandbox: r.documento.sandbox,
        signatarioNome: nome,
        signatarioEmail: email,
        linkAssinatura: r.documento.signatarios[0]?.linkAssinatura || null,
        criadoEm: new Date().toISOString(),
        criadoPor: quem,
        ...situacaoNoDocumento(r.documento),
      }
      await alterarBanco((b) => {
        colecao(b, 'documentosZapsign').push(documento as unknown as Registro)
      })
      return { corpo: { documento, linkAssinatura: documento.linkAssinatura }, status: 201 }
    } finally {
      emEnvio.delete(clienteId)
    }
  }

  if (metodo === 'POST' && resto.length === 1 && resto[0] === 'sincronizar') {
    const banco = await lerBanco()
    const config = configZapsign(banco)
    if (!config) return falha('A ZapSign não está configurada. Informe o API token em Configurações › Integrações › ZapSign.', 409)
    // Documento de teste só existe na conta de teste, e vice-versa.
    const abertos = (colecao(banco, 'documentosZapsign') as unknown as DocumentoSalvo[]).filter((d) => !TERMINADOS.has(d.status) && d.sandbox === config.sandbox)
    const novos = new Map<string, Pick<DocumentoSalvo, 'status' | 'assinadoEm'>>()
    let motivo = ''
    for (const d of abertos) {
      const r = await consultarDocumentoZapsign(banco, d.tokenZapsign)
      if ('documento' in r) {
        novos.set(d.id, situacaoNoDocumento(r.documento))
        continue
      }
      motivo = r.erro
      // Sem conexão ou token recusado: os outros dariam o mesmo erro.
      if (!r.naoEncontrado) break
    }
    if (novos.size) {
      const atualizadoEm = new Date().toISOString()
      await alterarBanco((b) => {
        for (const d of colecao(b, 'documentosZapsign')) {
          const situacao = novos.get(String(d.id))
          if (situacao) Object.assign(d, situacao, { atualizadoEm })
        }
      })
    }
    const falhas = abertos.length - novos.size
    return { corpo: { atualizados: novos.size, falhas, mensagem: falhas ? `${falhas} documento(s) não atualizado(s): ${motivo}` : '' } }
  }

  return null
}
