import { describe, expect, it } from 'vitest'
import type { Banco } from '@/lib/servidor/banco-json'
import { ErroVida, listarClientes, listarFornecedores, tratarVida, vidaDoCliente, vidaDoFornecedor } from '@/lib/servidor/vida'

function banco(): Banco {
  return {
    clientes: [
      { id: 'c1', nome: 'Construtora Alfa', cnpj: '11.222.333/0001-44', cidade: 'Goiânia', estado: 'GO', ativo: true },
      { id: 'c2', nome: 'Maria Souza', cpf: '123.456.789-00', ativo: true },
    ],
    fornecedores: [
      { id: 'f1', nome: 'Cimentos Beta', cnpj: '99.888.777/0001-66', ativo: true },
      { id: 'f2', nome: 'Tintas Gama', cnpj: '55.444.333/0001-22', ativo: false },
    ],
    pedidosVenda: [
      {
        id: 'p1',
        numero: '10',
        data: '2026-11-01',
        clienteId: 'c1',
        total: 300,
        status: 'pago',
        prazoEntrega: 'no_ato',
        itens: [
          { produtoId: 'x', codigo: 'A1', descricao: 'Cimento', quantidade: 10, precoUnitario: 20, total: 200 },
          { produtoId: 'y', codigo: 'B2', descricao: 'Areia', quantidade: 2, precoUnitario: 50, total: 100 },
        ],
      },
      // Sem clienteId: entra pelo documento.
      { id: 'p2', numero: '11', data: '2026-11-20', clienteDocumento: '11222333000144', total: 100, status: 'pago', itens: [{ produtoId: 'x', codigo: 'A1', descricao: 'Cimento', quantidade: 5, precoUnitario: 20, total: 100 }] },
      // Cancelado: aparece na lista de pedidos, mas não conta como compra.
      { id: 'p3', numero: '12', data: '2026-11-25', clienteId: 'c1', total: 999, status: 'cancelado', itens: [] },
      { id: 'p4', numero: '13', data: '2026-11-26', clienteId: 'c2', total: 50, status: 'pago', itens: [] },
      // Pedido antigo, só com o nome: entra pelo nome igual.
      { id: 'p5', numero: '14', data: '2026-09-01', clienteNome: 'maria souza', total: 25, itens: [] },
    ],
    orcamentos: [{ id: 'o1', numero: '7', data: '2026-10-30', status: 'convertido', cnpj: '11.222.333/0001-44', total: 300, itens: [] }],
    contasAReceber: [
      { id: 'r1', pessoaId: 'c1', numeroDocumento: 'PV-10', vencimento: '2020-01-10', status: 'aberto', valorTotal: 300, saldoDevedor: 300 },
      // Venda no cartão: a conta está em nome da adquirente e entra pelo pedido.
      { id: 'r2', pessoaId: 'stone', origem: 'pedido_venda', origemId: 'p2', numeroDocumento: 'PV-11', vencimento: '2999-01-10', status: 'aberto', valorTotal: 100, saldoDevedor: 100 },
      { id: 'r3', pessoaId: 'c2', numeroDocumento: 'PV-13', vencimento: '2999-01-10', status: 'aberto', valorTotal: 50, saldoDevedor: 50 },
    ],
    contasAPagar: [
      { id: 'a1', pessoaId: 'f1', numeroDocumento: 'NF-1', vencimento: '2999-01-10', status: 'aberto', valorTotal: 1000, saldoDevedor: 1000 },
      // Quitada sem o valor pago registrado: conta pelo total.
      { id: 'a2', pessoaId: 'f1', numeroDocumento: 'NF-0', vencimento: '2026-01-10', status: 'pago', valorTotal: 400, saldoDevedor: 0 },
      // Sem vencimento: fica em aberto, não vencida.
      { id: 'a3', pessoaId: 'f2', numeroDocumento: 'NF-9', status: 'aberto', valorTotal: 70, saldoDevedor: 70 },
    ],
    notasFiscais: [{ id: 'n1', numero: '500', tipo: 'saida', pedidoId: 'p1', dataEmissao: '2026-11-01', status: 'autorizada', totais: { valorNota: 300 } }],
    devolucoesVenda: [
      { id: 'd1', numero: '1', data: '2026-11-05', status: 'recebida', pedidoId: 'p1', pedidoNumero: '10', clienteId: 'c1', total: 40 },
      // Só pedida: aparece na lista, mas ainda não conta como devolvido.
      { id: 'd2', numero: '2', data: '2026-11-06', status: 'solicitada', pedidoId: 'p2', pedidoNumero: '11', total: 15 },
    ],
    pedidosCompra: [
      {
        id: 'pc1',
        numero: '1',
        fornecedorPessoaId: 'f1',
        status: 'recebido',
        totalLiquido: 1000,
        createdAt: '2026-10-01T10:00:00Z',
        itens: [{ produtoId: 'x', produtoNome: 'Cimento', produtoSku: 'A1', quantidade: 100, precoUnitario: 10, total: 1000 }],
      },
      { id: 'pc2', numero: '2', fornecedorPessoaId: 'f1', status: 'rascunho', totalLiquido: 5000, createdAt: '2026-11-01T10:00:00Z', itens: [] },
    ],
    recebimentosCompra: [
      {
        id: 'e1',
        fornecedorCnpj: '99888777000166',
        numeroNota: '321',
        emitidaEm: '2026-10-05',
        valorTotal: 1000,
        status: 'concluido',
        createdAt: '2026-10-06T10:00:00Z',
        itens: [{ descricao: 'CIMENTO CP II', codigoFornecedor: 'Z9', quantidade: 100, valorUnitario: 10, valorTotal: 1000 }],
      },
    ],
  } as unknown as Banco
}

const secao = (vida: ReturnType<typeof vidaDoCliente>, id: string) => vida.secoes.find((s) => s.id === id)!
const indicador = (vida: ReturnType<typeof vidaDoCliente>, rotulo: string) => vida.indicadores.find((i) => i.rotulo === rotulo)!

describe('vida do cliente', () => {
  it('lista os clientes com o total comprado, do maior para o menor, e busca por nome ou documento', () => {
    const todos = listarClientes(banco(), '')
    expect(todos.map((c) => [c.id, c.total, c.movimentos, c.ultimaData])).toEqual([
      ['c1', 400, 2, '2026-11-20'],
      ['c2', 75, 2, '2026-11-26'],
    ])
    expect(listarClientes(banco(), 'maria').map((c) => c.id)).toEqual(['c2'])
    expect(listarClientes(banco(), '11.222.333').map((c) => c.id)).toEqual(['c1'])
  })

  it('busca do cliente igual à do orçamento: trechos, nome fantasia, código exato e documento', () => {
    const b = banco()
    b.clientes = [
      { id: 'c1', codigo: 1, nome: 'Construtora Alfa', nomeFantasia: 'Alfa Obras', cnpj: '11.222.333/0001-44', ativo: true },
      { id: 'c2', codigo: 2, nome: 'Jose da Silva Junior', cpf: '123.456.789-00', ativo: true },
      { id: 'c3', codigo: 12, nome: 'Comercial 2 Irmãos', cnpj: '22.333.444/0001-55', ativo: true },
    ]
    // Trechos em qualquer ordem, sem acento; o nome fantasia também vale.
    expect(listarClientes(b, 'jos jun').map((c) => c.id)).toEqual(['c2'])
    expect(listarClientes(b, 'jun jose').map((c) => c.id)).toEqual(['c2'])
    expect(listarClientes(b, 'obras').map((c) => [c.id, c.nomeFantasia])).toEqual([['c1', 'Alfa Obras']])
    // Só número: o código exato vem primeiro, depois quem tem o número no nome.
    expect(listarClientes(b, '2').map((c) => [c.id, c.codigo, c.motivo])).toEqual([
      ['c2', 2, 'codigo'],
      ['c3', 12, 'nome'],
    ])
    expect(listarClientes(b, '333444').map((c) => [c.id, c.motivo])).toEqual([['c3', 'documento']])
    // A linha continua com o total comprado.
    expect(listarClientes(b, 'alfa')[0]).toMatchObject({ id: 'c1', total: 400, movimentos: 2 })
  })

  it('junta os pedidos pelo cadastro e pelo documento; cancelado aparece mas não soma', () => {
    const vida = vidaDoCliente(banco(), 'c1')
    expect(secao(vida, 'pedidos').linhas.map((l) => l.id)).toEqual(['p3', 'p2', 'p1'])
    expect(indicador(vida, 'Total comprado').valor).toBe(400)
    expect(indicador(vida, 'Ticket médio').valor).toBe(200)
    expect(indicador(vida, 'Última compra').valor).toBe('2026-11-20')
    expect(secao(vida, 'pedidos').linhas.find((l) => l.id === 'p1')?.itens?.linhas).toHaveLength(2)
  })

  it('agrupa os itens comprados por produto', () => {
    const produtos = secao(vidaDoCliente(banco(), 'c1'), 'produtos').linhas
    expect(produtos.map((l) => [l.valores.codigo, l.valores.quantidade, l.valores.total, l.valores.pedidos])).toEqual([
      ['A1', 15, 300, 2],
      ['B2', 2, 100, 1],
    ])
  })

  it('financeiro traz as contas do cliente e as do cartão (pelo pedido), com aberto e vencido', () => {
    const vida = vidaDoCliente(banco(), 'c1')
    expect(secao(vida, 'financeiro').linhas.map((l) => [l.id, l.valores.situacao])).toEqual([
      ['r2', 'Em aberto'],
      ['r1', 'Vencida'],
    ])
    expect(indicador(vida, 'Em aberto').valor).toBe(400)
    expect(indicador(vida, 'Vencido').valor).toBe(300)
  })

  it('traz orçamentos, notas e devoluções do cliente', () => {
    const vida = vidaDoCliente(banco(), 'c1')
    expect(secao(vida, 'orcamentos').linhas).toHaveLength(1)
    expect(secao(vida, 'notas').linhas).toHaveLength(1)
    expect(secao(vida, 'devolucoes').linhas.map((l) => l.id)).toEqual(['d2', 'd1'])
    expect(indicador(vida, 'Devolvido').valor).toBe(40)
  })

  it('crédito usado em parte continua aparecendo como crédito em aberto (item 89)', () => {
    const b = banco()
    ;(b.contasAPagar as unknown as Record<string, unknown>[]).push({ id: 'cc', creditoCliente: true, pessoaId: 'c1', status: 'parcial', valorTotal: 100, saldoDevedor: 60 })
    expect(indicador(vidaDoCliente(b, 'c1'), 'Devolvido').detalhe).toMatch(/60,00/)
  })

  it('não mistura dados de outro cliente', () => {
    const vida = vidaDoCliente(banco(), 'c2')
    expect(secao(vida, 'pedidos').linhas.map((l) => l.id)).toEqual(['p4', 'p5'])
    expect(secao(vida, 'financeiro').linhas.map((l) => l.id)).toEqual(['r3'])
    expect(secao(vida, 'notas').linhas).toHaveLength(0)
  })
})

describe('vida do fornecedor', () => {
  it('lista os fornecedores; rascunho não soma', () => {
    expect(listarFornecedores(banco(), '').map((f) => [f.id, f.total, f.movimentos])).toEqual([
      ['f1', 1000, 2],
      ['f2', 0, 0],
    ])
  })

  it('traz pedidos de compra, entradas (pelo CNPJ), itens e financeiro', () => {
    const vida = vidaDoFornecedor(banco(), 'f1')
    expect(secao(vida, 'pedidos').linhas.map((l) => l.id)).toEqual(['pc2', 'pc1'])
    expect(secao(vida, 'entradas').linhas.map((l) => l.id)).toEqual(['e1'])
    expect(secao(vida, 'entradas').linhas[0].itens?.linhas).toHaveLength(1)
    expect(secao(vida, 'produtos').linhas.map((l) => [l.valores.codigo, l.valores.quantidade, l.valores.ultimoPreco])).toEqual([['A1', 100, 10]])
    expect(indicador(vida, 'Total em pedidos').valor).toBe(1000)
    expect(indicador(vida, 'Notas de entrada').valor).toBe(1000)
    expect(indicador(vida, 'A pagar').valor).toBe(1000)
    expect(indicador(vida, 'Vencido').valor).toBe(0)
    expect(indicador(vida, 'Já pago').valor).toBe(400)
  })

  it('entrada cancelada não soma nas notas do fornecedor (item 90)', () => {
    const b = banco()
    ;(b.recebimentosCompra as unknown as Record<string, unknown>[]).push({ id: 'e2', fornecedorCnpj: '99888777000166', numeroNota: '322', valorTotal: 500, status: 'cancelado', itens: [] })
    expect(indicador(vidaDoFornecedor(b, 'f1'), 'Notas de entrada').valor).toBe(1000)
  })

  it('fornecedor inativo sem compras abre vazio; conta sem vencimento não conta como vencida', () => {
    const vida = vidaDoFornecedor(banco(), 'f2')
    expect(vida.pessoa.ativo).toBe(false)
    expect(vida.secoes.filter((s) => s.id !== 'financeiro').every((s) => s.linhas.length === 0)).toBe(true)
    expect(secao(vida, 'financeiro').linhas.map((l) => l.valores.situacao)).toEqual(['Em aberto'])
    expect(indicador(vida, 'Vencido').valor).toBe(0)
  })
})

describe('rotas da vida', () => {
  it('é só leitura e responde 404 para quem não existe', () => {
    expect(() => tratarVida(banco(), 'POST', ['vida-cliente'], new URLSearchParams())).toThrow(ErroVida)
    try {
      tratarVida(banco(), 'GET', ['vida-cliente', 'nao-existe'], new URLSearchParams())
      throw new Error('devia falhar')
    } catch (falha) {
      expect(falha).toBeInstanceOf(ErroVida)
      expect((falha as ErroVida).status).toBe(404)
    }
    const lista = tratarVida(banco(), 'GET', ['vida-fornecedor'], new URLSearchParams('busca=tintas')).corpo as { pessoas: { id: string }[] }
    expect(lista.pessoas.map((p) => p.id)).toEqual(['f2'])
  })
})
