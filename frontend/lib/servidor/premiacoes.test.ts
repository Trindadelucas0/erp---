import { describe, expect, it } from 'vitest'
import type { Banco } from '@/lib/servidor/banco-json'
import type { ApuracaoMes } from '@/lib/rh/ponto'
import { apuradorDePremios } from './premiacoes'

const apuracao = (diasTrabalhados: number, faltas: number) => ({ diasTrabalhados, faltas, diasComAtraso: 0, trabalhado: 0 }) as unknown as ApuracaoMes

describe('prêmios do mês para o contracheque', () => {
  const banco = {
    regrasPremiacao: [
      { id: 'p1', nome: 'Assiduidade', tipo: 'assiduidade', cargoIds: ['log'], valor: 150, ativo: true, assiduidadeMinima: 100, pontualidadeMinima: null },
      { id: 'p2', nome: 'Meta', tipo: 'meta_vendas', cargoIds: ['vend'], valor: 300, ativo: true, baseMetaVendas: 'vendedor', atingimentoMinimo: 100 },
      { id: 'p3', nome: 'Pausada', tipo: 'assiduidade', cargoIds: ['log'], valor: 999, ativo: false, assiduidadeMinima: 50 },
    ],
    metasVendas: { '2026-11': { competencia: '2026-11', geral: 1000, porVendedor: { v1: 100, v2: 500 }, observacoes: '' } },
    pedidosVenda: [
      { id: 'pv1', status: 'entregue', data: '2026-11-10', vendedorId: 'v1', itens: [{ total: 120 }] },
      { id: 'pv2', status: 'entregue', data: '2026-11-11', vendedorId: 'v2', itens: [{ total: 200 }] },
    ],
    devolucoesVenda: [],
    missoesSeparacao: [],
  } as unknown as Banco
  const premios = apuradorDePremios(banco, '2026-11')

  it('assiduidade: sem falta paga; com falta escreve o motivo; inativa não conta', () => {
    expect(premios('l1', 'log', apuracao(21, 0))).toEqual({
      premios: [{ descricao: 'Prêmio: Assiduidade', referencia: 'Nenhuma falta no mês', valor: 150 }],
      avisos: [],
    })
    const comFalta = premios('l1', 'log', apuracao(20, 1))
    expect(comFalta.premios).toEqual([])
    expect(comFalta.avisos[0]).toMatch(/Assiduidade.*95,2%.*abaixo de 100%/)
  })

  it('meta de vendas do vendedor; cargo sem premiação não recebe nada', () => {
    expect(premios('v1', 'vend', null).premios).toHaveLength(1)
    expect(premios('v2', 'vend', null).avisos[0]).toMatch(/Atingiu 40% da meta/)
    expect(premios('x', 'outro', null)).toEqual({ premios: [], avisos: [] })
  })
})
