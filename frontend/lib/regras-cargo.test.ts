import { describe, expect, it, vi } from 'vitest'
import type { Banco } from '@/lib/servidor/banco-json'

// Banco em memória: estes testes nunca tocam o arquivo de dados.
const memoria = vi.hoisted(() => ({ banco: {} as Record<string, unknown> }))
vi.mock('@/lib/servidor/banco-json', async (original) => {
  const real = await original<typeof import('@/lib/servidor/banco-json')>()
  return {
    ...real,
    lerBanco: async () => memoria.banco,
    alterarBanco: async <T,>(alterar: (banco: Banco) => T | Promise<T>) => alterar(memoria.banco as Banco),
  }
})

import {
  CONFLITOS_FUNCOES,
  conflitosDasPermitidas,
  escopoCompletoDoCargo,
  escopoDoCargo,
  lerValorLimite,
  limiteDoCargoPara,
  normalizarLimites,
} from '@/lib/regras-cargo'
import { todasAsPermissoes } from '@/lib/excecoes-acesso'
import { alteraAcesso } from '@/lib/autorizacao'
import { tratarBaixas } from '@/lib/servidor/baixas'
import { ehVendedorRestrito } from '@/lib/servidor/vendas-gestao'
import { linhasDaMudancaDoCargo } from '@/lib/servidor/excecoes-acesso'

const financeiro = {
  id: 'c-fin',
  nome: 'Financeiro',
  acesso: { administrador: false, permitidas: ['contas-a-pagar/ver', 'contas-a-pagar/edit', 'contas-a-pagar/baixar', 'contas-a-pagar/estornar'] },
  limites: { pagamento: 1000, estorno: 200 },
}

function bancoComTitulo(valorTotal: number) {
  return {
    cargos: [financeiro],
    funcionarios: [{ id: 'p1', nome: 'Fin', cargoId: 'c-fin' }],
    contas: [{ id: 'cx', nome: 'Caixa' }],
    movimentacoesFinanceiras: [],
    contasAPagar: [{ id: 't1', codigo: 'CP-1', status: 'aberto', valorTotal, saldoDevedor: valorTotal, valorPagoPrincipal: 0 }],
  }
}

describe('regras do cargo', () => {
  it('lê o valor do limite em reais; em branco = sem limite', () => {
    expect(lerValorLimite('')).toEqual({ valor: null, erro: '' })
    expect(lerValorLimite('5.000,50')).toEqual({ valor: 5000.5, erro: '' })
    expect(lerValorLimite('1200')).toEqual({ valor: 1200, erro: '' })
    expect(lerValorLimite('abc').erro).toBeTruthy()
    expect(normalizarLimites({ pagamento: -5, estorno: 10, outro: 3 })).toEqual({ pagamento: null, pedidoCompra: null, estorno: 10 })
  })

  it('Administrador não tem limite e vê todos', () => {
    const admin = { nome: 'Vendedor chefe', acesso: { administrador: true }, limites: { pagamento: 1 }, escopo: { orcamentos: 'meus' as const } }
    expect(limiteDoCargoPara(admin, 'pagamento')).toBeNull()
    expect(escopoDoCargo(admin, 'orcamentos')).toBe('todos')
  })

  it('escopo: sem escolha gravada segue o nome (vendedor = só os meus); a escolha gravada vale mais', () => {
    expect(escopoDoCargo({ nome: 'Vendedor externo' }, 'orcamentos')).toBe('meus')
    expect(escopoDoCargo({ nome: 'Gerente' }, 'orcamentos')).toBe('todos')
    expect(escopoDoCargo({ nome: 'Vendedor', escopo: { orcamentos: 'todos' } }, 'orcamentos')).toBe('todos')
    expect(escopoCompletoDoCargo({ nome: 'Gerente', escopo: { 'pedidos-venda': 'meus' } })).toEqual({ orcamentos: 'todos', 'pedidos-venda': 'meus' })
  })

  it('todo conflito de funções aponta para permissões que existem', () => {
    const existentes = new Set(todasAsPermissoes().map((p) => p.chave))
    for (const c of CONFLITOS_FUNCOES) for (const chave of [...c.lado1, ...c.lado2]) expect(existentes.has(chave), chave).toBe(true)
    const avisos = conflitosDasPermitidas(['clientes/ver', 'clientes/create', 'clientes-aprovacao/ver', 'clientes-aprovacao/approve'])
    expect(avisos.map((a) => a.conflito.id)).toEqual(['cliente-aprovacao'])
    expect(conflitosDasPermitidas(['clientes/ver', 'clientes/create'])).toEqual([])
  })

  it('mudar limite ou escopo do cargo é mudança de acesso (só o Administrador)', () => {
    expect(alteraAcesso('cargos', { limites: { pagamento: 5000 } }, financeiro)).toBe(true)
    expect(alteraAcesso('cargos', { limites: { pagamento: 1000, estorno: 200 } }, financeiro)).toBe(false)
    expect(alteraAcesso('cargos', { escopo: { orcamentos: 'meus', 'pedidos-venda': 'meus' } }, { nome: 'Vendedor' })).toBe(false)
    expect(alteraAcesso('cargos', { escopo: { orcamentos: 'todos', 'pedidos-venda': 'meus' } }, { nome: 'Vendedor' })).toBe(true)
    // Cargo novo com o padrão (como a tela manda) não é mudança de acesso.
    expect(alteraAcesso('cargos', { nome: 'Estoquista', limites: { pagamento: null }, escopo: { orcamentos: 'todos', 'pedidos-venda': 'todos' } }, undefined)).toBe(false)
    expect(alteraAcesso('cargos', { nome: 'Vendedor 2', escopo: { orcamentos: 'todos', 'pedidos-venda': 'todos' } }, undefined)).toBe(true)
  })

  it('histórico do cargo registra limites e escopo', () => {
    const linhas = linhasDaMudancaDoCargo(financeiro as never, { limites: { pagamento: 2000, estorno: 200 }, escopo: { orcamentos: 'meus' } })
    expect(linhas).toEqual([
      expect.stringMatching(/^Valor máximo de conta a pagar que pode dar baixa: de até R\$\s1\.000,00 para até R\$\s2\.000,00\.$/),
      'Escopo em Orçamentos: de "Todos" para "Só os meus".',
    ])
  })
})

describe('servidor: limites de valor e escopo', () => {
  it('baixa de conta a pagar acima do limite do cargo é recusada (pelo valor total da conta)', async () => {
    memoria.banco = bancoComTitulo(1500)
    const usuario = { id: 'p1', nome: 'Fin', cargoId: 'c-fin' }
    const parcial = await tratarBaixas('POST', ['contas-a-pagar', 'baixas'], { contaId: 'cx', itens: [{ parcelaId: 't1', valorPrincipal: 500 }] }, usuario)
    expect(parcial?.status).toBe(403)
    expect(JSON.stringify(parcial?.corpo)).toMatch(/passa do limite do seu cargo/)
    memoria.banco = bancoComTitulo(900)
    const ok = await tratarBaixas('POST', ['contas-a-pagar', 'baixas'], { contaId: 'cx', itens: [{ parcelaId: 't1', valorPrincipal: 900 }] }, usuario)
    expect(ok?.status).toBe(201)
  })

  it('estorno acima do limite é recusado', async () => {
    memoria.banco = bancoComTitulo(900)
    const usuario = { id: 'p1', nome: 'Fin', cargoId: 'c-fin' }
    const r = await tratarBaixas('POST', ['contas-a-pagar', 'baixas'], { contaId: 'cx', itens: [{ parcelaId: 't1', valorPrincipal: 900 }] }, usuario)
    const baixaId = (r?.corpo as { baixas: { id: string }[] }).baixas[0].id
    const estorno = await tratarBaixas('POST', ['contas-a-pagar', 'baixas', baixaId, 'cancelar'], {}, usuario)
    expect(estorno?.status).toBe(403)
    const semLimite = { ...financeiro, limites: { pagamento: 1000, estorno: null } }
    ;(memoria.banco as { cargos: unknown[] }).cargos = [semLimite]
    const depois = await tratarBaixas('POST', ['contas-a-pagar', 'baixas', baixaId, 'cancelar'], {}, usuario)
    expect(depois?.status ?? 200).toBe(200)
  })

  it('"só os meus" vem do escopo do cargo, separado por tela', () => {
    const banco = {
      cargos: [{ id: 'c-g', nome: 'Gerente', acesso: { administrador: false, permitidas: ['orcamentos/ver'] }, escopo: { orcamentos: 'meus', 'pedidos-venda': 'todos' } }],
    } as unknown as Banco
    const usuario = { id: 'p9', nome: 'G', cargoId: 'c-g' }
    expect(ehVendedorRestrito(banco, usuario, 'orcamentos')).toBe(true)
    expect(ehVendedorRestrito(banco, usuario, 'pedidos-venda')).toBe(false)
  })
})
