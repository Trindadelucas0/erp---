import { describe, expect, it } from 'vitest'
import { errosContatoCliente } from './validacao-contato-cliente'

describe('contato do cliente', () => {
  it('aceita telefone sem e-mail no modo simples e no modo múltiplo', () => {
    expect(errosContatoCliente({ email: '', telefone: '(61) 99999-9999', contatos: [] })).toEqual({})
    expect(errosContatoCliente({
      email: '', telefone: '', contatos: [
        { tipo: 'email', valor: '' },
        { tipo: 'telefone', valor: '(61) 99999-9999' },
      ],
    })).toEqual({})
  })

  it('recusa e-mail informado inválido, sem dispensar telefone', () => {
    expect(errosContatoCliente({ email: 'invalido', telefone: '(61) 99999-9999', contatos: [] })).toHaveProperty('email')
    expect(errosContatoCliente({ email: '', telefone: '', contatos: [] })).toHaveProperty('telefone')
    expect(errosContatoCliente({
      email: '', telefone: '', contatos: [
        { tipo: 'email', valor: 'invalido' },
        { tipo: 'telefone', valor: '(61) 99999-9999' },
      ],
    })).toHaveProperty('contatos')
  })
})
