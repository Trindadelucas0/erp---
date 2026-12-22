import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'

const http = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }))
vi.mock('@/services/api', () => ({ clienteHttp: http }))

import { PixQrCodeDoCaixa } from './pix-qr-code'

beforeEach(() => {
  http.get.mockReset().mockResolvedValue({ data: { pix: null } })
  http.post.mockReset().mockReturnValue(new Promise(() => undefined))
})

it.each([
  ['caixa, parte de um pagamento dividido', { valor: 40, total: 100 }, { orcamentoId: 'o1', valor: 40 }],
  ['caixa, valor inteiro', { total: 100 }, { orcamentoId: 'o1' }],
  ['vendedor, parte', { valor: 40, total: 100, doVendedor: true }, { orcamentoId: 'o1', origem: 'vendedor', valor: 40 }],
])('cobra o valor certo: %s', async (_nome, props, esperado) => {
  render(<PixQrCodeDoCaixa orcamentoId="o1" valorFormatado="R$ 40,00" aoMudar={() => undefined} {...props} />)
  fireEvent.click(screen.getByRole('button', { name: /Gerar QR Code/ }))
  await waitFor(() => expect(http.post).toHaveBeenCalledWith('/receber-pagamento/pix', esperado))
})