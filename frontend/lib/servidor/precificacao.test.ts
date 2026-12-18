// @vitest-environment node
/**
 * Precificação: custo de aquisição com créditos, encargos por NCM, preço pela margem e a gravação
 * dos preços com histórico. O banco é um objeto em memória (as funções não tocam em arquivo).
 */
import { describe, expect, it } from 'vitest'
import { arredondarPreco, custoDeAquisicao, encargosDoProduto, lerNumero, lucroAntesDoIr, margemDoPreco, precoDaMargem } from '@/lib/precificacao'
import { PARAMETROS_NCM_PADRAO } from '@/lib/ncm'
import { PARAMETRIZACAO_PADRAO, type ParametrizacaoCustos } from '@/lib/parametrizacao-custos'
import type { Banco, Registro } from '@/lib/servidor/banco-json'
import { ErroPrecificacao, dadosDaPrecificacao, gravarPrecos, tratarPrecificacao } from '@/lib/servidor/precificacao'

const ANTES = '2026-12-11'
const REFORMA = '2027-01-02'
const param = (extra: Partial<ParametrizacaoCustos> = {}): ParametrizacaoCustos => ({
  ...PARAMETRIZACAO_PADRAO,
  regimeTributario: 'lucro_real',
  pis: 1.65,
  cofins: 7.6,
  impRendaSupSimples: 1.2,
  contribuicaoSocial: 1.08,
  custoFixo: 8,
  comissao: 2,
  aliquotaCbs: 8.8,
  ...extra,
})
const item = { precoTabela: 100, desconto: 5, ipi: 4.75, frete: 2, outras: 1, st: 0, icms: 11.4, cbsIbs: 8 }

describe('custo de aquisição', () => {
  it('Lucro Real: desconta o ICMS destacado e o PIS/COFINS sobre mercadoria + frete sem o ICMS', () => {
    const c = custoDeAquisicao(item, param(), PARAMETROS_NCM_PADRAO, ANTES)
    expect(c.creditoIcms).toBe(11.4)
    // (95 + 2 − 11,4) × 9,25%
    expect(c.creditoPisCofins).toBeCloseTo(7.918, 3)
    expect(c.creditoCbsIbs).toBe(0)
    expect(c.custo).toBeCloseTo(95 + 4.75 + 2 + 1 - 11.4 - 7.918, 3)
  })

  it('Lucro Presumido não credita PIS/COFINS; Simples não credita nada', () => {
    expect(custoDeAquisicao(item, param({ regimeTributario: 'lucro_presumido' }), null, ANTES)).toMatchObject({ creditoIcms: 11.4, creditoPisCofins: 0 })
    const simples = custoDeAquisicao(item, param({ regimeTributario: 'simples_nacional' }), null, ANTES)
    expect(simples).toMatchObject({ creditoIcms: 0, creditoPisCofins: 0, custo: 102.75 })
  })

  it('NCM com ST não dá crédito de ICMS e o ST entra no custo; monofásico não credita PIS/COFINS', () => {
    const st = custoDeAquisicao({ ...item, st: 6, icms: 0 }, param(), { ...PARAMETROS_NCM_PADRAO, cstIcms: '60', regimePisCofins: 'monofasico' }, ANTES)
    expect(st).toMatchObject({ creditoIcms: 0, creditoPisCofins: 0, st: 6, custo: 108.75 })
  })

  it('a partir de 2027: sai o crédito de PIS/COFINS e entra o de CBS/IBS destacado na nota', () => {
    const c = custoDeAquisicao(item, param(), PARAMETROS_NCM_PADRAO, REFORMA)
    expect(c).toMatchObject({ creditoPisCofins: 0, creditoCbsIbs: 8, creditoCbsIbsCalculado: false, creditoIcms: 11.4 })
    // Nota que não destaca CBS/IBS: (95 + 2 − 11,4) × (8,8% + 0,1%).
    const calculado = custoDeAquisicao({ ...item, cbsIbs: 0 }, param(), PARAMETROS_NCM_PADRAO, REFORMA)
    expect(calculado.creditoCbsIbsCalculado).toBe(true)
    expect(calculado.creditoCbsIbs).toBeCloseTo(7.6184, 4)
    expect(custoDeAquisicao(item, param({ regimeTributario: 'simples_nacional' }), null, REFORMA).creditoCbsIbs).toBe(0)
  })
})

describe('ST pago por guia', () => {
  const ncmSt = { ...PARAMETROS_NCM_PADRAO, cstIcms: '60' as const, mvaSt: 40 }
  const semSt = { ...item, st: 0, icms: 6.65 }

  it('nota sem ST e NCM de ST com MVA: calcula a guia e soma no custo', () => {
    const c = custoDeAquisicao(semSt, param(), ncmSt, REFORMA, 18)
    // (95 + 4,75 + 2 + 1) × 1,40 × 18% − 6,65
    expect(c.stGuia).toBeCloseTo(19.243, 3)
    expect(c).toMatchObject({ st: 0, stSemMva: false, creditoIcms: 0 })
    expect(c.custo).toBeCloseTo(95 + 4.75 + 2 + 1 + 19.243 - c.creditoCbsIbs, 3)
    // Alíquota interna própria do NCM vale no lugar da padrão.
    expect(custoDeAquisicao(semSt, param(), { ...ncmSt, aliquotaIcmsInterna: 12 }, REFORMA, 18).stGuia).toBeCloseTo(102.75 * 1.4 * 0.12 - 6.65, 3)
  })

  it('ST já destacado na nota não calcula de novo; sem MVA avisa; NCM fora do ST não calcula', () => {
    expect(custoDeAquisicao({ ...semSt, st: 6 }, param(), ncmSt, REFORMA, 18)).toMatchObject({ st: 6, stGuia: 0, stSemMva: false })
    expect(custoDeAquisicao(semSt, param(), { ...ncmSt, mvaSt: null }, REFORMA, 18)).toMatchObject({ stGuia: 0, stSemMva: true })
    expect(custoDeAquisicao(semSt, param(), { ...PARAMETROS_NCM_PADRAO, mvaSt: 40 }, REFORMA, 18)).toMatchObject({ stGuia: 0, stSemMva: false })
    expect(custoDeAquisicao(semSt, param(), null, REFORMA, 18)).toMatchObject({ stGuia: 0, stSemMva: false })
  })
})

describe('encargos da venda', () => {
  it('soma os Parâmetros de Vendas com o ICMS do NCM', () => {
    const e = encargosDoProduto(param(), null, 18, ANTES)
    expect(e.partes.map((x) => x.rotulo)).toEqual(['ICMS da venda', 'PIS', 'COFINS', 'Custo fixo', 'Comissão'])
    expect(e.total).toBeCloseTo(18 + 1.65 + 7.6 + 8 + 2, 4)
    // Lucro Real: IR e CSLL ficam fora, sobre o lucro.
    expect(e.sobreLucro).toBeCloseTo(2.28, 4)
  })

  it('NCM de ST zera o ICMS, monofásico tira PIS/COFINS, redução de base e alíquota própria valem', () => {
    const st = encargosDoProduto(param(), { ...PARAMETROS_NCM_PADRAO, cstIcms: '60', regimePisCofins: 'monofasico' }, 18, ANTES)
    expect(st.partes.map((x) => x.rotulo)).toEqual(['Custo fixo', 'Comissão'])
    const reduzida = encargosDoProduto(param(), { ...PARAMETROS_NCM_PADRAO, cstIcms: '20', reducaoBaseIcms: 50, aliquotaIcmsInterna: 12 }, 18, ANTES)
    expect(reduzida.partes[0]).toEqual({ rotulo: 'ICMS da venda (base reduzida)', valor: 6 })
  })

  it('Simples: o ICMS já está no DAS', () => {
    const e = encargosDoProduto(param({ regimeTributario: 'simples_nacional' }), null, 18, ANTES)
    expect(e.partes.some((x) => /ICMS/.test(x.rotulo))).toBe(false)
  })
})

describe('preço e margem', () => {
  it('um calcula o outro e o arredondamento nunca corta a margem pedida', () => {
    const preco = precoDaMargem(80, 30, 20)!
    expect(preco).toBe(160)
    expect(margemDoPreco(80, 30, 160)).toBe(20)
    expect(precoDaMargem(80, 30, 70)).toBeNull()
    expect(arredondarPreco(160.05, 'noventa')).toBe(160.9)
    expect(arredondarPreco(160.95, 'noventa')).toBe(161.9)
    expect(arredondarPreco(160.9, 'noventa')).toBe(160.9)
    expect(arredondarPreco(10.01, 'cinco')).toBe(10.05)
    expect(arredondarPreco(10.05, 'cinco')).toBe(10.05)
    expect(margemDoPreco(80, 30, precoDaMargem(80, 30, 20.3, 'noventa')!)!).toBeGreaterThanOrEqual(20.3)
  })

  it('Lucro Real: a margem é a que sobra depois do IRPJ e da CSLL sobre o lucro', () => {
    const enc = { total: 20, sobreLucro: 34 }
    // margem líquida 13,2% → lucro antes do IR 20% → preço = 60 ÷ (1 − 0,40)
    expect(lucroAntesDoIr(13.2, enc)).toBeCloseTo(20, 6)
    expect(precoDaMargem(60, enc, 13.2)).toBe(100)
    expect(margemDoPreco(60, enc, 100)).toBe(13.2)
    // Prejuízo não paga IR: a margem negativa fica como está.
    expect(margemDoPreco(60, enc, 70)).toBe(margemDoPreco(60, 20, 70))
    expect(precoDaMargem(60, enc, -5)).toBe(precoDaMargem(60, 20, -5))
    // Lucro antes do IR + encargos chegando a 100%: não há preço.
    expect(precoDaMargem(60, enc, 53)).toBeNull()
  })

  it('lê números digitados à brasileira', () => {
    expect(lerNumero('1.234,56')).toBe(1234.56)
    expect(lerNumero('18')).toBe(18)
    expect(lerNumero('18.5')).toBe(18.5)
    expect(lerNumero('')).toBeNull()
    expect(lerNumero('abc')).toBeNull()
  })
})

function banco(): Banco {
  return {
    parametrizacaoCustos: param({ margemMinima: 10 }),
    configFiscal: { aliquotaIcmsInterna: 18 },
    ncms: [{ id: 'n1', codigo: '68042211', descricao: 'Discos', ativo: true, ...PARAMETROS_NCM_PADRAO, cstIcms: '60', regimePisCofins: 'monofasico' }],
    fornecedores: [{ id: 'f1', nome: 'Indústria Beta' }, { id: 'f2', nome: 'Outro' }],
    produtos: [
      { id: 'p1', sku: '1', nomeVenda: 'Furadeira', ncm: '84672100', precoCusto: 90, precoVenda: 200, ativo: true, fornecedores: [{ fornecedorPessoaId: 'f1' }] },
      { id: 'p2', sku: '2', nomeVenda: 'Disco de corte', ncm: '68042211', precoCusto: 5, ativo: true },
      { id: 'p3', sku: '3', nomeVenda: 'Broca', ncm: '82075011', precoCusto: 12, precoVenda: 30, ativo: true },
      { id: 'p4', sku: '4', nomeVenda: 'Sem nada', ativo: true },
      { id: 'p5', sku: '5', nomeVenda: 'Inativo', ativo: false, precoCusto: 1 },
    ],
    recebimentosCompra: [
      {
        id: 'r-velho',
        numero: 1,
        numeroNota: '100',
        status: 'concluido',
        fornecedorId: 'f1',
        fornecedorNome: 'Indústria Beta',
        entradaEm: '2026-11-01T10:00:00.000Z',
        itens: [{ id: 'i0', produtoId: 'p1', quantidade: 1, fator: 1, valorTotal: 50, custoTotal: 50 }],
      },
      {
        id: 'r-novo',
        numero: 2,
        numeroNota: '4812',
        status: 'conferencia',
        fornecedorId: 'f1',
        fornecedorNome: 'Indústria Beta',
        createdAt: '2026-12-09T10:00:00.000Z',
        itens: [
          // 2 caixas com 5 = 10 unidades de estoque.
          { id: 'i1', produtoId: 'p1', quantidade: 2, fator: 5, valorTotal: 1000, custoTotal: 1017.5, detalheCusto: { desconto: 50, frete: 20, outras: 10, ipi: 47.5, st: 0, icms: 114, pis: 0, cofins: 0, cbsIbs: 0 } },
          { id: 'i2', produtoId: 'p2', quantidade: 100, fator: 1, valorTotal: 600, custoTotal: 700 },
          { id: 'i3', produtoId: null, quantidade: 1, fator: 1, valorTotal: 9, custoTotal: 9 },
        ],
      },
      { id: 'r-cancelado', numero: 3, numeroNota: '9', status: 'cancelado', createdAt: '2026-12-10T10:00:00.000Z', itens: [{ id: 'i9', produtoId: 'p3', quantidade: 1, fator: 1, valorTotal: 999, custoTotal: 999 }] },
    ],
  } as unknown as Banco
}
const adm = { id: 'u1', nome: 'Ana' } as Registro
// 95 + 4,75 + 2 + 1 − 11,4 (ICMS) − 85,6 × 8,8% (só CBS, calculada; o IBS não entra)
const CUSTO_P1 = 91.35 - 7.5328

describe('dados da tela', () => {
  const dados = dadosDaPrecificacao(banco(), true)
  const linha = (id: string) => dados.linhas.find((l) => l.produtoId === id)!

  it('custo aberto pela nota mais recente, por unidade de estoque', () => {
    const l = linha('p1')
    expect(l.origemCusto).toBe('nota')
    expect(l.origemTexto).toMatch(/NF 4812 · Indústria Beta · 09\/12\/2026/)
    // A tela já trabalha com CBS/IBS no lugar de PIS/COFINS, mesmo antes de 2027.
    expect(l.detalhe).toMatchObject({ precoTabela: 100, desconto: 5, ipi: 4.75, frete: 2, outras: 1, creditoIcms: 11.4, creditoPisCofins: 0, creditoCbsIbsCalculado: true })
    expect(l.custo).toBeCloseTo(CUSTO_P1, 3)
    expect(l.encargos.partes.map((x) => x.rotulo)).toEqual(['ICMS da venda', 'CBS (dentro do preço)', 'Custo fixo', 'Comissão'])
    expect(l.custoMedio).toBe(90)
    expect(l.margemAtual).toBe(margemDoPreco(l.custo, l.encargos, 200))
    expect(l.fornecedorIds).toEqual(['f1'])
  })

  it('nota antiga sem detalhe usa o custo total; sem nota usa o cadastro; nota cancelada não conta', () => {
    expect(linha('p2')).toMatchObject({ origemCusto: 'nota-sem-detalhe', custo: 7, detalhe: null, ncmSituacao: 'ICMS já pago por ST · PIS/COFINS monofásico' })
    expect(linha('p3')).toMatchObject({ origemCusto: 'cadastro', custo: 12 })
    expect(linha('p4')).toMatchObject({ origemCusto: 'sem-custo', custo: 0, precoAtual: null, margemAtual: null })
    expect(dados.linhas.some((l) => l.produtoId === 'p5')).toBe(false)
  })

  it('lista as notas para o filtro e a margem mínima', () => {
    expect(dados.notas.map((n) => n.numeroNota)).toEqual(['4812', '100'])
    expect(dados.notas[0].produtoIds).toEqual(['p1', 'p2'])
    expect(dados.fornecedores).toEqual([{ id: 'f1', nome: 'Indústria Beta' }])
    expect(dados).toMatchObject({ margemMinima: 10, parametrizacaoCadastrada: true, podeGravar: true, regra: 'reforma', faltaAliquotaCbs: false })
    const semCbs = banco()
    semCbs.parametrizacaoCustos = param({ aliquotaCbs: null })
    expect(dadosDaPrecificacao(semCbs, true).faltaAliquotaCbs).toBe(true)
  })
})

describe('gravar preços', () => {
  it('grava, guarda o histórico e anota o custo usado', () => {
    const b = banco()
    const r = gravarPrecos(b, { itens: [{ produtoId: 'p1', precoVenda: 219.9 }, { produtoId: 'p3', precoVenda: 30 }, { produtoId: 'p4', precoVenda: 9.999 }] }, adm)
    expect(r).toEqual({ gravados: 2, semMudanca: 1 })
    const produtos = b.produtos as Registro[]
    expect(produtos.find((p) => p.id === 'p1')).toMatchObject({ precoVenda: 219.9 })
    expect(Number(produtos.find((p) => p.id === 'p1')!.custoNaPrecificacao)).toBeCloseTo(CUSTO_P1, 3)
    expect(produtos.find((p) => p.id === 'p4')).toMatchObject({ precoVenda: 10 })
    expect(produtos.find((p) => p.id === 'p3')).toMatchObject({ precoVenda: 30, custoNaPrecificacao: 12 })
    const historico = b.historicoPrecos as Registro[]
    expect(historico).toHaveLength(2)
    expect(historico[0]).toMatchObject({ produtoId: 'p1', precoAnterior: 200, precoNovo: 219.9, usuarioNome: 'Ana' })
    expect(historico[1]).toMatchObject({ produtoId: 'p4', precoAnterior: null, precoNovo: 10, margemPercentual: null })
    // Custo sobe depois do preço gravado: a tela avisa.
    ;(b.recebimentosCompra as Registro[]).push({ id: 'r3', numero: 4, numeroNota: '5000', status: 'concluido', fornecedorNome: 'Outro', entradaEm: '2026-12-11T10:00:00.000Z', itens: [{ id: 'i4', produtoId: 'p3', quantidade: 1, fator: 1, valorTotal: 15, custoTotal: 15 }] })
    expect(dadosDaPrecificacao(b, true).linhas.find((l) => l.produtoId === 'p3')).toMatchObject({ custo: 15, custoNoUltimoPreco: 12, custoMudou: true })
    expect((tratarPrecificacao(b, 'GET', ['precificacao', 'historico', 'p1'], {}, adm, true).corpo as { historico: unknown[] }).historico).toHaveLength(1)
  })

  it('um item inválido recusa a gravação inteira', () => {
    const b = banco()
    expect(() => gravarPrecos(b, { itens: [{ produtoId: 'p1', precoVenda: 250 }, { produtoId: 'p3', precoVenda: 0 }] }, adm)).toThrow(/Preço de venda inválido em Broca/)
    expect(() => gravarPrecos(b, { itens: [{ produtoId: 'p1', precoVenda: 250 }, { produtoId: 'p1', precoVenda: 260 }] }, adm)).toThrow(/duas vezes/)
    expect(() => gravarPrecos(b, { itens: [{ produtoId: 'nao-existe', precoVenda: 1 }] }, adm)).toThrow(ErroPrecificacao)
    expect(() => gravarPrecos(b, { itens: [{ produtoId: 'p1', precoVenda: '250' }] }, adm)).toThrow(/inválido/)
    expect(() => gravarPrecos(b, { itens: [] }, adm)).toThrow(/Nenhum preço/)
    expect((b.produtos as Registro[]).find((p) => p.id === 'p1')!.precoVenda).toBe(200)
    expect(b.historicoPrecos ?? []).toHaveLength(0)
  })

  it('sem a liberação, não grava abaixo da margem mínima (10%)', () => {
    const b = banco()
    // p3 custa 12: a 12,50 a margem fica bem abaixo de 10%.
    expect(() => gravarPrecos(b, { itens: [{ produtoId: 'p3', precoVenda: 12.5 }] }, adm, false)).toThrow(/abaixo da mínima/)
    expect(gravarPrecos(b, { itens: [{ produtoId: 'p3', precoVenda: 40 }] }, adm, false)).toEqual({ gravados: 1, semMudanca: 0 })
    expect(gravarPrecos(b, { itens: [{ produtoId: 'p3', precoVenda: 12.5 }] }, adm, true)).toEqual({ gravados: 1, semMudanca: 0 })
  })
})
