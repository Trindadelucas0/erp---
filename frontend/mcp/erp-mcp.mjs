#!/usr/bin/env node
/**
 * Servidor MCP do ERP no computador: liga o Claude (Claude Code ou Claude Desktop) ao sistema,
 * sem navegador.
 *
 * O Claude inicia este programa e conversa com ele pela entrada/saída padrão (MCP por stdio).
 * Cada ferramenta vira uma chamada à API do ERP, com a chave do agente — a mesma API que as
 * telas usam, com as mesmas permissões e travas. As ferramentas ficam em mcp/nucleo.mjs, que
 * precisa estar na mesma pasta deste arquivo.
 *
 * Com o ERP publicado na internet não é preciso este programa: o Claude liga direto em
 * https://<endereço do ERP>/api/mcp (ver app/api/mcp/route.ts).
 *
 * Variáveis de ambiente:
 *   ERP_URL    endereço da API (padrão: http://localhost:3333/api)
 *   ERP_CHAVE  chave do agente, gerada em Configurações › Integrações › Agentes Claude
 *
 * Sem dependências: só o Node (18 ou mais novo). O ERP precisa estar rodando.
 */
import { createInterface } from 'node:readline'
import { erroJsonRpc, lerRespostaDoErp, responderMensagem } from './nucleo.mjs'

const ERP_URL = (process.env.ERP_URL || 'http://localhost:3333/api').replace(/\/+$/, '')
const ERP_CHAVE = process.env.ERP_CHAVE || ''

async function chamarErp(metodo, caminho, { parametros, corpo } = {}) {
  if (!ERP_CHAVE) {
    throw new Error('Falta a chave do agente (variável ERP_CHAVE). Gere em Configurações › Integrações › Agentes Claude e ponha na configuração do Claude.')
  }
  const url = new URL(`${ERP_URL}/${caminho}`)
  for (const [chave, valor] of Object.entries(parametros ?? {})) {
    if (valor !== undefined && valor !== null && valor !== '') url.searchParams.set(chave, String(valor))
  }
  let resposta
  try {
    resposta = await fetch(url, {
      method: metodo,
      headers: { authorization: `Bearer ${ERP_CHAVE}`, 'content-type': 'application/json', accept: 'application/json' },
      body: metodo === 'GET' ? undefined : JSON.stringify(corpo ?? {}),
      signal: AbortSignal.timeout(60_000),
    })
  } catch {
    throw new Error(`Não consegui falar com o ERP em ${ERP_URL}. Confira se o sistema está aberto (Iniciar ERP).`)
  }
  return lerRespostaDoErp(resposta)
}

// ─── MCP por stdio (JSON-RPC, uma mensagem por linha) ────────────────────────

const enviar = (mensagem) => process.stdout.write(`${JSON.stringify(mensagem)}\n`)

const entrada = createInterface({ input: process.stdin, crlfDelay: Infinity })
entrada.on('line', (linha) => {
  if (!linha.trim()) return
  let mensagem
  try {
    mensagem = JSON.parse(linha)
  } catch {
    return enviar(erroJsonRpc(null, -32700, 'JSON inválido.'))
  }
  responderMensagem(mensagem, chamarErp)
    .then((resposta) => resposta && enviar(resposta))
    .catch((falha) => {
      if (mensagem?.id !== undefined) enviar(erroJsonRpc(mensagem.id, -32603, falha instanceof Error ? falha.message : 'Erro interno.'))
    })
})
entrada.on('close', () => process.exit(0))
