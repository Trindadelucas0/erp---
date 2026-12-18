import { describe, expect, it } from 'vitest'
import { interpretarSerieSalarioMinimo } from './salario-minimo-bc'

describe('Salário mínimo do Banco Central', () => {
  it('pega o último valor e desde quando ele vale', () => {
    const serie = [
      { data: '01/11/2025', valor: '1518.00' },
      { data: '01/12/2025', valor: '1518.00' },
      { data: '01/01/2026', valor: '1621.00' },
      { data: '01/02/2026', valor: '1621.00' },
    ]
    expect(interpretarSerieSalarioMinimo(serie)).toEqual({ valor: 1621, vigenteDesde: '2026-01-01', ultimaReferencia: '2026-02-01' })
  })

  it('ignora linhas inválidas e resposta fora do formato', () => {
    expect(interpretarSerieSalarioMinimo([{ data: 'x', valor: '1' }, { data: '01/03/2026', valor: '' }])).toBeNull()
    expect(interpretarSerieSalarioMinimo({ erro: 'fora do ar' })).toBeNull()
    expect(interpretarSerieSalarioMinimo([{ data: '01/03/2026', valor: '1700.5' }])?.valor).toBe(1700.5)
  })
})
