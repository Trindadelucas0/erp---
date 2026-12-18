import { describe, expect, it } from 'vitest'
import { PARAMETROS_AUTOMACAO_PADRAO, calcularProposta, fatorSazonal, mesesAntes, validarParametrosAutomacao, type DadosAutomacao } from './compras-automacao'

const dados = (extra: Partial<DadosAutomacao> = {}): DadosAutomacao => ({
  cmvPorMes: { '2026-09': 30000, '2026-10': 30000, '2026-11': 30000 },
  faturamentoPorMes: { '2026-09': 50000, '2026-10': 50000, '2026-11': 50000 },
  comprasPorMes: { '2026-09': 28000, '2026-10': 32000, '2026-11': 30000 },
  cmvPorMarca: { Bosch: 60000, Tigre: 27000, Outra: 3000 },
  comprasPorFornecedor: [
    { fornecedorId: 'f1', fornecedorNome: 'Alfa', valor: 72000 },
    { fornecedorId: 'f2', fornecedorNome: 'Beta', valor: 18000 },
  ],
  prazoMedioPagamento: 30,
  prazoMedioRecebimento: 40,
  descontoMedio: 4,
  concentracaoMaior: 80,
  valorEstoqueHoje: 60000,
  aReceber: 5000,
  ...extra,
})

describe('meses', () => {
  it('meses antes do mês atual', () => {
    expect(mesesAntes('2026-12', 3)).toEqual(['2026-11', '2026-10', '2026-09'])
    expect(mesesAntes('2027-01', 1)).toEqual(['2026-12'])
  })
  it('sazonalidade só com 12 meses de histórico', () => {
    expect(fatorSazonal({ '2025-12': 100 }, '2026-12', '2026-12')).toBe(1)
    const doze = Object.fromEntries(mesesAntes('2026-12', 12).map((m) => [m, 100]))
    expect(fatorSazonal({ ...doze, '2025-12': 200 }, '2026-12', '2026-12')).toBeCloseTo(200 / (1300 / 12 - 0) * 1, 0)
  })
})

describe('proposta automática', () => {
  const p = calcularProposta(dados(), { ...PARAMETROS_AUTOMACAO_PADRAO, coberturaAlvoDias: 31 }, '2026-12')

  it('limite do mês atual = CMV + estoque desejado − estoque hoje − a receber', () => {
    // CMV 30.000; dez tem 31 dias → estoque desejado 30.000; 30.000 + 30.000 − 60.000 − 5.000 = −5.000 → 0
    expect(p.limitesPorMes['2026-12']).toBe(0)
    expect(p.memoria.find((m) => m.rotulo.startsWith('Limite de 2026-12'))?.explicacao).toMatch(/excesso de estoque/)
  })
  it('meses seguintes ≈ CMV do mês (estoque já no nível desejado)', () => {
    // jan: 30.000 + (30.000/31×31=30.000) − 30.000 = 30.000
    expect(p.limitesPorMes['2027-01']).toBe(30000)
    expect(Object.keys(p.limitesPorMes)).toHaveLength(12)
  })
  it('crescimento aumenta o limite', () => {
    const c = calcularProposta(dados({ valorEstoqueHoje: 0, aReceber: 0 }), { ...PARAMETROS_AUTOMACAO_PADRAO, crescimento: 10, coberturaAlvoDias: 31 }, '2026-12')
    expect(c.limitesPorMes['2026-12']).toBe(66000)
  })
  it('limite por marca só para marcas com 10% ou mais, com folga de 20%', () => {
    const c = calcularProposta(dados({ valorEstoqueHoje: 0, aReceber: 0 }), { ...PARAMETROS_AUTOMACAO_PADRAO, coberturaAlvoDias: 31 }, '2026-12')
    // limite 60.000; Bosch 66,7% → 48.000; Tigre 30% → 21.600; Outra 3,3% fica de fora
    expect(c.limitesMarca).toEqual([
      { marca: 'Bosch', valorMensal: 48000 },
      { marca: 'Tigre', valorMensal: 21600 },
    ])
  })
  it('mês atual zerado (excesso de estoque): limite por marca usa o limite dos meses seguintes', () => {
    // p tem dezembro = 0; base = média dos meses seguintes (~30.100, os meses têm dias diferentes)
    expect(p.limitesPorMes['2026-12']).toBe(0)
    const esperado = Math.round(((p.limiteMensalPadrao ?? 0) * (60000 / 90000) * 1.2) / 100) * 100
    expect(p.limitesMarca[0]).toEqual({ marca: 'Bosch', valorMensal: esperado })
  })
  it('sem desconto no histórico: sem meta de desconto', () => {
    expect(calcularProposta(dados({ descontoMedio: 0 }), PARAMETROS_AUTOMACAO_PADRAO, '2026-12').metas.descontoMedioMin).toBeNull()
  })
  it('metas pelo histórico', () => {
    expect(p.metas.prazoMedioPagamentoMin).toBe(40)
    expect(p.metas.descontoMedioMin).toBe(4.4)
    expect(p.metas.coberturaEstoqueMax).toBe(31)
    expect(p.metas.giroEstoqueMin).toBe(11.77)
    expect(p.metas.concentracaoFornecedorMax).toBe(75)
    expect(p.metas.comprasSobreVendasMax).toBe(65)
  })
  it('meta de volume: fornecedores com 10% ou mais, média mensal', () => {
    expect(p.metasVolumeFornecedor).toEqual([
      { fornecedorId: 'f1', fornecedorNome: 'Alfa', valorMensal: 24000 },
      { fornecedorId: 'f2', fornecedorNome: 'Beta', valorMensal: 6000 },
    ])
  })
  it('sem histórico: avisa e usa referências', () => {
    const vazio = calcularProposta(
      dados({ cmvPorMes: {}, faturamentoPorMes: {}, comprasPorMes: {}, cmvPorMarca: {}, comprasPorFornecedor: [], prazoMedioPagamento: null, prazoMedioRecebimento: null, descontoMedio: null, concentracaoMaior: null }),
      PARAMETROS_AUTOMACAO_PADRAO,
      '2026-12'
    )
    expect(vazio.avisos[0]).toMatch(/menos confiável/)
    expect(vazio.metas.concentracaoFornecedorMax).toBe(50)
    expect(vazio.metas.prazoMedioPagamentoMin).toBeNull()
    expect(vazio.limitesMarca).toEqual([])
  })
  it('valida os parâmetros', () => {
    expect(validarParametrosAutomacao({ mesesHistorico: 5 }).erro).toMatch(/3, 6 ou 12/)
    expect(validarParametrosAutomacao({ coberturaAlvoDias: 0 }).erro).toMatch(/Cobertura/)
    expect(validarParametrosAutomacao({}).erro).toBe('')
  })
})
