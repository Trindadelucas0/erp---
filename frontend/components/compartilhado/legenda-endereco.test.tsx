import { useState } from 'react'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { FormCorrigirSaldo } from '@/components/estoque/onde-esta/form-corrigir-saldo'
import type { LinhaSaldoProduto } from '@/lib/servidor/estoque-enderecos'
import { LegendaEndereco } from './legenda-endereco'

const get = vi.hoisted(() => vi.fn())
vi.mock('@/services/api', () => ({ clienteHttp: { get } }))

function Campo({ comTroca = true }: { comTroca?: boolean }) {
  const [texto, setTexto] = useState('')
  return (
    <>
      <input aria-label="Endereço" value={texto} onChange={(e) => setTexto(e.target.value)} />
      <LegendaEndereco texto={texto} aoTrocar={comTroca ? setTexto : undefined} />
    </>
  )
}

describe('LegendaEndereco', () => {
  it('acompanha a digitação, avisa o local errado e troca pelo certo', async () => {
    get.mockResolvedValue({ data: { locais: ['G1'] } })
    render(<Campo />)
    await userEvent.type(screen.getByLabelText('Endereço'), 'G01-01-')
    expect(document.querySelector('[data-legenda-endereco] p')).toHaveTextContent('Local G01 · Rua 01')
    expect(await screen.findByRole('status')).toHaveTextContent('O local G01 não existe. O local cadastrado é G1.')
    await userEvent.click(screen.getByRole('button', { name: 'Trocar por G1-01-' }))
    expect(screen.getByLabelText('Endereço')).toHaveValue('G1-01-')
    expect(screen.queryByRole('status')).toBeNull()
    // A lista de locais é buscada uma vez, não a cada tecla.
    expect(get).toHaveBeenCalledTimes(1)
  })

  it('no campo de bipe só avisa, sem botão', async () => {
    render(<Campo comTroca={false} />)
    await userEvent.type(screen.getByLabelText('Endereço'), 'G01-01-')
    expect(await screen.findByRole('status')).toBeInTheDocument()
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('entra em Lançar saldo em um endereço', async () => {
    const linha = { produtoId: 'p1', unidade: 'UN', enderecos: [], aEnderecar: 5 } as unknown as LinhaSaldoProduto
    render(<FormCorrigirSaldo linha={linha} endereco={null} aoGravar={vi.fn()} aoCancelar={vi.fn()} />)
    await userEvent.type(screen.getByLabelText('Endereço'), 'G1-01-02-01-101')
    expect(document.querySelector('[data-legenda-endereco] p')).toHaveTextContent('Local G1 · Rua 01 · Prédio 02 · Nível 01 · Posição 101')
  })
})
