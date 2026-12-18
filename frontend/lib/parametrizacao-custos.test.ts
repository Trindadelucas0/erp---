import { describe, expect, it } from 'vitest'
import {
  PARAMETRIZACAO_PADRAO,
  encargosDaVenda,
  normalizarParametrizacao,
  regraNaData,
  validarParametrizacao,
  type ParametrizacaoCustos,
} from './parametrizacao-custos'

const base: ParametrizacaoCustos = {
  ...PARAMETRIZACAO_PADRAO,
  regimeTributario: 'lucro_presumido',
  pis: 0.65,
  cofins: 3,
  impRendaSupSimples: 1.2,
  contribuicaoSocial: 1.08,
  custoFixo: 10,
  comissao: 2,
  aliquotaCbs: 8.8,
  aliquotaIbs: 0.1,
}

describe('regraNaData', () => {
  it('troca de regra em 01/01/2027', () => {
    expect(regraNaData('2026-12-31')).toBe('atual')
    expect(regraNaData('2027-01-01T08:00:00Z')).toBe('reforma')
  })
})

describe('encargosDaVenda', () => {
  it('até 2026 soma PIS e COFINS', () => {
    const e = encargosDaVenda(base, '2026-12-01')
    expect(e.regra).toBe('atual')
    expect(e.total).toBeCloseTo(0.65 + 3 + 1.2 + 1.08 + 10 + 2, 4)
    expect(e.partes.map((p) => p.rotulo)).toContain('PIS')
  })

  it('a partir de 2027 troca PIS/COFINS pela CBS+IBS dentro do preço', () => {
    const e = encargosDaVenda(base, '2027-01-01')
    const t = 0.089
    expect(e.partes.map((p) => p.rotulo)).not.toContain('PIS')
    expect(e.total).toBeCloseTo((t / (1 + t)) * 100 + 1.2 + 1.08 + 10 + 2, 3)
  })

  it('CBS/IBS por fora do preço não entram nos encargos', () => {
    const e = encargosDaVenda({ ...base, precoIncluiCbsIbs: false }, '2027-02-01')
    expect(e.total).toBeCloseTo(1.2 + 1.08 + 10 + 2, 4)
  })

  it('Simples com IBS/CBS no DAS ignora PIS, COFINS, CBS, IBS e contribuição social', () => {
    const p = { ...base, regimeTributario: 'simples_nacional' as const, impRendaSupSimples: 8 }
    expect(encargosDaVenda(p, '2026-06-01').total).toBe(20)
    expect(encargosDaVenda(p, '2027-06-01').total).toBe(20)
  })

  it('Simples no regime regular passa a ter CBS/IBS em 2027', () => {
    const p = { ...base, regimeTributario: 'simples_regime_regular' as const, impRendaSupSimples: 6 }
    expect(encargosDaVenda(p, '2026-06-01').total).toBe(18)
    expect(encargosDaVenda(p, '2027-06-01').total).toBeGreaterThan(18)
  })
})

describe('Lucro Real: IRPJ e CSLL sobre o lucro', () => {
  const real = { ...base, regimeTributario: 'lucro_real' as const, impRendaSupSimples: 25, contribuicaoSocial: 9, custoFixo: 12, comissao: 4 }

  it('ficam fora da soma sobre o preço e vêm em sobreLucro', () => {
    const e = encargosDaVenda(real, '2026-12-01')
    expect(e.total).toBeCloseTo(0.65 + 3 + 12 + 4, 4)
    expect(e.partes.map((p) => p.rotulo)).not.toContain('Imposto de renda')
    expect(e.sobreLucro).toBe(34)
    expect(e.partesSobreLucro.map((p) => p.rotulo)).toEqual(['Imposto de renda', 'Contribuição social'])
    expect(validarParametrizacao(real)).toEqual({})
    expect(validarParametrizacao({ ...real, impRendaSupSimples: 95 }).impRendaSupSimples).toMatch(/lucro/)
  })

  it('Presumido e Simples continuam sobre o faturamento', () => {
    expect(encargosDaVenda(base, '2026-12-01')).toMatchObject({ sobreLucro: 0, partesSobreLucro: [] })
    expect(encargosDaVenda({ ...base, regimeTributario: 'simples_nacional' }, '2026-12-01').sobreLucro).toBe(0)
  })
})

describe('validarParametrizacao', () => {
  it('aceita a configuração padrão', () => {
    expect(validarParametrizacao(PARAMETRIZACAO_PADRAO)).toEqual({})
  })

  it('recusa percentuais fora da faixa e encargos de 100% ou mais', () => {
    expect(validarParametrizacao({ ...base, pis: -1 }).pis).toBeTruthy()
    expect(validarParametrizacao({ ...base, aliquotaCbs: 40 }).aliquotaCbs).toBeTruthy()
    expect(validarParametrizacao({ ...base, custoFixo: 95 }).custoFixo).toMatch(/100%/)
    expect(validarParametrizacao({ ...base, validadeOrcamentoDias: 0 }).validadeOrcamentoDias).toBeTruthy()
    expect(validarParametrizacao({ ...base, chavePix: 'x'.repeat(78) }).chavePix).toBeTruthy()
  })
})

describe('normalizarParametrizacao', () => {
  it('completa com o padrão e descarta campos estranhos', () => {
    const p = normalizarParametrizacao({ pis: 1, totalVenda: 50 })
    expect(p.pis).toBe(1)
    expect(p.aliquotaIbs).toBe(0.1)
    expect('totalVenda' in p).toBe(false)
  })
})
