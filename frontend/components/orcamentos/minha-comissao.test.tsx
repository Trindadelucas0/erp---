import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { MinhaComissao as Dados } from '@/lib/vendas/minha-comissao'

const get = vi.hoisted(() => vi.fn())
vi.mock('@/services/api', () => ({ clienteHttp: { get } }))
import { MinhaComissao } from './minha-comissao'

afterEach(cleanup)
beforeEach(() => get.mockReset())

const linha = (id: string, valor: number, comissao: number, motivo = '') => ({
  id, numero: id, data: '2026-12-05', cliente: `Cliente ${id}`, valor, base: motivo ? 0 : valor, comissao,
  itens: [{ nome: `Produto ${id}`, quantidade: 2, valor, percentual: motivo ? null : 2, comissao, motivo }],
})
const dados = (extra: Partial<Dados> = {}): Dados => ({
  competencia: '2026-12', mesAtual: '2026-12', comissao: 15, base: 1500, regra: '2% sobre as vendas', momento: 'pago', faixas: [], baseRegra: 1500, semRegra: '',
  sobra: { comissaoDoMes: 30, trazido: 15, sobra: 0 }, contrachequeFechado: false,
  vendas: [linha('1', 2000, 40), linha('2', 300, 0, 'Produto não gera comissão')], devolucoes: [linha('9', 500, -10)], aReceber: [linha('7', 1000, 20)], ...extra,
})
const abrir = () => fireEvent.click(screen.getByRole('button', { name: 'Ver minha comissão' }))

it('nada aparece até clicar; a janela mostra a conta e some ao fechar', async () => {
  get.mockResolvedValue({ data: dados() })
  render(<MinhaComissao />)
  expect(get).not.toHaveBeenCalled()
  abrir()
  expect((await screen.findByTestId('valor-comissao')).textContent).toMatch(/R\$\s?15,00/)
  const conta = screen.getByRole('region', { name: 'Como chegamos nesse valor' }).textContent
  expect(conta).toMatch(/Comissão de 2 vendas\+ R\$\s?40,00.*Desconto de 1 devolução− R\$\s?10,00.*veio do mês anterior− R\$\s?15,00/)
  expect(screen.getByText(/Pode somar mais/).textContent).toMatch(/R\$\s?20,00 quando o cliente de 1 pedido pagar/)
  fireEvent.click(screen.getByRole('button', { name: 'Fechar' }))
  expect(screen.queryByTestId('valor-comissao')).toBeNull()
})

it('cada venda abre os itens, com o motivo de não gerar comissão', async () => {
  get.mockResolvedValue({ data: dados() })
  render(<MinhaComissao />)
  abrir()
  fireEvent.click(await screen.findByRole('button', { name: /Cliente 2/ }))
  expect(screen.getByText(/Produto não gera comissão/)).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: /Esperando pagamento/ }))
  expect(screen.getByText(/só entram na comissão depois que o cliente pagar/)).toBeTruthy()
})

it('troca de mês e tenta de novo quando falha', async () => {
  get.mockResolvedValueOnce({ data: dados() }).mockRejectedValueOnce(new Error('x')).mockResolvedValue({ data: dados({ competencia: '2026-11', aReceber: [] }) })
  render(<MinhaComissao />)
  abrir()
  await screen.findByTestId('valor-comissao')
  expect((screen.getByRole('button', { name: 'Mês seguinte' }) as HTMLButtonElement).disabled).toBe(true)
  fireEvent.click(screen.getByRole('button', { name: 'Mês anterior' }))
  expect(get).toHaveBeenLastCalledWith('/metas-vendas/minha-comissao', { params: { competencia: '2026-11' } })
  fireEvent.click(await screen.findByRole('button', { name: 'Tentar de novo' }))
  await screen.findByTestId('valor-comissao')
  expect((screen.getByRole('button', { name: 'Mês seguinte' }) as HTMLButtonElement).disabled).toBe(false)
  expect(screen.queryByRole('button', { name: /Esperando pagamento/ })).toBeNull()
})
