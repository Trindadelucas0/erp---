import { randomUUID } from 'node:crypto'
import { expect, it } from 'vitest'

const executar = process.env.ERP_RUN_POSTGRES_TESTS === '1' && process.env.DB_NAME === 'erp_main2_test'

it.skipIf(!executar)('prepara nota por empresa e calcula a apuração gravada sem chamar o ambiente de produção', async () => {
  await import('../../../scripts/carregar-url-do-banco.js')
  const { clientePrisma: db } = await import('../../compartilhado/banco-dados/cliente-prisma.js')
  const { criarServidor } = await import('../../infraestrutura/http/servidor.js')
  const { montarCorpo, traduzirRetornoFocus } = await import('./transmissao-focus.js')
  const app = await criarServidor()
  const empresas: string[] = []
  let usuarioId: string | undefined
  async function empresa() {
    const { id } = await db.company.create({ data: { name: 'Teste fiscal', cnpj: randomUUID(), estado: 'SP' } })
    empresas.push(id)
    return id
  }
  try {
    const companyId = await empresa()
    const outra = await empresa()
    const usuario = await db.user.create({ data: {
      name: 'Fiscal de teste', email: randomUUID() + '@erp.invalid', password: randomUUID(),
      companies: { create: empresas.map((companyId) => ({ companyId })) },
    } })
    usuarioId = usuario.id
    const permissoes = await db.permission.findMany({ where: { module: 'fiscal-emissao' } })
    await db.userPermission.createMany({ data: permissoes.map(({ id }) => ({ userId: usuario.id, permissionId: id })) })
    await db.cfop.create({ data: { companyId, codigo: '5102', nome: 'Venda', natureza: 'saida', tipo: 'saida' } })
    const token = app.jwt.sign({ idDoUsuario: usuario.id, tokenVersion: 0 })
    const enviar = (url: string, payload?: object, metodo?: 'PUT', empresaAtiva = companyId) => app.inject({
      method: metodo ?? (payload ? 'POST' : 'GET'), url: '/notas-fiscais' + url, payload,
      headers: { authorization: 'Bearer ' + token, 'x-company-id': empresaAtiva },
    })
    const entrada = {
      origem: 'avulsa', operacaoId: randomUUID(), tipo: 'saida', natureza: 'Venda de mercadoria',
      destinatario: {
        destinatario: 'Cliente teste', documento: '52998224725', indicadorIe: '9', ieDestinatario: null,
        logradouro: 'Rua teste', numeroEndereco: '1', bairro: 'Centro', municipio: 'São Paulo', codigoMunicipio: '3550308',
        uf: 'SP', cep: '01001000',
      },
      frete: '6.50', formaPagamento: '17', chaveReferenciada: null,
      itens: [{
        codigo: 'SKU-1', descricao: 'Item teste', ncm: '39174090', unidade: 'UN', origem: '0', quantidade: '2', preco: '50.00', desconto: '10.00',
        fiscal: {
          cfop: '5102', cstIcms: '00', cstPis: '01', cstCofins: '01',
          aliquotaIcms: '18.00', aliquotaPis: '1.65', aliquotaCofins: '7.60',
        },
      }],
    }
    expect((await enviar('/emissao', entrada, undefined, outra)).statusCode).toBe(409)
    const criadas = await Promise.all([enviar('/emissao', entrada), enviar('/emissao', entrada)])
    expect(criadas.map((r) => r.statusCode)).toEqual([201, 201])
    const id = criadas[0].json().id as string
    expect(criadas[1].json().id).toBe(id)
    expect((await enviar('/emissao', { ...entrada, frete: '10' })).statusCode).toBe(409)
    const nota = (await enviar('/emissao/' + id)).json()
    expect(nota).toMatchObject({ total: '96.5', status: 'rascunho', itens: [{
      frete: '6.5', bruto: '100', desconto: '10', icms: '17.37', pis: '1.31', cofins: '6.01',
    }] })
    expect((await enviar('/emissao/' + id, undefined, undefined, outra)).statusCode).toBe(404)
    expect((await enviar('/emissao/' + id + '/enviar', {})).statusCode).toBe(409)
    expect(await db.notaFiscalEmissaoTentativa.count({ where: { companyId } })).toBe(0)
    await db.configuracaoFocusNfe.create({ data: { companyId, ativo: true, homologacao: false, apiToken: 'token-ficticio-de-teste' } })
    expect((await enviar('/emissao/' + id + '/enviar', {})).statusCode).toBe(409)
    expect((await enviar('/entrada-manual', { xml: '<!DOCTYPE exemplo [<!ENTITY entity "inválida">]><xml />' })).statusCode).toBe(400)
    expect(await db.nfeRecebida.count({ where: { companyId } })).toBe(0)

    const apuracao = {
      icmsDebito: '18.50', icmsCredito: '4.52', pisDebito: '2.00', pisCredito: '3.00',
      cofinsDebito: '12.00', cofinsCredito: '0.10', irpj: '0', csll: '0', fonte: 'Escrituração sintética do teste',
    }
    expect((await enviar('/apuracao/2026-12', apuracao, 'PUT')).statusCode).toBe(204)
    expect((await enviar('/apuracao/2026-12')).json().saldos).toMatchObject([
      { tributo: 'ICMS', aRecolher: '13.98', saldoCredor: '0' },
      { tributo: 'PIS', aRecolher: '0', saldoCredor: '1' },
      { tributo: 'COFINS', aRecolher: '11.9', saldoCredor: '0' },
    ])
    expect((await enviar('/apuracao/2026-12', undefined, undefined, outra)).json().salvo).toBeNull()
    const chave = '1'.repeat(44)
    expect(traduzirRetornoFocus({ sucesso: true, codigoHttp: 200, headers: {}, dados: {
      status: 'autorizado', chave_nfe: 'NFe' + chave, numero: '89',
    } }, 'consultar')).toMatchObject({ estado: 'autorizada', chave, numero: '89' })
    expect(traduzirRetornoFocus({ sucesso: false, codigoHttp: 404, mensagem: 'Não encontrada' }, 'consultar').estado).toBe('rascunho')
    expect((await enviar('/emissao/' + id + '/descartar', {})).statusCode).toBe(204)
    const produto = await db.produto.create({ data: {
      companyId, sku: 'SKU-1', nomeVenda: 'Item teste', marca: 'Teste', ncm: '39174090', codigoOrigem: '0',
    } })
    const data = new Date()
    const orcamento = await db.orcamento.create({ data: {
      companyId, numero: 'ORC-1', data, pedidoVenda: { create: {
        companyId, numero: 'PV-1', data, clienteNome: 'Cliente teste', total: 100, itens: { create: {
          produtoId: produto.id, codigo: 'SKU-1', descricao: 'Item teste', unidade: 'UN', quantidade: 2, precoUnitario: 50, total: 100,
        } },
      } },
    }, include: { pedidoVenda: true } })
    const carteira = await db.contaEmpresa.create({ data: { companyId, tipo: 'caixa', nome: 'Carteira' } })
    const turno = await db.turnoCaixa.create({ data: {
      companyId, operadorId: usuario.id, numero: 1, carteiraId: carteira.id, valorAbertura: 0,
    } })
    const dinheiro = await db.contaReceber.create({ data: { companyId, codigo: '1', tipo: 'duplicata', valorTotal: 50 } })
    const pix = await db.contaReceber.create({ data: { companyId, codigo: '2', tipo: 'duplicata', valorTotal: 50 } })
    await db.vendaCaixa.create({ data: {
      companyId, numero: 1, orcamentoId: orcamento.id, clienteNome: 'Cliente teste', formaPagamento: 'dinheiro+pix',
      pagamentos: { create: [
        { ordem: 0, forma: 'dinheiro', valor: 50, valorEntregue: 60, turnoId: turno.id, contaReceberId: dinheiro.id },
        { ordem: 1, forma: 'pix', valor: 50, contaReceberId: pix.id },
      ] },
    } })
    const pedido = { origem: 'pedido', pedidoId: orcamento.pedidoVenda!.id, destinatario: entrada.destinatario,
      fiscais: [entrada.itens[0].fiscal], operacaoId: randomUUID(),
    }
    expect((await enviar('/emissao', pedido)).statusCode).toBe(409)
    const fiscalDividido = await enviar('/emissao', { ...pedido, tipoPix: '20' })
    expect(fiscalDividido.statusCode).toBe(201)
    const dividido = await db.notaFiscalEmissao.findUniqueOrThrow({
      where: { id: fiscalDividido.json().id },
      include: { itens: true, pagamentos: { orderBy: { ordem: 'asc' } },
        company: { include: { configuracaoEmissaoFiscal: true, configuracaoFocusNfe: true } },
      },
    })
    const config = { companyId, inscricaoEstadual: '1234', codigoMunicipio: '3550308', serie: 1 }
    expect(montarCorpo({ ...dividido, company: { ...dividido.company,
      cnpj: '12345678000190', cep: '01001000', cidade: 'São Paulo', logradouro: 'Rua de teste', numero: '1', bairro: 'Centro',
    } }, config, data)).toMatchObject({ formas_pagamento: [
      { forma_pagamento: '01', valor_pagamento: '60.00' }, { forma_pagamento: '20', valor_pagamento: '50.00' },
    ], valor_total: '100.00', valor_troco: '10.00' })
  } finally {
    await app.close()
    const filtro = { companyId: { in: empresas } }
    await db.apuracaoFiscalCompetencia.deleteMany({ where: filtro })
    await db.notaFiscalEmissao.deleteMany({ where: filtro })
    await db.pagamentoVendaCaixa.deleteMany({ where: filtro })
    await db.turnoCaixa.deleteMany({ where: filtro })
    await db.vendaCaixa.deleteMany({ where: filtro })
    await db.pedidoVenda.deleteMany({ where: filtro })
    await db.orcamento.deleteMany({ where: filtro })
    await db.contaReceber.deleteMany({ where: filtro })
    await db.produto.deleteMany({ where: filtro })
    await db.cfop.deleteMany({ where: filtro })
    if (usuarioId) {
      await db.logDeAuditoria.deleteMany({ where: { usuarioId } })
      await db.user.delete({ where: { id: usuarioId } })
    }
    await db.company.deleteMany({ where: { id: { in: empresas } } })
    await db.$disconnect()
  }
}, 45000)
