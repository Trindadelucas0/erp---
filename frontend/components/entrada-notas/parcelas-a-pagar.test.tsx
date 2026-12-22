import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { ParcelasAPagar } from './parcelas-a-pagar'

afterEach(cleanup)

it('divide o valor, mostra a diferença e só salva com datas e soma certas', async () => {
  const aoSalvar = vi.fn(async () => true)
  render(<ParcelasAPagar parcelas={[{ indice: 0, numero: '001', valor: 100, vencimento: null, faltouNoXml: true }]} total={100} emissao="2026-12-01" comBonificacao={false} ocupado={false} aoSalvar={aoSalvar} />)
  const valor = (n: number) => screen.getByLabelText(`Parcela ${n}: valor (R$)`) as HTMLInputElement
  const salvar = screen.getByRole('button', { name: 'Salvar parcelas' })
  fireEvent.change(screen.getByLabelText(/Quantidade de parcelas/), { target: { value: '3' } })
  expect([1, 2, 3].map((n) => valor(n).value)).toEqual(['33,33', '33,33', '33,34'])
  fireEvent.click(salvar)
  expect(screen.getAllByRole('alert')).toHaveLength(3)
  for (const n of [1, 2, 3]) fireEvent.change(screen.getByLabelText(`Parcela ${n}: vencimento`), { target: { value: `2027-0${n}-10` } })
  fireEvent.change(valor(1), { target: { value: '30' } })
  expect(document.getElementById('soma-parcelas')!.textContent).toMatch(/Faltam R\$\s?3,33/)
  fireEvent.click(salvar)
  expect(aoSalvar).not.toHaveBeenCalled()
  fireEvent.change(valor(3), { target: { value: '36,67' } })
  fireEvent.click(salvar)
  await waitFor(() => expect(aoSalvar).toHaveBeenCalledWith([{ vencimento: '2027-01-10', valor: 30 }, { vencimento: '2027-02-10', valor: 33.33 }, { vencimento: '2027-03-10', valor: 36.67 }]))
})
