// @vitest-environment node
import { describe, expect, it } from 'vitest'
import type { Banco, Registro } from '@/lib/servidor/banco-json'
import { completarCodigoDoPlano, tratarPlanosFinanceiros } from './planos-financeiros'

const p = (id: string, codigo: string | undefined, tipo: string, parentId: string | null = null, extra: object = {}) => ({ id, codigo, nome: `Plano ${id}`, tipo, parentId, ...extra })
const banco = () =>
  ({
    planosFinanceiros: [
      p('d', '2', 'despesa'),
      p('d1', '2.1', 'despesa', 'd'),
      p('d2', '2.2', 'despesa', 'd'),
      p('d11', '2.1.1', 'despesa', 'd1'),
      p('d12', '2.1.2', 'despesa', 'd1'),
      p('r1', '1.1', 'receita'),
    ],
  }) as unknown as Banco
type No = { id: string; codigo: string; parentId: string | null; filhos: No[] }
const chamar = (b: Banco, metodo: string, rota: string, corpo: Record<string, unknown> = {}) => {
  const [caminho, query] = rota.split('?')
  return tratarPlanosFinanceiros(b, metodo, ['planos-financeiros', ...caminho.split('/').filter(Boolean)], new URLSearchParams(query), corpo) as { corpo: Record<string, never>; status?: number }
}
const arvore = (b: Banco, tipo: string) => chamar(b, 'GET', `?incluirInativos=true&tipo=${tipo}`).corpo.arvore as No[]
const codigos = (b: Banco) => Object.fromEntries((b.planosFinanceiros as Registro[]).map((x) => [x.id, x.codigo]))

describe('planos financeiros (item 28)', () => {
  it('monta a árvore de cada aba: raiz à parte, grupos e subgrupos', () => {
    const d = arvore(banco(), 'despesa')
    expect(d.map((n) => [n.codigo, n.filhos.map((f) => f.codigo)])).toEqual([['2', []], ['2.1', ['2.1.1', '2.1.2']], ['2.2', []]])
    expect(arvore(banco(), 'receita').map((n) => n.id)).toEqual(['r1'])
    // A lista dos seletores continua no cadastro comum.
    expect(chamar(banco(), 'GET', '?tipo=despesa')).toBeNull()
  })

  it('sugere o próximo código e cria já com ele, sem repetir', () => {
    const b = banco()
    expect(chamar(b, 'GET', 'proximo-codigo?tipo=despesa').corpo).toEqual({ segmentoGrupo: 3, segmentoSubgrupo: null })
    expect(chamar(b, 'GET', 'proximo-codigo?tipo=despesa&parentId=d1').corpo).toEqual({ segmentoGrupo: 1, segmentoSubgrupo: 3 })
    const grupo = chamar(b, 'POST', '', { nome: 'Frota', tipo: 'despesa', parentId: null, segmentoGrupoCodigo: 3 })
    expect(grupo).toMatchObject({ status: 201, corpo: { plano: { codigo: '2.3', parentId: 'd', ativo: true } } })
    expect(chamar(b, 'POST', '', { nome: 'Pneus', tipo: 'despesa', parentId: 'd1', segmentoGrupoCodigo: 1, segmentoSubgrupoCodigo: 3 }).corpo.plano).toMatchObject({ codigo: '2.1.3', parentId: 'd1' })
    expect(chamar(b, 'POST', '', { nome: 'Outro', tipo: 'despesa', parentId: 'd1', segmentoSubgrupoCodigo: 3 }).status).toBe(409)
  })

  it('plano antigo sem código aparece com o código dos números digitados e o ganha ao ser editado', () => {
    const b = banco()
    ;(b.planosFinanceiros as Registro[]).push(p('x', undefined, 'despesa', null, { segmentoGrupoCodigo: 9 }) as unknown as Registro)
    expect(arvore(b, 'despesa').at(-1)).toMatchObject({ id: 'x', codigo: '2.9' })
    const corpo: Record<string, unknown> = { nome: 'Novo nome' }
    completarCodigoDoPlano(b, 'x', corpo)
    expect(corpo.codigo).toBe('2.9')
  })

  it('move trocando os números; os subgrupos acompanham o grupo', () => {
    const b = banco()
    expect(chamar(b, 'PATCH', 'd2/mover', { alvoId: 'd1', posicao: 'antes' }).status).toBeUndefined()
    expect(codigos(b)).toMatchObject({ d2: '2.1', d1: '2.2', d11: '2.2.1', d12: '2.2.2' })
    chamar(b, 'PATCH', 'd12/mover', { alvoId: 'd2', posicao: 'dentro' })
    expect(codigos(b).d12).toBe('2.1.1')
    expect((b.planosFinanceiros as Registro[]).find((x) => x.id === 'd12')!.parentId).toBe('d2')
    expect(chamar(b, 'PATCH', 'd1/mover', { alvoId: 'd2', posicao: 'dentro' }).status).toBe(409)
    expect(chamar(b, 'PATCH', 'd2/mover', { alvoId: 'r1', posicao: 'depois' }).status).toBe(409)
  })
})