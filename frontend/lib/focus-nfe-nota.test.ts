import { describe, expect, it } from 'vitest'
import { CONFIG_FISCAL_PADRAO, calcularNota, naturezaPorCodigo, type NotaFiscal, type ParticipanteNota } from '@/lib/notas-fiscais'
import {
  NOME_DESTINATARIO_HOMOLOGACAO,
  codigoFormaPagamento,
  conferirNotaParaFocus,
  dataHoraComFuso,
  formasDePagamentoDaNota,
  indicadorIeDestinatario,
  montarNotaFocus,
  ratear,
  type EmitenteFocus,
} from '@/lib/focus-nfe-nota'

const emitente: EmitenteFocus = {
  cnpj: '11.222.333/0001-81',
  nome: 'Comercial Teste Ltda',
  inscricaoEstadual: '123.456.789.110',
  regimeTributario: '3',
  logradouro: 'Avenida Paulista',
  numero: '1000',
  bairro: 'Bela Vista',
  cidade: 'São Paulo',
  uf: 'SP',
  cep: '01310-100',
  codigoMunicipio: '3550308',
}

const cliente: ParticipanteNota = {
  nome: 'Padaria Boa Ltda',
  documento: '12.345.678/0001-95',
  ie: '111.222.333.444',
  indicadorIe: '1',
  uf: 'SP',
  cidade: 'São Paulo',
  logradouro: 'Rua A',
  numero: '10',
  bairro: 'Centro',
  cep: '01001-000',
  codigoMunicipio: '3550308',
}

function nota(natureza = 'venda', destinatario = cliente, frete = 0): NotaFiscal {
  const nat = naturezaPorCodigo(natureza)!
  const emit = { nome: emitente.nome, documento: emitente.cnpj, uf: 'SP' }
  const calc = calcularNota({
    natureza: nat,
    emitente: emit,
    destinatario,
    valorFrete: frete,
    config: CONFIG_FISCAL_PADRAO,
    itens: [
      { codigo: 'A1', descricao: 'Martelo', ncm: '82052000', unidade: 'UN', quantidade: 2, valorUnitario: 50, valorTotal: 90 },
      { codigo: 'B2', descricao: 'Serrote', ncm: '82022000', unidade: 'UN', quantidade: 1, valorUnitario: 30.33 },
    ],
  })
  return {
    id: 'abcdef12-3456',
    numero: 7,
    serie: '1',
    tipo: nat.tipo,
    origem: 'manual',
    dataEmissao: '2026-12-03',
    natureza: nat.codigo,
    naturezaRotulo: nat.rotulo,
    cfop: calc.cfop,
    emitente: emit,
    destinatario,
    itens: calc.itens,
    freteIcms: calc.freteIcms,
    totais: calc.totais,
    informacoesComplementares: '',
    status: 'gerada',
  }
}

const ctx = { homologacao: true, emitente, formaPagamento: 'pix', agora: new Date(2026, 11, 3, 10, 5, 9) }

describe('Nota no formato da Focus NFe', () => {
  it('monta a venda com desconto, totais e nome de homologação', () => {
    const n = nota()
    expect(conferirNotaParaFocus(n, ctx)).toEqual([])
    const p = montarNotaFocus(n, ctx) as Record<string, any>
    expect(p.nome_destinatario).toBe(NOME_DESTINATARIO_HOMOLOGACAO)
    expect(p.cnpj_destinatario).toBe('12345678000195')
    expect(p.inscricao_estadual_destinatario).toBe('111222333444')
    expect(p.tipo_documento).toBe(1)
    expect(p.finalidade_emissao).toBe(1)
    expect(p.local_destino).toBe(1)
    expect(p.consumidor_final).toBe(0)
    expect(p.numero).toBe(7)
    expect(p.items).toHaveLength(2)
    expect(p.items[0]).toMatchObject({ valor_bruto: 100, valor_desconto: 10, cfop: '5102', icms_situacao_tributaria: '00', icms_base_calculo: 90, icms_aliquota: 18 })
    expect(p.valor_produtos).toBe(130.33)
    expect(p.valor_desconto).toBe(10)
    expect(p.valor_total).toBe(n.totais.valorNota)
    expect(p.icms_valor_total).toBe(n.totais.valorIcms)
    expect(p.valor_pis).toBe(n.totais.valorPis)
    expect(p.formas_pagamento).toEqual([{ forma_pagamento: '17', valor_pagamento: n.totais.valorNota }])
    expect(p.data_emissao).toMatch(/^2026-12-03T10:05:09[+-]\d{2}:\d{2}$/)
  })

  it('rateia o frete entre os itens e os impostos do frete batem com o total da nota', () => {
    const n = nota('venda', cliente, 10)
    const p = montarNotaFocus(n, ctx) as Record<string, any>
    const soma = (campo: string) => Math.round(p.items.reduce((s: number, i: any) => s + (i[campo] ?? 0), 0) * 100) / 100
    expect(soma('valor_frete')).toBe(10)
    expect(p.modalidade_frete).toBe(0)
    expect(soma('icms_valor')).toBe(n.totais.valorIcms)
    expect(soma('icms_base_calculo')).toBe(n.totais.baseIcms)
    expect(soma('pis_valor')).toBe(n.totais.valorPis)
    expect(soma('cofins_valor')).toBe(n.totais.valorCofins)
    expect(p.valor_total).toBe(n.totais.valorNota)
  })

  it('devolução exige a chave da nota original e vai com finalidade 4 e pagamento 90', () => {
    const n = nota('devolucao-compra')
    expect(conferirNotaParaFocus(n, ctx).join(' ')).toMatch(/chave \(44 dígitos\)/)
    const chave = '3'.repeat(44)
    const p = montarNotaFocus(n, { ...ctx, chaveReferenciada: chave }) as Record<string, any>
    expect(p.finalidade_emissao).toBe(4)
    expect(p.notas_referenciadas).toEqual([{ chave_nfe: chave }])
    expect(p.formas_pagamento).toEqual([{ forma_pagamento: '90', valor_pagamento: 0 }])
  })

  it('confere o que falta: IE da empresa, endereço, Simples e DIFAL', () => {
    const semEndereco = nota('venda', { ...cliente, cep: '', bairro: '' })
    const erros = conferirNotaParaFocus(semEndereco, { ...ctx, emitente: { ...emitente, inscricaoEstadual: '', regimeTributario: '1' } })
    expect(erros.join(' ')).toMatch(/inscrição estadual da empresa/)
    expect(erros.join(' ')).toMatch(/Simples Nacional/)
    expect(erros.join(' ')).toMatch(/falta bairro, CEP/)
    const consumidorMg = nota('venda', { ...cliente, documento: '123.456.789-09', ie: '', indicadorIe: '9', uf: 'MG' })
    expect(conferirNotaParaFocus(consumidorMg, ctx).join(' ')).toMatch(/DIFAL/)
  })

  it('auxiliares: indicador de IE, rateio, forma de pagamento e fuso', () => {
    expect(indicadorIeDestinatario({ ...cliente, indicadorIe: '', ie: 'ISENTO' })).toBe('2')
    expect(indicadorIeDestinatario({ ...cliente, indicadorIe: '', ie: '' })).toBe('9')
    expect(indicadorIeDestinatario({ ...cliente, documento: '12345678909', indicadorIe: '' })).toBe('9')
    expect(ratear(100, [1, 1, 1])).toEqual([34, 33, 33])
    expect(ratear(0, [1, 2])).toEqual([0, 0])
    expect(codigoFormaPagamento('cartao_credito')).toBe('03')
    expect(codigoFormaPagamento('algo')).toBe('90')
    expect(dataHoraComFuso(new Date(2026, 0, 2, 3, 4, 5))).toMatch(/^2026-01-02T03:04:05[+-]\d{2}:\d{2}$/)
  })
})

describe('Formas de pagamento na nota (pagamento dividido)', () => {
  it('uma forma só: uma linha com o total', () => {
    expect(formasDePagamentoDaNota({ formaPagamento: 'pix', partesPagamento: null }, 30000)).toEqual([
      { forma_pagamento: '17', valor_pagamento: 300 },
    ])
  })

  it('várias formas: uma linha por parte, somando o total da nota', () => {
    const linhas = formasDePagamentoDaNota(
      { formaPagamento: 'dinheiro+cartao_credito+cartao_credito', partesPagamento: [
        { forma: 'dinheiro', valor: 100 },
        { forma: 'cartao_credito', valor: 100 },
        { forma: 'cartao_credito', valor: 100 },
      ] },
      10000
    )
    expect(linhas.map((l) => l.forma_pagamento)).toEqual(['01', '03', '03'])
    expect(linhas.reduce((s, l) => s + Math.round(l.valor_pagamento * 100), 0)).toBe(10000)
  })
})