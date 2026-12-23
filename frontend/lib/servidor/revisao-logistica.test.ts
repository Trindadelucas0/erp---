import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/servidor/acessos', () => ({
  senhaConfere: () => true,
  montarPerfilPessoa: (_: unknown, f: { telas?: string[] }) => ({ ehAdmin: false, paginasPermitidas: (f.telas ?? []).map((chave) => ({ chave })) }),
}))

import type { Banco, Registro } from '@/lib/servidor/banco-json'
import { montarCargas, tratarCargas, type AcessoCargas, type Carga } from '@/lib/servidor/cargas'
import { atualizarChamadas, marcarVisto, type Chamada } from '@/lib/servidor/chamadas-logistica'
import { painelDaLogistica } from '@/lib/servidor/painel-logistica'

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

import { convocarEquipe } from '@/lib/servidor/convocacao'
import { agendarEntrega, tratarLogistica } from '@/lib/servidor/logistica'
import { marcarPresenca, tratarMissoesSeparacao } from '@/lib/servidor/missoes-separacao'
import { guardarSobraDaExpedicao } from '@/lib/servidor/recebimento-compras'
import { voltaDoRelogio } from '@/lib/servidor/relogio-logistica'
import { distribuirTarefasLivres, tratarTarefasLivres } from '@/lib/servidor/tarefas-livres'

const abertas = (b: Banco) => ((b.chamadasLogistica ?? []) as unknown as Chamada[]).filter((c) => c.status !== 'encerrada')
const depois = (min: number) => new Date(T0.getTime() + min * 60_000)
const naRua = () => {
  const b = banco({ pedidosVenda: [pedido(1)] })
  montarCargas(b, T0)
  const id = cargas(b)[0].id
  post(b, [id, 'ler'], { codigo: '1', quantidade: 2 }, ana, DEPOSITO)
  post(b, [id, 'sair'], {}, caio, MOTORISTA)
  return b
}

describe('revisão da logística: estoque e cargas', () => {
  it('não entregue com devolução pedida na rua: tudo volta ao estoque, uma vez só', () => {
    const b = naRua()
    expect(estoque(b)).toBe(95)
    b.devolucoesVenda = [{ id: 'd1', pedidoId: 'p1', status: 'solicitada', itens: [{ itemId: 'i1', quantidade: 3 }] }] as never
    post(b, ['entregas', 'p1', 'nao-entregue'], { motivo: 'Cliente ausente' }, caio, MOTORISTA)
    expect(estoque(b)).toBe(100)
    expect((b.devolucoesVenda as unknown as Registro[])[0].estoqueJaVoltou).toBe(true)
  })

  it('devolução que já deu baixa não volta de novo', () => {
    const b = naRua()
    b.devolucoesVenda = [{ id: 'd1', pedidoId: 'p1', status: 'recebida', itens: [{ itemId: 'i1', quantidade: 3 }] }] as never
    post(b, ['entregas', 'p1', 'nao-entregue'], { motivo: 'Cliente ausente' }, caio, MOTORISTA)
    expect(estoque(b)).toBe(97)
  })

  it('tirar da carga o pedido que faltava ler termina o carregamento', () => {
    const b = banco({ pedidosVenda: [pedido(1), pedido(2)] })
    montarCargas(b, T0)
    const id = cargas(b)[0].id
    post(b, [id, 'ler'], { codigo: '1', quantidade: 2 }, ana, DEPOSITO)
    post(b, [id, 'tirar'], { pedidoId: 'p2' }, ana, GESTAO)
    expect(cargas(b)[0].status).toBe('carregada')
    post(b, [id, 'sair'], {}, caio, MOTORISTA)
    expect(cargas(b)[0].status).toBe('na_rua')
  })

  it('entrega remarcada depois de carregada não sai hoje e avisa para tirar do veículo', () => {
    const b = banco({ pedidosVenda: [pedido(1), pedido(2)] })
    montarCargas(b, T0)
    const id = cargas(b)[0].id
    post(b, [id, 'ler'], { codigo: '1', quantidade: 2 }, ana, DEPOSITO)
    post(b, [id, 'ler'], { codigo: '2', quantidade: 2 }, ana, DEPOSITO)
    doPedido(b, 2).agendamento = { data: '2026-12-28', periodo: 'manha' }
    const r = post(b, [id, 'sair'], {}, caio, MOTORISTA).corpo as { avisos: string[] }
    expect(r.avisos.join(' ')).toMatch(/Tire do veículo: pedido nº 2/)
    expect(doPedido(b, 2).status).toBe('separado')
    expect(doPedido(b, 1).status).toBe('saiu_para_entrega')
  })

  it('a escolha de não usar veículo não é desfeita pelo relógio', () => {
    const b = banco({ pedidosVenda: [pedido(1)] })
    montarCargas(b, T0)
    const id = cargas(b)[0].id
    tratarCargas(b, 'PUT', ['cargas', id], { veiculoId: null }, ana, GESTAO, T0)
    montarCargas(b, T0)
    expect(cargas(b)[0].veiculoId).toBeNull()
  })
})

describe('revisão da logística: chamadas', () => {
  const sol = { id: 's1', nome: 'Sol', cargoId: 'c3', acesso: { habilitado: true }, telas: ['indicadores-separacao', 'entregas'] }

  it('vendedor que não abriu o sistema: o supervisor é avisado e pode escolher outra pessoa', () => {
    const b = banco({ pedidosVenda: [pedido(1, { status: 'aguardando_separacao', agendamento: null })] })
    ;(b.funcionarios as unknown as Registro[]).push(sol as never)
    for (const m of [0, 31]) {
      vi.setSystemTime(depois(m))
      marcarVisto('s1', depois(m).getTime())
      atualizarChamadas(b, depois(m))
    }
    expect(abertas(b).find((c) => c.tipo === 'supervisor')?.pessoaId).toBe('s1')
    const x = painelDaLogistica(b, depois(31)).excecoes.find((e) => e.titulo.startsWith('Combinar a data'))
    expect(x?.acao).toMatchObject({ tipo: 'escolher', candidatos: [{ id: 'v1' }, { id: 's1' }] })
  })

  it('função que só existe em quem saiu da empresa não trava o carregamento', () => {
    const b = banco({ pedidosVenda: [pedido(1)] })
    const pessoas = b.funcionarios as unknown as Registro[]
    pessoas[0].ativo = false
    pessoas.push({ id: 'f2', nome: 'Beto', cargoId: 'c3', acesso: { habilitado: true }, telas: ['separacao'] } as never)
    montarCargas(b, T0)
    marcarVisto('f2', T0.getTime())
    atualizarChamadas(b, T0)
    expect(abertas(b).find((c) => c.tipo === 'carregar')?.pessoaId).toBe('f2')
  })

  it('pedido muito antigo não chama ninguém: aparece no painel', () => {
    const b = banco({ pedidosVenda: [pedido(1, { prazoEntrega: 'no_ato', createdAt: '2026-10-01T10:00:00Z' })] })
    atualizarChamadas(b, T0)
    expect(abertas(b)).toHaveLength(0)
    expect(painelDaLogistica(b, T0).excecoes.map((e) => e.id)).toContain('antigos')
  })

  it('quem confere não recebe missão; conferência largada chama outra pessoa, do zero', () => {
    const missao = { id: 'ms', numero: 1, status: 'concluida', responsavelId: 'm1', responsavelNome: 'Caio', conferencia: { status: 'em_andamento', conferenteId: 'f1', conferenteNome: 'Ana', iniciadaEm: T0.toISOString(), contado: { pa: 1 }, divergencias: [] }, requisicaoIds: [], recusas: [], pausas: [] }
    const b = banco({
      missoesSeparacao: [missao],
      requisicoes: [{ id: 'q1', numero: 1, tipoOperacao: 'separacao', status: 'pendente', prioridade: 3, pedidoVendaId: 'p9', produtoId: 'pa', quantidade: 1, qtdExecutada: 0, responsavelId: null, eventos: [], createdAt: T0.toISOString() }],
    })
    ;(b.funcionarios as unknown as Registro[]).push({ id: 'f2', nome: 'Beto', cargoId: 'c3', acesso: { habilitado: true }, telas: ['separacao'] } as never)
    marcarPresenca('f1', T0.getTime())
    expect(convocarEquipe(b, T0).missoes).toBe(0)
    vi.setSystemTime(depois(31))
    marcarVisto('f2', depois(31).getTime())
    atualizarChamadas(b, depois(31))
    expect(abertas(b).find((c) => c.tipo === 'conferencia')?.pessoaId).toBe('f2')
    tratarMissoesSeparacao(b, 'POST', ['missoes-separacao', 'ms', 'conferencia-iniciar'], new URLSearchParams(), {}, { id: 'f2', nome: 'Beto' }, false as never)
    expect(missao.conferencia).toMatchObject({ conferenteId: 'f2', contado: {} })
  })
})

describe('revisão da logística: balcão, encomenda e tarefas', () => {
  it('cliente no balcão passa na frente mesmo se a encomenda já ia ser separada antes', () => {
    const b = banco({ pedidosVenda: [pedido(1, { prazoEntrega: 'encomenda', status: 'aguardando_separacao', agendamento: null, separacaoAntecipada: true })] })
    tratarLogistica(b, 'POST', ['logistica', 'pedidos', 'p1', 'cliente-chegou'], new URLSearchParams(), {}, ana)
    const comCliente = (b.requisicoes as unknown as Registro[])[0].prioridade as number
    const b2 = banco({ parametrosLogistica: { inicioEncomenda: 'mercadoria_chegar' }, pedidosVenda: [pedido(1, { prazoEntrega: 'encomenda', status: 'aguardando_separacao', agendamento: null })] })
    voltaDoRelogio(b2, T0)
    expect(comCliente).toBeLessThan((b2.requisicoes as unknown as Registro[])[0].prioridade as number)
  })

  it('a encomenda vendida depois não agenda com a mercadoria da primeira', () => {
    const e = (n: number, dia: string) => pedido(n, { prazoEntrega: 'encomenda', valorFrete: 20, status: 'aguardando_separacao', agendamento: null, createdAt: dia })
    const b = banco({ produtos: [{ id: 'pa', nomeVenda: 'Tinta', estoque: 5 }], pedidosVenda: [e(1, '2026-12-15T10:00:00Z'), e(2, '2026-12-16T10:00:00Z')] })
    expect(() => agendarEntrega(b, doPedido(b, 2), { data: '2026-12-28' }, ana)).toThrow()
    agendarEntrega(b, doPedido(b, 1), { data: '2026-12-28' }, ana)
    expect(doPedido(b, 1).prazoEntrega).toBe('entregar')
  })

  it('retirada separada pelo sistema antigo tem saída no totem', () => {
    const b = banco({ pedidosVenda: [pedido(1, { prazoEntrega: 'a_retirar', agendamento: null })] })
    tratarLogistica(b, 'POST', ['logistica', 'retirada', 'p1'], new URLSearchParams(), {}, ana)
    expect(doPedido(b, 1).retiradaSolicitadaEm).toBeTruthy()
  })

  it('sobra de encomenda cancelada sai da expedição, uma vez só', () => {
    const b = banco({
      enderecosWms: [{ id: 'e1', codigoCompleto: 'EXP-1', tipo: 'expedicao' }],
      saldosEndereco: [{ id: 's', produtoId: 'pa', endereco: 'EXP-1', quantidade: 5 }],
      requisicoes: [{ id: 'q', numero: 1, tipoOperacao: 'armazenagem', destinoSugerido: 'expedicao', status: 'concluida', produtoId: 'pa', destinoCodigo: 'EXP-1', quantidade: 5 }],
    })
    guardarSobraDaExpedicao(b)
    guardarSobraDaExpedicao(b)
    const novas = (b.requisicoes as unknown as Registro[]).slice(1)
    expect(novas.reduce((s, r) => s + Number(r.quantidade), 0)).toBe(5)
    expect(novas[0].origemCodigo).toBe('EXP-1')
  })

  it('tarefa livre de quem foi embora volta para a fila', () => {
    const b = banco()
    tratarTarefasLivres(b, 'POST', ['tarefas-livres'], { oQueFazer: 'Limpar piso do galpão', repetir: 'nao', funcaoIds: [] }, ana, { supervisor: true }, T0)
    const e = (b.tarefasLivresExecucoes as unknown as Registro[])[0]
    Object.assign(e, { status: 'em_execucao', pessoaId: 'f1', pessoaNome: 'Ana', iniciadaEm: T0.toISOString() })
    const rodar = () => distribuirTarefasLivres(b, { livres: [], ocupados: new Set(), todosLivres: true, filaVazia: true }, T0)
    rodar()
    expect(e.status).toBe('em_execucao')
    ;(b.funcionarios as unknown as Registro[])[0].ativo = false
    rodar()
    expect(e).toMatchObject({ status: 'aguardando', pessoaId: null })
  })

  it('um passo com defeito não para os outros do relógio', () => {
    const erro = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const b = banco({ pedidosVenda: [pedido(1)] })
    Object.defineProperty(b, 'contagensGeradasEm', { get: () => { throw new Error('defeito') } })
    voltaDoRelogio(b, T0)
    expect(cargas(b)).toHaveLength(1)
    expect(b.chamadasLogistica).toBeTruthy()
    expect(erro).toHaveBeenCalledOnce()
    erro.mockRestore()
  })
})
