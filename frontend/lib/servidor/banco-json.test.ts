import { describe, expect, it } from 'vitest'
import { proximoNumero, type Banco, type Registro } from './banco-json'

describe('Numeração sequencial', () => {
  it('não repete o número quando o último registro é excluído', () => {
    const banco: Banco = {}
    const lista: Registro[] = [{ id: 'a', numero: '1' }, { id: 'b', numero: '2' }]
    expect(proximoNumero(banco, 'orcamentos', lista)).toBe(3)
    // O 3 foi usado e depois excluído: o próximo é 4, não 3.
    expect(proximoNumero(banco, 'orcamentos', lista)).toBe(4)
    // Sequências separadas.
    expect(proximoNumero(banco, 'pedidosVenda', [])).toBe(1)
  })

  it('a prévia não gasta o número e respeita registros com número maior', () => {
    const banco: Banco = { contadores: { orcamentos: 5 } }
    expect(proximoNumero(banco, 'orcamentos', [], false)).toBe(6)
    expect(proximoNumero(banco, 'orcamentos', [], false)).toBe(6)
    expect(proximoNumero(banco, 'orcamentos', [{ id: 'x', numero: 9 }])).toBe(10)
    expect((banco.contadores as Record<string, number>).orcamentos).toBe(10)
  })
})
