import { describe, expect, it } from 'vitest'
import { esquemaDeCriacaoDeCliente, esquemaDeEdicaoDeCliente } from './esquema-clientes.js'

const cliente = { tipo: 'PF' as const, nome: 'Maria Silva', cpf: '52998224725' }

describe('contatos de clientes na API', () => {
  it('aceita telefone sem e-mail na criação e edição', () => {
    expect(esquemaDeCriacaoDeCliente.safeParse({ ...cliente, telefone: '11999999999' }).success).toBe(true)
    expect(esquemaDeEdicaoDeCliente.safeParse({
      ...cliente,
      contatos: [{ tipo: 'telefone', valor: '(11) 99999-9999' }],
    }).success).toBe(true)
  })

  it('recusa ausência de telefone e e-mail preenchido inválido', () => {
    expect(esquemaDeCriacaoDeCliente.safeParse(cliente).success).toBe(false)
    expect(esquemaDeCriacaoDeCliente.safeParse({
      ...cliente,
      contatos: [{ tipo: 'telefone', valor: '11999999999' }, { tipo: 'email', valor: 'invalido' }],
    }).success).toBe(false)
  })
})
