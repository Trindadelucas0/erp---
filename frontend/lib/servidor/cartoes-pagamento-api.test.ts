import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Banco } from '@/lib/servidor/banco-json'

// Banco em memória: estes testes nunca tocam o arquivo de dados.
const memoria = vi.hoisted(() => ({ banco: {} as Record<string, unknown> }))
vi.mock('@/lib/servidor/banco-json', async (original) => {
  const real = await original<typeof import('@/lib/servidor/banco-json')>()
  return {
    ...real,
    lerBanco: async () => memoria.banco,
    alterarBanco: async <T,>(alterar: (banco: Banco) => T | Promise<T>) => alterar(memoria.banco as Banco),
  }
})

import { tratarCartoesPagamento } from '@/lib/servidor/recebimento'

const semParams = new URLSearchParams()
const corpoCartao = (extra: Record<string, unknown> = {}) => ({
  bandeira: 'visa',
  tipo: 'credito',
  nomeExibicao: 'Visa Crédito',
  adquirenteId: 'adq1',
  taxas: [{ numeroParcelas: 1, taxaPercentual: 3, prazoDias: 30, valorFixo: 0 }],
  ...extra,
})
const criar = (extra?: Record<string, unknown>) => tratarCartoesPagamento('POST', ['cartoes-pagamento'], semParams, corpoCartao(extra))
const cartoes = () => memoria.banco.cartoesPagamento as { id: string; ativo?: boolean; nomeExibicao: string }[]

beforeEach(() => {
  memoria.banco = {
    adquirentes: [
      { id: 'adq1', nome: 'Stone', ativo: true },
      { id: 'adq2', nome: 'Cielo', ativo: true },
    ],
    cartoesPagamento: [],
  }
})

describe('cartões de pagamento: cadastro repetido', () => {
  it('recusa a mesma bandeira, tipo e adquirente duas vezes', async () => {
    expect((await criar())?.status).toBe(201)
    const repetido = await criar({ nomeExibicao: 'Visa de novo' })
    expect(repetido?.status ?? 400).toBeGreaterThanOrEqual(400)
    // (JSON.stringify escapa as aspas do nome, por isso o nome é conferido à parte.)
    expect(JSON.stringify(repetido?.corpo)).toMatch(/Já existe o cartão/)
    expect(JSON.stringify(repetido?.corpo)).toMatch(/Visa Crédito/)
    expect(cartoes()).toHaveLength(1)
  })

  it('aceita quando muda o tipo ou a adquirente', async () => {
    await criar()
    expect((await criar({ tipo: 'debito', nomeExibicao: 'Visa Débito' }))?.status).toBe(201)
    expect((await criar({ adquirenteId: 'adq2' }))?.status).toBe(201)
    expect(cartoes()).toHaveLength(3)
  })

  it('editar o próprio cartão não conta como repetido; virar cópia de outro, sim', async () => {
    await criar()
    await criar({ tipo: 'debito', nomeExibicao: 'Visa Débito' })
    const [credito, debito] = cartoes()
    const mesma = await tratarCartoesPagamento('PUT', ['cartoes-pagamento', credito.id], semParams, corpoCartao({ nomeExibicao: 'Visa Crédito Stone' }))
    expect(JSON.stringify(mesma?.corpo)).not.toMatch(/Já existe/)
    expect(cartoes()[0].nomeExibicao).toBe('Visa Crédito Stone')
    const copia = await tratarCartoesPagamento('PUT', ['cartoes-pagamento', debito.id], semParams, corpoCartao())
    expect(JSON.stringify(copia?.corpo)).toMatch(/Já existe/)
  })

  it('cartão inativo repetido: a mensagem manda reativar', async () => {
    await criar()
    await tratarCartoesPagamento('PATCH', ['cartoes-pagamento', cartoes()[0].id, 'ativo'], semParams, { ativo: false })
    expect(JSON.stringify((await criar())?.corpo)).toMatch(/reative-o/)
  })
})
