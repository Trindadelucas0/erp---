import { randomUUID } from 'node:crypto'
import { expect, it, vi } from 'vitest'

const executar = process.env.ERP_RUN_POSTGRES_TESTS === '1' && process.env.DB_NAME === 'erp_main2_test'

it.skipIf(!executar)('registra timeout, consulta, reenvio da mesma referência, autorização e rejeição em homologação', async () => {
  await import('../../../scripts/carregar-url-do-banco.js')
  const { clientePrisma: db } = await import('../../compartilhado/banco-dados/cliente-prisma.js')
  const { criarServidor } = await import('../../infraestrutura/http/servidor.js')
  const app = await criarServidor()
  const companies: string[] = []
  let usuarioId: string | undefined
  const chamada = vi.fn<typeof fetch>()
  vi.stubGlobal('fetch', chamada)
  try {
    const empresa = await db.company.create({ data: {
      cnpj: '99' + Date.now().toString().slice(-12), name: 'Emissor fictício QA', estado: 'SP', cidade: 'São Paulo',
      cep: '01001000', logradouro: 'Praça da Sé', numero: '1', bairro: 'Centro',
      configuracaoEmissaoFiscal: { create: { inscricaoEstadual: '110042490114', codigoMunicipio: '3550308', serie: 1 } },
      configuracaoFocusNfe: { create: { apiToken: 'fixture-sem-acesso-externo', homologacao: true, ativo: true } },
    } })
    const companyId = empresa.id
    companies.push(companyId)
    const outra = await db.company.create({ data: { name: 'Outra empresa QA', cnpj: randomUUID() } })
    companies.push(outra.id)
    const permissao = await db.permission.findUniqueOrThrow({ where: { key: 'fiscal-emissao:approve' } })
    const usuario = await db.user.create({ data: { name: 'QA Fiscal', email: randomUUID() + '@erp.invalid', password: randomUUID(),
      companies: { create: companies.map((companyId) => ({ companyId })) }, permissoesExtras: { create: { permissionId: permissao.id } },
    } })
    usuarioId = usuario.id
    const token = app.jwt.sign({ idDoUsuario: usuario.id, tokenVersion: 0 })
    const criar = () => db.notaFiscalEmissao.create({ data: {
      companyId, criadoPor: usuario.id, operacaoId: randomUUID(), solicitacaoHash: '0'.repeat(64),
      tipo: 'saida', natureza: 'Venda de mercadoria', destinatario: 'Destinatário QA', documento: '52998224725',
      indicadorIe: '9', logradouro: 'Praça da Sé', numeroEndereco: '1', bairro: 'Centro', municipio: 'São Paulo',
      codigoMunicipio: '3550308', uf: 'SP', cep: '01001000', total: 100, formaPagamento: '01', troco: 10,
      pagamentos: { createMany: { data: [{ ordem: 1, forma: '01', valor: 60 }, { ordem: 2, forma: '17', valor: 50 }] } },
    } })
    const req = (id: string, acao: string, ativa = companyId) => app.inject({ method: 'POST', url: '/notas-fiscais/emissao/' + id + '/' + acao,
      headers: { authorization: 'Bearer ' + token, 'x-company-id': ativa },
    })
    const nota = await criar()
    const rejeitada = await criar()
    const chaveFiscal = '3'.repeat(44)
    chamada.mockRejectedValueOnce(new DOMException('Teste de timeout', 'AbortError'))
      .mockResolvedValueOnce(Response.json({ codigo: 'nao_encontrado' }, { status: 404 }))
      .mockResolvedValueOnce(Response.json({ status: 'processando_autorizacao' }, { status: 202 }))
      .mockResolvedValueOnce(Response.json({ status: 'autorizado', chave_nfe: chaveFiscal, numero: 123, serie: 1 }))
      .mockResolvedValueOnce(Response.json({ codigo: 'validacao', mensagem: 'Rejeição da nota de teste' }, { status: 422 }))
    expect((await req(nota.id, 'enviar', outra.id)).statusCode).toBe(404)
    expect(chamada).not.toHaveBeenCalled()
    expect((await req(nota.id, 'enviar')).json()).toMatchObject({ status: 'erro_envio' })
    expect((await req(nota.id, 'enviar')).statusCode).toBe(409)
    expect((await req(nota.id, 'consultar')).json()).toMatchObject({ status: 'rascunho' })
    expect((await req(nota.id, 'enviar')).json()).toMatchObject({ status: 'processando' })
    expect((await req(nota.id, 'consultar')).json()).toMatchObject({ status: 'autorizada' })
    expect((await req(rejeitada.id, 'enviar')).json()).toMatchObject({ status: 'rejeitada', codigo: 'validacao' })
    const envios = chamada.mock.calls.filter(([, init]) => init?.method === 'POST')
    expect(envios).toHaveLength(3)
    for (const [url, init] of envios.slice(0, 2)) {
      const alvo = new URL(String(url))
      expect(alvo.origin).toBe('https://homologacao.focusnfe.com.br')
      expect(alvo.searchParams.get('ref')).toBe('erp-' + nota.id)
      expect(JSON.parse(String(init?.body))).toMatchObject({ valor_total: '100.00', valor_troco: '10.00',
        formas_pagamento: [{ forma_pagamento: '01', valor_pagamento: '60.00' }, { forma_pagamento: '17', valor_pagamento: '50.00' }],
      })
    }
    expect(await db.notaFiscalEmissao.findUnique({ where: { companyId_id: { companyId, id: nota.id } } })).toMatchObject({
      status: 'autorizada', chaveAutorizada: chaveFiscal, ultimoPrazo: null,
    })
    const tentativas = await db.notaFiscalEmissaoTentativa.findMany({ where: { companyId, notaId: nota.id }, orderBy: { iniciadaEm: 'asc' } })
    expect(tentativas.map(({ status }) => status)).toEqual(['erro_envio', 'rascunho', 'processando', 'autorizada'])
    expect(tentativas.every(({ encerradaEm }) => encerradaEm !== null)).toBe(true)
  } finally {
    vi.unstubAllGlobals()
    await app.close()
    const filtro = { companyId: { in: companies } }
    await db.notaFiscalEmissao.deleteMany({ where: filtro })
    await db.fiscalEmissaoConfig.deleteMany({ where: filtro })
    if (usuarioId) await db.user.delete({ where: { id: usuarioId } })
    await db.company.deleteMany({ where: { id: { in: companies } } })
    await db.$disconnect()
  }
}, 45000)
