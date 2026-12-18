import { describe, expect, it } from 'vitest'
import type { Banco, Registro } from '@/lib/servidor/banco-json'
import { detalheDoPedidoVenda, pedidoSemCusto } from './pedido-venda-detalhe'

const pedidoBase = (extra: Record<string, unknown> = {}): Registro =>
  ({
    id: 'p1',
    numero: '1482',
    data: '2026-12-12',
    createdAt: '2026-12-12T09:02:00.000Z',
    clienteId: 'c1',
    clienteNome: 'Mercado Bom Preço',
    vendedorId: 'f1',
    orcamentoId: 'o1',
    orcamentoNumero: '2210',
    condicaoPagamentoNome: 'À vista',
    formasPagamento: ['pix', 'dinheiro'],
    prazoEntrega: 'entregar',
    valorFrete: 45,
    total: 345,
    totalSt: 0,
    observacoes: 'Entregar pela manhã',
    itens: [
      { id: 'i1', produtoId: 'pa', precoCusto: 77.77, codigo: '000001', descricao: 'Furadeira', marca: 'Bosch', quantidade: 2, unidade: 'UN', precoUnitario: 100, precoTabela: 110, percentualDesconto: 0, valorSt: 0, total: 200 },
      { id: 'i2', produtoId: 'pb', precoCusto: 33.33, codigo: '000002', descricao: 'Rolo', marca: '', quantidade: 4, unidade: 'UN', precoUnitario: 25, percentualDesconto: 0, valorSt: 0, total: 100 },
    ],
    ...extra,
  }) as unknown as Registro

const banco = (pedido: Registro, extra: Record<string, unknown> = {}) =>
  ({
    pedidosVenda: [pedido],
    clientes: [{ id: 'c1', nome: 'Mercado Bom Preço', cnpj: '12.345.678/0001-90', celular: '(31) 99999-0000', cidade: 'Betim', estado: 'MG', limiteCredito: 9999 }],
    funcionarios: [{ id: 'f1', nome: 'Carla Mendes', salario: 5000, percentualComissao: 3 }],
    orcamentos: [{ id: 'o1', numero: '2210', descontoLiberado: { pessoaId: 'f9', nome: 'Marcos', percentual: 5, em: '2026-12-12T09:00:00.000Z' } }],
    notasFiscais: [],
    missoesSeparacao: [],
    requisicoes: [],
    devolucoesVenda: [],
    ...extra,
  }) as unknown as Banco

describe('detalhe do pedido de venda', () => {
  it('não devolve custo, margem, comissão nem limite de crédito', () => {
    const p = pedidoBase()
    const texto = JSON.stringify(detalheDoPedidoVenda(banco(p), p))
    expect(texto).not.toMatch(/precoCusto|77\.77|33\.33|precoTabela|comissao|salario|limiteCredito/i)
  })

  it('pedido aguardando pagamento: nada feito, pagamento é a etapa atual', () => {
    const p = pedidoBase({ status: 'aguardando_pagamento' })
    const d = detalheDoPedidoVenda(banco(p), p)
    expect(d).toMatchObject({ etapa: 'aguardando_pagamento', modalidadeRotulo: 'Entrega', vendedor: 'Carla Mendes', material: 'Reservado no estoque, aguardando o pagamento' })
    expect(d.pagamento.pago).toBe(false)
    expect(d.andamento.map((e) => e.situacao)).toEqual(['atual', 'pendente', 'pendente', 'pendente', 'pendente'])
    expect(d.cliente).toMatchObject({ documento: '12.345.678/0001-90', telefone: '(31) 99999-0000', cidade: 'Betim/MG' })
    expect(d.desconto).toEqual({ liberadoPor: 'Marcos', percentual: 5 })
    expect(d.totais).toEqual({ produtos: 300, frete: 45, st: 0, total: 345 })
  })

  it('pedido que saiu para entrega: pagamento, nota, separação e saída feitos; falta entregar', () => {
    const p = pedidoBase({
      status: 'saiu_para_entrega',
      pagamento: { forma: 'pix+dinheiro', partes: [{ forma: 'pix', valor: 300 }, { forma: 'dinheiro', valor: 45 }], valorRecebido: 345, troco: 0, origem: 'caixa', recebidoEm: '2026-12-12T09:14:00.000Z', recebidoPor: 'Rafael Lima' },
      notaFiscal: { id: 'n1', numero: 5531 },
      separacao: { missaoNumero: 7, volumes: 3, areaExpedicao: 'Doca 2', caixa: null, concluidaEm: '2026-12-12T10:02:00.000Z', por: 'Ana Souza' },
      saidaEstoque: { em: '2026-12-12T13:40:00.000Z', por: 'Pedro Alves' },
      entrega: { entregadorNome: 'João Pereira', saiuEm: '2026-12-12T13:40:00.000Z' },
    })
    const b = banco(p, {
      notasFiscais: [{ id: 'n1', numero: 5531, serie: '1', status: 'gerada', createdAt: '2026-12-12T09:15:00.000Z', geradaPor: 'Rafael Lima', totais: { valorNota: 345 }, sefaz: { ambiente: 'homologacao', status: 'autorizada', mensagem: '', chave: '3126', atualizadaEm: '2026-12-12T09:16:00.000Z' } }],
      missoesSeparacao: [
        { id: 'm1', numero: 7, status: 'concluida', pedidoVendaId: 'p1', requisicaoIds: ['r1', 'r2', 'r9'], responsavelNome: 'Ana Souza', aceitaEm: '2026-12-12T09:31:00.000Z', concluidaEm: '2026-12-12T10:02:00.000Z', pausas: [],
          conferencia: { conferenteNome: 'Pedro Alves', finalizadaEm: '2026-12-12T10:10:00.000Z' },
          faltas: [{ requisicaoId: 'r2', produtoNome: 'Rolo', pedida: 4, separada: 3, motivo: 'Não achei' }, { requisicaoId: 'r9', produtoNome: 'De outro pedido', pedida: 1, separada: 0, motivo: 'x' }] },
        { id: 'm0', numero: 6, status: 'cancelada', pedidoVendaId: 'p1', requisicaoIds: [], pausas: [] },
      ],
      requisicoes: [
        { id: 'r1', tipoOperacao: 'separacao', status: 'concluida', pedidoVendaId: 'p1', produtoId: 'pa', quantidade: 2, qtdExecutada: 2 },
        { id: 'r2', tipoOperacao: 'separacao', status: 'falta', pedidoVendaId: 'p1', produtoId: 'pb', quantidade: 4, qtdExecutada: 3 },
        { id: 'r9', tipoOperacao: 'separacao', status: 'concluida', pedidoVendaId: 'outro', produtoId: 'pb', quantidade: 1, qtdExecutada: 1 },
      ],
      devolucoesVenda: [
        { id: 'd1', numero: '12', data: '2026-12-13', status: 'solicitada', pedidoId: 'p1', itens: [{ itemId: 'i2', quantidade: 1 }], total: 25, motivo: 'Veio a mais' },
        { id: 'd2', numero: '13', data: '2026-12-13', status: 'cancelada', pedidoId: 'p1', itens: [{ itemId: 'i2', quantidade: 2 }], total: 50, motivo: '' },
      ],
    })
    const d = detalheDoPedidoVenda(b, p)
    expect(d.andamento.map((e) => e.situacao)).toEqual(['feita', 'feita', 'feita', 'feita', 'atual'])
    expect(d.pagamento).toMatchObject({ pago: true, forma: 'Pix + Dinheiro', onde: 'no caixa', recebidoPor: 'Rafael Lima' })
    expect(d.nota).toMatchObject({ numero: 5531, situacao: 'Autorizada', valor: 345, chave: '3126' })
    expect(d.nota?.ambiente).toMatch(/Homologação/)
    expect(d.separacao.missoes).toHaveLength(1)
    expect(d.separacao.missoes[0]).toMatchObject({ numero: 7, responsavel: 'Ana Souza', volumes: 3, area: 'Doca 2', conferidoPor: 'Pedro Alves' })
    expect(d.separacao.missoes[0].faltas).toEqual([{ produto: 'Rolo', pedida: 4, separada: 3, motivo: 'Não achei' }])
    expect(d.itens.map((i) => [i.separado, i.devolvido])).toEqual([[2, 0], [3, 1]])
    expect(d.entrega).toMatchObject({ entregador: 'João Pereira', saidaPor: 'Pedro Alves', entregueEm: null })
    expect(d.devolucoes).toHaveLength(2)
    expect(d.historico[0].texto).toMatch(/Devolução nº/)
    expect(d.historico.some((h) => /Saiu para entrega com João Pereira/.test(h.texto))).toBe(true)
    expect(d.historico[d.historico.length - 1].texto).toMatch(/Pedido gerado pela venda de Carla Mendes, a partir do orçamento nº 2210/)
  })

  it('venda no ato já entregue no balcão: tudo feito, rótulos de retirada', () => {
    const p = pedidoBase({ prazoEntrega: 'no_ato', valorFrete: 0, total: 300, status: 'entregue', pagamento: { forma: 'dinheiro', valorRecebido: 300, troco: 0, origem: 'vendedor', recebidoEm: '2026-12-12T09:14:00.000Z', recebidoPor: 'Carla Mendes' }, saidaEstoque: { em: '2026-12-12T09:20:00.000Z', por: 'Carla Mendes' } })
    const d = detalheDoPedidoVenda(banco(p), p)
    expect(d.material).toBe('Retirado pelo cliente')
    expect(d.pagamento.onde).toBe('com o vendedor')
    expect(d.andamento[4]).toMatchObject({ rotulo: 'Retirado pelo cliente', situacao: 'feita' })
    expect(d.andamento[1]).toMatchObject({ situacao: 'atual', detalhe: 'Ainda não emitida' })
  })

  it('pedido cancelado: nenhuma etapa fica como atual', () => {
    const p = pedidoBase({ status: 'cancelado', cancelamento: { em: '2026-12-12T11:00:00.000Z', por: 'Sistema', motivo: 'Não pagou' } })
    const d = detalheDoPedidoVenda(banco(p), p)
    expect(d.andamento.some((e) => e.situacao === 'atual')).toBe(false)
    expect(d.cancelamento).toEqual({ em: '2026-12-12T11:00:00.000Z', por: 'Sistema', motivo: 'Não pagou' })
  })
})

describe('pedido de venda como sai para a tela', () => {
  it('tira o custo dos itens sem mexer no pedido gravado nem nos outros campos', () => {
    const p = pedidoBase()
    const limpo = pedidoSemCusto(p)
    expect(JSON.stringify(limpo)).not.toMatch(/precoCusto/)
    expect((limpo.itens as { id: string; precoUnitario: number }[])[0]).toMatchObject({ id: 'i1', precoUnitario: 100, descricao: 'Furadeira' })
    expect(limpo.total).toBe(345)
    expect((p.itens as { precoCusto: number }[])[0].precoCusto).toBe(77.77)
  })
  it('pedido sem itens passa direto', () => {
    const p = { id: 'x', numero: '1' } as unknown as Registro
    expect(pedidoSemCusto(p)).toBe(p)
  })
})
