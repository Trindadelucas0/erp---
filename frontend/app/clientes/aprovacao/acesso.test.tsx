import { render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import PaginaAprovacaoClientes from './page'

let paginas: string[] = []
const replace = vi.fn()
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace }) }))
vi.mock('@/services/api', () => ({ clienteHttp: { get: () => Promise.resolve({ data: {} }) } }))
vi.mock('@/hooks/use-permissao', () => ({ usePermissao: () => true }))
vi.mock('@/hooks/use-desbloqueio-assinatura', () => ({ useDesbloqueioAssinatura: () => ({ desbloqueado: false, pedindoSenha: false }) }))
vi.mock('@/components/compartilhado/sessao-do-usuario', () => ({
  useSessaoDoUsuario: () => ({
    perfil: { ehAdmin: false, paginasPermitidas: paginas.map((chave) => ({ chave })) }, carregando: false, estaAutenticado: true,
  }),
}))

describe('acesso à Aprovação de clientes (item 114)', () => {
  beforeEach(() => replace.mockReset())

  it('quem só tem a Aprovação abre a tela, sem atalho para Clientes', async () => {
    paginas = ['clientes-aprovacao']
    render(<PaginaAprovacaoClientes />)
    expect(await screen.findByText('Aprovação de clientes')).toBeTruthy()
    expect(screen.queryByRole('link', { name: /Voltar para clientes/ })).toBeNull()
    expect(replace).not.toHaveBeenCalled()
  })

  it('quem só tem Clientes não abre a Aprovação', () => {
    paginas = ['clientes']
    render(<PaginaAprovacaoClientes />)
    expect(replace).toHaveBeenCalled()
  })
})