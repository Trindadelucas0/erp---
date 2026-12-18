/**
 * ZapSign (assinatura eletrônica) — API REST v1 (docs.zapsign.com.br).
 *
 *   GET  /zapsign/config            → { config: { configurado, sandbox, apiTokenMascarado, webhookSecret, fonte } }
 *   POST /zapsign/config            → { apiToken?, sandbox, webhookSecret } (só Administrador)
 *   POST /zapsign/testar-conexao    → confere o token listando os documentos da conta
 *
 * O token fica em dados/db.json (zapsignConfig, fora do Git) ou na variável ZAPSIGN_API_TOKEN.
 * Sandbox: https://sandbox.api.zapsign.com.br/api/v1 (sem validade jurídica, para testes).
 */
import { alterarBanco, lerBanco, type Banco } from '@/lib/servidor/banco-json'

type Resposta = { corpo: unknown; status?: number }
const falha = (mensagem: string, status = 400): Resposta => ({ corpo: { mensagem }, status })

type ConfigZapsign = { apiToken: string; sandbox: boolean; webhookSecret: string; atualizadoEm?: string; atualizadoPor?: string }

const URL_PRODUCAO = 'https://api.zapsign.com.br/api/v1'
const URL_SANDBOX = 'https://sandbox.api.zapsign.com.br/api/v1'

export function configZapsign(banco: Banco): (ConfigZapsign & { fonte: 'banco' | 'env' }) | null {
  const salva = banco.zapsignConfig as ConfigZapsign | undefined
  if (salva?.apiToken) return { ...salva, fonte: 'banco' }
  const doAmbiente = process.env.ZAPSIGN_API_TOKEN
  if (doAmbiente) return { apiToken: doAmbiente, sandbox: process.env.ZAPSIGN_SANDBOX !== 'false', webhookSecret: '', fonte: 'env' }
  return null
}

function mascarar(token: string) {
  return token.length <= 8 ? '••••' : `${token.slice(0, 4)}••••${token.slice(-4)}`
}

async function chamarZapsign(
  config: ConfigZapsign,
  metodo: 'GET' | 'POST',
  caminho: string,
  corpo?: unknown
): Promise<{ status: number; dados: Record<string, unknown> | null }> {
  const base = config.sandbox ? URL_SANDBOX : URL_PRODUCAO
  const r = await fetch(`${base}${caminho}`, {
    method: metodo,
    headers: { Authorization: `Bearer ${config.apiToken}`, 'Content-Type': 'application/json', Accept: 'application/json' },
    body: corpo === undefined ? undefined : JSON.stringify(corpo),
    signal: AbortSignal.timeout(30000),
  })
  let dados: Record<string, unknown> | null = null
  try {
    dados = (await r.json()) as Record<string, unknown>
  } catch {
    dados = null
  }
  return { status: r.status, dados }
}

function mensagemDaZapsign(status: number, dados: Record<string, unknown> | null): string {
  if (status === 401 || status === 403) return 'A ZapSign recusou o token. Confira o API token em Configurações › Integrações › ZapSign.'
  const detalhe = dados ? String(dados.detail ?? dados.message ?? dados.error ?? JSON.stringify(dados)).slice(0, 300) : ''
  return `A ZapSign não aceitou o pedido (HTTP ${status})${detalhe ? `: ${detalhe}` : ''}.`
}

export type SignatarioZapsign = {
  nome: string
  email?: string
  /** Só números, com DDD (ex.: 61999990000). */
  telefone?: string
  /** Para que serve a assinatura (ex.: "Empregado", "Empregador"). */
  qualificacao?: string
}

export type DocumentoZapsign = {
  token: string
  status: string
  sandbox: boolean
  signatarios: { nome: string; email: string; status: string; linkAssinatura: string; assinadoEm: string | null }[]
}

function lerDocumento(dados: Record<string, unknown>, sandbox: boolean): DocumentoZapsign {
  const signers = Array.isArray(dados.signers) ? (dados.signers as Record<string, unknown>[]) : []
  return {
    token: String(dados.token ?? ''),
    status: String(dados.status ?? ''),
    sandbox,
    signatarios: signers.map((s) => ({
      nome: String(s.name ?? ''),
      email: String(s.email ?? ''),
      status: String(s.status ?? ''),
      // A criação devolve sign_url; a consulta, só o token do signatário.
      linkAssinatura: String(s.sign_url ?? (s.token ? `https://app.zapsign.com.br/verificar/${s.token}` : '')),
      assinadoEm: s.signed_at ? String(s.signed_at) : null,
    })),
  }
}

/** Cria o documento a partir do texto (markdown_text). A ZapSign envia o link por e-mail a quem tiver e-mail. */
export async function criarDocumentoZapsign(
  banco: Banco,
  documento: { nome: string; markdown: string; signatarios: SignatarioZapsign[]; idExterno?: string }
): Promise<{ documento: DocumentoZapsign } | { erro: string }> {
  const config = configZapsign(banco)
  if (!config) return { erro: 'A ZapSign não está configurada. Informe o API token em Configurações › Integrações › ZapSign.' }
  try {
    const { status, dados } = await chamarZapsign(config, 'POST', '/docs/', {
      name: documento.nome.slice(0, 255),
      markdown_text: documento.markdown,
      lang: 'pt-br',
      ...(documento.idExterno ? { external_id: documento.idExterno } : {}),
      signers: documento.signatarios.map((s) => {
        const telefone = (s.telefone ?? '').replace(/\D/g, '')
        return {
          name: s.nome,
          ...(s.email ? { email: s.email, send_automatic_email: true } : {}),
          ...(telefone.length >= 10 ? { phone_country: '55', phone_number: telefone } : {}),
          auth_mode: 'assinaturaTela',
          ...(s.qualificacao ? { qualification: s.qualificacao } : {}),
        }
      }),
    })
    if (status < 200 || status >= 300 || !dados?.token) return { erro: mensagemDaZapsign(status, dados) }
    return { documento: lerDocumento(dados, config.sandbox) }
  } catch {
    return { erro: 'Sem conexão com a ZapSign agora. Tente de novo em alguns minutos.' }
  }
}

/** Situação atual do documento (pending / signed) e de cada signatário. */
export async function consultarDocumentoZapsign(banco: Banco, token: string): Promise<{ documento: DocumentoZapsign } | { erro: string }> {
  const config = configZapsign(banco)
  if (!config) return { erro: 'A ZapSign não está configurada.' }
  try {
    const { status, dados } = await chamarZapsign(config, 'GET', `/docs/${encodeURIComponent(token)}/`)
    if (status !== 200 || !dados) return { erro: mensagemDaZapsign(status, dados) }
    return { documento: lerDocumento(dados, config.sandbox) }
  } catch {
    return { erro: 'Sem conexão com a ZapSign agora. Tente de novo em alguns minutos.' }
  }
}

/** Rotas de configuração usadas pela tela Configurações › Integrações › ZapSign. */
export async function tratarZapsign(metodo: string, segmentos: string[], corpo: Record<string, unknown>, quem: string, ehAdmin: boolean): Promise<Resposta | null> {
  if (segmentos[0] !== 'zapsign') return null
  const acao = segmentos[1]

  if (acao === 'config' && metodo === 'GET') {
    const config = configZapsign(await lerBanco())
    return {
      corpo: {
        config: {
          configurado: !!config,
          sandbox: config?.sandbox ?? true,
          apiTokenMascarado: config ? mascarar(config.apiToken) : null,
          // Segredo só para o Administrador (quem configura a integração).
          webhookSecret: ehAdmin ? config?.webhookSecret || null : null,
          fonte: config?.fonte ?? 'nenhuma',
        },
      },
    }
  }

  if (acao === 'config' && metodo === 'POST') {
    if (!ehAdmin) return falha('Só o Administrador altera a integração com a ZapSign.', 403)
    const token = String(corpo.apiToken ?? '').trim()
    let erro = ''
    await alterarBanco((banco) => {
      const atual = banco.zapsignConfig as ConfigZapsign | undefined
      const apiToken = token || atual?.apiToken || ''
      if (!apiToken) {
        erro = 'Informe o API token.'
        return
      }
      banco.zapsignConfig = {
        apiToken,
        sandbox: corpo.sandbox !== false,
        webhookSecret: String(corpo.webhookSecret ?? '').trim(),
        atualizadoEm: new Date().toISOString(),
        atualizadoPor: quem,
      } satisfies ConfigZapsign
    })
    return erro ? falha(erro) : { corpo: { ok: true } }
  }

  if (acao === 'testar-conexao' && metodo === 'POST') {
    const config = configZapsign(await lerBanco())
    if (!config) return { corpo: { sucesso: false, mensagem: 'Informe e salve o API token antes de testar.' } }
    try {
      const { status, dados } = await chamarZapsign(config, 'GET', '/docs/?page=1')
      const ambiente = config.sandbox ? 'Sandbox (testes, sem validade jurídica)' : 'Produção'
      if (status !== 200) return { corpo: { sucesso: false, mensagem: mensagemDaZapsign(status, dados), ambiente } }
      const total = typeof dados?.count === 'number' ? dados.count : Array.isArray(dados?.results) ? (dados.results as unknown[]).length : undefined
      return { corpo: { sucesso: true, mensagem: 'Conexão com a ZapSign funcionando.', ambiente, totalDocumentos: total } }
    } catch {
      return { corpo: { sucesso: false, mensagem: 'Sem conexão com a ZapSign agora.' } }
    }
  }

  return null
}
