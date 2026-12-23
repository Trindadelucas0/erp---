// @vitest-environment node
/**
 * Correções da revisão do módulo de vendas (orçamento → fechar pedido → recebimento), num banco
 * de teste em pasta temporária: quem pode receber e cobrar, crédito do cliente, liberação de
 * desconto, prazo de retirada, validade, condição desativada e cobranças em aberto.
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { NextRequest } from 'next/server'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { liberacaoCobre, valorDoDesconto } from '@/lib/descontos'

type Reg = Record<string, unknown>
type Tratar = (req: NextRequest, contexto: { params: Promise<{ rota: string[] }> }) => Promise<Response>

const pastaOriginal = process.cwd()
let pasta = ''
let rotas: Record<string, Tratar>

const agora = new Date().toISOString()
const d = new Date()
const hoje = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
const emUmaHora = new Date(Date.now() + 3_600_000).toISOString()
const VENDAS = ['vendas:view', 'vendas:create', 'vendas:edit', 'vendas:approve']
const CNPJ = '11.222.333/0001-81'
const linha = (precoUnitario: number, extra: Reg = {}) => ({ id: 'l-a', produtoId: 'a', codigo: 'a', descricao: 'Produto a', quantidade: 1, precoUnitario, ...extra })
const orcamento = (id: string, extra: Reg = {}) => ({
  id,
  numero: id.slice(1),
  data: hoje,
  validade: '2099-12-31',
  status: 'em_aberto',
  clienteNome: 'Cliente de teste',
  cnpj: CNPJ,
  vendedorId: 'vend',
  condicaoPagamento: 'pix',
  prazoEntrega: 'a_retirar',
  total: 100,
  itens: [linha(100)],
  ...extra,
})
const comDesconto = (id: string, quantidade: number, liberado: Reg) =>
  orcamento(id, { total: 70 * quantidade, itens: [linha(100, { quantidade, percentualDesconto: 30 })], descontoLiberado: { pessoaId: 'ger', nome: 'Gerente', percentual: 30, em: agora, ...liberado } })
const pix = (orcamentoId: string, situacao: string) => ({ id: `px-${orcamentoId}`, txid: `tx-${orcamentoId}`, orcamentoId, valor: 100, situacao, criadoEm: agora, expiraEm: emUmaHora, usadaEm: null })
const pessoa = (id: string, cargoId: string) => ({ id, nome: `Pessoa ${id}`, cargoId, ativo: true, acesso: { habilitado: true } })
const cargo = (id: string, nome: string, paginas: string[], extra: Reg = {}) => ({ id, nome, acesso: { administrador: false, paginas, permissoes: VENDAS, bloqueios: [] }, ...extra })

function bancoDeTeste() {
  return {
    usuarios: [],
    papeis: [],
    versaoReceberVendedor: 1,
    empresas: [{ id: 'e1', name: 'Empresa teste', active: true }],
    cargos: [
      cargo('cg-vend', 'Consultor', ['orcamentos'], { descontoMaximo: 5, escopo: { orcamentos: 'todos' } }),
      cargo('cg-meus', 'Vendedor', ['orcamentos'], { escopo: { orcamentos: 'meus' } }),
      cargo('cg-caixa', 'Caixa', ['receber-pagamento']),
    ],
    funcionarios: [pessoa('vend', 'cg-vend'), pessoa('dono', 'cg-meus'), pessoa('outro', 'cg-meus'), pessoa('caixa', 'cg-caixa')],
    sessoes: Object.fromEntries(['vend', 'dono', 'outro', 'caixa'].map((p) => [`tk-${p}`, { pessoaId: p, criadaEm: agora }])),
    parametrosVendas: { regrasPagamento: { travarFormaMaisCara: false, travarCreditoDeFormaMaisCara: false }, diasRetirada: 3 },
    clientes: [{ id: 'c1', nome: 'Cliente de teste', tipo: 'PJ', cnpj: CNPJ, statusAprovacao: 'ativo', ativo: true }],
    produtos: [{ id: 'a', sku: 'a', nomeVenda: 'Produto a', precoVenda: 100, estoque: 100, ativo: true }],
    condicoesPagamento: [{ id: 'cp-off', nome: 'Condição antiga', ativa: false, formas: ['pix'], ajustePercentual: 0, custoPercentual: 0 }],
    orcamentos: [
      orcamento('o1', { vendedorId: 'dono' }),
      orcamento('o2'),
      orcamento('o3', { creditoUsado: 50 }),
      // Liberação de 30% e R$ 30,00 para este cliente.
      comDesconto('o4', 1, { valor: 30, cliente: '11222333000181' }),
      comDesconto('o5', 2, { valor: 30, cliente: '11222333000181' }),
      comDesconto('o6', 1, {}),
      orcamento('o7', { status: 'convertido', pedidoVenda: { id: 'pv7', numero: '7' } }),
      orcamento('o8'),
      orcamento('o9', { condicaoPagamentoId: 'cp-off', condicaoPagamentoNome: 'Condição antiga', formasPagamento: ['pix'] }),
      // Liberação antiga (sem valor) e o cliente já pagou o Pix: a venda não pode ficar sem concluir.
      comDesconto('o11', 1, {}),
      orcamento('o10', { voltouDoRecebimento: { em: agora, pedidoNumero: '9', motivo: 'o recebimento do pedido nº 9 foi cancelado por Pessoa vend e o pedido voltou a orçamento.' } }),
    ],
    pixCobrancas: [pix('o8', 'ativa'), { ...pix('o11', 'paga'), valor: 70, criadoPorId: 'vend' }],
    pedidosVenda: [
      // Fechado há dias e ainda não pago: o prazo de retirada gravado no fechamento já passou.
      { id: 'pv7', numero: '7', data: '2020-01-02', status: 'aguardando_pagamento', orcamentoId: 'o7', orcamentoNumero: '7', vendedorId: 'vend', clienteNome: 'Cliente de teste', clienteDocumento: '11222333000181', condicaoPagamento: 'pix', prazoEntrega: 'a_retirar', retirarAte: '2020-01-05', total: 100, itens: [linha(100)], createdAt: agora },
    ],
  }
}

async function chamar(quem: string, metodo: 'GET' | 'POST' | 'PATCH', caminho: string, corpo?: unknown) {
  const req = new NextRequest(`http://localhost/api${caminho}`, {
    method: metodo,
    headers: { authorization: `Bearer tk-${quem}`, 'content-type': 'application/json' },
    body: corpo === undefined ? undefined : JSON.stringify(corpo),
  })
  const r = await rotas[metodo](req, { params: Promise.resolve({ rota: caminho.split('?')[0].split('/').filter(Boolean) }) })
  const json = ((await r.json().catch(() => null)) ?? {}) as Reg
  return { status: r.status, json, mensagem: String(json.mensagem ?? '') }
}
const noBanco = (colecao: string, id: string) => (JSON.parse(readFileSync(path.join(pasta, 'dados', 'db.json'), 'utf8'))[colecao] as Reg[]).find((x) => x.id === id)!
const receber = (quem: string, id: string, corpo: Reg) => chamar(quem, 'POST', `/receber-pagamento/orcamentos/${id}`, corpo)

beforeAll(async () => {
  pasta = mkdtempSync(path.join(tmpdir(), 'erp-revisao-vendas-'))
  mkdirSync(path.join(pasta, 'dados'))
  writeFileSync(path.join(pasta, 'dados', 'db.json'), JSON.stringify(bancoDeTeste()))
  process.chdir(pasta)
  rotas = (await import('@/app/api/[...rota]/route')) as unknown as Record<string, Tratar>
}, 120_000)

afterAll(() => {
  process.chdir(pastaOriginal)
  rmSync(pasta, { recursive: true, force: true })
})

describe('vendedor que só vê os próprios orçamentos', () => {
  it('não recebe nem gera Pix do orçamento de outro vendedor', async () => {
    const recebeu = await receber('outro', 'o1', { formaPagamento: 'pix', origem: 'vendedor' })
    expect(recebeu.status).toBe(404)
    expect(recebeu.mensagem).toMatch(/de outro vendedor/)
    const gerou = await chamar('outro', 'POST', '/receber-pagamento/pix', { orcamentoId: 'o1', origem: 'vendedor' })
    expect(gerou.status).toBe(404)
    expect(noBanco('orcamentos', 'o1').status).toBe('em_aberto')
  })
})

describe('crédito do cliente', () => {
  it('como forma única, sem as partes, não quita a venda', async () => {
    const r = await receber('caixa', 'o2', { formaPagamento: 'credito_cliente', origem: 'caixa' })
    expect(r.status).toBe(400)
    expect(r.mensagem).toMatch(/Crédito do cliente/)
    expect(noBanco('orcamentos', 'o2').status).toBe('em_aberto')
  })

  it('orçamento com crédito marcado: o vendedor não gera Pix', async () => {
    const r = await chamar('vend', 'POST', '/receber-pagamento/pix', { orcamentoId: 'o3', origem: 'vendedor' })
    expect(r.status).toBe(409)
    expect(r.mensagem).toMatch(/crédito do cliente/)
  })
})

describe('liberação de desconto', () => {
  it('vale só até o percentual, o valor e o cliente liberados', () => {
    const liberado = { pessoaId: 'g', nome: 'G', percentual: 30, em: agora, valor: 30, cliente: 'x' }
    const itens = (quantidade: number) => ({ itens: [{ quantidade, precoUnitario: 100, percentualDesconto: 30 }] })
    expect(valorDoDesconto(itens(2))).toBe(60)
    expect(liberacaoCobre(liberado, itens(1), 'x')).toBe(true)
    expect(liberacaoCobre(liberado, itens(2), 'x')).toBe(false)
    expect(liberacaoCobre(liberado, itens(1), 'y')).toBe(false)
    expect(liberacaoCobre({ ...liberado, valor: undefined }, itens(1), 'x')).toBe(false)
  })

  it('o orçamento que continua igual fecha sem nova senha', async () => {
    const r = await chamar('vend', 'POST', '/orcamentos/o4/finalizar', {})
    expect(r.mensagem).toBe('')
    expect(noBanco('orcamentos', 'o4').status).toBe('convertido')
  })

  it('o orçamento que cresceu, ou com liberação antiga, pede a senha de novo', async () => {
    for (const id of ['o5', 'o6']) {
      const r = await chamar('vend', 'POST', `/orcamentos/${id}/finalizar`, {})
      expect(r.status).toBe(403)
      expect(r.json.codigo).toBe('DESCONTO_ACIMA_DO_LIMITE')
      expect(noBanco('orcamentos', id).status).toBe('em_aberto')
    }
  })
})

describe('cliente que já pagou o Pix', () => {
  it('a liberação antiga de desconto não deixa o dinheiro sem venda', async () => {
    const r = await receber('caixa', 'o11', { formaPagamento: 'pix', origem: 'caixa', pixCobrancaId: 'px-o11' })
    expect(r.mensagem).toBe('')
    expect(noBanco('orcamentos', 'o11').status).toBe('convertido')
  })
})

describe('pedido "A retirar" pago dias depois de fechado', () => {
  it('o prazo de retirada conta do dia do pagamento', async () => {
    const r = await receber('caixa', 'o7', { formaPagamento: 'pix', origem: 'caixa' })
    expect(r.mensagem).toBe('')
    const pedido = noBanco('pedidosVenda', 'pv7')
    expect(pedido.status).not.toBe('aguardando_pagamento')
    expect(String(pedido.retirarAte) > hoje).toBe(true)
  })
})

describe('cobrança na mão do cliente', () => {
  it('"não fechou" pede para cancelar o Pix antes', async () => {
    const r = await chamar('vend', 'POST', '/orcamentos/o8/perder', { motivo: 'preco', detalhe: 'achou caro demais' })
    expect(r.status).toBe(400)
    expect(r.mensagem).toMatch(/Para marcar como não fechado, cancele o Pix antes/)
    expect(noBanco('orcamentos', 'o8').status).toBe('em_aberto')
  })

  it('a volta por prazo espera o Pix ou o link que ainda vale', async () => {
    const { pedidosComEsperaVencida } = await import('@/lib/servidor/espera-pagamento')
    const haTresHoras = new Date(Date.now() - 3 * 3_600_000).toISOString()
    const banco = (cobrancas: Reg[]) =>
      ({
        parametrosVendas: { horasEsperaPagamento: 1 },
        pedidosVenda: [{ id: 'p', numero: '1', orcamentoId: 'o', status: 'aguardando_pagamento', createdAt: haTresHoras }],
        contasAReceber: [],
        linksCartao: [],
        pixCobrancas: cobrancas,
      }) as never
    expect(pedidosComEsperaVencida(banco([]), new Date())).toHaveLength(1)
    expect(pedidosComEsperaVencida(banco([pix('o', 'ativa')]), new Date())).toHaveLength(0)
    expect(pedidosComEsperaVencida(banco([pix('o', 'paga')]), new Date())).toHaveLength(0)
    // Pix vencido não segura mais o pedido.
    expect(pedidosComEsperaVencida(banco([{ ...pix('o', 'ativa'), expiraEm: haTresHoras }]), new Date())).toHaveLength(1)
  })
})

describe('fechar pedido', () => {
  it('condição de pagamento desativada: pede para escolher outra', async () => {
    const r = await chamar('vend', 'POST', '/orcamentos/o9/finalizar', {})
    expect(r.status).toBe(409)
    expect(r.mensagem).toMatch(/Condição antiga.*foi desativada/)
  })
})

describe('caixa', () => {
  it('orçamento que voltou por cancelamento: a mensagem diz o motivo de verdade', async () => {
    const r = await receber('caixa', 'o10', { formaPagamento: 'pix', origem: 'caixa' })
    expect(r.status).toBe(409)
    expect(r.mensagem).toMatch(/foi cancelado por Pessoa vend/)
    expect(r.mensagem).not.toMatch(/passou do prazo/)
  })
})

describe('validade do orçamento', () => {
  it('é a padrão do sistema ao criar e não muda ao editar, venha o que vier da tela', async () => {
    const corpo = { clienteNome: 'Cliente de teste', cnpj: CNPJ, condicaoPagamento: 'pix', prazoEntrega: 'a_retirar', itens: [linha(100)], validade: '2099-01-01' }
    const criado = await chamar('vend', 'POST', '/orcamentos', corpo)
    expect(criado.mensagem).toBe('')
    const id = String(criado.json.id)
    const validade = String(noBanco('orcamentos', id).validade)
    expect(validade).not.toBe('2099-01-01')
    expect(validade > hoje).toBe(true)
    const editado = await chamar('vend', 'PATCH', `/orcamentos/${id}`, { ...corpo, observacoes: 'alterado' })
    expect(editado.mensagem).toBe('')
    expect(noBanco('orcamentos', id).validade).toBe(validade)
  })
})
