import { beforeEach, describe, expect, it } from 'vitest'
import type { Banco, Registro } from '@/lib/servidor/banco-json'
import type { MissaoRegistro } from '@/lib/missoes-separacao'
import { convocarEquipe } from '@/lib/servidor/convocacao'
import { marcarPresenca, tirarPresenca, tratarMissoesSeparacao, unicaPessoaTrabalhandoHoje, valorBrutoDaMissao, type MissaoTela } from '@/lib/servidor/missoes-separacao'
import { hojeLocal } from '@/lib/logistica'
import { alocarSeparacao, aoConcluirRequisicaoEndereco, saldoNoEndereco } from '@/lib/servidor/estoque-enderecos'

const T0 = new Date('2026-12-03T13:00:00.000Z')
const mais = (seg: number) => new Date(T0.getTime() + seg * 1000)
const ana: Registro = { id: 'f1', nome: 'Ana Separadora' }
const beto: Registro = { id: 'f2', nome: 'Beto Separador' }
const chefe: Registro = { id: 's1', nome: 'Chefe' }
const operador = { supervisor: false, verEquipe: false }
const supervisor = { supervisor: true, verEquipe: true }

type ReqOpcoes = { pedido?: string; numeroPedido?: number; endereco?: string | null; quantidade?: number; produtoId?: string }

function req(id: string, numero: number, o: ReqOpcoes = {}) {
  const produtoId = o.produtoId ?? 'pa'
  return {
    id,
    numero,
    tipoOperacao: 'separacao',
    status: 'disponivel',
    prioridade: 2,
    pedidoVendaId: o.pedido ?? 'p1',
    pedidoVendaNumero: o.numeroPedido ?? 7,
    clienteNome: 'Mercado Bom',
    modalidade: 'no_ato',
    origemCodigo: o.endereco === undefined ? 'A-01-01' : o.endereco,
    produtoId,
    produtoNome: produtoId === 'pa' ? 'Tinta' : 'Cabo',
    produtoSku: produtoId === 'pa' ? 'TIN-1' : 'CAB-1',
    quantidade: o.quantidade ?? 1,
    qtdExecutada: 0,
    baixaEndereco: 0,
    responsavelId: null,
    eventos: [],
    createdAt: T0.toISOString(),
  }
}

function banco(requisicoes: Registro[], extra: Record<string, unknown> = {}): Banco {
  return {
    cargos: [{ id: 'c1', nome: 'Separador', funcoes: ['separacao'] }],
    funcionarios: [
      { id: 'f1', nome: 'Ana Separadora', cargoId: 'c1', acesso: { habilitado: true } },
      { id: 'f2', nome: 'Beto Separador', cargoId: 'c1', acesso: { habilitado: true } },
    ],
    produtos: [
      {
        id: 'pa',
        sku: 'TIN-1',
        codigoBarras: '789001',
        nomeVenda: 'Tinta',
        estoque: 100,
        embalagensMaster: [{ codigoBarras: 'CX12', quantidade: 12 }],
        enderecosEstoque: [
          // Só o picking fica no cadastro; o pulmão (P-01-01) é onde o produto tem saldo.
          { endereco: 'A-01-01', minimo: 5, maximo: 20 },
        ],
      },
      { id: 'pb', sku: 'CAB-1', codigoBarras: '789002', nomeVenda: 'Cabo', unidade: 'M', estoque: 100 },
    ],
    pedidosVenda: [
      { id: 'p1', numero: 7, status: 'em_separacao', itens: [{ produtoId: 'pa', codigo: 'TIN-1', quantidade: 20 }] },
      { id: 'p2', numero: 8, status: 'em_separacao' },
    ],
    requisicoes,
    registrosPonto: [],
    ...extra,
  } as unknown as Banco
}

const missoesDe = (b: Banco) => b.missoesSeparacao as unknown as MissaoRegistro[]
const acao = (b: Banco, id: string, nome: string, corpo: Record<string, unknown>, agora: Date, usuario = ana, acesso = operador) =>
  tratarMissoesSeparacao(b, 'POST', ['missoes-separacao', id, nome], new URLSearchParams(), corpo, usuario, acesso, agora)
const tela = (r: { corpo: unknown }) => (r.corpo as { missao: MissaoTela }).missao
const reqs = (b: Banco) => b.requisicoes as Registro[]

/** O pedido nº 7 vende só o que as ordens do teste separam (para "separado", tem de cobrir tudo). */
const vende = (b: Banco, quantidade: number) => {
  ;((b.pedidosVenda as Registro[])[0].itens as Registro[])[0].quantidade = quantidade
}

/** Convoca para a Ana e aceita; devolve o id da missão. */
function iniciar(b: Banco) {
  marcarPresenca('f1', T0.getTime())
  convocarEquipe(b, T0)
  const id = missoesDe(b)[0].id
  acao(b, id, 'aceitar', {}, mais(5))
  return id
}

describe('Separação — leitura de quantidade, caixa e fração', () => {
  beforeEach(() => {
    tirarPresenca('f1')
    tirarPresenca('f2')
  })

  it('caixa fechada soma a quantidade da caixa; passar do pedido é recusado e conta como erro', () => {
    const b = banco([req('r1', 1, { quantidade: 20 })])
    const id = iniciar(b)
    acao(b, id, 'bipar', { valor: 'A-01-01' }, mais(10))
    const r = acao(b, id, 'bipar', { valor: 'CX12' }, mais(15))
    expect((r.corpo as { leitura: unknown }).leitura).toEqual({ tipo: 'produto', soma: 12, embalagem: true })
    expect(tela(r).itens[0].separada).toBe(12)
    // Outra caixa passaria de 20: recusa e grava o erro.
    const amais = acao(b, id, 'bipar', { valor: 'CX12' }, mais(20))
    expect(amais.status).toBe(409)
    expect((amais.corpo as { mensagem: string }).mensagem).toMatch(/QUANTIDADE A MAIS/)
    expect(missoesDe(b)[0].erros.at(-1)?.tipo).toBe('quantidade')
    // Quantidade digitada: 8 unidades numa leitura, marcada como digitada.
    acao(b, id, 'bipar', { valor: '789001', quantidade: '8', digitado: true }, mais(25))
    expect(missoesDe(b)[0]).toMatchObject({ leiturasProduto: 2, leiturasDigitadas: 1 })
    expect(reqs(b)[0].qtdExecutada).toBe(20)
  })

  it('aceita fração (2,5 m) e não mostra o código de barras na tela do coletor', () => {
    const b = banco([req('r1', 1, { produtoId: 'pb', quantidade: 2.5, endereco: null })])
    const id = iniciar(b)
    const r = acao(b, id, 'bipar', { valor: '789002', quantidade: '2,5' }, mais(10))
    const item = tela(r).itens[0]
    expect(item.separada).toBe(2.5)
    expect(item.completo).toBe(true)
    expect(item).not.toHaveProperty('produtoCodigoBarras')
  })
})

describe('Separação — saldo por endereço', () => {
  beforeEach(() => tirarPresenca('f1'))

  const saldos = () => [
    { id: 's1', produtoId: 'pa', endereco: 'A-01-01', quantidade: 6 },
    { id: 's2', produtoId: 'pa', endereco: 'P-01-01', quantidade: 50 },
  ]

  it('aloca primeiro no picking, depois no pulmão; o que não tem saldo vai sem endereço', () => {
    const b = banco([], { saldosEndereco: saldos() })
    const produto = (b.produtos as Registro[])[0]
    expect(alocarSeparacao(b, produto, 10)).toEqual([
      { endereco: 'A-01-01', quantidade: 6, semSaldo: false },
      { endereco: 'P-01-01', quantidade: 4, semSaldo: false },
    ])
    expect(alocarSeparacao(b, produto, 60).at(-1)).toEqual({ endereco: null, quantidade: 4, semSaldo: true })
  })

  it('a leitura baixa o endereço e, abaixo do mínimo, cria a reposição do pulmão', () => {
    const b = banco([req('r1', 1, { quantidade: 2 })], { saldosEndereco: saldos() })
    const id = iniciar(b)
    acao(b, id, 'bipar', { valor: 'A-01-01' }, mais(10))
    acao(b, id, 'bipar', { valor: '789001', quantidade: 2 }, mais(15))
    expect(saldoNoEndereco(b, 'pa', 'A-01-01')).toBe(4)
    expect(reqs(b)[0].baixaEndereco).toBe(2)
    const repo = reqs(b).find((r) => r.tipoOperacao === 'reposicao')
    // Capacidade 20, tem 4: repõe 16 do pulmão.
    expect(repo).toMatchObject({ origemCodigo: 'P-01-01', destinoCodigo: 'A-01-01', quantidade: 16 })

    repo!.qtdExecutada = 16
    aoConcluirRequisicaoEndereco(b, repo!, chefe)
    expect(saldoNoEndereco(b, 'pa', 'A-01-01')).toBe(20)
    expect(saldoNoEndereco(b, 'pa', 'P-01-01')).toBe(34)
  })

  it('falta: item vai para o supervisor, o endereço fica bloqueado e nasce a contagem cega', () => {
    const b = banco([req('r1', 1, { quantidade: 3 }), req('r2', 2, { produtoId: 'pb', endereco: null })], { saldosEndereco: saldos() })
    const id = iniciar(b)
    expect(() => acao(b, id, 'falta', { requisicaoId: 'r1' }, mais(10))).toThrow(/motivo/)
    acao(b, id, 'falta', { requisicaoId: 'r1', motivo: 'Não encontrei no endereço' }, mais(10))
    const r1 = reqs(b).find((r) => r.id === 'r1')!
    expect(r1).toMatchObject({ status: 'falta', qtdFalta: 3 })
    expect((b.saldosEndereco as Registro[])[0].bloqueadoAteContagem).toBe(true)
    const inv = reqs(b).find((r) => r.tipoOperacao === 'inventario')
    expect(inv).toMatchObject({ origemCodigo: 'A-01-01', quantidade: null, contagemCega: true, prioridade: 1 })
    expect((b.pedidosVenda as Registro[])[0].avisoLogistica).toMatch(/Falta na separação/)
    // Bloqueado: nova alocação pula o picking.
    expect(alocarSeparacao(b, (b.produtos as Registro[])[0], 1)[0].endereco).toBe('P-01-01')

    acao(b, id, 'bipar', { valor: '789002' }, mais(20))
    acao(b, id, 'concluir', { volumes: 1 }, mais(30))
    // Com item em falta o pedido não é liberado.
    expect((b.pedidosVenda as Registro[])[0].status).toBe('em_separacao')

    expect(() => acao(b, id, 'resolver-falta', { requisicaoId: 'r1', tipo: 'separar_de_novo' }, mais(40))).toThrow(/supervisor/)
    acao(b, id, 'resolver-falta', { requisicaoId: 'r1', tipo: 'separar_de_novo' }, mais(40), chefe, supervisor)
    const nova = reqs(b).filter((r) => r.tipoOperacao === 'separacao' && r.produtoId === 'pa' && r.id !== 'r1')
    expect(nova.map((r) => [r.origemCodigo, r.quantidade])).toEqual([['P-01-01', 3]])
    expect(missoesDe(b)[0].faltas?.[0].resolucao?.tipo).toBe('separar_de_novo')

    // Inventário concluído: define o saldo e desbloqueia.
    inv!.qtdExecutada = 1
    aoConcluirRequisicaoEndereco(b, inv!, chefe)
    expect(saldoNoEndereco(b, 'pa', 'A-01-01')).toBe(1)
    expect((b.saldosEndereco as Registro[])[0].bloqueadoAteContagem).toBe(false)
  })
})

describe('Separação — supervisor, lote e conferência', () => {
  beforeEach(() => {
    tirarPresenca('f1')
    tirarPresenca('f2')
  })

  it('supervisor devolve à fila e passa para outra pessoa; o tempo de quem saiu fica guardado', () => {
    const b = banco([req('r1', 1, { quantidade: 2, endereco: null })])
    const id = iniciar(b)
    acao(b, id, 'bipar', { valor: '789001' }, mais(30))
    expect(() => acao(b, id, 'devolver', { motivo: 'Saiu' }, mais(40))).toThrow(/supervisor/)
    expect(() => acao(b, id, 'devolver', {}, mais(40), chefe, supervisor)).toThrow(/motivo/)
    acao(b, id, 'devolver', { motivo: 'Coletor quebrou' }, mais(40), chefe, supervisor)
    const m = missoesDe(b)[0]
    expect(m).toMatchObject({ status: 'aguardando', responsavelId: null, tempoAnteriorSeg: 35 })
    expect(reqs(b)[0].qtdExecutada).toBe(1)

    marcarPresenca('f2', mais(41).getTime())
    acao(b, id, 'passar', { pessoaId: 'f2', motivo: 'Cobrir a Ana' }, mais(41), chefe, supervisor)
    expect(m).toMatchObject({ status: 'convocada', responsavelId: 'f2' })
    expect(m.reatribuicoes).toHaveLength(2)
    acao(b, id, 'aceitar', {}, mais(45), beto)
    acao(b, id, 'bipar', { valor: '789001' }, mais(55), beto)
    acao(b, id, 'concluir', { volumes: 1 }, mais(60), beto)
    // Missão trocada de mãos não entra no % no prazo.
    expect(m).toMatchObject({ status: 'concluida', noPrazo: null, tempoLiquidoSeg: 50 })
  })

  it('lote: pedidos pequenos vão juntos, uma caixa (letra) por pedido', () => {
    const b = banco(
      [req('r1', 1, { endereco: null }), req('r2', 2, { pedido: 'p2', numeroPedido: 8, produtoId: 'pb', endereco: null })],
      { metasSeparacao: { loteMaxPedidos: 2, loteMaxItens: 3 } }
    )
    vende(b, 1)
    const id = iniciar(b)
    const m = missoesDe(b).find((x) => x.id === id)!
    expect(missoesDe(b)).toHaveLength(1)
    expect(m.pedidos?.map((p) => [p.numero, p.letra])).toEqual([
      [7, 'A'],
      [8, 'B'],
    ])
    acao(b, id, 'bipar', { valor: '789001' }, mais(10))
    acao(b, id, 'bipar', { valor: '789002' }, mais(15))
    expect(() => acao(b, id, 'concluir', { volumes: { p1: 1 } }, mais(20))).toThrow(/caixa B/)
    acao(b, id, 'concluir', { volumes: { p1: 1, p2: 2 } }, mais(20))
    expect((b.pedidosVenda as Registro[]).map((p) => (p.separacao as Registro).caixa)).toEqual(['A', 'B'])
    expect((b.pedidosVenda as Registro[]).every((p) => p.status === 'separado')).toBe(true)
  })

  it('conferência às cegas: outra pessoa confere; divergência segura o pedido até recontar', () => {
    const b = banco([req('r1', 1, { quantidade: 2, endereco: null })], {
      metasSeparacao: { exigirConferencia: true },
      // A expedição e a vaga vêm de Endereços (área pronta do local).
      enderecosWms: [
        { id: 'exp', localId: 'local-a', area: 'expedicao', codigo: 'EXP', codigoCompleto: 'A-EXP', status: 'ativo' },
        { id: 'vaga', localId: 'local-a', area: 'expedicao', vaga: '01', codigo: 'EXP-01', codigoCompleto: 'A-EXP-01', status: 'ativo' },
      ],
    })
    vende(b, 2)
    const id = iniciar(b)
    acao(b, id, 'bipar', { valor: '789001', quantidade: 2 }, mais(10))
    expect(() => acao(b, id, 'concluir', { volumes: 1 }, mais(20))).toThrow(/etiqueta da expedição/)
    expect(() => acao(b, id, 'concluir', { volumes: 1, areaExpedicao: 'A-REC' }, mais(20))).toThrow(/ÁREA INCORRETA/)
    acao(b, id, 'concluir', { volumes: 1, areaExpedicao: 'aexp01' }, mais(20))
    expect(missoesDe(b)[0].areaExpedicao).toBe('A-EXP-01')
    expect((b.pedidosVenda as Registro[])[0].status).toBe('em_separacao')

    expect(() => acao(b, id, 'conferencia-iniciar', {}, mais(30))).toThrow(/própria/)
    acao(b, id, 'conferencia-iniciar', {}, mais(30), beto)
    const cega = acao(b, id, 'conferencia-bipar', { valor: '789001' }, mais(35), beto)
    expect((cega.corpo as { conferencia: { itens: { separado: number | null }[] } }).conferencia.itens[0].separado).toBeNull()
    expect(() => acao(b, id, 'conferencia-bipar', { valor: '999' }, mais(36), beto)).toThrow(/FORA DA SEPARAÇÃO/)
    acao(b, id, 'conferencia-finalizar', {}, mais(40), beto)
    expect(missoesDe(b)[0].conferencia).toMatchObject({ status: 'divergente', divergencias: [{ separado: 2, conferido: 1 }] })
    expect((b.pedidosVenda as Registro[])[0].status).toBe('em_separacao')

    acao(b, id, 'conferencia-recontar', {}, mais(50), beto)
    acao(b, id, 'conferencia-bipar', { valor: '789001', quantidade: 2 }, mais(55), beto)
    acao(b, id, 'conferencia-finalizar', {}, mais(60), beto)
    expect(missoesDe(b)[0].conferencia?.status).toBe('aprovada')
    expect((b.pedidosVenda as Registro[])[0].status).toBe('separado')
  })

  it('quem separou confere só quando é a única pessoa do depósito trabalhando no dia', () => {
    const b = banco([req('r1', 1, { quantidade: 1, endereco: null })], {
      metasSeparacao: { exigirConferencia: true },
      registrosPonto: [{ id: 'rp1', funcionarioId: 'f1', data: hojeLocal(), batidas: ['08:00'] }],
    })
    const id = iniciar(b)
    acao(b, id, 'bipar', { valor: '789001' }, mais(10))
    acao(b, id, 'concluir', { volumes: 1 }, mais(20))
    // Só a Ana bateu ponto hoje: ela mesma confere, e fica registrado o motivo.
    expect(unicaPessoaTrabalhandoHoje(b, 'f1')).toBe(true)
    acao(b, id, 'conferencia-iniciar', {}, mais(30))
    expect(missoesDe(b)[0].conferencia?.conferidaPorQuemSeparou?.motivo).toMatch(/nica pessoa/)
    acao(b, id, 'conferencia-bipar', { valor: '789001' }, mais(35))
    acao(b, id, 'conferencia-finalizar', {}, mais(40))
    expect(missoesDe(b)[0].conferencia?.status).toBe('aprovada')

    // O Beto também bateu ponto: volta a exigir outra pessoa.
    ;(b.registrosPonto as Registro[]).push({ id: 'rp2', funcionarioId: 'f2', data: hojeLocal(), batidas: ['08:05'] })
    expect(unicaPessoaTrabalhandoHoje(b, 'f1')).toBe(false)
    // Sem ponto de ninguém no dia, não dá para afirmar que está sozinha.
    b.registrosPonto = []
    expect(unicaPessoaTrabalhandoHoje(b, 'f1')).toBe(false)
    // Equipe de uma pessoa só.
    b.funcionarios = [(b.funcionarios as Registro[])[0]]
    expect(unicaPessoaTrabalhandoHoje(b, 'f1')).toBe(true)
  })
})

describe('Separação — valor bruto da missão e custo do picking', () => {
  const missao = (extra: Record<string, unknown>) => ({
    id: 'm1',
    numero: 1,
    status: 'concluida',
    requisicaoIds: ['r1', 'r2', 'r3'],
    responsavelId: 'f1',
    responsavelNome: 'Ana Separadora',
    aceitaEm: T0.toISOString(),
    concluidaEm: mais(3600).toISOString(),
    tempoLiquidoSeg: 3600,
    pausas: [],
    recusas: [],
    erros: [],
    leiturasCertas: 0,
    ...extra,
  })
  const montar = (extra: Record<string, unknown> = {}) =>
    banco(
      [
        { ...req('r1', 1, { quantidade: 10 }), status: 'concluida', qtdExecutada: 10 },
        // Falta parcial: conta só o que foi separado.
        { ...req('r2', 2, { produtoId: 'pb', quantidade: 4 }), status: 'falta', qtdExecutada: 3 },
        // Cancelada não entra.
        { ...req('r3', 3, { quantidade: 5 }), status: 'cancelada', qtdExecutada: 5 },
      ],
      {
        pedidosVenda: [
          {
            id: 'p1',
            numero: 7,
            status: 'separado',
            total: 999,
            itens: [
              { produtoId: 'pa', codigo: 'TIN-1', quantidade: 20, precoUnitario: 12.5, percentualDesconto: 10, total: 225 },
              { codigo: 'CAB-1', quantidade: 4, precoUnitario: 2, total: 8 },
            ],
          },
        ],
        missoesSeparacao: [missao({})],
        ...extra,
      }
    )
  const indicadores = (b: Banco, acesso: { supervisor: boolean; verEquipe: boolean }, usuario = chefe) => {
    const dia = hojeLocal(T0)
    return tratarMissoesSeparacao(b, 'GET', ['missoes-separacao', 'indicadores'], new URLSearchParams({ de: dia, ate: dia }), {}, usuario, acesso, mais(4000)).corpo as {
      equipe: Record<string, unknown> | null
      operadores: Record<string, unknown>[]
      metas: { custoHoraSeparacao: number }
    }
  }

  it('soma quantidade separada × preço de tabela, sem desconto, só dos itens da missão', () => {
    const b = montar()
    expect(valorBrutoDaMissao(b, missoesDe(b)[0])).toBe(10 * 12.5 + 3 * 2)
    // Pedido que não existe mais: sem valor.
    ;(b.pedidosVenda as Registro[]).length = 0
    expect(valorBrutoDaMissao(b, missoesDe(b)[0])).toBeNull()
  })

  it('o painel calcula o R$/hora das missões antigas e o custo do picking para o supervisor', () => {
    const b = montar({ metasSeparacao: { custoHoraSeparacao: 13.1 } })
    const r = indicadores(b, supervisor)
    expect(r.equipe).toMatchObject({ valorBruto: 131, valorPorHora: 131, custoPicking: 13.1, custoPickingPct: 10 })
    expect(r.operadores.find((o) => o.pessoaId === 'f1')).toMatchObject({ valorBruto: 131, valorPorHora: 131 })
    expect(r.metas.custoHoraSeparacao).toBe(13.1)
  })

  it('quem não é supervisor não recebe o custo da hora nem o custo do picking', () => {
    const b = montar({ metasSeparacao: { custoHoraSeparacao: 13.1 } })
    const r = indicadores(b, operador, ana)
    expect(r.metas.custoHoraSeparacao).toBe(0)
    expect(r.operadores.find((o) => o.pessoaId === 'f1')).toMatchObject({ valorBruto: 131, custoPicking: null, custoPickingPct: null })
  })

  it('ao concluir, a missão guarda o valor bruto', () => {
    const b = banco([req('r1', 1, { quantidade: 2 })], {
      pedidosVenda: [{ id: 'p1', numero: 7, status: 'em_separacao', itens: [{ produtoId: 'pa', codigo: 'TIN-1', quantidade: 2, precoUnitario: 40 }] }],
    })
    tirarPresenca('f1')
    const id = iniciar(b)
    acao(b, id, 'bipar', { valor: 'A-01-01' }, mais(10))
    acao(b, id, 'bipar', { valor: '789001', quantidade: '2', digitado: true }, mais(20))
    const fim = acao(b, id, 'concluir', { volumes: 1 }, mais(30))
    expect(fim.status ?? 200).toBe(200)
    expect(missoesDe(b)[0].valorBruto).toBe(80)
  })
})
