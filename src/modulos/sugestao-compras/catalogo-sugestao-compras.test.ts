import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../../compartilhado/banco-dados/cliente-prisma.js', () => ({
  clientePrisma: {
    produto: { findMany: vi.fn() },
  },
}))
vi.mock('../produtos/servico-produtos.js', () => ({
  servicoDeProdutos: { listarProdutos: vi.fn() },
}))

import { clientePrisma } from '../../compartilhado/banco-dados/cliente-prisma.js'
import { servicoDeProdutos } from '../produtos/servico-produtos.js'
import { listarMarcasSugestao, listarProdutosSugestao } from './servico-sugestao-compras.js'

describe('catálogo da sugestão de compras', () => {
  beforeEach(() => vi.resetAllMocks())

  it('reaproveita a busca paginada de produtos da empresa ativa', async () => {
    const resposta = { produtos: [{ id: 'p1', nomeVenda: 'Tubo Esgoto' }], total: 81, pagina: 2, limite: 50 }
    vi.mocked(servicoDeProdutos.listarProdutos).mockResolvedValue(resposta as never)

    await expect(listarProdutosSugestao('empresa-a', {
      busca: 'esgoto 75',
      pagina: 2,
      limite: 50,
    })).resolves.toEqual(resposta)

    expect(servicoDeProdutos.listarProdutos).toHaveBeenCalledWith('empresa-a', {
      busca: 'esgoto 75',
      incluirInativos: true,
      resumo: true,
      pagina: 2,
      limite: 50,
      ordenarPor: 'nomeVenda',
      direcao: 'asc',
    })
  })

  it('lista todas as marcas usadas por produtos da empresa ativa', async () => {
    vi.mocked(clientePrisma.produto.findMany).mockResolvedValue([
      { marca: 'Cortag' },
      { marca: 'Tigre' },
    ] as never)

    await expect(listarMarcasSugestao('empresa-a')).resolves.toEqual({
      marcas: ['Cortag', 'Tigre'],
    })
    expect(clientePrisma.produto.findMany).toHaveBeenCalledWith({
      where: { companyId: 'empresa-a', marca: { not: '' } },
      distinct: ['marca'],
      select: { marca: true },
      orderBy: { marca: 'asc' },
    })
  })
})
