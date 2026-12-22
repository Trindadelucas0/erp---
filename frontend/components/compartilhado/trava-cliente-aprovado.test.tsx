/** Aviso e trava dos dados de fornecedor que também é cliente aprovado (item 84). */
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { semDadosDaPessoa } from '@/lib/campos-da-pessoa'
import { AvisoDadosTravados, useDadosTravados } from './trava-cliente-aprovado'

const get = vi.hoisted(() => vi.fn())
vi.mock('@/services/api', () => ({ clienteHttp: { get } }))

function Teste({ documento, ativo = true }: { documento: string; ativo?: boolean }) {
  return useDadosTravados('fornecedores', documento, ativo) ? <AvisoDadosTravados papel="fornecedor" novo={false} /> : <p>aberto</p>
}

beforeEach(() => {
  get.mockReset()
})
afterEach(cleanup)

describe('dados travados', () => {
  it('diz por escrito o motivo e qual liberação pedir', async () => {
    get.mockResolvedValue({ data: { dadosTravados: true } })
    render(<Teste documento="11.222.333/0001-81" />)
    await waitFor(() => expect(screen.getByRole('status').textContent).toMatch(/também é cliente aprovado.*Editar cliente já aprovado/))
    expect(get).toHaveBeenCalledWith('/fornecedores/por-documento/11222333000181')
  })

  it('sem trava, com documento incompleto ou com a consulta falhando, fica aberto', async () => {
    get.mockRejectedValue(new Error('rede'))
    const { rerender } = render(<Teste documento="11.222" />)
    expect(get).not.toHaveBeenCalled()
    rerender(<Teste documento="11.222.333/0001-81" />)
    await waitFor(() => expect(get).toHaveBeenCalled())
    expect(screen.getByText('aberto')).toBeTruthy()
  })

  it('o corpo travado leva só o que é do fornecedor', () => {
    expect(semDadosDaPessoa({ tipo: 'PJ', cnpj: '1', nome: 'X', ie: '2', enderecos: [], observacoes: 'o' })).toEqual({ tipo: 'PJ', cnpj: '1', observacoes: 'o' })
  })
})