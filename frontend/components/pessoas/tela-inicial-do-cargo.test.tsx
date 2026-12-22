import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { paginasPermitidas } from '@/lib/perfil-design-cliente'
import { TelaInicialDoCargo } from './tela-inicial-do-cargo'

afterEach(cleanup)
const paginas = (...chaves: string[]) => paginasPermitidas.filter((p) => chaves.includes(p.chave))

it('mostra só as telas do cargo, devolve a escolhida e avisa quando o acesso sai', () => {
  const aoMudar = vi.fn()
  const { rerender } = render(<TelaInicialDoCargo paginas={paginas('orcamentos', 'separacao', 'relatorio-vendas')} valor={null} aoMudar={aoMudar} />)
  const campo = screen.getByLabelText('Primeira tela ao entrar no sistema') as HTMLSelectElement
  expect([...campo.options].map((o) => o.text)).toEqual(['Padrão do sistema (Orçamentos)', 'Orçamentos', 'Separação de pedidos', 'Minha missão', 'Relatório: Vendas'])
  fireEvent.change(campo, { target: { value: 'separacao' } })
  expect(aoMudar).toHaveBeenLastCalledWith('separacao')

  rerender(<TelaInicialDoCargo paginas={paginas('orcamentos')} valor="separacao" aoMudar={aoMudar} />)
  expect(screen.getByRole('alert').textContent).toContain('não tem mais acesso a “Separação de pedidos”')
  fireEvent.change(campo, { target: { value: '' } })
  expect(aoMudar).toHaveBeenLastCalledWith(null)
})
