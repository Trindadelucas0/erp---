import { describe, expect, it } from 'vitest'
import { datasDeFolga, feriadosDoAno, feriadosNacionais, pascoa, validarFeriadoLocal } from './feriados'

describe('Feriados', () => {
  it('Páscoa e feriados móveis', () => {
    expect(pascoa(2026)).toBe('2026-04-05')
    expect(pascoa(2027)).toBe('2027-03-28')
    const f = feriadosNacionais(2026)
    const data = (nome: string) => f.find((x) => x.nome.startsWith(nome))?.data
    expect(data('Carnaval (terça')).toBe('2026-02-17')
    expect(data('Sexta-feira Santa')).toBe('2026-04-03')
    expect(data('Corpus Christi')).toBe('2026-06-04')
    expect(data('Dia Nacional de Zumbi')).toBe('2026-11-20')
    expect(f).toHaveLength(14)
  })

  it('decisão padrão, decisão da empresa e feriados locais', () => {
    const lista = feriadosDoAno(2026, {
      decisoes: { '2026-11-02': 'trabalha', '2026-06-04': 'folga' },
      locais: [{ data: '2026-11-30', nome: 'Dia do Evangélico', tipo: 'estadual' }, { data: '2027-01-01', nome: 'Outro ano', tipo: 'municipal' }],
    })
    const decisao = (d: string) => lista.find((x) => x.data === d)?.decisao
    expect(decisao('2026-01-01')).toBe('folga') // nacional: folga por padrão
    expect(decisao('2026-02-16')).toBe('trabalha') // facultativo: trabalha por padrão
    expect(decisao('2026-11-02')).toBe('trabalha') // a empresa escolheu
    expect(decisao('2026-06-04')).toBe('folga')
    expect(decisao('2026-11-30')).toBe('folga')
    expect(lista.some((x) => x.nome === 'Outro ano')).toBe(false)
    expect(datasDeFolga(lista)).toContain('2026-11-30')
    expect(datasDeFolga(lista)).not.toContain('2026-11-02')
  })

  it('valida feriado local', () => {
    expect(validarFeriadoLocal({ data: '2026-11-30', nome: 'Dia do Evangélico' }, 2026)).toBe('')
    expect(validarFeriadoLocal({ data: '2025-11-30', nome: 'x' }, 2026)).toMatch(/2026/)
    expect(validarFeriadoLocal({ data: '2026-11-30', nome: ' ' }, 2026)).toMatch(/nome/)
  })
})
