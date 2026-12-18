import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { createElement } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import PaginaRelatorioComissao from '@/app/relatorios/comissao/page'
import type { PerfilDoUsuario } from '@/types/sessao'

const mocks = vi.hoisted(() => ({ replace: vi.fn(), perfil: null as PerfilDoUsuario | null }))

vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: mocks.replace }) }))
vi.mock('@/components/compartilhado/sessao-do-usuario', () => ({
  useSessaoDoUsuario: () => ({ perfil: mocks.perfil, carregando: false, estaAutenticado: true }),
}))
vi.mock('@/components/relatorios/visao-vendas', () => ({
  RelatorioComissao: () => 'Relatório mensal de comissão',
}))

describe('rota Comissão de vendas', () => {
  afterEach(cleanup)
  beforeEach(() => {
    mocks.replace.mockClear()
    mocks.perfil = {
      paginasPermitidas: [{ chave: 'comissao-vendas', caminho: '/relatorios/comissao', rotulo: 'Comissão de vendas' }],
    } as PerfilDoUsuario
  })

  it('abre o relatório autorizado pelo menu sem redirecionar para Início', async () => {
    render(createElement(PaginaRelatorioComissao))
    expect(screen.getByText('Relatório mensal de comissão')).toBeTruthy()
    await waitFor(() => expect(mocks.replace).not.toHaveBeenCalled())
  })

  it('mantém a proteção para quem não tem acesso à página', async () => {
    mocks.perfil = { paginasPermitidas: [] } as unknown as PerfilDoUsuario
    render(createElement(PaginaRelatorioComissao))
    expect(screen.queryByText('Relatório mensal de comissão')).toBeNull()
    await waitFor(() => expect(mocks.replace).toHaveBeenCalledWith('/inicio'))
  })
})
