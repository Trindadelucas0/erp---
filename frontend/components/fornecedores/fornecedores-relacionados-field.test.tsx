import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { FornecedoresRelacionadosField } from './fornecedores-relacionados-field'

const get = vi.fn()
vi.mock('@/services/api', () => ({ clienteHttp: { get: (...a: unknown[]) => get(...a) } }))

describe('fornecedores vinculados', () => {
  beforeEach(() => {
    get.mockReset()
    // Como a API devolve: só o id do fornecedor.
    get.mockResolvedValue({ data: { fornecedores: [{ id: 'a', nome: 'ALFA' }, { id: 'b', nome: 'BETA', cnpj: '11222333000181' }] } })
  })

  it('acha o outro fornecedor (nunca o próprio) e vincula pelo id', async () => {
    const aoMudar = vi.fn()
    render(<FornecedoresRelacionadosField idAtual="a" relacionados={[]} vinculadosDiretosIds={[]} aoMudarVinculosDiretos={aoMudar} />)
    const campo = screen.getByLabelText(/Fornecedores vinculados/)
    fireEvent.focus(campo)
    fireEvent.change(campo, { target: { value: 'a' } })
    const opcao = await screen.findByRole('button', { name: /11\.222\.333/ })
    expect(screen.queryByRole('button', { name: /ALFA/ })).toBeNull()
    fireEvent.mouseDown(opcao)
    expect(aoMudar).toHaveBeenCalledWith(['b'])
  })

  it('só remove aqui o vínculo feito aqui', () => {
    const aoMudar = vi.fn()
    render(
      <FornecedoresRelacionadosField
        idAtual="a"
        relacionados={[{ id: 'b', nome: 'BETA', documento: null, vinculoDireto: true }, { id: 'c', nome: 'CASA', documento: null, vinculoDireto: false }]}
        vinculadosDiretosIds={['b']}
        aoMudarVinculosDiretos={aoMudar}
      />
    )
    expect(screen.queryByRole('button', { name: /CASA/ })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Remover vínculo com BETA' }))
    expect(aoMudar).toHaveBeenCalledWith([])
  })
})