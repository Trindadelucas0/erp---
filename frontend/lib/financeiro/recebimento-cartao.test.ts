import { describe, expect, it } from 'vitest'
import { calcularRecebiveisCartao, cartaoAceitaParcelas, cartaoDaBandeira, escolherCartao, ratearCentavos, somarDiasIso, tipoCartaoDaForma, type ConfigCartao } from '@/lib/financeiro/recebimento-cartao'
import { fatorVencimento, modulo10, modulo11Boleto, montarCodigoBoleto } from '@/lib/financeiro/boleto-codigo'

const credito: ConfigCartao = {
  id: 'c1',
  nomeExibicao: 'Visa Crédito',
  tipo: 'credito',
  ativo: true,
  permitirParcelamento: true,
  adquirenteId: 'a1',
  adquirente: { id: 'a1', nome: 'Cielo' },
  taxas: [
    { numeroParcelas: 1, taxaPercentual: 3, prazoDias: 30, valorFixo: 0 },
    { numeroParcelas: 3, taxaPercentual: 4.5, prazoDias: 30, valorFixo: 0.5 },
  ],
}

describe('Escolha do cartão pelas parcelas', () => {
  const amex: ConfigCartao = { ...credito, id: 'amex', permitirParcelamento: false, taxas: [credito.taxas[0]] }
  it('diz se há taxa cadastrada para as parcelas', () => {
    expect(cartaoAceitaParcelas(credito, 3)).toBe(true)
    expect(cartaoAceitaParcelas(credito, 2)).toBe(false)
    expect(cartaoAceitaParcelas(amex, 1)).toBe(true)
    expect(cartaoAceitaParcelas(amex, 3)).toBe(false)
    expect(cartaoAceitaParcelas({ ...credito, ativo: false }, 1)).toBe(false)
  })
  it('sem escolha, pula o cartão que não aceita as parcelas; com escolha, respeita', () => {
    expect(escolherCartao([amex, credito], '', 3)?.id).toBe('c1')
    expect(escolherCartao([amex, credito], '', 1)?.id).toBe('amex')
    expect(escolherCartao([amex, credito], 'amex', 3)?.id).toBe('amex')
    expect(escolherCartao([], '', 1)).toBeNull()
  })
  it('TEF: acha o cartão pela bandeira do pinpad', () => {
    const amexCredito = { ...amex, nomeExibicao: 'American Express Crédito' }
    expect(cartaoDaBandeira([amexCredito, credito], 'VISA', 3)?.id).toBe('c1')
    expect(cartaoDaBandeira([amexCredito, credito], 'american express', 1)?.id).toBe('amex')
    expect(cartaoDaBandeira([amexCredito, credito], 'ELO', 1)).toBeNull()
    expect(cartaoDaBandeira([credito], '', 1)).toBeNull()
  })
})

describe('Recebíveis de cartão', () => {
  it('crédito 1x: retém a taxa e recebe no prazo', () => {
    const r = calcularRecebiveisCartao(credito, 200, 1, '2026-12-03')
    if ('erro' in r) throw new Error(r.erro)
    expect(r.totalRetido).toBe(6)
    expect(r.totalLiquido).toBe(194)
    expect(r.parcelas).toEqual([{ numero: 1, vencimento: '2027-01-02', valorBruto: 200, valorRetido: 6, valorLiquido: 194 }])
  })

  it('crédito 3x: rateia bruto e retenção, parcelas de 30 em 30 dias', () => {
    const r = calcularRecebiveisCartao(credito, 100, 3, '2026-12-03')
    if ('erro' in r) throw new Error(r.erro)
    expect(r.totalRetido).toBe(5) // 4,5% + 0,50
    expect(r.parcelas.map((p) => p.valorBruto)).toEqual([33.33, 33.33, 33.34])
    expect(r.parcelas.reduce((s, p) => s + p.valorRetido, 0)).toBeCloseTo(5, 2)
    expect(r.parcelas.reduce((s, p) => s + p.valorLiquido, 0)).toBeCloseTo(95, 2)
    expect(r.parcelas.map((p) => p.vencimento)).toEqual(['2027-01-02', '2027-02-01', '2027-03-03'])
  })

  it('a bandeira não trava: sem taxa para as parcelas recebe sem retenção e avisa; inativo dá erro', () => {
    const semTaxa = calcularRecebiveisCartao(credito, 100, 2, '2026-12-03')
    if ('erro' in semTaxa) throw new Error(semTaxa.erro)
    expect(semTaxa.totalRetido).toBe(0)
    expect(semTaxa.parcelas.map((p) => p.vencimento)).toEqual(['2027-01-02', '2027-02-01'])
    expect(semTaxa.aviso).toMatch(/não tem taxa cadastrada para 2x/)
    const semParcelamento = calcularRecebiveisCartao({ ...credito, permitirParcelamento: false }, 100, 3, '2026-12-03')
    expect('erro' in semParcelamento).toBe(false)
    expect(calcularRecebiveisCartao({ ...credito, ativo: false }, 100, 1, '2026-12-03')).toEqual({ erro: expect.stringMatching(/inativo/) })
  })

  it('débito é sempre 1x', () => {
    const debito: ConfigCartao = { ...credito, tipo: 'debito', permitirParcelamento: false, taxas: [{ numeroParcelas: 1, taxaPercentual: 1.5, prazoDias: 1, valorFixo: 0 }] }
    const r = calcularRecebiveisCartao(debito, 80, 4, '2026-12-31')
    if ('erro' in r) throw new Error(r.erro)
    expect(r.numeroParcelas).toBe(1)
    expect(r.parcelas[0]).toMatchObject({ vencimento: '2027-01-01', valorRetido: 1.2, valorLiquido: 78.8 })
  })

  it('auxiliares', () => {
    expect(ratearCentavos(10, [1, 1, 1])).toEqual([3.33, 3.33, 3.34])
    expect(somarDiasIso('2026-02-27', 2)).toBe('2026-03-01')
    expect(tipoCartaoDaForma('cartao_debito')).toBe('debito')
    expect(tipoCartaoDaForma('pix')).toBeNull()
  })
})

describe('Código do boleto', () => {
  it('fator de vencimento, inclusive depois do reinício de 2025', () => {
    expect(fatorVencimento('2000-07-03')).toBe('1000')
    expect(fatorVencimento('2025-02-21')).toBe('9999')
    expect(fatorVencimento('2025-02-22')).toBe('1000')
    expect(fatorVencimento('2025-02-23')).toBe('1001')
  })

  it('dígitos verificadores', () => {
    // Exemplo FEBRABAN (BB): 00190.50095 40144.816069 06809.350314 3 37370000000100
    expect(modulo10('001905009')).toBe(5)
    expect(modulo10('4014481606')).toBe(9)
    expect(modulo10('0680935031')).toBe(4)
    expect(modulo11Boleto('0019373700000001000500940144816060680935031')).toBe(3)
  })

  it('linha digitável bate com o código de barras', () => {
    const { codigoBarras, linhaDigitavel } = montarCodigoBoleto({ codigoBanco: '341', vencimento: '2027-01-02', valor: 1234.56, nossoNumero: '0000000007' })
    expect(codigoBarras).toHaveLength(44)
    expect(codigoBarras.slice(0, 4)).toBe('3419')
    expect(codigoBarras.slice(9, 19)).toBe('0000123456')
    expect(modulo11Boleto(codigoBarras.slice(0, 4) + codigoBarras.slice(5))).toBe(Number(codigoBarras[4]))
    const digitos = linhaDigitavel.replace(/\D/g, '')
    expect(digitos).toHaveLength(47)
    // Campos 1-3 têm DV módulo 10; o campo 4 é o DV geral; o 5 é fator + valor.
    expect(modulo10(digitos.slice(0, 9))).toBe(Number(digitos[9]))
    expect(modulo10(digitos.slice(10, 20))).toBe(Number(digitos[20]))
    expect(modulo10(digitos.slice(21, 31))).toBe(Number(digitos[31]))
    expect(digitos[32]).toBe(codigoBarras[4])
    expect(digitos.slice(33)).toBe(codigoBarras.slice(5, 19))
  })
})
