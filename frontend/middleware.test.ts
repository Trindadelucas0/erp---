// @vitest-environment node
import { NextRequest } from 'next/server'
import { describe, expect, it } from 'vitest'
import { middleware } from './middleware'

const abrir = (caminho: string, cookie?: string) =>
  middleware(new NextRequest(`http://localhost${caminho}`, { headers: cookie ? { cookie } : {} }))

const foiParaOLogin = (resposta: Response) => new URL(resposta.headers.get('location') ?? 'http://x/').pathname === '/login'

describe('middleware', () => {
  it('sem cookie de login, manda para a tela de login', () => {
    const r = abrir('/clientes')
    expect(r.status).toBe(307)
    expect(foiParaOLogin(r)).toBe(true)
  })

  it('cookie de login corrompido vale como sem login, em vez de dar erro', () => {
    const r = abrir('/clientes', 'erp_token=%E0%A4%A')
    expect(r.status).toBe(307)
    expect(foiParaOLogin(r)).toBe(true)
  })

  it('com cookie de login válido, a página abre', () => {
    expect(abrir('/clientes', 'erp_token=abc%20123').headers.get('location')).toBeNull()
  })

  it('rota pública abre sem login', () => {
    expect(abrir('/login').headers.get('location')).toBeNull()
  })
})
