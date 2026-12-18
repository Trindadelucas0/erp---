import { describe, expect, it } from 'vitest'
import {
  CONFIG_FRETE_PADRAO,
  calcularFrete,
  custoHora,
  descricaoVeiculos,
  faltaCapacidade,
  quantidadeMinimaVeiculos,
  sugerirVeiculo,
  distanciaLinhaRetaKm,
  interpretarCoordenadas,
  ordenarVeiculosPorPeso,
  linkGoogleMaps,
  pendenciaVeiculo,
  pontoValido,
  validarConfigFrete,
  type ConfigFrete,
  type VeiculoFrete,
} from './frete'

const config: ConfigFrete = {
  ...CONFIG_FRETE_PADRAO,
  precoDieselLitro: 6,
  custoMotoristaMensal: 4400,
  custoAjudanteMensal: 2200,
  horasTrabalhoMes: 220,
  velocidadeMediaKmH: 40,
  tempoCargaDescargaMin: 30,
  idaEVolta: true,
  margemPercentual: 20,
  freteMinimo: 0,
}

const caminhao: VeiculoFrete = { id: 'v1', nome: 'Caminhão 3/4', consumoKmPorLitro: 5, desgastePorKm: 0.5 }

describe('frete', () => {
  it('custo por hora da equipe', () => {
    expect(custoHora(4400, 220)).toBe(20)
  })

  it('ida e volta com tempo estimado pela velocidade, consumo e desgaste do veículo', () => {
    const r = calcularFrete(config, caminhao, { distanciaKm: 50, ajudantes: 1 })
    expect(r.kmTotal).toBe(100)
    expect(r.horasTotal).toBe(3)
    expect(r.tempoEstimado).toBe(true)
    const v = Object.fromEntries(r.linhas.map((l) => [l.chave, l.valor]))
    expect(v).toEqual({ combustivel: 120, desgaste: 50, motorista: 60, ajudantes: 30 })
    expect(r.custo).toBe(260)
    expect(r.preco).toBe(312)
    expect(r.custoPorKm).toBe(2.6)
  })

  it('veículo mais econômico baixa o custo', () => {
    const van: VeiculoFrete = { nome: 'Van', consumoKmPorLitro: 10, desgastePorKm: 0.25 }
    const r = calcularFrete(config, van, { distanciaKm: 50, ajudantes: 1 })
    expect(r.linhas.find((l) => l.chave === 'combustivel')?.valor).toBe(60)
    expect(r.linhas.find((l) => l.chave === 'desgaste')?.valor).toBe(25)
  })

  it('usa o tempo da rota e soma pedágio', () => {
    const r = calcularFrete({ ...config, idaEVolta: false, margemPercentual: 0 }, caminhao, { distanciaKm: 20, tempoViagemMin: 90, ajudantes: 0, pedagio: 12.5 })
    expect(r.horasTotal).toBe(2)
    expect(r.custo).toBe(24 + 10 + 40 + 12.5)
  })

  it('aplica o frete mínimo', () => {
    const r = calcularFrete({ ...config, freteMinimo: 80 }, caminhao, { distanciaKm: 2, ajudantes: 0 })
    expect(r.aplicouMinimo).toBe(true)
    expect(r.preco).toBe(80)
  })

  it('aponta o que falta no veículo e na configuração', () => {
    expect(pendenciaVeiculo(null)).toMatch(/Escolha/)
    expect(pendenciaVeiculo({ nome: 'Van' })).toMatch(/consumo/)
    expect(pendenciaVeiculo({ nome: 'Van', consumoKmPorLitro: 9 })).toMatch(/desgaste/)
    expect(pendenciaVeiculo(caminhao)).toBe('')
    expect(validarConfigFrete(CONFIG_FRETE_PADRAO).precoDieselLitro).toBeTruthy()
    expect(validarConfigFrete(config)).toEqual({})
  })

  it('ordena veículos do mais leve ao mais pesado', () => {
    const lista = [
      { nome: 'Truck', pesoMaximoKg: 14000 },
      { nome: 'Caminhão Leve', pesoMaximoKg: 1500 },
      { nome: 'Sem peso' },
      { nome: 'Caminhão Toco', pesoMaximoKg: 7000 },
      { nome: 'Caminhão 3/4', pesoMaximoKg: 4000 },
    ]
    expect(ordenarVeiculosPorPeso(lista).map((v) => v.nome)).toEqual([
      'Caminhão Leve',
      'Caminhão 3/4',
      'Caminhão Toco',
      'Truck',
      'Sem peso',
    ])
  })

  it('mais de um veículo multiplica o frete (cada um com sua equipe)', () => {
    const um = calcularFrete(config, caminhao, { distanciaKm: 50, ajudantes: 1 })
    const dois = calcularFrete(config, caminhao, { distanciaKm: 50, ajudantes: 1, quantidadeVeiculos: 2 })
    expect(dois.preco).toBe(um.preco * 2)
    expect(dois.custo).toBe(520)
    expect(dois.precoPorVeiculo).toBe(312)
    expect(dois.quantidadeVeiculos).toBe(2)
    const minimo = calcularFrete({ ...config, freteMinimo: 80 }, caminhao, { distanciaKm: 2, ajudantes: 0, quantidadeVeiculos: 2 })
    expect(minimo.preco).toBe(160)
  })

  it('sugere o veículo pelo peso e aceita 2 menores no lugar de 1 maior', () => {
    const frota = [
      { nome: 'Caminhão 3/4', pesoMaximoKg: 4000 },
      { nome: 'Caminhão Baú', pesoMaximoKg: 8000 },
      { nome: 'Truck', pesoMaximoKg: 14000 },
    ]
    expect(sugerirVeiculo(frota, 7000)).toEqual({ veiculo: frota[1], quantidade: 1 })
    expect(sugerirVeiculo(frota, 3000)?.veiculo.nome).toBe('Caminhão 3/4')
    expect(sugerirVeiculo(frota, 30000)).toEqual({ veiculo: frota[2], quantidade: 3 })
    expect(quantidadeMinimaVeiculos(frota[0], 7000)).toBe(2)
    expect(faltaCapacidade(frota[0], 1, 7000)).toMatch(/pelo menos 2/)
    expect(faltaCapacidade(frota[0], 2, 7000)).toBe('')
    expect(faltaCapacidade({ nome: 'Sem peso' }, 1, 7000)).toBe('')
    expect(descricaoVeiculos('Caminhão 3/4', 2)).toBe('2 × Caminhão 3/4')
    expect(descricaoVeiculos('Caminhão 3/4', undefined)).toBe('Caminhão 3/4')
  })

  it('lê coordenadas coladas do Google Maps', () => {
    expect(interpretarCoordenadas('-15.825498433258751, -48.03080111160497')).toEqual({
      latitude: -15.825498433258751,
      longitude: -48.03080111160497,
    })
    expect(interpretarCoordenadas('  -23.5505 -46.6333 ')).toEqual({ latitude: -23.5505, longitude: -46.6333 })
    expect(interpretarCoordenadas('-15,82; -48,03')).toEqual({ latitude: -15.82, longitude: -48.03 })
    expect(interpretarCoordenadas('(-15.8, -48.0)')).toEqual({ latitude: -15.8, longitude: -48 })
    expect(interpretarCoordenadas('-15.8')).toBeNull()
    expect(interpretarCoordenadas('200, 10')).toBeNull()
    expect(interpretarCoordenadas('abc, def')).toBeNull()
  })

  it('distância em linha reta e links de navegação', () => {
    // Praça da Sé → Av. Paulista (MASP): ~3,3 km
    const km = distanciaLinhaRetaKm({ latitude: -23.5503, longitude: -46.6339 }, { latitude: -23.5614, longitude: -46.6559 })
    expect(km).toBeGreaterThan(2.2)
    expect(km).toBeLessThan(2.8)
    expect(pontoValido({ latitude: 100, longitude: 0 })).toBe(false)
    expect(linkGoogleMaps({ latitude: -23.5, longitude: -46.6 })).toContain('destination=-23.5,-46.6')
  })
})
