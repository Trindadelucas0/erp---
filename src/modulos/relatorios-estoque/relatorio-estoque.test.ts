import { describe, expect, it } from 'vitest'
import { montarRelatorioEstoque } from './relatorio-estoque.js'

const hoje = new Date('2026-12-03T12:00:00Z')
const produto = (id: string, custo: number, fisico: number, reservado = 0, bloqueado = 0) => ({
  id, sku: id, nomeVenda: id, unidade: 'UN', precoCusto: custo, precoVenda: 20,
  estoqueSaldo: { qtdFisica: fisico, qtdReservada: reservado, qtdBloqueada: bloqueado },
})
const venda = (id: string, quantidade: number, data = '2026-12-01') => ({
  produtoId: id, codigo: id, quantidade, pedidoVenda: { data: new Date(`${data}T00:00:00Z`) },
})

describe('relatório de estoque', () => {
  it('usa disponível do Kardex, giro de 30/90 dias e ABC por valor de custo', () => {
    const r = montarRelatorioEstoque(
      [produto('a', 10, 100, 5, 5), produto('b', 2, 10), produto('c', 1, 0)],
      [venda('a', 30), venda('b', 10, '2026-10-20'), venda('c', 2, '2026-08-01')], hoje,
    )
    expect(r.linhas[0]).toMatchObject({ id: 'a', disponivel: 90, vendidos30: 30, coberturaDias: 90, curva: 'A', situacao: 'ok' })
    expect(r.linhas.find(l => l.id === 'b')).toMatchObject({ situacao: 'ok', vendidos30: 0, coberturaDias: null })
    expect(r.linhas.find(l => l.id === 'c')).toMatchObject({ situacao: 'zerado', vendidos30: 0 })
    expect(r.totais).toMatchObject({ produtos: 3, valorCusto: 1020, zerados: 1 })
  })

  it('marca cobertura baixa e sem giro', () => {
    const r = montarRelatorioEstoque([produto('a', 5, 2), produto('b', 5, 4)], [venda('a', 30)], hoje)
    expect(r.linhas.find(l => l.id === 'a')?.situacao).toBe('cobertura_baixa')
    expect(r.linhas.find(l => l.id === 'b')?.situacao).toBe('sem_giro')
  })
})
