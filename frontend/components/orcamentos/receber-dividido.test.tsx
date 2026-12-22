import { act, cleanup, render } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { ReceberDivididoDoVendedor } from './receber-dividido'
import { clienteHttp } from '@/services/api'

vi.mock('@/services/api', () => ({ clienteHttp: { get: vi.fn(), post: vi.fn() } }))

afterEach(cleanup)

it('clicar duas vezes em Receber passa o cartão uma vez só (item 38)', async () => {
  vi.mocked(clienteHttp.get).mockResolvedValue({ data: { orcamento: { total: 100 } } } as never)
  const iniciar = vi.fn(async () => ({ estado: 'negada', mensagem: 'Negada no teste.' }))
  const cartao = { id: 'car', bandeira: 'visa', tipo: 'credito', nomeExibicao: 'Crédito', ativo: true, permitirParcelamento: false, taxas: [{ numeroParcelas: 1, taxaPercentual: 1, prazoDias: 30, valorFixo: 0 }] }
  const { container } = render(
    <ReceberDivididoDoVendedor
      detalhe={{ id: 'o1', numero: '1', total: 100 } as never}
      total={100}
      cartoes={[cartao] as never}
      clienteTef={{ iniciar, desfazer: vi.fn(), confirmar: vi.fn(), cancelar: vi.fn() } as never}
      bloqueioDaForma={() => ''}
      aoReceber={() => undefined}
      aoOcupado={() => undefined}
      aoMudarPix={() => undefined}
      pixInicial={40}
    />
  )
  const botao = container.querySelector<HTMLButtonElement>('button[name="dividido-receber"]')!
  expect(botao.disabled).toBe(false)
  // Os dois cliques chegam antes de a tela ser redesenhada.
  await act(async () => {
    botao.click()
    botao.click()
  })
  expect(iniciar).toHaveBeenCalledTimes(1)
})

it('link de cartão que não pôde ser cancelado: o cartão não passa no pinpad', async () => {
  vi.mocked(clienteHttp.get).mockResolvedValue({ data: { orcamento: { total: 100 } } } as never)
  vi.mocked(clienteHttp.post).mockRejectedValueOnce(new Error('recusado'))
  const iniciar = vi.fn()
  const cartao = { id: 'car', bandeira: 'visa', tipo: 'credito', nomeExibicao: 'Crédito', ativo: true, permitirParcelamento: false, taxas: [{ numeroParcelas: 1, taxaPercentual: 1, prazoDias: 30, valorFixo: 0 }] }
  const { container } = render(
    <ReceberDivididoDoVendedor
      detalhe={{ id: 'o1', numero: '1', total: 100 } as never}
      total={100}
      cartoes={[cartao] as never}
      clienteTef={{ iniciar, desfazer: vi.fn(), confirmar: vi.fn(), cancelar: vi.fn() } as never}
      bloqueioDaForma={() => ''}
      aoReceber={() => undefined}
      aoOcupado={() => undefined}
      aoMudarPix={() => undefined}
      pixInicial={40}
    />
  )
  await act(async () => container.querySelector<HTMLButtonElement>('button[name="dividido-receber"]')!.click())
  expect(clienteHttp.post).toHaveBeenLastCalledWith('/receber-pagamento/orcamentos/o1/encerrar-link', {})
  expect(iniciar).not.toHaveBeenCalled()
  expect(container.textContent).toMatch(/Nada foi cobrado/)
})
