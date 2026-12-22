import { describe, expect, it } from 'vitest'
import { CONFIG_COMISSAO_PADRAO, calcularComissaoVendedor, comissaoPelaRegra, completarConfigComissao, validarConfigComissao } from './comissao'
import { melhorPromocao, precoNaPromocao, situacaoPromocao, validarPromocao, type Promocao } from './promocoes'
import { contatoAtrasado, proximoContatoAgendado, situacaoCrm } from './crm'
import { avisosMeta, metaVazia, progresso, validarMeta } from './metas'

describe('Comissão de vendas', () => {
  const faixas = { tipo: 'faixas' as const, percentual: 0, faixas: [{ ate: 50000, percentual: 1 }, { ate: null, percentual: 2 }] }

  it('percentual fixo e faixas progressivas', () => {
    expect(comissaoPelaRegra({ tipo: 'percentual', percentual: 2, faixas: [] }, 10000)).toBe(200)
    // 50.000 × 1% + 30.000 × 2%
    expect(comissaoPelaRegra(faixas, 80000)).toBe(1100)
    expect(comissaoPelaRegra(faixas, 0)).toBe(0)
  })

  it('configuração antiga (regra geral + exceção) vira regras; devoluções e produto sem flag', () => {
    const c = completarConfigComissao({ excecoes: [{ vendedorId: 'v2', ...faixas }] })
    expect(c.regras.map((r) => r.nome)).toEqual(['Regra geral', 'Regra do vendedor'])
    const itens = [
      { valor: 1000, geraComissao: true },
      // Produto sem "Gera comissão": fica de fora sempre.
      { valor: 9999, geraComissao: false },
    ]
    const r = calcularComissaoVendedor(c, 'v1', itens, [{ valor: 200, geraComissao: true }])
    expect(r.baseRegra).toBe(800)
    expect(r.baseSemComissao).toBe(9999)
    expect(r.comissao).toBe(16)
    expect(calcularComissaoVendedor(c, 'v2', itens, []).comissao).toBe(10)
  })

  it('produtos com percentual próprio na regra; regra do vendedor; produto sem flag nunca paga', () => {
    const c = completarConfigComissao({
      regras: [
        {
          id: 'g', nome: 'Geral', vendedorIds: [], tipo: 'percentual', percentual: 2, faixas: [],
          produtosEspeciais: [{ produtoId: 'furadeira', percentual: 5 }, { produtoId: 'serra', percentual: 8 }, { produtoId: 'tinta', percentual: 0.5 }],
        },
        { id: 'ana', nome: 'Ana', vendedorIds: ['ana'], tipo: 'percentual', percentual: 3, faixas: [], produtosEspeciais: [{ produtoId: 'furadeira', percentual: 7 }] },
      ],
    })
    const itens = [
      { valor: 1000, geraComissao: true, produtoId: 'cimento' },
      { valor: 1000, geraComissao: true, produtoId: 'furadeira' },
      { valor: 1000, geraComissao: true, produtoId: 'tinta' },
      // Serra com 8% na regra, mas sem "Gera comissão": não paga.
      { valor: 1000, geraComissao: false, produtoId: 'serra' },
    ]
    // Bruno (regra geral): cimento 2% + furadeira 5% (maior) + tinta 0,5% (menor).
    const bruno = calcularComissaoVendedor(c, 'bruno', itens, [])
    expect(bruno.comissao).toBe(20 + 50 + 5)
    expect(bruno).toMatchObject({ baseRegra: 1000, baseEspecial: 2000, baseSemComissao: 1000 })
    expect(bruno.regra?.id).toBe('g')
    // Ana (regra dela): cimento 3% + furadeira 7% + tinta 3% (não está na lista dela).
    expect(calcularComissaoVendedor(c, 'ana', itens, []).comissao).toBe(30 + 70 + 30)
    // Devolução sai item a item, pelo percentual do produto devolvido.
    const devolver = (produtoId: string, valor: number, geraComissao = true) => calcularComissaoVendedor(c, 'bruno', itens, [{ valor, geraComissao, produtoId }]).comissao
    expect(devolver('cimento', 500)).toBe(10 + 50 + 5)
    expect(devolver('furadeira', 500)).toBe(20 + 25 + 5)
    // Produto que não gera comissão: devolver não tira nada dos outros.
    expect(devolver('serra', 1000, false)).toBe(20 + 50 + 5)
    // Devolveu mais do que vendeu no período: abate o excesso, sem ficar negativa.
    expect(devolver('furadeira', 2000)).toBe(0)
  })

  it('a regra de salário do cargo manda na regra do vendedor', () => {
    const c = completarConfigComissao({
      regras: [
        { id: 'g', nome: 'Geral', vendedorIds: [], tipo: 'percentual', percentual: 2, faixas: [], produtosEspeciais: [] },
        { id: 'ana', nome: 'Ana', vendedorIds: ['ana'], tipo: 'percentual', percentual: 3, faixas: [], produtosEspeciais: [] },
      ],
    })
    const itens = [{ valor: 1000, geraComissao: true, produtoId: 'cimento' }]
    // Cargo sem regra de salário: vale a escolha por vendedor.
    expect(calcularComissaoVendedor(c, 'ana', itens, []).comissao).toBe(30)
    // Cargo escolheu a regra "Geral": vale ela, mesmo a Ana tendo regra própria.
    expect(calcularComissaoVendedor(c, 'ana', itens, [], 'g').comissao).toBe(20)
    // Cargo com "Sem comissão", ou regra excluída: não paga.
    expect(calcularComissaoVendedor(c, 'ana', itens, [], null)).toMatchObject({ comissao: 0, regra: null })
    expect(calcularComissaoVendedor(c, 'ana', itens, [], 'excluida').comissao).toBe(0)
  })

  it('validação', () => {
    expect(validarConfigComissao(CONFIG_COMISSAO_PADRAO)).toBe('')
    const regra = CONFIG_COMISSAO_PADRAO.regras[0]
    expect(validarConfigComissao({ ...CONFIG_COMISSAO_PADRAO, regras: [{ ...regra, tipo: 'faixas', faixas: [{ ate: 100, percentual: 1 }] }] })).toMatch(/última faixa/)
    expect(validarConfigComissao({ ...CONFIG_COMISSAO_PADRAO, regras: [{ ...regra, nome: '' }] })).toMatch(/nome/)
    // Várias regras para os mesmos vendedores podem (o cargo escolhe); nomes repetidos não.
    expect(validarConfigComissao({ ...CONFIG_COMISSAO_PADRAO, regras: [regra, { ...regra, id: 'outra', nome: 'Outra' }] })).toBe('')
    expect(validarConfigComissao({ ...CONFIG_COMISSAO_PADRAO, regras: [regra, { ...regra, id: 'outra', nome: ` ${regra.nome.toUpperCase()} ` }] })).toMatch(/Já existe/)
    expect(validarConfigComissao({ ...CONFIG_COMISSAO_PADRAO, regras: [] })).toMatch(/pelo menos uma/)
    const duplicado = { ...regra, produtosEspeciais: [{ produtoId: 'p', percentual: 1 }, { produtoId: 'p', percentual: 2 }] }
    expect(validarConfigComissao({ ...CONFIG_COMISSAO_PADRAO, regras: [duplicado] })).toMatch(/duas vezes/)
    expect(validarConfigComissao({ ...CONFIG_COMISSAO_PADRAO, regras: [{ ...regra, produtosEspeciais: [{ produtoId: 'p', percentual: 80 }] }] })).toMatch(/entre 0 e 50/)
  })
})

describe('Promoções', () => {
  const produtos = [{ id: 'p1', nome: 'Cimento', precoVenda: 40, precoCusto: 30 }]
  const base: Promocao = { id: 'x', nome: 'Semana', ativo: true, inicio: '2026-12-01', fim: '2026-12-07', tipo: 'percentual', valor: 10, produtoIds: ['p1'], observacoes: '' }

  it('preço promocional e trava de custo', () => {
    expect(precoNaPromocao(base, 40)).toBe(36)
    expect(validarPromocao(base, produtos)).toBe('')
    expect(validarPromocao({ ...base, valor: 30 }, produtos)).toMatch(/abaixo do custo/)
    expect(validarPromocao({ ...base, fim: '2026-11-01' }, produtos)).toMatch(/fim/)
  })

  it('vigência e melhor preço', () => {
    expect(situacaoPromocao(base, '2026-11-30')).toBe('agendada')
    expect(situacaoPromocao(base, '2026-12-03')).toBe('vigente')
    expect(situacaoPromocao(base, '2026-12-08')).toBe('encerrada')
    const fixo: Promocao = { ...base, id: 'y', tipo: 'preco_fixo', valor: 35 }
    expect(melhorPromocao([base, fixo], 'p1', 40, '2026-12-03')?.preco).toBe(35)
    expect(melhorPromocao([base], 'p1', 40, '2026-12-10')).toBeNull()
  })
})

describe('Metas de vendas', () => {
  it('validação e aviso da soma', () => {
    const m = { ...metaVazia('2026-12'), geral: 100000, porVendedor: { a: 40000, b: 40000 } }
    expect(validarMeta(m)).toBe('')
    expect(validarMeta({ ...m, geral: -1 })).toMatch(/negativa/)
    expect(avisosMeta(m)[0]).toMatch(/falta/)
    expect(avisosMeta({ ...m, porVendedor: { a: 60000, b: 50000 } })[0]).toMatch(/passa/)
    expect(avisosMeta({ ...m, porVendedor: { a: 50000, b: 50000 } })).toEqual([])
  })

  it('percentual, projeção e quanto falta por dia', () => {
    // dia 10 de dezembro (31 dias): vendeu 30 mil de 100 mil
    const p = progresso(100000, 30000, '2026-12', '2026-12-10')
    expect(p.percentual).toBe(30)
    expect(p.projecao).toBe(93000)
    expect(p.faltaPorDia).toBe(Math.round((70000 / 22) * 100) / 100)
    expect(progresso(100000, 120000, '2026-11', '2026-12-10').projecao).toBe(120000)
    expect(progresso(null, 5000, '2026-12', '2026-12-10').percentual).toBeNull()
  })
})

describe('CRM dos orçamentos', () => {
  it('situação e contato atrasado', () => {
    expect(situacaoCrm({ status: 'convertido' }, '2026-12-02')).toBe('ganho')
    expect(situacaoCrm({ status: 'perdido' }, '2026-12-02')).toBe('perdido')
    expect(situacaoCrm({ status: 'em_aberto', validade: '2026-12-01' }, '2026-12-02')).toBe('vencido')
    expect(situacaoCrm({ status: 'em_aberto', validade: '2026-12-05' }, '2026-12-02')).toBe('negociacao')
    expect(contatoAtrasado({ status: 'em_aberto', validade: '2026-12-09', crm: { proximoContato: '2026-12-01' } }, '2026-12-02')).toBe(true)
  })

  it('contato agendado: só em orçamento ainda aberto', () => {
    const crm = { proximoContato: '2026-12-04' }
    expect(proximoContatoAgendado({ status: 'em_aberto', validade: '2026-12-09', crm }, '2026-12-02')).toBe('2026-12-04')
    expect(proximoContatoAgendado({ status: 'em_aberto', validade: '2026-12-01', crm }, '2026-12-02')).toBe('2026-12-04')
    expect(proximoContatoAgendado({ status: 'convertido', crm }, '2026-12-02')).toBe('')
    expect(proximoContatoAgendado({ status: 'em_aberto', validade: '2026-12-09' }, '2026-12-02')).toBe('')
  })
})
