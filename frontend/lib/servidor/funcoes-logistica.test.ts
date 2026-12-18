import { describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/servidor/acessos', () => ({
  montarPerfilPessoa: (_banco: unknown, f: { telas?: string[] }) => ({
    ehAdmin: false,
    paginasPermitidas: (f.telas ?? []).map((chave) => ({ chave })),
  }),
}))

import { juntarAtividades, validarFuncaoLogistica } from '@/lib/funcoes-logistica'
import type { Banco } from '@/lib/servidor/banco-json'
import {
  ErroFuncaoLogistica,
  funcoesLogisticaDe,
  tratarFuncoesLogistica,
} from '@/lib/servidor/funcoes-logistica'

function bancoDeTeste(extra: Record<string, unknown> = {}): Banco {
  return {
    cargos: [{ id: 'c1', nome: 'Separador', funcoes: ['separacao'] }],
    funcionarios: [{ id: 'p1', nome: 'Beto', cargoId: 'c1', telas: ['contagens'] }],
    recebimentosCompra: [],
    requisicoes: [],
    ...extra,
  } as unknown as Banco
}

describe('funções da logística: regras', () => {
  it('valida nome e atividades e tira repetidas mantendo a ordem', () => {
    expect(validarFuncaoLogistica({ nome: 'ab', atividades: ['separacao'] })).toHaveProperty('erro')
    expect(validarFuncaoLogistica({ nome: 'Conferente', atividades: [] })).toHaveProperty('erro')
    expect(validarFuncaoLogistica({ nome: 'Conferente', atividades: ['voar'] })).toHaveProperty('erro')
    const r = validarFuncaoLogistica({ nome: ' Conferente ', atividades: ['contagem_entrada', 'armazenagem', 'contagem_entrada'] })
    expect(r).toEqual({ dados: { nome: 'Conferente', descricao: null, ativo: true, atividades: ['contagem_entrada', 'armazenagem'] } })
  })

  it('quem tem duas funções segue a melhor posição de cada atividade; função inativa não conta', () => {
    expect(
      juntarAtividades([
        { ativo: true, atividades: ['separacao', 'armazenagem'] },
        { ativo: true, atividades: ['contagem_entrada', 'separacao'] },
        { ativo: false, atividades: ['inventario'] },
      ])
    ).toEqual(['separacao', 'contagem_entrada', 'armazenagem'])
  })
})

describe('funções da logística: cadastro', () => {
  it('sem nada gravado valem as funções do sistema, e ler não grava', () => {
    const banco = bancoDeTeste()
    const r = tratarFuncoesLogistica(banco, 'GET', ['funcoes-logistica'], {}).corpo as { funcoes: { id: string; cargos: string[] }[] }
    expect(r.funcoes.map((f) => f.id)).toEqual(['separacao', 'entrega'])
    expect(r.funcoes[0].cargos).toEqual(['Separador'])
    expect((banco as Record<string, unknown>).funcoesLogistica).toBeUndefined()
  })

  it('cria, altera a ordem, recusa nome repetido e exclusão de função em uso ou do sistema', () => {
    const banco = bancoDeTeste()
    const criada = tratarFuncoesLogistica(banco, 'POST', ['funcoes-logistica'], { nome: 'Conferente', atividades: ['contagem_entrada', 'separacao'] })
    expect(criada.status).toBe(201)
    const id = (criada.corpo as { funcao: { id: string } }).funcao.id
    expect(funcoesLogisticaDe(banco)).toHaveLength(3)

    expect(() => tratarFuncoesLogistica(banco, 'POST', ['funcoes-logistica'], { nome: 'conferente', atividades: ['separacao'] })).toThrow(ErroFuncaoLogistica)

    tratarFuncoesLogistica(banco, 'PUT', ['funcoes-logistica', id], { atividades: ['separacao', 'contagem_entrada'] })
    expect(funcoesLogisticaDe(banco).find((f) => f.id === id)?.atividades).toEqual(['separacao', 'contagem_entrada'])
    expect(funcoesLogisticaDe(banco).find((f) => f.id === id)?.nome).toBe('Conferente')

    ;(banco as unknown as { cargos: { funcoes: string[] }[] }).cargos[0].funcoes = [id]
    expect(() => tratarFuncoesLogistica(banco, 'DELETE', ['funcoes-logistica', id], {})).toThrow(/em uso/)
    expect(() => tratarFuncoesLogistica(banco, 'DELETE', ['funcoes-logistica', 'separacao'], {})).toThrow(/vem com o sistema/)

    ;(banco as unknown as { cargos: { funcoes: string[] }[] }).cargos[0].funcoes = []
    tratarFuncoesLogistica(banco, 'DELETE', ['funcoes-logistica', id], {})
    expect(funcoesLogisticaDe(banco)).toHaveLength(2)
  })
})
