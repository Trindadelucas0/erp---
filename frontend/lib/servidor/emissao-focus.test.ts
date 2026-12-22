import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Banco, Registro } from '@/lib/servidor/banco-json'

// Banco em memória (com cópia, como o arquivo de verdade): nada toca os dados nem a internet.
const memoria = vi.hoisted(() => ({ banco: {} as Record<string, unknown> }))
vi.mock('@/lib/servidor/banco-json', async (original) => {
  const real = await original<typeof import('@/lib/servidor/banco-json')>()
  return {
    ...real,
    lerBanco: async () => structuredClone(memoria.banco),
    alterarBanco: async <T,>(alterar: (banco: Banco) => T | Promise<T>) => {
      const copia = structuredClone(memoria.banco) as Banco
      const r = await alterar(copia)
      memoria.banco = copia
      return structuredClone(r)
    },
  }
})

import { cancelarNaSefaz, consultarNota, transmitirNota } from '@/lib/servidor/emissao-focus'
import { tratarNotasFiscais } from '@/lib/servidor/notas-fiscais'
import type { NotaFiscal, SituacaoSefaz } from '@/lib/notas-fiscais'

type Chamada = { metodo: string; ref: string }
let chamadas: Chamada[] = []
let respostas: (() => { status: number; dados: unknown })[] = []

const focus = (status: number, dados: unknown) => () => ({ status, dados })
const cair = () => {
  throw new TypeError('fetch failed')
}
const AUTORIZADA = { status: 'autorizado', chave_nfe: `NFe${'5'.repeat(44)}`, status_sefaz: '100' }

function nota(sefaz?: Partial<SituacaoSefaz>): NotaFiscal {
  return {
    id: 'nota0001-x',
    numero: 7,
    serie: '1',
    tipo: 'saida',
    origem: 'manual',
    dataEmissao: '2026-12-01',
    natureza: 'venda',
    naturezaRotulo: 'Venda de mercadoria',
    cfop: '5102',
    emitente: { nome: 'Empresa Teste', documento: '11.222.333/0001-81', uf: 'DF' },
    destinatario: { nome: 'Cliente Fictício', documento: '529.982.247-25', uf: 'DF', cidade: 'Brasília', logradouro: 'Rua A', bairro: 'Centro', cep: '70000-000' },
    itens: [
      { numeroItem: 1, codigo: 'P1', descricao: 'Produto', ncm: '73181500', unidade: 'UN', quantidade: 1, valorUnitario: 100, valorTotal: 100, cfop: '5102', aliquotaIcms: 18, baseIcms: 100, valorIcms: 18, basePisCofins: 82, valorPis: 1.35, valorCofins: 6.23 },
    ],
    freteIcms: { aliquota: 0, valorIcms: 0, basePisCofins: 0, valorPis: 0, valorCofins: 0 },
    totais: { valorProdutos: 100, valorFrete: 0, valorNota: 100, baseIcms: 100, valorIcms: 18, basePisCofins: 82, valorPis: 1.35, valorCofins: 6.23 },
    informacoesComplementares: '',
    status: 'gerada',
    sefaz: sefaz ? ({ ambiente: 'homologacao', mensagem: '', atualizadaEm: '2026-12-01T10:00:00.000Z', ...sefaz } as SituacaoSefaz) : null,
  }
}

const usar = (n: NotaFiscal) => {
  memoria.banco = {
    empresas: [{ id: 'e1', name: 'Empresa Teste', cnpj: '11.222.333/0001-81', inscricaoEstadual: '0730000000109', estado: 'DF', cidade: 'Brasília', logradouro: 'Rua B', bairro: 'Centro', cep: '70000000' }],
    focusNfe: { apiToken: 'token-de-teste' },
    notasFiscais: [n],
  }
}
const gravada = () => (memoria.banco.notasFiscais as NotaFiscal[])[0]

beforeEach(() => {
  chamadas = []
  respostas = []
  vi.stubGlobal('fetch', async (url: string, opcoes: { method: string }) => {
    const u = new URL(url)
    chamadas.push({ metodo: opcoes.method, ref: u.searchParams.get('ref') ?? decodeURIComponent(u.pathname.split('/').pop() ?? '') })
    const proxima = respostas.shift()
    if (!proxima) throw new Error('chamada inesperada à Focus')
    const { status, dados } = proxima()
    return { status, text: async () => JSON.stringify(dados) }
  })
})
afterEach(() => vi.unstubAllGlobals())

describe('envio sem resposta (item 48)', () => {
  it('reenviar uma nota que ficou sem resposta consulta antes e acha a autorizada, sem emitir de novo', async () => {
    usar(nota())
    respostas = [cair]
    const primeira = await transmitirNota('nota0001-x')
    expect(primeira.ok).toBe(false)
    expect(gravada().sefaz).toMatchObject({ status: 'erro_envio', ref: 'nf1-7-nota0001-t1' })
    expect(gravada().sefaz?.mensagem).toMatch(/Consultar/)

    respostas = [focus(200, AUTORIZADA)]
    const segunda = await transmitirNota('nota0001-x')
    expect(segunda.ok).toBe(true)
    expect(gravada().sefaz?.status).toBe('autorizada')
    expect(chamadas.map((c) => c.metodo)).toEqual(['POST', 'GET'])
  })

  it('a referência fica gravada antes de sair para a Focus', async () => {
    usar(nota())
    let durante: unknown
    respostas = [
      () => {
        durante = structuredClone(gravada().sefaz)
        return { status: 201, dados: AUTORIZADA }
      },
    ]
    await transmitirNota('nota0001-x')
    expect(durante).toMatchObject({ status: 'processando', ref: 'nf1-7-nota0001-t1' })
  })

  it('se a Focus não conhece a nota, reenvia com a mesma referência', async () => {
    usar(nota({ status: 'erro_envio', ref: 'nf1-7-nota0001-t1', tentativas: 1 }))
    respostas = [focus(404, { codigo: 'nao_encontrado' }), focus(201, AUTORIZADA)]
    await transmitirNota('nota0001-x')
    expect(chamadas).toEqual([
      { metodo: 'GET', ref: 'nf1-7-nota0001-t1' },
      { metodo: 'POST', ref: 'nf1-7-nota0001-t1' },
    ])
    expect(gravada().sefaz?.status).toBe('autorizada')
  })

  it('sem confirmação da Focus, não reenvia', async () => {
    usar(nota({ status: 'erro_envio', ref: 'r1', tentativas: 1 }))
    respostas = [focus(503, {})]
    const r = await transmitirNota('nota0001-x')
    expect(r.ok).toBe(false)
    expect(chamadas).toHaveLength(1)
  })

  it('erro 500 da Focus é envio incerto; recusa 422 é certa e a próxima usa outra referência', async () => {
    usar(nota())
    respostas = [focus(500, {})]
    await transmitirNota('nota0001-x')
    expect(gravada().sefaz?.recusada).toBeUndefined()

    usar(nota())
    respostas = [focus(422, { codigo: 'erro_validacao_schema', mensagem: 'campo inválido' })]
    await transmitirNota('nota0001-x')
    expect(gravada().sefaz).toMatchObject({ status: 'erro_envio', recusada: true })
    chamadas = []
    respostas = [focus(201, AUTORIZADA)]
    await transmitirNota('nota0001-x')
    expect(chamadas).toEqual([{ metodo: 'POST', ref: 'nf1-7-nota0001-t2' }])
  })

  it('rejeição descoberta na consulta reenvia com referência nova', async () => {
    usar(nota({ status: 'erro_envio', ref: 'nf1-7-nota0001-t1', tentativas: 1 }))
    respostas = [focus(200, { status: 'erro_autorizacao', mensagem_sefaz: 'x' }), focus(201, AUTORIZADA)]
    await transmitirNota('nota0001-x')
    expect(chamadas[1]).toEqual({ metodo: 'POST', ref: 'nf1-7-nota0001-t2' })
  })

  it('consultar uma nota que a Focus não conhece não a deixa presa em processamento', async () => {
    usar(nota({ status: 'processando', ref: 'r1', tentativas: 1 }))
    respostas = [focus(404, {})]
    await consultarNota('nota0001-x')
    expect(gravada().sefaz?.status).toBe('erro_envio')
  })
})

describe('cancelar nota com envio sem resposta (item 48)', () => {
  const cancelar = () => tratarNotasFiscais('POST', ['notas-fiscais', 'nota0001-x', 'cancelar'], { motivo: 'erro no pedido do cliente' }, new URLSearchParams(), { id: 'u1', nome: 'Pessoa' } as Registro)

  it('autorizada na SEFAZ: cancela lá antes de cancelar aqui', async () => {
    usar(nota({ status: 'erro_envio', ref: 'r1', tentativas: 1 }))
    respostas = [focus(200, AUTORIZADA), focus(200, { status: 'cancelado' })]
    const r = await cancelar()
    expect(r?.status ?? 200).toBe(200)
    expect(chamadas.map((c) => c.metodo)).toEqual(['GET', 'DELETE'])
    expect(gravada()).toMatchObject({ status: 'cancelada', sefaz: { status: 'cancelada' } })
  })

  it('sem conseguir conferir na Focus, não cancela', async () => {
    usar(nota({ status: 'erro_envio', ref: 'r1', tentativas: 1 }))
    respostas = [cair]
    const r = await cancelar()
    expect(r?.status).toBe(409)
    expect(gravada().status).toBe('gerada')
  })

  it('a Focus não conhece a nota: cancela aqui, mas não logo depois do envio', async () => {
    usar(nota({ status: 'erro_envio', ref: 'r1', tentativas: 1, atualizadaEm: new Date().toISOString() }))
    respostas = [focus(404, {})]
    expect((await cancelar())?.status).toBe(409)
    usar(nota({ status: 'erro_envio', ref: 'r1', tentativas: 1 }))
    respostas = [focus(404, {})]
    await cancelar()
    expect(gravada().status).toBe('cancelada')
  })

  it('recusa certa cancela sem precisar da Focus', async () => {
    usar(nota({ status: 'erro_envio', ref: 'r1', recusada: true }))
    expect(await cancelarNaSefaz('nota0001-x', 'erro no pedido do cliente')).toEqual({ ok: true })
    expect(chamadas).toHaveLength(0)
  })
})

describe('gerar a nota do pedido', () => {
  const pedido = (extra: Record<string, unknown> = {}) => ({
    id: 'pv1',
    numero: '15',
    clienteId: 'c1',
    clienteNome: 'Cliente Fictício',
    status: 'aguardando_separacao',
    pagamento: { forma: 'pix' },
    itens: [{ id: 'i1', codigo: 'P1', produtoId: 'p1', descricao: 'Produto', unidade: 'UN', quantidade: 1, precoUnitario: 100, total: 100 }],
    ...extra,
  })
  const preparar = (p: Record<string, unknown>) => {
    usar(nota())
    Object.assign(memoria.banco, {
      notasFiscais: [],
      ncms: [{ codigo: '73181500' }],
      produtos: [{ id: 'p1', sku: 'P1', ncm: '73181500', nomeVenda: 'Produto' }],
      clientes: [{ id: 'c1', nome: 'Cliente Fictício', cpf: '529.982.247-25', estado: 'DF', cidade: 'Brasília', logradouro: 'Rua A', bairro: 'Centro', cep: '70000-000' }],
      pedidosVenda: [p],
    })
  }
  const gerar = (podeTransmitir?: boolean) => tratarNotasFiscais('POST', ['notas-fiscais', 'de-pedido'], { pedidoId: 'pv1' }, new URLSearchParams(), { id: 'u1', nome: 'Pessoa' } as Registro, podeTransmitir)

  it('recusa pedido cancelado ou não pago (item 50)', async () => {
    preparar(pedido({ status: 'cancelado' }))
    let r = await gerar()
    expect([r?.status, (r?.corpo as { mensagem: string }).mensagem]).toEqual([409, expect.stringMatching(/está cancelado/)])
    preparar(pedido({ status: 'aguardando_pagamento', pagamento: undefined }))
    r = await gerar()
    expect([r?.status, (r?.corpo as { mensagem: string }).mensagem]).toEqual([409, expect.stringMatching(/ainda não foi pago/)])
    expect(memoria.banco.notasFiscais).toEqual([])
  })

  it('pedido pago: gera e transmite', async () => {
    preparar(pedido())
    respostas = [focus(201, AUTORIZADA)]
    const r = await gerar()
    expect(r?.status).toBe(201)
    expect(gravada().sefaz?.status).toBe('autorizada')
  })

  it('quem gera sem poder transmitir não envia a nota, nem deixa na fila de envio (item 51)', async () => {
    preparar(pedido())
    const r = await gerar(false)
    expect(r?.status).toBe(201)
    expect((r?.corpo as { transmissao: { mensagem: string } }).transmissao.mensagem).toMatch(/não transmite/)
    expect(gravada().sefaz).toBeNull()
    expect(chamadas).toHaveLength(0)
  })
})

describe('nota de devolução ao fornecedor (item 53)', () => {
  it('fornecedor já pagou a cobrança: recusa antes de cancelar na SEFAZ', async () => {
    usar(nota({ status: 'autorizada', ref: 'r1' }))
    Object.assign(memoria.banco, {
      recebimentosCompra: [{ id: 'rc1', status: 'concluido', devolucao: { notaId: 'nota0001-x', notaNumero: 7, contaId: 'cr1', contaCodigo: 'CR1' } }],
      contasAReceber: [{ id: 'cr1', codigo: 'CR1', status: 'parcial', valorPagoPrincipal: 10, saldoDevedor: 90 }],
    })
    const r = await tratarNotasFiscais('POST', ['notas-fiscais', 'nota0001-x', 'cancelar'], { motivo: 'Nota gerada com valor errado' }, new URLSearchParams(), { id: 'u1', nome: 'Ana' } as Registro)
    expect(r?.status).toBe(409)
    expect(chamadas).toEqual([])
    expect(gravada().status).toBe('gerada')
  })
})
