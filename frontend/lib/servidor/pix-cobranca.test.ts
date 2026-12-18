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

import {
  conferirPixDoRecebimento,
  configuracaoPix,
  consultarPixDoCaixa,
  gerarPixDoCaixa,
  marcarPixUsado,
  situacaoDoPixNoCaixa,
  testarPixDoParametro,
} from '@/lib/servidor/pix-cobranca'
import { tratarParametrosBoleto } from '@/lib/servidor/recebimento'
import { tratarBoletos } from '@/lib/servidor/boletos'
import { trocarConectorExtratoParaTeste, trocarConectorParaTeste, trocarConectorPixParaTeste } from '@/lib/servidor/boleto-bancos'
import { criarConectorPixInter } from '@/lib/servidor/boleto-bancos/inter'
import { ErroBancoBoleto, type ConectorBoleto, type ConectorExtrato, type ConectorPix, type PedidoDePix, type PixNoBanco, type RequisicaoHttp } from '@/lib/servidor/boleto-bancos/tipos'

const arquivo = (texto: string) => `data:application/octet-stream;base64,${Buffer.from(texto).toString('base64')}`
const CERTIFICADO = arquivo('-----BEGIN CERTIFICATE-----\nteste\n-----END CERTIFICATE-----')
const CHAVE = arquivo(`-----BEGIN ${'PRIVATE'} KEY-----\nteste\n-----END ${'PRIVATE'} KEY-----`)
const COPIA_E_COLA = '00020101021226770014br.gov.bcb.pix2555spi-qrcode.teste.local/v2/abcdef0123456789abcdef01234567895204000053039865802BR5907EMPRESA6008BRASILIA62070503***6304ABCD'

function bancoBase(extra: Record<string, unknown> = {}): Banco {
  return {
    parametrosBoleto: [
      {
        id: 'pb1',
        nome: 'Inter',
        ativo: true,
        padrao: true,
        banco: 'inter',
        ambiente: 'producao',
        clientId: 'id-de-teste',
        clientSecret: 'segredo-de-teste',
        certificadoBase64: CERTIFICADO,
        chaveBase64: CHAVE,
        pixAtivo: true,
        pixChave: '12345678000195',
        ...extra,
      },
    ],
    pixCobrancas: [],
  } as unknown as Banco
}

const cobrancas = () => memoria.banco.pixCobrancas as Registro[]
const ALVO = { orcamentoId: 'orc1', numero: '15', total: 123.45, clienteNome: 'Padaria Boa' }
type Tela = { pix: { id: string; situacao: string; copiaECola: string; qrCodeSvg: string; valor: number; aviso: string } }

/** Banco de mentira: guarda as cobranças criadas e deixa o teste dizer quando foram pagas. */
function bancoFalso() {
  const criadas: PedidoDePix[] = []
  const situacao = new Map<string, Partial<PixNoBanco>>()
  let falhar: Error | null = null
  const conector: ConectorPix = {
    banco: 'inter',
    nome: 'Banco Inter',
    async testar() {
      if (falhar) throw falhar
      return 'Pix funcionando.'
    },
    async criar(_c, pedido) {
      if (falhar) throw falhar
      criadas.push(pedido)
      return { txid: pedido.txid, situacao: 'ativa', situacaoOriginal: 'ATIVA', copiaECola: COPIA_E_COLA, valorPago: null, pagoEm: null, endToEndId: '' }
    },
    async consultar(_c, txid) {
      if (falhar) throw falhar
      return { txid, situacao: 'ativa', situacaoOriginal: 'ATIVA', copiaECola: COPIA_E_COLA, valorPago: null, pagoEm: null, endToEndId: '', ...situacao.get(txid) }
    },
    async cancelar(_c, txid) {
      if (falhar) throw falhar
      // O banco não cancela cobrança que já foi paga.
      if (situacao.get(txid)?.situacao === 'paga') throw new ErroBancoBoleto('O Inter recusou: a cobrança já foi concluída.', 400)
      situacao.set(txid, { situacao: 'cancelada', situacaoOriginal: 'REMOVIDA_PELO_USUARIO_RECEBEDOR' })
      return { txid, situacao: 'cancelada', situacaoOriginal: 'REMOVIDA_PELO_USUARIO_RECEBEDOR', copiaECola: COPIA_E_COLA, valorPago: null, pagoEm: null, endToEndId: '' }
    },
  }
  return {
    conector,
    criadas,
    pagar: (txid: string, valorPago: number | null = null) =>
      situacao.set(txid, { situacao: 'paga', situacaoOriginal: 'CONCLUIDA', valorPago, pagoEm: '2026-12-11T15:00:00.000Z', endToEndId: 'E123' }),
    cancelar: (txid: string) => situacao.set(txid, { situacao: 'cancelada', situacaoOriginal: 'REMOVIDA_PELO_USUARIO_RECEBEDOR' }),
    quebrar: (erro: Error | null) => {
      falhar = erro
    },
  }
}

let falso: ReturnType<typeof bancoFalso>
let desfazer: () => void

beforeEach(() => {
  memoria.banco = bancoBase()
  falso = bancoFalso()
  desfazer = trocarConectorPixParaTeste('inter', falso.conector)
  configuracaoPix.intervaloConsultaMs = 0
})
afterEach(() => {
  desfazer()
  vi.useRealTimers()
})

describe('Pix por QR Code no caixa', () => {
  it('só fica ligado com a conexão padrão marcada, com credenciais e chave Pix', () => {
    expect(situacaoDoPixNoCaixa(memoria.banco as Banco)).toMatchObject({ ativo: true, motivo: '', bancoNome: 'Banco Inter' })
    expect(situacaoDoPixNoCaixa(bancoBase({ pixAtivo: false }))).toMatchObject({ ativo: false, motivo: '' })
    // O Pix tem o seu próprio banco: não depende de qual emite o boleto.
    expect(situacaoDoPixNoCaixa(bancoBase({ padrao: false }))).toMatchObject({ ativo: true })
    expect(situacaoDoPixNoCaixa(bancoBase({ ativo: false }))).toMatchObject({ ativo: false })
    const semChave = situacaoDoPixNoCaixa(bancoBase({ pixChave: '' }))
    expect(semChave.ativo).toBe(false)
    expect(semChave.motivo).toContain('chave Pix')
    expect(situacaoDoPixNoCaixa(bancoBase({ clientSecret: '' })).motivo).toContain('Client Secret')
  })

  it('gera a cobrança no banco com o valor do orçamento e devolve o QR Code', async () => {
    const r = await gerarPixDoCaixa(ALVO, 'Caixa 1')
    expect(r.status).toBe(201)
    const { pix } = r.corpo as Tela
    expect(pix).toMatchObject({ situacao: 'ativa', valor: 123.45, copiaECola: COPIA_E_COLA })
    expect(pix.qrCodeSvg).toContain('<svg')
    expect(falso.criadas).toHaveLength(1)
    expect(falso.criadas[0]).toMatchObject({ valor: 123.45, chave: '12345678000195', descricao: 'Venda 15', expiraEmSegundos: 1800 })
    expect(falso.criadas[0].txid).toMatch(/^[a-zA-Z0-9]{26,35}$/)
    expect(cobrancas()[0]).toMatchObject({ orcamentoId: 'orc1', criadoPor: 'Caixa 1', parametroId: 'pb1', usadaEm: null })
  })

  it('pedir de novo reaproveita o QR Code em aberto; valor diferente gera outro', async () => {
    const a = (await gerarPixDoCaixa(ALVO, 'Caixa 1')).corpo as Tela
    const b = await gerarPixDoCaixa(ALVO, 'Caixa 2')
    expect(b.status).toBeUndefined()
    expect((b.corpo as Tela).pix.id).toBe(a.pix.id)
    expect(falso.criadas).toHaveLength(1)
    const c = (await gerarPixDoCaixa({ ...ALVO, total: 200 }, 'Caixa 1')).corpo as Tela
    expect(c.pix.id).not.toBe(a.pix.id)
    expect(falso.criadas).toHaveLength(2)
  })

  it('recusa com o Pix desligado, sem valor ou quando o banco falha (e nada é gravado)', async () => {
    falso.quebrar(new ErroBancoBoleto('O Inter recusou o pedido (400): chave não encontrada.', 400))
    const falhou = await gerarPixDoCaixa(ALVO, 'Caixa 1')
    expect(falhou.status).toBe(502)
    expect((falhou.corpo as { mensagem: string }).mensagem).toContain('chave não encontrada')
    expect(cobrancas()).toHaveLength(0)
    falso.quebrar(null)
    expect((await gerarPixDoCaixa({ ...ALVO, total: 0 }, 'Caixa 1')).status).toBe(400)
    memoria.banco = bancoBase({ pixAtivo: false })
    expect((await gerarPixDoCaixa(ALVO, 'Caixa 1')).status).toBe(409)
    expect(falso.criadas).toHaveLength(0)
  })

  it('confere no banco: fica em aberto até o cliente pagar e então vira pago', async () => {
    const { pix } = (await gerarPixDoCaixa(ALVO, 'Caixa 1')).corpo as Tela
    expect(((await consultarPixDoCaixa(pix.id)).corpo as Tela).pix.situacao).toBe('ativa')
    expect(conferirPixDoRecebimento(memoria.banco as Banco, pix.id, 'orc1', 123.45)).toEqual({ erro: expect.stringContaining('ainda não confirmou') })
    falso.pagar(String(cobrancas()[0].txid), 123.45)
    expect(((await consultarPixDoCaixa(pix.id)).corpo as Tela).pix.situacao).toBe('paga')
    expect(cobrancas()[0]).toMatchObject({ situacao: 'paga', endToEndId: 'E123', valorPago: 123.45 })
    expect((await consultarPixDoCaixa('nao-existe')).status).toBe(404)
  })

  it('pago por menos que o valor da venda não libera', async () => {
    const { pix } = (await gerarPixDoCaixa(ALVO, 'Caixa 1')).corpo as Tela
    falso.pagar(String(cobrancas()[0].txid), 100)
    expect(((await consultarPixDoCaixa(pix.id)).corpo as Tela).pix.situacao).toBe('ativa')
  })

  it('cancelado no banco ou vencido deixa de valer, e o próximo pedido gera outro', async () => {
    const a = (await gerarPixDoCaixa(ALVO, 'Caixa 1')).corpo as Tela
    falso.cancelar(String(cobrancas()[0].txid))
    expect(((await consultarPixDoCaixa(a.pix.id)).corpo as Tela).pix.situacao).toBe('cancelada')
    const b = (await gerarPixDoCaixa(ALVO, 'Caixa 1')).corpo as Tela
    expect(b.pix.id).not.toBe(a.pix.id)
    vi.useFakeTimers({ now: Date.now() + 40 * 60_000, toFake: ['Date'] })
    expect(((await consultarPixDoCaixa(b.pix.id)).corpo as Tela).pix.situacao).toBe('expirada')
    const c = (await gerarPixDoCaixa(ALVO, 'Caixa 1')).corpo as Tela
    expect(c.pix.id).not.toBe(b.pix.id)
  })

  it('banco fora do ar na conferência: mantém em aberto e escreve o aviso', async () => {
    const { pix } = (await gerarPixDoCaixa(ALVO, 'Caixa 1')).corpo as Tela
    falso.quebrar(new ErroBancoBoleto('O Inter está fora do ar ou em manutenção (503).', 503))
    const r = await consultarPixDoCaixa(pix.id)
    expect(r.status).toBeUndefined()
    expect((r.corpo as Tela).pix).toMatchObject({ situacao: 'ativa', aviso: expect.stringContaining('fora do ar') })
  })

  it('o Pix pago vale para um recebimento só, do mesmo orçamento e do mesmo valor', async () => {
    const { pix } = (await gerarPixDoCaixa(ALVO, 'Caixa 1')).corpo as Tela
    falso.pagar(String(cobrancas()[0].txid))
    await consultarPixDoCaixa(pix.id)
    const banco = memoria.banco as Banco
    expect(conferirPixDoRecebimento(banco, pix.id, 'outro', 123.45)).toEqual({ erro: expect.stringContaining('não é deste orçamento') })
    expect(conferirPixDoRecebimento(banco, 'nao-existe', 'orc1', 123.45)).toEqual({ erro: expect.stringContaining('não é deste orçamento') })
    expect(conferirPixDoRecebimento(banco, pix.id, 'orc1', 150)).toEqual({ erro: expect.stringContaining('valor da venda mudou') })
    const ok = conferirPixDoRecebimento(banco, pix.id, 'orc1', 123.45)
    if ('erro' in ok) throw new Error(ok.erro)
    expect(marcarPixUsado(ok.cobranca, 77)).toMatchObject({ cobrancaId: pix.id, endToEndId: 'E123', banco: 'inter' })
    expect(cobrancas()[0]).toMatchObject({ pedidoNumero: 77 })
    expect(conferirPixDoRecebimento(banco, pix.id, 'orc1', 123.45)).toEqual({ erro: expect.stringContaining('já foi usado') })
    // Pago e já usado não é reaproveitado: o próximo pedido gera outro QR Code.
    expect(((await gerarPixDoCaixa(ALVO, 'Caixa 1')).corpo as Tela).pix.id).not.toBe(pix.id)
  })

  it('a conexão guarda a chave e só liga o QR Code com chave e banco com Pix', async () => {
    const salvar = (corpo: Record<string, unknown>) => tratarParametrosBoleto('PUT', ['parametros-boleto', 'pb1'], new URLSearchParams(), corpo)
    expect(((await salvar({ pixAtivo: true, pixChave: '' }))?.corpo as { mensagem: string }).mensagem).toContain('chave Pix')
    expect(((await salvar({ pixChave: 'x'.repeat(78) }))?.corpo as { mensagem: string }).mensagem).toContain('77')
    memoria.banco = bancoBase()
    const ok = await salvar({ pixAtivo: true, pixChave: ' financeiro@teste.local ' })
    expect(ok?.status ?? 200).toBeLessThan(400)
    const lido = await tratarParametrosBoleto('GET', ['parametros-boleto', 'pb1'], new URLSearchParams(), {})
    expect((lido?.corpo as { parametro: Record<string, unknown> }).parametro).toMatchObject({
      pixAtivo: true,
      pixChave: 'financeiro@teste.local',
      pixDisponivel: true,
      pixFaltas: [],
    })
  })

  it('o banco conectado guarda a conta do sistema e a chave Pix; os serviços usam as dele', async () => {
    const servico = async (corpo: Record<string, unknown>) => tratarParametrosBoleto('PUT', ['parametros-boleto', 'servicos'], new URLSearchParams(), corpo)
    const salvar = async (id: string, corpo: Record<string, unknown>) => tratarParametrosBoleto('PUT', ['parametros-boleto', id], new URLSearchParams(), corpo)
    const ler = async (id: string) => ((await tratarParametrosBoleto('GET', ['parametros-boleto', id], new URLSearchParams(), {}))?.corpo as { parametro: Record<string, unknown> }).parametro
    const mensagem = (r: { corpo?: unknown } | null) => (r?.corpo as { mensagem: string }).mensagem
    const lista = memoria.banco.parametrosBoleto as Registro[]
    const empresa = () => memoria.banco.parametrizacaoCustos as { chavePix: string | null; contaPixId: string | null }
    memoria.banco.contas = [
      { id: 'c-banco', nome: 'Inter', tipo: 'bancaria', ativo: true },
      { id: 'c-outra', nome: 'Inter filial', tipo: 'bancaria', ativo: true },
      { id: 'c-caixa', nome: 'Caixa da loja', tipo: 'caixa', ativo: true },
      { id: 'c-inativa', nome: 'Antiga', tipo: 'bancaria', ativo: false },
    ]
    memoria.banco.parametrizacaoCustos = { chavePix: 'totem@teste.local', contaPixId: null }
    // Sem chave no banco, a tela recebe a que estava no sistema como sugestão.
    lista[0].pixChave = null
    lista[0].pixAtivo = false
    expect(await ler('pb1')).toMatchObject({ pixChaveSugerida: 'totem@teste.local', contaId: null })
    lista[0].pixAtivo = true
    // Conta e chave gravadas no cadastro do banco chegam ao boleto, ao extrato, ao Pix e ao totem.
    expect((await salvar('pb1', { contaId: 'c-banco', pixChave: ' nova@teste.local ' }))?.status ?? 200).toBeLessThan(400)
    expect(lista[0]).toMatchObject({ contaId: 'c-banco', contaRecebimentoId: 'c-banco', extratoContaId: 'c-banco', pixChave: 'nova@teste.local' })
    expect(empresa()).toMatchObject({ chavePix: 'nova@teste.local', contaPixId: 'c-banco' })
    expect(await ler('pb1')).toMatchObject({ contaId: 'c-banco', contaNome: 'Inter', contasEmConflito: [], pixChaveSugerida: null })
    // Conta do tipo caixa, inativa ou inexistente é recusada e nada muda.
    for (const contaId of ['c-caixa', 'c-inativa', 'apagada']) expect((await salvar('pb1', { contaId }))?.status).toBe(400)
    expect(lista[0].contaId).toBe('c-banco')
    // O banco do Pix não pode ficar sem chave.
    expect(mensagem(await salvar('pb1', { pixChave: '' }))).toContain('chave Pix')
    // Cada banco conectado tem a sua conta: a mesma em dois é recusada.
    lista.push({ ...lista[0], id: 'pb2', nome: 'Inter filial', padrao: false, pixAtivo: false, pixChave: null, contaId: null, contaRecebimentoId: null, extratoContaId: null })
    expect(mensagem(await salvar('pb2', { contaId: 'c-banco' }))).toContain('já está ligada')
    // Sem chave no cadastro, o banco não pode ser o do Pix.
    await salvar('pb2', { contaId: 'c-outra' })
    expect(mensagem(await servico({ servico: 'pix', parametroId: 'pb2' }))).toContain('chave Pix')
    expect(lista.map((p) => p.pixAtivo)).toEqual([true, false])
    // Com a chave, escolher o banco basta: o totem e a conta do Pix passam a ser os dele.
    await salvar('pb2', { pixChave: 'filial@teste.local' })
    expect(empresa().chavePix).toBe('nova@teste.local')
    expect((await servico({ servico: 'pix', parametroId: 'pb2' }))?.status ?? 200).toBeLessThan(400)
    expect(lista.map((p) => p.pixAtivo)).toEqual([false, true])
    expect(empresa()).toMatchObject({ chavePix: 'filial@teste.local', contaPixId: 'c-outra' })
    expect(lista[0].pixChave).toBe('nova@teste.local')
    // "Não usar" banco: a chave do totem fica na empresa e os bancos guardam as deles.
    await servico({ servico: 'pix', parametroId: null, pixChave: 'totem2@teste.local', contaPixId: 'c-banco' })
    expect(empresa()).toMatchObject({ chavePix: 'totem2@teste.local', contaPixId: 'c-banco' })
    expect(lista.map((p) => [p.pixAtivo, p.pixChave])).toEqual([[false, 'nova@teste.local'], [false, 'filial@teste.local']])
    expect((await servico({ servico: 'pix', parametroId: null, pixChave: 'x'.repeat(78) }))?.status).toBe(400)
    expect((await servico({ servico: 'pix', parametroId: null, contaPixId: 'c-caixa' }))?.status).toBe(400)
  })

  it('banco conectado de antes: adota a conta que os serviços usavam, ou pede para escolher', async () => {
    const ler = async () => ((await tratarParametrosBoleto('GET', ['parametros-boleto', 'pb1'], new URLSearchParams(), {}))?.corpo as { parametro: Record<string, unknown> }).parametro
    const lista = memoria.banco.parametrosBoleto as Registro[]
    memoria.banco.contas = [
      { id: 'c-a', nome: 'Conta A', tipo: 'bancaria', ativo: true },
      { id: 'c-b', nome: 'Conta B', tipo: 'bancaria', ativo: true },
    ]
    Object.assign(lista[0], { contaRecebimentoId: 'c-a', extratoContaId: 'c-b' })
    expect(await ler()).toMatchObject({ contaId: null, contasEmConflito: ['Conta A', 'Conta B'] })
    // Em conflito nada é adotado sozinho: cada serviço segue com a conta que tinha.
    await tratarParametrosBoleto('PUT', ['parametros-boleto', 'servicos'], new URLSearchParams(), { servico: 'boleto', parametroId: 'pb1' })
    expect(lista[0]).toMatchObject({ contaRecebimentoId: 'c-a', extratoContaId: 'c-b' })
    expect('contaId' in lista[0]).toBe(false)
    // Uma conta só: vira a do banco na primeira gravação.
    lista[0].extratoContaId = null
    expect(await ler()).toMatchObject({ contaId: 'c-a', contaNome: 'Conta A', contasEmConflito: [] })
    await tratarParametrosBoleto('PUT', ['parametros-boleto', 'servicos'], new URLSearchParams(), { servico: 'boleto', parametroId: 'pb1' })
    expect(lista[0]).toMatchObject({ contaId: 'c-a', contaRecebimentoId: 'c-a', extratoContaId: 'c-a' })
  })

  it('banco novo: "usar este banco em" liga só o que foi marcado e está pronto', async () => {
    const criar = async (corpo: Record<string, unknown>) =>
      tratarParametrosBoleto('POST', ['parametros-boleto'], new URLSearchParams(), { nome: 'Novo', banco: 'inter', ambiente: 'producao', clientId: 'id', clientSecret: 'segredo', certificadoBase64: CERTIFICADO, chaveBase64: CHAVE, ...corpo })
    const lista = memoria.banco.parametrosBoleto as Registro[]
    memoria.banco.contas = [{ id: 'c-nova', nome: 'Inter 2', tipo: 'bancaria', ativo: true }]
    // Só o extrato marcado: o Pix e o boleto continuam com o banco que já fazia (pb1).
    await criar({ contaId: 'c-nova', pixChave: 'novo@teste.local', usarEm: ['extrato'] })
    expect(lista[1]).toMatchObject({ pixAtivo: false, padrao: false, extratoAtivo: true, contaId: 'c-nova', extratoContaId: 'c-nova' })
    expect(lista[0]).toMatchObject({ pixAtivo: true, padrao: true })
    // Marcados o Pix e o boleto: passam a sair pelo banco novo, e o anterior deixa de fazer.
    lista.pop()
    await criar({ contaId: 'c-nova', pixChave: 'novo@teste.local', usarEm: ['pix', 'boleto'] })
    expect(lista.map((p) => [p.pixAtivo, p.padrao])).toEqual([[false, false], [true, true]])
    // Banco novo com credenciais incompletas não tira o Pix nem o boleto de quem já funciona.
    await criar({ nome: 'Incompleto', clientSecret: '', pixChave: 'x@teste.local', usarEm: ['pix', 'boleto'] })
    expect(lista.map((p) => [p.pixAtivo, p.padrao])).toEqual([[false, false], [true, true], [false, false]])
    // Sem banco nenhum: fica com tudo o que foi marcado; sem chave, o Pix não liga.
    memoria.banco.parametrosBoleto = []
    await criar({ contaId: 'c-nova', pixChave: '', usarEm: ['pix', 'boleto'] })
    expect((memoria.banco.parametrosBoleto as Registro[])[0]).toMatchObject({ pixAtivo: false, padrao: true, extratoAtivo: false })
    memoria.banco.parametrosBoleto = []
    await criar({ contaId: 'c-nova', pixChave: 'novo@teste.local', usarEm: ['pix'] })
    expect((memoria.banco.parametrosBoleto as Registro[])[0]).toMatchObject({ pixAtivo: true, padrao: false })
    expect(memoria.banco.parametrizacaoCustos).toMatchObject({ chavePix: 'novo@teste.local', contaPixId: 'c-nova' })
  })

  it('o botão Testar do banco responde por serviço e guarda o resultado', async () => {
    const desfazerBoleto = trocarConectorParaTeste('inter', { banco: 'inter', nome: 'Banco Inter', testar: async () => 'Boleto funcionando.' } as unknown as ConectorBoleto)
    const desfazerExtrato = trocarConectorExtratoParaTeste('inter', {
      banco: 'inter',
      nome: 'Banco Inter',
      diasMaximos: 90,
      saldo: async () => {
        throw new ErroBancoBoleto('O Inter recusou o acesso (403).', 403)
      },
      extrato: async () => [],
    } as ConectorExtrato)
    try {
      const r = (await tratarBoletos('POST', ['parametros-boleto', 'pb1', 'testar'], {}, ''))?.corpo as { testes: { servico: string; sucesso: boolean; mensagem: string }[]; testadoEm: string }
      expect(r.testes.map((t) => [t.servico, t.sucesso])).toEqual([['boleto', true], ['pix', true], ['extrato', false]])
      expect(r.testes[2].mensagem).toContain('403')
      expect((memoria.banco.parametrosBoleto as Registro[])[0]).toMatchObject({ testes: r.testes, testadoEm: r.testadoEm })
      expect((await tratarBoletos('POST', ['parametros-boleto', 'nao-existe', 'testar'], {}, ''))?.status).toBe(404)
    } finally {
      desfazerBoleto()
      desfazerExtrato()
    }
  })

  it('tela Bancos: cada serviço tem o seu banco, e o Pix sai por um só', async () => {
    const servico = async (corpo: Record<string, unknown>) => tratarParametrosBoleto('PUT', ['parametros-boleto', 'servicos'], new URLSearchParams(), corpo)
    const lista = memoria.banco.parametrosBoleto as Registro[]
    lista.push({ ...lista[0], id: 'pb2', nome: 'Inter filial', padrao: false, pixAtivo: false, pixChave: null })
    // Pix sem chave é recusado e nada muda.
    expect(((await servico({ servico: 'pix', parametroId: 'pb2' }))?.corpo as { mensagem: string }).mensagem).toContain('chave Pix')
    expect(lista.map((p) => p.pixAtivo)).toEqual([true, false])
    // Trocar o banco do Pix desliga o anterior; o boleto continua onde estava.
    lista[1].pixChave = 'filial@teste.local'
    expect((await servico({ servico: 'pix', parametroId: 'pb2' }))?.status ?? 200).toBeLessThan(400)
    expect(lista.map((p) => [p.pixAtivo, p.padrao])).toEqual([[false, true], [true, false]])
    expect(situacaoDoPixNoCaixa(memoria.banco as Banco).parametro?.id).toBe('pb2')
    // Boleto: troca o banco e grava só as regras do boleto (credenciais não entram por aqui).
    await servico({ servico: 'boleto', parametroId: 'pb2', permitirParcelamento: true, quantidadeMaximaParcelas: 4, multaAtrasoPercentual: 2, clientId: 'invasor', pixAtivo: false })
    expect(lista.map((p) => p.padrao)).toEqual([false, true])
    expect(lista[1]).toMatchObject({ quantidadeMaximaParcelas: 4, multaAtrasoPercentual: 2, clientId: 'id-de-teste', pixAtivo: true })
    // "Não usar" desliga o serviço; banco desativado ou inexistente não pode ser escolhido.
    await servico({ servico: 'pix', parametroId: null })
    expect(situacaoDoPixNoCaixa(memoria.banco as Banco).ativo).toBe(false)
    await servico({ servico: 'boleto', parametroId: null })
    expect(lista.some((p) => p.padrao)).toBe(false)
    lista[0].ativo = false
    expect((await servico({ servico: 'boleto', parametroId: 'pb1' }))?.status).toBe(409)
    expect((await servico({ servico: 'boleto', parametroId: 'nao-existe' }))?.status).toBe(404)
    expect((await servico({ servico: 'extrato', parametroId: 'pb2' }))?.status ?? 400).toBe(400)
  })
  it('o botão Testar Pix diz o que falta, o que o banco respondeu ou que funcionou', async () => {
    const testar = async () => (await tratarBoletos('POST', ['parametros-boleto', 'pb1', 'testar-pix'], {}, ''))?.corpo as { sucesso: boolean; mensagem: string }
    expect(await testar()).toEqual({ sucesso: true, mensagem: 'Pix funcionando.' })
    falso.quebrar(new ErroBancoBoleto('O Inter recusou o acesso (403).', 403))
    expect(await testar()).toEqual({ sucesso: false, mensagem: 'O Inter recusou o acesso (403).' })
    falso.quebrar(null)
    memoria.banco = bancoBase({ pixChave: '' })
    expect((await testar()).mensagem).toContain('Falta só informar a chave Pix')
    memoria.banco = bancoBase({ certificadoBase64: '' })
    expect(await testar()).toMatchObject({ sucesso: false, mensagem: expect.stringContaining('certificado') })
    expect((await testarPixDoParametro('nao-existe')).status).toBe(404)
  })
})

describe('Conector Pix do Banco Inter', () => {
  const credenciais = { ambiente: 'producao' as const, clientId: 'id', clientSecret: 'segredo', certificadoPem: 'cert', chavePem: 'chave', contaCorrente: '' }

  function transporteFalso(respostas: Record<string, { status: number; corpo: unknown }>) {
    const chamadas: RequisicaoHttp[] = []
    const transporte = async (r: RequisicaoHttp) => {
      chamadas.push(r)
      const caminho = new URL(r.url).pathname
      const resposta = respostas[`${r.metodo} ${caminho}`] ?? { status: 404, corpo: {} }
      return { status: resposta.status, texto: JSON.stringify(resposta.corpo) }
    }
    return { chamadas, transporte }
  }

  it('pede o token com as permissões de Pix e cria a cobrança no formato do Banco Central', async () => {
    const { chamadas, transporte } = transporteFalso({
      'POST /oauth/v2/token': { status: 200, corpo: { access_token: 'token-pix', expires_in: 3600 } },
      'PUT /pix/v2/cob/abcdefghijklmnopqrstuvwxyz012345': { status: 201, corpo: { txid: 'abcdefghijklmnopqrstuvwxyz012345', status: 'ATIVA', pixCopiaECola: COPIA_E_COLA } },
    })
    const conector = criarConectorPixInter(transporte)
    const pix = await conector.criar(credenciais, { txid: 'abcdefghijklmnopqrstuvwxyz012345', valor: 10.5, chave: 'chave@teste.local', expiraEmSegundos: 1800, descricao: 'Venda 15' })
    expect(pix).toMatchObject({ situacao: 'ativa', copiaECola: COPIA_E_COLA })
    expect(new URLSearchParams(chamadas[0].corpo).get('scope')).toBe('cob.read cob.write')
    expect(chamadas[0].certificadoPem).toBe('cert')
    expect(chamadas[1].url).toBe('https://cdpj.partners.bancointer.com.br/pix/v2/cob/abcdefghijklmnopqrstuvwxyz012345')
    expect(chamadas[1].cabecalhos?.Authorization).toBe('Bearer token-pix')
    expect(JSON.parse(String(chamadas[1].corpo))).toEqual({
      calendario: { expiracao: 1800 },
      valor: { original: '10.50' },
      chave: 'chave@teste.local',
      solicitacaoPagador: 'Venda 15',
    })
  })

  it('lê a situação: em aberto, pago (com o Pix recebido) e removida', async () => {
    const respostas: Record<string, { status: number; corpo: unknown }> = {
      'POST /oauth/v2/token': { status: 200, corpo: { access_token: 't', expires_in: 3600 } },
      'GET /pix/v2/cob/tx1': { status: 200, corpo: { txid: 'tx1', status: 'ATIVA', pixCopiaECola: COPIA_E_COLA } },
      'GET /pix/v2/cob/tx2': {
        status: 200,
        corpo: { txid: 'tx2', status: 'CONCLUIDA', pix: [{ endToEndId: 'E999', valor: '10.50', horario: '2026-12-11T15:00:00.000Z' }] },
      },
      'GET /pix/v2/cob/tx3': { status: 200, corpo: { txid: 'tx3', status: 'REMOVIDA_PELO_PSP' } },
    }
    const conector = criarConectorPixInter(transporteFalso(respostas).transporte)
    expect(await conector.consultar(credenciais, 'tx1')).toMatchObject({ situacao: 'ativa', valorPago: null })
    expect(await conector.consultar(credenciais, 'tx2')).toMatchObject({ situacao: 'paga', valorPago: 10.5, endToEndId: 'E999', pagoEm: '2026-12-11T15:00:00.000Z' })
    expect(await conector.consultar(credenciais, 'tx3')).toMatchObject({ situacao: 'cancelada' })
  })

  it('sem a permissão de Pix, a mensagem diz qual permissão marcar', async () => {
    const { transporte } = transporteFalso({ 'POST /oauth/v2/token': { status: 403, corpo: { error_description: 'scope não autorizado' } } })
    await expect(criarConectorPixInter(transporte).testar(credenciais)).rejects.toThrow(/permissão de Pix/)
  })

  it('cobrança criada sem o copia e cola é tratada como erro', async () => {
    const { transporte } = transporteFalso({
      'POST /oauth/v2/token': { status: 200, corpo: { access_token: 't', expires_in: 3600 } },
      'PUT /pix/v2/cob/tx9': { status: 201, corpo: { txid: 'tx9', status: 'ATIVA' } },
    })
    await expect(
      criarConectorPixInter(transporte).criar(credenciais, { txid: 'tx9', valor: 1, chave: 'c', expiraEmSegundos: 600, descricao: '' })
    ).rejects.toThrow(/copia e cola/)
  })
})
