import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'

const get = vi.hoisted(() => vi.fn())
vi.mock('@/services/api', () => ({ clienteHttp: { get } }))
import { MinhaComissao } from './minha-comissao'

afterEach(cleanup)

it('a comissão só é buscada e mostrada ao clicar, e some ao ocultar', async () => {
  get.mockResolvedValue({ data: { competencia: '2026-12', comissao: 30, base: 1500, regra: '2% sobre as vendas.', semRegra: '', sobra: { comissaoDoMes: 30, trazido: 0, sobra: 0 }, contrachequeFechado: false } })
  render(<MinhaComissao />)
  expect(get).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Ver minha comissão' }))
  expect((await screen.findByText(/Comissão de dezembro/)).textContent).toMatch(/R\$\s?30,00/)
  expect(get).toHaveBeenCalledWith('/metas-vendas/minha-comissao')
  fireEvent.click(screen.getByRole('button', { name: 'Ocultar minha comissão' }))
  expect(screen.queryByText(/Comissão de dezembro/)).toBeNull()
})
