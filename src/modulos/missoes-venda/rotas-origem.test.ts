import Fastify from 'fastify'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { registrarRotas } from '../../infraestrutura/http/registrar-rotas.js'

const app = Fastify()

beforeAll(async () => {
  await registrarRotas(app)
  await app.ready()
})
afterAll(async () => { await app.close() })

describe('contratos da interface da origem', () => {
  for (const rota of [
    '/missoes-separacao/minha', '/missoes-separacao/chamado',
    '/missoes-separacao/conferencias',
    '/meu-ponto', '/meu-ponto/comprovantes',
    '/aprovacoes-pendentes/resumo', '/aprovacoes-pendentes',
  ]) {
    it(`exige sessão em GET ${rota}`, async () => {
      const resposta = await app.inject({ method: 'GET', url: rota })
      expect(resposta.statusCode).toBe(401)
    })
  }
  for (const rota of [
    '/missoes-separacao/disponibilidade',
    '/missoes-separacao/00000000-0000-4000-8000-000000000000/bipar',
    '/aprovacoes-pendentes/00000000-0000-4000-8000-000000000000/aprovar',
  ]) {
    it(`exige sessão em POST ${rota}`, async () => {
      const resposta = await app.inject({ method: 'POST', url: rota, payload: {} })
      expect(resposta.statusCode).toBe(401)
    })
  }
})
