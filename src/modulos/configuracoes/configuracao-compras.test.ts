import { beforeEach, describe, expect, it, vi } from 'vitest'
import { configuracaoComprasPadrao, esquemaConfiguracaoCompras } from './esquema-configuracao-compras.js'

vi.mock('../../compartilhado/banco-dados/cliente-prisma.js', () => ({ clientePrisma: {
  pedidoCompra: { findMany: vi.fn() },
} }))
vi.mock('./servico-configuracao-compras.js', () => ({ servicoConfiguracaoCompras: { obter: vi.fn() } }))
import { clientePrisma } from '../../compartilhado/banco-dados/cliente-prisma.js'
import { servicoConfiguracaoCompras } from './servico-configuracao-compras.js'
import { conferirLimiteCompra } from './conferir-limite-compra.js'

const pedido = { id: 'pedido', fornecedorPessoaId: 'fornecedor', valorFrete: null, creditoAplicado: null,
  itens: [{ total: 70, totalLiquido: 70, produto: { marca: 'Marca X' } }] }

describe('configuração de compras', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    vi.mocked(servicoConfiguracaoCompras.obter).mockResolvedValue(esquemaConfiguracaoCompras.parse(configuracaoComprasPadrao))
    vi.mocked(clientePrisma.pedidoCompra.findMany).mockResolvedValue([])
  })

  it('rejeita companhia no corpo, percentual inválido e fornecedor repetido', () => {
    expect(esquemaConfiguracaoCompras.safeParse({ ...configuracaoComprasPadrao, companyId: 'outra' }).success).toBe(false)
    expect(esquemaConfiguracaoCompras.safeParse({ ...configuracaoComprasPadrao, alertaPercentual: 101 }).success).toBe(false)
    const f = { fornecedorId: '456c132e-080d-4846-a064-a1a2733db87d', fornecedorNome: 'Fornecedor', valorMensal: 10 }
    expect(esquemaConfiguracaoCompras.safeParse({ ...configuracaoComprasPadrao, limitesFornecedor: [f, f] }).success).toBe(false)
    expect(esquemaConfiguracaoCompras.safeParse({ ...configuracaoComprasPadrao, limitesPorMes: { '2026-12': 0 } }).success).toBe(true)
  })

  it('bloqueia limite geral e usa apenas pedidos da empresa e do mês', async () => {
    vi.mocked(servicoConfiguracaoCompras.obter).mockResolvedValue(esquemaConfiguracaoCompras.parse({ ...configuracaoComprasPadrao, limiteMensalPadrao: 100, politica: 'bloquear' }))
    vi.mocked(clientePrisma.pedidoCompra.findMany).mockResolvedValue([{ ...pedido, id: 'outro', itens: [{ ...pedido.itens[0], total: 40, totalLiquido: 40 }] }] as never)
    await expect(conferirLimiteCompra('empresa-a', pedido, true, new Date(2026, 11, 3))).rejects.toMatchObject({ statusCode: 409 })
    expect(clientePrisma.pedidoCompra.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ companyId: 'empresa-a', id: { not: 'pedido' } }) }))
  })

  it('respeita alçada antes de aprovar', async () => {
    vi.mocked(servicoConfiguracaoCompras.obter).mockResolvedValue(esquemaConfiguracaoCompras.parse({ ...configuracaoComprasPadrao, alcadaAprovacao: 50 }))
    await expect(conferirLimiteCompra('empresa-a', pedido, false)).rejects.toMatchObject({ statusCode: 403 })
    expect(clientePrisma.pedidoCompra.findMany).not.toHaveBeenCalled()
  })
})
