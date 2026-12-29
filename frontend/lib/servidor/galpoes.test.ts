/**
 * Dois galpões e estoque como soma dos lugares: expedição com saldo de verdade, transferência
 * com "em trânsito", pedido dividido por galpão, guarda no galpão de chegada, separadores por
 * local, saídas da avaria e o encerramento do que falta endereçar.
 */
import { describe, expect, it } from 'vitest'
import type { RequisicaoWms } from '@/lib/requisicoes-wms'
import type { Banco, Registro } from '@/lib/servidor/banco-json'
import { areaDoGalpao, galpaoDoEndereco, galpoes, lugaresDaExpedicao, LUGAR_EM_TRANSITO, trabalhaNosEnderecos } from './caminho-wms'
import { saldosDoProduto } from './estoque'
import {
  alocarSeparacao,
  criarTransferencia,
  definirGalpaoDosItens,
  emExpedicao,
  levarParaVaga,
  linhaDoProduto,
  pickingsDoProduto,
  saldoNoEndereco,
  talvezRepor,
  tirarDaExpedicao,
  tratarEstoqueEnderecos,
  voltarParaExpedicao,
} from './estoque-enderecos'
import { biparRequisicao, criarOrdensDoItem, tratarRequisicoes } from './logistica'
import { migrarEnderecos } from './migracao-enderecos'
import { dividirPedido } from './partes-pedido'
import { gerarGuarda } from './wms-operacoes'

const ana: Registro = { id: 'u1', nome: 'Ana Estoquista' }
const local = (id: string, codigo: string, sequencia: number, extra: Record<string, unknown> = {}) => ({ id, nivel: 'departamento', codigo, nome: codigo, parentId: null, sequencia, status: 'ativo', ...extra })
const posicao = (codigo: string) => ({ id: `e-${codigo}`, nivelId: `n-${codigo.split('-')[0]}`, codigo: codigo.split('-').at(-1), codigoCompleto: codigo, status: 'ativo', sequencia: Number(codigo.split('-').at(-1)) })
const areas = (localId: string, sigla: string) =>
  (['recebimento', 'expedicao', 'avaria'] as const).map((area) => {
    const codigo = { recebimento: 'REC', expedicao: 'EXP', avaria: 'AVA' }[area]
    return { id: `e-${sigla}-${codigo}`, localId, area, codigo, codigoCompleto: `${sigla}-${codigo}`, status: 'ativo' }
  })
const saldo = (produtoId: string, endereco: string, quantidade: number) => ({ id: `s-${produtoId}-${endereco}`, produtoId, endereco, quantidade })

/** Galpão A (com o local vizinho C, que usa as áreas de A) e galpão B, afastado, com as áreas dele. */
function banco(extra: Record<string, unknown> = {}): Banco {
  return {
    cargos: [],
    funcionarios: [],
    registrosPonto: [],
    pedidosVenda: [],
    partesPedido: [],
    devolucoesVenda: [],
    estruturaWms: [
      local('la', 'A', 1),
      local('lb', 'B', 2),
      local('lc', 'C', 3, { usaAreasDe: 'la' }),
      ...['A', 'B', 'C'].map((s) => ({ id: `n-${s}`, nivel: 'nivel', codigo: '01', nome: '01', parentId: `l${s.toLowerCase()}`, sequencia: 1, status: 'ativo' })),
    ],
    enderecosWms: [
      ...['A-01-01-01-01', 'A-01-01-01-02', 'B-01-01-01-01', 'B-01-01-01-02', 'C-01-01-01-01'].map(posicao),
      ...areas('la', 'A'),
      ...areas('lb', 'B'),
      { id: 'e-A-EXP-01', localId: 'la', area: 'expedicao', vaga: '01', codigo: 'EXP-01', codigoCompleto: 'A-EXP-01', status: 'ativo' },
    ],
    produtos: [
      { id: 'dis', sku: 'DIS', codigoBarras: '7891', nomeVenda: 'Disjuntor', unidade: 'UN', estoque: 0, enderecosEstoque: [{ endereco: 'A-01-01-01-01', minimo: 10, maximo: 40 }] },
      { id: 'tub', sku: 'TUB', codigoBarras: '7892', nomeVenda: 'Tubo', unidade: 'UN', estoque: 0, enderecosEstoque: [{ endereco: 'C-01-01-01-01' }] },
      { id: 'arg', sku: 'ARG', codigoBarras: '7893', nomeVenda: 'Argamassa', unidade: 'SC', estoque: 0, enderecosEstoque: [{ endereco: 'B-01-01-01-01' }] },
    ],
    saldosEndereco: [],
    requisicoes: [],
    movimentosEndereco: [],
    movimentosEstoque: [],
    ...extra,
  } as unknown as Banco
}
const produto = (b: Banco, id: string) => (b.produtos as Registro[]).find((p) => p.id === id)!
const chamar = (b: Banco, caminho: string[], corpo: Record<string, unknown> = {}) =>
  tratarRequisicoes(b, 'POST', ['requisicoes', ...caminho], new URLSearchParams(), corpo, ana).corpo as { requisicao: RequisicaoWms }
const conferir = (b: Banco, id: string, etapa: string, valor: string) => chamar(b, [id, 'conferir'], { etapa, valor }).requisicao
const estoque = (b: Banco, metodo: string, caminho: string[], corpo: Record<string, unknown> = {}, supervisor = false) =>
  tratarEstoqueEnderecos(b, metodo, ['estoque-enderecos', ...caminho], new URLSearchParams(), corpo, ana, { supervisor }).corpo as Record<string, never>
/** Estoque do produto = soma dos lugares + o que falta endereçar. */
const fecha = (b: Banco, id: string) => {
  const l = linhaDoProduto(b, produto(b, id))
  return Math.round((l.enderecado + l.emExpedicao + l.emTransito + l.aEnderecar) * 1000) / 1000 === l.estoque
}

describe('galpões', () => {
  it('o local dono das áreas e os vizinhos que usam as áreas dele formam um galpão', () => {
    const b = banco()
    expect(galpoes(b).map((g) => [g.codigo, g.locais])).toEqual([
      ['A', ['A', 'C']],
      ['B', ['B']],
    ])
    expect([galpaoDoEndereco(b, 'C-01-01-01-01'), galpaoDoEndereco(b, 'B-REC'), galpaoDoEndereco(b, LUGAR_EM_TRANSITO)]).toEqual(['la', 'lb', null])
    expect([areaDoGalpao(b, 'lb', 'recebimento'), lugaresDaExpedicao(b, 'la'), lugaresDaExpedicao(b, 'lb')]).toEqual(['B-REC', ['A-EXP', 'A-EXP-01'], ['B-EXP']])
  })
})

describe('expedição com saldo de verdade', () => {
  function separando() {
    const b = banco({
      saldosEndereco: [saldo('dis', 'A-01-01-01-01', 40)],
      pedidosVenda: [{ id: 'pv1', numero: '120', clienteNome: 'Cliente', prazoEntrega: 'entregar', status: 'em_separacao', itens: [{ id: 'i1', produtoId: 'dis', quantidade: 35 }] }],
    })
    produto(b, 'dis').estoque = 40
    const pedido = (b.pedidosVenda as Registro[])[0]
    const [ordem] = criarOrdensDoItem(b, pedido, { id: 'i1', produtoId: 'dis', quantidade: 35 }, produto(b, 'dis'), 35, ana)
    ordem.status = 'em_execucao'
    ordem.responsavelId = 'u1'
    biparRequisicao(b, ordem, 'A-01-01-01-01', ana)
    biparRequisicao(b, ordem, '7891', ana, 35)
    return { b, pedido, ordem }
  }

  it('o que foi separado sai do picking e passa a constar na expedição do galpão; o total não muda', () => {
    const { b, ordem } = separando()
    expect([saldoNoEndereco(b, 'dis', 'A-01-01-01-01'), saldoNoEndereco(b, 'dis', 'A-EXP'), emExpedicao(b, 'dis')]).toEqual([5, 35, 35])
    expect(ordem).toMatchObject({ baixaEndereco: 35, expedicaoCodigo: 'A-EXP' })
    expect(linhaDoProduto(b, produto(b, 'dis'))).toMatchObject({ estoque: 40, enderecado: 5, emExpedicao: 35, aEnderecar: 0 })
    // Da expedição ninguém separa outro pedido.
    expect(alocarSeparacao(b, produto(b, 'dis'), 10).map((p) => [p.endereco, p.quantidade])).toEqual([
      ['A-01-01-01-01', 5],
      [null, 5],
    ])
    // Bloquear a expedição não tira a mercadoria do disponível duas vezes (ela já está reservada pelo pedido).
    ;(b.enderecosWms as Registro[]).find((a) => a.codigoCompleto === 'A-EXP')!.status = 'bloqueado'
    expect(saldosDoProduto(b, 'dis').qtdDisponivel).toBe(5)
  })

  it('bipar a vaga leva a mercadoria para ela; a saída tira da expedição e a entrega que voltou põe de novo', () => {
    const { b, pedido, ordem } = separando()
    levarParaVaga(b, [ordem], 'A-EXP-01', ana)
    expect([saldoNoEndereco(b, 'dis', 'A-EXP'), saldoNoEndereco(b, 'dis', 'A-EXP-01')]).toEqual([0, 35])
    tirarDaExpedicao(b, pedido, ana)
    tirarDaExpedicao(b, pedido, ana)
    expect(emExpedicao(b, 'dis')).toBe(0)
    voltarParaExpedicao(b, pedido, ana)
    expect(saldoNoEndereco(b, 'dis', 'A-EXP-01')).toBe(35)
  })

  it('separação cancelada: a volta ao endereço sai da expedição', () => {
    const { b, ordem } = separando()
    chamar(b, [String(ordem.id), 'cancelar'], { motivo: 'cliente desistiu' })
    const volta = (b.requisicoes as Registro[]).find((r) => r.voltaDeSeparacaoId === ordem.id)!
    expect([volta.origemCodigo, volta.destinoCodigo, volta.quantidade]).toEqual(['A-EXP', 'A-01-01-01-01', 35])
    chamar(b, [String(volta.id), 'iniciar'])
    conferir(b, String(volta.id), 'origem', 'A-EXP')
    conferir(b, String(volta.id), 'produto', '7891')
    conferir(b, String(volta.id), 'quantidade', '35')
    conferir(b, String(volta.id), 'destino', 'A-01-01-01-01')
    chamar(b, [String(volta.id), 'concluir'])
    expect([saldoNoEndereco(b, 'dis', 'A-EXP'), saldoNoEndereco(b, 'dis', 'A-01-01-01-01')]).toEqual([0, 40])
    expect(fecha(b, 'dis')).toBe(true)
  })

  it('a conversão põe na expedição o que já estava separado e ainda não saiu', () => {
    const b = banco({
      saldosEndereco: [saldo('dis', 'A-01-01-01-01', 5)],
      pedidosVenda: [
        { id: 'pv1', numero: '1', status: 'separado' },
        { id: 'pv2', numero: '2', status: 'entregue', saidaEstoque: { em: '2026-01-01' }, estoqueBaixado: true },
      ],
      requisicoes: [
        { id: 'r1', numero: 1, tipoOperacao: 'separacao', status: 'concluida', produtoId: 'dis', pedidoVendaId: 'pv1', baixaEndereco: 35, origemCodigo: 'A-01-01-01-01' },
        { id: 'r2', numero: 2, tipoOperacao: 'separacao', status: 'concluida', produtoId: 'dis', pedidoVendaId: 'pv2', baixaEndereco: 9, origemCodigo: 'A-01-01-01-01' },
      ],
    })
    produto(b, 'dis').estoque = 40
    migrarEnderecos(b)
    expect(saldoNoEndereco(b, 'dis', 'A-EXP')).toBe(35)
    expect(fecha(b, 'dis')).toBe(true)
  })
})

describe('transferência entre galpões', () => {
  const comSaldo = () => {
    const b = banco({ saldosEndereco: [saldo('dis', 'A-01-01-01-01', 40)] })
    produto(b, 'dis').estoque = 40
    return b
  }

  it('sai do endereço, fica em trânsito, chega no recebimento do outro galpão e ganha a guarda de lá', () => {
    const b = comSaldo()
    const r = criarTransferencia(b, { produtoId: 'dis', origem: 'A-01-01-01-01', quantidade: 12, galpaoId: 'lb' }, ana)
    expect([r.tipoOperacao, r.origemCodigo, r.destinoCodigo]).toEqual(['movimentacao', 'A-01-01-01-01', 'B-REC'])
    const id = String(r.id)
    chamar(b, [id, 'iniciar'])
    conferir(b, id, 'origem', 'A-01-01-01-01')
    conferir(b, id, 'produto', '7891')
    conferir(b, id, 'quantidade', '12')
    expect([saldoNoEndereco(b, 'dis', 'A-01-01-01-01'), saldoNoEndereco(b, 'dis', LUGAR_EM_TRANSITO)]).toEqual([28, 12])
    expect(linhaDoProduto(b, produto(b, 'dis'))).toMatchObject({ emTransito: 12, aEnderecar: 0 })
    // Em trânsito conta para vender, mas ninguém separa dele; e a transferência não pode mais ser cancelada.
    expect(saldosDoProduto(b, 'dis').qtdDisponivel).toBe(40)
    expect(alocarSeparacao(b, produto(b, 'dis'), 40).map((p) => [p.endereco, p.quantidade])).toEqual([
      ['A-01-01-01-01', 28],
      [null, 12],
    ])
    expect(() => chamar(b, [id, 'cancelar'], { motivo: 'desisti' })).toThrow(/está em trânsito/)
    expect(() => conferir(b, id, 'quantidade', '5')).toThrow(/já saiu/)
    expect(() => conferir(b, id, 'destino', 'B-01-01-01-01')).toThrow(/chega em um recebimento/)
    conferir(b, id, 'destino', 'B-REC')
    chamar(b, [id, 'concluir'])
    expect([saldoNoEndereco(b, 'dis', LUGAR_EM_TRANSITO), saldoNoEndereco(b, 'dis', 'B-REC')]).toEqual([0, 12])
    // A guarda é no galpão de chegada: não volta para o picking do galpão A.
    const guarda = (b.requisicoes as Registro[]).find((x) => x.tipoOperacao === 'armazenagem')!
    expect([guarda.origemCodigo, guarda.destinoCodigo]).toEqual(['B-REC', 'B-01-01-01-02'])
    expect(fecha(b, 'dis')).toBe(true)
  })

  it('a viagem não aconteceu: bipar o recebimento do galpão de saída devolve a mercadoria para ele', () => {
    const b = comSaldo()
    const id = String(criarTransferencia(b, { produtoId: 'dis', origem: 'A-01-01-01-01', quantidade: 12, galpaoId: 'lb' }, ana).id)
    chamar(b, [id, 'iniciar'])
    conferir(b, id, 'origem', 'A-01-01-01-01')
    conferir(b, id, 'produto', '7891')
    conferir(b, id, 'quantidade', '12')
    expect(conferir(b, id, 'destino', 'A-REC').destinoCodigo).toBe('A-REC')
    chamar(b, [id, 'concluir'])
    expect([saldoNoEndereco(b, 'dis', 'A-REC'), saldoNoEndereco(b, 'dis', 'B-REC')]).toEqual([12, 0])
  })

  it('recusa: mesmo galpão, área de expedição ou avaria, mais do que há livre e recebimento bloqueado', () => {
    const b = comSaldo()
    ;(b.saldosEndereco as Registro[]).push(saldo('dis', 'A-AVA', 3))
    const pedir = (dados: Record<string, unknown>) => () => criarTransferencia(b, { produtoId: 'dis', origem: 'A-01-01-01-01', quantidade: 5, galpaoId: 'lb', ...dados }, ana)
    expect(pedir({ galpaoId: 'la' })).toThrow(/já fica no Galpão A/)
    expect(pedir({ origem: 'A-AVA' })).toThrow(/área de avaria/)
    expect(pedir({ quantidade: 41 })).toThrow(/só tem 40 livre/)
    ;(b.enderecosWms as Registro[]).find((a) => a.codigoCompleto === 'B-REC')!.status = 'bloqueado'
    expect(pedir({})).toThrow(/recebimento do Galpão B está bloqueado/)
  })

  it('a tarefa criada à mão não cruza galpões nem tira da avaria ou da expedição', () => {
    const b = comSaldo()
    ;(b.saldosEndereco as Registro[]).push(saldo('dis', 'A-AVA', 3), saldo('dis', 'A-EXP', 2))
    const mover = (origemCodigo: string, destinoCodigo: string) => () => chamar(b, [], { tipoOperacao: 'movimentacao', produtoId: 'dis', origemCodigo, destinoCodigo, quantidade: 1, transferencia: true })
    expect(mover('A-01-01-01-01', 'B-01-01-01-01')).toThrow(/galpões diferentes. Use Transferir/)
    expect(mover('A-AVA', 'A-01-01-01-02')).toThrow(/área de avaria/)
    expect(mover('A-EXP', 'A-01-01-01-02')).toThrow(/área de expedição/)
    expect(mover('A-01-01-01-01', 'C-01-01-01-01')().requisicao.transferencia).toBeUndefined()
    // A guarda criada à mão segue a mesma regra: da avaria só se sai com aprovação.
    const guardar = (origemCodigo: string, destinoCodigo: string) => () => chamar(b, [], { tipoOperacao: 'armazenagem', produtoId: 'dis', origemCodigo, destinoCodigo, quantidade: 1 })
    expect(guardar('A-AVA', 'A-01-01-01-02')).toThrow(/área de avaria/)
    expect(guardar('A-REC', 'B-01-01-01-02')).toThrow(/galpões diferentes/)
  })

  it('completar o picking com pulmão só no outro galpão vira transferência, uma por vez', () => {
    const b = banco({ saldosEndereco: [saldo('dis', 'A-01-01-01-01', 4), saldo('dis', 'B-01-01-01-02', 100)] })
    produto(b, 'dis').estoque = 104
    const r = talvezRepor(b, 'dis', 'A-01-01-01-01')!
    expect(r).toMatchObject({ transferencia: true, origemCodigo: 'B-01-01-01-02', destinoCodigo: 'A-REC', quantidade: 36 })
    expect(talvezRepor(b, 'dis', 'A-01-01-01-01')).toBeNull()
  })
})

describe('guarda sempre no galpão onde a mercadoria chegou', () => {
  it('o que chega no galpão B fica no B, e a primeira guarda cria o picking do produto naquele galpão', () => {
    const b = banco({ saldosEndereco: [saldo('dis', 'B-REC', 20)] })
    produto(b, 'dis').estoque = 20
    const [ordem] = gerarGuarda(b, produto(b, 'dis'), 20, 'teste', 'B-REC')
    expect([ordem.destinoCodigo, ordem.destinoSugerido]).toEqual(['B-01-01-01-02', 'livre'])
    const id = String(ordem.id)
    chamar(b, [id, 'iniciar'])
    conferir(b, id, 'origem', 'B-REC')
    conferir(b, id, 'produto', '7891')
    conferir(b, id, 'quantidade', '20')
    conferir(b, id, 'destino', 'B-01-01-01-02')
    chamar(b, [id, 'concluir'])
    expect(pickingsDoProduto(produto(b, 'dis')).map((c) => c.endereco)).toEqual(['A-01-01-01-01', 'B-01-01-01-02'])
    expect(gerarGuarda(b, produto(b, 'dis'), 5, 'teste', 'B-REC').map((r) => [r.destinoCodigo, r.destinoSugerido])).toEqual([['B-01-01-01-02', 'picking']])
  })
})

describe('pedido dividido por galpão', () => {
  const comEstoque = () => {
    const b = banco({ saldosEndereco: [saldo('dis', 'A-01-01-01-01', 40), saldo('tub', 'C-01-01-01-01', 30), saldo('arg', 'B-01-01-01-01', 50), saldo('dis', 'B-01-01-01-02', 100)] })
    for (const [id, q] of [['dis', 140], ['tub', 30], ['arg', 50]] as const) produto(b, id).estoque = q
    return b
  }
  const item = (id: string, produtoId: string, quantidade: number) => ({ id, produtoId, quantidade, total: quantidade * 10 })
  const produtoDe = (b: Banco) => (i: Record<string, unknown>) => produto(b, String(i.produtoId))
  const pedidoCom = (itens: Record<string, unknown>[]): Registro => ({ id: 'pv1', numero: '120', clienteNome: 'Cliente', prazoEntrega: 'a_retirar', status: 'aguardando_separacao', itens })

  it('itens de locais vizinhos saem juntos; os do galpão afastado formam outra parte, que separa só de lá', () => {
    const b = comEstoque()
    const pedido = pedidoCom([item('i1', 'dis', 20), item('i2', 'tub', 5), item('i3', 'arg', 10)])
    expect(definirGalpaoDosItens(b, pedido, produtoDe(b))).toEqual(['la', 'lb'])
    const partes = dividirPedido(b, pedido, { hoje: '2026-12-28', diasRetirada: 3, nomeDoGalpao: (id) => `Galpão ${id === 'la' ? 'A' : 'B'}` })
    expect(partes.map((p) => [p.parteRotulo, p.galpaoId, (p.itens as Registro[]).map((i) => i.id), p.parteDe])).toEqual([
      ['A retirar · Galpão A', 'la', ['i1', 'i2'], 2],
      ['A retirar · Galpão B', 'lb', ['i3'], 2],
    ])
    expect(pedido.dividido).toBe(true)
    // A parte do galpão A não busca disjuntor no B, mesmo havendo lá.
    const ordens = criarOrdensDoItem(b, partes[0], item('i1', 'dis', 60), produto(b, 'dis'), 60, ana)
    expect(ordens.map((r) => [r.origemCodigo, r.quantidade, r.semSaldoNoEndereco])).toEqual([
      ['A-01-01-01-01', 40, false],
      [null, 20, true],
    ])
    expect(ordens[1].observacao).toContain('peça a transferência do outro galpão')
  })

  it('produto que existe nos dois: o pedido inteiro sai de um galpão só quando dá', () => {
    const b = comEstoque()
    const pedido = pedidoCom([item('i1', 'dis', 20), item('i3', 'arg', 10)])
    expect(definirGalpaoDosItens(b, pedido, produtoDe(b))).toEqual(['lb'])
    expect(pedido.galpaoId).toBe('lb')
    expect(dividirPedido(b, pedido, { hoje: '2026-12-28', diasRetirada: 3 })).toEqual([])
  })

  it('com um galpão só, nada é marcado e o pedido segue como sempre', () => {
    const b = comEstoque()
    ;(b.estruturaWms as Registro[]).find((n) => n.id === 'lb')!.usaAreasDe = 'la'
    const pedido = pedidoCom([item('i1', 'dis', 20), item('i3', 'arg', 10)])
    expect(definirGalpaoDosItens(b, pedido, produtoDe(b))).toEqual([])
    expect((pedido.itens as Registro[]).some((i) => 'galpaoId' in i)).toBe(false)
  })
})

describe('separadores por local', () => {
  it('a pessoa só recebe trabalho dos locais marcados; sem nenhum marcado, de todos', () => {
    const b = banco({ funcionarios: [{ id: 'f1', nome: 'Bia', locaisDeTrabalho: ['lb'] }, { id: 'f2', nome: 'Caio' }, { id: 'f3', nome: 'Duda', locaisDeTrabalho: ['apagado'] }] })
    expect([trabalhaNosEnderecos(b, 'f1', ['B-01-01-01-01']), trabalhaNosEnderecos(b, 'f1', ['B-01-01-01-01', 'A-01-01-01-01']), trabalhaNosEnderecos(b, 'f1', [null])]).toEqual([true, false, true])
    expect([trabalhaNosEnderecos(b, 'f2', ['A-01-01-01-01']), trabalhaNosEnderecos(b, 'f3', ['A-01-01-01-01'])]).toEqual([true, true])
  })
})

describe('saída da avaria, com aprovação', () => {
  const naAvaria = () => {
    const b = banco({ saldosEndereco: [saldo('dis', 'A-01-01-01-01', 10), saldo('dis', 'A-AVA', 6)] })
    produto(b, 'dis').estoque = 16
    return b
  }
  const pedir = (b: Banco, tipo: string, quantidade: number) => estoque(b, 'POST', ['avaria'], { produtoId: 'dis', endereco: 'A-AVA', quantidade, tipo, motivo: 'teste' }).saida as Registro

  it('perda e devolução ao fornecedor baixam o estoque; quem não é supervisor só pede', () => {
    const b = naAvaria()
    const perda = pedir(b, 'perda', 2)
    expect(saldoNoEndereco(b, 'dis', 'A-AVA')).toBe(6)
    expect(() => estoque(b, 'POST', ['avaria', String(perda.id), 'aprovar'])).toThrow(/Só o supervisor/)
    // O que já tem saída pedida não pode ser pedido de novo.
    expect(() => pedir(b, 'fornecedor', 5)).toThrow(/Só há 4 UN na avaria sem saída pedida/)
    const fornecedor = pedir(b, 'fornecedor', 4)
    estoque(b, 'POST', ['avaria', String(perda.id), 'aprovar'], {}, true)
    estoque(b, 'POST', ['avaria', String(fornecedor.id), 'aprovar'], {}, true)
    expect([saldoNoEndereco(b, 'dis', 'A-AVA'), produto(b, 'dis').estoque]).toEqual([0, 10])
    expect((b.movimentosEstoque as Registro[]).map((m) => [m.quantidade, String(m.motivo).split(' (')[0]])).toEqual([
      [-2, 'Perda'],
      [-4, 'Devolução ao fornecedor'],
    ])
    expect(fecha(b, 'dis')).toBe(true)
  })

  it('voltar para a venda cria a guarda da avaria para a prateleira; recusar não mexe em nada', () => {
    const b = naAvaria()
    const volta = pedir(b, 'venda', 6)
    expect(() => estoque(b, 'POST', ['avaria', String(volta.id), 'recusar'], {}, true)).toThrow(/por que a saída foi recusada/)
    const aprovada = estoque(b, 'POST', ['avaria', String(volta.id), 'aprovar'], {}, true).saida as Registro
    const guarda = (b.requisicoes as Registro[]).find((r) => r.numero === (aprovada.guardas as number[])[0])!
    expect([guarda.tipoOperacao, guarda.origemCodigo, guarda.destinoCodigo, guarda.quantidade]).toEqual(['armazenagem', 'A-AVA', 'A-01-01-01-01', 6])
    // Só volta a contar para vender depois de guardada.
    expect(saldosDoProduto(b, 'dis').qtdDisponivel).toBe(10)
    // Enquanto a guarda não leva, a mesma mercadoria não ganha outra saída.
    expect(() => pedir(b, 'perda', 1)).toThrow(/Só há 0 UN na avaria sem saída pedida/)
    const lista = estoque(b, 'GET', ['avaria']) as unknown as { naAvaria: Registro[]; pendentes: Registro[]; decididas: Registro[] }
    expect([lista.naAvaria.length, lista.pendentes.length, lista.decididas.length]).toEqual([1, 0, 1])
  })
})

describe('estoque como soma dos lugares', () => {
  it('o que não consta em lugar nenhum é "A endereçar"; encerrado e aprovado, o estoque vira a soma dos lugares', () => {
    const b = banco({ saldosEndereco: [saldo('dis', 'A-01-01-01-01', 30)] })
    produto(b, 'dis').estoque = 37
    expect(linhaDoProduto(b, produto(b, 'dis')).aEnderecar).toBe(7)
    const ajuste = estoque(b, 'POST', ['encerrar-a-enderecar'], { produtoId: 'dis' }).ajuste as Registro
    expect([ajuste.endereco, ajuste.diferenca, ajuste.status]).toEqual(['A ENDEREÇAR', -7, 'pendente'])
    // Pedir de novo atualiza a mesma pendência.
    estoque(b, 'POST', ['encerrar-a-enderecar'], { produtoId: 'dis' })
    expect((b.ajustesInventario as Registro[]).length).toBe(1)
    estoque(b, 'POST', ['ajustes-inventario', String(ajuste.id), 'aprovar'], {}, true)
    expect([produto(b, 'dis').estoque, linhaDoProduto(b, produto(b, 'dis')).aEnderecar]).toEqual([30, 0])
    expect(String((b.movimentosEstoque as Registro[])[0].motivo)).toContain('do que estava a endereçar')
    expect(() => estoque(b, 'POST', ['encerrar-a-enderecar'], { produtoId: 'dis' })).toThrow(/não tem nada a endereçar/)
  })

  it('a baixa do "a endereçar" vale pelo que falta na hora da aprovação, não pelo que faltava ao pedir', () => {
    const b = banco({ saldosEndereco: [saldo('dis', 'A-01-01-01-01', 5)] })
    produto(b, 'dis').estoque = 20
    const ajuste = estoque(b, 'POST', ['encerrar-a-enderecar'], { produtoId: 'dis' }).ajuste as Registro
    expect(ajuste.diferenca).toBe(-15)
    // Acharam 10 e guardaram antes de o supervisor decidir.
    const [guarda] = gerarGuarda(b, produto(b, 'dis'), 10, 'teste')
    expect(() => estoque(b, 'POST', ['ajustes-inventario', String(ajuste.id), 'aprovar'], {}, true)).toThrow(/Há ordem de guarda aberta/)
    const id = String(guarda.id)
    chamar(b, [id, 'iniciar'])
    conferir(b, id, 'produto', '7891')
    conferir(b, id, 'quantidade', '10')
    conferir(b, id, 'destino', String(guarda.destinoCodigo))
    chamar(b, [id, 'concluir'])
    const pendente = (estoque(b, 'GET', ['ajustes-inventario']) as unknown as { pendentes: Registro[] }).pendentes[0]
    expect(pendente.diferenca).toBe(-5)
    estoque(b, 'POST', ['ajustes-inventario', String(ajuste.id), 'aprovar'], {}, true)
    expect([produto(b, 'dis').estoque, linhaDoProduto(b, produto(b, 'dis')).aEnderecar]).toEqual([15, 0])
  })

  it('tudo guardado antes da decisão: a baixa não pode mais ser aprovada', () => {
    const b = banco({ saldosEndereco: [saldo('dis', 'A-01-01-01-01', 5)] })
    produto(b, 'dis').estoque = 20
    const ajuste = estoque(b, 'POST', ['encerrar-a-enderecar'], { produtoId: 'dis' }).ajuste as Registro
    ;(b.saldosEndereco as Registro[])[0].quantidade = 20
    expect(() => estoque(b, 'POST', ['ajustes-inventario', String(ajuste.id), 'aprovar'], {}, true)).toThrow(/não tem mais nada a endereçar/)
    expect(produto(b, 'dis').estoque).toBe(20)
  })

  it('os lugares juntos nunca passam do estoque do produto', () => {
    const b = banco({ saldosEndereco: [saldo('dis', 'A-01-01-01-01', 30), saldo('dis', 'A-EXP', 5), saldo('dis', LUGAR_EM_TRANSITO, 3)] })
    produto(b, 'dis').estoque = 40
    expect(() => estoque(b, 'POST', ['ajuste'], { produtoId: 'dis', endereco: 'A-01-01-01-02', quantidade: 3, motivo: 'contagem' })).toThrow(/Os lugares somariam 41/)
    estoque(b, 'POST', ['ajuste'], { produtoId: 'dis', endereco: 'A-01-01-01-02', quantidade: 2, motivo: 'contagem' })
    expect(fecha(b, 'dis')).toBe(true)
    expect(linhaDoProduto(b, produto(b, 'dis')).porGalpao).toEqual([
      { id: 'la', nome: 'Galpão A (locais A, C)', quantidade: 32 },
      { id: 'lb', nome: 'Galpão B', quantidade: 0 },
    ])
  })
})
