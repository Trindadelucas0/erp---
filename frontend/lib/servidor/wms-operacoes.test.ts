import { describe, expect, it } from 'vitest'
import type { Banco, Registro } from '@/lib/servidor/banco-json'
import { talvezRepor } from './estoque-enderecos'
import { curvaAbc, gerarContagensCiclicas, gerarGuarda, indicadoresWms, pendenteDeGuarda, planoCiclico, sugerirEnderecoGuarda } from './wms-operacoes'

const AGORA = new Date('2026-12-07T12:00:00Z')
const dias = (n: number) => new Date(AGORA.getTime() - n * 86_400_000).toISOString()

function banco(extra: Partial<Record<string, unknown>> = {}): Banco {
  return {
    produtos: [
      {
        id: 'p1',
        nomeVenda: 'Cimento 50kg',
        sku: 'CIM',
        unidade: 'SC',
        estoque: 100,
        enderecosEstoque: [
          // Só o picking fica no cadastro. O pulmão é a outra posição onde o produto tem saldo.
          { endereco: 'A-01-01-01-01', minimo: 10, maximo: 40 },
        ],
      },
      { id: 'p2', nomeVenda: 'Parafuso', sku: 'PAR', unidade: 'UN', estoque: 50, enderecosEstoque: [] },
    ],
    enderecosWms: [
      { id: 'e1', codigoCompleto: 'A-01-01-01-01', status: 'ativo' },
      { id: 'e2', codigoCompleto: 'A-01-05-03-01', status: 'ativo' },
      { id: 'e3', codigoCompleto: 'B-02-01-01-01', status: 'ativo' },
      { id: 'e4', codigoCompleto: 'A-01-09-01-01', status: 'ativo' },
      { id: 'e5', codigoCompleto: 'A-01-02-01-01', status: 'bloqueado' },
    ],
    saldosEndereco: [
      { id: 's1', produtoId: 'p1', endereco: 'A-01-01-01-01', quantidade: 25 },
      { id: 's2', produtoId: 'p1', endereco: 'A-01-05-03-01', quantidade: 60 },
    ],
    requisicoes: [],
    movimentosEstoque: [],
    movimentosEndereco: [],
    pedidosVenda: [],
    ...extra,
  } as unknown as Banco
}

const produto = (b: Banco, id: string) => (b.produtos as Registro[]).find((p) => p.id === id)!

describe('guarda dirigida', () => {
  it('picking com espaço vem primeiro e diz quanto cabe', () => {
    const s = sugerirEnderecoGuarda(banco(), produto(banco(), 'p1'), 30)
    expect([s.endereco, s.regra, s.cabe]).toEqual(['A-01-01-01-01', 'picking', 15])
  })

  it('picking cheio manda para o pulmão que já tem o produto', () => {
    const b = banco()
    ;(b.saldosEndereco as Registro[])[0].quantidade = 40
    const s = sugerirEnderecoGuarda(b, produto(b, 'p1'), 10)
    expect([s.endereco, s.regra]).toEqual(['A-01-05-03-01', 'pulmao'])
  })

  it('conta o que já está a caminho do picking', () => {
    const b = banco({ requisicoes: [{ id: 'r', tipoOperacao: 'reposicao', status: 'disponivel', produtoId: 'p1', destinoCodigo: 'A-01-01-01-01', quantidade: 15 }] })
    expect(sugerirEnderecoGuarda(b, produto(b, 'p1'), 10).regra).toBe('pulmao')
  })

  it('produto sem endereço no cadastro vai para um endereço ativo e livre', () => {
    const b = banco()
    const s = sugerirEnderecoGuarda(b, produto(b, 'p2'), 5)
    // A-01-09 é livre; A-01-02 está bloqueado; os outros têm saldo ou são de outro produto.
    expect([s.endereco, s.regra]).toEqual(['A-01-09-01-01', 'livre'])
  })

  it('sem endereço livre avisa em texto', () => {
    const b = banco({ enderecosWms: [] })
    const s = sugerirEnderecoGuarda(b, produto(b, 'p2'), 5)
    expect(s.endereco).toBeNull()
    expect(s.motivo).toMatch(/Não há posição livre/)
  })

  it('gera a guarda do que está sem endereço: enche o picking e o resto vai ao pulmão', () => {
    const b = banco()
    // Físico 100, em endereços 85 → 15 sem endereço... o picking cabe 15.
    expect(pendenteDeGuarda(b, produto(b, 'p1'))).toBe(15)
    ;(b.produtos as Registro[])[0].estoque = 120
    const criadas = gerarGuarda(b, produto(b, 'p1'), 35, 'teste')
    expect(criadas.map((r) => [r.destinoCodigo, r.quantidade])).toEqual([
      ['A-01-01-01-01', 15],
      ['A-01-05-03-01', 20],
    ])
    // O que já tem ordem aberta não entra de novo.
    expect(pendenteDeGuarda(b, produto(b, 'p1'))).toBe(0)
  })
})

describe('reposição preventiva', () => {
  it('pede reposição quando os pedidos da fila vão deixar o picking abaixo do mínimo', () => {
    const b = banco({
      requisicoes: [{ id: 'sep', tipoOperacao: 'separacao', status: 'disponivel', produtoId: 'p1', origemCodigo: 'A-01-01-01-01', quantidade: 20, baixaEndereco: 0 }],
    })
    // Saldo 25 (acima do mínimo 10), mas 20 prometidos: sobra 5.
    const r = talvezRepor(b, 'p1', 'A-01-01-01-01')
    expect(r).not.toBeNull()
    // Alvo 40 − projetado 5 = 35, mas só cabem 15 agora no picking.
    expect([r!.origemCodigo, r!.destinoCodigo, r!.quantidade, r!.prioridade]).toEqual(['A-01-05-03-01', 'A-01-01-01-01', 15, 2])
  })

  it('fica urgente quando o picking não cobre a fila, e não repete a ordem aberta', () => {
    const b = banco({
      requisicoes: [{ id: 'sep', tipoOperacao: 'separacao', status: 'disponivel', produtoId: 'p1', origemCodigo: 'A-01-01-01-01', quantidade: 25, baixaEndereco: 0 }],
    })
    expect(talvezRepor(b, 'p1', 'A-01-01-01-01')!.prioridade).toBe(1)
    expect(talvezRepor(b, 'p1', 'A-01-01-01-01')).toBeNull()
  })

  it('sem fila e acima do mínimo, não repõe', () => {
    expect(talvezRepor(banco(), 'p1', 'A-01-01-01-01')).toBeNull()
  })
})

describe('inventário cíclico', () => {
  const vendas = [
    { produtoId: 'p1', tipoMovimento: 'venda', quantidade: -90, precoCusto: 30, data: dias(5) },
    { produtoId: 'p2', tipoMovimento: 'venda', quantidade: -10, precoCusto: 1, data: dias(5) },
    { produtoId: 'p2', tipoMovimento: 'venda', quantidade: -999, precoCusto: 99, data: dias(200) },
  ]

  it('curva ABC pelo valor que saiu em 90 dias', () => {
    const classes = curvaAbc(banco({ movimentosEstoque: vendas }), AGORA)
    expect([classes.get('p1'), classes.get('p2')]).toEqual(['A', 'C'])
  })

  it('nunca contado ou fora do prazo da classe fica vencido', () => {
    const b = banco({ movimentosEstoque: vendas })
    ;(b.saldosEndereco as Registro[])[0].contadoEm = dias(10)
    ;(b.saldosEndereco as Registro[])[1].contadoEm = dias(45)
    const plano = planoCiclico(b, AGORA)
    // Classe A: a cada 30 dias. 45 dias venceu; 10 dias não.
    expect(plano.map((l) => [l.endereco, l.classe, l.vencido])).toEqual([
      ['A-01-05-03-01', 'A', true],
      ['A-01-01-01-01', 'A', false],
    ])
  })

  it('gera contagem às cegas só dos vencidos e não duplica', () => {
    const b = banco()
    ;(b.saldosEndereco as Registro[])[0].contadoEm = dias(1)
    const criadas = gerarContagensCiclicas(b, 10, AGORA)
    expect(criadas.map((r) => [r.tipoOperacao, r.origemCodigo, r.contagemCega, r.quantidade])).toEqual([['inventario', 'A-01-05-03-01', true, null]])
    expect(gerarContagensCiclicas(b, 10, AGORA)).toEqual([])
  })
})

describe('indicadores do WMS', () => {
  it('acurácia, ocupação, sem endereço e pickings abaixo do mínimo', () => {
    const b = banco({
      requisicoes: [
        { id: 'i1', tipoOperacao: 'inventario', status: 'concluida', concluidoEm: dias(2), saldoAntesContagem: 10, divergenciaContagem: 0 },
        { id: 'i2', tipoOperacao: 'inventario', status: 'concluida', concluidoEm: dias(3), saldoAntesContagem: 10, divergenciaContagem: -2 },
        { id: 'g1', tipoOperacao: 'armazenagem', status: 'concluida', createdAt: dias(2), concluidoEm: new Date(new Date(dias(2)).getTime() + 3 * 3_600_000).toISOString() },
      ],
    })
    ;(b.saldosEndereco as Registro[])[0].quantidade = 5
    const i = indicadoresWms(b, AGORA)
    expect(i.acuraciaInventario).toMatchObject({ percentual: 50, contagens: 2, certas: 1 })
    // 4 endereços ativos (o bloqueado não conta), 2 com saldo.
    expect(i.ocupacao).toMatchObject({ percentual: 50, ocupados: 2, enderecosAtivos: 4 })
    expect(i.semEndereco).toEqual({ produtos: 1, unidades: 35 })
    expect(i.pickingsAbaixoDoMinimo).toBe(1)
    expect(i.guarda).toMatchObject({ concluidas30Dias: 1, tempoMedioHoras: 3 })
    expect(i.entregasNoPrazo.percentual).toBeNull()
  })
})
