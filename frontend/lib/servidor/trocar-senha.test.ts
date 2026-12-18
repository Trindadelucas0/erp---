import { describe, expect, it } from 'vitest'
import { senhaConfere, trocarPropriaSenha } from './acessos'
import { hashSenha, type Banco } from './banco-json'

function bancoDeTeste(): Banco {
  return {
    funcionarios: [
      { id: 'ana', nome: 'Ana', acesso: { habilitado: true, senhaHash: hashSenha('senha-antiga') } },
      { id: 'bia', nome: 'Bia', acesso: { habilitado: true, senhaHash: hashSenha('senha-da-bia') } },
    ],
    sessoes: {
      'token-atual': { pessoaId: 'ana', criadaEm: new Date().toISOString() },
      'token-celular': { pessoaId: 'ana', criadaEm: new Date().toISOString() },
      'token-da-bia': { pessoaId: 'bia', criadaEm: new Date().toISOString() },
    },
  } as unknown as Banco
}

const pessoa = (banco: Banco, id: string) => (banco.funcionarios as { id: string }[]).find((f) => f.id === id) as never

describe('trocarPropriaSenha', () => {
  it('troca a senha, mantém o acesso e encerra só as outras sessões da pessoa', () => {
    const banco = bancoDeTeste()
    expect(trocarPropriaSenha(banco, 'ana', 'senha-antiga', 'senha-nova-1', 'token-atual')).toEqual({ ok: true })
    expect(senhaConfere(pessoa(banco, 'ana'), 'senha-nova-1')).toBe(true)
    expect(senhaConfere(pessoa(banco, 'ana'), 'senha-antiga')).toBe(false)
    expect((pessoa(banco, 'ana') as { acesso: { habilitado: boolean } }).acesso.habilitado).toBe(true)
    expect(Object.keys(banco.sessoes ?? {}).sort()).toEqual(['token-atual', 'token-da-bia'])
    expect(senhaConfere(pessoa(banco, 'bia'), 'senha-da-bia')).toBe(true)
  })

  it('recusa quando a senha atual está errada, sem mudar nada', () => {
    const banco = bancoDeTeste()
    const r = trocarPropriaSenha(banco, 'ana', 'chute', 'senha-nova-1', 'token-atual')
    expect(r).toMatchObject({ ok: false, senhaAtualErrada: true })
    expect(senhaConfere(pessoa(banco, 'ana'), 'senha-antiga')).toBe(true)
    expect(Object.keys(banco.sessoes ?? {})).toHaveLength(3)
  })

  it('recusa senha curta, igual à atual e a senha de exemplo', () => {
    const banco = bancoDeTeste()
    expect(trocarPropriaSenha(banco, 'ana', 'senha-antiga', '12345', 'token-atual')).toMatchObject({ ok: false })
    expect(trocarPropriaSenha(banco, 'ana', 'senha-antiga', 'senha-antiga', 'token-atual')).toMatchObject({ ok: false })
    expect(trocarPropriaSenha(banco, 'ana', 'senha-antiga', 'admin123', 'token-atual')).toMatchObject({ ok: false })
    expect(senhaConfere(pessoa(banco, 'ana'), 'senha-antiga')).toBe(true)
  })

  it('não troca a senha de quem não é funcionário (ex.: agente)', () => {
    expect(trocarPropriaSenha(bancoDeTeste(), 'agente-1', 'x', 'senha-nova-1', null)).toMatchObject({ ok: false })
  })
})
