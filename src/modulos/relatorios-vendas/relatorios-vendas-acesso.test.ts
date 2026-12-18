import { beforeEach, expect, it, vi } from 'vitest'

const banco = vi.hoisted(() => ({
  usuario: vi.fn(), acesso: vi.fn(), pedidos: vi.fn(), devolucoes: vi.fn(), membros: vi.fn(),
}))

vi.mock('../../compartilhado/banco-dados/cliente-prisma.js', () => ({
  clientePrisma: {
    user: { findUnique: banco.usuario },
    funcionarioAcesso: { findUnique: banco.acesso },
    $transaction: async (executar: (tx: unknown) => unknown) => executar({
      pedidoVenda: { findMany: banco.pedidos },
      devolucaoVenda: { findMany: banco.devolucoes },
      userCompany: { findMany: banco.membros },
    }),
  },
}))

import { vendasDoPeriodo } from './relatorios-vendas.js'

beforeEach(() => {
  vi.clearAllMocks()
  banco.pedidos.mockResolvedValue([])
  banco.devolucoes.mockResolvedValue([])
  banco.membros.mockResolvedValue([])
})

it('limita pedidos e devoluções ao vendedor da empresa ativa', async () => {
  banco.usuario.mockResolvedValue({ cargo: 'Atendimento', roles: [] })
  banco.acesso.mockResolvedValue({ funcionario: { cargo: { nome: 'Vendedor' } } })

  const resposta = await vendasDoPeriodo('empresa-a', { inicio: '2026-12-01', fim: '2026-12-02' }, 'usuario-a')

  expect(resposta.somenteProprias).toBe(true)
  expect(banco.pedidos.mock.calls[0][0].where.orcamento).toMatchObject({ companyId: 'empresa-a', vendedorId: 'usuario-a' })
  expect(banco.devolucoes.mock.calls[0][0].where.venda.orcamento).toMatchObject({ companyId: 'empresa-a', vendedorId: 'usuario-a' })
})

it('mantém a visão geral para administrador mesmo com cargo de vendedor', async () => {
  banco.usuario.mockResolvedValue({ cargo: 'Vendedor', roles: [{ role: { name: 'admin' } }] })
  banco.acesso.mockResolvedValue(null)

  const resposta = await vendasDoPeriodo('empresa-a', { inicio: '2026-12-01', fim: '2026-12-02' }, 'usuario-a')

  expect(resposta.somenteProprias).toBe(false)
  expect(banco.pedidos.mock.calls[0][0].where.orcamento).not.toHaveProperty('vendedorId')
  expect(banco.devolucoes.mock.calls[0][0].where.venda.orcamento).not.toHaveProperty('vendedorId')
})
