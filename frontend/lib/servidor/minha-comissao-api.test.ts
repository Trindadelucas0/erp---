// @vitest-environment node
/** GET /metas-vendas/minha-comissao pela API: o vendedor vê a própria comissão, sem ter a tela Relatórios › Comissão. */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { NextRequest } from 'next/server'
import { afterAll, beforeAll, expect, it } from 'vitest'

type Tratar = (req: NextRequest, contexto: { params: Promise<{ rota: string[] }> }) => Promise<Response>

const pastaOriginal = process.cwd()
let pasta = ''
let GET: Tratar

async function ler(quem: string, rota: string) {
  const req = new NextRequest(`http://localhost/api${rota}`, { headers: { authorization: `Bearer tk-${quem}` } })
  const r = await GET(req, { params: Promise.resolve({ rota: rota.split('?')[0].split('/').filter(Boolean) }) })
  return { status: r.status, json: await r.json() }
}

beforeAll(async () => {
  const agora = new Date().toISOString()
  const venda = (id: string, vendedorId: string, total: number) => ({
    id, numero: id, data: agora.slice(0, 10), status: 'entregue', vendedorId, clienteId: 'c1', pagamento: { recebidoEm: agora }, itens: [{ id: 'i', produtoId: 'p1', total }],
  })
  pasta = mkdtempSync(path.join(tmpdir(), 'erp-comissao-'))
  mkdirSync(path.join(pasta, 'dados'))
  writeFileSync(
    path.join(pasta, 'dados', 'db.json'),
    JSON.stringify({
      usuarios: [],
      papeis: [],
      ncms: [],
      empresas: [{ id: 'e1', name: 'Empresa teste', active: true }],
      cargos: [
        { id: 'cg-admin', nome: 'Administrador', fixo: 'administrador', acesso: { administrador: true, paginas: [], permissoes: [] } },
        { id: 'cg-vend', nome: 'Vendedor', acesso: { administrador: false, paginas: ['orcamentos'], permissoes: ['vendas:view'] } },
      ],
      funcionarios: ['adm', 'ana', 'bia'].map((id) => ({ id, nome: `Pessoa ${id}`, cargoId: id === 'adm' ? 'cg-admin' : 'cg-vend', ativo: true, acesso: { habilitado: true } })),
      sessoes: Object.fromEntries(['adm', 'ana', 'bia'].map((p) => [`tk-${p}`, { pessoaId: p, criadaEm: agora }])),
      produtos: [{ id: 'p1', sku: '1', flagComissao: true }],
      clientes: [{ id: 'c1', nome: 'Cliente' }],
      pedidosVenda: [venda('1', 'ana', 1000), venda('2', 'bia', 7000), { ...venda('3', 'ana', 500), status: 'aguardando_pagamento', pagamento: null }, { ...venda('4', 'bia', 900), status: 'aguardando_pagamento', pagamento: null }],
    })
  )
  process.chdir(pasta)
  GET = ((await import('@/app/api/[...rota]/route')) as unknown as { GET: Tratar }).GET
}, 120_000)

afterAll(() => {
  process.chdir(pastaOriginal)
  rmSync(pasta, { recursive: true, force: true })
})

it('cada vendedor recebe só a própria comissão, mesmo pedindo a de outro', async () => {
  // Regra padrão: 2% quando o cliente paga.
  expect(await ler('ana', '/metas-vendas/minha-comissao')).toMatchObject({ status: 200, json: { comissao: 20, base: 1000 } })
  expect((await ler('ana', '/metas-vendas/minha-comissao?vendedorId=bia')).json.comissao).toBe(20)
  // Vendas e previsão também: só as dela, e o que espera pagamento não soma.
  const ana = (await ler('ana', '/metas-vendas/minha-comissao')).json
  expect([ana.vendas, ana.aReceber].map((l) => l.map((x: { numero: string; comissao: number }) => [x.numero, x.comissao]))).toEqual([[['1', 20]], [['3', 10]]])
  // Mês passado vem pedido na tela; mês inválido ou futuro cai no atual.
  expect((await ler('ana', '/metas-vendas/minha-comissao?competencia=2024-05')).json).toMatchObject({ competencia: '2024-05', comissao: 0, vendas: [], aReceber: [] })
  for (const mes of ['2999-01', '2099-01', 'abc']) expect((await ler('ana', `/metas-vendas/minha-comissao?competencia=${mes}`)).json.competencia).toBe(ana.mesAtual)
  expect((await ler('bia', '/metas-vendas/minha-comissao')).json.comissao).toBe(140)
  expect((await ler('ana', '/relatorios/comissao')).status).toBe(403)
  expect((await ler('ninguem', '/metas-vendas/minha-comissao')).status).toBe(401)
})
