import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/servidor/acessos', () => ({
  senhaConfere: () => true,
  montarPerfilPessoa: (_: unknown, f: { telas?: string[] }) => ({ ehAdmin: false, paginasPermitidas: (f.telas ?? []).map((chave) => ({ chave })) }),
}))

import type { Banco, Registro } from '@/lib/servidor/banco-json'
import { montarCargas, tratarCargas, tratarVeiculos, type AcessoCargas, type Carga } from '@/lib/servidor/cargas'
import { atualizarChamadas, marcarVisto, tratarChamadas, type Chamada } from '@/lib/servidor/chamadas-logistica'
import { painelDaLogistica, pedidosDaTela } from '@/lib/servidor/painel-logistica'

const T0 = new Date(2026, 11, 22, 10, 0, 0)
const HOJE = '2026-12-22'
const caio: Registro = { id: 'm1', nome: 'Caio' }
const ana: Registro = { id: 'f1', nome: 'Ana' }
const SEM: AcessoCargas = { gestao: false, saida: false, confirmar: false, consulta: false, deposito: false, motorista: false }
const GESTAO = { ...SEM, gestao: true, saida: true, confirmar: true, consulta: true }
const DEPOSITO = { ...SEM, deposito: true }
const MOTORISTA = { ...SEM, motorista: true }

const pedido = (n: number, extra: Record<string, unknown> = {}) => ({
  id: `p${n}`,
  numero: n,
  clienteNome: `Cliente ${n}`,
  vendedorId: 'v1',
  status: 'separado',
  prazoEntrega: 'entregar',
  createdAt: '2026-12-20T10:00:00Z',
  agendamento: { data: HOJE, periodo: 'manha' },
  separacao: { volumes: 2 },
  endereco: { logradouro: 'Rua A', numero: '1', bairro: 'Centro', cidade: 'Brasília', uf: 'DF' },
  itens: [{ id: `i${n}`, produtoId: 'pa', quantidade: 5 }],
  ...extra,
})

function banco(extra: Record<string, unknown> = {}): Banco {
  const acesso = { habilitado: true }
  return {
    cargos: [
      { id: 'c1', nome: 'Depósito', funcoes: ['separacao', 'carregamento'] },
      { id: 'c2', nome: 'Motorista', funcoes: ['entrega'] },
      { id: 'c3', nome: 'Vendas', funcoes: [] },
    ],
    funcionarios: [
      { id: 'f1', nome: 'Ana', cargoId: 'c1', acesso, telas: ['separacao'] },
      { id: 'm1', nome: 'Caio', cargoId: 'c2', acesso, telas: ['minhas-entregas'] },
      { id: 'v1', nome: 'Vera', cargoId: 'c3', acesso, telas: ['orcamentos'] },
    ],
    tiposVeiculo: [{ id: 't1', nome: 'Van', pesoMaximoKg: 1000, ativo: true }],
    veiculos: [{ id: 'v-van', placa: 'ABC1D23', tipoVeiculoId: 't1', motoristaId: 'm1', capacidadeKg: null, ativo: true }],
    produtos: [{ id: 'pa', sku: 'TIN-1', nomeVenda: 'Tinta', estoque: 100, pesoKg: 10 }],
    pedidosVenda: [],
    requisicoes: [],
    registrosPonto: [],
    parametrosLogistica: { comprovanteEntrega: 'nome' },
    ...extra,
  } as unknown as Banco
}
const cargas = (b: Banco) => b.cargas as unknown as Carga[]
const post = (b: Banco, caminho: string[], corpo: Record<string, unknown>, quem: Registro, acesso: AcessoCargas) => tratarCargas(b, 'POST', ['cargas', ...caminho], corpo, quem, acesso, T0)
const doPedido = (b: Banco, n: number) => (b.pedidosVenda as unknown as Registro[]).find((p) => p.id === `p${n}`)!
const estoque = (b: Banco) => (b.produtos as unknown as Registro[])[0].estoque

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(T0)
  return () => vi.useRealTimers()
})

describe('montagem', () => {
  it('junta os pedidos do período num veículo com motorista e não repete na volta seguinte', () => {
    const b = banco({ pedidosVenda: [pedido(1), pedido(2, { status: 'em_separacao' }), pedido(3, { agendamento: null }), pedido(4, { prazoEntrega: 'a_retirar' })] })
    montarCargas(b, T0)
    montarCargas(b, T0)
    expect(cargas(b)).toHaveLength(1)
    expect(cargas(b)[0]).toMatchObject({ status: 'montada', veiculoId: 'v-van', motoristaId: 'm1', turno: 'manha' })
    expect(cargas(b)[0].paradas.map((p) => p.pedidoId)).toEqual(['p1', 'p2'])
  })
  it('pedido remarcado sai da carga; sem pedidos ela é cancelada', () => {
    const b = banco({ pedidosVenda: [pedido(1)] })
    montarCargas(b, T0)
    doPedido(b, 1).agendamento = { data: '2026-12-29' }
    montarCargas(b, T0)
    expect(cargas(b)[0].status).toBe('cancelada')
    expect(cargas(b)[1]).toMatchObject({ data: '2026-12-29', status: 'montada' })
  })
  it('entrega atrasada sai hoje', () => {
    const b = banco({ pedidosVenda: [pedido(1, { agendamento: { data: '2026-12-20' } })] })
    montarCargas(b, T0)
    expect(cargas(b)[0].data).toBe(HOJE)
  })
  it('tirar o pedido da carga não o devolve para a mesma', () => {
    const b = banco({ pedidosVenda: [pedido(1), pedido(2)] })
    montarCargas(b, T0)
    post(b, [cargas(b)[0].id, 'tirar'], { pedidoId: 'p2' }, ana, GESTAO)
    montarCargas(b, T0)
    expect(cargas(b)).toHaveLength(2)
    expect(cargas(b)[0].paradas.map((p) => p.pedidoId)).toEqual(['p1'])
    expect(cargas(b)[1].aviso).toContain('outra viagem')
  })
})

describe('do carregamento à entrega', () => {
  function carregada() {
    const b = banco({ pedidosVenda: [pedido(1), pedido(2)] })
    montarCargas(b, T0)
    const { id } = cargas(b)[0]
    for (const codigo of ['1-V1', '1-V2', '2']) post(b, [id, 'ler'], { codigo }, ana, DEPOSITO)
    return { b, id }
  }
  it('confere volume por volume e termina no último', () => {
    const { b, id } = carregada()
    expect(cargas(b)[0].status).toBe('carregando')
    expect(() => post(b, [id, 'ler'], { codigo: '1-V1' }, ana, DEPOSITO)).toThrow(/VOLUME REPETIDO/)
    expect(() => post(b, [id, 'ler'], { codigo: '99-V1' }, ana, DEPOSITO)).toThrow(/OUTRA CARGA/)
    expect(() => post(b, [id, 'ler'], { codigo: '2', quantidade: 2 }, ana, DEPOSITO)).toThrow(/A MAIS/)
    expect(() => post(b, [id, 'sair'], {}, caio, MOTORISTA)).toThrow(/não terminou/)
    post(b, [id, 'ler'], { codigo: '2-V2' }, ana, DEPOSITO)
    expect(cargas(b)[0]).toMatchObject({ status: 'carregada', carregadorNome: 'Ana' })
  })
  it('a saída baixa o estoque, a entrega conclui e a que voltou devolve o estoque e pede outra data', () => {
    const { b, id } = carregada()
    post(b, [id, 'ler'], { codigo: '2' }, ana, DEPOSITO)
    post(b, [id, 'sair'], {}, caio, MOTORISTA)
    expect(estoque(b)).toBe(90)
    expect(doPedido(b, 1)).toMatchObject({ status: 'saiu_para_entrega', entrega: { entregadorId: 'm1', cargaNumero: 1 } })
    expect(() => post(b, ['entregas', 'p1', 'entregue'], { recebidoPor: '' }, caio, MOTORISTA)).toThrow(/quem recebeu/)
    expect(() => post(b, ['entregas', 'p1', 'entregue'], { recebidoPor: 'José' }, ana, MOTORISTA)).toThrow(/Só quem saiu/)
    post(b, ['entregas', 'p1', 'entregue'], { recebidoPor: 'José' }, caio, MOTORISTA)
    expect(doPedido(b, 1).status).toBe('entregue')
    expect(() => post(b, [id, 'voltei'], {}, caio, MOTORISTA)).toThrow(/sem resultado/)
    post(b, ['entregas', 'p2', 'nao-entregue'], { motivo: 'Cliente ausente' }, caio, MOTORISTA)
    expect(estoque(b)).toBe(95)
    expect(doPedido(b, 2)).toMatchObject({ status: 'separado', agendamento: null, estoqueBaixado: false })
    post(b, [id, 'voltei'], {}, caio, MOTORISTA)
    expect(cargas(b)[0].status).toBe('encerrada')
    marcarVisto('v1', T0.getTime())
    atualizarChamadas(b, T0)
    expect((b.chamadasLogistica as unknown as Chamada[]).find((c) => c.tipo === 'reagendar')).toMatchObject({ pessoaId: 'v1', refId: 'p2' })
  })
  it('com foto obrigatória, não aceita só o nome', () => {
    const { b, id } = carregada()
    b.parametrosLogistica = { comprovanteEntrega: 'nome_foto' }
    post(b, [id, 'ler'], { codigo: '2' }, ana, DEPOSITO)
    post(b, [id, 'sair'], {}, caio, MOTORISTA)
    expect(() => post(b, ['entregas', 'p1', 'entregue'], { recebidoPor: 'José' }, caio, MOTORISTA)).toThrow(/foto/)
  })
  it('sem estoque para um pedido, a carga inteira fica', () => {
    const { b, id } = carregada()
    post(b, [id, 'ler'], { codigo: '2' }, ana, DEPOSITO)
    ;(b.produtos as unknown as Registro[])[0].estoque = 7
    expect(() => post(b, [id, 'sair'], {}, caio, MOTORISTA)).toThrow(/não pode sair/)
    expect(estoque(b)).toBe(7)
  })
})

describe('o sistema chama quem carrega e o motorista', () => {
  it('carga separada chama o carregamento; carregada chama o motorista dela', () => {
    const b = banco({ pedidosVenda: [pedido(1)] })
    montarCargas(b, T0)
    marcarVisto('f1', T0.getTime())
    marcarVisto('m1', T0.getTime())
    atualizarChamadas(b, T0)
    const abertas = () => (b.chamadasLogistica as unknown as Chamada[]).filter((c) => c.status !== 'encerrada')
    expect(abertas()).toMatchObject([{ tipo: 'carregar', pessoaId: 'f1' }])
    post(b, [cargas(b)[0].id, 'ler'], { codigo: '1', quantidade: 2 }, ana, DEPOSITO)
    atualizarChamadas(b, T0)
    expect(abertas()).toMatchObject([{ tipo: 'motorista', pessoaId: 'm1' }])
    tratarChamadas(b, 'POST', ['chamadas-logistica', abertas()[0].id, 'aceitar'], {}, caio, { supervisor: false }, T0)
    expect(cargas(b)[0].motoristaId).toBe('m1')
  })
})

describe('telas', () => {
  it('cada pedido diz com quem está', () => {
    const b = banco({ pedidosVenda: [pedido(1), pedido(2, { status: 'aguardando_separacao', prazoEntrega: 'a_retirar' }), pedido(3, { status: 'aguardando_separacao', agendamento: null })] })
    montarCargas(b, T0)
    const lista = pedidosDaTela(b, T0).pedidos
    expect(lista.map((p) => [p.id, p.comQuem])).toEqual([
      ['p1', 'Carga nº 1'],
      ['p2', 'Cliente'],
      ['p3', 'Vera'],
    ])
    expect(lista[0].codigos).toEqual(['1-V1', '1-V2'])
  })
  it('painel mostra a entrega atrasada e a equipe', () => {
    const b = banco({ pedidosVenda: [pedido(1, { agendamento: { data: '2026-12-20' } })] })
    const p = painelDaLogistica(b, T0)
    expect(p.excecoes.map((e) => e.id)).toContain('atrasada-p1')
    expect(p.equipe.map((e) => e.nome)).toEqual(expect.arrayContaining(['Ana', 'Caio']))
  })
})

describe('cadastro de veículos', () => {
  it('confere placa, repetição e motorista', () => {
    const b = banco()
    const criar = (corpo: Record<string, unknown>) => tratarVeiculos(b, 'POST', ['veiculos'], { tipoVeiculoId: 't1', ...corpo })
    expect(() => criar({ placa: 'AB1' })).toThrow(/Placa/)
    expect(() => criar({ placa: 'abc-1d23' })).toThrow(/Já existe/)
    expect(() => criar({ placa: 'XYZ1234', motoristaId: 'f1' })).toThrow(/função Entrega/)
    expect(criar({ placa: 'xyz-1234', motoristaId: 'm1' }).corpo).toMatchObject({ veiculo: { placa: 'XYZ1234' } })
  })
})
