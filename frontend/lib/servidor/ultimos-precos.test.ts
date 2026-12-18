// @vitest-environment node
/**
 * Últimos preços de um produto para o cliente do orçamento (GET /orcamentos/ultimos-precos),
 * num banco de teste em pasta temporária.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { NextRequest } from 'next/server'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

type Tratar = (req: NextRequest, contexto: { params: Promise<{ rota: string[] }> }) => Promise<Response>

const pastaOriginal = process.cwd()
let pasta = ''
let tratarGet: Tratar

const agora = new Date().toISOString()
const VENDAS = ['vendas:view', 'vendas:create', 'vendas:edit', 'vendas:approve']
const pessoa = (id: string, cargoId: string) => ({ id, nome: `Pessoa ${id}`, cargoId, ativo: true, acesso: { habilitado: true } })
const cargo = (id: string, nome: string) => ({ id, nome, acesso: { administrador: false, paginas: ['orcamentos', 'pedidos-venda'], permissoes: VENDAS, bloqueios: [] } })
const pedido = (id: string, numero: number, data: string, vendedorId: string, clienteDocumento: string, itens: Record<string, unknown>[], extra: Record<string, unknown> = {}) => ({
  id,
  numero: String(numero),
  data,
  status: 'pago',
  vendedorId,
  clienteNome: 'Cliente',
  clienteDocumento,
  total: 0,
  itens,
  ...extra,
})

function bancoDeTeste() {
  return {
    usuarios: [],
    papeis: [],
    empresas: [{ id: 'e1', name: 'Empresa teste', active: true }],
    cargos: [cargo('cg-vendedor', 'Vendedor'), cargo('cg-gerente', 'Gerente')],
    funcionarios: [pessoa('ana', 'cg-vendedor'), pessoa('bia', 'cg-vendedor'), pessoa('gerente', 'cg-gerente')],
    sessoes: Object.fromEntries(['ana', 'bia', 'gerente'].map((p) => [`tk-${p}`, { pessoaId: p, criadaEm: agora }])),
    clientes: [{ id: 'c1', nome: 'Cliente', cnpj: '11.222.333/0001-81' }],
    orcamentos: [],
    pedidosVenda: [
      pedido('pv1', 1, '2026-10-01', 'ana', '11222333000181', [{ produtoId: 'p1', codigo: '001', quantidade: 2, unidade: 'UN', precoUnitario: 10, percentualDesconto: 0 }]),
      pedido('pv2', 2, '2026-11-01', 'bia', '', [{ produtoId: 'p1', codigo: '001', quantidade: 5, unidade: 'UN', precoUnitario: 10, percentualDesconto: 20 }], { clienteId: 'c1' }),
      // Só o código bate (pedido antigo, sem produtoId).
      pedido('pv3', 3, '2026-12-01', 'ana', '11222333000181', [{ codigo: '001', quantidade: 1, unidade: 'UN', precoUnitario: 9, percentualDesconto: 0 }]),
      // Não entram: cancelado, outro cliente, outro produto.
      pedido('pv4', 4, '2026-12-02', 'ana', '11222333000181', [{ produtoId: 'p1', codigo: '001', quantidade: 1, precoUnitario: 1 }], { status: 'cancelado' }),
      pedido('pv5', 5, '2026-12-03', 'ana', '99888777000166', [{ produtoId: 'p1', codigo: '001', quantidade: 1, precoUnitario: 2 }]),
      pedido('pv6', 6, '2026-12-04', 'ana', '11222333000181', [{ produtoId: 'p2', codigo: '002', quantidade: 1, precoUnitario: 3 }]),
    ],
  }
}

async function consultar(quem: string, consulta: string) {
  const req = new NextRequest(`http://localhost/api/orcamentos/ultimos-precos${consulta}`, { method: 'GET', headers: { authorization: `Bearer tk-${quem}` } })
  const resposta = await tratarGet(req, { params: Promise.resolve({ rota: ['orcamentos', 'ultimos-precos'] }) })
  const json = (await resposta.json().catch(() => null)) as { vendas?: Record<string, unknown>[]; total?: number; soMinhasVendas?: boolean; mensagem?: string } | null
  return { status: resposta.status, json: json ?? {} }
}

beforeAll(async () => {
  pasta = mkdtempSync(path.join(tmpdir(), 'erp-ultimos-precos-'))
  mkdirSync(path.join(pasta, 'dados'))
  writeFileSync(path.join(pasta, 'dados', 'db.json'), JSON.stringify(bancoDeTeste()))
  process.chdir(pasta)
  const rota = await import('@/app/api/[...rota]/route')
  tratarGet = rota.GET as unknown as Tratar
}, 120_000)

afterAll(() => {
  process.chdir(pastaOriginal)
  rmSync(pasta, { recursive: true, force: true })
})

describe('últimos preços do produto para o cliente', () => {
  it('traz as vendas do produto a este cliente, da mais recente para a mais antiga, sem cancelado, outro cliente ou outro produto', async () => {
    const r = await consultar('gerente', '?documento=11.222.333/0001-81&produtoId=p1&codigo=001')
    expect(r.status).toBe(200)
    expect(r.json.vendas!.map((v) => v.pedidoNumero)).toEqual(['3', '2', '1'])
    expect(r.json.soMinhasVendas).toBe(false)
    expect(r.json.vendas![1]).toMatchObject({ quantidade: 5, precoUnitario: 10, percentualDesconto: 20, precoLiquido: 8, vendedorNome: 'Pessoa bia' })
  })

  it('o vendedor só vê as vendas dele', async () => {
    const r = await consultar('ana', '?documento=11222333000181&produtoId=p1&codigo=001')
    expect(r.json.vendas!.map((v) => v.pedidoNumero)).toEqual(['3', '1'])
    expect(r.json.soMinhasVendas).toBe(true)
  })

  it('acha o cliente também pelo código do cadastro, sem documento', async () => {
    const r = await consultar('gerente', '?cliente=c1&codigo=001')
    expect(r.json.vendas!.map((v) => v.pedidoNumero)).toEqual(['3', '2', '1'])
  })

  it('sem cliente ou sem produto, explica o que falta', async () => {
    expect((await consultar('gerente', '?produtoId=p1')).status).toBe(400)
    expect((await consultar('gerente', '?documento=11222333000181')).status).toBe(400)
  })
})
