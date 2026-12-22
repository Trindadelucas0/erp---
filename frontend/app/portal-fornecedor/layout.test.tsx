import { render, screen } from '@testing-library/react'
import { expect, it } from 'vitest'
import LayoutPortalFornecedor from './layout'

it('portal do fornecedor avisa que está indisponível, sem formulário de login', () => {
  render(<LayoutPortalFornecedor />)
  expect(screen.getByText(/ainda não está em funcionamento/)).toBeTruthy()
  expect(screen.queryByRole('textbox')).toBeNull()
})