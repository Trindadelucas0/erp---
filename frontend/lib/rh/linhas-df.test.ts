import { describe, expect, it } from 'vitest'
import { caixaDoRaio, distanciaAoPercursoM, linhasProximas, nomeParaCadastro, urlPercursosNaCaixa } from './linhas-df'

// Empresa num ponto de Taguatinga; 0,001° de longitude ≈ 107 m nessa latitude.
const empresa = { latitude: -15.8338, longitude: -48.0563 }
const reta = (dLon: number) => ({ type: 'LineString', coordinates: [[empresa.longitude + dLon, empresa.latitude - 0.01], [empresa.longitude + dLon, empresa.latitude + 0.01]] })

describe('Linhas do DF perto da empresa', () => {
  it('distância do ponto ao percurso', () => {
    expect(distanciaAoPercursoM(empresa, reta(0))).toBeLessThan(1)
    expect(distanciaAoPercursoM(empresa, reta(0.003))).toBeGreaterThan(300)
    expect(distanciaAoPercursoM(empresa, reta(0.003))).toBeLessThan(330)
    expect(distanciaAoPercursoM(empresa, null)).toBe(Infinity)
  })

  it('filtra pelo raio, junta os sentidos e ignora linha inativa', () => {
    const feicoes = [
      { geometry: reta(0.001), properties: { cd_linha: '0.110', tx_linha: 'Rodoviária / UNB', fx_tarifaria: 'URBANA 2', vl_tarifa: 3.8, situacao: 'ATIVA' } },
      // Volta da mesma linha, mais perto: fica a menor distância.
      { geometry: reta(0.0002), properties: { cd_linha: '0.110', tx_linha: 'Rodoviária / UNB', fx_tarifaria: 'URBANA 2', vl_tarifa: 3.8, situacao: 'ATIVA' } },
      { geometry: reta(0.003), properties: { cd_linha: '348.1', tx_linha: 'Setor O / UnB', fx_tarifaria: 'METROPOLITANA 2', vl_tarifa: 5.5, situacao: 'ATIVA' } },
      { geometry: reta(0.009), properties: { cd_linha: '999', tx_linha: 'Longe', fx_tarifaria: 'X', vl_tarifa: 5.5, situacao: 'ATIVA' } },
      { geometry: reta(0), properties: { cd_linha: '0.200', tx_linha: 'Extinta', fx_tarifaria: 'X', vl_tarifa: 5.5, situacao: 'INATIVA' } },
    ]
    const r = linhasProximas(feicoes, empresa, 500)
    expect(r.map((l) => l.numero)).toEqual(['0.110', '348.1'])
    expect(r[0]).toMatchObject({ nome: 'Rodoviária / UNB', faixa: 'URBANA 2', tarifa: 3.8 })
    expect(r[0].distanciaM).toBeLessThan(30)
    expect(linhasProximas(feicoes, empresa, 200).map((l) => l.numero)).toEqual(['0.110'])
  })

  it('caixa da busca e nome no cadastro', () => {
    const [x1, y1, x2, y2] = caixaDoRaio(empresa, 500)
    expect(x1).toBeLessThan(empresa.longitude)
    expect(x2).toBeGreaterThan(empresa.longitude)
    expect(y2 - y1).toBeCloseTo(1000 / 110540, 5)
    expect(urlPercursosNaCaixa(empresa, 500)).toContain('percuso+das+linhas')
    expect(nomeParaCadastro({ numero: '0.110', nome: 'Rodoviária / UNB' })).toBe('0.110 – Rodoviária / UNB')
  })
})
