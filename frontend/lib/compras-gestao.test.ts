import { describe, expect, it } from 'vitest'
import { CONFIG_COMPRAS_PADRAO, limiteGeralDoMes, metaAtingida, prazoMedioCondicao, usoDoLimite, validarConfigCompras } from './compras-gestao'

describe('limite de compras', () => {
  it('limite do mês: exceção do mês, senão o padrão', () => {
    const c = { ...CONFIG_COMPRAS_PADRAO, limiteMensalPadrao: 50000, limitesPorMes: { '2026-12': 80000 } }
    expect(limiteGeralDoMes(c, '2026-12')).toBe(80000)
    expect(limiteGeralDoMes(c, '2027-01')).toBe(50000)
    expect(limiteGeralDoMes(CONFIG_COMPRAS_PADRAO, '2026-12')).toBeNull()
  })
  it('situação: ok, alerta a partir do %, estourado acima do limite', () => {
    expect(usoDoLimite(1000, 500, 80).situacao).toBe('ok')
    expect(usoDoLimite(1000, 800, 80).situacao).toBe('alerta')
    expect(usoDoLimite(1000, 1000, 80).situacao).toBe('alerta')
    const estourado = usoDoLimite(1000, 1200, 80)
    expect(estourado.situacao).toBe('estourado')
    expect(estourado.saldo).toBe(-200)
    expect(usoDoLimite(null, 900, 80).situacao).toBe('sem_limite')
  })
})

describe('validação da configuração', () => {
  it('aceita vírgula e campos em branco', () => {
    const { config, erro } = validarConfigCompras({ limiteMensalPadrao: '50.000,5'.replace('.', ''), alcadaAprovacao: '', limitesPorMes: { '2026-12': '80000', '2027-01': '' } })
    expect(erro).toBe('')
    expect(config.limiteMensalPadrao).toBe(50000.5)
    expect(config.alcadaAprovacao).toBeNull()
    expect(config.limitesPorMes).toEqual({ '2026-12': 80000 })
  })
  it('recusa valores errados', () => {
    expect(validarConfigCompras({ limiteMensalPadrao: '-1' }).erro).toMatch(/maior ou igual/)
    expect(validarConfigCompras({ alertaPercentual: '150' }).erro).toMatch(/1% a 100%/)
    expect(validarConfigCompras({ politica: 'outra' }).erro).toMatch(/Política/)
    expect(validarConfigCompras({ limitesFornecedor: [{ fornecedorId: '', valorMensal: '10' }] }).erro).toMatch(/escolha/)
    expect(validarConfigCompras({ limitesMarca: [{ marca: 'Bosch', valorMensal: '1' }, { marca: 'bosch', valorMensal: '2' }] }).erro).toMatch(/duas vezes/)
    expect(validarConfigCompras({ metas: { descontoMedioMin: '120' } }).erro).toMatch(/0 a 100/)
  })
})

describe('indicadores', () => {
  it('prazo médio da condição de pagamento', () => {
    expect(prazoMedioCondicao('30/60')).toBe(45)
    expect(prazoMedioCondicao('28 35 42')).toBe(35)
    expect(prazoMedioCondicao('À vista')).toBe(0)
    expect(prazoMedioCondicao('')).toBeNull()
  })
  it('meta atingida conforme o sentido', () => {
    expect(metaAtingida('minimo', 45, 50)).toBe(true)
    expect(metaAtingida('minimo', 45, 30)).toBe(false)
    expect(metaAtingida('maximo', 60, 50)).toBe(true)
    expect(metaAtingida('maximo', 60, 70)).toBe(false)
    expect(metaAtingida('maximo', null, 70)).toBeNull()
    expect(metaAtingida('minimo', 10, null)).toBeNull()
  })
})
