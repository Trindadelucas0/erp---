import { describe, expect, it } from 'vitest'
import type { Banco } from '@/lib/servidor/banco-json'
import { consultaRapida } from './consulta-coletor'

const banco = () =>
  ({
    produtos: [
      { id: 'pa', sku: 'TIN-1', codigoBarras: '789001', nomeVenda: 'Tinta', unidade: 'LT', estoque: 20, embalagensMaster: [{ codigoBarras: 'CX-TIN-6', quantidade: 6 }] },
      { id: 'pb', sku: 'ROL-1', codigoBarras: '789002', nomeVenda: 'Rolo', estoque: 3 },
    ],
    saldosEndereco: [
      { id: 's1', produtoId: 'pa', endereco: 'B-01-10', quantidade: 12 },
      { id: 's2', produtoId: 'pa', endereco: 'A-01-02', quantidade: 8 },
      { id: 's3', produtoId: 'pb', endereco: 'A-01-02', quantidade: 3 },
      { id: 's4', produtoId: 'pb', endereco: 'C-09-01', quantidade: 0 },
    ],
  }) as unknown as Banco

describe('consulta rápida do coletor', () => {
  it('produto pelo código de barras: saldo e endereços com quantidade', () => {
    const r = consultaRapida(banco(), ' 789001 ')
    expect(r.tipo).toBe('produto')
    if (r.tipo !== 'produto') return
    expect(r).toMatchObject({ nome: 'Tinta', sku: 'TIN-1', unidade: 'LT', fisico: 20, caixaCom: null })
    expect(r.enderecos).toEqual([
      { endereco: 'A-01-02', quantidade: 8 },
      { endereco: 'B-01-10', quantidade: 12 },
    ])
  })

  it('código da caixa fechada diz quantas unidades ela tem', () => {
    const r = consultaRapida(banco(), 'cx-tin-6')
    expect(r.tipo === 'produto' && r.caixaCom).toBe(6)
  })

  it('endereço (com ou sem traços): o que há nele, sem os zerados', () => {
    const r = consultaRapida(banco(), 'a0102')
    expect(r.tipo).toBe('endereco')
    if (r.tipo !== 'endereco') return
    expect(r.endereco).toBe('A-01-02')
    expect(r.itens.map((i) => [i.nome, i.quantidade])).toEqual([
      ['Rolo', 3],
      ['Tinta', 8],
    ])
    const vazio = consultaRapida(banco(), 'C-09-01')
    expect(vazio.tipo === 'endereco' && vazio.itens).toEqual([])
  })

  it('etiqueta antiga, com o nível em 1 dígito, abre o endereço de hoje', () => {
    const b = { produtos: [{ id: 'pa', nomeVenda: 'Tinta' }], saldosEndereco: [{ id: 's1', produtoId: 'pa', endereco: 'A-07-12-02-03', quantidade: 4 }] } as unknown as Banco
    const r = consultaRapida(b, 'A-07-12-2-03')
    expect(r.tipo === 'endereco' && [r.endereco, r.itens.length]).toEqual(['A-07-12-02-03', 1])
  })

  it('código desconhecido ou vazio é recusado com texto claro', () => {
    expect(() => consultaRapida(banco(), '000')).toThrow(/Nenhum produto ou endereço/)
    expect(() => consultaRapida(banco(), '  ')).toThrow(/Bipe ou digite/)
  })
})