import { describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { CampoDecimal } from './campo-decimal'

function Demo({ inicial = 0 }: { inicial?: number }) {
  const [valor, setValor] = useState<number | null>(inicial)
  return (
    <>
      <CampoDecimal aria-label="Valor" valor={valor} aoMudar={setValor} />
      <output>{String(valor)}</output>
    </>
  )
}

describe('CampoDecimal', () => {
  it.each([
    ['7,5', '7.5', '7,5'],
    ['1.500', '1500', '1500'],
    ['4.50', '4.5', '4,5'],
  ])('digitar "%s" guarda %s e mostra "%s" ao sair', async (digitado, guardado, mostrado) => {
    const user = userEvent.setup()
    render(<Demo />)
    const campo = screen.getByLabelText('Valor') as HTMLInputElement
    await user.clear(campo)
    await user.type(campo, digitado)
    expect(campo.value).toBe(digitado)
    expect(screen.getByRole('status').textContent).toBe(guardado)
    await user.tab()
    expect(campo.value).toBe(mostrado)
  })
})
