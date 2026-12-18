import { describe, expect, it } from 'vitest'
import type { Banco, Registro } from '@/lib/servidor/banco-json'
import { gravarPresenca, lerAparelho, listarColetores, marcarColetorVisto, presencaPrecisaGravar } from './coletores'

const ana: Registro = { id: 'f1', nome: 'Ana' }
const bia: Registro = { id: 'f2', nome: 'Bia' }
const T0 = new Date('2026-12-12T12:00:00.000Z').getTime()
const aparelho = (extra: Record<string, unknown> = {}) => lerAparelho({ id: 'aparelho-0001', modelo: 'Urovo DT50', android: '13', versao: '1.4', codigo: 5, ...extra })!

describe('coletores: versão e uso por aparelho', () => {
  it('recusa aparelho sem identificação válida', () => {
    expect(lerAparelho({ id: 'x' })).toBeNull()
    expect(lerAparelho({ id: '<script>alert(1)</script>' })).toBeNull()
    expect(lerAparelho({ id: 'aparelho-0001' })).toMatchObject({ modelo: 'Aparelho', versao: '?', codigo: 0 })
  })

  it('só grava no banco quando muda algo que importa', () => {
    const b = {} as Banco
    const a = aparelho()
    expect(presencaPrecisaGravar(b, a, ana, T0)).toBe(true)
    gravarPresenca(b, a, ana, T0)
    expect(presencaPrecisaGravar(b, a, ana, T0 + 10 * 60_000)).toBe(false)
    expect(presencaPrecisaGravar(b, a, bia, T0 + 10 * 60_000)).toBe(true)
    expect(presencaPrecisaGravar(b, aparelho({ versao: '1.5', codigo: 6 }), ana, T0 + 10 * 60_000)).toBe(true)
    expect(presencaPrecisaGravar(b, a, ana, T0 + 7 * 60 * 60_000)).toBe(true)
  })

  it('a lista diz quem usa, se está em uso e se o app está desatualizado', () => {
    const b = {} as Banco
    gravarPresenca(b, aparelho(), ana, T0)
    gravarPresenca(b, aparelho({ id: 'aparelho-0002', versao: '1.3', codigo: 4 }), bia, T0 - 3 * 60 * 60_000)
    marcarColetorVisto('aparelho-0001', T0 + 5 * 60_000)
    const lista = listarColetores(b, { codigo: 5, nome: '1.4' }, T0 + 6 * 60_000)
    expect(lista.map((c) => [c.id, c.operadorNome, c.emUso, c.desatualizado])).toEqual([
      ['aparelho-0001', 'Ana', true, false],
      ['aparelho-0002', 'Bia', false, true],
    ])
  })
})