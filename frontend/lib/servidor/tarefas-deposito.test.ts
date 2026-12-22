import { describe, expect, it } from 'vitest'
import type { Banco } from '@/lib/servidor/banco-json'
import { proximaTarefaDoDeposito } from './convocacao'

const req = (id: string, extra: Record<string, unknown>) => ({
  id,
  numero: Number(id.replace(/\D/g, '')),
  tipoOperacao: 'armazenagem',
  status: 'disponivel',
  prioridade: 3,
  responsavelId: null,
  createdAt: '2026-12-07T10:00:00Z',
  ...extra,
})

// A pessoa só recebe as atividades da função do cargo dela (aqui, a função padrão do depósito).
const banco = (requisicoes: unknown[]) =>
  ({
    requisicoes,
    cargos: [{ id: 'c1', funcoes: ['separacao'] }],
    funcionarios: ['u1', 'u2', 'u3'].map((id) => ({ id, cargoId: 'c1' })),
  }) as unknown as Banco

describe('tarefas do depósito na convocação', () => {
  it('convoca a livre de maior prioridade; no empate, a ordem da função e depois a mais antiga', () => {
    const b = banco([
      req('r1', { createdAt: '2026-12-07T09:00:00Z' }),
      req('r2', { tipoOperacao: 'reposicao', destinoCodigo: 'A-01', prioridade: 1, createdAt: '2026-12-07T11:00:00Z' }),
      req('r3', { tipoOperacao: 'inventario', prioridade: 1, createdAt: '2026-12-07T10:30:00Z' }),
    ])
    const { tarefa, fila } = proximaTarefaDoDeposito(b, 'u1')
    // r2 e r3 têm a mesma urgência: a função põe reposição antes de inventário.
    expect([tarefa?.id, tarefa?.tipoOperacao, tarefa?.minha, fila]).toEqual(['r2', 'reposicao', false, 3])
    const soGuarda = banco([req('r1', { createdAt: '2026-12-07T11:00:00Z' }), req('r5', { createdAt: '2026-12-07T09:00:00Z' })])
    expect(proximaTarefaDoDeposito(soGuarda, 'u1').tarefa?.id).toBe('r5')
  })

  it('ordem sem destino não vai para o coletor: espera o destino na ficha', () => {
    expect(proximaTarefaDoDeposito(banco([req('r1', { tipoOperacao: 'reposicao' })]), 'u1').tarefa).toBeNull()
  })

  it('a tarefa que já é da pessoa vem antes das livres', () => {
    const b = banco([req('r1', { prioridade: 1 }), req('r2', { status: 'pausada', responsavelId: 'u1' }), req('r3', { status: 'em_execucao', responsavelId: 'u1' })])
    expect(proximaTarefaDoDeposito(b, 'u1').tarefa).toMatchObject({ id: 'r3', minha: true })
  })

  it('não convoca separação, tarefa de outra pessoa, encerrada, nem a guarda de quem deu a baixa da devolução', () => {
    const b = banco([
      req('r1', { tipoOperacao: 'separacao' }),
      req('r2', { status: 'atribuida', responsavelId: 'u2' }),
      req('r3', { status: 'concluida' }),
      req('r4', { bloqueadoParaId: 'u1' }),
    ])
    expect(proximaTarefaDoDeposito(b, 'u1')).toEqual({ tarefa: null, fila: 0 })
    expect(proximaTarefaDoDeposito(b, 'u3').tarefa?.id).toBe('r4')
  })
})
