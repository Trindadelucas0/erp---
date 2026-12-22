import { describe, expect, it } from 'vitest'
import { somenteAlterado } from './alteracoes-do-cadastro'

describe('somenteAlterado', () => {
  it('campo apagado vira null; o que não mudou não vai', () => {
    expect(somenteAlterado({ peso: 2, custo: 10, nome: 'A' }, { peso: undefined, custo: 10, nome: 'B' })).toEqual({ peso: null, nome: 'B' })
  })
  it('vazio dos dois lados não é mudança; lista compara pelo conteúdo', () => {
    expect(somenteAlterado({ a: null, l: [{ x: 1 }] }, { a: undefined, l: [{ x: 1, y: undefined }] })).toEqual({})
    expect(somenteAlterado({ l: [1] }, { l: [] })).toEqual({ l: [] })
  })
  it('campo que saiu do formulário é apagado', () => {
    expect(somenteAlterado({ dias: 5 }, {})).toEqual({ dias: null })
  })
})
