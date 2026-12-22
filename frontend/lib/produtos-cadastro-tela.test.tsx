/** Cadastro de produto: apagar campo, não desfazer mudança de outro, foto e nova tentativa (itens 40, 41, 42 e 101). */
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), delete: vi.fn() }))
vi.mock('@/services/api', () => ({ clienteHttp: api }))
vi.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams(), useRouter: () => ({ replace: vi.fn(), push: vi.fn() }), usePathname: () => '/produtos' }))
vi.mock('@/components/compartilhado/provedor-transicao-telas', () => ({ useRouterComTransicao: () => ({ replace: vi.fn(), push: vi.fn() }) }))
vi.mock('@/components/compartilhado/proteger-rota', () => ({ ProtegerRota: ({ children }: { children: React.ReactNode }) => <>{children}</> }))
vi.mock('@/components/compartilhado/provedor-de-atalhos', () => ({ tituloComAtalho: (t: string) => t, useTeclaDaAcao: () => '', useAcaoDeAtalho: () => undefined }))
vi.mock('@/hooks/use-permissao', () => ({ usePermissao: () => true, useLiberacao: () => true }))
vi.mock('@/components/compartilhado/sessao-do-usuario', () => {
  const sessao = { estaAutenticado: true, carregando: false }
  return { useSessaoDoUsuario: () => sessao }
})
// A escolha e o recorte usam canvas (não existe no jsdom): aqui viram botões.
vi.mock('@/components/produtos/campo-foto-produto', () => ({
  CampoFotoProduto: (p: { urlAtual?: string | null; aoComprimir: (r: unknown) => void; aoMudarRecorte?: (a: boolean) => void }) => (
    <div>
      <p>foto: {p.urlAtual ?? 'nenhuma'}</p>
      <button type="button" onClick={() => p.aoMudarRecorte?.(true)}>abrir recorte</button>
      <button
        type="button"
        onClick={() => {
          p.aoMudarRecorte?.(false)
          p.aoComprimir({ principal: { dataUrl: 'data:nova', largura: 1, altura: 1 }, miniatura: { dataUrl: 'data:mini', largura: 1, altura: 1 } })
        }}
      >
        usar foto
      </button>
    </div>
  ),
}))

import PaginaProdutos from '@/app/produtos/page'

vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })

const produto = {
  id: 'p1', sku: '000001', nomeVenda: 'FURADEIRA', marca: 'MARCA', unidade: 'UN', ativo: true,
  caracteristicas: 'Texto antigo', precoCusto: 10, precoVenda: 20, pesoKg: 1.5, multiploVenda: 1, controlaEstoque: true,
}

beforeEach(() => {
  api.get.mockImplementation(async (url: string) => {
    if (url === '/produtos/p1') return { data: { produto } }
    if (url === '/produtos/proximo-sku') return { data: { sku: '000002' } }
    if (url.startsWith('/produtos?')) return { data: { produtos: [produto], total: 1 } }
    if (url.startsWith('/produtos/marcas')) return { data: { marcas: [{ id: 'm1', nome: 'MARCA', ativo: true }] } }
    return { data: {} }
  })
  api.put.mockResolvedValue({ data: {} })
  api.post.mockResolvedValue({ data: { produto: { id: 'novo', sku: '000002' } } })
})
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

async function abrirParaEditar(user: ReturnType<typeof userEvent.setup>) {
  render(<PaginaProdutos />)
  await user.click(await screen.findByText('FURADEIRA'))
  await user.click(await screen.findByRole('button', { name: /^editar/i }))
}

describe('salvar produto', () => {
  it('apagar um campo opcional manda null e só ele vai (custo e preço de outra pessoa ficam)', async () => {
    const user = userEvent.setup()
    await abrirParaEditar(user)
    await user.clear(screen.getByLabelText('Características'))
    await user.click(screen.getByRole('button', { name: 'Salvar' }))
    await waitFor(() => expect(api.put).toHaveBeenCalledWith('/produtos/p1', { caracteristicas: null }))
  }, 30000)

  it('foto que falha no produto novo: tentar de novo não cria outro produto', async () => {
    const user = userEvent.setup()
    let tentativas = 0
    api.post.mockImplementation(async (url: string) => {
      if (url === '/produtos') return { data: { produto: { id: 'novo', sku: '000002' } } }
      if (++tentativas === 1) throw new Error('rede')
      return { data: {} }
    })
    render(<PaginaProdutos />)
    await user.click(await screen.findByRole('button', { name: 'Novo produto' }))
    await user.type(screen.getByLabelText('Nome de venda *'), 'NOVA')
    await user.click(screen.getByLabelText('Marca *'))
    await user.click(await screen.findByRole('button', { name: 'MARCA' }))
    await user.click(screen.getByRole('button', { name: 'usar foto' }))
    expect(screen.getByText('foto: data:nova')).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Cadastrar produto' }))
    expect((await screen.findByRole('alert')).textContent).toContain('O produto foi salvo (código 000002), mas a foto não')
    await user.click(screen.getByRole('button', { name: 'Salvar' }))
    await waitFor(() => expect(tentativas).toBe(2))
    expect(api.post.mock.calls.filter(([url]) => url === '/produtos')).toHaveLength(1)
    expect(api.post.mock.calls.at(-1)?.[0]).toBe('/produtos/novo/foto')
    expect(api.put).not.toHaveBeenCalled()
  }, 30000)

  it('foto sem confirmar: avisa ao salvar e ao trocar de aba; confirmada, continua à vista ao voltar', async () => {
    const user = userEvent.setup()
    await abrirParaEditar(user)
    await user.click(screen.getByRole('button', { name: 'abrir recorte' }))
    await user.click(screen.getByRole('button', { name: 'Salvar' }))
    expect(within(await screen.findByRole('alert')).getByText(/A foto ainda não foi confirmada/)).toBeTruthy()
    expect(api.put).not.toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: 'usar foto' }))
    await user.click(screen.getByRole('button', { name: /Próximo/ }))
    expect(screen.queryByText(/^foto:/)).toBeNull()
    await user.click(screen.getByRole('button', { name: /Anterior/ }))
    expect(screen.getByText('foto: data:nova')).toBeTruthy()
  }, 30000)
})
