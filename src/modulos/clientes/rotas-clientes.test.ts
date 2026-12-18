import Fastify from 'fastify'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ErroDaAplicacao } from '../../compartilhado/erros/ErroDaAplicacao.js'

vi.mock('../../compartilhado/utilitarios/token-jwt.js', () => ({ verificarTokenDeAutenticacao: vi.fn() }))
vi.mock('../usuarios/repositorio-usuarios.js', () => ({ repositorioDeUsuarios: { buscarPorId: vi.fn() } }))
vi.mock('../permissoes/repositorio-permissoes.js', () => ({ repositorioDePermissoes: { usuarioPossuiPermissao: vi.fn() } }))
vi.mock('../../compartilhado/banco-dados/cliente-prisma.js', () => ({ clientePrisma: {
  user: { findUnique: vi.fn() }, company: { findUnique: vi.fn() }, userCompany: { findUnique: vi.fn() },
} }))
vi.mock('./servico-clientes.js', () => ({ servicoDeClientes: { criarCliente: vi.fn() } }))

import { verificarTokenDeAutenticacao } from '../../compartilhado/utilitarios/token-jwt.js'
import { clientePrisma } from '../../compartilhado/banco-dados/cliente-prisma.js'
import { repositorioDeUsuarios } from '../usuarios/repositorio-usuarios.js'
import { repositorioDePermissoes } from '../permissoes/repositorio-permissoes.js'
import { servicoDeClientes } from './servico-clientes.js'
import { rotasDeClientes } from './rotas-clientes.js'

describe('POST /clientes', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    vi.mocked(verificarTokenDeAutenticacao).mockResolvedValue({ idDoUsuario: 'u', tokenVersion: 1 } as never)
    vi.mocked(clientePrisma.user.findUnique).mockResolvedValue({ id: 'u', active: true, tokenVersion: 1 } as never)
    vi.mocked(clientePrisma.company.findUnique).mockResolvedValue({ id: 'empresa' } as never)
    vi.mocked(repositorioDeUsuarios.buscarPorId).mockResolvedValue({ roles: [{ role: { name: 'admin' } }] } as never)
    vi.mocked(repositorioDePermissoes.usuarioPossuiPermissao).mockResolvedValue(true)
    vi.mocked(servicoDeClientes.criarCliente).mockResolvedValue({ id: 'cliente' } as never)
  })

  async function criar(payload: object) {
    const app = Fastify()
    app.setErrorHandler((erro, _request, reply) => reply.code(erro instanceof ErroDaAplicacao ? erro.codigoHttp : 500).send({ message: erro instanceof Error ? erro.message : String(erro) }))
    await app.register(rotasDeClientes, { prefix: '/clientes' })
    try {
      return await app.inject({ method: 'POST', url: '/clientes', headers: { 'x-company-id': 'empresa' }, payload })
    } finally {
      await app.close()
    }
  }

  it('aceita cadastro sem e-mail e encaminha para a empresa da sessão', async () => {
    const resposta = await criar({ tipo: 'PF', nome: 'Maria Silva', cpf: '52998224725', telefone: '11999999999' })
    expect(resposta.statusCode).toBe(201)
    expect(servicoDeClientes.criarCliente).toHaveBeenCalledWith(
      expect.objectContaining({ telefone: '11999999999' }), 'empresa', 'u',
    )
    expect(vi.mocked(servicoDeClientes.criarCliente).mock.calls[0][0]).not.toHaveProperty('email')
  })

  it('bloqueia cadastro sem telefone ou com e-mail inválido antes de gravar', async () => {
    expect((await criar({ tipo: 'PF', nome: 'Maria Silva', cpf: '52998224725' })).statusCode).toBe(400)
    expect((await criar({ tipo: 'PF', nome: 'Maria Silva', cpf: '52998224725', telefone: '11999999999', email: 'invalido' })).statusCode).toBe(400)
    expect(servicoDeClientes.criarCliente).not.toHaveBeenCalled()
  })
})
