import { describe, expect, it } from 'vitest'
import type { Banco } from '@/lib/servidor/banco-json'
import { bloquearTurnoNosCargos } from './acessos'

describe('turno do caixa nos cargos (migração)', () => {
  it('bloqueia o turno nos cargos com a tela Receber pagamento, menos o Administrador; roda uma vez', () => {
    const banco = {
      cargos: [
        { id: 'adm', acesso: { administrador: true, paginas: ['receber-pagamento'], permissoes: [] } },
        { id: 'caixa', acesso: { administrador: false, paginas: ['receber-pagamento'], permissoes: ['vendas:create'], bloqueios: ['x/y'] } },
        { id: 'vend', acesso: { administrador: false, paginas: ['orcamentos'], permissoes: ['vendas:create'] } },
      ],
    } as unknown as Banco
    expect(bloquearTurnoNosCargos(banco)).toBe(true)
    const bloqueios = (id: string) => (banco.cargos as { id: string; acesso: { bloqueios?: string[] } }[]).find((c) => c.id === id)!.acesso.bloqueios
    expect(bloqueios('caixa')).toEqual(['x/y', 'receber-pagamento/turno'])
    expect(bloqueios('adm')).toBeUndefined()
    expect(bloqueios('vend')).toBeUndefined()
    // Depois de liberado pelo Administrador, a migração não volta a bloquear.
    expect(bloquearTurnoNosCargos(banco)).toBe(false)
  })
})
