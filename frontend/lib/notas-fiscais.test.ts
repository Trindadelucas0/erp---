import { describe, expect, it } from 'vitest'
import {
  CONFIG_FISCAL_PADRAO,
  CREDITOS_VAZIOS,
  aliquotaIcms,
  apurarLucroReal,
  calcularNota,
  momentoDaNota,
  naturezaPorCodigo,
  validarMotivoCancelamento,
  validarNota,
  type NotaFiscal,
  type ParticipanteNota,
} from './notas-fiscais'

const empresa: ParticipanteNota = { nome: 'Comercial Teste', documento: '11222333000181', uf: 'SP' }
const clienteSP: ParticipanteNota = { nome: 'Cliente SP', documento: '12345678000195', uf: 'SP' }
const venda = naturezaPorCodigo('venda')!
const item = { codigo: '1', descricao: 'Torneira', ncm: '84818019', origem: '0', unidade: 'UN', quantidade: 2, valorUnitario: 50 }

describe('momento da nota de venda', () => {
  it('no ato → no pagamento; retirar/entregar/encomenda → na saída do estoque', () => {
    expect(momentoDaNota('no_ato')).toBe('pagamento')
    expect(momentoDaNota(null)).toBe('pagamento')
    expect(momentoDaNota('a_retirar')).toBe('saida_estoque')
    expect(momentoDaNota('entregar')).toBe('saida_estoque')
    expect(momentoDaNota('por_encomenda')).toBe('saida_estoque')
  })
})

describe('alíquota de ICMS', () => {
  it('interna, interestadual 12%/7% e importado 4%', () => {
    expect(aliquotaIcms('SP', 'SP', '0', 18)).toBe(18)
    expect(aliquotaIcms('SP', 'RJ', '0', 18)).toBe(12)
    expect(aliquotaIcms('SP', 'BA', '0', 18)).toBe(7)
    expect(aliquotaIcms('SP', 'ES', '0', 18)).toBe(7)
    expect(aliquotaIcms('BA', 'SP', '0', 18)).toBe(12)
    expect(aliquotaIcms('SP', 'BA', '1', 18)).toBe(4)
  })
})

describe('cálculo da nota', () => {
  it('venda dentro de SP: CFOP 5102, ICMS 18% e PIS/COFINS sem o ICMS na base', () => {
    const r = calcularNota({ natureza: venda, emitente: empresa, destinatario: clienteSP, itens: [item], config: CONFIG_FISCAL_PADRAO })
    expect(r.cfop).toBe('5102')
    expect(r.totais.valorProdutos).toBe(100)
    expect(r.totais.valorIcms).toBe(18)
    expect(r.totais.basePisCofins).toBe(82)
    expect(r.totais.valorPis).toBe(1.35)
    expect(r.totais.valorCofins).toBe(6.23)
  })

  it('venda para BA: CFOP 6102 e 7%; frete entra como base', () => {
    const r = calcularNota({
      natureza: venda, emitente: empresa, destinatario: { ...clienteSP, uf: 'BA' }, itens: [item], valorFrete: 20, config: CONFIG_FISCAL_PADRAO,
    })
    expect(r.cfop).toBe('6102')
    expect(r.totais.valorNota).toBe(120)
    expect(r.totais.valorIcms).toBe(8.4)
  })

  it('remessa para conserto não tem ICMS nem PIS/COFINS', () => {
    const r = calcularNota({ natureza: naturezaPorCodigo('remessa-conserto')!, emitente: empresa, destinatario: clienteSP, itens: [item], config: CONFIG_FISCAL_PADRAO })
    expect(r.cfop).toBe('5915')
    expect(r.totais.valorIcms + r.totais.valorPis + r.totais.valorCofins).toBe(0)
  })

  it('valida destinatário, NCM, quantidades e motivo de cancelamento', () => {
    const erros = validarNota({ natureza: venda, destinatario: { nome: '', documento: '123', uf: '' }, itens: [{ ...item, ncm: '12', quantidade: 0 }] })
    expect(erros.join(' | ')).toMatch(/destinatário.*CPF\/CNPJ.*UF.*NCM.*quantidade/)
    expect(validarNota({ natureza: venda, destinatario: clienteSP, itens: [item] })).toEqual([])
    expect(validarMotivoCancelamento('erro')).toBeTruthy()
    expect(validarMotivoCancelamento('Erro na quantidade digitada')).toBe('')
  })
})

describe('apuração Lucro Real', () => {
  function nota(tipo: 'saida' | 'entrada', natureza: string, icms: number, pis: number, cofins: number, valor: number, status: 'gerada' | 'cancelada' = 'gerada'): NotaFiscal {
    return {
      id: Math.random().toString(), numero: 1, serie: '1', tipo, origem: 'manual', dataEmissao: '2026-12-05', natureza, naturezaRotulo: natureza, cfop: '5102',
      emitente: empresa, destinatario: clienteSP, itens: [], freteIcms: { aliquota: 0, valorIcms: 0, basePisCofins: 0, valorPis: 0, valorCofins: 0 },
      totais: { valorProdutos: valor, valorFrete: 0, valorNota: valor, baseIcms: valor, valorIcms: icms, basePisCofins: 0, valorPis: pis, valorCofins: cofins },
      informacoesComplementares: '', status,
    }
  }

  it('débitos das saídas menos créditos; cancelada não entra; saldo credor de ICMS', () => {
    const notas = [
      nota('saida', 'venda', 180, 13.53, 62.32, 1000),
      nota('saida', 'venda', 999, 99, 99, 5000, 'cancelada'),
      nota('entrada', 'devolucao-venda', 18, 1.35, 6.23, 100),
    ]
    const a = apurarLucroReal(notas, '2026-12', { ...CREDITOS_VAZIOS, icmsCompras: 100, baseCreditoPisCofinsCompras: 400 })
    expect(a.notasSaida).toBe(1)
    expect(a.faturamento).toBe(1000)
    const icms = a.linhas.find((l) => l.imposto === 'ICMS')!
    expect(icms.debitos).toBe(180)
    expect(icms.creditos).toBe(118)
    expect(icms.aRecolher).toBe(62)
    const pis = a.linhas.find((l) => l.imposto === 'PIS')!
    expect(pis.creditos).toBe(7.95)
    const credor = apurarLucroReal(notas, '2026-12', { ...CREDITOS_VAZIOS, icmsCompras: 500 }).linhas[0]
    expect(credor.aRecolher).toBe(0)
    expect(credor.saldoCredor).toBe(338)
  })

  it('IRPJ com adicional acima de R$ 20 mil/mês e CSLL 9%', () => {
    const a = apurarLucroReal([], '2026-12', { ...CREDITOS_VAZIOS, lucroRealPeriodo: 50000 })
    expect(a.irpj).toBe(7500)
    expect(a.adicionalIrpj).toBe(3000)
    expect(a.csll).toBe(4500)
    expect(apurarLucroReal([], '2026-12', { ...CREDITOS_VAZIOS, lucroRealPeriodo: -1000 }).irpj).toBe(0)
  })
})
