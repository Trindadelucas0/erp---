import Fastify from 'fastify'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { registrarRotas } from '../../infraestrutura/http/registrar-rotas.js'

const app = Fastify()

beforeAll(async () => {
  await registrarRotas(app)
  await app.ready()
})
afterAll(async () => { await app.close() })

it('expõe o contrato do Vale-transporte sem permitir acesso sem sessão', async () => {
  for (const [method, url, payload] of [
    ['GET', '/vale-transporte', undefined],
    ['PUT', '/vale-transporte/config', { tetoDia: 15 }],
    ['POST', '/vale-transporte/00000000-0000-4000-8000-000000000000/aprovar', { optaValeTransporte: false, trechos: [], motivo: '' }],
  ] as const) {
    const resposta = await app.inject({ method, url, ...(payload ? { payload } : {}) })
    expect(resposta.statusCode).toBe(401)
  }
})
