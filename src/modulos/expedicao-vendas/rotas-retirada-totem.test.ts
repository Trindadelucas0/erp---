import Fastify from 'fastify'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { registrarRotas } from '../../infraestrutura/http/registrar-rotas.js'

const app = Fastify()

beforeAll(async () => {
  await registrarRotas(app)
  await app.ready()
})
afterAll(async () => { await app.close() })

it('exige sessão para buscar e confirmar uma retirada pelo totem', async () => {
  const id = '00000000-0000-4000-8000-000000000000'
  expect((await app.inject({ method: 'GET', url: '/logistica/retirada?busca=123' })).statusCode).toBe(401)
  expect((await app.inject({ method: 'POST', url: `/logistica/retirada/${id}`, payload: {} })).statusCode).toBe(401)
})
