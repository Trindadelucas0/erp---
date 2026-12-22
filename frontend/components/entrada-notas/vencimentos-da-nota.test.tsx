import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { VencimentosDaNota, type ParcelaEntrada } from './vencimentos-da-nota'

afterEach(() => {
  cleanup()
})

const parcelas: ParcelaEntrada[] = [
  { indice: 0, numero: '001', valor: 700, vencimento: '2026-12-31', faltouNoXml: false },
  { indice: 1, numero: '002', valor: 600, vencimento: null, faltouNoXml: true },
]

describe('vencimento das parcelas na entrada de notas (item 104)', () => {
  it('mostra o valor com a data vazia e só salva com a data preenchida', async () => {
    const aoSalvar = vi.fn(async () => true)
    render(<VencimentosDaNota parcelas={parcelas} emissao="2026-12-01T10:00:00-03:00" ocupado={false} aoSalvar={aoSalvar} />)
    const campo = screen.getByLabelText(/Parcela 002 de R\$\s?600,00: vencimento \(obrigatório\)/) as HTMLInputElement
    expect([campo.value, campo.name]).toEqual(['', 'vencimento-parcela-1'])
    const salvar = screen.getByRole('button', { name: 'Salvar vencimento' })
    fireEvent.click(salvar)
    expect(screen.getByRole('alert').textContent).toBe('Preencha a data de vencimento.')
    fireEvent.change(campo, { target: { value: '2026-11-30' } })
    expect(screen.getByRole('alert').textContent).toMatch(/antes da emissão da nota \(01\/12\/2026\)/)
    fireEvent.click(salvar)
    expect(aoSalvar).not.toHaveBeenCalled()
    fireEvent.change(campo, { target: { value: '2027-02-10' } })
    fireEvent.click(salvar)
    await waitFor(() => expect(aoSalvar).toHaveBeenCalledWith([{ indice: 1, vencimento: '2027-02-10' }]))
  })

  it('nota com todas as datas no XML não mostra nada', () => {
    const { container } = render(<VencimentosDaNota parcelas={[parcelas[0]]} emissao={null} ocupado={false} aoSalvar={async () => true} />)
    expect(container.textContent).toBe('')
  })
})