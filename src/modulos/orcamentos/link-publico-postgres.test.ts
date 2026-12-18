import { randomUUID } from 'node:crypto'
import { expect, it } from 'vitest'

const rodar = process.env.ERP_RUN_POSTGRES_TESTS === '1' && process.env.DB_NAME === 'erp_main2_test'

it.skipIf(!rodar)('isola, gira, expira e revoga links do orçamento no PostgreSQL', async () => {
  await import('../../../scripts/carregar-url-do-banco.js')
  const { clientePrisma } = await import('../../compartilhado/banco-dados/cliente-prisma.js')
  const { consultarLinkPublicoOrcamento, gerarLinkPublicoOrcamento, revogarLinkPublicoOrcamento } =
    await import('./link-publico-orcamento.js')
  const { criarServidor } = await import('../../infraestrutura/http/servidor.js')
  const app = await criarServidor()
  const ids: string[] = []
  let usuarioId: string | undefined
  const empresa = async () => {
    const criada = await clientePrisma.company.create({ data: { name: 'Teste Link', cnpj: randomUUID() } })
    ids.push(criada.id)
    return criada.id
  }
  const extrair = (caminho: string) => {
    const url = new URL(caminho, 'https://erp.invalid')
    return { referencia: url.pathname.split('/').at(-1), chave: url.hash.slice(1) }
  }

  try {
    const companyId = await empresa()
    const outraEmpresa = await empresa()
    const orcamento = await clientePrisma.orcamento.create({
      data: {
        companyId,
        numero: 'ORC-000001',
        data: new Date(),
        validade: new Date(Date.now() + 14 * 86_400_000),
        clienteNome: 'Cliente Teste',
        cnpj: 'Documento privado',
        observacoes: 'Nota interna',
        itens: { create: { descricao: 'Item de teste', quantidade: 2, precoUnitario: 12.5 } },
      },
    })

    const semSessao = await app.inject({ method: 'POST', url: `/orcamentos/${orcamento.id}/link-cliente` })
    expect(semSessao.statusCode).toBe(401)
    const usuario = await clientePrisma.user.create({
      data: { name: 'Teste sem autorização', email: `${randomUUID()}@erp.invalid`,
        password: randomUUID(), companies: { create: { companyId } } },
    })
    usuarioId = usuario.id
    const semPermissao = await app.inject({
      method: 'POST',
      url: `/orcamentos/${orcamento.id}/link-cliente`,
      headers: { authorization: `Bearer ${app.jwt.sign({ idDoUsuario: usuario.id, tokenVersion: 0 })}`,
        'x-company-id': companyId },
    })
    expect(semPermissao.statusCode).toBe(403)
    await expect(gerarLinkPublicoOrcamento(outraEmpresa, orcamento.id)).rejects.toMatchObject({ codigoHttp: 404 })
    await expect(revogarLinkPublicoOrcamento(outraEmpresa, orcamento.id)).rejects.toMatchObject({ codigoHttp: 404 })
    const primeiro = extrair((await gerarLinkPublicoOrcamento(companyId, orcamento.id)).caminho)
    const publicacao = await app.inject({
      method: 'POST',
      url: '/orcamentos/link-cliente/consulta',
      headers: { 'x-company-id': outraEmpresa },
      payload: primeiro,
    })
    expect(publicacao.statusCode).toBe(200)
    expect(publicacao.headers['cache-control']).toBe('no-store')
    expect(publicacao.json().documento).toMatchObject({ numero: orcamento.numero, total: 25, cliente: 'Cliente Teste' })
    expect(publicacao.body).not.toMatch(/linkClienteHash|companyId|Documento privado|Nota interna/)
    const salvo = await clientePrisma.orcamento.findUniqueOrThrow({ where: { id: orcamento.id } })
    expect(salvo.linkClienteHash).toMatch(/^[0-9a-f]{64}$/)
    expect(salvo.linkClienteHash).not.toBe(primeiro.chave)

    const segundo = extrair((await gerarLinkPublicoOrcamento(companyId, orcamento.id)).caminho)
    await expect(consultarLinkPublicoOrcamento(primeiro)).rejects.toMatchObject({ codigoHttp: 404 })
    await clientePrisma.orcamento.update({
      where: { id: orcamento.id },
      data: { linkClienteExpiraEm: new Date(Date.now() - 1000) },
    })
    await expect(consultarLinkPublicoOrcamento(segundo)).rejects.toMatchObject({ codigoHttp: 404 })
    const terceiro = extrair((await gerarLinkPublicoOrcamento(companyId, orcamento.id)).caminho)
    await revogarLinkPublicoOrcamento(companyId, orcamento.id)
    await expect(consultarLinkPublicoOrcamento(terceiro)).rejects.toMatchObject({ codigoHttp: 404 })
    await expect(consultarLinkPublicoOrcamento({ chave: orcamento.id })).rejects.toMatchObject({ codigoHttp: 404 })
  } finally {
    await app.close()
    if (usuarioId) await clientePrisma.user.delete({ where: { id: usuarioId } })
    await clientePrisma.company.deleteMany({ where: { id: { in: ids } } })
    await clientePrisma.$disconnect()
  }
})
