// @vitest-environment node
/**
 * Formato do DANFE na Focus (POST /focus-nfe/formato-danfe), pela API, com a Focus simulada:
 * nenhuma chamada sai para a internet. Confere o endereço usado, quem pode, o que é gravado
 * e que o token de produção não fica em lugar nenhum.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { NextRequest } from 'next/server'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

type Tratar = (req: NextRequest, contexto: { params: Promise<{ rota: string[] }> }) => Promise<Response>
type Linha = Record<string, unknown>

const pastaOriginal = process.cwd()
let pasta = ''
let tratar: Tratar

const TOKEN = 'token-de-producao-de-teste-123'
const CNPJ = '11222333000181'
const agora = new Date().toISOString()
const pessoa = (id: string, cargoId: string) => ({ id, nome: `Pessoa ${id}`, cargoId, ativo: true, acesso: { habilitado: true } })

function bancoDeTeste() {
  return {
    usuarios: [],
    papeis: [],
    empresas: [{ id: 'e1', name: 'Empresa teste', cnpj: '11.222.333/0001-81', active: true }],
    cargos: [
      { id: 'cg-admin', nome: 'Administrador', acesso: { administrador: true, paginas: [], permissoes: [] } },
      { id: 'cg-fin', nome: 'Financeiro', acesso: { administrador: false, paginas: ['configuracoes'], permissoes: ['configuracoes:view', 'configuracoes:edit'], bloqueios: [] } },
    ],
    funcionarios: [pessoa('adm', 'cg-admin'), pessoa('fin', 'cg-fin')],
    sessoes: Object.fromEntries(['adm', 'fin'].map((p) => [`tk-${p}`, { pessoaId: p, criadaEm: agora }])),
    focusNfe: { apiToken: 'token-de-homologacao-salvo', homologacao: true },
  }
}

/** Focus simulada: uma empresa, com o formato que estiver em `naFocus`. */
let naFocus = 'portrait'
let chamadas: { metodo: string; url: string; autorizacao: string; corpo: unknown }[] = []
let responder: ((metodo: string, url: string) => Response | null) | null = null
const jsonResp = (corpo: unknown, status = 200) => new Response(JSON.stringify(corpo), { status, headers: { 'content-type': 'application/json' } })

function focusSimulada(entrada: unknown, opcoes?: { method?: string; headers?: Record<string, string>; body?: string }) {
  const url = String(entrada)
  const metodo = opcoes?.method ?? 'GET'
  const corpo = opcoes?.body ? JSON.parse(opcoes.body) : null
  chamadas.push({ metodo, url, autorizacao: String(opcoes?.headers?.Authorization ?? ''), corpo })
  const especial = responder?.(metodo, url)
  if (especial) return Promise.resolve(especial)
  if (metodo === 'GET') return Promise.resolve(jsonResp([{ id: 77, cnpj: '00000000000100', nome: 'Outra' }, { id: 42, cnpj: CNPJ, nome: 'Empresa teste LTDA', orientacao_danfe: naFocus }]))
  naFocus = String((corpo as Linha).orientacao_danfe)
  return Promise.resolve(jsonResp({ id: 42, cnpj: CNPJ, nome: 'Empresa teste LTDA', orientacao_danfe: naFocus }))
}

async function chamar(corpo: Linha, token = 'tk-adm') {
  const caminho = '/focus-nfe/formato-danfe'
  const req = new NextRequest(`http://localhost/api${caminho}`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify(corpo),
  })
  const resposta = await tratar(req, { params: Promise.resolve({ rota: caminho.split('/').filter(Boolean) }) })
  const json = ((await resposta.json().catch(() => null)) ?? {}) as Linha
  return { status: resposta.status, json, mensagem: String(json.mensagem ?? '') }
}

const arquivo = (nome: string) => path.join(pasta, 'dados', nome)
const bancoGravado = () => JSON.parse(readFileSync(arquivo('db.json'), 'utf8')) as Linha

beforeAll(async () => {
  pasta = mkdtempSync(path.join(tmpdir(), 'erp-formato-danfe-teste-'))
  mkdirSync(path.join(pasta, 'dados'))
  writeFileSync(arquivo('db.json'), JSON.stringify(bancoDeTeste()))
  process.chdir(pasta)
  tratar = (await import('@/app/api/[...rota]/route')).POST as unknown as Tratar
}, 120_000)

afterAll(() => {
  process.chdir(pastaOriginal)
  rmSync(pasta, { recursive: true, force: true })
})

beforeEach(() => {
  naFocus = 'portrait'
  chamadas = []
  responder = null
  vi.stubGlobal('fetch', vi.fn(focusSimulada))
})

afterEach(() => vi.unstubAllGlobals())

describe('formato do DANFE na Focus', () => {
  it('consulta sem trocar nada: só lê, no endereço de produção, a empresa do CNPJ cadastrado', async () => {
    const r = await chamar({ tokenProducao: TOKEN })
    expect(r.status).toBe(200)
    expect(r.json).toMatchObject({ formato: 'portrait', aplicado: false })
    expect(r.mensagem).toMatch(/Retrato/)
    expect(chamadas).toHaveLength(1)
    expect(chamadas[0]).toMatchObject({ metodo: 'GET', url: `https://api.focusnfe.com.br/v2/empresas?cnpj=${CNPJ}` })
    expect(chamadas[0].autorizacao).toBe(`Basic ${Buffer.from(`${TOKEN}:`).toString('base64')}`)
    expect(bancoGravado().focusNfe).not.toHaveProperty('formatoDanfe')
  })

  it('troca para o simplificado: envia só o campo do formato, para a empresa certa, e registra a troca', async () => {
    const r = await chamar({ tokenProducao: TOKEN, formato: 'simplified' })
    expect(r.status).toBe(200)
    expect(r.json).toMatchObject({ formato: 'simplified', aplicado: true })
    expect(r.mensagem).toMatch(/Simplificado \(tipo 2\)/)
    expect(chamadas.map((c) => `${c.metodo} ${c.url}`)).toEqual([
      `GET https://api.focusnfe.com.br/v2/empresas?cnpj=${CNPJ}`,
      'PUT https://api.focusnfe.com.br/v2/empresas/42',
    ])
    expect(chamadas[1].corpo).toEqual({ orientacao_danfe: 'simplified' })
    expect(naFocus).toBe('simplified')
    const salvo = bancoGravado().focusNfe as Linha
    expect(salvo.formatoDanfe).toMatchObject({ formato: 'simplified' })
    // O token de homologação salvo continua lá, intacto.
    expect(salvo.apiToken).toBe('token-de-homologacao-salvo')
  })

  it('o token de produção não fica no banco, na resposta nem na auditoria', async () => {
    const r = await chamar({ tokenProducao: TOKEN, formato: 'landscape' })
    expect(r.status).toBe(200)
    expect(JSON.stringify(r.json)).not.toContain(TOKEN)
    expect(readFileSync(arquivo('db.json'), 'utf8')).not.toContain(TOKEN)
    const auditoria = arquivo('auditoria.jsonl')
    await vi.waitFor(() => expect(existsSync(auditoria)).toBe(true))
    const linhas = readFileSync(auditoria, 'utf8')
    expect(linhas).toContain('focus-nfe/formato-danfe')
    expect(linhas).not.toContain(TOKEN)
  })

  it('só o Administrador: outro cargo é recusado e a Focus nem é chamada', async () => {
    const r = await chamar({ tokenProducao: TOKEN, formato: 'simplified' }, 'tk-fin')
    expect(r.status).toBe(403)
    expect(chamadas).toHaveLength(0)
    expect(naFocus).toBe('portrait')
  })

  it('recusa sem chamar a Focus: token em branco e formato desconhecido', async () => {
    expect((await chamar({ tokenProducao: '' })).status).toBe(400)
    const invalido = await chamar({ tokenProducao: TOKEN, formato: 'etiqueta' })
    expect(invalido.status).toBe(400)
    expect(invalido.mensagem).toMatch(/inválido/)
    expect(chamadas).toHaveLength(0)
  })

  it('token recusado pela Focus: explica em texto e não troca nada', async () => {
    responder = () => jsonResp({ mensagem: 'Acesso negado' }, 401)
    const r = await chamar({ tokenProducao: TOKEN, formato: 'simplified' })
    expect(r.status).toBe(400)
    expect(r.mensagem).toMatch(/recusou o token/)
    expect(chamadas.every((c) => c.metodo === 'GET')).toBe(true)
  })

  it('CNPJ que a conta da Focus não tem: não troca a configuração de outra empresa', async () => {
    responder = (metodo) => (metodo === 'GET' ? jsonResp([{ id: 77, cnpj: '00000000000100', nome: 'Outra' }]) : null)
    const r = await chamar({ tokenProducao: TOKEN, formato: 'simplified' })
    expect(r.status).toBe(404)
    expect(chamadas.some((c) => c.metodo === 'PUT')).toBe(false)
  })

  it('a Focus recusa a troca: mostra o motivo dela e não registra como feita', async () => {
    const antes = JSON.stringify(bancoGravado().focusNfe)
    responder = (metodo) => (metodo === 'PUT' ? jsonResp({ erros: [{ campo: 'orientacao_danfe', mensagem: 'valor não permitido' }] }, 422) : null)
    const r = await chamar({ tokenProducao: TOKEN, formato: 'simplified' })
    expect(r.status).toBe(502)
    expect(r.mensagem).toMatch(/orientacao_danfe: valor não permitido/)
    expect(JSON.stringify(bancoGravado().focusNfe)).toBe(antes)
  })

  it('a Focus responde sem erro mas não gravou: avisa em vez de dizer que trocou', async () => {
    responder = (metodo) => (metodo === 'PUT' ? jsonResp({ id: 42, cnpj: CNPJ, orientacao_danfe: 'portrait' }) : null)
    const r = await chamar({ tokenProducao: TOKEN, formato: 'simplified' })
    expect(r.status).toBe(502)
    expect(r.mensagem).toMatch(/formato gravado lá é “Retrato/)
  })

  it('sem conexão com a Focus: erro em texto', async () => {
    vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new Error('rede'))))
    const r = await chamar({ tokenProducao: TOKEN })
    expect(r.status).toBe(502)
    expect(r.mensagem).toMatch(/Sem conexão/)
  })
})
