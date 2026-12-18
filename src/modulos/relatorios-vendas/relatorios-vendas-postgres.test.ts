import { randomUUID } from 'node:crypto'
import { expect, it } from 'vitest'

const executar = process.env.ERP_RUN_POSTGRES_TESTS === '1' && process.env.DB_NAME === 'erp_main2_test'

it.skipIf(!executar)('consolida vendas e devoluções e protege a comissão por empresa e permissão', async () => {
  await import('../../../scripts/carregar-url-do-banco.js')
  const { clientePrisma: db } = await import('../../compartilhado/banco-dados/cliente-prisma.js')
  const { criarServidor } = await import('../../infraestrutura/http/servidor.js')
  const { dashboardVendas } = await import('./relatorios-vendas.js')
  const app = await criarServidor()
  const empresas: string[] = []
  const usuarios: string[] = []
  try {
    for (const name of ['Relatórios teste', 'Outra empresa teste']) {
      empresas.push((await db.company.create({ data: { name, cnpj: randomUUID() } })).id)
    }
    const [companyId, outra] = empresas
    async function acesso(conceder: boolean) {
      const usuario = await db.user.create({ data: {
        name: 'Vendedor teste', email: randomUUID() + '@erp.invalid', password: randomUUID(),
        companies: { create: empresas.map((companyId) => ({ companyId })) },
      } })
      usuarios.push(usuario.id)
      if (conceder) {
        const permissoes = await db.permission.findMany({ where: { module: { in: ['relatorio-vendas', 'comissao-vendas'] } } })
        await db.userPermission.createMany({ data: permissoes.map((p) => ({ userId: usuario.id, permissionId: p.id })) })
      }
      return { id: usuario.id, token: app.jwt.sign({ idDoUsuario: usuario.id, tokenVersion: 0 }) }
    }
    const vendedor = await acesso(true)
    const semAcesso = await acesso(false)
    const produto = await db.produto.create({ data: { companyId, nomeVenda: 'Item teste', marca: 'Teste', sku: 'R-1', flagComissao: true, precoCusto: 30 } })
    const data = new Date('2026-12-01')
    const orcamento = await db.orcamento.create({ data: {
      companyId, data, numero: 'O-1', clienteNome: 'Cliente teste', vendedorId: vendedor.id,
      pedidoVenda: { create: { companyId, data, numero: 'P-1', clienteNome: 'Cliente teste', total: 100,
        itens: { create: { produtoId: produto.id, descricao: 'Item teste', codigo: 'R-1', quantidade: 2, total: 100, precoUnitario: 50 } },
      } },
    }, include: { pedidoVenda: { include: { itens: true } } } })
    const venda = await db.vendaCaixa.create({ data: {
      companyId, numero: 1, clienteNome: 'Cliente teste', orcamentoId: orcamento.id, formaPagamento: 'pix',
      pagaEm: new Date('2026-12-01T10:00:00Z'),
    } })
    await db.devolucaoVenda.create({ data: {
      companyId, vendaId: venda.id, status: 'recebida', valorTotal: 50, motivo: 'Teste',
      hashSolicitacao: 'teste', operacaoId: randomUUID(), solicitadaPor: vendedor.id, recebidaEm: new Date('2026-12-02T10:00:00Z'),
      itens: { create: { pedidoItemId: orcamento.pedidoVenda!.itens[0].id, quantidade: 1, valor: 50 } },
    } })
    const chamar = (url: string, token = vendedor.token, ativa = companyId, payload?: object) => app.inject({
      method: payload ? 'PUT' : 'GET', url: '/relatorios' + url, payload,
      headers: { authorization: 'Bearer ' + token, 'x-company-id': ativa },
    })
    const vendas = '/vendas?inicio=2026-12-01&fim=2026-12-02'
    expect((await chamar(vendas, semAcesso.token)).statusCode).toBe(403)
    expect((await chamar('/vendas?inicio=2026-02-31&fim=2026-12-02')).statusCode).toBe(400)
    expect((await chamar(vendas)).json()).toMatchObject({
      totais: { faturamento: '100', devolucoes: '50', liquido: '50', margem: '20' },
      porProduto: [{ codigo: 'R-1', valor: '50', custo: '30', margem: '20' }],
    })
    expect((await chamar(vendas, vendedor.token, outra)).json()).toMatchObject({ totais: { liquido: '0' }, pedidos: [] })
    const dashboard = await dashboardVendas(companyId, '2026-12-02')
    expect(dashboard.vendas.mes.total.toString()).toBe('50')
    const comissao = '/comissao/2026-12'
    const regra = { vendedorId: vendedor.id, percentual: '10' }
    expect((await chamar(comissao, vendedor.token, outra, regra)).statusCode).toBe(404)
    expect((await chamar(comissao, vendedor.token, companyId, regra)).statusCode).toBe(204)
    expect((await chamar('/comissao?competencia=2026-12')).json()).toMatchObject({
      vendedores: [{ id: vendedor.id, base: '100', devolvido: '50', liquido: '50', comissao: '5' }],
    })
    const faixas = [{ ate: '30', percentual: '5' }, { ate: null, percentual: '10' }]
    const progressiva = { vendedorId: vendedor.id, faixas }
    const limitesInvalidos = { ...progressiva, faixas: [
      { ate: null, percentual: '5' }, { ate: '30', percentual: '5' }, { ate: null, percentual: '10' },
    ] }
    expect((await chamar(comissao, vendedor.token, companyId, limitesInvalidos)).statusCode).toBe(400)
    expect((await chamar(comissao, vendedor.token, outra, progressiva)).statusCode).toBe(404)
    expect((await chamar(comissao, vendedor.token, companyId, progressiva)).statusCode).toBe(204)
    expect((await chamar('/comissao?competencia=2026-12')).json()).toMatchObject({
      vendedores: [{ id: vendedor.id, percentual: null, faixas, comissao: '3.5' }],
    })
    expect((await chamar(comissao, vendedor.token, companyId, regra)).statusCode).toBe(204)
    expect(await db.comissaoVendasFaixa.count({ where: { companyId } })).toBe(0)
  } finally {
    await app.close()
    const filtro = { companyId: { in: empresas } }
    await db.comissaoVendasRegra.deleteMany({ where: filtro })
    await db.devolucaoVenda.deleteMany({ where: filtro })
    await db.vendaCaixa.deleteMany({ where: filtro })
    await db.pedidoVenda.deleteMany({ where: filtro })
    await db.orcamento.deleteMany({ where: filtro })
    await db.produto.deleteMany({ where: filtro })
    await db.logDeAuditoria.deleteMany({ where: { usuarioId: { in: usuarios } } })
    await db.user.deleteMany({ where: { id: { in: usuarios } } })
    await db.company.deleteMany({ where: { id: { in: empresas } } })
    await db.$disconnect()
  }
}, 60000)
