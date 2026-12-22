/** Caixa x unidade na compra: nota de entrada, pedido de compra e sugestão falam a mesma medida. */
import { describe, expect, it } from 'vitest'
import type { Banco, Registro } from '@/lib/servidor/banco-json'
import { conversaoDaNota, fatorDaLinha, normalizarUnidade } from '@/lib/embalagem-compra'
import { FILTROS_PADRAO } from '@/lib/sugestao-compras'
import { completarPedidoCompra, conferirAprovacaoPedido } from './compras-gestao'
import { achadosDaNegociacao, concluirConferencia, definirVencimentos, desligarItem, faltaVencimento, gravarContagem, importarNota, liberar, ligarItem, type ItemRecebimento } from './recebimento-compras'
import { calcularSugestao, tratarSugestaoCompras, ultimoPrecoDoFornecedor } from './sugestao-compras'

const usuario = { id: 'u1', nome: 'Ana' } as Registro
const CNPJ = '12345678000195'
let sequencia = 0

/** Nota com um item só. */
function xml(item: { cProd?: string; ean?: string; unidade?: string; quantidade?: number; preco?: number } = {}) {
  const { cProd = 'F-1', ean = 'SEM GTIN', unidade = 'CX', quantidade = 1, preco = 120 } = item
  const chave = `3526121234567800019555001000001234100${String(++sequencia).padStart(7, '0')}`
  return `<nfeProc><NFe><infNFe Id="NFe${chave}" versao="4.00"><ide><nNF>${sequencia}</nNF><serie>1</serie><dhEmi>2026-12-01T10:00:00-03:00</dhEmi></ide>
<emit><CNPJ>${CNPJ}</CNPJ><xNome>Fornecedor Teste</xNome></emit>
<det nItem="1"><prod><cProd>${cProd}</cProd><cEAN>${ean}</cEAN><xProd>TORNEIRA</xProd><uCom>${unidade}</uCom><qCom>${quantidade}</qCom><vUnCom>${preco}</vUnCom><vProd>${quantidade * preco}</vProd></prod></det>
<total><ICMSTot><vNF>${quantidade * preco}</vNF></ICMSTot></total></infNFe></NFe></nfeProc>`
}

function banco(produto: Record<string, unknown> = {}, extra: Record<string, unknown> = {}): Banco {
  return {
    produtos: [
      {
        id: 'p1',
        sku: '000123',
        nomeVenda: 'Torneira',
        unidade: 'UN',
        codigoBarras: '7891000000011',
        estoque: 0,
        precoCusto: 9,
        fornecedores: [{ fornecedorPessoaId: 'f1', codigoFornecedor: null, unidadeEntrada: 'CX', multiplicadorEntrada: 12, multiploEntrada: 1 }],
        ...produto,
      },
      { id: 'p2', sku: '000999', nomeVenda: 'Registro', unidade: 'UN', estoque: 0 },
    ],
    fornecedores: [{ id: 'f1', nomeFantasia: 'Fornecedor', cnpj: CNPJ }],
    enderecosWms: [],
    estruturaWms: [],
    saldosEndereco: [],
    requisicoes: [],
    movimentosEstoque: [],
    movimentosEndereco: [],
    pedidosVenda: [],
    devolucoesVenda: [],
    ...extra,
  } as unknown as Banco
}

const pedido = (extra: Record<string, unknown> = {}, linha: Record<string, unknown> = {}) => ({
  id: 'pc1',
  numero: 7,
  fornecedorPessoaId: 'f1',
  status: 'aprovado',
  aprovadoEm: '2026-11-20T10:00:00.000Z',
  itens: [{ id: 'l1', produtoId: 'p1', quantidade: 10, unidade: 'CX', precoUnitario: 120, itensPorEmbalagem: 12, ...linha }],
  ...extra,
})
const item = (r: Registro) => (r.itens as ItemRecebimento[])[0]
const linhaDo = (b: Banco) => ((b.pedidosCompra as Registro[])[0].itens as Registro[])[0]

function receber(b: Banco, unidades: number, dados: Parameters<typeof xml>[0] = {}) {
  const r = importarNota(b, xml({ ean: '7891000000011', ...dados }), usuario)
  if (faltaVencimento(b, r)) definirVencimentos(b, r, { parcelas: [{ indice: 0, vencimento: '2027-01-31' }] }, usuario)
  liberar(r, usuario)
  gravarContagem(r, { itens: [{ itemId: item(r).id, quantidade: String(unidades) }] }, usuario)
  concluirConferencia(b, r, usuario)
  return r
}

describe('unidades', () => {
  it('escritas diferentes da mesma unidade não pedem conversão', () => {
    expect(['und', 'UNID', 'PÇ', 'peça'].map(normalizarUnidade)).toEqual(['UN', 'UN', 'UN', 'UN'])
    expect(conversaoDaNota({ unidade: 'UN' }, 'f1', 'PC')).toEqual({ fator: 1, confirmar: false })
    expect(conversaoDaNota({ unidade: 'UN' }, 'f1', 'CX')).toEqual({ fator: 1, confirmar: true })
  })

  it('pedido antigo sem o fator usa o cadastro; o gerado pela sugestão estava em unidades', () => {
    const produto = banco().produtos as unknown as Registro[]
    expect(fatorDaLinha({ unidade: 'CX' }, produto[0], 'f1')).toBe(12)
    expect(fatorDaLinha({ unidade: 'UN' }, produto[0], 'f1', 'Gerado pela sugestão de compras')).toBe(1)
    expect(fatorDaLinha({ unidade: 'CX', itensPorEmbalagem: 10 }, produto[0], 'f1')).toBe(10)
  })
})

describe('nota de entrada: conversão ao ligar (item 9)', () => {
  it('liga pelo código de barras já com a caixa do cadastro', () => {
    const b = banco()
    const r = importarNota(b, xml({ ean: '7891000000011' }), usuario)
    expect([item(r).produtoId, item(r).fator, item(r).conversaoPendente]).toEqual(['p1', 12, false])
  })

  it('sem a caixa no cadastro, a nota não anda até alguém dizer quantas unidades há na caixa', () => {
    const b = banco({ fornecedores: [] })
    const r = importarNota(b, xml({ ean: '7891000000011', quantidade: 10 }), usuario)
    expect([item(r).produtoId, item(r).conversaoPendente]).toEqual(['p1', true])
    expect(() => liberar(r, usuario)).toThrow(/quantos UN há em 1 CX/)
    expect(() => ligarItem(b, r, item(r).id, { produtoId: 'p1' }, usuario)).toThrow(/quantos UN há em 1 CX/)
    ligarItem(b, r, item(r).id, { produtoId: 'p1', fator: 12 }, usuario)
    liberar(r, usuario)
    expect(item(r).fator).toBe(12)
  })

  it('ligar de novo sem informar a conversão não apaga a que foi lembrada', () => {
    const b = banco({ fornecedores: [] })
    const r = importarNota(b, xml(), usuario)
    ligarItem(b, r, item(r).id, { produtoId: 'p1', fator: 12 }, usuario)
    ligarItem(b, r, item(r).id, { produtoId: 'p1' }, usuario)
    expect(item(r).fator).toBe(12)
    expect(item(importarNota(b, xml(), usuario))).toMatchObject({ produtoId: 'p1', fator: 12, conversaoPendente: false })
  })

  it('o fator 1 gravado pela tela antiga, sem perguntar, não é aceito calado', () => {
    const vinculosFornecedor = [{ id: 'v1', fornecedorCnpj: CNPJ, codigoFornecedor: 'F-1', produtoId: 'p1', fator: 1 }]
    expect(item(importarNota(banco({}, { vinculosFornecedor }), xml(), usuario))).toMatchObject({ fator: 12, conversaoPendente: false })
    expect(item(importarNota(banco({ fornecedores: [] }, { vinculosFornecedor }), xml(), usuario))).toMatchObject({ fator: 1, conversaoPendente: true })
  })
})

describe('nota de entrada: produto errado (item 11)', () => {
  it('código do fornecedor igual ao SKU da loja só sugere, não liga', () => {
    const b = banco()
    const r = importarNota(b, xml({ cProd: '000999', unidade: 'UN' }), usuario)
    expect([item(r).produtoId, item(r).sugestaoProdutoId]).toEqual([null, 'p2'])
    expect(() => liberar(r, usuario)).toThrow(/Falta ligar 1 item/)
  })

  it('código do fornecedor no cadastro do produto continua ligando sozinho', () => {
    const b = banco({ fornecedores: [{ fornecedorPessoaId: 'f1', codigoFornecedor: 'f-1', unidadeEntrada: 'CX', multiplicadorEntrada: 6 }] })
    expect(item(importarNota(b, xml(), usuario))).toMatchObject({ produtoId: 'p1', fator: 6 })
  })

  it('desvincular solta o item e esquece a ligação, para a próxima nota não errar de novo', () => {
    const b = banco()
    const r = importarNota(b, xml({ unidade: 'UN' }), usuario)
    ligarItem(b, r, item(r).id, { produtoId: 'p2' }, usuario)
    expect((b.vinculosFornecedor as Registro[]).length).toBe(1)
    desligarItem(b, r, item(r).id, usuario)
    expect([item(r).produtoId, (b.vinculosFornecedor as Registro[]).length]).toEqual([null, 0])
    expect(item(importarNota(b, xml({ unidade: 'UN' }), usuario)).produtoId).toBeNull()
  })
})

describe('pedido de compra em caixas (item 10)', () => {
  it('chegou 1 de 10 caixas: o pedido fica parcial e a caixa conta como 1', () => {
    const b = banco({}, { pedidosCompra: [pedido()] })
    receber(b, 12)
    expect([(b.pedidosCompra as Registro[])[0].status, linhaDo(b).qtdRecebida]).toEqual(['parcial', 1])
    receber(b, 108, { quantidade: 9 })
    expect([(b.pedidosCompra as Registro[])[0].status, linhaDo(b).qtdRecebida]).toEqual(['recebido', 10])
  })

  it('caixa quebrada em três entregas fecha a conta sem sobra de arredondamento', () => {
    const b = banco({}, { pedidosCompra: [pedido({}, { quantidade: 1 })] })
    for (let i = 0; i < 3; i++) receber(b, 4, { unidade: 'UN', quantidade: 4, preco: 10 })
    expect((b.pedidosCompra as Registro[])[0].status).toBe('recebido')
  })

  it('compara o preço por unidade: caixa a R$ 120 no pedido e na nota não gera aviso', () => {
    const b = banco({}, { pedidosCompra: [pedido()] })
    const r = importarNota(b, xml({ ean: '7891000000011' }), usuario)
    expect(achadosDaNegociacao(b, r)).toEqual([])
    const caro = importarNota(b, xml({ ean: '7891000000011', preco: 132 }), usuario)
    expect(achadosDaNegociacao(b, caro)).toMatchObject([{ valorNf: 11, valorPedido: 10 }])
  })

  it('o fator fica guardado no pedido e não muda com o cadastro', () => {
    const b = banco()
    const p = pedido({}, { itensPorEmbalagem: undefined }) as unknown as Registro
    completarPedidoCompra(b, p)
    const linha = (p.itens as Registro[])[0]
    expect(linha.itensPorEmbalagem).toBe(12)
    ;((b.produtos as Registro[])[0].fornecedores as Registro[])[0].multiplicadorEntrada = 24
    completarPedidoCompra(b, p)
    expect(linha.itensPorEmbalagem).toBe(12)
  })
})

describe('sugestão de compras em unidades (item 10)', () => {
  const vendas = { pedidosVenda: [{ id: 'v1', data: '2026-11-10', status: 'concluido', itens: [{ produtoId: 'p1', quantidade: 100, total: 2000 }] }] }
  const calcular = (b: Banco) => calcularSugestao(b, { ...FILTROS_PADRAO, somenteComSugestao: false, somenteComVendas: false }, new Date(2026, 11, 15)).itens.find((i) => i.produtoId === 'p1')!

  it('conta 10 caixas a receber como 120 unidades, preço por unidade e arredonda por caixa', () => {
    const b = banco({}, { ...vendas, pedidosCompra: [pedido()] })
    expect(calcular(b)).toMatchObject({ aReceber: 120, custo: 10, multiploCompra: 12 })
    expect(ultimoPrecoDoFornecedor(b, 'f1', 'p1')).toBe(10)
  })

  it('gera o pedido em caixas com o preço da caixa; quantidade quebrada sai em unidades', () => {
    const b = banco({}, { pedidosCompra: [pedido({ status: 'recebido' })] })
    const gerar = (quantidade: number) => {
      tratarSugestaoCompras(b, 'POST', ['sugestao-compras', 'pedido'], { fornecedorId: 'f1', itens: [{ produtoId: 'p1', quantidade }] }, usuario)
      return (b.pedidosCompra as Registro[]).at(-1)!
    }
    const inteiro = gerar(24)
    expect((inteiro.itens as Registro[])[0]).toMatchObject({ quantidade: '2', unidade: 'CX', precoUnitario: '120', itensPorEmbalagem: 12 })
    expect(inteiro.totalPedido).toBe(240)
    expect((gerar(5).itens as Registro[])[0]).toMatchObject({ quantidade: '5', unidade: 'UN', precoUnitario: '10', itensPorEmbalagem: 1 })
  })
})

describe('alçada de aprovação (item 43)', () => {
  it('o crédito do fornecedor não esconde o tamanho da compra', () => {
    const b = banco({}, { configCompras: { alcadaAprovacao: 1000 } })
    const p = pedido({ creditoFornecedorId: 'c1', creditoAplicado: 300 }) as unknown as Registro
    completarPedidoCompra(b, p)
    expect(p.totalLiquido).toBe(900)
    expect(conferirAprovacaoPedido(b, p, false)).toMatchObject({ status: 403 })
    expect(conferirAprovacaoPedido(b, p, true).erro).toBeUndefined()
  })
})
