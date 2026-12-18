import { describe, expect, it } from 'vitest'
import type { Banco, Registro } from '@/lib/servidor/banco-json'
import { destinoDaMercadoriaDevolvida, reencaminharGuardaDaDevolucao } from './devolucoes'

function banco(comAvaria = true): Banco {
  return {
    produtos: [
      {
        id: 'p1',
        nomeVenda: 'Cimento 50kg',
        sku: 'CIM',
        estoque: 100,
        enderecosEstoque: [
          { endereco: 'A-01-01-01-01', tipo: 'picking', minimo: 10, capacidade: 40 },
          { endereco: 'A-01-05-03-01', tipo: 'pulmao' },
        ],
      },
    ],
    enderecosWms: [
      { id: 'e1', codigoCompleto: 'A-01-01-01-01', status: 'ativo' },
      { id: 'e2', codigoCompleto: 'A-01-05-03-01', status: 'ativo' },
      ...(comAvaria ? [{ id: 'e9', codigoCompleto: 'Z-01-01-01-01', status: 'ativo', tipoEndereco: 'avaria' }] : []),
    ],
    saldosEndereco: [{ id: 's1', produtoId: 'p1', endereco: 'A-01-01-01-01', quantidade: 40 }],
    requisicoes: [],
  } as unknown as Banco
}

const produto = (b: Banco) => (b.produtos as Registro[])[0]

describe('destino da mercadoria devolvida', () => {
  it('perfeita usa a guarda dirigida: picking cheio manda para o pulmão', () => {
    const b = banco()
    const d = destinoDaMercadoriaDevolvida(b, produto(b), 5, 'perfeita')
    expect([d.endereco, d.regra]).toEqual(['A-01-05-03-01', 'pulmao'])
  })

  it('avariada, incompleta ou com embalagem danificada vai para a área de avaria', () => {
    const b = banco()
    for (const condicao of ['avariada', 'incompleta', 'embalagem_danificada'] as const) {
      const d = destinoDaMercadoriaDevolvida(b, produto(b), 5, condicao)
      expect([d.endereco, d.regra]).toEqual(['Z-01-01-01-01', 'avaria'])
    }
  })

  it('sem área de avaria cadastrada não sugere endereço de venda e avisa em texto', () => {
    const b = banco(false)
    const d = destinoDaMercadoriaDevolvida(b, produto(b), 5, 'avariada')
    expect(d.endereco).toBeNull()
    expect(d.regra).toBe('avaria_sem_area')
    expect(d.motivo).toContain('Avaria')
  })
})

describe('qualidade refeita por quem guarda', () => {
  const ordem = (extra: Partial<Registro>): Registro => ({
    id: 'r1',
    produtoId: 'p1',
    quantidade: 5,
    destinoCodigo: 'A-01-05-03-01',
    conferidoDestinoEm: '2026-12-07T10:00:00Z',
    conferidoDestinoValor: 'A-01-05-03-01',
    ...extra,
  })

  it('achou avaria na guarda: troca o destino para a área de avaria e pede o endereço de novo', () => {
    const b = banco()
    const r = ordem({ qualidade: { condicao: 'avariada' } })
    const aviso = reencaminharGuardaDaDevolucao(b, r)
    expect(r.destinoCodigo).toBe('Z-01-01-01-01')
    expect(r.destinoEnderecoId).toBe('e9')
    expect(r.conferidoDestinoEm).toBeNull()
    expect(aviso).toContain('Z-01-01-01-01')
  })

  it('estava indo para a avaria e está perfeita: volta para a guarda dirigida', () => {
    const b = banco()
    const r = ordem({ destinoCodigo: 'Z-01-01-01-01', qualidade: { condicao: 'perfeita' } })
    reencaminharGuardaDaDevolucao(b, r)
    expect(r.destinoCodigo).toBe('A-01-05-03-01')
  })

  it('condição igual à da baixa não mexe na ordem', () => {
    const b = banco()
    const r = ordem({ qualidade: { condicao: 'perfeita' } })
    expect(reencaminharGuardaDaDevolucao(b, r)).toBe('')
    expect(r.conferidoDestinoEm).toBe('2026-12-07T10:00:00Z')
  })
})
