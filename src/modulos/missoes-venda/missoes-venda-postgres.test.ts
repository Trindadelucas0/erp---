import { randomUUID } from 'node:crypto'
import { expect, it } from 'vitest'

const executar = process.env.ERP_RUN_POSTGRES_TESTS === '1' && process.env.DB_NAME === 'erp_main2_test'

it.skipIf(!executar)('separa por endereço, confere às cegas e baixa estoque uma vez com isolamento e concorrência', async () => {
  await import('../../../scripts/carregar-url-do-banco.js')
  const { clientePrisma: db } = await import('../../compartilhado/banco-dados/cliente-prisma.js')
  const { criarServidor } = await import('../../infraestrutura/http/servidor.js')
  const { servicoDeEstoque } = await import('../estoque/servico-estoque.js')
  const { ajustarEstoqueEndereco } = await import('../estoque-enderecos/estoque-enderecos.js')
  const { repositorioDeRequisicoesWms } = await import('../requisicoes-wms/repositorio-requisicoes-wms.js')
  const app = await criarServidor()
  const empresas: string[] = []
  const pessoas: string[] = []

  async function empresa() {
    const { id } = await db.company.create({ data: { name: 'Empresa de teste de missão', cnpj: randomUUID() } })
    empresas.push(id)
    return id
  }
  async function usuario(permissoes: string[]) {
    const { id } = await db.user.create({ data: {
      name: 'Operador teste', email: randomUUID() + '@erp.invalid', password: randomUUID(),
      companies: { create: empresas.map((companyId) => ({ companyId })) },
    } })
    pessoas.push(id)
    const permitidas = await db.permission.findMany({ where: { key: { in: permissoes } } })
    await db.userPermission.createMany({ data: permitidas.map((p) => ({ userId: id, permissionId: p.id })) })
    const token = app.jwt.sign({ idDoUsuario: id, tokenVersion: 0 })
    return { id, token }
  }

  try {
    const companyId = await empresa()
    const outra = await empresa()
    const separador = await usuario(['missoes:view', 'conferencia-wms:view', 'estoque:view'])
    const conferente = await usuario(['missoes:view', 'conferencia-wms:view', 'expedicao:edit', 'indicadores-wms:view'])
    const supervisor = await usuario(['missoes:edit'])
    const semPermissao = await usuario([])
    const produto = await db.produto.create({ data: { companyId, nomeVenda: 'Produto teste', sku: 'PROD-01', marca: 'Teste' } })
    await db.produtoEmbalagemMaster.create({ data: { produtoId: produto.id, quantidade: 6, codigoBarras: 'CX-PROD-01' } })
    const andar = await db.nivelEnderecoWms.create({ data: { companyId, nivel: 'andar', codigo: '1', nome: 'Andar' } })
    const endereco = await db.enderecoWms.create({ data: {
      companyId, andarId: andar.id, codigo: '01', codigoCompleto: 'A-RC-20-01-1-01',
      local: 'A', area: 'RC', rua: '20', bloco: '01', andar: '1', posicao: '01', tipoEndereco: 'PP',
    } })
    await servicoDeEstoque.registrarMovimentoEstoque({
      companyId, produtoId: produto.id, dimensao: 'fisico', quantidade: 10, tipoMovimento: 'inventario',
      origem: 'teste', chaveIdempotencia: randomUUID(),
    })
    const ajuste = { produtoId: produto.id, endereco: endereco.codigoCompleto, lote: 'L1', quantidade: '10',
      saldoEsperado: '0', operacaoId: randomUUID(), motivo: 'Contagem inicial' }
    await ajustarEstoqueEndereco(companyId, separador.id, ajuste)

    async function venda(numero: number) {
      const data = new Date()
      const orcamento = await db.orcamento.create({ data: {
        companyId, data, numero: 'O-' + numero, prazoEntrega: 'a_retirar', clienteNome: 'Cliente teste',
        pedidoVenda: { create: { companyId, data, numero: 'P-' + numero, clienteNome: 'Cliente teste' } },
      } })
      return db.vendaCaixa.create({ data: {
        companyId, numero, clienteNome: 'Cliente teste', orcamentoId: orcamento.id,
        pagaEm: new Date(Date.UTC(2026, 0, numero)),
        itens: { create: { produtoId: produto.id, quantidade: 6 } },
        requisicoes: { create: { companyId, numero, produtoId: produto.id,
          quantidade: 6, prioridade: 3, tipoOperacao: 'separacao', status: 'disponivel' } },
      } })
    }
    const primeiro = await venda(1)
    const segundo = await venda(2)
    const url = '/missoes-wms/missao/' + primeiro.id
    const conferencia = '/missoes-wms/conferencia/' + primeiro.id
    const retirar = '/logistica/pedidos/' + primeiro.id + '/retirar-balcao'
    const solicitar = (rota: string, pessoa: { token: string }, payload?: object, empresaAtiva = companyId) => app.inject({
      method: payload ? 'POST' : 'GET', url: rota, payload,
      headers: { authorization: 'Bearer ' + pessoa.token, 'x-company-id': empresaAtiva },
    })
    const status = async (...args: Parameters<typeof solicitar>) => (await solicitar(...args)).statusCode

    expect(await status(url, semPermissao, { acao: 'assumir' })).toBe(403)
    expect(await status(url, separador, { acao: 'assumir', companyId: outra })).toBe(400)
    expect(await status(url, separador, { acao: 'assumir' }, outra)).toBe(404)
    const fila = await solicitar('/missoes-wms/missao', separador)
    expect(fila.json()).toMatchObject({ total: 2 })
    const chamar = '/missoes-wms/missao/convocacoes'
    expect(await status(chamar, semPermissao, {})).toBe(403)
    expect((await solicitar(chamar, separador, {}, outra)).json().convocacao).toBeNull()
    const ofertas = await Promise.all([solicitar(chamar, separador, {}), solicitar(chamar, separador, {})])
    const oferta = ofertas[0].json().convocacao
    expect(ofertas[1].json().convocacao).toEqual(oferta)
    expect(oferta.venda.id).toBe(primeiro.id)
    const origemConvocada = await solicitar('/missoes-separacao/minha', separador)
    expect(origemConvocada.statusCode).toBe(200)
    expect(origemConvocada.json().missao).toMatchObject({ id: oferta.id, status: 'convocada', pedidoVendaNumero: 1 })
    expect(await status(url, conferente, { acao: 'assumir' })).toBe(409)
    const outraOferta = (await solicitar(chamar, conferente, {})).json().convocacao
    expect(outraOferta.venda.id).toBe(segundo.id)
    expect(await status(chamar + '/' + oferta.id, conferente, { aceitar: true })).toBe(404)
    expect(await status(chamar + '/' + oferta.id, separador, { aceitar: true }, outra)).toBe(404)
    expect(await status(chamar + '/' + outraOferta.id, conferente, { aceitar: false })).toBe(200)
    expect((await solicitar(chamar, conferente, {})).json().convocacao).toBeNull()
    await db.convocacaoMissaoVenda.update({ where: { id: outraOferta.id }, data: { encerradaEm: new Date(Date.now() - 180000) } })
    const venceu = (await solicitar(chamar, conferente, {})).json().convocacao
    expect(venceu.venda.id).toBe(segundo.id)
    await db.convocacaoMissaoVenda.update({ where: { id: venceu.id }, data: {
      criadaEm: new Date(Date.now() - 50000), venceEm: new Date(Date.now() - 1000),
    } })
    expect(await status(chamar + '/' + venceu.id, conferente, { aceitar: true })).toBe(409)
    expect((await solicitar(chamar, conferente, {})).json().convocacao).toBeNull()
    expect((await db.convocacaoMissaoVenda.findUniqueOrThrow({ where: { id: venceu.id } })).estado).toBe('expirada')
    const disputas = await Promise.all([
      status(chamar + '/' + oferta.id, separador, { aceitar: true }),
      status(chamar + '/' + oferta.id, separador, { aceitar: true }),
    ])
    expect(disputas).toEqual([200, 200])
    const origemEmExecucao = await solicitar('/missoes-separacao/minha', separador)
    expect(origemEmExecucao.statusCode).toBe(200)
    expect(origemEmExecucao.json().missao).toMatchObject({ id: primeiro.id, status: 'em_execucao', totalItens: 1 })
    expect(await status('/missoes-wms/missao/' + segundo.id, conferente, { acao: 'assumir' })).toBe(409)
    expect(await status(url, conferente)).toBe(403)
    expect(await status(retirar, conferente, {})).toBe(409)
    expect(await db.missaoVenda.count({ where: { companyId } })).toBe(1)
    expect(await db.estoqueMovimento.count({ where: { companyId, origem: 'missao_venda' } })).toBe(1)
    const ordensLegadas = await repositorioDeRequisicoesWms.listar(companyId, {
      tipo: 'separacao', usuarioId: separador.id, pagina: 1, limite: 30,
    })
    expect(ordensLegadas.total).toBe(1)
    await expect(db.requisicaoWms.updateMany({
      where: { companyId, vendaCaixaId: primeiro.id }, data: { status: 'em_execucao' },
    })).rejects.toThrow('REQUISICAO_GERENCIADA_POR_MISSAO')
    await expect(ajustarEstoqueEndereco(companyId, separador.id, {
      ...ajuste, quantidade: '5', saldoEsperado: '10', operacaoId: randomUUID(),
    })).rejects.toMatchObject({ codigoHttp: 409 })
    const detalhe = await solicitar(url, separador)
    expect(detalhe.statusCode).toBe(200)
    const itemId = detalhe.json().itens[0].id as string

    expect(await status(url, separador, { acao: 'falta', itemId, motivo: 'Lote em revisão' })).toBe(204)
    expect(await status(url, separador, { acao: 'reabrir', motivo: 'Local confirmado' })).toBe(403)
    expect(await status(url, supervisor, { acao: 'reabrir', motivo: 'Local confirmado' })).toBe(204)
    const bip = { acao: 'separar', itemId, codigo: 'CX-PROD-01', quantidade: '1', operacaoId: randomUUID() }
    expect(await status(url, separador, bip)).toBe(409)
    const origemEndereco = await solicitar('/missoes-separacao/' + primeiro.id + '/bipar', separador,
      { valor: endereco.codigoCompleto, requisicaoId: itemId, operacaoId: randomUUID() })
    expect(origemEndereco.statusCode).toBe(200)
    expect(await status(url, separador, { acao: 'endereco', itemId, codigo: endereco.codigoCompleto })).toBe(204)
    expect(await status(url, separador, { ...bip, quantidade: '2', operacaoId: randomUUID() })).toBe(409)
    const origemProduto = await solicitar('/missoes-separacao/' + primeiro.id + '/bipar', separador,
      { valor: 'CX-PROD-01', quantidade: '1', requisicaoId: itemId, operacaoId: bip.operacaoId })
    expect(origemProduto.statusCode).toBe(200)
    expect(origemProduto.json().leitura).toMatchObject({ tipo: 'produto', soma: 6 })
    expect(await Promise.all([status(url, separador, bip), status(url, separador, bip)])).toEqual([204, 204])
    expect(await status(url, separador, { ...bip, quantidade: '5' })).toBe(409)
    expect(await status(url, separador, { acao: 'encaminhar', volumes: 1, area: 'Balcão' })).toBe(204)
    expect(await status(conferencia, separador, { acao: 'iniciar-conferencia' })).toBe(403)
    const listaOrigem = await solicitar('/missoes-separacao/conferencias', conferente)
    expect(listaOrigem.statusCode).toBe(200)
    expect(listaOrigem.json().conferencias).toContainEqual(expect.objectContaining({ id: primeiro.id, status: 'pendente' }))
    expect(await status('/missoes-separacao/' + primeiro.id + '/conferencia', separador)).toBe(403)
    const inicioOrigem = await solicitar('/missoes-separacao/' + primeiro.id + '/conferencia-iniciar', conferente, {})
    expect(inicioOrigem.statusCode).toBe(200)
    expect(inicioOrigem.json().conferencia).toMatchObject({ status: 'em_andamento', itens: [expect.objectContaining({ separado: null })] })
    const cega = await solicitar(conferencia, conferente)
    expect(cega.json()).toEqual({ numero: 1, status: 'conferindo', area: 'Balcão', volumes: 1, contagem: [] })
    const leitura = { acao: 'conferir', codigo: 'CX-PROD-01', quantidade: '1', operacaoId: randomUUID() }
    const leituraOrigem = await solicitar('/missoes-separacao/' + primeiro.id + '/conferencia-bipar', conferente,
      { valor: leitura.codigo, quantidade: leitura.quantidade, operacaoId: leitura.operacaoId })
    expect(leituraOrigem.statusCode).toBe(200)
    expect(await Promise.all([status(conferencia, conferente, leitura), status(conferencia, conferente, leitura)])).toEqual([204, 204])
    const leituraErrada = await solicitar('/missoes-separacao/' + primeiro.id + '/conferencia-bipar', conferente,
      { valor: 'CX-PROD-01', quantidade: '1', operacaoId: randomUUID() })
    expect(leituraErrada.statusCode).toBe(200)
    const divergenciaOrigem = await solicitar('/missoes-separacao/' + primeiro.id + '/conferencia-finalizar', conferente, {})
    expect(divergenciaOrigem.json().conferencia).toMatchObject({ status: 'divergente' })
    const recontagemOrigem = await solicitar('/missoes-separacao/' + primeiro.id + '/conferencia-recontar', conferente, {})
    expect(recontagemOrigem.json().conferencia).toMatchObject({ status: 'em_andamento', itens: [expect.objectContaining({ contado: 0, separado: null })] })
    const leituraCorrigida = await solicitar('/missoes-separacao/' + primeiro.id + '/conferencia-bipar', conferente,
      { valor: 'CX-PROD-01', quantidade: '1', operacaoId: randomUUID() })
    expect(leituraCorrigida.statusCode).toBe(200)
    const fimOrigem = await solicitar('/missoes-separacao/' + primeiro.id + '/conferencia-finalizar', conferente, {})
    expect(fimOrigem.statusCode).toBe(200)
    expect(fimOrigem.json().conferencia).toMatchObject({ status: 'aprovada', itens: [expect.objectContaining({ separado: 6, contado: 6 })] })
    expect((await solicitar(conferencia, conferente)).json().status).toBe('liberada')
    const reservado = await db.estoqueSaldo.findUniqueOrThrow({ where: { produtoId: produto.id } })
    expect([reservado.qtdFisica.toNumber(), reservado.qtdReservada.toNumber()]).toEqual([10, 6])
    const retiradas = await Promise.all([status(retirar, conferente, {}), status(retirar, conferente, {})])
    expect(retiradas.sort()).toEqual([200, 409])
    const saldo = await db.estoqueSaldo.findUniqueOrThrow({ where: { produtoId: produto.id } })
    expect([saldo.qtdFisica.toNumber(), saldo.qtdReservada.toNumber()]).toEqual([4, 0])
    const posicao = await db.estoquePosicao.findFirstOrThrow({ where: { companyId, produtoId: produto.id } })
    expect(posicao.quantidade.toNumber()).toBe(4)
    expect(await db.estoqueMovimento.count({ where: { companyId, origem: 'missao_venda', dimensao: 'fisico' } })).toBe(1)
    expect(await db.estoquePosicaoMovimento.count({ where: { companyId, posicaoId: posicao.id } })).toBe(2)
    expect((await solicitar('/missoes-wms/indicadores', conferente)).json().eventos).toContainEqual({ acao: 'expedir', quantidade: 1 })
    expect((await solicitar('/missoes-wms/indicadores', conferente, undefined, outra)).json().eventos).toEqual([])

    await db.requisicaoWms.updateMany({ where: { companyId, vendaCaixaId: segundo.id }, data: { status: 'cancelada' } })
    const semReserva = await db.produto.create({ data: { companyId, nomeVenda: 'Serviço', marca: 'Teste',
      sku: 'SERV-01', controlaEstoque: false,
    } })
    const pequenos = []
    for (const numero of [3, 4]) {
      const data = new Date()
      const orcamento = await db.orcamento.create({ data: { companyId, data, numero: 'O-' + numero,
        pedidoVenda: { create: { companyId, data, numero: 'P-' + numero, clienteNome: 'Teste' } },
      } })
      pequenos.push(await db.vendaCaixa.create({ data: {
        companyId, numero, clienteNome: 'Teste', orcamentoId: orcamento.id,
        itens: { create: { produtoId: semReserva.id, quantidade: 1 } },
        requisicoes: { create: { companyId, numero, produtoId: semReserva.id, quantidade: 1, prioridade: 3,
          tipoOperacao: 'separacao', status: 'disponivel',
        } },
      } }))
    }
    const servidorLote = (await solicitar(chamar, conferente, { agrupar: true })).json().convocacao
    expect(servidorLote.outrosPedidos).toHaveLength(1)
    const secundario = servidorLote.outrosPedidos[0].venda.id
    expect(await status('/missoes-wms/missao/' + secundario, separador, { acao: 'assumir' })).toBe(409)
    const aceitar = chamar + '/' + servidorLote.id
    expect(await Promise.all([status(aceitar, conferente, { aceitar: true }), status(aceitar, conferente, { aceitar: true })])).toEqual([200, 200])
    const lote = await db.loteSeparacaoVenda.findFirstOrThrow({ where: { companyId }, include: { missoes: { orderBy: { caixaLote: 'asc' } } } })
    expect(lote.missoes.map((m) => m.caixaLote)).toEqual([1, 2])
    expect(new Set(lote.missoes.map((m) => m.vendaId))).toEqual(new Set(pequenos.map((p) => p.id)))
  } finally {
    await app.close()
    const filtro = { companyId: { in: empresas } }
    await db.convocacaoMissaoVenda.deleteMany({ where: filtro })
    await db.missaoVenda.deleteMany({ where: filtro })
    await db.loteSeparacaoVenda.deleteMany({ where: filtro })
    await db.vendaCaixa.deleteMany({ where: filtro })
    await db.pedidoVenda.deleteMany({ where: filtro })
    await db.produto.deleteMany({ where: filtro })
    await db.user.deleteMany({ where: { id: { in: pessoas } } })
    await db.company.deleteMany({ where: { id: { in: empresas } } })
    await db.$disconnect()
  }
}, 60_000)
