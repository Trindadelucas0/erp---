import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it, vi } from 'vitest'

const get = vi.hoisted(() => vi.fn())
vi.mock('@/services/api', () => ({ clienteHttp: { get, post: vi.fn() } }))

import { ComboboxMarca } from './combobox-marca'

it('mostra o nome das marcas que a API devolve como cadastro e escolhe a clicada (item 85)', async () => {
  get.mockResolvedValue({ data: { marcas: [{ id: '1', nome: 'ALFA', ativo: true }, { id: '2', nome: 'BETA', ativo: false }, 'GAMA'] } })
  const aoMudar = vi.fn()
  const user = userEvent.setup()
  render(<ComboboxMarca valor="" aoMudar={aoMudar} />)
  await user.type(screen.getByLabelText('Marca *'), 'a')
  await user.click(await screen.findByRole('button', { name: 'ALFA' }))
  expect(aoMudar).toHaveBeenCalledWith('ALFA')
  expect(screen.queryByRole('button', { name: 'BETA' })).toBeNull()
})
