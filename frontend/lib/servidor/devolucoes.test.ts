import { describe, expect, it } from 'vitest'
import type { Banco, Registro } from '@/lib/servidor/banco-json'
import { destinoDaMercadoriaDevolvida, reencaminharGuardaDaDevolucao, tratarDevolucoes } from './devolucoes'
import { ajustarSeparacaoAposDevolucao, tratarRequisicoes } from './logistica'

function banco(comAvaria = true): Banco {
  return {
    produtos: [
      {
        id: 'p1',
        nomeVenda: 'Cimento 50kg',
        sku: 'CIM',
        estoque: 100,
        enderecosEstoque: [
          // Só o picking fica no cadastro. O pulmão é a outra posição onde o produto tem saldo.
          { endereco: 'A-01-01-01-01', minimo: 10, maximo: 40 },
        ],
      },
    ],
    enderecosWms: [
      { id: 'e1', codigoCompleto: 'A-01-01-01-01', status: 'ativo' },
      { id: 'e2', codigoCompleto: 'A-01-05-03-01', status: 'ativo' },
      // A avaria é a área pronta do local (sem local cadastrado, não há área).
      ...(comAvaria ? [{ id: 'e9', localId: 'local-a', area: 'avaria', codigo: 'AVA', codigoCompleto: 'A-AVA', status: 'ativo' }] : []),
    ],
    estruturaWms: comAvaria ? [{ id: 'local-a', nivel: 'departamento', codigo: 'A', nome: 'A', parentId: null, sequencia: 1, status: 'ativo' }] : [],
    saldosEndereco: [
      { id: 's1', produtoId: 'p1', endereco: 'A-01-01-01-01', quantidade: 40 },
      { id: 's2', produtoId: 'p1', endereco: 'A-01-05-03-01', quantidade: 5 },
    ],
    requisicoes: [],
  } as unknown as Banco
}

const produto = (b: Banco) => (b.produtos as Registro[])[0]

describe('destino da mercadoria devolvida', () => {
  it('perfeita usa a guarda dirigida: picking cheio manda para o pulmão', () => {
    const b = banco()
    const d = destinoDaMercadoriaDevolvida(b, produto(b), 5, 'perfeita')
    expect([d.endereco, d.regra]).toEqual(['A-01-05-03-01', 'pulmao'])
  })

  it('avariada, incompleta ou com embalagem danificada vai para a área de avaria', () => {
    const b = banco()
    for (const condicao of ['avariada', 'incompleta', 'embalagem_danificada'] as const) {
      const d = destinoDaMercadoriaDevolvida(b, produto(b), 5, condicao)
      expect([d.endereco, d.regra]).toEqual(['A-AVA', 'avaria'])
    }
  })

  it('sem área de avaria cadastrada não sugere endereço de venda e avisa em texto', () => {
    const b = banco(false)
    const d = destinoDaMercadoriaDevolvida(b, produto(b), 5, 'avariada')
    expect(d.endereco).toBeNull()
    expect(d.regra).toBe('avaria_sem_area')
    expect(d.motivo).toContain('Avaria')
  })
})

describe('código do produto trocado depois da venda (item 65)', () => {
  const caixa: Registro = { id: 'u1', nome: 'Caio' }
  /** Vendeu p1 com o código CIM; depois p1 virou CIM-50 e o código CIM passou para outro produto. */
  function vendido(itemDevolvido: Record<string, unknown>) {
    const b = banco()
    produto(b).sku = 'CIM-50'
    produto(b).codigoBarras = '789100'
    ;(b.produtos as Registro[]).unshift({ id: 'p2', nomeVenda: 'Cimento branco', sku: 'CIM', codigoBarras: '789200', estoque: 5 } as unknown as Registro)
    b.pedidosVenda = [{ id: 'v1', numero: 9, status: 'entregue', estoqueBaixado: true, itens: [{ id: 'i1', produtoId: 'p1', codigo: 'CIM', descricao: 'Cimento 50kg', quantidade: 2, total: 80 }] }]
    b.devolucoesVenda = [
      {
        id: 'd1', numero: '1', status: 'solicitada', pedidoId: 'v1', pedidoNumero: '9', clienteNome: 'Cliente', totalItens: 40, total: 40, valorFrete: 0,
        itens: [{ itemId: 'i1', codigo: 'CIM', descricao: 'Cimento 50kg', unidade: 'SC', quantidade: 1, valorUnitario: 40, total: 40, ...itemDevolvido }],
        conferencia: { i1: { conferida: 0, qualidade: { condicao: 'perfeita' } } },
      },
    ]
    return b
  }
  const chamar = (b: Banco, acao: string, corpo = {}) => tratarDevolucoes(b, 'POST', ['devolucoes-venda', 'd1', acao], corpo, caixa)
  const doId = (b: Banco, id: string) => (b.produtos as Registro[]).find((p) => p.id === id)!

  it('a baixa volta para o produto vendido, também em devolução antiga (sem produtoId)', () => {
    for (const item of [{}, { produtoId: 'p1' }]) {
      const b = vendido(item)
      expect(() => chamar(b, 'bipar', { valor: '789200' })).toThrow(/PRODUTO INCORRETO/)
      chamar(b, 'bipar', { valor: '789100' })
      chamar(b, 'receber')
      expect([doId(b, 'p1').estoque, doId(b, 'p2').estoque]).toEqual([101, 5])
      expect((b.requisicoes as Registro[])[0].produtoId).toBe('p1')
    }
  })

  it('a devolução antes da saída corta a ordem do produto certo', () => {
    const b = vendido({})
    b.pedidosVenda = [{ id: 'v1', numero: 9, status: 'em_separacao', itens: [{ id: 'i1', produtoId: 'p1', codigo: 'CIM', quantidade: 2 }, { id: 'i2', produtoId: 'p2', codigo: 'CIM', quantidade: 2 }] }]
    b.requisicoes = ['p2', 'p1'].map((produtoId) => ({ id: produtoId, numero: 1, tipoOperacao: 'separacao', status: 'disponivel', pedidoVendaId: 'v1', produtoId, produtoSku: 'CIM', quantidade: 2, qtdExecutada: 0, eventos: [] })) as unknown as Registro[]
    ajustarSeparacaoAposDevolucao(b, (b.pedidosVenda as Registro[])[0], [{ produtoId: 'p1', codigo: 'CIM', quantidade: 1 }], '1', null)
    expect((b.requisicoes as Registro[]).map((r) => [r.produtoId, r.quantidade])).toEqual([['p2', 2], ['p1', 1]])
  })

  it('cancelar a única guarda encerra a devolução (item 108)', () => {
    const b = vendido({})
    chamar(b, 'bipar', { valor: '789100' })
    chamar(b, 'receber')
    const d = (b.devolucoesVenda as Registro[])[0]
    expect(d.status).toBe('recebida')
    tratarRequisicoes(b, 'POST', ['requisicoes', String((b.requisicoes as Registro[])[0].id), 'cancelar'], new URLSearchParams(), { motivo: 'foi direto para a loja' }, caixa)
    expect(d.status).toBe('concluida')
    expect((d.log as { detalhe: string }[]).at(-1)?.detalhe).toContain('foi direto para a loja')
  })
})

describe('qualidade refeita por quem guarda', () => {
  const ordem = (extra: Partial<Registro>): Registro => ({
    id: 'r1',
    produtoId: 'p1',
    quantidade: 5,
    destinoCodigo: 'A-01-05-03-01',
    conferidoDestinoEm: '2026-12-07T10:00:00Z',
    conferidoDestinoValor: 'A-01-05-03-01',
    ...extra,
  })

  it('achou avaria na guarda: troca o destino para a área de avaria e pede o endereço de novo', () => {
    const b = banco()
    const r = ordem({ qualidade: { condicao: 'avariada' } })
    const aviso = reencaminharGuardaDaDevolucao(b, r)
    expect(r.destinoCodigo).toBe('A-AVA')
    expect(r.destinoEnderecoId).toBe('e9')
    expect(r.conferidoDestinoEm).toBeNull()
    expect(aviso).toContain('A-AVA')
  })

  it('estava indo para a avaria e está perfeita: volta para a guarda dirigida', () => {
    const b = banco()
    const r = ordem({ destinoCodigo: 'A-AVA', qualidade: { condicao: 'perfeita' } })
    reencaminharGuardaDaDevolucao(b, r)
    expect(r.destinoCodigo).toBe('A-01-05-03-01')
  })

  it('condição igual à da baixa não mexe na ordem', () => {
    const b = banco()
    const r = ordem({ qualidade: { condicao: 'perfeita' } })
    expect(reencaminharGuardaDaDevolucao(b, r)).toBe('')
    expect(r.conferidoDestinoEm).toBe('2026-12-07T10:00:00Z')
  })
})
