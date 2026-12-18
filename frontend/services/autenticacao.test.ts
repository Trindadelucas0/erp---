import { describe, expect, it, vi } from 'vitest'

vi.mock('@/services/api', () => ({ clienteHttp: { get: vi.fn() } }))

import { CAMINHO_INICIO, resolverRotaAposLogin } from './autenticacao'
import type { PerfilDoUsuario } from '@/types/sessao'

const perfil = (dados: Partial<PerfilDoUsuario>) => ({ ehAdmin: false, paginasPermitidas: [], ...dados }) as PerfilDoUsuario
const pagina = (chave: string) => ({ chave, caminho: `/${chave}`, rotulo: chave })

describe('resolverRotaAposLogin', () => {
  it('administrador entra em Pendências', () => {
    expect(resolverRotaAposLogin(perfil({ ehAdmin: true }))).toBe('/pendencias')
  })

  it('quem tem Pendências no cargo entra nela, mesmo não sendo a primeira tela', () => {
    expect(resolverRotaAposLogin(perfil({ paginasPermitidas: [pagina('clientes'), pagina('pendencias')] }))).toBe('/pendencias')
  })

  it('sem Pendências no cargo, entra na primeira tela liberada', () => {
    expect(resolverRotaAposLogin(perfil({ paginasPermitidas: [pagina('orcamentos'), pagina('clientes')] }))).toBe('/orcamentos')
  })

  it('sem tela nenhuma, vai para o início', () => {
    expect(resolverRotaAposLogin(perfil({}))).toBe(CAMINHO_INICIO)
  })
})
