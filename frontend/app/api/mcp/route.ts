/**
 * Servidor MCP do ERP pela internet (transporte "Streamable HTTP"): com o sistema publicado, o
 * Claude liga direto neste endereço — https://<endereço do ERP>/api/mcp — sem programa nenhum no
 * computador de ninguém. Serve o claude.ai (site e celular), o Claude Desktop e o Claude Code.
 *
 * Quem liga manda a chave do agente (Configurações › Integrações › Agentes Claude) num cabeçalho:
 *   Authorization: Bearer erpmcp_…      (ou só a chave, ou no cabeçalho X-API-Key)
 * Nunca na URL. Cada ferramenta vira uma chamada à API do próprio ERP com essa chave, então valem
 * o cargo do agente e todas as travas de lib/servidor/agente-claude.ts.
 *
 * Sem sessão e sem fluxo aberto: cada POST traz uma mensagem JSON-RPC (ou uma lista delas) e
 * recebe a resposta em JSON. GET e DELETE respondem 405, como o protocolo permite.
 */
import { NextRequest, NextResponse } from 'next/server'
import * as api from '@/app/api/[...rota]/route'
import { erroJsonRpc, lerRespostaDoErp, responderMensagem } from '@/mcp/nucleo.mjs'
import { ehChaveDoAgente, usuarioDoAgente } from '@/lib/servidor/agente-claude'
import { ErroBancoIndisponivel, lerBanco } from '@/lib/servidor/banco-json'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

const MAXIMO_DE_MENSAGENS = 20
const SEM_CACHE = { 'cache-control': 'no-store' }
type Metodo = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
type Opcoes = { parametros?: Record<string, unknown>; corpo?: unknown }

const recusa = (mensagem: string, status: number, cabecalhos: Record<string, string> = {}) =>
  NextResponse.json({ mensagem }, { status, headers: { ...SEM_CACHE, ...cabecalhos } })

/** A chave do agente, do cabeçalho Authorization (com ou sem "Bearer") ou X-API-Key. */
function chaveDaRequisicao(req: NextRequest): string {
  const autorizacao = (req.headers.get('authorization') ?? '').trim().replace(/^Bearer\s+/i, '')
  return autorizacao || (req.headers.get('x-api-key') ?? '').trim()
}

export async function POST(req: NextRequest) {
  const chave = chaveDaRequisicao(req)
  const onde = 'Configurações › Integrações › Agentes Claude'
  if (!ehChaveDoAgente(chave)) {
    return recusa(`Falta a chave do agente. Envie no cabeçalho "Authorization: Bearer <chave>" a chave gerada em ${onde}.`, 401)
  }
  try {
    const acesso = usuarioDoAgente(await lerBanco(), chave)
    if (!acesso.usuario) return recusa(acesso.motivo ?? 'Chave do agente inválida.', 401)
  } catch (falha) {
    if (falha instanceof ErroBancoIndisponivel) return recusa(falha.message, 503)
    throw falha
  }

  let recebido: unknown
  try {
    recebido = await req.json()
  } catch {
    return NextResponse.json(erroJsonRpc(null, -32700, 'JSON inválido.'), { status: 400, headers: SEM_CACHE })
  }
  const emLote = Array.isArray(recebido)
  const mensagens: unknown[] = emLote ? (recebido as unknown[]) : [recebido]
  if (!mensagens.length || mensagens.length > MAXIMO_DE_MENSAGENS) {
    return NextResponse.json(erroJsonRpc(null, -32600, `Envie de 1 a ${MAXIMO_DE_MENSAGENS} mensagens por vez.`), { status: 400, headers: SEM_CACHE })
  }

  // Cada ferramenta chama a API do próprio ERP, por dentro, com a chave do agente.
  const chamarErp = async (metodo: Metodo, caminho: string, { parametros, corpo }: Opcoes = {}) => {
    const url = new URL(`/api/${caminho}`, req.nextUrl.origin)
    for (const [nome, valor] of Object.entries(parametros ?? {})) {
      if (valor !== undefined && valor !== null && valor !== '') url.searchParams.set(nome, String(valor))
    }
    const interna = new NextRequest(url, {
      method: metodo,
      headers: { authorization: `Bearer ${chave}`, 'content-type': 'application/json' },
      body: metodo === 'GET' ? undefined : JSON.stringify(corpo ?? {}),
    })
    return lerRespostaDoErp(await api[metodo](interna, { params: Promise.resolve({ rota: caminho.split('/') }) }))
  }

  // Uma de cada vez, na ordem em que vieram (gravações não se atropelam).
  const respostas: unknown[] = []
  for (const mensagem of mensagens) {
    const resposta = await responderMensagem(mensagem, chamarErp).catch((falha: unknown) =>
      erroJsonRpc((mensagem as { id?: unknown } | null)?.id ?? null, -32603, falha instanceof Error ? falha.message : 'Erro interno.')
    )
    if (resposta) respostas.push(resposta)
  }
  // Só avisos (sem id): nada a responder.
  if (!respostas.length) return new NextResponse(null, { status: 202, headers: SEM_CACHE })
  return NextResponse.json(emLote ? respostas : respostas[0], { headers: SEM_CACHE })
}

const soPost = () => recusa('Este endereço é o servidor MCP do ERP: aceita só POST com mensagens JSON-RPC.', 405, { allow: 'POST' })
export { soPost as GET, soPost as DELETE, soPost as PUT, soPost as PATCH }
