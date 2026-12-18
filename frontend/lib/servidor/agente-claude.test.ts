// @vitest-environment node
/**
 * Agente Claude: a chave, as travas da API e o servidor MCP (mcp/erp-mcp.mjs) de ponta a ponta,
 * num banco de teste em pasta temporária.
 */
import { spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { NextRequest } from 'next/server'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

type Tratar = (req: NextRequest, contexto: { params: Promise<{ rota: string[] }> }) => Promise<Response>

const pastaOriginal = process.cwd()
let pasta = ''
let tratar: Tratar
let chave = ''
const agora = new Date().toISOString()

function bancoDeTeste() {
  return {
    usuarios: [],
    papeis: [],
    empresas: [{ id: 'e1', name: 'Empresa teste', active: true }],
    cargos: [
      { id: 'cg-admin', nome: 'Administrador', acesso: { administrador: true, paginas: [], permissoes: [] } },
      { id: 'cg-aux', nome: 'Auxiliar', acesso: { administrador: false, paginas: [], permissoes: [] } },
      { id: 'cg-velho', nome: 'Desativado', ativo: false, acesso: { administrador: false, paginas: [], permissoes: [] } },
    ],
    funcionarios: [
      { id: 'adm', nome: 'Admin', cargoId: 'cg-admin', ativo: true, acesso: { habilitado: true } },
      { id: 'aux', nome: 'Auxiliar', cargoId: 'cg-aux', ativo: true, acesso: { habilitado: true } },
    ],
    sessoes: { 'tk-adm': { pessoaId: 'adm', criadaEm: agora }, 'tk-aux': { pessoaId: 'aux', criadaEm: agora } },
    clientes: [
      { id: 'c1', nome: 'Maria Silva', cidade: 'Recife' },
      { id: 'c2', nome: 'João Souza', cidade: 'Olinda' },
    ],
    contasAPagar: [{ id: 'cp1', codigo: 'CP00001', status: 'aberto', valorTotal: 50, saldoDevedor: 50, vencimento: '2026-12-31' }],
  }
}

async function chamar(metodo: string, caminho: string, corpo: unknown, token: string) {
  const req = new NextRequest(`http://localhost/api${caminho}`, {
    method: metodo,
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: corpo === undefined || metodo === 'GET' ? undefined : JSON.stringify(corpo),
  })
  const resposta = await tratar(req, { params: Promise.resolve({ rota: caminho.split('?')[0].split('/').filter(Boolean) }) })
  const json = (await resposta.json().catch(() => null)) as Record<string, unknown> | null
  return { status: resposta.status, json: json ?? {} }
}

const textoDoBanco = () => readFileSync(path.join(pasta, 'dados', 'db.json'), 'utf8')

/** Liga ou desliga um cargo direto no banco (como faria a tela de Cargos). */
async function alterarCargoNoBanco(cargoId: string, ativo: boolean) {
  const { alterarBanco, colecao } = await import('@/lib/servidor/banco-json')
  await alterarBanco((banco) => {
    const cargo = colecao(banco, 'cargos').find((c) => c.id === cargoId)
    if (cargo) cargo.ativo = ativo
  })
}

beforeAll(async () => {
  pasta = mkdtempSync(path.join(tmpdir(), 'erp-agente-teste-'))
  mkdirSync(path.join(pasta, 'dados'))
  writeFileSync(path.join(pasta, 'dados', 'db.json'), JSON.stringify(bancoDeTeste()))
  process.chdir(pasta)
  tratar = (await import('@/app/api/[...rota]/route')).POST as unknown as Tratar
}, 120_000)

afterAll(() => {
  process.chdir(pastaOriginal)
  rmSync(pasta, { recursive: true, force: true })
})

type AgenteNaTela = { id: string; nome: string } & Record<string, unknown>
const agenteDe = (json: Record<string, unknown>, nome: string) => (json.agentes as AgenteNaTela[]).find((a) => a.nome === nome)!
let idFinanceiro = ''
let idCompras = ''
let chaveCompras = ''

describe('cadastro dos agentes (Configurações › Integrações)', () => {
  it('só o Administrador configura; cada agente tem nome próprio e um cargo, sem precisar de funcionário', async () => {
    expect((await chamar('GET', '/agente-claude', undefined, 'tk-aux')).status).toBe(403)
    expect((await chamar('POST', '/agente-claude', { nome: 'Financeiro' }, 'tk-aux')).status).toBe(403)
    expect((await chamar('POST', '/agente-claude', { nome: '  ' }, 'tk-adm')).status).toBe(400)
    expect((await chamar('POST', '/agente-claude', { nome: 'Financeiro', habilitado: true }, 'tk-adm')).status).toBe(400)
    expect(String((await chamar('POST', '/agente-claude', { nome: 'Financeiro', habilitado: true }, 'tk-adm')).json.mensagem)).toMatch(/Escolha o cargo/)
    for (const cargoId of ['nao-existe', 'cg-velho']) {
      const semCargo = await chamar('POST', '/agente-claude', { nome: 'Financeiro', habilitado: true, cargoId }, 'tk-adm')
      expect(semCargo.status).toBe(400)
      expect(String(semCargo.json.mensagem)).toMatch(/Cargo não encontrado ou desativado/)
    }

    const criado = await chamar('POST', '/agente-claude', { nome: 'Financeiro', habilitado: true, cargoId: 'cg-aux' }, 'tk-adm')
    expect(criado.status).toBe(201)
    // Agente novo começa em só consulta.
    expect(agenteDe(criado.json, 'Financeiro')).toMatchObject({ habilitado: true, cargoId: 'cg-aux', cargoNome: 'Auxiliar', somenteConsulta: true, temChave: false, cargoAdministrador: false })
    idFinanceiro = agenteDe(criado.json, 'Financeiro').id
    const repetido = await chamar('POST', '/agente-claude', { nome: 'financeiro' }, 'tk-adm')
    expect(repetido.status).toBe(400)
    expect(String(repetido.json.mensagem)).toMatch(/Já existe um agente/)

    const compras = await chamar('POST', '/agente-claude', { nome: 'Compras', habilitado: true, cargoId: 'cg-admin', somenteConsulta: false }, 'tk-adm')
    expect(agenteDe(compras.json, 'Compras')).toMatchObject({ cargoAdministrador: true, somenteConsulta: false })
    idCompras = agenteDe(compras.json, 'Compras').id
    expect(compras.json.agentes).toHaveLength(2)
    // O agente não vira funcionário.
    expect(JSON.parse(textoDoBanco()).funcionarios).toHaveLength(2)
  })

  it('a chave de cada agente aparece uma vez e o banco guarda só o resumo dela', async () => {
    const gerada = await chamar('POST', `/agente-claude/${idFinanceiro}/chave`, {}, 'tk-adm')
    expect(gerada.status).toBe(201)
    expect(gerada.json.agenteId).toBe(idFinanceiro)
    chave = String(gerada.json.chave)
    chaveCompras = String((await chamar('POST', `/agente-claude/${idCompras}/chave`, {}, 'tk-adm')).json.chave)
    expect(chave).toMatch(/^erpmcp_.{40,}$/)
    expect(chaveCompras).not.toBe(chave)
    expect(textoDoBanco()).not.toContain(chave)
    expect(textoDoBanco()).not.toContain(chaveCompras)
    const depois = await chamar('GET', '/agente-claude', undefined, 'tk-adm')
    expect(depois.json.chave).toBeUndefined()
    expect(JSON.stringify(depois.json)).not.toContain('chaveHash')
    expect(agenteDe(depois.json, 'Financeiro')).toMatchObject({ temChave: true, chaveFinal: chave.slice(-4), chaveCriadaPor: 'Admin' })
  })
})

describe('o que a chave de um agente pode e não pode', () => {
  it('em só consulta lê e não grava', async () => {
    const lista = await chamar('GET', '/clientes', undefined, chave)
    expect(lista.status).toBe(200)
    expect(lista.json.clientes).toHaveLength(2)
    const gravar = await chamar('POST', '/clientes', { nome: 'Novo' }, chave)
    expect(gravar.status).toBe(403)
    expect(String(gravar.json.mensagem)).toMatch(/“Financeiro” está em modo só consulta/)
    const eu = await chamar('GET', '/auth/me', undefined, chave)
    expect(eu.status).toBe(200)
    expect(eu.json).toMatchObject({ ehAdmin: false, usuario: { name: 'Agente Claude: Financeiro', cargo: 'Auxiliar' } })
    expect((await chamar('GET', '/agente-claude/guia', undefined, chave)).json.guia).toMatch(/GUIA DA API/)
  })

  it('com ações liberadas continua valendo o cargo de cada agente, e a auditoria leva o nome do agente', async () => {
    expect((await chamar('PUT', `/agente-claude/${idFinanceiro}`, { somenteConsulta: false }, 'tk-adm')).status).toBe(200)
    const gravar = await chamar('POST', '/clientes', { nome: 'Novo' }, chave)
    expect(gravar.status).toBe(403)
    expect(String(gravar.json.mensagem)).toMatch(/clientes:create/)
    // O agente de Compras tem outro cargo: esse pode.
    expect((await chamar('POST', '/clientes', { nome: 'Cliente do agente' }, chaveCompras)).status).toBeLessThan(300)
    const auditoria = await chamar('GET', '/auditoria', undefined, 'tk-adm')
    expect(JSON.stringify(auditoria.json)).toContain('Agente Claude: Compras')
  })

  it('o agente não é vendedor: orçamento novo precisa do vendedor de verdade', async () => {
    const semVendedor = await chamar('POST', '/orcamentos', { clienteId: 'c1', itens: [] }, chaveCompras)
    expect(semVendedor.status).toBe(400)
    expect(String(semVendedor.json.mensagem)).toMatch(/vendedorId/)
    const comVendedor = await chamar('POST', '/orcamentos', { clienteId: 'c1', itens: [], vendedorId: 'aux' }, chaveCompras)
    expect(String(comVendedor.json.mensagem ?? '')).not.toMatch(/vendedorId/)
  })

  it('nunca mexe na configuração dos agentes, em login/senha, em acessos nem no que pede senha', async () => {
    // Mesmo o agente cujo cargo é Administrador.
    expect((await chamar('GET', '/agente-claude', undefined, chaveCompras)).status).toBe(403)
    expect((await chamar('PUT', `/agente-claude/${idFinanceiro}`, { somenteConsulta: false }, chaveCompras)).status).toBe(403)
    expect((await chamar('POST', `/agente-claude/${idCompras}/chave`, {}, chaveCompras)).status).toBe(403)
    expect((await chamar('POST', '/agente-claude', { nome: 'Outro' }, chaveCompras)).status).toBe(403)
    expect((await chamar('POST', '/auth/verificar-senha', { senha: 'x' }, chaveCompras)).status).toBe(403)
    const cargo = await chamar('PUT', '/cargos/cg-aux', { acesso: { administrador: true, paginas: [], permissoes: [] } }, chaveCompras)
    expect(cargo.status).toBe(403)
    expect(String(cargo.json.mensagem)).toMatch(/agente Claude não altera acessos/)
    expect((await chamar('PUT', '/funcionarios/aux', { senhaNova: 'outra-senha-123' }, chaveCompras)).status).toBe(403)
    const excluir = await chamar('DELETE', '/contas-a-pagar/cp1', undefined, chaveCompras)
    expect(excluir.status).toBe(428)
    expect(String(excluir.json.mensagem)).toMatch(/agente Claude não faz esta ação/)
    expect(textoDoBanco()).toContain('"cp1"')
  })

  it('servidor MCP pela internet (/api/mcp): mesma chave, mesmo cargo e mesmas travas', async () => {
    const mcp = await import('@/app/api/mcp/route')
    const pedir = async (corpo: unknown, cabecalhos: Record<string, string>) => {
      const req = new NextRequest('http://localhost/api/mcp', { method: 'POST', headers: { 'content-type': 'application/json', ...cabecalhos }, body: JSON.stringify(corpo) })
      const resposta = await mcp.POST(req)
      return { status: resposta.status, json: (await resposta.json().catch(() => null)) as any }
    }
    const chamada = (id: number, name: string, args: Record<string, unknown>) => ({ jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args } })
    const iniciar = { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'teste', version: '1' } } }

    // Sem chave, com chave errada e por GET: não entra.
    expect((await pedir(iniciar, {})).status).toBe(401)
    expect((await pedir(iniciar, { authorization: 'Bearer tk-adm' })).status).toBe(401)
    expect((await pedir(iniciar, { authorization: 'Bearer erpmcp_chave-que-nao-existe' })).status).toBe(401)
    expect((await mcp.GET()).status).toBe(405)

    // A chave vale com "Bearer", sozinha ou no cabeçalho X-API-Key.
    const jeitos: Record<string, string>[] = [{ authorization: `Bearer ${chave}` }, { authorization: chave }, { 'x-api-key': chave }]
    for (const cabecalhos of jeitos) {
      const r = await pedir(iniciar, cabecalhos)
      expect(r.status).toBe(200)
      expect(r.json.result).toMatchObject({ protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'erp' } })
    }
    expect((await pedir({ jsonrpc: '2.0', method: 'notifications/initialized' }, { authorization: `Bearer ${chave}` })).status).toBe(202)
    expect((await pedir('isto não é uma mensagem', { authorization: `Bearer ${chave}` })).json.error.code).toBe(-32600)

    // Em lote: lista de ferramentas, consulta enxuta, guia e uma gravação que o cargo não permite.
    const lote = await pedir(
      [
        { jsonrpc: '2.0', id: 2, method: 'tools/list' },
        chamada(3, 'erp_consultar', { caminho: 'clientes', busca: 'maria', campos: ['nome'] }),
        chamada(4, 'erp_guia', {}),
        chamada(5, 'erp_executar', { metodo: 'POST', caminho: 'clientes', corpo: { nome: 'Pelo MCP sem permissão' } }),
        chamada(6, 'erp_consultar', { caminho: 'auth/me' }),
        chamada(7, 'erp_consultar', { caminho: '../segredo' }),
      ],
      { authorization: `Bearer ${chave}` }
    )
    expect(lote.status).toBe(200)
    const porId = new Map<number, any>((lote.json as any[]).map((r) => [r.id, r]))
    expect(porId.get(2).result.tools.map((t: { name: string }) => t.name)).toEqual(['erp_guia', 'erp_consultar', 'erp_pendencias', 'erp_executar'])
    const lista = JSON.parse(porId.get(3).result.content[0].text)
    expect(lista.clientes).toEqual([{ id: 'c1', nome: 'Maria Silva' }])
    expect(lista._lista).toMatchObject({ total: 1, mostrando: 1 })
    expect(porId.get(4).result.content[0].text).toMatch(/GUIA DA API/)
    expect(porId.get(5).result.isError).toBe(true)
    expect(porId.get(5).result.content[0].text).toMatch(/clientes:create.*HTTP 403/)
    expect(JSON.parse(porId.get(6).result.content[0].text).usuario.name).toBe('Agente Claude: Financeiro')
    expect(porId.get(7).result.isError).toBe(true)
    expect(textoDoBanco()).not.toContain('Pelo MCP sem permissão')

    // O agente com cargo que permite grava, e continua sem fazer o que pede senha.
    const compras = await pedir(
      [chamada(1, 'erp_executar', { metodo: 'POST', caminho: 'clientes', corpo: { nome: 'Cliente pelo MCP remoto' } }), chamada(2, 'erp_executar', { metodo: 'DELETE', caminho: 'contas-a-pagar/cp1' })],
      { authorization: `Bearer ${chaveCompras}` }
    )
    expect(compras.json[0].result.isError).toBeUndefined()
    expect(textoDoBanco()).toContain('Cliente pelo MCP remoto')
    expect(compras.json[1].result.content[0].text).toMatch(/agente Claude não faz esta ação.*HTTP 428/)
    expect(textoDoBanco()).toContain('"cp1"')
  })

  it('desligar, revogar ou excluir um agente corta só o acesso dele', async () => {
    expect((await chamar('GET', '/clientes', undefined, 'erpmcp_chave-que-nao-existe')).status).toBe(401)
    await chamar('PUT', `/agente-claude/${idFinanceiro}`, { habilitado: false }, 'tk-adm')
    const desligado = await chamar('GET', '/clientes', undefined, chave)
    expect(desligado.status).toBe(401)
    expect(String(desligado.json.mensagem)).toMatch(/“Financeiro” está desligado/)
    expect((await chamar('GET', '/clientes', undefined, chaveCompras)).status).toBe(200)
    await chamar('PUT', `/agente-claude/${idFinanceiro}`, { habilitado: true }, 'tk-adm')
    expect((await chamar('GET', '/clientes', undefined, chave)).status).toBe(200)
    // Cargo desativado ou excluído depois: o agente para até escolherem outro cargo.
    await alterarCargoNoBanco('cg-aux', false)
    const semCargo = await chamar('GET', '/clientes', undefined, chave)
    expect(semCargo.status).toBe(401)
    expect(String(semCargo.json.mensagem)).toMatch(/“Financeiro” está sem cargo/)
    expect(agenteDe((await chamar('GET', '/agente-claude', undefined, 'tk-adm')).json, 'Financeiro')).toMatchObject({ cargoId: null, cargoNome: null })
    await alterarCargoNoBanco('cg-aux', true)
    expect((await chamar('GET', '/clientes', undefined, chave)).status).toBe(200)
    expect((await chamar('DELETE', `/agente-claude/${idFinanceiro}/chave`, undefined, 'tk-adm')).status).toBe(200)
    expect((await chamar('GET', '/clientes', undefined, chave)).status).toBe(401)
    const excluido = await chamar('DELETE', `/agente-claude/${idCompras}`, undefined, 'tk-adm')
    expect(excluido.json.agentes).toHaveLength(1)
    expect((await chamar('GET', '/clientes', undefined, chaveCompras)).status).toBe(401)
    expect((await chamar('PUT', `/agente-claude/${idCompras}`, { nome: 'X' }, 'tk-adm')).status).toBe(404)
  })
})

describe('servidor MCP (mcp/erp-mcp.mjs)', () => {
  let servidor: Server
  let url = ''
  const recebidas: { metodo: string; caminho: string; autorizacao: string; corpo: string }[] = []

  beforeAll(async () => {
    // ERP de mentira: registra o que chegou e responde como a API.
    servidor = createServer((req, res) => {
      let corpo = ''
      req.on('data', (d) => (corpo += d))
      req.on('end', () => {
        recebidas.push({ metodo: req.method ?? '', caminho: req.url ?? '', autorizacao: String(req.headers.authorization ?? ''), corpo })
        res.setHeader('content-type', 'application/json')
        if (req.url?.startsWith('/api/clientes') && req.method === 'GET') {
          return res.end(JSON.stringify({ clientes: Array.from({ length: 50 }, (_, i) => ({ id: `c${i}`, nome: i === 7 ? 'Maria Silva' : `Cliente ${i}`, cidade: 'Recife', telefone: '81' })) }))
        }
        if (req.url === '/api/agente-claude/guia') return res.end(JSON.stringify({ guia: 'GUIA DE TESTE' }))
        if (req.method === 'POST' && req.url === '/api/clientes') {
          res.statusCode = 403
          return res.end(JSON.stringify({ mensagem: 'O agente Claude está em modo só consulta: nada é gravado.' }))
        }
        res.statusCode = 404
        res.end(JSON.stringify({ mensagem: 'Não encontrado.' }))
      })
    })
    await new Promise<void>((ok) => servidor.listen(0, '127.0.0.1', ok))
    url = `http://127.0.0.1:${(servidor.address() as AddressInfo).port}/api`
  })
  afterAll(() => new Promise<void>((ok) => servidor.close(() => ok())))

  /** Sobe o servidor MCP, manda as mensagens e devolve as respostas pelo id. */
  async function conversar(mensagens: Record<string, unknown>[], ambiente: Record<string, string>) {
    const processo = spawn(process.execPath, [path.join(pastaOriginal, 'mcp', 'erp-mcp.mjs')], {
      // Fora da pasta temporária do banco, para ela poder ser apagada no fim (Windows trava a pasta em uso).
      cwd: pastaOriginal,
      env: { ...process.env, ...ambiente },
      stdio: ['pipe', 'pipe', 'inherit'],
    })
    const respostas = new Map<number, Record<string, any>>()
    const esperadas = mensagens.filter((m) => m.id !== undefined).length
    let sobra = ''
    const fim = new Promise<void>((ok, falha) => {
      const relogio = setTimeout(() => falha(new Error('O servidor MCP não respondeu a tempo.')), 20_000)
      processo.stdout.on('data', (d) => {
        sobra += String(d)
        const linhas = sobra.split('\n')
        sobra = linhas.pop() ?? ''
        for (const linha of linhas.filter(Boolean)) {
          const m = JSON.parse(linha)
          respostas.set(m.id, m)
        }
        if (respostas.size >= esperadas) {
          clearTimeout(relogio)
          ok()
        }
      })
    })
    for (const m of mensagens) processo.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...m })}\n`)
    await fim
    const saiu = new Promise<void>((ok) => processo.on('exit', () => ok()))
    processo.stdin.end()
    await saiu
    return respostas
  }

  const iniciar = [
    { id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'teste', version: '1' } } },
    { method: 'notifications/initialized' },
  ]
  const chamarFerramenta = (id: number, name: string, args: Record<string, unknown>) => ({ id, method: 'tools/call', params: { name, arguments: args } })

  it('apresenta as ferramentas e consulta o ERP com a chave, devolvendo a lista enxuta', async () => {
    const r = await conversar(
      [
        ...iniciar,
        { id: 2, method: 'tools/list' },
        chamarFerramenta(3, 'erp_guia', {}),
        chamarFerramenta(4, 'erp_consultar', { caminho: 'clientes', parametros: { q: 'a' }, campos: ['nome'], limite: 5 }),
        chamarFerramenta(5, 'erp_consultar', { caminho: '/api/clientes', busca: 'maria' }),
      ],
      { ERP_URL: url, ERP_CHAVE: 'erpmcp_teste' }
    )
    expect(r.get(1)!.result).toMatchObject({ protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'erp' } })
    expect(r.get(2)!.result.tools.map((t: { name: string }) => t.name)).toEqual(['erp_guia', 'erp_consultar', 'erp_pendencias', 'erp_executar'])
    expect(r.get(3)!.result.content[0].text).toBe('GUIA DE TESTE')
    const lista = JSON.parse(r.get(4)!.result.content[0].text)
    expect(lista.clientes).toHaveLength(5)
    expect(lista.clientes[0]).toEqual({ id: 'c0', nome: 'Cliente 0' })
    expect(lista._lista).toEqual({ total: 50, mostrando: 5, pagina: 1, temMais: true })
    const busca = JSON.parse(r.get(5)!.result.content[0].text)
    expect(busca.clientes.map((c: { id: string }) => c.id)).toEqual(['c7'])
    const consulta = recebidas.find((x) => x.caminho === '/api/clientes?q=a')!
    expect(consulta).toMatchObject({ metodo: 'GET', autorizacao: 'Bearer erpmcp_teste' })
  }, 30_000)

  it('a recusa do ERP volta como erro legível; caminho para fora da API e falta de chave não saem do computador', async () => {
    const antes = recebidas.length
    const r = await conversar(
      [
        ...iniciar,
        chamarFerramenta(2, 'erp_executar', { metodo: 'POST', caminho: 'clientes', corpo: { nome: 'Novo' } }),
        chamarFerramenta(3, 'erp_consultar', { caminho: 'http://outro-lugar.example/x' }),
        chamarFerramenta(4, 'erp_consultar', { caminho: '../segredo' }),
        chamarFerramenta(5, 'erp_executar', { metodo: 'GET', caminho: 'clientes' }),
        { id: 6, method: 'recurso/inexistente' },
      ],
      { ERP_URL: url, ERP_CHAVE: 'erpmcp_teste' }
    )
    expect(r.get(2)!.result).toMatchObject({ isError: true })
    expect(r.get(2)!.result.content[0].text).toMatch(/só consulta.*HTTP 403/)
    expect(r.get(3)!.result.isError).toBe(true)
    expect(r.get(4)!.result.isError).toBe(true)
    expect(r.get(5)!.result.content[0].text).toMatch(/Método inválido/)
    expect(r.get(6)!.error.code).toBe(-32601)
    // Só a gravação recusada chegou ao ERP.
    expect(recebidas.slice(antes).map((x) => `${x.metodo} ${x.caminho}`)).toEqual(['POST /api/clientes'])
    expect(JSON.parse(recebidas[recebidas.length - 1].corpo)).toEqual({ nome: 'Novo' })

    const semChave = await conversar([...iniciar, chamarFerramenta(2, 'erp_consultar', { caminho: 'clientes' })], { ERP_URL: url, ERP_CHAVE: '' })
    expect(semChave.get(2)!.result.content[0].text).toMatch(/Falta a chave do agente/)
  }, 30_000)
})
