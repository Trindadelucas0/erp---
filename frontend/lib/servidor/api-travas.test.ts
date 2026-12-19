// @vitest-environment node
/**
 * Travas da API conferidas de ponta a ponta (pelo mesmo caminho que a tela usa), num banco de
 * teste em pasta temporária: pedido de compra e de venda, títulos, estorno, DRE e auditoria.
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { NextRequest } from 'next/server'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

type Tratar = (req: NextRequest, contexto: { params: Promise<{ rota: string[] }> }) => Promise<Response>

const pastaOriginal = process.cwd()
let pasta = ''
let tratar: Tratar
let emitirConfirmacao: (pessoaId: string) => { token: string }

const agora = new Date().toISOString()
const hoje = agora.slice(0, 10)
const pessoa = (id: string, cargoId: string) => ({ id, nome: id, cargoId, ativo: true, acesso: { habilitado: true } })

function bancoDeTeste() {
  return {
    usuarios: [],
    papeis: [],
    contasBancariasPessoas: {},
    ncms: [],
    empresas: [{ id: 'e1', name: 'Empresa teste', active: true }],
    cargos: [
      { id: 'cg-admin', nome: 'Administrador', acesso: { administrador: true, paginas: [], permissoes: [] } },
      { id: 'cg-vend', nome: 'Vendedor', acesso: { administrador: false, paginas: ['orcamentos'], permissoes: ['vendas:view'] } },
    ],
    funcionarios: [pessoa('adm', 'cg-admin'), pessoa('vend', 'cg-vend')],
    sessoes: { 'tk-adm': { pessoaId: 'adm', criadaEm: agora }, 'tk-vend': { pessoaId: 'vend', criadaEm: agora } },
    fornecedores: [{ id: 'f1', razaoSocial: 'Cimentos Beta Ltda', cnpj: '99.888.777/0001-66', ativo: true }],
    contas: [{ id: 'banco1', nome: 'Banco teste' }],
    planosFinanceiros: [{ id: 'pl-desp', codigo: '2', nome: 'Despesas', tipo: 'despesa' }],
    pedidosCompra: [
      { id: 'pc-rec', numero: 1, status: 'recebido', fornecedorPessoaId: 'f1', itens: [{ produtoId: 'x', quantidade: 10, qtdRecebida: 10 }] },
      { id: 'pc-par', numero: 2, status: 'parcial', fornecedorPessoaId: 'f1', itens: [{ produtoId: 'x', quantidade: 10, qtdRecebida: 4 }] },
      { id: 'pc-ras', numero: 3, status: 'rascunho', fornecedorPessoaId: 'f1', itens: [] },
      { id: 'pc-apr', numero: 4, status: 'aprovado', fornecedorPessoaId: 'f1', itens: [] },
    ],
    pedidosVenda: [{ id: 'pv1', numero: '10', status: 'aguardando_separacao', total: 300, clienteNome: 'Cliente', itens: [{ produtoId: 'x', quantidade: 1, total: 300 }] }],
    contasAReceber: [
      {
        id: 'cr-caixa',
        codigo: 'CR00001',
        status: 'pago',
        valorTotal: 50,
        valorLiquido: 50,
        saldoDevedor: 0,
        valorPagoPrincipal: 50,
        origem: 'pedido_venda',
        origemId: 'pv1',
        baixas: [{ id: 'bx-caixa', data: hoje, valor: 50, forma: 'pix', observacao: 'Recebido no caixa' }],
      },
    ],
    contasAPagar: [
      { id: 'cp-pago', codigo: 'CP00001', status: 'aberto', planoFinanceiroId: 'pl-desp', valorTotal: 80, valorLiquido: 80, saldoDevedor: 80, valorPagoPrincipal: 0, vencimento: hoje, baixas: [] },
    ],
  }
}

async function chamar(metodo: string, caminho: string, corpo?: unknown, opcoes: { token?: string; confirmar?: string } = {}) {
  const [rota, query] = caminho.split('?')
  const cabecalhos: Record<string, string> = { authorization: `Bearer ${opcoes.token ?? 'tk-adm'}`, 'content-type': 'application/json' }
  if (opcoes.confirmar) cabecalhos['x-confirmacao-senha'] = emitirConfirmacao(opcoes.confirmar).token
  const req = new NextRequest(`http://localhost/api${rota}${query ? `?${query}` : ''}`, {
    method: metodo,
    headers: cabecalhos,
    body: corpo === undefined ? undefined : JSON.stringify(corpo),
  })
  const resposta = await tratar(req, { params: Promise.resolve({ rota: rota.split('/').filter(Boolean) }) })
  const json = (await resposta.json().catch(() => null)) as Record<string, unknown> | null
  return { status: resposta.status, json: json ?? {} }
}

const noBanco = (colecao: string, id: string) =>
  (JSON.parse(readFileSync(path.join(pasta, 'dados', 'db.json'), 'utf8'))[colecao] as Record<string, unknown>[]).find((r) => r.id === id)!

beforeAll(async () => {
  pasta = mkdtempSync(path.join(tmpdir(), 'erp-api-teste-'))
  mkdirSync(path.join(pasta, 'dados'))
  writeFileSync(path.join(pasta, 'dados', 'db.json'), JSON.stringify(bancoDeTeste()))
  // O caminho do banco é lido de process.cwd() quando o módulo carrega: troca a pasta antes de importar.
  process.chdir(pasta)
  tratar = (await import('@/app/api/[...rota]/route')).POST as unknown as Tratar
  emitirConfirmacao = (await import('@/lib/servidor/confirmacao-senha')).emitirConfirmacao
}, 120_000)

afterAll(() => {
  process.chdir(pastaOriginal)
  rmSync(pasta, { recursive: true, force: true })
})

describe('pedido de compra', () => {
  it('recebido ou parcial não volta para aprovado, não é cancelado nem alterado', async () => {
    for (const id of ['pc-rec', 'pc-par']) {
      const antes = noBanco('pedidosCompra', id).status
      expect((await chamar('POST', `/pedidos-compra/${id}/aprovar`, {})).status).toBe(409)
      const cancelar = await chamar('PATCH', `/pedidos-compra/${id}/cancelar`, { motivo: 'teste' })
      expect(cancelar.status).toBe(409)
      expect(String(cancelar.json.mensagem)).toMatch(/já recebeu mercadoria/)
      expect((await chamar('PUT', `/pedidos-compra/${id}`, { status: 'rascunho', itens: [] })).status).toBe(409)
      expect(noBanco('pedidosCompra', id).status).toBe(antes)
    }
    expect((noBanco('pedidosCompra', 'pc-par').itens as { qtdRecebida: number }[])[0].qtdRecebida).toBe(4)
  })

  it('rascunho ainda é cancelado; aprovado não é excluído', async () => {
    expect((await chamar('PATCH', '/pedidos-compra/pc-ras/cancelar', { motivo: 'desistimos' })).status).toBe(200)
    expect(noBanco('pedidosCompra', 'pc-ras')).toMatchObject({ status: 'cancelado', motivoCancelamento: 'desistimos' })
    expect((await chamar('POST', '/pedidos-compra/pc-ras/aprovar', {})).status).toBe(409)
    expect((await chamar('DELETE', '/pedidos-compra/pc-apr')).status).toBe(409)
    expect(noBanco('pedidosCompra', 'pc-apr').status).toBe('aprovado')
  })
})

describe('consultas de leitura', () => {
  it('atualizar a tela não regrava o banco', async () => {
    const arquivo = () => readFileSync(path.join(pasta, 'dados', 'db.json'), 'utf8')
    const caminhos = [
      '/requisicoes',
      '/requisicoes/operadores',
      '/logistica/entregas',
      '/logistica/balcao',
      '/logistica/colaboradores',
      '/missoes-separacao/minha',
      '/missoes-separacao/chamado',
      '/missoes-separacao/conferencias',
      '/missoes-separacao/indicadores',
      '/focus-nfe/nfe-recebidas',
      '/contagens/disponiveis',
      '/estoque-enderecos',
      '/estoque-enderecos/movimentos',
      '/pendencias/resumo',
    ]
    const regravam: string[] = []
    for (const caminho of caminhos) {
      // A primeira leitura pode arrumar o que estava pendente; da segunda em diante nada muda.
      expect((await chamar('GET', caminho)).status, caminho).toBe(200)
      const antes = arquivo()
      await chamar('GET', caminho)
      await chamar('GET', caminho)
      if (arquivo() !== antes) regravam.push(caminho)
    }
    expect(regravam).toEqual([])
  })
})

describe('pedido de venda', () => {
  it('não é alterado, cancelado nem aprovado pelo cadastro genérico', async () => {
    expect((await chamar('PUT', '/pedidos-venda/pv1', { total: 1, itens: [] })).status).toBe(409)
    expect((await chamar('POST', '/pedidos-venda/pv1/cancelar', {})).status).toBe(409)
    expect((await chamar('POST', '/pedidos-venda/pv1/aprovar', {})).status).toBe(409)
    expect((await chamar('DELETE', '/pedidos-venda/pv1')).status).toBe(409)
    expect(noBanco('pedidosVenda', 'pv1')).toMatchObject({ status: 'aguardando_separacao', total: 300 })
  })
})

describe('títulos lançados pela tela', () => {
  let id = ''

  it('nasce em aberto com código e saldo, e aparece para dar baixa', async () => {
    const criado = await chamar('POST', '/contas-a-pagar', { pessoaId: 'f1', planoFinanceiroId: 'pl-desp', vencimento: hoje, valorTotal: 100, valorDesconto: 0, status: 'pago', saldoDevedor: 0 })
    expect(criado.status).toBe(201)
    id = String(criado.json.id)
    expect(noBanco('contasAPagar', id)).toMatchObject({ codigo: 'CP00002', status: 'aberto', saldoDevedor: 100, valorPagoPrincipal: 0, pessoa: { nome: 'Cimentos Beta Ltda' } })
    const paraBaixar = await chamar('GET', '/contas-a-pagar/para-baixar')
    expect((paraBaixar.json.contas as { id: string }[]).map((c) => c.id)).toContain(id)
  })

  it('a edição não troca situação nem saldo; baixa, estorno e exclusão seguem as regras', async () => {
    const editado = await chamar('PUT', `/contas-a-pagar/${id}`, { valorTotal: 120, status: 'pago', saldoDevedor: 0, baixas: [{ id: 'falsa' }] })
    expect(editado.status).toBe(200)
    expect(noBanco('contasAPagar', id)).toMatchObject({ status: 'aberto', saldoDevedor: 120, valorLiquido: 120, baixas: [] })

    const baixa = await chamar('POST', '/contas-a-pagar/baixas', { contaId: 'banco1', pagoEm: hoje, itens: [{ parcelaId: id, valorPrincipal: 50 }] }, { confirmar: 'adm' })
    expect(baixa.status).toBe(201)
    expect(noBanco('contasAPagar', id)).toMatchObject({ status: 'parcial', saldoDevedor: 70, valorPagoPrincipal: 50 })

    // Com R$ 50 pagos: o valor não desce abaixo disso e o título não é excluído.
    expect((await chamar('PUT', `/contas-a-pagar/${id}`, { valorTotal: 30 })).status).toBe(409)
    expect((await chamar('DELETE', `/contas-a-pagar/${id}`, undefined, { confirmar: 'adm' })).status).toBe(409)
    expect((await chamar('POST', `/contas-a-pagar/${id}/cancelar`, {})).status).toBe(409)

    // Estorno da baixa desta tela continua valendo.
    const idBaixa = String((baixa.json.baixas as { id: string }[])[0].id)
    expect((await chamar('POST', `/contas-a-pagar/baixas/${idBaixa}/cancelar`, {}, { confirmar: 'adm' })).status).toBe(200)
    expect(noBanco('contasAPagar', id)).toMatchObject({ status: 'aberto', saldoDevedor: 120, valorPagoPrincipal: 0 })
    expect((await chamar('DELETE', `/contas-a-pagar/${id}`, undefined, { confirmar: 'adm' })).status).toBe(200)
  })

  it('conta parcelada ou mensal lança todas de uma vez, cada uma com código, vencimento e saldo', async () => {
    const base = { pessoaId: 'f1', planoFinanceiroId: 'pl-desp', vencimento: '2027-01-31', numeroDocumento: 'NF 10', status: 'pago', saldoDevedor: 0 }
    const parcelada = await chamar('POST', '/contas-a-pagar/lote', { ...base, valorTotal: 100, repeticao: 'parcelar', quantidade: 3 })
    expect(parcelada.status).toBe(201)
    const contas = parcelada.json.contas as { id: string; codigo: string }[]
    expect(contas).toHaveLength(3)
    expect(new Set(contas.map((c) => c.codigo)).size).toBe(3)
    expect(contas.map((c) => noBanco('contasAPagar', c.id))).toMatchObject([
      { vencimento: '2027-01-31', valorTotal: 33.33, saldoDevedor: 33.33, status: 'aberto', numeroDocumento: 'NF 10 · 1/3', origem: 'manual', pessoa: { nome: 'Cimentos Beta Ltda' } },
      { vencimento: '2027-02-28', valorTotal: 33.33, saldoDevedor: 33.33, status: 'aberto', numeroDocumento: 'NF 10 · 2/3' },
      { vencimento: '2027-03-31', valorTotal: 33.34, saldoDevedor: 33.34, status: 'aberto', numeroDocumento: 'NF 10 · 3/3' },
    ])

    const mensal = await chamar('POST', '/contas-a-pagar/lote', { ...base, numeroDocumento: '', valorTotal: 250, repeticao: 'mensal', quantidade: 2 })
    expect((mensal.json.contas as { valorTotal: number; numeroDocumento: string }[]).map((c) => [c.valorTotal, c.numeroDocumento])).toEqual([[250, '1/2'], [250, '2/2']])

    // Sem fornecedor, sem plano, quantidade fora da faixa ou valor que não fecha: nada é gravado.
    const antes = (await chamar('GET', '/contas-a-pagar')).json.contas as unknown[]
    for (const errado of [{ pessoaId: '' }, { planoFinanceiroId: '' }, { quantidade: 1 }, { quantidade: 61 }, { valorTotal: 0 }, { valorTotal: 0.02 }, { vencimento: '' }, { repeticao: 'unica' }]) {
      expect((await chamar('POST', '/contas-a-pagar/lote', { ...base, valorTotal: 100, repeticao: 'parcelar', quantidade: 3, ...errado })).status).toBe(400)
    }
    expect((await chamar('GET', '/contas-a-pagar')).json.contas).toHaveLength(antes.length)
  })
})

describe('contas a receber: lançamento em lote e contato de cobrança', () => {
  it('parcela ou repete todo mês com código próprio, e não grava nada quando falta dado', async () => {
    const base = { pessoaId: 'f1', vencimento: '2027-01-31', numeroDocumento: 'CT 7', status: 'pago', saldoDevedor: 0, boleto: { id: 'x' } }
    const lote = await chamar('POST', '/contas-a-receber/lote', { ...base, valorTotal: 100, repeticao: 'parcelar', quantidade: 3 })
    expect(lote.status).toBe(201)
    const contas = lote.json.contas as { id: string; codigo: string }[]
    expect(new Set(contas.map((c) => c.codigo)).size).toBe(3)
    expect(contas.every((c) => c.codigo.startsWith('CR'))).toBe(true)
    expect(contas.map((c) => noBanco('contasAReceber', c.id))).toMatchObject([
      { vencimento: '2027-01-31', valorTotal: 33.33, saldoDevedor: 33.33, status: 'aberto', numeroDocumento: 'CT 7 · 1/3', origem: 'manual', tipo: 'duplicata' },
      { vencimento: '2027-02-28', valorTotal: 33.33, status: 'aberto', numeroDocumento: 'CT 7 · 2/3' },
      { vencimento: '2027-03-31', valorTotal: 33.34, status: 'aberto', numeroDocumento: 'CT 7 · 3/3' },
    ])
    expect(noBanco('contasAReceber', contas[0].id).boleto).toBeUndefined()

    const antes = (await chamar('GET', '/contas-a-receber')).json.contas as unknown[]
    for (const errado of [{ pessoaId: '' }, { quantidade: 1 }, { quantidade: 61 }, { valorTotal: 0 }, { vencimento: '' }, { repeticao: 'unica' }]) {
      expect((await chamar('POST', '/contas-a-receber/lote', { ...base, valorTotal: 100, repeticao: 'mensal', quantidade: 3, ...errado })).status).toBe(400)
    }
    expect((await chamar('GET', '/contas-a-receber')).json.contas).toHaveLength(antes.length)

    // Contato de cobrança: anota em todos os títulos pedidos, ou em nenhum.
    const [a, b] = contas
    expect((await chamar('POST', '/contas-a-receber/contatos', { tituloIds: [a.id, 'nao-existe'], meio: 'whatsapp' })).status).toBe(404)
    expect((await chamar('POST', '/contas-a-receber/contatos', { tituloIds: [] })).status).toBe(400)
    expect(noBanco('contasAReceber', a.id).contatosCobranca).toBeUndefined()
    const contato = await chamar('POST', '/contas-a-receber/contatos', { tituloIds: [a.id, b.id], meio: 'whatsapp', observacao: ' prometeu pagar ' })
    expect(contato.status).toBe(201)
    expect(noBanco('contasAReceber', b.id).contatosCobranca).toMatchObject([{ data: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/), meio: 'whatsapp', observacao: 'prometeu pagar', usuario: { id: 'adm' } }])
    // A tela não consegue apagar nem forjar o histórico de cobrança ao editar o título.
    expect((await chamar('PUT', `/contas-a-receber/${a.id}`, { observacao: 'x', contatosCobranca: [] })).status).toBe(200)
    expect(noBanco('contasAReceber', a.id).contatosCobranca).toHaveLength(1)
  })
})
describe('baixa do caixa', () => {
  it('aparece no histórico com data e valor, e o estorno é recusado sem mexer no título', async () => {
    const historico = await chamar('GET', '/contas-a-receber/historico-baixas')
    expect(historico.status).toBe(200)
    expect((historico.json.baixas as Record<string, unknown>[])[0]).toMatchObject({ id: 'bx-caixa', pagoEm: hoje, valorPrincipal: 50, valorTotalPago: 50, doCaixa: true, forma: 'pix' })
    const estorno = await chamar('POST', '/contas-a-receber/baixas/bx-caixa/cancelar', {}, { confirmar: 'adm' })
    expect(estorno.status).toBe(409)
    expect(String(estorno.json.mensagem)).toMatch(/veio do caixa/)
    expect(noBanco('contasAReceber', 'cr-caixa')).toMatchObject({ status: 'pago', saldoDevedor: 0, valorPagoPrincipal: 50 })
  })
})

describe('DRE em regime de caixa', () => {
  it('soma a baixa do caixa (receita) e a baixa manual (despesa)', async () => {
    const baixa = await chamar('POST', '/contas-a-pagar/baixas', { contaId: 'banco1', pagoEm: hoje, itens: [{ parcelaId: 'cp-pago', valorPrincipal: 80 }] }, { confirmar: 'adm' })
    expect(baixa.status).toBe(201)
    const dre = await chamar('GET', `/relatorios/dre?regime=caixa&inicio=${hoje}&fim=${hoje}`)
    expect(dre.status).toBe(200)
    expect(dre.json).toMatchObject({ receitas: 50, despesas: 80, resultado: -30 })
  })
})

describe('auditoria e crédito do cliente', () => {
  it('quem não tem a tela Auditoria não lê o registro; o administrador lê', async () => {
    expect((await chamar('GET', '/auditoria', undefined, { token: 'tk-vend' })).status).toBe(403)
    expect((await chamar('GET', '/auditoria')).status).toBe(200)
  })

  it('a conta que recebe o Pix precisa existir; vazia volta a não lançar', async () => {
    const rota = '/contas/conta-pix'
    const recusa = await chamar('PUT', rota, { contaId: 'nao-existe' })
    expect(recusa.status).toBe(400)
    expect(String(recusa.json.mensagem)).toMatch(/não existe mais/)
    const grava = await chamar('PUT', rota, { contaId: 'banco1' })
    expect(grava.status).toBe(200)
    expect((await chamar('GET', rota)).json).toMatchObject({ contaPixId: 'banco1', conta: { id: 'banco1', nome: 'Banco teste' } })
    // Gravar a parametrização de custos (tela de Vendas) não mexe na conta do Pix.
    const custos = await chamar('PUT', '/configuracoes/parametrizacao-custos', { regimeTributario: 'lucro_presumido', contaPixId: null })
    expect(custos.status).toBe(200)
    expect((await chamar('GET', rota)).json.contaPixId).toBe('banco1')
    const limpa = await chamar('PUT', rota, { contaId: null })
    expect(limpa.json.contaPixId).toBeNull()
  })

  it('o crédito do cliente é consultado por quem tem a tela Orçamentos', async () => {
    expect((await chamar('GET', '/credito-cliente?documento=12345678909', undefined, { token: 'tk-vend' })).status).toBe(200)
  })
})
