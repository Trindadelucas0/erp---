import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const get = vi.hoisted(() => vi.fn())
vi.mock('@/services/api', () => ({ clienteHttp: { get } }))
vi.mock('@/hooks/use-permissao', () => ({ useLiberacao: () => true }))

import { ModalFecharPedido } from './modal-fechar-pedido'

const orcamento = (extra: Record<string, unknown> = {}) => ({
  id: 'o1',
  numero: '1052',
  clienteNome: 'Mercado Exemplo',
  total: 1850,
  itens: [],
  formasPagamento: ['cartao_credito'],
  parcelasCredito: 6,
  creditoDisponivel: 0,
  creditoUsado: 0,
  regrasPagamento: { travarFormaMaisCara: true, travarCreditoDeFormaMaisCara: true },
  pagamentoNegociado: { forma: 'cartao_credito', parcelas: 3, custo: 5, rotulo: 'Cartão de crédito em 3x' },
  custoCondicao: { custoPercentual: 0, custoParcelas: [3, 4, 5, 6, 7, 8], formas: ['cartao_credito'], custoOutrasFormas: { pix: 0.5, dinheiro: 0 }, custoOutrasParcelas: [] },
  ...extra,
})

async function abrir(extra: Record<string, unknown> = {}, aoConfirmar = vi.fn().mockResolvedValue('')) {
  get.mockImplementation((url: string) => Promise.resolve({ data: url.startsWith('/cartoes') ? { cartoes: [] } : { orcamento: orcamento(extra) } }))
  const { unmount } = render(<ModalFecharPedido orcamentoId="o1" aoFechar={vi.fn()} aoConfirmar={aoConfirmar} />)
  await screen.findByText('Mercado Exemplo')
  return { aoConfirmar, unmount }
}
const campo = (id: string) => document.getElementById(id) as HTMLInputElement
const confirmar = () => screen.getByRole('button', { name: 'Fechar e enviar ao caixa' }) as HTMLButtonElement

describe('popup de fechar pedido', () => {
  beforeEach(() => {
    get.mockReset()
  })

  it('abre na forma negociada com o total; as bloqueadas têm o motivo escrito', async () => {
    const { aoConfirmar } = await abrir()
    expect(campo('fechar-forma-cartao_credito').checked).toBe(true)
    expect(campo('fechar-valor-cartao_credito').value).toBe('1850,00')
    expect(campo('fechar-parcelas').value).toBe('3')
    expect(campo('fechar-forma-boleto').disabled).toBe(true)
    expect(screen.getByText(/a condição deste orçamento não é boleto/)).toBeTruthy()
    expect(screen.getByText(/cliente sem crédito para usar/)).toBeTruthy()
    expect((screen.getByRole('option', { name: /^4x/ }) as HTMLOptionElement).disabled).toBe(true)
    fireEvent.click(confirmar())
    await waitFor(() => expect(aoConfirmar).toHaveBeenCalledWith({ total: 1850, recado: '', partes: [{ forma: 'cartao_credito', valor: 1850, numeroParcelas: 3, trocoPara: null }] }))
  })

  it('duas formas: digita uma e a outra fica com o que falta; soma errada não deixa fechar', async () => {
    const { aoConfirmar } = await abrir()
    fireEvent.click(campo('fechar-forma-pix'))
    expect(confirmar().disabled).toBe(true)
    fireEvent.change(campo('fechar-valor-pix'), { target: { value: '1.000,00' } })
    expect(campo('fechar-valor-cartao_credito').value).toBe('850,00')
    expect(screen.getByText(/As formas somam/)).toBeTruthy()
    fireEvent.change(campo('fechar-valor-cartao_credito'), { target: { value: '800' } })
    expect(screen.getByText(/Faltam R\$\s50,00/)).toBeTruthy()
    expect(confirmar().disabled).toBe(true)
    // Desmarcou uma: a que sobrou volta a ser o total.
    fireEvent.click(campo('fechar-forma-cartao_credito'))
    expect(campo('fechar-valor-pix').value).toBe('1850,00')
    fireEvent.change(campo('fechar-recado'), { target: { value: 'conta da empresa' } })
    fireEvent.click(confirmar())
    await waitFor(() => expect(aoConfirmar).toHaveBeenCalledWith({ total: 1850, recado: 'conta da empresa', partes: [{ forma: 'pix', valor: 1850, numeroParcelas: null, trocoPara: null }] }))
  })

  it('apagar o valor não o preenche de volta', async () => {
    await abrir()
    fireEvent.change(campo('fechar-valor-cartao_credito'), { target: { value: '' } })
    expect(campo('fechar-valor-cartao_credito').value).toBe('')
    expect(confirmar().disabled).toBe(true)
  })

  it('crédito marcado no orçamento já entra, com o resto na forma negociada', async () => {
    await abrir({ creditoDisponivel: 500, creditoUsado: 350 })
    expect(campo('fechar-valor-credito_cliente').value).toBe('350,00')
    expect(campo('fechar-valor-cartao_credito').value).toBe('1500,00')
  })

  it('o erro do servidor aparece no popup', async () => {
    await abrir({}, vi.fn().mockResolvedValue('Sem estoque disponível: Item.'))
    fireEvent.click(confirmar())
    expect((await screen.findByRole('alert')).textContent).toContain('Sem estoque')
  })
})
