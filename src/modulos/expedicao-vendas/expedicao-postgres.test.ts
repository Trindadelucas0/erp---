import { randomUUID } from 'node:crypto'
import { expect, it } from 'vitest'

const executar = process.env.ERP_RUN_POSTGRES_TESTS === '1' && process.env.DB_NAME === 'erp_main2_test'

it.skipIf(!executar)('agenda entrega e consome código de retirada uma única vez', async () => {
  await import('../../../scripts/carregar-url-do-banco.js')
  const { clientePrisma: db } = await import('../../compartilhado/banco-dados/cliente-prisma.js')
  const { listarExpedicao, executarExpedicao, liberarSeparacaoVenda, usarCodigoRetirada } = await import('./expedicao-vendas.js')
  const { criarServidor } = await import('../../infraestrutura/http/servidor.js')
  const app = await criarServidor()
  const ids: string[] = []
  let usuarioId: string | undefined
  const empresa = async () => {
    const { id } = await db.company.create({ data: { name: 'Teste expedição', cnpj: randomUUID() } })
    ids.push(id)
    return id
  }
  try {
    const companyId = await empresa()
    const outra = await empresa()
    const hoje = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' })
    const data = new Date(`${hoje}T00:00:00Z`)
    const produto = await db.produto.create({ data: { companyId, nomeVenda: 'Produto de teste', marca: 'Teste' } })
    const pessoa = await db.pessoa.create({ data: { companyId, tipo: 'PF', nome: 'Entregador de teste' } })
    const cargo = await db.cargo.create({ data: { companyId, nome: 'Entregador', funcoes: ['entrega'] } })
    const funcionario = await db.funcionario.create({
      data: { companyId, pessoaId: pessoa.id, cargoId: cargo.id, dataAdmissao: hoje },
    })
    const usuario = await db.user.create({
      data: { name: 'Totem teste', email: `${randomUUID()}@erp.invalid`, password: randomUUID(),
        companies: { create: { companyId } } },
    })
    usuarioId = usuario.id
    async function criarVenda(numero: number, prazoEntrega: string, status: string) {
      const orcamento = await db.orcamento.create({ data: {
        companyId, data, numero: `O-${numero}`, prazoEntrega, clienteNome: 'Cliente teste',
        logradouro: 'Rua de teste', cidade: 'São Paulo', uf: 'SP',
        pedidoVenda: { create: { companyId, data, numero: `P-${numero}`, clienteNome: 'Cliente teste' } },
      } })
      return db.vendaCaixa.create({ data: {
        companyId, orcamentoId: orcamento.id, numero, clienteNome: 'Cliente teste',
        itens: { create: { produtoId: produto.id, quantidade: 2 } },
        requisicoes: { create: { companyId, numero, produtoId: produto.id,
          quantidade: 2, prioridade: 3, tipoOperacao: 'separacao', status } },
      } })
    }
    const retirada = await criarVenda(1, 'a_retirar', 'disponivel')
    const entrega = await criarVenda(2, 'entregar', 'concluida')
    await expect(listarExpedicao(outra)).resolves.toMatchObject({ pedidos: [], entregadores: [], total: 0 })
    await expect(listarExpedicao(companyId)).resolves.toMatchObject({
      pedidos: [{ numero: 'P-1', pronta: false }, { numero: 'P-2', pronta: true }],
      balcao: [{ numero: 'P-1', etapa: 'aguardando_separacao', modalidade: 'a_retirar' }],
      entregas: [{ numero: 'P-2', etapa: 'separado', modalidade: 'entregar' }],
      entregadores: [{ id: funcionario.id }],
    })
    await expect(liberarSeparacaoVenda(companyId, retirada.id, usuario.id)).resolves.toMatchObject({ separacoes: [1] })
    expect(await db.requisicaoWms.count({ where: { companyId, vendaCaixaId: retirada.id, tipoOperacao: 'separacao' } })).toBe(1)
    await expect(executarExpedicao(companyId, retirada.id, usuario.id, 'codigo-retirada', {})).rejects.toMatchObject({ codigoHttp: 409 })
    await db.requisicaoWms.updateMany({ where: { companyId, vendaCaixaId: retirada.id }, data: { status: 'concluida' } })
    const emitido = await executarExpedicao(companyId, retirada.id, usuario.id, 'codigo-retirada', {})
    expect(emitido.chave).toHaveLength(32)
    const prova = { chave: emitido.chave }
    await expect(usarCodigoRetirada(outra, usuario.id, prova, false)).rejects.toMatchObject({ codigoHttp: 404 })
    await expect(usarCodigoRetirada(companyId, usuario.id, prova, false)).resolves.toMatchObject({ numero: 'P-1' })
    const autenticacao = { authorization: `Bearer ${app.jwt.sign({ idDoUsuario: usuario.id, tokenVersion: 0 })}`, 'x-company-id': companyId }
    const semPermissao = await app.inject({ method: 'POST', url: '/logistica/retirada/confirmar', payload: prova, headers: autenticacao })
    expect(semPermissao.statusCode).toBe(403)
    await db.userPermission.create({ data: {
      userId: usuario.id,
      permissionId: (await db.permission.findUniqueOrThrow({ where: { key: 'retirada:view' } })).id,
    } })
    const recusada = await app.inject({ method: 'GET', url: '/logistica/entregas', headers: autenticacao })
    expect(recusada.statusCode).toBe(403)
    const simultaneas = await Promise.all([0, 1].map(() =>
      app.inject({ method: 'POST', url: '/logistica/retirada/confirmar', payload: prova, headers: autenticacao })
    ))
    expect(simultaneas.map((r) => r.statusCode).sort()).toEqual([200, 404])
    expect(await db.expedicaoVendaEvento.count({ where: { companyId, vendaId: retirada.id, acao: 'retirar-totem' } })).toBe(1)
    await executarExpedicao(companyId, entrega.id, usuario.id, 'agendar', { dia: hoje, hora: '14:00' })
    await executarExpedicao(companyId, entrega.id, usuario.id, 'sair', { entregadorId: funcionario.id })
    await executarExpedicao(companyId, entrega.id, usuario.id, 'entregar', { recebidoPor: 'Recepção' })
    expect(await db.expedicaoVenda.findUnique({ where: { vendaId: entrega.id } })).toMatchObject({
      recebidoPor: 'Recepção', entregadorId: funcionario.id,
    })
    expect(await db.estoqueMovimento.count({ where: { companyId } })).toBe(0)
  } finally {
    await app.close()
    if (usuarioId) await db.user.delete({ where: { id: usuarioId } })
    await db.vendaCaixa.deleteMany({ where: { companyId: { in: ids } } })
    await db.pedidoVenda.deleteMany({ where: { companyId: { in: ids } } })
    await db.produto.deleteMany({ where: { companyId: { in: ids } } })
    await db.funcionario.deleteMany({ where: { companyId: { in: ids } } })
    await db.pessoa.deleteMany({ where: { companyId: { in: ids } } })
    await db.company.deleteMany({ where: { id: { in: ids } } })
    await db.$disconnect()
  }
}, 15_000)
