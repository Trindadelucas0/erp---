import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/servidor/acessos', () => ({
  senhaConfere: () => true,
  montarPerfilPessoa: (_: unknown, f: { telas?: string[] }) => ({ ehAdmin: false, paginasPermitidas: (f.telas ?? []).map((chave) => ({ chave })) }),
}))

import { REGRAS_CONVOCACAO_PADRAO, ordenarParaPessoa, validarRegrasConvocacao, type TrabalhoNaFila } from '@/lib/convocacao'
import type { MissaoRegistro } from '@/lib/missoes-separacao'
import type { Banco, Registro } from '@/lib/servidor/banco-json'
import { convocarEquipe, interrupcaoPendenteDe, proximaTarefaDoDeposito, tratarRegrasConvocacao } from '@/lib/servidor/convocacao'
import { tratarFuncoesLogistica } from '@/lib/servidor/funcoes-logistica'
import { tratarRequisicoes } from '@/lib/servidor/logistica'
import { marcarPresenca, tirarPresenca, tratarMissoesSeparacao } from '@/lib/servidor/missoes-separacao'

const T0 = new Date('2026-12-07T12:00:00Z')
const mais = (seg: number) => new Date(T0.getTime() + seg * 1000)
const ana: Registro = { id: 'f1', nome: 'Ana' }
const beto: Registro = { id: 'f2', nome: 'Beto' }
const acesso = { supervisor: false, verEquipe: false }

const separacao = (id: string, pedido: string, prioridade: number, extra: Record<string, unknown> = {}) => ({
  id,
  numero: Number(id.replace(/\D/g, '')),
  tipoOperacao: 'separacao',
  status: 'disponivel',
  prioridade,
  pedidoVendaId: pedido,
  pedidoVendaNumero: 7,
  origemCodigo: 'A-01-01',
  produtoId: 'pa',
  quantidade: 1,
  qtdExecutada: 0,
  responsavelId: null,
  eventos: [],
  createdAt: T0.toISOString(),
  ...extra,
})

const tarefa = (id: string, tipoOperacao: string, extra: Record<string, unknown> = {}) => ({
  id,
  numero: Number(id.replace(/\D/g, '')),
  tipoOperacao,
  status: 'disponivel',
  prioridade: 3,
  responsavelId: null,
  eventos: [],
  createdAt: T0.toISOString(),
  ...extra,
})

function banco(requisicoes: unknown[]): Banco {
  return {
    cargos: [{ id: 'c1', nome: 'Depósito', funcoes: ['separacao'] }],
    funcionarios: [
      { id: 'f1', nome: 'Ana', cargoId: 'c1', acesso: { habilitado: true } },
      { id: 'f2', nome: 'Beto', cargoId: 'c1', acesso: { habilitado: true } },
    ],
    produtos: [{ id: 'pa', sku: 'TIN-1', nomeVenda: 'Tinta' }],
    pedidosVenda: [],
    requisicoes,
    registrosPonto: [],
  } as unknown as Banco
}

const missoesDe = (b: Banco) => (b.missoesSeparacao ?? []) as unknown as MissaoRegistro[]
const reqDe = (b: Banco, id: string) => (b.requisicoes as unknown as Registro[]).find((r) => r.id === id) as Registro
const minha = (b: Banco, quem: Registro, agora = T0) =>
  tratarMissoesSeparacao(b, 'GET', ['missoes-separacao', 'minha'], new URLSearchParams('disponivel=1'), {}, quem, acesso, agora).corpo as Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const atender = (b: Banco, quem: Registro, agora = T0) =>
  tratarMissoesSeparacao(b, 'POST', ['missoes-separacao', 'interrupcao', 'atender'], new URLSearchParams(), {}, quem, acesso, agora)

describe('convocação: ordem do trabalho', () => {
  const t = (atividade: string, id: string, prioridade: number, desde: string): TrabalhoNaFila =>
    ({ atividade, id, prioridade, prioridadeEfetiva: prioridade, desde }) as TrabalhoNaFila

  it('crítico, depois quem esperou demais, depois a ordem da função, a prioridade e a chegada', () => {
    const regras = validarRegrasConvocacao({ atividades: { inventario: { esperaMaxMin: 30 } } })
    if (!('regras' in regras)) throw new Error('regras inválidas')
    const fila = [
      t('separacao', 'normal', 3, '2026-12-07T11:50:00Z'),
      t('separacao', 'urgente', 2, '2026-12-07T11:55:00Z'),
      t('inventario', 'esquecido', 4, '2026-12-07T10:00:00Z'),
      t('reposicao', 'critica', 1, '2026-12-07T11:59:00Z'),
      t('armazenagem', 'guarda', 3, '2026-12-07T09:00:00Z'),
      t('entrega', 'fora-da-funcao', 1, '2026-12-07T09:00:00Z'),
    ]
    const ordem = ['separacao', 'armazenagem', 'reposicao', 'inventario']
    expect(ordenarParaPessoa(fila, ordem, regras.regras, T0).map((x) => x.id)).toEqual(['critica', 'esquecido', 'urgente', 'normal', 'guarda'])
  })

  it('a contagem de entrada nunca é interrompível e o prazo tem limites', () => {
    const r = validarRegrasConvocacao({ atividades: { contagem_entrada: { podeSerInterrompida: true }, separacao: { podeSerInterrompida: true } } })
    expect('regras' in r && r.regras.atividades.contagem_entrada.podeSerInterrompida).toBe(false)
    expect('regras' in r && r.regras.atividades.separacao.podeSerInterrompida).toBe(true)
    expect(validarRegrasConvocacao({ prazoInterrupcaoSeg: 5 })).toHaveProperty('erro')
    expect(REGRAS_CONVOCACAO_PADRAO.interrupcaoAtiva).toBe(true)
  })
})

describe('convocação: um motor para missão, contagem e depósito', () => {
  beforeEach(() => {
    tirarPresenca('f1')
    tirarPresenca('f2')
  })

  it('segue a ordem da função: com a guarda antes da separação, a missão espera', () => {
    const b = banco([separacao('r1', 'p1', 3), tarefa('g1', 'armazenagem')])
    tratarFuncoesLogistica(b, 'PUT', ['funcoes-logistica', 'separacao'], { atividades: ['armazenagem', 'separacao'] })
    marcarPresenca('f1', T0.getTime())
    expect(convocarEquipe(b, T0).missoes).toBe(0)
    expect(proximaTarefaDoDeposito(b, 'f1', T0).tarefa?.id).toBe('g1')

    tratarFuncoesLogistica(b, 'PUT', ['funcoes-logistica', 'separacao'], { atividades: ['separacao', 'armazenagem'] })
    expect(convocarEquipe(b, T0).missoes).toBe(1)
    expect(missoesDe(b)[0]).toMatchObject({ status: 'convocada', responsavelId: 'f1' })
  })

  it('pedido crítico passa na frente mesmo com a separação por último na função', () => {
    const b = banco([separacao('r1', 'p1', 1), tarefa('g1', 'armazenagem')])
    tratarFuncoesLogistica(b, 'PUT', ['funcoes-logistica', 'separacao'], { atividades: ['armazenagem', 'separacao'] })
    marcarPresenca('f1', T0.getTime())
    expect(convocarEquipe(b, T0).missoes).toBe(1)
  })

  it('crítico sem ninguém livre: pede a interrupção, pausa a tarefa e entrega a missão já aceita', () => {
    const b = banco([tarefa('g1', 'armazenagem', { status: 'em_execucao', responsavelId: 'f1' }), separacao('r1', 'p1', 1)])
    const tela = minha(b, ana)
    expect(tela.missao).toBeNull()
    expect(tela.interrupcao).toMatchObject({ atividade: 'separacao', trabalhoAtual: 'guarda de mercadoria nº 1' })
    expect(missoesDe(b)[0].status).toBe('aguardando')

    atender(b, ana, mais(10))
    expect(reqDe(b, 'g1')).toMatchObject({ status: 'pausada', responsavelId: 'f1' })
    expect(missoesDe(b)[0]).toMatchObject({ status: 'em_execucao', responsavelId: 'f1' })
    const depois = minha(b, ana, mais(12))
    expect(depois.missao).toMatchObject({ status: 'em_execucao' })
    expect(depois.interrupcao).toBeNull()
    // A tarefa pausada continua dela e volta a aparecer quando a missão terminar.
    expect(proximaTarefaDoDeposito(b, 'f1', mais(12)).tarefa).toMatchObject({ id: 'g1', minha: true, status: 'pausada' })
  })

  it('havendo alguém livre que faz o trabalho, ninguém é interrompido', () => {
    const b = banco([tarefa('g1', 'armazenagem', { status: 'em_execucao', responsavelId: 'f1' }), separacao('r1', 'p1', 1)])
    marcarPresenca('f1', T0.getTime())
    marcarPresenca('f2', T0.getTime())
    convocarEquipe(b, T0)
    expect(missoesDe(b)[0]).toMatchObject({ status: 'convocada', responsavelId: 'f2' })
    expect(interrupcaoPendenteDe(b, 'f1')).toBeNull()
  })

  it('não interrompe atividade que a regra protege, nem quando a interrupção está desligada', () => {
    // Separação não é interrompível por padrão: Ana está numa missão normal e chega um pedido crítico.
    const b = banco([separacao('r1', 'p1', 3), separacao('r2', 'p2', 1, { status: 'cancelada' })])
    marcarPresenca('f1', T0.getTime())
    convocarEquipe(b, T0)
    reqDe(b, 'r2').status = 'disponivel'
    convocarEquipe(b, mais(5))
    expect(interrupcaoPendenteDe(b, 'f1')).toBeNull()

    const c = banco([tarefa('g1', 'armazenagem', { status: 'em_execucao', responsavelId: 'f1' }), separacao('r1', 'p1', 1)])
    tratarRegrasConvocacao(c, 'PUT', { interrupcaoAtiva: false })
    marcarPresenca('f1', T0.getTime())
    convocarEquipe(c, T0)
    expect(interrupcaoPendenteDe(c, 'f1')).toBeNull()
  })

  it('o operador só começa a tarefa da vez; quem está fora da convocação começa qualquer uma', () => {
    const b = banco([tarefa('g1', 'armazenagem'), tarefa('g2', 'armazenagem', { prioridade: 1 })])
    const iniciar = (id: string, quem: Registro) => tratarRequisicoes(b, 'POST', ['requisicoes', id, 'iniciar'], new URLSearchParams(), {}, quem)
    expect(() => iniciar('g1', ana)).toThrow(/não é a da sua vez/)
    iniciar('g2', ana)
    expect(reqDe(b, 'g2')).toMatchObject({ status: 'em_execucao', responsavelId: 'f1' })
    // Supervisor sem função da logística no cargo: não entra na convocação e pode começar à mão.
    iniciar('g1', { id: 'sup', nome: 'Supervisor' })
    expect(reqDe(b, 'g1')).toMatchObject({ status: 'em_execucao', responsavelId: 'sup' })
  })

  it('pedido sem resposta no prazo expira e vai para outra pessoa', () => {
    const b = banco([
      tarefa('g1', 'armazenagem', { status: 'em_execucao', responsavelId: 'f1' }),
      tarefa('g2', 'inventario', { status: 'em_execucao', responsavelId: 'f2', prioridade: 2 }),
      separacao('r1', 'p1', 1),
    ])
    marcarPresenca('f1', T0.getTime())
    marcarPresenca('f2', T0.getTime())
    convocarEquipe(b, T0)
    // Para primeiro quem está no trabalho menos urgente.
    expect(interrupcaoPendenteDe(b, 'f1')).not.toBeNull()
    expect(interrupcaoPendenteDe(b, 'f2')).toBeNull()

    marcarPresenca('f1', mais(200).getTime())
    marcarPresenca('f2', mais(200).getTime())
    convocarEquipe(b, mais(200))
    expect(interrupcaoPendenteDe(b, 'f1')).toBeNull()
    expect(interrupcaoPendenteDe(b, 'f2')).not.toBeNull()
    expect(() => atender(b, ana, mais(201))).toThrow(/Não há tarefa crítica/)
    atender(b, beto, mais(201))
    expect(missoesDe(b)[0]).toMatchObject({ status: 'em_execucao', responsavelId: 'f2' })
  })
})
