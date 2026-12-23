import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/servidor/acessos', () => ({
  senhaConfere: () => true,
  montarPerfilPessoa: (_: unknown, f: { telas?: string[] }) => ({ ehAdmin: false, paginasPermitidas: (f.telas ?? []).map((chave) => ({ chave })) }),
}))

import type { Banco, Registro } from '@/lib/servidor/banco-json'
import { atualizarChamadas, encomendasQueChegaram, marcarVisto, minhaChamada, tratarChamadas, type Chamada } from '@/lib/servidor/chamadas-logistica'
import { convocarEquipe } from '@/lib/servidor/convocacao'
import { liberarEntregasDoDia, tratarLogistica } from '@/lib/servidor/logistica'
import { marcarPresenca, marcarSinal, tirarPresenca, tratarMissoesSeparacao } from '@/lib/servidor/missoes-separacao'
import { tratarTarefasLivres } from '@/lib/servidor/tarefas-livres'
import type { ExecucaoTarefaLivre } from '@/lib/tarefas-livres'

const T0 = new Date(2026, 11, 22, 10, 0, 0)
const mais = (seg: number) => new Date(T0.getTime() + seg * 1000)
const HOJE = '2026-12-22'
const ana: Registro = { id: 'f1', nome: 'Ana' }
const beto: Registro = { id: 'f2', nome: 'Beto' }
const vera: Registro = { id: 'v1', nome: 'Vera' }

function banco(extra: Record<string, unknown> = {}): Banco {
  const acesso = { habilitado: true }
  return {
    cargos: [
      { id: 'c1', nome: 'Depósito', funcoes: ['separacao'] },
      { id: 'c2', nome: 'Vendas', funcoes: [] },
    ],
    funcionarios: [
      { id: 'f1', nome: 'Ana', cargoId: 'c1', acesso, telas: ['separacao'] },
      { id: 'f2', nome: 'Beto', cargoId: 'c1', acesso, telas: ['separacao'] },
      { id: 'v1', nome: 'Vera', cargoId: 'c2', acesso, telas: ['orcamentos'] },
      { id: 's1', nome: 'Sol', cargoId: 'c2', acesso, telas: ['indicadores-separacao', 'entregas'] },
    ],
    produtos: [{ id: 'pa', sku: 'TIN-1', nomeVenda: 'Tinta', estoque: 0 }],
    pedidosVenda: [],
    requisicoes: [],
    registrosPonto: [],
    ...extra,
  } as unknown as Banco
}

const pedido = (id: string, extra: Record<string, unknown>) => ({
  id,
  numero: Number(id.replace(/\D/g, '')),
  clienteNome: 'Cliente Teste',
  vendedorId: 'v1',
  status: 'aguardando_separacao',
  createdAt: `2026-12-20T1${id.replace(/\D/g, '')}:00:00Z`,
  itens: [{ id: `i-${id}`, produtoId: 'pa', quantidade: 5 }],
  ...extra,
})
const ver = (agora: Date, ...ids: string[]) => ids.forEach((id) => marcarVisto(id, agora.getTime()))
const abertas = (b: Banco) => ((b.chamadasLogistica ?? []) as unknown as Chamada[]).filter((c) => c.status !== 'encerrada')
const agir = (b: Banco, c: Chamada, acao: string, quem: Registro, corpo = {}, agora = T0) => tratarChamadas(b, 'POST', ['chamadas-logistica', c.id, acao], corpo, quem, { supervisor: false }, agora)

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(T0)
  for (const id of ['f1', 'f2', 'v1', 's1']) {
    marcarPresenca(id, 0)
    tirarPresenca(id)
    marcarSinal(id, 0)
    marcarVisto(id, 0)
  }
  return () => vi.useRealTimers()
})

describe('chamadas: o sistema acha quem faz', () => {
  it('entrega sem data chama o vendedor, que agenda na própria chamada', () => {
    const b = banco({ pedidosVenda: [pedido('p1', { prazoEntrega: 'entregar' })] })
    ver(T0, 'v1', 's1')
    atualizarChamadas(b, T0)
    const [c] = abertas(b)
    expect(c).toMatchObject({ tipo: 'agendar_entrega', status: 'oferecida', pessoaId: 'v1' })
    expect(minhaChamada(b, vera, T0).chamada?.id).toBe(c.id)
    agir(b, c, 'agendar', vera, { data: '2026-12-28' })
    expect(abertas(b)).toHaveLength(0)
    expect((b.pedidosVenda as Registro[])[0].agendamento).toMatchObject({ data: '2026-12-28', por: 'Vera' })
  })

  it('escritório sem resposta: chama de novo em 30 min e, sem resposta outra vez, avisa o supervisor', () => {
    const b = banco({ pedidosVenda: [pedido('p1', { prazoEntrega: 'entregar' })] })
    const passo = (seg: number) => {
      ver(mais(seg), 'v1', 's1')
      atualizarChamadas(b, mais(seg))
      return abertas(b).find((c) => c.tipo === 'agendar_entrega')!
    }
    expect(passo(0).status).toBe('oferecida')
    expect(passo(61).status).toBe('aberta')
    expect(passo(20 * 60).status).toBe('aberta')
    expect(passo(32 * 60).status).toBe('oferecida')
    passo(34 * 60)
    passo(34 * 60 + 1)
    expect(abertas(b).find((c) => c.tipo === 'supervisor')).toMatchObject({ pessoaId: 's1' })
  })

  it('conferência chama outra pessoa, nunca quem separou, e passa para a próxima se não aceitar', () => {
    const missao = { id: 'm1', numero: 1, status: 'concluida', responsavelId: 'f1', responsavelNome: 'Ana', conferencia: { status: 'pendente' }, requisicaoIds: [], recusas: [], pausas: [] }
    const b = banco({ missoesSeparacao: [missao] })
    ver(T0, 'f1', 'f2')
    atualizarChamadas(b, T0)
    const [c] = abertas(b)
    expect(c).toMatchObject({ tipo: 'conferencia', pessoaId: 'f2' })
    expect(() => agir(b, c, 'adiar', beto)).toThrow(/não espera/)
    agir(b, c, 'passar', beto)
    expect(abertas(b)[0]).toMatchObject({ status: 'aberta', pessoaId: null })
    missao.conferencia.status = 'em_andamento'
    atualizarChamadas(b, T0)
    expect(abertas(b)).toHaveLength(0)
  })

  it('pedido separado com o cliente na loja chama o balcão; a retirada adiantada só depois que ele chega', () => {
    const b = banco({ pedidosVenda: [pedido('p1', { prazoEntrega: 'a_retirar', status: 'separado', separacaoAntecipada: true })] })
    ver(T0, 's1')
    atualizarChamadas(b, T0)
    expect(abertas(b)).toHaveLength(0)
    const r = tratarLogistica(b, 'POST', ['logistica', 'retirada', 'p1'], new URLSearchParams(), {}, ana).corpo as { mensagem: string }
    expect(r.mensagem).toMatch(/já está separado/)
    expect((b.pedidosVenda as Registro[])[0].chamadaPainel).toBeTruthy()
    atualizarChamadas(b, T0)
    expect(abertas(b)[0]).toMatchObject({ tipo: 'balcao', pessoaId: 's1' })
  })
})

describe('encomenda: começa quando a mercadoria chega', () => {
  it('atende primeiro quem comprou primeiro e não deixa a segunda passar na frente', () => {
    const b = banco({ pedidosVenda: [pedido('p1', { prazoEntrega: 'por_encomenda' }), pedido('p2', { prazoEntrega: 'por_encomenda' })] })
    const produto = (b.produtos as Registro[])[0]
    expect(encomendasQueChegaram(b)).toHaveLength(0)
    produto.estoque = 5
    expect(encomendasQueChegaram(b).map((p) => p.id)).toEqual(['p1'])
    produto.estoque = 10
    expect(encomendasQueChegaram(b).map((p) => p.id)).toEqual(['p1', 'p2'])
    produto.estoque = 4
    expect(encomendasQueChegaram(b)).toHaveLength(0)
  })

  it('sem frete: o vendedor avisa o cliente e a chamada se encerra', () => {
    const b = banco({ pedidosVenda: [pedido('p1', { prazoEntrega: 'por_encomenda' })] })
    ;(b.produtos as Registro[])[0].estoque = 5
    ver(T0, 'v1')
    atualizarChamadas(b, T0)
    const [c] = abertas(b)
    expect(c).toMatchObject({ tipo: 'encomenda_chegou', pessoaId: 'v1' })
    agir(b, c, 'feito', vera)
    expect(abertas(b)).toHaveLength(0)
    expect((b.pedidosVenda as Registro[])[0].clienteAvisadoPor).toBe('Vera')
  })

  it('com frete: não agenda antes de chegar; depois, vira entrega', () => {
    const b = banco({ pedidosVenda: [pedido('p1', { prazoEntrega: 'por_encomenda', valorFrete: 40 })] })
    const agendar = () => tratarLogistica(b, 'PUT', ['logistica', 'pedidos', 'p1', 'agendamento'], new URLSearchParams(), { data: '2026-12-28' }, vera)
    expect(agendar).toThrow(/ainda não chegou/)
    ;(b.produtos as Registro[])[0].estoque = 5
    agendar()
    expect((b.pedidosVenda as Registro[])[0]).toMatchObject({ prazoEntrega: 'entregar', eraEncomenda: true })
  })
})

describe('entregas: a separação começa sozinha no horário', () => {
  it('antes das 06:00 espera; no horário, separa', () => {
    const b = banco({ pedidosVenda: [pedido('p1', { prazoEntrega: 'entregar', agendamento: { data: HOJE } })] })
    ;(b.produtos as Registro[])[0].estoque = 5
    expect(liberarEntregasDoDia(b, new Date(2026, 11, 22, 5, 59))).toBe(0)
    expect(liberarEntregasDoDia(b, new Date(2026, 11, 22, 6, 0))).toBe(1)
  })
})

describe('disponibilidade pelo ponto', () => {
  const comPonto = (batidas: string[]) =>
    banco({
      registrosPonto: [{ id: 'r1', data: HOJE, funcionarioId: 'f1', batidas }],
      requisicoes: [{ id: 'q1', numero: 1, tipoOperacao: 'separacao', status: 'disponivel', prioridade: 3, pedidoVendaId: 'p9', produtoId: 'pa', quantidade: 1, qtdExecutada: 0, responsavelId: null, eventos: [], createdAt: T0.toISOString() }],
    })

  it('bateu o ponto e está com o sistema aberto: é chamada sem tocar em nada', () => {
    const b = comPonto(['08:00'])
    expect(convocarEquipe(b, T0).missoes).toBe(0)
    marcarSinal('f1', T0.getTime())
    expect(convocarEquipe(b, T0).missoes).toBe(1)
  })

  it('saiu no ponto, ou tocou em "Ficar indisponível": não é chamada', () => {
    const saiu = comPonto(['08:00', '09:50'])
    marcarSinal('f1', T0.getTime())
    expect(convocarEquipe(saiu, T0).missoes).toBe(0)
    const b = comPonto(['08:00'])
    tratarMissoesSeparacao(b, 'POST', ['missoes-separacao', 'disponibilidade'], new URLSearchParams(), { disponivel: false }, ana, { supervisor: false, verEquipe: false }, T0)
    marcarSinal('f1', T0.getTime())
    expect(convocarEquipe(b, T0).missoes).toBe(0)
  })
})

describe('tarefas livres', () => {
  const execucoes = (b: Banco) => (b.tarefasLivresExecucoes ?? []) as unknown as ExecucaoTarefaLivre[]
  const criar = (b: Banco, extra = {}) => tratarTarefasLivres(b, 'POST', ['tarefas-livres'], { oQueFazer: 'Limpar piso do galpão', ...extra }, { id: 's1', nome: 'Sol' }, { supervisor: true }, T0)
  const operar = (b: Banco, acao: string, quem: Registro, agora: Date) => tratarTarefasLivres(b, 'POST', ['tarefas-livres', 'minha', acao], {}, quem, { supervisor: false }, agora)
  const volta = (b: Banco, seg: number, ...ids: string[]) => {
    for (const id of ids) marcarPresenca(id, mais(seg).getTime())
    convocarEquipe(b, mais(seg))
  }
  const guarda = () => ({ id: 'g1', numero: 9, tipoOperacao: 'armazenagem', status: 'disponivel', prioridade: 3, responsavelId: null, eventos: [], createdAt: T0.toISOString() })

  it('só manda depois de todos parados pelo tempo de espera, e a uma pessoa', () => {
    const b = banco()
    criar(b)
    volta(b, 0, 'f1', 'f2')
    volta(b, 4 * 60, 'f1', 'f2')
    expect(execucoes(b)[0].status).toBe('aguardando')
    volta(b, 5 * 60, 'f1', 'f2')
    expect(execucoes(b).filter((e) => e.status === 'oferecida')).toHaveLength(1)
  })

  it('com alguém trabalhando ou trabalho na fila, não manda', () => {
    const b = banco({ requisicoes: [guarda()] })
    criar(b)
    volta(b, 0, 'f1')
    volta(b, 20 * 60, 'f1')
    expect(execucoes(b)[0].status).toBe('aguardando')
    Object.assign((b.requisicoes as Registro[])[0], { status: 'em_execucao', responsavelId: 'f2' })
    volta(b, 21 * 60, 'f1')
    volta(b, 40 * 60, 'f1')
    expect(execucoes(b)[0].status).toBe('aguardando')
  })

  it('chegou trabalho: pausa; terminou o trabalho: volta para a mesma pessoa e registra quem fez', () => {
    const b = banco()
    criar(b, { repetir: 'semanal' })
    volta(b, 0, 'f1')
    volta(b, 5 * 60, 'f1')
    operar(b, 'comecar', ana, mais(5 * 60))
    ;(b.requisicoes as Registro[]).push(guarda())
    volta(b, 10 * 60, 'f1')
    expect(execucoes(b)[0]).toMatchObject({ status: 'pausada', pessoaId: 'f1' })
    Object.assign((b.requisicoes as Registro[])[0], { status: 'concluida', responsavelId: 'f1' })
    volta(b, 20 * 60, 'f1')
    expect(execucoes(b)[0]).toMatchObject({ status: 'oferecida', pessoaId: 'f1' })
    operar(b, 'comecar', ana, mais(20 * 60))
    operar(b, 'terminar', ana, mais(25 * 60))
    expect(execucoes(b)[0]).toMatchObject({ status: 'concluida', pessoaNome: 'Ana' })
    expect((b.tarefasLivres as Registro[])[0].proximaEm).toBe('2026-12-29')
    const lista = tratarTarefasLivres(b, 'GET', ['tarefas-livres'], {}, ana, { supervisor: true }, mais(26 * 60)).corpo as { feitas: { minutos: number }[] }
    expect(lista.feitas[0].minutos).toBe(10)
  })

  it('a requisição de Limpeza vira tarefa livre e se conclui junto', () => {
    const b = banco({ requisicoes: [{ id: 'l1', numero: 3, tipoOperacao: 'limpeza', status: 'disponivel', responsavelId: null, eventos: [], observacao: 'Rua A' }] })
    volta(b, 0, 'f1')
    volta(b, 5 * 60, 'f1')
    operar(b, 'comecar', ana, mais(5 * 60))
    operar(b, 'terminar', ana, mais(15 * 60))
    expect((b.requisicoes as Registro[])[0]).toMatchObject({ status: 'concluida', responsavelNome: 'Ana' })
    volta(b, 16 * 60, 'f1')
    expect(execucoes(b)).toHaveLength(1)
  })
})
