import { randomUUID } from 'node:crypto'
import { expect, it } from 'vitest'

const executar = process.env.ERP_RUN_POSTGRES_TESTS === '1' && process.env.DB_NAME === 'erp_main2_test'

it.skipIf(!executar)('recebe uma devolução uma vez e alinha financeiro, estoque e lote de quarentena', async () => {
  await import('../../../scripts/carregar-url-do-banco.js')
  const { clientePrisma: db } = await import('../../compartilhado/banco-dados/cliente-prisma.js')
  const { criarServidor } = await import('../../infraestrutura/http/servidor.js')
  const { removerFotoDevolucao } = await import('./foto-devolucao.js')
  let app = await criarServidor()
  const empresas: string[] = []
  const usuarios: string[] = []
  async function empresa() {
    const { id } = await db.company.create({ data: { name: 'Devolução teste', cnpj: randomUUID() } })
    empresas.push(id)
    return id
  }
  async function usuario(modulo: string) {
    const { id } = await db.user.create({ data: {
      name: 'Operador devolução teste', email: randomUUID() + '@erp.invalid', password: randomUUID(),
      companies: { create: empresas.map((companyId) => ({ companyId })) },
    } })
    usuarios.push(id)
    const permissoes = await db.permission.findMany({ where: { module: modulo } })
    await db.userPermission.createMany({ data: permissoes.map((p) => ({ userId: id, permissionId: p.id })) })
    return app.jwt.sign({ idDoUsuario: id, tokenVersion: 0 })
  }
  try {
    const companyId = await empresa()
    const outra = await empresa()
    const vendedor = await usuario('devolucao-venda')
    const conferente = await usuario('conferir-devolucao')
    const cpf = '52998224725'
    const cliente = await db.pessoa.create({ data: {
      companyId, tipo: 'PF', nome: 'Cliente teste', cpf, papeis: { create: { papel: 'cliente' } },
    } })
    const plano = await db.planoFinanceiro.create({ data: { companyId, nome: 'Reembolsos', codigo: '2.01', tipo: 'despesa' } })
    const produto = await db.produto.create({ data: { companyId, nomeVenda: 'Item teste', marca: 'Teste', sku: 'SKU-1' } })
    const andar = await db.nivelEnderecoWms.create({ data: { companyId, nivel: 'andar', codigo: '1', nome: 'Andar' } })
    const endereco = await db.enderecoWms.create({ data: {
      companyId, andarId: andar.id, codigo: '01', codigoCompleto: 'Q-Q-01-01-1-01',
      local: 'Q', area: 'Q', rua: '01', bloco: '01', andar: '1', posicao: '01', tipoEndereco: 'PP', status: 'bloqueado',
    } })
    const data = new Date()
    const orcamento = await db.orcamento.create({ data: {
      companyId, data, numero: 'O-1', clienteNome: 'Cliente teste', cnpj: cpf,
      pedidoVenda: { create: { companyId, data, numero: 'P-1', clienteNome: 'Cliente teste', total: 20,
        itens: { create: { produtoId: produto.id, descricao: 'Item teste', codigo: 'SKU-1', quantidade: 2, total: 20, precoUnitario: 10 } },
      } },
    }, include: { pedidoVenda: { include: { itens: true } } } })
    const venda = await db.vendaCaixa.create({ data: {
      companyId, numero: 1, clienteNome: 'Cliente teste', orcamentoId: orcamento.id, formaPagamento: 'pix',
      expedicao: { create: { saiuEm: data } },
    } })
    const request = (url: string, token: string, payload?: object, ativa = companyId) => app.inject({
      method: payload ? 'POST' : 'GET', url: '/devolucoes-venda' + url, payload,
      headers: { authorization: 'Bearer ' + token, 'x-company-id': ativa },
    })
    const entrada = { vendaId: venda.id, motivo: 'Mercadoria avariada', operacaoId: randomUUID(),
      itens: [{ pedidoItemId: orcamento.pedidoVenda!.itens[0].id, quantidade: '2' }] }
    expect((await request('/', vendedor, entrada, outra)).statusCode).toBe(404)
    const resultados = await Promise.all([request('/', vendedor, entrada), request('/', vendedor, entrada)])
    expect(resultados.map((r) => r.statusCode)).toEqual([201, 201])
    const id = resultados[0].json().id
    expect(resultados[1].json().id).toBe(id)
    expect((await request('/', vendedor, { ...entrada, operacaoId: randomUUID() })).statusCode).toBe(409)
    const rota = '/conferencia/' + id
    const ficha = (await request(rota, conferente)).json()
    expect(ficha).not.toHaveProperty('valorTotal')
    expect(ficha.itens[0]).not.toHaveProperty('valor')
    expect((await request(rota, vendedor)).statusCode).toBe(403)
    const bip = { itemId: ficha.itens[0].id, codigo: 'SKU-1', quantidade: '2', operacaoId: randomUUID() }
    const receber = { operacaoId: randomUUID(), planoFinanceiroId: plano.id, restituicao: 'credito',
      vencimento: data.toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' }) }
    expect((await request(rota + '/receber', conferente, receber)).statusCode).toBe(409)
    expect((await request(rota + '/bipar', conferente, bip)).statusCode).toBe(204)
    expect((await request(rota + '/bipar', conferente, bip)).statusCode).toBe(204)
    const foto = { mimeType: 'image/jpeg', base64: Buffer.from([255,216,255,1]).toString('base64') }
    expect((await request(rota + '/qualidade', conferente, {
      itemId: bip.itemId, condicao: 'avariada', destinoCodigo: endereco.codigoCompleto, lote: 'L2', foto,
    })).statusCode).toBe(204)
    expect((await request('/' + id + '/fotos/' + bip.itemId, conferente, undefined, outra)).statusCode).toBe(404)
    const recebidas = await Promise.all([request(rota + '/receber', conferente, receber), request(rota + '/receber', conferente, receber)])
    expect(recebidas.map((r) => r.statusCode)).toEqual([200, 200])
    expect(recebidas[0].json().contaPagarId).toBe(recebidas[1].json().contaPagarId)
    const conta = await db.contaPagar.findFirstOrThrow({ where: { companyId }, include: { parcelas: true } })
    expect(conta).toMatchObject({ pessoaId: cliente.id, origem: 'devolucao_venda', tipo: 'credito' })
    expect(conta.valorTotal.toNumber()).toBe(20)
    expect(conta.parcelas).toHaveLength(1)
    expect(await db.contaPagar.count({ where: { companyId } })).toBe(1)
    const saldo = await db.estoqueSaldo.findUniqueOrThrow({ where: { produtoId: produto.id } })
    expect([saldo.qtdFisica.toNumber(), saldo.qtdBloqueada.toNumber()]).toEqual([2, 2])
    const posicao = await db.estoquePosicao.findFirstOrThrow({ where: { companyId, enderecoId: endereco.id, lote: 'L2' } })
    expect(posicao.quantidade.toNumber()).toBe(2)
    expect(await db.estoqueMovimento.count({ where: { companyId, dimensao: 'fisico', origem: 'devolucao_venda' } })).toBe(1)

    const mista = await db.orcamento.create({ data: {
      companyId, data, numero: 'O-2', clienteNome: 'Cliente teste', cnpj: cpf,
      pedidoVenda: { create: { companyId, data, numero: 'P-2', clienteNome: 'Cliente teste', total: 40,
        itens: { create: { produtoId: produto.id, descricao: 'Item teste', codigo: 'SKU-1', quantidade: 2, total: 40, precoUnitario: 20 } },
      } },
    }, include: { pedidoVenda: { include: { itens: true } } } })
    const vendaMista = await db.vendaCaixa.create({ data: {
      companyId, numero: 2, clienteNome: 'Cliente teste', orcamentoId: mista.id, formaPagamento: 'credito_cliente+pix',
      expedicao: { create: { saiuEm: data } },
    } })
    for (const [ordem, forma, valor] of [[0, 'credito_cliente', 16], [1, 'pix', 24]] as const) {
      const recebivel = await db.contaReceber.create({ data: { companyId, codigo: 'AR-' + ordem, tipo: 'duplicata', valorTotal: valor, pessoaId: cliente.id } })
      const parte = await db.pagamentoVendaCaixa.create({ data: {
        companyId, vendaId: vendaMista.id, ordem, forma, valor, contaReceberId: recebivel.id,
      } })
      if (forma === 'credito_cliente') await db.creditoClienteUso.create({ data: { companyId, pagamentoId: parte.id, tituloId: conta.id, valor } })
    }
    await db.contaPagar.update({ where: { id: conta.id }, data: { status: 'parcial' } })
    await db.contaPagarParcela.update({ where: { id: conta.parcelas[0].id }, data: { status: 'parcial', valorPago: 16 } })

    const pendentes = []
    for (let vez = 0; vez < 2; vez++) {
      const solicitada = await request('/', vendedor, { vendaId: vendaMista.id, motivo: 'Devolução parcial', operacaoId: randomUUID(),
        itens: [{ pedidoItemId: mista.pedidoVenda!.itens[0].id, quantidade: '1' }] })
      expect(solicitada.statusCode).toBe(201)
      const caminho = '/conferencia/' + solicitada.json().id
      const itemId = (await request(caminho, conferente)).json().itens[0].id
      expect((await request(caminho + '/restituicao', vendedor)).statusCode).toBe(403)
      expect((await request(caminho + '/restituicao', conferente, undefined, outra)).statusCode).toBe(404)
      expect((await request(caminho + '/restituicao', conferente)).json()).toEqual({ usaCreditoDaVenda: true, credito: '8', financeiro: '12' })
      expect((await request(caminho + '/bipar', conferente, { itemId, codigo: 'SKU-1', quantidade: '1', operacaoId: randomUUID() })).statusCode).toBe(204)
      expect((await request(caminho + '/qualidade', conferente, {
        itemId, condicao: 'avariada', destinoCodigo: endereco.codigoCompleto, lote: 'L2', foto,
      })).statusCode).toBe(204)
      pendentes.push({ caminho: caminho + '/receber', corpo: { operacaoId: randomUUID(), planoFinanceiroId: plano.id, vencimento: receber.vencimento, creditoConferido: '8' } })
    }
    await db.orcamento.update({ where: { id: mista.id }, data: { cnpj: '' } })
    expect((await request(pendentes[0].caminho, conferente, { ...pendentes[0].corpo, creditoConferido: '16' })).statusCode).toBe(409)
    const finalizadas = await Promise.all(pendentes.map(({ caminho, corpo }) => request(caminho, conferente, corpo)))
    expect(finalizadas.map((r) => r.statusCode)).toEqual([200, 200])
    const repetida = await request(pendentes[0].caminho, conferente, pendentes[0].corpo)
    expect(repetida.json()).toEqual(finalizadas[0].json())
    expect((await db.contaPagarParcela.findUniqueOrThrow({ where: { id: conta.parcelas[0].id } })).valorPago.toNumber()).toBe(0)
    expect(await db.creditoClienteRestituicao.count({ where: { companyId, tituloId: conta.id } })).toBe(2)
    const titulos = await db.contaPagar.findMany({ where: { companyId, tipo: 'duplicata' } })
    expect(titulos.map((titulo) => titulo.valorTotal.toNumber())).toEqual([12, 12])
    expect(titulos.map((titulo) => titulo.pessoaId)).toEqual([cliente.id, cliente.id])
    await app.close()
    app = await criarServidor()
    const aposReinicio = await request(pendentes[0].caminho, conferente, pendentes[0].corpo)
    expect(aposReinicio.json()).toEqual(finalizadas[0].json())
  } finally {
    await app.close()
    const filtro = { companyId: { in: empresas } }
    const itens = await db.devolucaoVendaItem.findMany({ where: filtro, select: { companyId: true, devolucaoId: true, fotoId: true } })
    for (const item of itens) if (item.fotoId) await removerFotoDevolucao({ ...item, fotoId: item.fotoId })
    await db.creditoClienteRestituicao.deleteMany({ where: filtro })
    await db.creditoClienteUso.deleteMany({ where: filtro })
    await db.pagamentoVendaCaixa.deleteMany({ where: filtro })
    await db.contaReceber.deleteMany({ where: filtro })
    await db.devolucaoVenda.deleteMany({ where: filtro })
    await db.contaPagar.deleteMany({ where: filtro })
    await db.vendaCaixa.deleteMany({ where: filtro })
    await db.pedidoVenda.deleteMany({ where: filtro })
    await db.produto.deleteMany({ where: filtro })
    await db.planoFinanceiro.deleteMany({ where: filtro })
    await db.pessoa.deleteMany({ where: filtro })
    await db.user.deleteMany({ where: { id: { in: usuarios } } })
    await db.company.deleteMany({ where: { id: { in: empresas } } })
    await db.$disconnect()
  }
}, 45000)
