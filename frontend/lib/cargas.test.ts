import { describe, expect, it } from 'vitest'
import { codigoDoVolume, dividirPorVeiculo, lerCodigoDeVolume, ordenarRoteiro, type PedidoParaCarga } from './cargas'

const pedido = (id: string, pesoKg: number, longitude: number | null, bairro = 'Centro'): PedidoParaCarga => ({
  id,
  pesoKg,
  ponto: longitude == null ? null : { latitude: -15.8, longitude },
  cidade: 'Brasília',
  bairro,
})
const origem = { latitude: -15.8, longitude: -48 }

describe('ordem de entrega', () => {
  it('vai do mais perto para o mais longe a partir da saída', () => {
    const rota = ordenarRoteiro([pedido('longe', 1, -48.3), pedido('perto', 1, -48.01), pedido('meio', 1, -48.1)], origem)
    expect(rota.map((p) => p.id)).toEqual(['perto', 'meio', 'longe'])
  })
  it('sem ponto no mapa entra ao lado do mesmo bairro; sem vizinho, no fim', () => {
    const rota = ordenarRoteiro([pedido('sem-vizinho', 1, null, 'Guará'), pedido('a', 1, -48.01, 'Asa Sul'), pedido('b', 1, -48.2, 'Lago'), pedido('sem-ponto', 1, null, 'Asa Sul')], origem)
    expect(rota.map((p) => p.id)).toEqual(['a', 'sem-ponto', 'b', 'sem-vizinho'])
  })
})

describe('divisão pelos veículos', () => {
  const van = { id: 'van', capacidadeKg: 1000 }
  const caminhao = { id: 'caminhao', capacidadeKg: 4000 }
  it('usa o menor veículo que leva tudo', () => {
    expect(dividirPorVeiculo([pedido('a', 300, null), pedido('b', 400, null)], [caminhao, van])).toEqual([{ veiculoId: 'van', pedidos: ['a', 'b'], pesoKg: 700, aviso: '' }])
  })
  it('enche o maior e segue com o próximo', () => {
    const lotes = dividirPorVeiculo([pedido('a', 3000, null), pedido('b', 900, null), pedido('c', 800, null)], [van, caminhao])
    expect(lotes.map((l) => [l.veiculoId, l.pedidos])).toEqual([['caminhao', ['a', 'b']], ['van', ['c']]])
  })
  it('sem veículo livre faz outra viagem e avisa', () => {
    const lotes = dividirPorVeiculo([pedido('a', 900, null), pedido('b', 900, null)], [van])
    expect(lotes).toHaveLength(2)
    expect(lotes[1]).toMatchObject({ veiculoId: 'van', pedidos: ['b'] })
    expect(lotes[1].aviso).toContain('outra viagem')
  })
  it('pedido acima da capacidade vai sozinho e avisa', () => {
    const [lote, ...outros] = dividirPorVeiculo([pedido('a', 1500, null), pedido('b', 10, null)], [van])
    expect(lote).toMatchObject({ pedidos: ['a'] })
    expect(lote.aviso).toContain('passa da capacidade')
    expect(outros[0].pedidos).toEqual(['b'])
  })
  it('sem frota cadastrada monta uma carga só, sem veículo', () => {
    expect(dividirPorVeiculo([pedido('a', 5, null), pedido('b', 5, null)], [])).toEqual([{ veiculoId: null, pedidos: ['a', 'b'], pesoKg: 10, aviso: '' }])
  })
})

describe('código do volume', () => {
  it('vai e volta, com e sem parte', () => {
    expect(lerCodigoDeVolume(codigoDoVolume(120, null, 2))).toEqual({ numero: '120', parte: null, volume: 2 })
    expect(lerCodigoDeVolume(codigoDoVolume(120, 1, 3))).toEqual({ numero: '120', parte: 1, volume: 3 })
    expect(lerCodigoDeVolume(' 120 ')).toEqual({ numero: '120', parte: null, volume: null })
    expect(lerCodigoDeVolume('ABC')).toBeNull()
  })
})
