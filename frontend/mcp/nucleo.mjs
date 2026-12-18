/**
 * Núcleo do servidor MCP do ERP: as ferramentas e as respostas do protocolo, sem o transporte.
 *
 * Usado pelos dois jeitos de ligar o Claude ao sistema:
 *   - mcp/erp-mcp.mjs       → no computador, pela entrada/saída padrão (Claude Code, Claude Desktop);
 *   - app/api/mcp/route.ts  → pela internet, em https://<endereço do ERP>/api/mcp (claude.ai, celular).
 *
 * Quem usa passa a função `chamarErp(metodo, caminho, { parametros, corpo })`, que faz a chamada
 * à API do ERP com a chave do agente e devolve os dados (ou lança Error com a mensagem do ERP).
 * Sem dependências.
 */

export const LIMITE_TEXTO = 40_000
export const VERSOES_MCP = ['2025-06-18', '2025-11-25', '2025-03-26', '2024-11-05']

export const FERRAMENTAS = [
  {
    name: 'erp_guia',
    title: 'Guia da API do ERP',
    description:
      'Leia primeiro. Devolve o guia do ERP: recursos, consultas úteis, ações com rota própria e o que o agente não pode fazer.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'erp_consultar',
    title: 'Consultar o ERP',
    description:
      'Lê dados do ERP (GET). Ex.: caminho "clientes" com busca "silva"; caminho "pedidos-venda/<id>"; caminho "auth/me" para ver quem é o agente. ' +
      'Listas vêm paginadas (limite padrão 30); use "campos" para trazer só o que precisa e gastar menos.',
    inputSchema: {
      type: 'object',
      properties: {
        caminho: { type: 'string', description: 'Caminho da API sem "/api", ex.: "produtos" ou "contas-a-pagar/<id>".' },
        parametros: { type: 'object', description: 'Parâmetros da consulta enviados ao ERP, ex.: { "q": "tinta", "competencia": "2026-12" }.', additionalProperties: true },
        busca: { type: 'string', description: 'Filtra a lista recebida: fica só o item que contém este texto em qualquer campo.' },
        campos: { type: 'array', items: { type: 'string' }, description: 'Só estes campos de cada item da lista (o "id" sempre vem).' },
        limite: { type: 'integer', minimum: 1, maximum: 200, description: 'Itens por página (padrão 30).' },
        pagina: { type: 'integer', minimum: 1, description: 'Página da lista (padrão 1).' },
      },
      required: ['caminho'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'erp_pendencias',
    title: 'Pendências do ERP',
    description: 'O que está esperando alguém no sistema (títulos vencidos, pedidos parados, conferências, aprovações…), como no sino das telas.',
    inputSchema: {
      type: 'object',
      properties: { setor: { type: 'string', description: 'Opcional: só um setor (ex.: "financeiro", "vendas", "compras", "logistica", "rh").' } },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'erp_executar',
    title: 'Gravar no ERP',
    description:
      'Cria, altera ou exclui no ERP (POST, PUT, PATCH, DELETE), ou dispara uma ação (ex.: POST "contracheques/gerar"). ' +
      'Só funciona se o agente não estiver em modo só consulta e o cargo permitir. Consulte antes, confirme com o usuário o que vai gravar e leia a mensagem de erro se o ERP recusar.',
    inputSchema: {
      type: 'object',
      properties: {
        metodo: { type: 'string', enum: ['POST', 'PUT', 'PATCH', 'DELETE'] },
        caminho: { type: 'string', description: 'Caminho da API sem "/api", ex.: "clientes" ou "orcamentos/<id>/finalizar".' },
        corpo: { type: 'object', description: 'Dados enviados (JSON).', additionalProperties: true },
      },
      required: ['metodo', 'caminho'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: true },
  },
]

/** Caminho limpo: sem barra no começo, sem "api/", sem sair da API. Cada parte já codificada para URL. */
export function caminhoSeguro(caminho) {
  const limpo = String(caminho ?? '').trim().replace(/^\/+/, '').replace(/^api\//, '')
  if (!limpo) throw new Error('Informe o caminho.')
  if (/^[a-z]+:\/\//i.test(limpo) || limpo.includes('..') || limpo.includes('?') || limpo.includes('#')) {
    throw new Error('Caminho inválido: use só o caminho do recurso (ex.: "clientes/123") e mande filtros em "parametros".')
  }
  return limpo.split('/').map(encodeURIComponent).join('/')
}

/** Lê a resposta HTTP do ERP: devolve os dados, ou lança Error com a mensagem dele. */
export async function lerRespostaDoErp(resposta) {
  const texto = await resposta.text()
  let dados
  try {
    dados = texto ? JSON.parse(texto) : {}
  } catch {
    dados = { texto: texto.slice(0, 2000) }
  }
  if (!resposta.ok) {
    const mensagem = dados && typeof dados === 'object' && dados.mensagem ? String(dados.mensagem) : `O ERP respondeu ${resposta.status}.`
    throw new Error(`${mensagem} (HTTP ${resposta.status})`)
  }
  return dados
}

// ─── Resposta enxuta (menos tokens) ──────────────────────────────────────────

/** Acha a lista dentro da resposta: a própria resposta, ou a única propriedade que é lista. */
function acharLista(dados) {
  if (Array.isArray(dados)) return { chave: null, lista: dados }
  if (!dados || typeof dados !== 'object') return null
  const listas = Object.entries(dados).filter(([, v]) => Array.isArray(v))
  return listas.length === 1 ? { chave: listas[0][0], lista: listas[0][1] } : null
}

function enxugar(dados, { busca, campos, limite = 30, pagina = 1 }) {
  const achada = acharLista(dados)
  if (!achada) return dados
  let lista = achada.lista
  const termo = String(busca ?? '').trim().toLowerCase()
  if (termo) lista = lista.filter((item) => JSON.stringify(item).toLowerCase().includes(termo))
  const total = lista.length
  const porPagina = Math.min(200, Math.max(1, Number(limite) || 30))
  const inicio = (Math.max(1, Number(pagina) || 1) - 1) * porPagina
  let fatia = lista.slice(inicio, inicio + porPagina)
  if (Array.isArray(campos) && campos.length) {
    fatia = fatia.map((item) =>
      item && typeof item === 'object' ? Object.fromEntries(['id', ...campos].filter((c) => c in item).map((c) => [c, item[c]])) : item
    )
  }
  const resto = achada.chave && !Array.isArray(dados) ? Object.fromEntries(Object.entries(dados).filter(([c]) => c !== achada.chave)) : {}
  return {
    ...resto,
    [achada.chave ?? 'itens']: fatia,
    _lista: { total, mostrando: fatia.length, pagina: Math.max(1, Number(pagina) || 1), temMais: inicio + fatia.length < total },
  }
}

function comoTexto(dados) {
  const texto = typeof dados === 'string' ? dados : JSON.stringify(dados, null, 1)
  if (texto.length <= LIMITE_TEXTO) return texto
  return `${texto.slice(0, LIMITE_TEXTO)}\n… (resposta cortada: ${texto.length} caracteres. Use "campos", "busca" ou "limite" menor, ou consulte um registro pelo id.)`
}

// ─── Ferramentas ─────────────────────────────────────────────────────────────

async function executarFerramenta(nome, args, chamarErp) {
  const chamar = (metodo, caminho, opcoes) => chamarErp(metodo, caminhoSeguro(caminho), opcoes ?? {})
  if (nome === 'erp_guia') return (await chamar('GET', 'agente-claude/guia')).guia
  if (nome === 'erp_consultar') {
    const dados = await chamar('GET', args.caminho, { parametros: args.parametros })
    return enxugar(dados, args)
  }
  if (nome === 'erp_pendencias') {
    const dados = await chamar('GET', 'pendencias', { parametros: { setor: args.setor, limite: 200 } })
    return enxugar(dados, { limite: 200, campos: ['setor', 'tipo', 'titulo', 'descricao', 'href'] })
  }
  if (nome === 'erp_executar') {
    const metodo = String(args.metodo ?? '').toUpperCase()
    if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(metodo)) throw new Error('Método inválido: use POST, PUT, PATCH ou DELETE.')
    return chamar(metodo, args.caminho, { corpo: args.corpo })
  }
  throw new Error(`Ferramenta desconhecida: ${nome}`)
}

// ─── Protocolo (JSON-RPC) ────────────────────────────────────────────────────

const resultado = (id, result) => ({ jsonrpc: '2.0', id, result })
export const erroJsonRpc = (id, code, message) => ({ jsonrpc: '2.0', id, error: { code, message } })

/**
 * Trata uma mensagem do Claude. Devolve a resposta JSON-RPC, ou null quando a mensagem é um
 * aviso (sem id), que não tem resposta.
 */
export async function responderMensagem(m, chamarErp) {
  if (!m || typeof m !== 'object' || Array.isArray(m) || typeof m.method !== 'string') return erroJsonRpc(m?.id ?? null, -32600, 'Mensagem inválida.')
  const temId = m.id !== undefined && m.id !== null
  if (!temId) return null
  if (m.method === 'initialize') {
    const pedida = m.params?.protocolVersion
    return resultado(m.id, {
      protocolVersion: VERSOES_MCP.includes(pedida) ? pedida : VERSOES_MCP[0],
      capabilities: { tools: {} },
      serverInfo: { name: 'erp', title: 'ERP', version: '1.1.0' },
      instructions:
        'Ferramentas do ERP da empresa. Chame erp_guia antes de trabalhar. Consulte antes de gravar e confirme com o usuário o que mexe em dinheiro, estoque ou folha.',
    })
  }
  if (m.method === 'ping') return resultado(m.id, {})
  if (m.method === 'tools/list') return resultado(m.id, { tools: FERRAMENTAS })
  if (m.method === 'tools/call') {
    const nome = m.params?.name
    if (!FERRAMENTAS.some((f) => f.name === nome)) return erroJsonRpc(m.id, -32602, `Ferramenta desconhecida: ${nome}`)
    try {
      const dados = await executarFerramenta(nome, m.params?.arguments ?? {}, chamarErp)
      return resultado(m.id, { content: [{ type: 'text', text: comoTexto(dados) }] })
    } catch (falha) {
      // Erro da ferramenta volta como resultado, para o Claude ler a mensagem e se corrigir.
      return resultado(m.id, { content: [{ type: 'text', text: falha instanceof Error ? falha.message : String(falha) }], isError: true })
    }
  }
  return erroJsonRpc(m.id, -32601, `Método não suportado: ${m.method}`)
}
