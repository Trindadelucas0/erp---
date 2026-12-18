import { randomUUID } from 'node:crypto'
import { expect, it } from 'vitest'

const executar = process.env.ERP_RUN_POSTGRES_TESTS === '1' && process.env.DB_NAME === 'erp_main2_test'

it.skipIf(!executar)('registra turno, recebimento dividido e financeiro uma única vez no PostgreSQL', async () => {
  await import('../../../scripts/carregar-url-do-banco.js')
  const { clientePrisma: db } = await import('../../compartilhado/banco-dados/cliente-prisma.js')
  const { criarServidor } = await import('../../infraestrutura/http/servidor.js')
  const app = await criarServidor()
  const empresas: string[] = []
  const usuarios: string[] = []
  let permissaoCriada: string | undefined
  try {
    for (const name of ['Caixa teste', 'Outra empresa teste']) {
      empresas.push((await db.company.create({ data: { name, cnpj: randomUUID() } })).id)
    }
    const [companyId, outra] = empresas
    const chave = 'vendas:create'
    const existente = await db.permission.findUnique({ where: { key: chave } })
    const permissao = existente ?? await db.permission.create({ data: { key: chave, module: 'vendas', action: 'create' } })
    if (!existente) permissaoCriada = permissao.id
    async function usuario(operar: boolean) {
      const u = await db.user.create({ data: {
        name: 'Caixa teste', email: randomUUID() + '@erp.invalid', password: randomUUID(),
        companies: { create: empresas.map((companyId) => ({ companyId })) },
      } })
      usuarios.push(u.id)
      if (operar) await db.userPermission.create({ data: { userId: u.id, permissionId: permissao.id } })
      return app.jwt.sign({ idDoUsuario: u.id, tokenVersion: 0 })
    }
    const operador = await usuario(true)
    const outroOperador = await usuario(true)
    const negado = await usuario(false)
    const carteira = await db.contaEmpresa.create({ data: { companyId, nome: 'Carteira', tipo: 'caixa' } })
    const banco = await db.contaEmpresa.create({ data: { companyId, nome: 'Banco', tipo: 'bancaria' } })
    const plano = await db.planoFinanceiro.create({ data: { companyId, nome: 'Receita de vendas', codigo: '1', tipo: 'receita' } })
    const produto = await db.produto.create({ data: { companyId, nomeVenda: 'Insumo teste', sku: '123', marca: 'Teste' } })
    const adquirente = await db.adquirente.create({ data: { companyId, nome: 'Adquirente teste' } })
    const cartao = await db.cartaoPagamento.create({ data: {
      companyId, adquirenteId: adquirente.id, bandeira: 'visa', tipo: 'credito', nomeExibicao: 'Visa teste',
      taxas: { create: { numeroParcelas: 2, taxaPercentual: '4', prazoDias: 30 } },
    } })
    const orcamento = await db.orcamento.create({ data: {
      companyId, numero: 'ORC-1', data: new Date(), clienteNome: 'Cliente teste',
      itens: { create: { codigo: '123', descricao: 'Insumo teste', quantidade: 5, precoUnitario: 20 } },
    } })
    const req = (url: string, payload?: object, token = operador, ativa = companyId) => app.inject({
      method: payload ? 'POST' : 'GET', url: '/receber-pagamento' + url, payload,
      headers: { authorization: 'Bearer ' + token, 'x-company-id': ativa },
    })
    const corpo = {
      planoId: plano.id, operacaoId: randomUUID(), pagamentos: [
        { forma: 'dinheiro', valor: '30,00', valorEntregue: '50' },
        { forma: 'pix', valor: '20', contaId: banco.id },
        { forma: 'cartao_credito', valor: '50', cartaoId: cartao.id, parcelas: 2 },
      ],
    }
    const receber = '/orcamentos/' + orcamento.id + '/caixa'
    expect((await req('/caixa', undefined, negado)).statusCode).toBe(403)
    expect((await req(receber, corpo, operador, outra)).statusCode).toBe(404)
    expect((await req(receber, corpo)).statusCode).toBe(409)
    const abrir = '/caixa/turnos'
    const abertura = { carteiraId: carteira.id, valorAbertura: '100' }
    expect((await req(abrir, abertura, operador, outra)).statusCode).toBe(400)
    const turnos = await Promise.all([req(abrir, abertura), req(abrir, abertura)])
    expect(turnos.map((r) => r.statusCode)).toEqual([200, 200])
    const turnoId = turnos[0].json().id
    expect(turnos[1].json().id).toBe(turnoId)
    const invalido = { ...corpo, pagamentos: corpo.pagamentos.map((p) => p.forma === 'cartao_credito' ? { ...p, parcelas: 3 } : p) }
    expect((await req(receber, invalido)).statusCode).toBe(400)
    expect(await db.contaReceber.count({ where: { companyId } })).toBe(0)
    expect(await db.vendaCaixa.count({ where: { companyId } })).toBe(0)
    const resultados = await Promise.all([req(receber, corpo), req(receber, corpo)])
    expect(resultados.map((r) => r.statusCode)).toEqual([200, 200])
    const resultado = resultados[0].json()
    expect(resultado).toEqual(resultados[1].json())
    expect(resultado.total).toBe('100')
    expect(resultado.venda.separacoes).toHaveLength(1)
    expect(await db.vendaCaixa.count({ where: { companyId } })).toBe(1)
    expect(await db.requisicaoWms.count({ where: { companyId } })).toBe(1)
    expect(await db.contaReceber.count({ where: { companyId } })).toBe(3)
    expect((await req(receber, { ...corpo, observacao: 'alterada' })).statusCode).toBe(409)
    const parcelas = await db.contaReceberParcela.findMany({
      where: { contaReceber: { companyId, pagamentoVendaCaixa: { forma: 'cartao_credito' } } },
      orderBy: { numeroParcela: 'asc' },
    })
    expect(parcelas.map((p) => p.valor.toString())).toEqual(['24', '24'])
    expect(parcelas[1].vencimento.getTime() - parcelas[0].vencimento.getTime()).toBe(30 * 86400000)
    expect(await db.contaReceberBaixa.count({ where: { companyId, contaEmpresaId: carteira.id } })).toBe(0)
    const fechar = '/caixa/turnos/' + turnoId + '/fechar'
    expect((await req(fechar, { valorContado: '130' }, outroOperador)).statusCode).toBe(404)
    const fechados = await Promise.all([req(fechar, { valorContado: '130' }), req(fechar, { valorContado: '130' })])
    expect(fechados.map((r) => r.statusCode)).toEqual([200, 200])
    expect(fechados[0].json()).toMatchObject({ valorEsperado: '130', diferenca: '0' })
    expect(await db.contaReceberBaixa.count({ where: { companyId, contaEmpresaId: carteira.id } })).toBe(1)
    expect(await db.contaReceberBaixa.count({ where: { companyId, contaEmpresaId: banco.id } })).toBe(1)
    expect(await db.logDeAuditoria.count({ where: { entidadeId: resultado.venda.id, acao: 'receber_no_caixa' } })).toBe(1)

    const cliente = await db.pessoa.create({ data: {
      companyId, tipo: 'PF', nome: 'Cliente com crédito', cpf: '52998224725', papeis: { create: { papel: 'cliente' } },
    } })
    const credito = await db.contaPagar.create({ data: {
      companyId, codigo: '1', pessoaId: cliente.id, origem: 'devolucao_venda', tipo: 'credito', valorTotal: 80,
      parcelas: { create: { numeroParcela: 1, vencimento: new Date(), valor: 80 } },
    } })
    const pedidosCredito = await Promise.all(['ORC-2', 'ORC-3'].map((numero) => db.orcamento.create({ data: {
      companyId, numero, data: new Date(), cnpj: cliente.cpf!, clienteNome: cliente.nome,
      itens: { create: { codigo: '123', descricao: 'Insumo teste', quantidade: 1, precoUnitario: 50 } },
    } })))
    const baseCredito = '/orcamentos/' + pedidosCredito[0].id + '/credito'
    expect((await req(baseCredito)).json().saldo).toBe('80')
    expect((await req(baseCredito, undefined, operador, outra)).statusCode).toBe(404)
    const usos = await Promise.all(pedidosCredito.map((p) => req('/orcamentos/' + p.id + '/caixa', {
      planoId: plano.id, operacaoId: randomUUID(), pagamentos: [{ forma: 'credito_cliente', valor: '50' }],
    })))
    expect(usos.map((r) => r.statusCode).sort()).toEqual([200, 409])
    expect((await req(baseCredito)).json().saldo).toBe('30')
    expect((await db.creditoClienteUso.findFirstOrThrow({ where: { companyId, tituloId: credito.id } })).valor.toString()).toBe('50')
  } finally {
    await app.close()
    const filtro = { companyId: { in: empresas } }
    await db.creditoClienteUso.deleteMany({ where: filtro })
    await db.pagamentoVendaCaixa.deleteMany({ where: filtro })
    await db.turnoCaixa.deleteMany({ where: filtro })
    await db.contaReceber.deleteMany({ where: filtro })
    await db.contaPagar.deleteMany({ where: filtro })
    await db.requisicaoWms.deleteMany({ where: filtro })
    await db.vendaCaixa.deleteMany({ where: filtro })
    await db.orcamento.deleteMany({ where: filtro })
    await db.cartaoPagamento.deleteMany({ where: filtro })
    await db.adquirente.deleteMany({ where: filtro })
    await db.contaEmpresa.deleteMany({ where: filtro })
    await db.planoFinanceiro.deleteMany({ where: filtro })
    await db.produto.deleteMany({ where: filtro })
    await db.pessoa.deleteMany({ where: filtro })
    await db.logDeAuditoria.deleteMany({ where: { usuarioId: { in: usuarios } } })
    await db.user.deleteMany({ where: { id: { in: usuarios } } })
    if (permissaoCriada) await db.permission.delete({ where: { id: permissaoCriada } })
    await db.company.deleteMany({ where: { id: { in: empresas } } })
    await db.$disconnect()
  }
}, 60000)
