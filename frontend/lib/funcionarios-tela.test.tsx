/** Tela Cadastros › Funcionários: CPF de cadastro antigo (item 74) e saída sem salvar (item 116). */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const api = vi.hoisted(() => ({ get: vi.fn(), put: vi.fn(), post: vi.fn() }))
vi.mock('@/services/api', () => ({ clienteHttp: api }))
vi.mock('@/components/compartilhado/proteger-rota', () => ({ ProtegerRota: ({ children }: { children: React.ReactNode }) => <>{children}</> }))
vi.mock('@/components/compartilhado/sessao-do-usuario', () => ({ useSessaoDoUsuario: () => ({ perfil: { ehAdmin: true } }) }))
vi.mock('@/hooks/use-permissao', () => ({ usePermissao: () => true }))
vi.mock('@/components/pessoas/excecoes-pessoa', () => ({ ExcecoesDaPessoa: () => null }))

import Pagina from '@/app/funcionarios/page'

const base = { cargoId: 'c1', cargo: 'Auxiliar', empresaIds: ['e1'], dataAdmissao: '2024-01-02', ativo: true, acesso: { habilitado: false } }

beforeEach(() => {
  api.put.mockReset().mockResolvedValue({ data: {} })
  api.get.mockImplementation(async (url: string) => ({
    data: {
      funcionarios: [
        { ...base, id: 'antigo', nome: 'Pessoa Antiga', cpf: '' },
        { ...base, id: 'comum', nome: 'Pessoa Comum', cpf: '52998224725' },
      ],
      empresas: [{ id: 'e1', name: 'Empresa Teste', active: true }],
      cargos: [{ id: 'c1', nome: 'Auxiliar' }],
      jornadas: [],
      linhas: [],
      url,
    },
  }))
})
afterEach(cleanup)

async function abrir(nome: string) {
  render(<Pagina />)
  fireEvent.click(await screen.findByText(nome))
  return (await screen.findByRole('textbox', { name: /^CPF/ })) as HTMLInputElement
}

describe('funcionário antigo sem CPF', () => {
  it('o CPF fica liberado na edição e é salvo; em quem já tem, continua travado', async () => {
    const cpf = await abrir('Pessoa Antiga')
    expect(cpf.disabled).toBe(false)
    fireEvent.change(cpf, { target: { value: '11144477735' } })
    // Digitar o CPF não trava o campo no meio.
    expect(cpf.disabled).toBe(false)
    fireEvent.click(screen.getByRole('button', { name: 'Salvar alterações' }))
    await waitFor(() => expect(api.put).toHaveBeenCalledWith('/funcionarios/antigo', expect.objectContaining({ cpf: '11144477735' })))
    cleanup()
    expect((await abrir('Pessoa Comum')).disabled).toBe(true)
  })
})

describe('sair do cadastro', () => {
  it('sem mudança fecha direto; com mudança pergunta antes e guarda o digitado', async () => {
    await abrir('Pessoa Comum')
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }))
    await waitFor(() => expect(screen.queryByRole('textbox', { name: /^CPF/ })).toBeNull())

    fireEvent.click(screen.getByText('Pessoa Comum'))
    const nome = (await screen.findByRole('textbox', { name: /^Nome/ })) as HTMLInputElement
    fireEvent.change(nome, { target: { value: 'Pessoa Alterada' } })
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }))
    expect(screen.getByRole('alertdialog')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Continuar editando' }))
    expect(nome.value).toBe('Pessoa Alterada')
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }))
    fireEvent.click(screen.getByRole('button', { name: 'Sair sem salvar' }))
    await waitFor(() => expect(screen.queryByRole('textbox', { name: /^CPF/ })).toBeNull())
  })
})
