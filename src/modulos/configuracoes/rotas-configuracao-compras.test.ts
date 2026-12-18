import Fastify from 'fastify'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../../compartilhado/utilitarios/token-jwt.js', () => ({ verificarTokenDeAutenticacao: vi.fn() }))
vi.mock('../usuarios/repositorio-usuarios.js', () => ({ repositorioDeUsuarios: { buscarPorId: vi.fn() } }))
vi.mock('../permissoes/repositorio-permissoes.js', () => ({ repositorioDePermissoes: { usuarioPossuiPermissao: vi.fn() } }))
vi.mock('../acesso/servico-acesso-aba.js', () => ({ exigirAcessoAba: vi.fn() }))
vi.mock('../../compartilhado/banco-dados/cliente-prisma.js', () => ({ clientePrisma: {
  user: { findUnique: vi.fn() }, company: { findUnique: vi.fn() }, userCompany: { findUnique: vi.fn() },
} }))
vi.mock('./servico-configuracao-compras.js', () => ({ servicoConfiguracaoCompras: { obter: vi.fn(), gravar: vi.fn() } }))
vi.mock('./acompanhamento-compras.js', () => ({ acompanhamentoCompras: vi.fn() }))

import { verificarTokenDeAutenticacao } from '../../compartilhado/utilitarios/token-jwt.js'
import { repositorioDeUsuarios } from '../usuarios/repositorio-usuarios.js'
import { repositorioDePermissoes } from '../permissoes/repositorio-permissoes.js'
import { exigirAcessoAba } from '../acesso/servico-acesso-aba.js'
import { clientePrisma } from '../../compartilhado/banco-dados/cliente-prisma.js'
import { servicoConfiguracaoCompras } from './servico-configuracao-compras.js'
import { acompanhamentoCompras } from './acompanhamento-compras.js'
import { configuracaoComprasPadrao, esquemaConfiguracaoCompras } from './esquema-configuracao-compras.js'
import { rotasConfiguracaoCompras } from './rotas-configuracao-compras.js'

describe('rotas de Configurações → Compras', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    vi.mocked(verificarTokenDeAutenticacao).mockResolvedValue({ idDoUsuario: 'u', tokenVersion: 1 } as never)
    vi.mocked(clientePrisma.user.findUnique).mockResolvedValue({ id: 'u', active: true, tokenVersion: 1 } as never)
    vi.mocked(clientePrisma.company.findUnique).mockResolvedValue({ id: 'a' } as never)
    vi.mocked(repositorioDeUsuarios.buscarPorId).mockResolvedValue({ roles: [{ role: { name: 'admin' } }] } as never)
    vi.mocked(repositorioDePermissoes.usuarioPossuiPermissao).mockResolvedValue(true)
    vi.mocked(servicoConfiguracaoCompras.obter).mockResolvedValue(esquemaConfiguracaoCompras.parse(configuracaoComprasPadrao))
    vi.mocked(servicoConfiguracaoCompras.gravar).mockResolvedValue(esquemaConfiguracaoCompras.parse(configuracaoComprasPadrao))
    vi.mocked(acompanhamentoCompras).mockResolvedValue({ competencia: '2026-12' } as never)
  })

  async function pedir(method: 'GET' | 'PUT', url = '/', payload?: object, headers: Record<string, string> = { 'x-company-id': 'a' }) {
    const app = Fastify()
    await app.register(rotasConfiguracaoCompras, { prefix: '/configuracoes-compras' })
    try { return await app.inject({ method, url: `/configuracoes-compras${url}`, headers, ...(payload ? { payload } : {}) }) }
    finally { await app.close() }
  }

  it('nega sessão ausente e permissão ausente', async () => {
    vi.mocked(clientePrisma.user.findUnique).mockResolvedValue(null)
    expect((await pedir('GET')).statusCode).toBe(401)
    vi.mocked(clientePrisma.user.findUnique).mockResolvedValue({ id: 'u', active: true, tokenVersion: 1 } as never)
    vi.mocked(repositorioDePermissoes.usuarioPossuiPermissao).mockResolvedValue(false)
    expect((await pedir('GET')).statusCode).toBe(403)
  })

  it('usa só a empresa da sessão e exige acesso à aba', async () => {
    expect((await pedir('GET', '')).statusCode).toBe(200)
    expect(servicoConfiguracaoCompras.obter).toHaveBeenCalledWith('a')
    expect(exigirAcessoAba).toHaveBeenCalledWith('u', 'configuracoes', 'compras:limites')
    expect((await pedir('GET', '/acompanhamento?competencia=2026-12')).statusCode).toBe(200)
    expect(acompanhamentoCompras).toHaveBeenCalledWith('a', '2026-12')
    expect((await pedir('PUT', '/', configuracaoComprasPadrao)).statusCode).toBe(200)
    expect(servicoConfiguracaoCompras.gravar).toHaveBeenCalledWith('a', expect.anything(), 'u')
    expect((await pedir('PUT', '/', { ...configuracaoComprasPadrao, companyId: 'b' })).statusCode).toBe(400)
  })
})
