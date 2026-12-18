import Fastify from 'fastify'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ErroDaAplicacao } from '../../compartilhado/erros/ErroDaAplicacao.js'

vi.mock('../../compartilhado/utilitarios/token-jwt.js', () => ({ verificarTokenDeAutenticacao: vi.fn() }))
vi.mock('../usuarios/repositorio-usuarios.js', () => ({ repositorioDeUsuarios: { buscarPorId: vi.fn() } }))
vi.mock('../permissoes/repositorio-permissoes.js', () => ({ repositorioDePermissoes: { usuarioPossuiPermissao: vi.fn() } }))
vi.mock('../../compartilhado/banco-dados/cliente-prisma.js', () => ({ clientePrisma: {
  user: { findUnique: vi.fn() }, company: { findUnique: vi.fn() }, userCompany: { findUnique: vi.fn() },
} }))
vi.mock('./relatorio-estoque.js', () => ({ obterRelatorioEstoque: vi.fn() }))

import { verificarTokenDeAutenticacao } from '../../compartilhado/utilitarios/token-jwt.js'
import { clientePrisma } from '../../compartilhado/banco-dados/cliente-prisma.js'
import { repositorioDeUsuarios } from '../usuarios/repositorio-usuarios.js'
import { repositorioDePermissoes } from '../permissoes/repositorio-permissoes.js'
import { obterRelatorioEstoque } from './relatorio-estoque.js'
import { rotasRelatorioEstoque } from './rotas-relatorio-estoque.js'

describe('GET /relatorios/estoque', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    vi.mocked(verificarTokenDeAutenticacao).mockResolvedValue({ idDoUsuario: 'u', tokenVersion: 1 } as never)
    vi.mocked(clientePrisma.user.findUnique).mockResolvedValue({ id: 'u', active: true, tokenVersion: 1 } as never)
    vi.mocked(clientePrisma.company.findUnique).mockResolvedValue({ id: 'empresa' } as never)
    vi.mocked(repositorioDeUsuarios.buscarPorId).mockResolvedValue({ roles: [{ role: { name: 'operador' } }] } as never)
    vi.mocked(clientePrisma.userCompany.findUnique).mockResolvedValue({ userId: 'u', companyId: 'empresa' } as never)
    vi.mocked(repositorioDePermissoes.usuarioPossuiPermissao).mockResolvedValue(true)
    vi.mocked(obterRelatorioEstoque).mockResolvedValue({ data: '2026-12-03', linhas: [], totais: { produtos: 0 } } as never)
  })
  async function pedir(empresa = 'empresa') {
    const app = Fastify()
    app.setErrorHandler((erro, _request, reply) => reply.code(erro instanceof ErroDaAplicacao ? erro.codigoHttp : 500).send({ mensagem: erro instanceof Error ? erro.message : String(erro) }))
    await app.register(rotasRelatorioEstoque, { prefix: '/relatorios' })
    try { return await app.inject({ method: 'GET', url: '/relatorios/estoque', headers: { 'x-company-id': empresa } }) }
    finally { await app.close() }
  }
  it('consulta somente a empresa ativa autorizada', async () => {
    expect((await pedir()).statusCode).toBe(200)
    expect(obterRelatorioEstoque).toHaveBeenCalledWith('empresa')
  })
  it('bloqueia falta de permissão e outra empresa', async () => {
    vi.mocked(repositorioDePermissoes.usuarioPossuiPermissao).mockResolvedValue(false)
    expect((await pedir()).statusCode).toBe(403)
    vi.mocked(repositorioDePermissoes.usuarioPossuiPermissao).mockResolvedValue(true)
    vi.mocked(clientePrisma.userCompany.findUnique).mockResolvedValue(null)
    expect((await pedir('outra')).statusCode).toBe(403)
    expect(obterRelatorioEstoque).not.toHaveBeenCalled()
  })
  it('exige empresa ativa antes da consulta', async () => {
    expect((await pedir('')).statusCode).toBe(400)
    expect(obterRelatorioEstoque).not.toHaveBeenCalled()
  })
})
