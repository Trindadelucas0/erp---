// @vitest-environment node
/**
 * Travas de acesso conferidas pela API, num banco de teste em pasta temporária: leitura só para quem
 * tem a tela, caminho desconhecido recusado, orçamento sem desconto escondido, Administrador protegido
 * e cadastro em uso que não se exclui.
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { NextRequest } from 'next/server'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

type Registro = Record<string, any>
type Tratar = (req: NextRequest, contexto: { params: Promise<{ rota: string[] }> }) => Promise<Response>

const pastaOriginal = process.cwd()
let pasta = ''
let tratar: Record<string, Tratar>
const agora = new Date().toISOString()
const hoje = agora.slice(0, 10)
const CPF = '529.982.247-25'

const todas = (modulo: string) => ['view', 'create', 'edit', 'delete', 'approve'].map((a) => `${modulo}:${a}`)
const pessoa = (id: string, cargoId: string, extra: Registro = {}) => ({ id, nome: `Pessoa ${id}`, cargoId, ativo: true, acesso: { habilitado: true }, ...extra })
const cargo = (id: string, paginas: string[], permissoes: string[], extra: Registro = {}) => ({ id, nome: id, acesso: { administrador: false, paginas, permissoes }, ...extra })

function bancoDeTeste() {
  const pessoas = ['adm', 'vend', 'vend2', 'rh', 'compras', 'compraAprova', 'totem', 'caixa', 'tudo']
  return {
    usuarios: [],
    papeis: [],
    ncms: [],
    empresas: [{ id: 'e1', name: 'Empresa teste', active: true }],
    cargos: [
      { id: 'cg-admin', nome: 'Administrador', fixo: 'administrador', acesso: { administrador: true, paginas: [], permissoes: [] } },
      cargo('cg-vend', ['orcamentos'], ['vendas:view', 'vendas:create', 'vendas:edit'], { nome: 'Vendedor', descontoMaximo: 5 }),
      cargo('cg-rh', ['funcionarios', 'cargos'], [...todas('funcionarios'), ...todas('cadastros')]),
      cargo('cg-compras', ['pedidos-compra', 'clientes', 'fornecedores'], ['compras:view', 'compras:create', 'compras:edit']),
      cargo('cg-compra-aprova', ['pedidos-compra'], todas('compras')),
      cargo('cg-totem', ['totem-retirada'], ['vendas:edit', 'estoque:edit']),
      cargo('cg-caixa', ['receber-pagamento'], ['vendas:view', 'vendas:create']),
      cargo('cg-tudo', ['produtos', 'clientes', 'fornecedores', 'transportadoras', 'contas', 'contas-a-pagar', 'cargos', 'funcionarios', 'orcamentos', 'configuracoes', 'pedidos-compra'], [
        'cadastros', 'clientes', 'fornecedores', 'transportadoras', 'funcionarios', 'produtos', 'vendas', 'compras', 'estoque', 'financeiro', 'configuracoes',
      ].flatMap(todas)),
    ],
    funcionarios: [
      pessoa('adm', 'cg-admin'),
      pessoa('vend', 'cg-vend'),
      pessoa('vend2', 'cg-vend'),
      pessoa('rh', 'cg-rh'),
      pessoa('compras', 'cg-compras'),
      pessoa('compraAprova', 'cg-compra-aprova'),
      pessoa('totem', 'cg-totem'),
      pessoa('caixa', 'cg-caixa'),
      pessoa('tudo', 'cg-tudo'),
      pessoa('joao', 'cg-vend', { nome: 'João da Silva', cpf: CPF, rg: '12.345.678-9', pis: '123', acesso: { habilitado: false } }),
    ],
    sessoes: Object.fromEntries(pessoas.map((p) => [`tk-${p}`, { pessoaId: p, criadaEm: agora }])),
    clientes: [{ id: 'c1', codigo: 1, nome: 'Cliente PJ', cnpj: '11.222.333/0001-81', tipoPessoa: 'PJ', statusAprovacao: 'pendente_aprovacao', ativo: true }],
    fornecedores: [
      { id: 'f1', razaoSocial: 'Fornecedor usado', nome: 'Fornecedor usado', cnpj: '99.888.777/0001-66', ativo: true },
      { id: 'f2', razaoSocial: 'Fornecedor livre', nome: 'Fornecedor livre', cnpj: '55.444.333/0001-22', ativo: true },
    ],
    // Posição cadastrada em Endereços: o picking do produto precisa existir lá.
    enderecosWms: [{ id: 'e1', codigoCompleto: 'A-01-01-01-01', status: 'ativo' }],
    produtos: [
      { id: 'p1', sku: '000001', nomeVenda: 'Lâmpada', precoVenda: 100, precoCusto: 50, ultimoCustoCompra: 51, ativo: true },
      { id: 'p2', sku: '000002', nomeVenda: 'Sem uso', precoVenda: 10, precoCusto: 5, ativo: true },
      // Com saldo: o fechamento chega até a conferência do desconto (a última, depois do estoque).
      { id: 'p3', sku: '000003', nomeVenda: 'Lâmpada com saldo', precoVenda: 100, precoCusto: 50, estoque: 10, ativo: true },
    ],
    contas: [{ id: 'banco1', nome: 'Banco teste', saldoInicial: 1000 }, { id: 'banco2', nome: 'Sem uso' }],
    planosFinanceiros: [{ id: 'pl1', codigo: '2', nome: 'Despesas' }],
    pedidosCompra: [
      { id: 'pc1', numero: 1, status: 'enviado', fornecedorPessoaId: 'f1', itens: [{ produtoId: 'p1', quantidade: 1, valorUnitario: 10 }] },
      { id: 'pc2', numero: 2, status: 'enviado', fornecedorPessoaId: 'f1', itens: [{ produtoId: 'p1', quantidade: 1, valorUnitario: 10 }] },
    ],
    pedidosVenda: [],
    orcamentos: [
      { id: 'o1', numero: '1', data: hoje, status: 'em_aberto', vendedorId: 'vend', clienteNome: 'X', itens: [{ id: 'i1', produtoId: 'p1', descricao: 'Lâmpada', quantidade: 1, precoUnitario: 80 }], total: 80 },
    ],
    linksCartao: [{ id: 'lk1', orcamentoId: 'o1', situacao: 'aguardando', valor: 80, criadoPorId: 'vend2', criadoEm: agora }],
    contasAReceber: [],
    contasAPagar: [
      { id: 'cp1', codigo: 'CP00001', status: 'aberto', planoFinanceiroId: 'pl1', contaId: 'banco1', valorTotal: 80, valorLiquido: 80, saldoDevedor: 80, valorPagoPrincipal: 0, vencimento: hoje, baixas: [] },
    ],
  }
}

async function chamar(quem: string, metodo: string, rota: string, corpo?: unknown) {
  const req = new NextRequest(`http://localhost/api${rota}`, {
    method: metodo,
    headers: { authorization: `Bearer tk-${quem}`, 'content-type': 'application/json' },
    body: corpo === undefined ? undefined : JSON.stringify(corpo),
  })
  const r = await tratar[metodo](req, { params: Promise.resolve({ rota: rota.split('?')[0].split('/').filter(Boolean) }) })
  return { status: r.status, json: (await r.json().catch(() => ({}))) as Registro }
}
const arquivo = () => path.join(pasta, 'dados', 'db.json')
const gravado = (): Registro => JSON.parse(readFileSync(arquivo(), 'utf8'))
const achar = (colecao: string, id: string): Registro | undefined => gravado()[colecao].find((r: Registro) => r.id === id)

beforeAll(async () => {
  pasta = mkdtempSync(path.join(tmpdir(), 'erp-acesso-'))
  mkdirSync(path.join(pasta, 'dados'))
  writeFileSync(arquivo(), JSON.stringify(bancoDeTeste()))
  process.chdir(pasta)
  tratar = (await import('@/app/api/[...rota]/route')) as unknown as Record<string, Tratar>
}, 120_000)

beforeEach(async () => {
  const { alterarBanco } = await import('@/lib/servidor/banco-json')
  await alterarBanco((banco) => {
    const versoes = Object.fromEntries(Object.entries(banco).filter(([k]) => k.startsWith('versao')))
    for (const chave of Object.keys(banco)) if (!chave.startsWith('versao')) delete (banco as Registro)[chave]
    Object.assign(banco, bancoDeTeste(), versoes)
  })
})

afterAll(() => {
  process.chdir(pastaOriginal)
  rmSync(pasta, { recursive: true, force: true })
})

describe('ficha pelo CPF (19)', () => {
  it('quem não abre Funcionários recebe só o nome e o tipo de cadastro', async () => {
    const r = await chamar('vend', 'GET', '/funcionarios/por-documento/52998224725')
    expect(r.status).toBe(200)
    expect(r.json.encontrado).toBe(true)
    expect(r.json.pessoa).toEqual({ id: 'joao', nome: 'João da Silva' })
    expect(JSON.stringify(r.json)).not.toContain('12.345.678-9')
    // Também quando a consulta parte de outra tela.
    expect((await chamar('compras', 'GET', '/clientes/por-documento/52998224725')).json.pessoa).toEqual({ id: 'joao', nome: 'João da Silva' })
  })

  it('o RH continua recebendo a ficha', async () => {
    expect((await chamar('rh', 'GET', '/funcionarios/por-documento/52998224725')).json.pessoa.rg).toBe('12.345.678-9')
  })
})

describe('leitura só de quem tem a tela (20)', () => {
  it.each(['/pedidos-compra', '/contas', '/contas-a-pagar', '/contas-a-receber', '/pedidos-venda', '/orcamentos', '/orcamentos/o1', '/fluxo-de-caixa', '/movimentacoes-financeiras', '/turnos-caixa', '/receber-pagamento', '/receber-pagamento/a-receber'])(
    'o RH não lê %s',
    async (rota) => {
      expect((await chamar('rh', 'GET', rota)).status).toBe(403)
    }
  )

  it('quem tem a tela lê', async () => {
    expect((await chamar('compras', 'GET', '/pedidos-compra')).status).toBe(200)
    expect((await chamar('vend', 'GET', '/orcamentos/o1')).status).toBe(200)
    expect((await chamar('caixa', 'GET', '/receber-pagamento/a-receber')).status).toBe(200)
    expect((await chamar('tudo', 'GET', '/contas')).status).toBe(200)
  })

  it('o vendedor lê o produto sem o custo; Compras lê com o custo', async () => {
    const doVendedor = (await chamar('vend', 'GET', '/produtos/p1')).json.produto
    expect(doVendedor.precoVenda).toBe(100)
    expect(doVendedor).not.toHaveProperty('precoCusto')
    expect(doVendedor).not.toHaveProperty('ultimoCustoCompra')
    expect(JSON.stringify((await chamar('vend', 'GET', '/produtos')).json)).not.toContain('recoCusto')
    expect((await chamar('compras', 'GET', '/produtos/p1')).json.produto.precoCusto).toBe(50)
  })

  it('o vendedor não abre pelo recebimento o orçamento de outro; o caixa abre', async () => {
    expect((await chamar('vend2', 'GET', '/receber-pagamento/orcamentos/o1')).status).toBe(404)
    expect((await chamar('vend', 'GET', '/receber-pagamento/orcamentos/o1')).status).toBe(200)
    expect((await chamar('caixa', 'GET', '/receber-pagamento/orcamentos/o1')).status).toBe(200)
  })
})

describe('caminho desconhecido (21)', () => {
  it('não grava nem exclui', async () => {
    expect((await chamar('tudo', 'PUT', '/contas-a-pagar/cp1/xx', { status: 'pago', saldoDevedor: 0 })).status).toBe(404)
    expect((await chamar('tudo', 'PUT', '/pedidos-compra/pc1/xx', { status: 'aprovado' })).status).toBe(404)
    expect((await chamar('tudo', 'PUT', '/clientes/c1/xx', { statusAprovacao: 'ativo' })).status).toBe(404)
    expect((await chamar('tudo', 'DELETE', '/produtos/p2/foto2')).status).toBe(404)
    expect((await chamar('tudo', 'PATCH', '/clientes/c1/ativo/xx', { ativo: false })).status).toBe(404)
    expect(achar('contasAPagar', 'cp1')).toMatchObject({ status: 'aberto', saldoDevedor: 80 })
    expect(achar('pedidosCompra', 'pc1')!.status).toBe('enviado')
    expect(achar('clientes', 'c1')!.statusAprovacao).toBe('pendente_aprovacao')
    expect(achar('produtos', 'p2')).toBeTruthy()
  })

  it('as ações das telas continuam', async () => {
    expect((await chamar('tudo', 'PATCH', '/clientes/c1/ativo', { ativo: false })).status).toBe(200)
    expect((await chamar('tudo', 'PATCH', '/clientes/c1/aprovacao', {})).status).toBe(200)
    expect((await chamar('tudo', 'PATCH', '/pedidos-compra/pc1/cancelar', { motivo: 'teste' })).status).toBe(200)
    expect((await chamar('tudo', 'PUT', '/produtos/p1/enderecos-estoque', { enderecosEstoque: [{ endereco: 'A-01-01-01-01' }], precoVenda: 1 })).status).toBe(200)
    expect(achar('produtos', 'p1')).toMatchObject({ enderecosEstoque: [{ endereco: 'A-01-01-01-01' }], precoVenda: 100 })
    // Endereço que não existe em Endereços, ou que já é picking de outro produto, é recusado.
    expect((await chamar('tudo', 'PUT', '/produtos/p1/enderecos-estoque', { enderecosEstoque: [{ endereco: 'A1' }] })).status).toBe(409)
    expect((await chamar('tudo', 'PUT', '/produtos/p2/enderecos-estoque', { enderecosEstoque: [{ endereco: 'A-01-01-01-01' }] })).status).toBe(409)
  })
})

describe('orçamento e pedido de venda (22)', () => {
  const corpo = (preco: number, extra: Registro = {}) => ({ clienteNome: 'Y', itens: [{ produtoId: 'p1', descricao: 'Lâmpada', quantidade: 1, precoUnitario: preco }], ...extra })

  it('nasce em aberto e sem desconto liberado, venha o que vier no corpo', async () => {
    const r = await chamar('vend', 'POST', '/orcamentos', corpo(100, { numero: '1', status: 'convertido', descontoLiberado: { percentual: 99 }, pedidoVenda: { id: 'x' }, tokenCliente: 'abc' }))
    expect(r.status).toBe(201)
    const novo = achar('orcamentos', r.json.id)!
    expect(novo.status).toBe('em_aberto')
    expect(novo.numero).not.toBe('1')
    for (const campo of ['descontoLiberado', 'pedidoVenda', 'tokenCliente']) expect(novo[campo]).toBeUndefined()
  })

  it('valor negativo e desconto acima de 100% são recusados', async () => {
    expect((await chamar('vend', 'POST', '/orcamentos', corpo(-1))).status).toBe(400)
    expect((await chamar('vend', 'POST', '/orcamentos', corpo(100, { descontoTotal: -5 }))).status).toBe(400)
    expect((await chamar('vend', 'PATCH', '/orcamentos/o1', { valorFrete: -500 })).status).toBe(400)
    expect((await chamar('vend', 'PATCH', '/orcamentos/o1', { itens: [{ produtoId: 'p1', quantidade: 1, precoUnitario: 80, percentualDesconto: 101 }] })).status).toBe(400)
  })

  it('preço abaixo da tabela conta como desconto', async () => {
    const r = await chamar('vend', 'POST', '/orcamentos', corpo(60, { itens: [{ produtoId: 'p3', descricao: 'Lâmpada com saldo', quantidade: 1, precoUnitario: 60, precoTabela: 60 }] }))
    expect(achar('orcamentos', r.json.id)!.itens[0].precoTabela).toBe(100)
    const fechar = await chamar('vend', 'POST', `/orcamentos/${r.json.id}/finalizar`, {})
    expect(fechar.status).toBe(403)
    expect(fechar.json.mensagem).toMatch(/Desconto de 40/)
  })

  it('orçamento antigo com o preço de antes do aumento não vira desconto; baixar mais, sim', async () => {
    expect((await chamar('vend', 'PATCH', '/orcamentos/o1', { itens: [{ id: 'i1', produtoId: 'p1', quantidade: 2, precoUnitario: 80 }] })).status).toBe(200)
    expect(achar('orcamentos', 'o1')!.itens[0].precoTabela).toBeUndefined()
    await chamar('vend', 'PATCH', '/orcamentos/o1', { itens: [{ id: 'i1', produtoId: 'p1', quantidade: 2, precoUnitario: 70 }] })
    expect(achar('orcamentos', 'o1')!.itens[0].precoTabela).toBe(100)
  })

  it('pedido de venda não se cria direto', async () => {
    expect((await chamar('tudo', 'POST', '/pedidos-venda', { status: 'pago', total: 1, itens: [] })).status).toBe(409)
    expect(gravado().pedidosVenda).toHaveLength(0)
  })
})

describe('Administrador protegido (23)', () => {
  it('quem não é Administrador não tira o acesso nem exclui o Administrador', async () => {
    expect((await chamar('rh', 'PUT', '/funcionarios/adm', { acesso: null })).status).toBeGreaterThanOrEqual(400)
    expect((await chamar('rh', 'PATCH', '/funcionarios/adm/ativo', { ativo: false })).status).toBe(409)
    expect((await chamar('rh', 'PUT', '/funcionarios/adm', { dataDesligamento: '2020-01-01' })).status).toBe(409)
    expect((await chamar('rh', 'DELETE', '/funcionarios/adm')).status).toBe(409)
    expect((await chamar('rh', 'PUT', '/cargos/cg-admin', { nome: 'Administrador', acesso: null })).status).toBeGreaterThanOrEqual(200)
    expect(achar('cargos', 'cg-admin')!.acesso.administrador).toBe(true)
    expect(achar('funcionarios', 'adm')).toMatchObject({ ativo: true, acesso: { habilitado: true } })
  })

  it('o último Administrador não se exclui, não se inativa e não troca o próprio cargo', async () => {
    expect((await chamar('adm', 'DELETE', '/funcionarios/adm')).status).toBe(409)
    expect((await chamar('adm', 'PUT', '/funcionarios/adm', { ativo: false })).status).toBe(409)
    expect((await chamar('adm', 'PUT', '/funcionarios/adm', { cargoId: 'cg-vend' })).json.mensagem).toMatch(/último Administrador/)
    expect(achar('funcionarios', 'adm')!.cargoId).toBe('cg-admin')
  })

  it('o RH continua editando quem não é Administrador', async () => {
    expect((await chamar('rh', 'PUT', '/funcionarios/joao', { rg: '1', acesso: null })).status).toBe(200)
  })

  it('senha trocada pelo Administrador encerra a sessão da pessoa (121)', async () => {
    expect((await chamar('adm', 'PUT', '/funcionarios/vend', { cpf: '111.444.777-35', senhaNova: 'segredo-novo', acesso: { habilitado: true } })).status).toBe(200)
    expect((await chamar('vend', 'GET', '/auth/me')).status).toBe(401)
    expect((await chamar('adm', 'GET', '/auth/me')).status).toBe(200)
  })
})

describe('primeira tela do cargo', () => {
  it('grava só tela que existe e chega no perfil de quem entra', async () => {
    expect((await chamar('vend', 'GET', '/auth/me')).json.telaInicial).toBeNull()
    expect((await chamar('adm', 'PUT', '/cargos/cg-vend', { telaInicial: 'orcamentos' })).status).toBe(200)
    expect((await chamar('vend', 'GET', '/auth/me')).json.telaInicial).toBe('orcamentos')
    expect((await chamar('adm', 'PUT', '/cargos/cg-vend', { telaInicial: 'https://outro.site' })).status).toBe(200)
    expect(achar('cargos', 'cg-vend')!.telaInicial).toBeNull()
  })
})

describe('aprovação de compra (44)', () => {
  it('gravar como aprovado pede a permissão de aprovar', async () => {
    expect((await chamar('compras', 'PUT', '/pedidos-compra/pc1', { status: 'aprovado' })).status).toBe(403)
    expect(achar('pedidosCompra', 'pc1')!.status).toBe('enviado')
    expect((await chamar('compraAprova', 'PUT', '/pedidos-compra/pc2', { status: 'aprovado' })).status).toBe(200)
  })
})

describe('cadastro em uso (47)', () => {
  it.each([
    ['/produtos/p1', /orçamentos \(1\)/],
    ['/fornecedores/f1', /pedidos de compra \(2\)/],
    ['/contas/banco1', /contas a pagar \(1\)/],
    ['/planos-financeiros/pl1', /contas a pagar \(1\)/],
    ['/cargos/cg-compras', /funcionários \(1\)/],
  ])('não exclui %s', async (rota, motivo) => {
    const r = await chamar('adm', 'DELETE', rota)
    expect(r.status).toBe(409)
    expect(r.json.mensagem).toMatch(motivo)
  })

  it('sem uso, exclui', async () => {
    expect((await chamar('adm', 'DELETE', '/produtos/p2')).status).toBe(200)
    expect((await chamar('adm', 'DELETE', '/fornecedores/f2')).status).toBe(200)
    expect((await chamar('adm', 'DELETE', '/contas/banco2')).status).toBe(200)
  })
})

describe('totem, link de cartão e senha (69, 100, 121)', () => {
  it('o totem só alcança a retirada', async () => {
    expect((await chamar('totem', 'GET', '/logistica/retirada?busca=1')).status).toBe(200)
    expect((await chamar('totem', 'GET', '/logistica/entregas')).status).toBe(403)
    expect((await chamar('totem', 'POST', '/logistica/pedidos/x/entregue', {})).status).toBe(403)
  })

  it('o vendedor não cancela o link de outro', async () => {
    const r = await chamar('vend', 'POST', '/receber-pagamento/link-cartao/lk1/cancelar', {})
    expect(r.json.mensagem).toMatch(/que gerou este link/)
    expect(r.status).toBe(403)
    expect(achar('linksCartao', 'lk1')!.situacao).toBe('aguardando')
  })

  it('a conferência de senha trava depois de 5 erros', async () => {
    for (let i = 0; i < 5; i += 1) expect((await chamar('caixa', 'POST', '/auth/verificar-senha', { senha: 'errada' })).status).toBe(401)
    expect((await chamar('caixa', 'POST', '/auth/verificar-senha', { senha: 'errada' })).status).toBe(429)
  })

  it('a auditoria mostra também os arquivos já guardados', async () => {
    const linha = { id: 'antigo', usuarioId: 'adm', acao: 'editar', entidade: 'zz-antiga', criadoEm: '2025-01-01T10:00:00.000Z' }
    writeFileSync(path.join(pasta, 'dados', 'auditoria-2025-01-02-101010.jsonl'), `${JSON.stringify(linha)}\n`)
    const r = await chamar('adm', 'GET', '/auditoria?entidade=zz-antiga')
    expect(r.json.logs.map((l: Registro) => l.id)).toEqual(['antigo'])
  })
})
