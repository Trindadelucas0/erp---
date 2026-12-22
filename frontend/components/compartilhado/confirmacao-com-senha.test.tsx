import { act, fireEvent, render, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { ConfirmacaoComSenha } from './confirmacao-com-senha'
import { clienteHttp } from '@/services/api'

vi.mock('@/services/api', () => ({ clienteHttp: { post: vi.fn() } }))

it('Enter duas vezes confere a senha e executa a ação uma vez só (item 83)', async () => {
  vi.stubGlobal('CSS', { supports: () => true })
  vi.mocked(clienteHttp.post).mockResolvedValue({ data: { tokenConfirmacao: 't' } } as never)
  const onConfirmar = vi.fn()
  render(<ConfirmacaoComSenha mensagem="Excluir?" onConfirmar={onConfirmar} onCancelar={() => undefined} />)
  const campo = screen.getByLabelText(/Confirme sua senha/)
  fireEvent.change(campo, { target: { value: 'senha-de-teste' } })
  await act(async () => {
    fireEvent.keyDown(campo, { key: 'Enter' })
    fireEvent.keyDown(campo, { key: 'Enter' })
  })
  expect(clienteHttp.post).toHaveBeenCalledTimes(1)
  expect(onConfirmar).toHaveBeenCalledTimes(1)
})