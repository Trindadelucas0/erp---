// @vitest-environment node
/**
 * Login pela API, de ponta a ponta, num banco de teste em pasta temporária:
 * limite de tentativas e senha de exemplo recusada no sistema publicado.
 */
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { NextRequest } from 'next/server'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'

type Tratar = (req: NextRequest, contexto: { params: Promise<{ rota: string[] }> }) => Promise<Response>

const pastaOriginal = process.cwd()
let pasta = ''
let tratar: Tratar
let limparTentativasDeLogin: () => void

const sha = (senha: string) => createHash('sha256').update(senha).digest('hex')
const pessoa = (id: string, login: string, senha: string) => ({
  id,
  nome: id,
  cargoId: 'cg-admin',
  ativo: true,
  acesso: { habilitado: true, loginLegado: login, senhaHash: sha(senha) },
})

async function entrar(login: string, senha: string, endereco = '200.0.0.1') {
  const req = new NextRequest('http://localhost/api/auth/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-forwarded-for': endereco },
    body: JSON.stringify({ login, senha }),
  })
  const resposta = await tratar(req, { params: Promise.resolve({ rota: ['auth', 'login'] }) })
  const json = ((await resposta.json().catch(() => null)) ?? {}) as Record<string, unknown>
  return { status: resposta.status, json }
}

beforeAll(async () => {
  pasta = mkdtempSync(path.join(tmpdir(), 'erp-login-teste-'))
  mkdirSync(path.join(pasta, 'dados'))
  writeFileSync(
    path.join(pasta, 'dados', 'db.json'),
    JSON.stringify({
      usuarios: [],
      papeis: [],
      empresas: [{ id: 'e1', name: 'Empresa teste', active: true }],
      cargos: [{ id: 'cg-admin', nome: 'Administrador', acesso: { administrador: true, paginas: [], permissoes: [] } }],
      funcionarios: [pessoa('adm', 'admin', 'admin123'), pessoa('maria', 'maria', 'senha-boa-de-teste')],
      sessoes: {},
    })
  )
  // O caminho do banco é lido de process.cwd() quando o módulo carrega: troca a pasta antes de importar.
  process.chdir(pasta)
  tratar = (await import('@/app/api/[...rota]/route')).POST as unknown as Tratar
  limparTentativasDeLogin = (await import('@/lib/servidor/protecao-login')).limparTentativasDeLogin
}, 120_000)

afterEach(() => {
  vi.unstubAllEnvs()
  limparTentativasDeLogin()
})

afterAll(() => {
  process.chdir(pastaOriginal)
  rmSync(pasta, { recursive: true, force: true })
})

describe('limite de tentativas no login', () => {
  it('5 senhas erradas travam a pessoa naquele endereço, mesmo com a senha certa depois', async () => {
    for (let i = 0; i < 5; i++) expect((await entrar('maria', 'errada')).status).toBe(401)
    const travado = await entrar('maria', 'senha-boa-de-teste')
    expect(travado.status).toBe(429)
    expect(String(travado.json.mensagem)).toMatch(/Aguarde 15 minutos/)
    // De outro endereço a mesma pessoa entra normalmente.
    const outro = await entrar('maria', 'senha-boa-de-teste', '200.0.0.2')
    expect(outro.status).toBe(200)
    expect(typeof outro.json.token).toBe('string')
  })

  it('pessoa que não existe conta como tentativa errada', async () => {
    for (let i = 0; i < 5; i++) expect((await entrar('ninguem', 'x')).status).toBe(401)
    expect((await entrar('ninguem', 'x')).status).toBe(429)
  })
})

describe('senha de exemplo', () => {
  it('entra no computador de desenvolvimento', async () => {
    expect((await entrar('admin', 'admin123')).status).toBe(200)
  })

  it('é recusada no sistema publicado, com o motivo escrito', async () => {
    vi.stubEnv('NODE_ENV', 'production')
    const r = await entrar('admin', 'admin123')
    expect(r.status).toBe(403)
    expect(String(r.json.mensagem)).toMatch(/senha de exemplo/)
    expect(r.json.token).toBeUndefined()
    // Senha própria continua entrando.
    expect((await entrar('maria', 'senha-boa-de-teste')).status).toBe(200)
  })
})
