import { render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ get: vi.fn() }))

vi.mock('@/services/api', () => ({ clienteHttp: { get: mocks.get } }))
vi.mock('@/hooks/use-permissao', () => ({ usePermissao: () => true }))
vi.mock('@/components/compartilhado/proteger-rota', () => ({
  ProtegerRota: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}))

import PaginaConfirmarDevolucao from '@/app/confirmar-devolucao/page'

describe('Confirmar devolução', () => {
  beforeEach(() => mocks.get.mockReset())

  it('mostra a fila paginada retornada pela API de conferência', async () => {
    mocks.get.mockResolvedValue({
      data: {
        lista: [{ id: 'devolucao-1', status: 'solicitada', venda: { numero: 42, clienteNome: 'Cliente Teste' } }],
        total: 1,
        porPagina: 25,
      },
    })

    render(<PaginaConfirmarDevolucao />)

    expect(await screen.findByText('Venda 42 · Cliente Teste')).toBeInTheDocument()
    expect(mocks.get).toHaveBeenCalledWith('/devolucoes-venda/conferencia', expect.objectContaining({ params: { pagina: 1 } }))
  })

  it('mostra erro legível se a API responder com o formato antigo', async () => {
    mocks.get.mockResolvedValue({ data: { pendentes: [], recentes: [] } })

    render(<PaginaConfirmarDevolucao />)

    expect(await screen.findByRole('alert')).toHaveTextContent('A lista de devoluções veio em um formato inesperado')
  })
})
