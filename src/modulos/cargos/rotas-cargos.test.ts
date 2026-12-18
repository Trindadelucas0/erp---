import { describe, expect, it } from 'vitest'
import { esquemaCargo } from './rotas-cargos.js'

const valido = {
  nome: 'Separador', descricao: '', cbo: '4141-05', funcoes: ['separacao'],
  metricas: [{ id: 'pedidos', nome: 'Pedidos separados', fonte: 'manual', unidade: 'pedidos', meta: 20, maiorMelhor: true }],
  descontoMaximo: 0, insalubridade: 'nao', periculosidade: false, ativo: true,
}

describe('cadastro de cargos', () => {
  it('aceita cargo com CBO, função e métrica válidos', () => {
    expect(esquemaCargo.safeParse(valido).success).toBe(true)
  })

  it('recusa CBO e desconto fora da faixa', () => {
    expect(esquemaCargo.safeParse({ ...valido, cbo: '123' }).success).toBe(false)
    expect(esquemaCargo.safeParse({ ...valido, descontoMaximo: 101 }).success).toBe(false)
  })

  it('recusa função ou métrica duplicada e meta não positiva', () => {
    expect(esquemaCargo.safeParse({ ...valido, funcoes: ['entrega', 'entrega'] }).success).toBe(false)
    expect(esquemaCargo.safeParse({ ...valido, metricas: [valido.metricas[0], valido.metricas[0]] }).success).toBe(false)
    expect(esquemaCargo.safeParse({ ...valido, metricas: [{ ...valido.metricas[0], meta: 0 }] }).success).toBe(false)
  })
})
