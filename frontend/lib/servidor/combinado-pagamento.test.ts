// @vitest-environment node
/**
 * Combinado do pagamento, do popup do vendedor até o caixa: o que é gravado ao fechar o pedido, o
 * que é recusado e o que o caixa recebe. Banco de teste em pasta temporária.
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { NextRequest } from 'next/server'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

type Registro = Record<string, any>
type Tratar = (req: NextRequest, contexto: { params: Promise<{ rota: string[] }> }) => Promise<Response>

const pastaOriginal = process.cwd()
let pasta = ''
let tratar: Record<string, Tratar>
const agora = new Date().toISOString()
const hoje = agora.slice(0, 10)
const DOC = '11222333000181'
const VENDAS = ['vendas:view', 'vendas:create', 'vendas:edit', 'vendas:approve']

const condicao = (id: string, nome: string, formas: string[], custoPercentual: number, extra: Registro = {}) => ({
  id, nome, formas, custoPercentual, custoParcelas: [], acrescimoParcelas: [], ajustePercentual: 0, parcelasMax: null, prazos: [], ativa: true, ...extra,
})
const orcamento = (numero: number, extra: Registro = {}) => ({
  id: `o${numero}`,
  numero,
  data: hoje,
  status: 'em_aberto',
  clienteNome: 'Cliente de teste',
  cnpj: '11.222.333/0001-81',
  vendedorId: 'vend',
  condicaoPagamentoId: 'cred',
  condicaoPagamentoNome: 'Crédito 3x',
  condicaoPagamento: 'cartao_credito',
  formasPagamento: ['cartao_credito'],
  parcelasCredito: 3,
  parcelasEscolhidas: 2,
  prazoEntrega: 'a_retirar',
  total: 100,
  itens: [{ id: 'it1', descricao: 'Item de teste', quantidade: 1, precoUnitario: 100 }],
  ...extra,
})

function bancoDeTeste() {
  const cargo = (id: string, paginas: string[], bloqueios: string[] = []) => ({ id, nome: id, acesso: { administrador: false, paginas, permissoes: VENDAS, bloqueios } })
  const pessoa = (id: string, cargoId: string) => ({ id, nome: `Pessoa ${id}`, cargoId, ativo: true, acesso: { habilitado: true } })
  return {
    usuarios: [], papeis: [], versaoReceberVendedor: 1,
    empresas: [{ id: 'e1', name: 'Empresa teste', active: true }],
    cargos: [cargo('cg-vend', ['orcamentos']), cargo('cg-semcred', ['orcamentos'], ['orcamentos/campo:credito']), cargo('cg-caixa', ['receber-pagamento'])],
    funcionarios: [pessoa('vend', 'cg-vend'), pessoa('semcred', 'cg-semcred'), pessoa('caixa', 'cg-caixa')],
    sessoes: Object.fromEntries(['vend', 'semcred', 'caixa'].map((p) => [`tk-${p}`, { pessoaId: p, criadaEm: agora }])),
    condicoesPagamento: [
      condicao('cred', 'Crédito 3x', ['cartao_credito'], 0, { parcelasMax: 3, custoParcelas: [3, 4, 5], acrescimoParcelas: [0, 0, 0] }),
      condicao('pix', 'Pix', ['pix'], 0.5),
      condicao('din', 'Dinheiro', ['dinheiro'], 0),
    ],
    orcamentos: [1, 2, 3, 4, 5].map((n) => orcamento(n)).concat([orcamento(6, { vendedorId: 'semcred' }), orcamento(7, { vendedorId: 'semcred', creditoUsado: 20 })]),
    contasAPagar: [{ id: 'cr1', tipo: 'credito', status: 'aberto', saldoDevedor: 30, valorTotal: 30, pessoa: { documento: DOC }, createdAt: agora, baixas: [] }],
    contasAReceber: [], pedidosVenda: [], produtos: [], clientes: [], turnosCaixa: [],
    parametrosVendas: { permitirClienteSemCadastro: true },
  }
}

async function chamar(quem: string, metodo: string, rota: string, corpo?: unknown) {
  const req = new NextRequest(`http://localhost/api${rota}`, {
    method: metodo,
    headers: { authorization: `Bearer tk-${quem}`, 'content-type': 'application/json' },
    body: corpo === undefined ? undefined : JSON.stringify(corpo),
  })
  const r = await tratar[metodo](req, { params: Promise.resolve({ rota: rota.split('/').filter(Boolean) }) })
  const json = (await r.json().catch(() => ({}))) as Registro
  return { status: r.status, json, mensagem: String(json.mensagem ?? '') }
}
const doBanco = (id: string): Registro => JSON.parse(readFileSync(path.join(pasta, 'dados', 'db.json'), 'utf8')).orcamentos.find((o: Registro) => o.id === id)
const fechar = (quem: string, id: string, partes: Registro[], recado = '') => chamar(quem, 'POST', `/orcamentos/${id}/finalizar`, { combinado: { partes, recado } })
const noCaixa = async (id: string) => (await chamar('caixa', 'GET', `/receber-pagamento/orcamentos/${id}`)).json.orcamento as Registro

beforeAll(async () => {
  pasta = mkdtempSync(path.join(tmpdir(), 'erp-combinado-'))
  mkdirSync(path.join(pasta, 'dados'))
  writeFileSync(path.join(pasta, 'dados', 'db.json'), JSON.stringify(bancoDeTeste()))
  process.chdir(pasta)
  tratar = (await import('@/app/api/[...rota]/route')) as unknown as Record<string, Tratar>
}, 120_000)

afterAll(() => {
  process.chdir(pastaOriginal)
  rmSync(pasta, { recursive: true, force: true })
})

describe('combinado do pagamento ao fechar o pedido', () => {
  it('recusa o que o caixa não poderia receber, e o orçamento continua em aberto', async () => {
    const recusas: [Registro[], RegExp][] = [
      [[], /Marque como o cliente vai pagar/],
      [[{ forma: 'pix', valor: 60 }], /Faltam R\$\s40,00/],
      [[{ forma: 'pix', valor: 60 }, { forma: 'dinheiro', valor: 60 }], /passam R\$\s20,00/],
      [[{ forma: 'cartao_credito', valor: 100, numeroParcelas: 3 }], /custa mais/],
      [[{ forma: 'cartao_credito', valor: 100, numeroParcelas: 4 }], /até 3x/],
      [[{ forma: 'boleto', valor: 100 }], /Boleto só/],
      [[{ forma: 'credito_cliente', valor: 40 }, { forma: 'pix', valor: 60 }], /tem R\$\s30,00 de crédito/],
      [[{ forma: 'pix', valor: 50 }, { forma: 'pix', valor: 50 }], /repetido/],
      [[{ forma: 'dinheiro', valor: 100, trocoPara: 50 }], /Troco para/],
      [[{ forma: 'cheque', valor: 100 }], /inválida/],
    ]
    for (const [partes, texto] of recusas) {
      const r = await fechar('vend', 'o1', partes)
      expect(r.status, JSON.stringify(partes)).toBe(409)
      expect(r.mensagem).toMatch(texto)
    }
    expect(doBanco('o1')).toMatchObject({ status: 'em_aberto' })
    expect(doBanco('o1')).not.toHaveProperty('combinadoPagamento')
  })

  it('várias formas chegam ao caixa com valores, parcelas, troco e recado', async () => {
    const r = await fechar('vend', 'o1', [{ forma: 'cartao_credito', valor: 50, numeroParcelas: 2 }, { forma: 'dinheiro', valor: 20, trocoPara: 50 }, { forma: 'credito_cliente', valor: 30 }], '  volta às 15h  ')
    expect(r.mensagem).toBe('')
    expect(r.status).toBe(200)
    const orc = await noCaixa('o1')
    expect(orc.combinadoPagamento).toEqual({
      total: 100,
      recado: 'volta às 15h',
      partes: [
        { forma: 'cartao_credito', valor: 50, numeroParcelas: 2, trocoPara: null },
        { forma: 'dinheiro', valor: 20, numeroParcelas: null, trocoPara: 50 },
        { forma: 'credito_cliente', valor: 30, numeroParcelas: null, trocoPara: null },
      ],
    })
    expect(orc.creditoUsado).toBe(30)
  })

  it('o caixa pode receber diferente do combinado', async () => {
    expect((await fechar('vend', 'o2', [{ forma: 'cartao_credito', valor: 100, numeroParcelas: 1 }])).status).toBe(200)
    const r = await chamar('caixa', 'POST', '/receber-pagamento/orcamentos/o2', { formaPagamento: 'pix', origem: 'caixa', totalEsperado: 100 })
    expect(r.mensagem).toBe('')
    expect(r.status).toBeLessThan(300)
  })

  it('pedido que voltou a orçamento não leva o combinado antigo ao caixa', async () => {
    await fechar('vend', 'o3', [{ forma: 'pix', valor: 100 }])
    expect((await noCaixa('o3')).combinadoPagamento).toBeTruthy()
    expect((await chamar('vend', 'POST', '/orcamentos/o3/cancelar-recebimento', {})).status).toBe(200)
    expect((await noCaixa('o3')).combinadoPagamento).toBeNull()
  })

  it('sem o campo, o pedido fecha como antes; e gravar o orçamento não aceita o combinado pelo corpo', async () => {
    await chamar('vend', 'PATCH', '/orcamentos/o4', { combinadoPagamento: { total: 100, partes: [{ forma: 'boleto', valor: 100 }] } })
    expect(doBanco('o4')).not.toHaveProperty('combinadoPagamento')
    expect((await chamar('vend', 'POST', '/orcamentos/o4/finalizar', {})).status).toBe(200)
    expect((await noCaixa('o4')).combinadoPagamento).toBeNull()
  })

  it('sem a liberação de usar crédito, só vale o crédito já marcado no orçamento', async () => {
    const com = (valor: number) => [{ forma: 'credito_cliente', valor }, { forma: 'pix', valor: 100 - valor }]
    expect((await fechar('semcred', 'o6', com(10))).mensagem).toMatch(/não tem crédito para usar/)
    expect((await fechar('semcred', 'o7', com(25))).mensagem).toMatch(/passa disso/)
    expect((await fechar('semcred', 'o7', com(20))).status).toBe(200)
  })
})
