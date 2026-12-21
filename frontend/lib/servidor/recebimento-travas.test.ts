// @vitest-environment node
/**
 * Travas do recebimento que evitam cobrança em dobro e retrabalho, num banco de teste em pasta
 * temporária: Pix já pago x pagamento dividido, quem pode gerar e cancelar Pix, orçamento vencido
 * e os avisos da lista "A receber" do caixa.
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { NextRequest } from 'next/server'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

type Tratar = (req: NextRequest, contexto: { params: Promise<{ rota: string[] }> }) => Promise<Response>

const pastaOriginal = process.cwd()
let pasta = ''
let tratarGet: Tratar
let tratarPost: Tratar

const agora = new Date().toISOString()
const hoje = agora.slice(0, 10)
const emUmaHora = new Date(Date.now() + 3_600_000).toISOString()
const VENDAS = ['vendas:view', 'vendas:create', 'vendas:edit', 'vendas:approve']
const orcamento = (id: string, numero: number, extra: Record<string, unknown> = {}) => ({
  id,
  numero,
  data: hoje,
  status: 'em_aberto',
  clienteNome: 'Cliente de teste',
  cnpj: '11.222.333/0001-81',
  vendedorId: 'vend',
  condicaoPagamento: 'pix',
  prazoEntrega: 'a_retirar',
  total: 100,
  itens: [{ id: 'it1', descricao: 'Item de teste', quantidade: 1, precoUnitario: 100 }],
  ...extra,
})
const cobranca = (id: string, orcamentoId: string, valor: number, extra: Record<string, unknown> = {}) => ({
  id,
  txid: `tx-${id}`,
  orcamentoId,
  orcamentoNumero: orcamentoId,
  clienteNome: 'Cliente de teste',
  valor,
  copiaECola: '000201-copia-e-cola',
  situacao: 'paga',
  parametroId: 'pb1',
  banco: 'inter',
  criadoEm: agora,
  criadoPor: 'Pessoa vend',
  criadoPorId: 'vend',
  origem: 'vendedor',
  expiraEm: emUmaHora,
  pagoEm: agora,
  usadaEm: null,
  ...extra,
})
const pessoa = (id: string, cargoId: string) => ({ id, nome: `Pessoa ${id}`, cargoId, ativo: true, acesso: { habilitado: true } })
const cargo = (id: string, paginas: string[], bloqueios: string[] = []) => ({ id, nome: id, acesso: { administrador: false, paginas, permissoes: VENDAS, bloqueios } })

function bancoDeTeste() {
  return {
    usuarios: [],
    papeis: [],
    versaoReceberVendedor: 1,
    empresas: [{ id: 'e1', name: 'Empresa teste', active: true }],
    cargos: [
      cargo('cg-vend', ['orcamentos']),
      cargo('cg-caixa', ['receber-pagamento']),
      cargo('cg-sem', ['orcamentos'], ['orcamentos/receber']),
      cargo('cg-estoque', ['produtos']),
    ],
    funcionarios: [pessoa('vend', 'cg-vend'), pessoa('vend2', 'cg-vend'), pessoa('caixa', 'cg-caixa'), pessoa('sem', 'cg-sem'), pessoa('estoque', 'cg-estoque')],
    sessoes: Object.fromEntries(['vend', 'vend2', 'caixa', 'sem', 'estoque'].map((p) => [`tk-${p}`, { pessoaId: p, criadaEm: agora }])),
    parametrosVendas: { regrasPagamento: { travarFormaMaisCara: false, travarCreditoDeFormaMaisCara: false } },
    orcamentos: [
      orcamento('o1', 1),
      orcamento('o2', 2),
      orcamento('o3', 3, { validade: '2020-01-01' }),
      orcamento('o4', 4, { validade: '2020-01-01' }),
      // Última peça: o5 já está com Pix na mão do cliente; o6 quer a mesma peça.
      orcamento('o5', 5, { itens: [{ produtoId: 'pe', codigo: '900', descricao: 'Peça única', quantidade: 1 }] }),
      orcamento('o6', 6, { itens: [{ produtoId: 'pe', codigo: '900', descricao: 'Peça única', quantidade: 1 }] }),
      // Rascunhos: o7 sem itens e sem valor; o8 com item de quantidade zero (total zerado).
      orcamento('o7', 7, { clienteNome: '', total: 0, itens: [] }),
      orcamento('o8', 8, { total: 0, itens: [{ id: 'it1', descricao: 'Item de teste', quantidade: 0, precoUnitario: 100 }] }),
    ],
    produtos: [{ id: 'pe', sku: '900', nomeVenda: 'Peça única', estoque: 1 }],
    pedidosVenda: [],
    pixCobrancas: [cobranca('px-pago', 'o1', 100), cobranca('px-aberto', 'o2', 100, { situacao: 'ativa', pagoEm: null }), cobranca('px-peca', 'o5', 100, { situacao: 'ativa', pagoEm: null })],
  }
}

async function chamar(quem: string, metodo: 'GET' | 'POST', caminho: string, corpo?: unknown) {
  const req = new NextRequest(`http://localhost/api${caminho}`, {
    method: metodo,
    headers: { authorization: `Bearer tk-${quem}`, 'content-type': 'application/json' },
    body: corpo === undefined ? undefined : JSON.stringify(corpo),
  })
  const tratar = metodo === 'GET' ? tratarGet : tratarPost
  const resposta = await tratar(req, { params: Promise.resolve({ rota: caminho.split('?')[0].split('/').filter(Boolean) }) })
  const json = (await resposta.json().catch(() => null)) as Record<string, unknown> | null
  return { status: resposta.status, json: json ?? {}, mensagem: String(json?.mensagem ?? '') }
}

const noBanco = (colecao: string) => JSON.parse(readFileSync(path.join(pasta, 'dados', 'db.json'), 'utf8'))[colecao] as Record<string, unknown>[]

beforeAll(async () => {
  pasta = mkdtempSync(path.join(tmpdir(), 'erp-recebimento-travas-'))
  mkdirSync(path.join(pasta, 'dados'))
  writeFileSync(path.join(pasta, 'dados', 'db.json'), JSON.stringify(bancoDeTeste()))
  process.chdir(pasta)
  const rota = await import('@/app/api/[...rota]/route')
  tratarGet = rota.GET as unknown as Tratar
  tratarPost = rota.POST as unknown as Tratar
}, 120_000)

afterAll(() => {
  process.chdir(pastaOriginal)
  rmSync(pasta, { recursive: true, force: true })
})

describe('travas do recebimento', () => {
  it('Pix já pago: nem em uma forma nem dividido o caixa recebe sem usar esse Pix', async () => {
    const umaForma = await chamar('caixa', 'POST', '/receber-pagamento/orcamentos/o1', { formaPagamento: 'cartao_debito', origem: 'caixa' })
    expect(umaForma.status).toBe(409)
    expect(umaForma.mensagem).toMatch(/já pagou o Pix/)
    const dividido = await chamar('caixa', 'POST', '/receber-pagamento/orcamentos/o1', {
      origem: 'caixa',
      pagamentos: [
        { forma: 'pix', valor: 50 },
        { forma: 'cartao_debito', valor: 50 },
      ],
    })
    expect(dividido.status).toBe(409)
    expect(dividido.mensagem).toMatch(/já pagou o Pix/)
    expect(noBanco('orcamentos').find((o) => o.id === 'o1')!.status).toBe('em_aberto')
    expect(noBanco('pixCobrancas').find((c) => c.id === 'px-pago')!.usadaEm).toBeNull()
  })

  it('gerar Pix: só o caixa ou o vendedor com a liberação de receber no orçamento', async () => {
    const semLiberacao = await chamar('sem', 'POST', '/receber-pagamento/pix', { orcamentoId: 'o2', origem: 'vendedor' })
    expect(semLiberacao.status).toBe(403)
    const semTela = await chamar('estoque', 'POST', '/receber-pagamento/pix', { orcamentoId: 'o2' })
    expect(semTela.status).toBe(403)
    // O vendedor liberado passa da trava (para aqui porque o teste não tem banco de Pix ligado).
    const liberado = await chamar('vend', 'POST', '/receber-pagamento/pix', { orcamentoId: 'o2', origem: 'vendedor' })
    expect(liberado.status).not.toBe(403)
  })

  it('cancelar Pix: o vendedor só cancela o que ele gerou; quem não recebe não cancela', async () => {
    const outroVendedor = await chamar('vend2', 'POST', '/receber-pagamento/pix/px-aberto/cancelar', {})
    expect(outroVendedor.status).toBe(403)
    const semTela = await chamar('estoque', 'POST', '/receber-pagamento/pix/px-aberto/cancelar', {})
    expect(semTela.status).toBe(403)
    expect(noBanco('pixCobrancas').find((c) => c.id === 'px-aberto')!.situacao).toBe('ativa')
    // Quem gerou e o caixa passam da trava (o cancelamento em si depende do banco, fora deste teste).
    const dono = await chamar('vend', 'POST', '/receber-pagamento/pix/px-aberto/cancelar', {})
    expect(dono.status).not.toBe(403)
    const caixa = await chamar('caixa', 'POST', '/receber-pagamento/pix/px-aberto/cancelar', {})
    expect(caixa.status).not.toBe(403)
  })

  it('orçamento vencido não é recebido nem ganha Pix novo', async () => {
    const receber = await chamar('caixa', 'POST', '/receber-pagamento/orcamentos/o3', { formaPagamento: 'pix', origem: 'caixa' })
    expect(receber.status).toBe(409)
    expect(receber.mensagem).toMatch(/venceu em 01\/01\/2020/)
    const pix = await chamar('vend', 'POST', '/receber-pagamento/pix', { orcamentoId: 'o4', origem: 'vendedor' })
    expect(pix.status).toBe(409)
    expect(pix.mensagem).toMatch(/venceu/)
    expect(noBanco('orcamentos').find((o) => o.id === 'o3')!.status).toBe('em_aberto')
  })

  it('orçamento alterado depois de abrir o recebimento: o valor mostrado na tela não bate e nada é recebido', async () => {
    const r = await chamar('caixa', 'POST', '/receber-pagamento/orcamentos/o2', { formaPagamento: 'pix', origem: 'caixa', totalEsperado: 90 })
    expect(r.status).toBe(409)
    expect(r.mensagem).toMatch(/foi alterado depois que o recebimento foi aberto \(era R\$ 90,00, agora R\$ 100,00\)/)
    expect(noBanco('orcamentos').find((o) => o.id === 'o2')!.status).toBe('em_aberto')
  })

  it('última peça reservada pelo Pix de outro orçamento: o segundo não gera Pix nem link, não recebe, e a tela é avisada', async () => {
    const pix = await chamar('vend', 'POST', '/receber-pagamento/pix', { orcamentoId: 'o6', origem: 'vendedor' })
    expect(pix.status).toBe(409)
    expect(pix.mensagem).toMatch(/Sem estoque disponível para cobrar agora.*Peça única: precisa de 1, há 0/)
    const receber = await chamar('caixa', 'POST', '/receber-pagamento/orcamentos/o6', { formaPagamento: 'pix', origem: 'caixa' })
    expect(receber.status).toBe(409)
    expect(receber.mensagem).toMatch(/Sem estoque disponível/)
    expect(noBanco('orcamentos').find((o) => o.id === 'o6')!.status).toBe('em_aberto')
    const noCaixa = await chamar('caixa', 'GET', '/receber-pagamento/orcamentos/o6')
    expect((noCaixa.json.orcamento as { semEstoque: string[] }).semEstoque).toHaveLength(1)
    // Quem está com o Pix continua podendo: a reserva dele não conta contra ele.
    const dono = await chamar('caixa', 'GET', '/receber-pagamento/orcamentos/o5')
    expect((dono.json.orcamento as { semEstoque: string[] }).semEstoque).toEqual([])
    const aviso = await chamar('vend', 'GET', '/orcamentos/o6/estoque')
    expect(aviso.json.faltas).toHaveLength(1)
    expect((await chamar('vend', 'GET', '/orcamentos/o5/estoque')).json.faltas).toEqual([])
  })

  it('a lista do caixa avisa o Pix que já está com o cliente e o orçamento vencido', async () => {
    const r = await chamar('caixa', 'GET', '/receber-pagamento/a-receber')
    expect(r.status).toBe(200)
    const lista = r.json.orcamentos as { id: string; pixSituacao: string | null; vencido: boolean }[]
    const de = (id: string) => lista.find((o) => o.id === id)!
    expect(de('o1')).toMatchObject({ pixSituacao: 'paga', vencido: false })
    expect(de('o2')).toMatchObject({ pixSituacao: 'ativa', vencido: false })
    expect(de('o3')).toMatchObject({ pixSituacao: null, vencido: true })
  })

  it('orçamento sem itens ou zerado: não aparece no caixa, não recebe e não fecha pedido', async () => {
    const lista = (await chamar('caixa', 'GET', '/receber-pagamento/a-receber')).json.orcamentos as { id: string }[]
    expect(lista.map((o) => o.id)).not.toContain('o7')
    expect(lista.map((o) => o.id)).not.toContain('o8')
    const semItens = await chamar('caixa', 'POST', '/receber-pagamento/orcamentos/o7', { formaPagamento: 'pix', origem: 'caixa' })
    expect(semItens.status).toBe(409)
    expect(semItens.mensagem).toMatch(/orçamento nº 7 não tem itens/)
    const zerado = await chamar('caixa', 'POST', '/receber-pagamento/orcamentos/o8', { formaPagamento: 'dinheiro', origem: 'caixa' })
    expect(zerado.status).toBe(409)
    expect(zerado.mensagem).toMatch(/orçamento nº 8 está com o total zerado/)
    const fechar = await chamar('vend', 'POST', '/orcamentos/o7/finalizar', {})
    expect(fechar.status).toBe(409)
    expect(fechar.mensagem).toMatch(/não tem itens/)
    for (const id of ['o7', 'o8']) expect(noBanco('orcamentos').find((o) => o.id === id)!.status).toBe('em_aberto')
    expect(noBanco('pedidosVenda')).toHaveLength(0)
  })
})
