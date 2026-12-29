import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Banco, Registro } from '@/lib/servidor/banco-json'

// Banco em memória: estes testes nunca tocam o arquivo de dados nem banco de verdade.
const memoria = vi.hoisted(() => ({ banco: {} as Record<string, unknown> }))
vi.mock('@/lib/servidor/banco-json', async (original) => {
  const real = await original<typeof import('@/lib/servidor/banco-json')>()
  return {
    ...real,
    lerBanco: async () => memoria.banco,
    alterarBanco: async <T,>(alterar: (banco: Banco) => T | Promise<T>) => alterar(memoria.banco as Banco),
  }
})

import { autorizarRota, exigeConfirmacaoSenha, type PerfilAutorizacao } from '@/lib/autorizacao'
import { trocarConectorPixParaTeste } from '@/lib/servidor/boleto-bancos'
import type { ConectorPix } from '@/lib/servidor/boleto-bancos/tipos'
import {
  COPIA_DO_INICIO,
  aplicarEncerramento,
  configuracaoTefEfetiva,
  copiasDaHomologacao,
  encerrarHomologacao,
  ligarHomologacao,
  modoHomologacao,
  resumoDoEncerramento,
  situacaoDaHomologacao,
} from '@/lib/servidor/homologacao'
import { migrarEnderecos } from '@/lib/servidor/migracao-enderecos'
import { situacaoDoLinkCartao } from '@/lib/servidor/link-cartao'
import { cancelarPixDoCaixa, configuracaoPix, confirmarPixDeHomologacao, consultarPixDoCaixa, gerarPixDoCaixa, situacaoDoPixNoCaixa } from '@/lib/servidor/pix-cobranca'
import { emitirBoletosDaVenda } from '@/lib/servidor/recebimento'

const arquivos = new Map<string, string>()
const originais = { ...copiasDaHomologacao }
const ALVO = { orcamentoId: 'orc1', numero: '15', total: 80, clienteNome: 'Padaria Boa' }
type Tela = { pix: { id: string; situacao: string; simulado: boolean; copiaECola: string; bancoNome: string } }

/** Qualquer chamada ao banco de verdade derruba o teste. */
const bancoProibido: ConectorPix = {
  banco: 'inter',
  nome: 'Banco Inter',
  testar: async () => {
    throw new Error('chamou o banco')
  },
  criar: async () => {
    throw new Error('chamou o banco')
  },
  consultar: async () => {
    throw new Error('chamou o banco')
  },
  cancelar: async () => {
    throw new Error('chamou o banco')
  },
}

function bancoBase(): Banco {
  return {
    parametrosBoleto: [{ id: 'pb1', nome: 'Inter', ativo: true, padrao: true, banco: 'inter', ambiente: 'producao', pixAtivo: true, pixChave: '12345678000195' }],
    pixCobrancas: [],
    clientes: [{ id: 'c1', nome: 'Antigo' }],
    produtos: [
      { id: 'p1', codigo: '1', estoque: 10 },
      { id: 'p2', codigo: '2', estoque: 4 },
    ],
    orcamentos: [{ id: 'o-real', numero: 1 }],
    contasAReceber: [{ id: 'cr-real', saldoDevedor: 50, status: 'aberto' }],
    movimentosEstoque: [{ id: 'm-real' }],
    registrosPonto: [{ id: 'rp1' }],
    contadores: { orcamento: 1 },
  } as unknown as Banco
}

let desfazer: () => void

beforeEach(() => {
  memoria.banco = bancoBase()
  arquivos.clear()
  copiasDaHomologacao.gravar = async (nome, texto) => void arquivos.set(nome, texto)
  copiasDaHomologacao.ler = async (nome) => arquivos.get(nome) ?? null
  desfazer = trocarConectorPixParaTeste('inter', bancoProibido)
  configuracaoPix.intervaloConsultaMs = 0
})

afterEach(() => {
  desfazer()
  Object.assign(copiasDaHomologacao, originais)
})

describe('ligar e encerrar', () => {
  it('ligar guarda a cópia dos dados antes de marcar o modo', async () => {
    const r = await ligarHomologacao('Ana')
    expect(r.status).toBeUndefined()
    expect(modoHomologacao(memoria.banco as Banco)).toBe(true)
    const copia = JSON.parse(arquivos.get(COPIA_DO_INICIO)!)
    expect(copia.homologacao).toBeUndefined()
    expect(copia.produtos[0].estoque).toBe(10)
    expect((await ligarHomologacao('Ana')).status).toBe(409)
  })

  it('encerrar devolve saldos e requisições com o código de endereço de hoje, não com o da cópia', async () => {
    const b = memoria.banco as Banco
    Object.assign(b, {
      versaoEnderecos: 1,
      estruturaWms: [
        { id: 'l', nivel: 'departamento', codigo: 'A', nome: 'Galpão', parentId: null },
        { id: 'r', nivel: 'rua', codigo: '07', nome: '07', parentId: 'l' },
        { id: 'p', nivel: 'predio', codigo: '12', nome: '12', parentId: 'r' },
        { id: 'n', nivel: 'nivel', codigo: '2', nome: '2', parentId: 'p' },
      ],
      enderecosWms: [{ id: 'e1', nivelId: 'n', codigo: '03', codigoCompleto: 'A-07-12-2-03', status: 'ativo' }],
      saldosEndereco: [{ id: 's1', produtoId: 'p1', endereco: 'A-07-12-2-03', quantidade: 10 }],
    })
    await ligarHomologacao('Ana')
    migrarEnderecos(b)
    ;(b.saldosEndereco as Registro[])[0].quantidade = 1
    await encerrarHomologacao('Ana')
    expect((b.saldosEndereco as Registro[]).map((s) => [s.endereco, s.quantidade])).toEqual([['A-07-12-02-03', 10]])
  })

  it('sem conseguir gravar a cópia, não liga', async () => {
    copiasDaHomologacao.gravar = async () => {
      throw new Error('disco cheio')
    }
    expect((await ligarHomologacao('Ana')).status).toBe(500)
    expect(modoHomologacao(memoria.banco as Banco)).toBe(false)
  })

  it('encerrar volta o custo mudado por entrada do teste e apaga crédito de fornecedor; custo editado à mão fica (item 26)', async () => {
    const antes = memoria.banco as Record<string, Registro[]>
    Object.assign(antes.produtos[0], { precoCusto: 10 })
    Object.assign(antes.produtos[1], { precoCusto: 20 })
    await ligarHomologacao('Ana')
    const b = memoria.banco as Record<string, Registro[]>
    Object.assign(b.produtos[0], { precoCusto: 99, ultimoCustoCompra: 120 })
    b.produtos[1].precoCusto = 25
    b.movimentosEstoque.push({ id: 'm-compra', tipoMovimento: 'compra', produtoId: 'p1' })
    b.creditosFornecedor = [{ id: 'cf' }]
    b.pendenciasFornecedor = [{ id: 'pf' }]
    await encerrarHomologacao('Ana')
    expect(b.produtos[0].precoCusto).toBe(10)
    expect('ultimoCustoCompra' in b.produtos[0]).toBe(false)
    expect(b.produtos[1].precoCusto).toBe(25)
    expect([b.creditosFornecedor, b.pendenciasFornecedor]).toEqual([undefined, undefined])
  })

  it('encerrar apaga vendas, financeiro e estoque da fase e mantém cadastros, ponto e numeração', async () => {
    await ligarHomologacao('Ana')
    const b = memoria.banco as Record<string, Registro[]> & { contadores: Record<string, number> }
    b.orcamentos.push({ id: 'o-teste', numero: 2 })
    b.pedidosVenda = [{ id: 'pv-teste' }]
    b.contasAReceber[0].saldoDevedor = 0
    b.contasAReceber.push({ id: 'cr-teste' })
    b.movimentosEstoque.push({ id: 'm-teste' })
    b.clientes.push({ id: 'c2', nome: 'Novo na fase' })
    b.produtos[0].estoque = 3
    b.produtos[0].descricao = 'Editado na fase'
    b.produtos.push({ id: 'p3', codigo: '3', estoque: 7 })
    b.registrosPonto.push({ id: 'rp2' })
    b.contadores.orcamento = 2

    const situacao = (await situacaoDaHomologacao(true)).corpo as { resumo: { lista: string; apagados: number }[]; semCopia: boolean }
    expect(situacao.semCopia).toBe(false)
    expect(Object.fromEntries(situacao.resumo.map((l) => [l.lista, l.apagados]))).toEqual({ orcamentos: 1, pedidosVenda: 1, contasAReceber: 1, movimentosEstoque: 1 })

    const r = await encerrarHomologacao('Ana')
    expect(r.status).toBeUndefined()
    expect(modoHomologacao(memoria.banco as Banco)).toBe(false)
    // O que foi apagado fica registrado para a tela mostrar depois.
    const depois = (await situacaoDaHomologacao(true)).corpo as { apagado: { lista: string }[]; encerradoPor: string }
    expect(depois.apagado.map((l) => l.lista).sort()).toEqual(['contasAReceber', 'movimentosEstoque', 'orcamentos', 'pedidosVenda'])
    expect(depois.encerradoPor).toBe('Ana')
    expect(b.orcamentos.map((o) => o.id)).toEqual(['o-real'])
    expect(b.pedidosVenda).toBeUndefined()
    expect(b.contasAReceber).toEqual([{ id: 'cr-real', saldoDevedor: 50, status: 'aberto' }])
    expect(b.movimentosEstoque.map((m) => m.id)).toEqual(['m-real'])
    // Cadastros ficam; só o saldo volta (produto novo fica zerado).
    expect(b.clientes.map((c) => c.id)).toEqual(['c1', 'c2'])
    expect(b.produtos.map((p) => [p.id, p.estoque])).toEqual([['p1', 10], ['p2', 4], ['p3', 0]])
    expect(b.produtos[0].descricao).toBe('Editado na fase')
    expect(b.registrosPonto.map((x) => x.id)).toEqual(['rp1', 'rp2'])
    expect(b.contadores.orcamento).toBe(2)
    // Uma cópia de como estava no fim também fica guardada.
    expect([...arquivos.keys()].some((n) => n.startsWith('homologacao-fim-'))).toBe(true)
  })

  it('sem a cópia do início, o encerramento não apaga nada', async () => {
    await ligarHomologacao('Ana')
    arquivos.clear()
    ;(memoria.banco.orcamentos as Registro[]).push({ id: 'o-teste', numero: 2 })
    const r = await encerrarHomologacao('Ana')
    expect(r.status).toBe(409)
    expect(modoHomologacao(memoria.banco as Banco)).toBe(true)
    expect((memoria.banco.orcamentos as Registro[]).length).toBe(2)
    expect(((await situacaoDaHomologacao(true)).corpo as { semCopia: boolean }).semCopia).toBe(true)
  })

  it('desligado, encerrar é recusado; quem não é Administrador só vê se está ligado', async () => {
    expect((await encerrarHomologacao('Ana')).status).toBe(409)
    expect((await situacaoDaHomologacao(false)).corpo).toEqual({ ativo: false })
  })

  it('resumo e aplicação tratam lista que não existia no início', () => {
    const inicio = { produtos: [] } as unknown as Banco
    const atual = { produtos: [], linksCartao: [{ id: 'l1' }], homologacao: { ativo: true } } as unknown as Banco
    expect(resumoDoEncerramento(atual, inicio)).toEqual([{ lista: 'linksCartao', rotulo: 'links de cartão', apagados: 1 }])
    aplicarEncerramento(atual, inicio, 'Ana')
    expect('linksCartao' in atual).toBe(false)
  })

  it('cargas e chamadas da logística da fase são apagadas; as de antes voltam como eram', async () => {
    const antes = memoria.banco as Record<string, Registro[]>
    antes.cargas = [{ id: 'cg-real', status: 'montada' }]
    await ligarHomologacao('Ana')
    const b = memoria.banco as Record<string, Registro[]>
    b.cargas[0].status = 'na_rua'
    b.cargas.push({ id: 'cg-teste', status: 'na_rua' })
    b.chamadasLogistica = [{ id: 'ch-teste', status: 'aceita' }]
    const { resumo } = (await situacaoDaHomologacao(true)).corpo as { resumo: { lista: string; apagados: number }[] }
    expect(Object.fromEntries(resumo.map((l) => [l.lista, l.apagados]))).toEqual({ cargas: 1, chamadasLogistica: 1 })
    await encerrarHomologacao('Ana')
    expect(b.cargas).toEqual([{ id: 'cg-real', status: 'montada' }])
    expect(b.chamadasLogistica).toBeUndefined()
  })
})

describe('recebimento simulado', () => {
  it('Pix: gera QR de teste sem chamar o banco e só o botão dá como pago', async () => {
    await ligarHomologacao('Ana')
    expect(situacaoDoPixNoCaixa(memoria.banco as Banco).ativo).toBe(true)
    const gerado = await gerarPixDoCaixa(ALVO, 'Caixa')
    expect(gerado.status).toBe(201)
    const { pix } = gerado.corpo as Tela
    expect(pix.simulado).toBe(true)
    expect(pix.copiaECola).toContain('PIX-DE-TESTE')
    // A conferência automática não paga sozinha.
    expect(((await consultarPixDoCaixa(pix.id)).corpo as Tela).pix.situacao).toBe('ativa')
    const pago = await confirmarPixDeHomologacao(pix.id, 'Caixa')
    expect((pago.corpo as Tela).pix.situacao).toBe('paga')
    const gravado = (memoria.banco.pixCobrancas as Registro[])[0]
    expect(gravado.valorPago).toBe(80)
    expect(gravado.confirmadoPor).toBe('Caixa')
  })

  it('Pix de teste pode ser cancelado sem banco', async () => {
    await ligarHomologacao('Ana')
    const { pix } = (await gerarPixDoCaixa(ALVO, 'Caixa')).corpo as Tela
    const r = await cancelarPixDoCaixa(pix.id, 'Caixa')
    expect((r.corpo as Tela).pix.situacao).toBe('cancelada')
    expect((await confirmarPixDeHomologacao(pix.id, 'Caixa')).status).toBe(409)
  })

  it('QR Code de verdade nunca é confirmado pelo botão, nem com o modo ligado', async () => {
    ;(memoria.banco.pixCobrancas as Registro[]).push({ id: 'real', parametroId: 'pb1', txid: 'abc', situacao: 'ativa', valor: 80, expiraEm: new Date(Date.now() + 600_000).toISOString() })
    expect((await confirmarPixDeHomologacao('real', 'Caixa')).status).toBe(409)
    await ligarHomologacao('Ana')
    expect((await confirmarPixDeHomologacao('real', 'Caixa')).status).toBe(409)
    expect((memoria.banco.pixCobrancas as Registro[])[0].situacao).toBe('ativa')
  })

  it('com o modo desligado o Pix de teste não é mais confirmado', async () => {
    await ligarHomologacao('Ana')
    const { pix } = (await gerarPixDoCaixa(ALVO, 'Caixa')).corpo as Tela
    ;(memoria.banco.homologacao as { ativo: boolean }).ativo = false
    expect((await confirmarPixDeHomologacao(pix.id, 'Caixa')).status).toBe(409)
  })

  it('TEF: vale o simulador só enquanto o modo está ligado, sem mudar o que está gravado', async () => {
    memoria.banco.configuracaoTef = { ativo: true, provedor: 'agente_local', enderecoAgente: 'http://localhost:8686' }
    expect(configuracaoTefEfetiva(memoria.banco as Banco).provedor).toBe('agente_local')
    await ligarHomologacao('Ana')
    const efetiva = configuracaoTefEfetiva(memoria.banco as Banco)
    expect([efetiva.ativo, efetiva.provedor, efetiva.permitirContingencia]).toEqual([true, 'simulador', true])
    expect((memoria.banco.configuracaoTef as { provedor: string }).provedor).toBe('agente_local')
  })

  it('link de cartão: simulador liberado no modo, usando um cartão de crédito ativo', async () => {
    expect(situacaoDoLinkCartao(memoria.banco as Banco).ativo).toBe(false)
    await ligarHomologacao('Ana')
    const semCartao = situacaoDoLinkCartao(memoria.banco as Banco)
    expect(semCartao.ativo).toBe(false)
    expect(semCartao.motivo).toMatch(/cadastre um cartão de crédito/)
    memoria.banco.cartoesPagamento = [
      { id: 'deb', tipo: 'debito', ativo: true },
      { id: 'cred', tipo: 'credito', ativo: true },
    ]
    const s = situacaoDoLinkCartao(memoria.banco as Banco)
    expect([s.ativo, s.simulado, s.config.cartaoId, s.config.exigirCartaoCadastrado]).toEqual([true, true, 'cred', false])
  })

  it('boleto: no modo sai de teste mesmo com banco integrado em produção', async () => {
    await ligarHomologacao('Ana')
    const b = memoria.banco as Record<string, unknown>
    b.pedidosVenda = [{ id: 'pv1', numero: 9 }]
    b.contasAReceber = [
      { id: 'cr1', codigo: 'CR-1', origem: 'pedido_venda', origemId: 'pv1', status: 'aberto', saldoDevedor: 100, valorOriginal: 100, vencimento: '2027-01-10', numeroDocumento: '9/1', formaPagamento: 'boleto' },
    ]
    const boletos = emitirBoletosDaVenda(memoria.banco as Banco, (b.pedidosVenda as Registro[])[0])
    expect(boletos).toHaveLength(1)
    expect(boletos[0].simulado).toBe(true)
    expect(((b.contasAReceber as Registro[])[0].boleto as { real?: boolean; ambiente: string }).real).not.toBe(true)
  })
})

describe('quem pode', () => {
  const comConfiguracoes: PerfilAutorizacao = { ehAdmin: false, paginas: ['configuracoes'], permissoes: ['configuracoes:edit', 'configuracoes:create', 'configuracoes:delete'] }

  it('ligar e encerrar pedem a senha e são só do Administrador', () => {
    expect(exigeConfirmacaoSenha('POST', ['configuracoes', 'homologacao', 'ligar'])).toMatch(/ligar/)
    expect(exigeConfirmacaoSenha('POST', ['configuracoes', 'homologacao', 'encerrar'])).toMatch(/encerrar/)
    expect(exigeConfirmacaoSenha('GET', ['configuracoes', 'homologacao'])).toBe('')
    expect(autorizarRota(comConfiguracoes, 'POST', ['configuracoes', 'homologacao', 'ligar'])).not.toBe('')
    expect(autorizarRota(comConfiguracoes, 'POST', ['configuracoes', 'homologacao', 'encerrar'])).not.toBe('')
    expect(autorizarRota({ ...comConfiguracoes, ehAdmin: true }, 'POST', ['configuracoes', 'homologacao', 'encerrar'])).toBe('')
  })
})
