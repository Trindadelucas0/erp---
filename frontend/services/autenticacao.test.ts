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

  it('entra na tela escolhida no cargo, também o Administrador', () => {
    expect(resolverRotaAposLogin(perfil({ telaInicial: 'orcamentos', paginasPermitidas: [pagina('pendencias'), pagina('orcamentos')] }))).toBe('/orcamentos')
    expect(resolverRotaAposLogin(perfil({ ehAdmin: true, telaInicial: 'dashboard', paginasPermitidas: [pagina('pendencias'), pagina('dashboard')] }))).toBe('/dashboard')
    expect(resolverRotaAposLogin(perfil({ telaInicial: 'minha-missao', paginasPermitidas: [pagina('pendencias'), pagina('separacao')] }))).toBe('/separacao/missao')
  })

  it('sem acesso à tela escolhida, vale o padrão', () => {
    expect(resolverRotaAposLogin(perfil({ telaInicial: 'dashboard', paginasPermitidas: [pagina('clientes'), pagina('pendencias')] }))).toBe('/pendencias')
    expect(resolverRotaAposLogin(perfil({ telaInicial: 'minha-missao', paginasPermitidas: [pagina('clientes')] }))).toBe('/clientes')
  })

  it('sem tela nenhuma, vai para o início', () => {
    expect(resolverRotaAposLogin(perfil({}))).toBe(CAMINHO_INICIO)
  })
})
