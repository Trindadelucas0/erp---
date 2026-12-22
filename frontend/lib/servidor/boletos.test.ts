import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Banco, Registro } from '@/lib/servidor/banco-json'

// Banco em memória: estes testes nunca tocam o arquivo de dados.
const memoria = vi.hoisted(() => ({ banco: {} as Record<string, unknown> }))
vi.mock('@/lib/servidor/banco-json', async (original) => {
  const real = await original<typeof import('@/lib/servidor/banco-json')>()
  return {
    ...real,
    lerBanco: async () => memoria.banco,
    alterarBanco: async <T,>(alterar: (banco: Banco) => T | Promise<T>) => alterar(memoria.banco as Banco),
  }
})

import { ErroRecebimento, gerarContasDaVenda, lancarDevolucaoNoFinanceiro } from '@/lib/servidor/financeiro-vendas'
import { saldoDeCredito } from '@/lib/servidor/credito-cliente'
import { tratarBaixas } from '@/lib/servidor/baixas'
import { emitirBoletosDaVenda, tratarParametrosBoleto } from '@/lib/servidor/recebimento'
import {
  atualizarBoleto,
  cancelarBoleto,
  configuracaoBoletos,
  emitirBoletoDoTitulo,
  emitirBoletosPendentes,
  pdfDoBoleto,
  sincronizarBoletos,
  tratarAvisoDoBanco,
  tratarBoletos,
} from '@/lib/servidor/boletos'
import { trocarConectorParaTeste } from '@/lib/servidor/boleto-bancos'
import { criarConectorInter, mensagemDoErroInter } from '@/lib/servidor/boleto-bancos/inter'
import { ErroBancoBoleto, type BoletoNoBanco, type ConectorBoleto, type CredenciaisBoleto, type PedidoDeBoleto, type RequisicaoHttp } from '@/lib/servidor/boleto-bancos/tipos'

const arquivo = (texto: string) => `data:application/octet-stream;base64,${Buffer.from(texto).toString('base64')}`
const CERTIFICADO = arquivo('-----BEGIN CERTIFICATE-----\nteste\n-----END CERTIFICATE-----')
const CHAVE = arquivo(`-----BEGIN ${'PRIVATE'} KEY-----\nteste\n-----END ${'PRIVATE'} KEY-----`)

const hoje = () => {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

function bancoBase(): Banco {
  return {
    clientes: [
      { id: 'cli1', nome: 'Padaria Boa', tipo: 'PJ', cnpj: '12.345.678/0001-95', logradouro: 'Rua A', numero: '10', bairro: 'Centro', cidade: 'Brasília', estado: 'DF', cep: '70000-000', email: 'padaria@teste.local' },
    ],
    contas: [{ id: 'conta-inter', nome: 'Inter - Cobrança', ativo: true }],
    parametrosBoleto: [
      {
        id: 'pb1',
        nome: 'Inter',
        ativo: true,
        padrao: true,
        banco: 'inter',
        ambiente: 'producao',
        permitirParcelamento: true,
        quantidadeMaximaParcelas: 3,
        multaAtrasoPercentual: 2,
        jurosAtrasoPercentualDia: 1,
        clientId: 'id-de-teste',
        clientSecret: 'segredo-de-teste',
        certificadoBase64: CERTIFICADO,
        chaveBase64: CHAVE,
        contaRecebimentoId: 'conta-inter',
      },
    ],
    contasAReceber: [],
    contasAPagar: [],
    planosFinanceiros: [],
    movimentacoesFinanceiras: [],
  } as unknown as Banco
}

const pedido = (extra: Partial<Registro> = {}): Registro => ({ id: 'ped1', numero: 12, clienteId: 'cli1', clienteNome: 'Padaria Boa', total: 300, data: hoje(), prazosBoleto: [30, 60], ...extra })
const contas = () => memoria.banco.contasAReceber as Registro[]
const boleto = (i = 0) => contas()[i].boleto as Record<string, unknown>

/** Banco de mentira: guarda o que foi emitido e deixa o teste mudar a situação. */
function bancoDeMentira() {
  const emitidos: PedidoDeBoleto[] = []
  const cancelados: string[] = []
  const situacoes = new Map<string, Partial<BoletoNoBanco>>()
  let falharAoEmitir = ''
  const conector: ConectorBoleto = {
    banco: 'inter',
    nome: 'Banco Inter',
    valorMinimo: 2.5,
    testar: async () => 'ok',
    emitir: async (_c, p) => {
      if (falharAoEmitir) throw new ErroBancoBoleto(falharAoEmitir)
      emitidos.push(p)
      const idNoBanco = `sol-${emitidos.length}`
      situacoes.set(idNoBanco, { situacao: 'emitido', situacaoOriginal: 'A_RECEBER', nossoNumero: `900${emitidos.length}`, linhaDigitavel: `0779${emitidos.length}`.padEnd(47, '0') })
      return { idNoBanco }
    },
    consultar: async (_c, idNoBanco) => ({
      idNoBanco,
      situacao: 'emitido',
      situacaoOriginal: 'A_RECEBER',
      nossoNumero: '',
      linhaDigitavel: '',
      codigoBarras: '',
      pixCopiaECola: '',
      valorRecebido: null,
      dataSituacao: null,
      ...situacoes.get(idNoBanco),
    }),
    localizar: async (_c, seuNumero) => {
      const i = emitidos.findIndex((e) => e.seuNumero === seuNumero)
      return i >= 0 ? `sol-${i + 1}` : null
    },
    pdf: async () => Buffer.from('%PDF-teste'),
    cancelar: async (_c, idNoBanco) => {
      cancelados.push(idNoBanco)
      situacoes.set(idNoBanco, { ...situacoes.get(idNoBanco), situacao: 'cancelado', situacaoOriginal: 'CANCELADO' })
    },
    registrarAviso: async () => undefined,
  }
  return {
    conector,
    emitidos,
    cancelados,
    situacoes,
    falharCom: (mensagem: string) => {
      falharAoEmitir = mensagem
    },
  }
}

async function venderNoBoleto() {
  const p = pedido()
  gerarContasDaVenda(memoria.banco as Banco, p, { pago: false })
  const gerados = emitirBoletosDaVenda(memoria.banco as Banco, p)
  await emitirBoletosPendentes(gerados.map((g) => g.contaReceberId))
  return gerados
}

describe('Título abatido depois de o boleto sair (devolução, baixa parcial)', () => {
  let fake: ReturnType<typeof bancoDeMentira>
  let desfazer: () => void

  beforeEach(async () => {
    memoria.banco = bancoBase()
    fake = bancoDeMentira()
    desfazer = trocarConectorParaTeste('inter', fake.conector)
    configuracaoBoletos.esperaMs = 0
    await venderNoBoleto()
    // Devolução de R$ 50: abate da última parcela (150 → 100).
    lancarDevolucaoNoFinanceiro(memoria.banco as Banco, { id: 'd1', numero: '1', pedidoId: 'ped1', total: 50 }, pedido())
  })
  afterEach(() => desfazer())

  it('cancela o boleto antigo no banco e emite outro com o saldo que ficou', async () => {
    const r = await sincronizarBoletos({ soAlterados: true })
    expect(r).toMatchObject({ cancelados: 1, enviados: 1, erros: [] })
    expect(fake.cancelados).toEqual(['sol-2'])
    expect(fake.emitidos.map((e) => e.valor)).toEqual([150, 150, 100])
    expect(boleto(1)).toMatchObject({ status: 'emitido', valor: 100, idNoBanco: 'sol-3' })
    expect(String(boleto(1).aviso)).toMatch(/Substitui o boleto de R\$ 150,00/)
    expect(contas()[1].boletosAnteriores).toMatchObject([{ idNoBanco: 'sol-2', status: 'cancelado' }])
    // A outra parcela não foi tocada, e uma nova rodada não troca de novo.
    expect(boleto(0)).toMatchObject({ idNoBanco: 'sol-1', status: 'emitido' })
    await sincronizarBoletos()
    expect(fake.emitidos).toHaveLength(3)
  })

  it('o banco não aceita o novo (vencido): fica cancelado com o motivo escrito', async () => {
    contas()[1].vencimento = '2020-01-01'
    await sincronizarBoletos({ soAlterados: true })
    expect(fake.emitidos).toHaveLength(2)
    expect(boleto(1).status).toBe('cancelado')
    expect(String(boleto(1).aviso)).toMatch(/o novo não saiu: .*venceu/)
  })

  it('em homologação não troca boleto de verdade', async () => {
    memoria.banco.homologacao = { ativo: true }
    await sincronizarBoletos({ soAlterados: true })
    expect(fake.cancelados).toEqual([])
  })

  it('cliente pagou o boleto antigo antes da troca: a diferença é crédito dele; só o que passa do boleto é juros', async () => {
    fake.situacoes.set('sol-2', { situacao: 'pago', situacaoOriginal: 'RECEBIDO', valorRecebido: 153, dataSituacao: hoje() })
    await sincronizarBoletos()
    expect(contas()[1]).toMatchObject({ status: 'pago', saldoDevedor: 0, valorPagoPrincipal: 100, totalJurosBaixas: 3 })
    const baixa = (contas()[1].baixas as Registro[])[0]
    expect(baixa).toMatchObject({ valorPrincipal: 100, valorJuros: 3, valorCredito: 50, valorTotalPago: 153 })
    const creditos = memoria.banco.contasAPagar as Registro[]
    expect(creditos).toHaveLength(1)
    expect(creditos[0]).toMatchObject({ tipo: 'credito', creditoCliente: true, saldoDevedor: 50, status: 'aberto', origem: 'boleto_a_mais' })
    expect(saldoDeCredito(memoria.banco as Banco, '12345678000195')).toBe(50)

    // Estorno da baixa: tira o crédito; se já foi usado, recusa.
    creditos[0].status = 'parcial'
    creditos[0].saldoDevedor = 20
    const adm = { id: 'adm', nome: 'Pessoa' } as Registro
    expect((await tratarBaixas('POST', ['contas-a-receber', 'baixas', String(baixa.id), 'cancelar'], {}, adm))?.status).toBe(409)
    creditos[0].status = 'aberto'
    creditos[0].saldoDevedor = 50
    expect((await tratarBaixas('POST', ['contas-a-receber', 'baixas', String(baixa.id), 'cancelar'], {}, adm))?.status).toBeUndefined()
    expect(creditos[0]).toMatchObject({ status: 'cancelado', saldoDevedor: 0 })
    expect(contas()[1]).toMatchObject({ status: 'aberto', saldoDevedor: 100 })
  })
})

describe('Boleto em banco integrado', () => {
  let fake: ReturnType<typeof bancoDeMentira>
  let desfazer: () => void

  beforeEach(() => {
    memoria.banco = bancoBase()
    fake = bancoDeMentira()
    desfazer = trocarConectorParaTeste('inter', fake.conector)
    configuracaoBoletos.esperaMs = 0
  })
  afterEach(() => desfazer())

  it('venda no boleto: sai pendente e vira emitido depois de ir ao banco', async () => {
    const gerados = await venderNoBoleto()
    expect(gerados.map((g) => g.situacao)).toEqual(['pendente', 'pendente'])
    expect(fake.emitidos).toHaveLength(2)
    expect(fake.emitidos[0]).toMatchObject({ valor: 150, multaPercentual: 2, jurosPercentualMes: 1, pagador: { cpfCnpj: '12345678000195', tipoPessoa: 'JURIDICA', cep: '70000000', uf: 'DF' } })
    expect(boleto()).toMatchObject({ real: true, status: 'emitido', banco: 'inter', ambiente: 'producao', idNoBanco: 'sol-1', nossoNumero: '9001' })
    expect(String(contas()[0].observacao)).toContain('nosso número 9001')
  })

  it('pedido antigo recebido hoje: o prazo conta do recebimento (item 87)', async () => {
    const p = pedido({ data: '2020-01-01' })
    gerarContasDaVenda(memoria.banco as Banco, p, { pago: false })
    expect(contas().every((c) => String(c.vencimento) > hoje())).toBe(true)
    expect(emitirBoletosDaVenda(memoria.banco as Banco, p)).toHaveLength(2)
  })

  it('com mais de 200 boletos vivos, a conferência faz rodízio (item 25)', async () => {
    memoria.banco.contasAReceber = Array.from({ length: 230 }, (_, i) => ({
      id: `c${i}`, codigo: `CR${i}`, status: 'aberto', saldoDevedor: 10, valorTotal: 10,
      boleto: { id: `b${i}`, real: true, parametroId: 'pb1', banco: 'inter', status: 'emitido', idNoBanco: `x${i}`, atualizadoEm: '2026-01-01T00:00:00.000Z' },
    }))
    const consultados: string[] = []
    const consultar = fake.conector.consultar
    fake.conector.consultar = async (c, id) => {
      consultados.push(id)
      // Um boleto com problema não pode segurar a vez dos outros.
      if (id === 'x0') throw new ErroBancoBoleto('fora do ar')
      return consultar(c, id)
    }
    await sincronizarBoletos()
    expect(new Set(consultados).size).toBe(200)
    await sincronizarBoletos()
    expect(new Set(consultados).size).toBe(230)
  })

  it('cliente sem endereço: a venda é recusada antes de gravar boleto', () => {
    ;(memoria.banco.clientes as Registro[])[0].cep = ''
    const p = pedido()
    gerarContasDaVenda(memoria.banco as Banco, p, { pago: false })
    expect(() => emitirBoletosDaVenda(memoria.banco as Banco, p)).toThrow(/falta CEP/)
    expect(contas().every((c) => !c.boleto)).toBe(true)
  })

  it('parâmetro sem credenciais ou sem conta de recebimento não emite', () => {
    Object.assign((memoria.banco.parametrosBoleto as Registro[])[0], { chaveBase64: null, contaRecebimentoId: null })
    const p = pedido()
    gerarContasDaVenda(memoria.banco as Banco, p, { pago: false })
    expect(() => emitirBoletosDaVenda(memoria.banco as Banco, p)).toThrow(/falta chave \(\.key\), conta do sistema deste banco/)
    expect(() => emitirBoletosDaVenda(memoria.banco as Banco, p)).toThrow(ErroRecebimento)
  })

  it('banco fora do ar: o boleto fica com falha e a nova tentativa não duplica', async () => {
    fake.falharCom('O Inter está fora do ar ou em manutenção (503).')
    await venderNoBoleto()
    expect(boleto()).toMatchObject({ status: 'falha', erro: 'O Inter está fora do ar ou em manutenção (503).', tentativas: 1 })
    fake.falharCom('')
    const r = await emitirBoletoDoTitulo(String(contas()[0].id))
    expect(r.status).toBe(201)
    expect(boleto()).toMatchObject({ status: 'emitido', tentativas: 2 })
    // Tentar outra vez num boleto já emitido é recusado: nada de segundo boleto no banco.
    expect((await emitirBoletoDoTitulo(String(contas()[0].id))).status).toBe(409)
    expect(fake.emitidos.filter((e) => e.seuNumero === boleto().seuNumero)).toHaveLength(1)
  })

  it('resposta perdida: a nova tentativa acha o boleto no banco em vez de emitir outro', async () => {
    await venderNoBoleto()
    // Simula o sistema sem saber do boleto que o banco já tem.
    Object.assign(boleto(), { status: 'falha', idNoBanco: '', erro: 'tempo esgotado' })
    await emitirBoletoDoTitulo(String(contas()[0].id))
    expect(fake.emitidos).toHaveLength(2)
    expect(boleto()).toMatchObject({ status: 'emitido', idNoBanco: 'sol-1' })
  })

  it('pago no banco: baixa automática na conta do parâmetro, com o excedente como juros', async () => {
    await venderNoBoleto()
    fake.situacoes.set('sol-1', { situacao: 'pago', situacaoOriginal: 'RECEBIDO', valorRecebido: 153, dataSituacao: '2027-01-12' })
    const r = await atualizarBoleto(String(contas()[0].id))
    expect((r.corpo as { boleto: { situacao: string } }).boleto.situacao).toBe('pago')
    expect(contas()[0]).toMatchObject({ status: 'pago', saldoDevedor: 0, valorPagoPrincipal: 150, totalJurosBaixas: 3 })
    expect(memoria.banco.movimentacoesFinanceiras).toEqual([expect.objectContaining({ tipo: 'entrada', contaId: 'conta-inter', valor: 153, data: '2027-01-12' })])
    // Consultar de novo não dá baixa duas vezes.
    await atualizarBoleto(String(contas()[0].id))
    expect(memoria.banco.movimentacoesFinanceiras).toHaveLength(1)
    expect(contas()[1].status).toBe('aberto')
  })

  it('aviso do banco: segredo errado é recusado; o certo confere no banco e dá baixa', async () => {
    await venderNoBoleto()
    ;(memoria.banco.parametrosBoleto as Registro[])[0].avisoSegredo = 'segredo-do-aviso'
    fake.situacoes.set('sol-2', { situacao: 'pago', situacaoOriginal: 'RECEBIDO', valorRecebido: 150 })
    const corpo = JSON.stringify([{ codigoSolicitacao: 'sol-2', situacao: 'RECEBIDO' }])
    expect((await tratarAvisoDoBanco(['webhooks', 'boleto', 'pb1', 'errado'], corpo)).status).toBe(404)
    expect(contas()[1].status).toBe('aberto')
    // O corpo diz "RECEBIDO" para o sol-1 também, mas o banco não confirma: não baixa.
    await tratarAvisoDoBanco(['webhooks', 'boleto', 'pb1', 'segredo-do-aviso'], JSON.stringify([{ codigoSolicitacao: 'sol-1', situacao: 'RECEBIDO' }, { codigoSolicitacao: 'sol-2' }]))
    expect(contas()[0].status).toBe('aberto')
    expect(contas()[1].status).toBe('pago')
  })

  it('cancelar pede motivo, cancela no banco e permite emitir outro com novo número', async () => {
    await venderNoBoleto()
    const id = String(contas()[0].id)
    expect((await cancelarBoleto(id, 'x')).status).toBe(400)
    expect((await cancelarBoleto(id, 'Cliente pagou por Pix')).status).toBeUndefined()
    expect(fake.cancelados).toEqual(['sol-1'])
    expect(boleto()).toMatchObject({ status: 'cancelado', motivoCancelamento: 'Cliente pagou por Pix' })
    expect(contas()[0].status).toBe('aberto')
    await emitirBoletoDoTitulo(id)
    expect(boleto()).toMatchObject({ status: 'emitido', seuNumero: `${contas()[0].codigo}-2` })
    expect(contas()[0].boletosAnteriores).toHaveLength(1)
  })

  it('conferência geral: título encerrado por outro caminho tem o boleto cancelado no banco', async () => {
    await venderNoBoleto()
    Object.assign(contas()[0], { status: 'cancelado', saldoDevedor: 0 })
    fake.situacoes.set('sol-2', { situacao: 'pago', situacaoOriginal: 'RECEBIDO', valorRecebido: 150 })
    const resumo = await sincronizarBoletos()
    expect(resumo).toMatchObject({ conferidos: 2, pagos: 1, cancelados: 1, erros: [] })
    expect(fake.cancelados).toEqual(['sol-1'])
    expect(boleto(0).status).toBe('cancelado')
    expect(contas()[1].status).toBe('pago')
  })

  it('PDF vem do banco; rota desconhecida e título sem boleto respondem com clareza', async () => {
    await venderNoBoleto()
    const r = await pdfDoBoleto(String(contas()[0].id))
    expect(Buffer.from((r.corpo as { base64: string }).base64, 'base64').toString()).toBe('%PDF-teste')
    expect((await tratarBoletos('GET', ['boletos'], {}, ''))?.corpo).toMatchObject({ boletos: [{ situacao: 'emitido' }, { situacao: 'emitido' }] })
    expect((await tratarBoletos('POST', ['boletos', 'nao-existe', 'atualizar'], {}, ''))?.status).toBe(404)
  })

  it('a tela nunca recebe o segredo, o certificado nem a chave; trocar de banco com boleto vivo é recusado', async () => {
    await venderNoBoleto()
    const r = await tratarParametrosBoleto('GET', ['parametros-boleto', 'pb1'], new URLSearchParams(), {})
    const tela = (r!.corpo as { parametro: Record<string, unknown> }).parametro
    expect(JSON.stringify(tela)).not.toMatch(/segredo-de-teste|base64,/)
    expect(tela).toMatchObject({ integrado: true, faltas: [], clientSecretDefinido: true })
    const troca = await tratarParametrosBoleto('PUT', ['parametros-boleto', 'pb1'], new URLSearchParams(), { banco: 'itau' })
    expect(troca!.status).toBe(409)
    expect((memoria.banco.parametrosBoleto as Registro[])[0].banco).toBe('inter')
    // Arquivo errado no lugar da chave: recusado sem alterar o que estava salvo.
    const ruim = await tratarParametrosBoleto('PUT', ['parametros-boleto', 'pb1'], new URLSearchParams(), { chaveBase64: CERTIFICADO, nome: 'Outro nome' })
    expect(ruim!.status).toBe(400)
    expect((memoria.banco.parametrosBoleto as Registro[])[0]).toMatchObject({ nome: 'Inter', chaveBase64: CHAVE })
  })

  it('aviso do banco só é ativado pelo endereço público em https', async () => {
    const local = await tratarBoletos('POST', ['parametros-boleto', 'pb1', 'aviso-banco'], {}, 'https://localhost:3000')
    expect(local?.status).toBe(409)
    const ok = await tratarBoletos('POST', ['parametros-boleto', 'pb1', 'aviso-banco'], {}, 'https://erp.exemplo.com.br')
    expect(ok?.corpo).toMatchObject({ ok: true, avisoEndereco: 'https://erp.exemplo.com.br' })
    expect(String((memoria.banco.parametrosBoleto as Registro[])[0].avisoSegredo)).toHaveLength(48)
  })
})

describe('Conector do Banco Inter', () => {
  const cred: CredenciaisBoleto = { ambiente: 'homologacao', clientId: 'id', clientSecret: 'seg', certificadoPem: 'CERT', chavePem: 'KEY', contaCorrente: '123456' }
  const pedidoBase: PedidoDeBoleto = {
    seuNumero: 'CR00001',
    valor: 150.456,
    vencimento: '2027-01-10',
    diasAposVencimento: 90,
    multaPercentual: 2,
    jurosPercentualMes: 0,
    pagador: { cpfCnpj: '123.456.789-09', tipoPessoa: 'FISICA', nome: 'Fulano', endereco: 'Rua A', numero: '1', complemento: '', bairro: 'Centro', cidade: 'Brasília', uf: 'df', cep: '70000-000', email: '' },
  }

  function transporteFalso(respostas: (r: RequisicaoHttp) => { status: number; texto: string }) {
    const chamadas: RequisicaoHttp[] = []
    return {
      chamadas,
      conector: criarConectorInter(async (r) => {
        chamadas.push(r)
        if (r.url.endsWith('/oauth/v2/token')) return { status: 200, texto: JSON.stringify({ access_token: `tok-${chamadas.filter((c) => c.url.endsWith('/token')).length}`, expires_in: 3600 }) }
        return respostas(r)
      }),
    }
  }

  it('emite no sandbox com certificado, token reaproveitado e campos no formato do banco', async () => {
    const t = transporteFalso((r) => (r.metodo === 'POST' ? { status: 200, texto: '{"codigoSolicitacao":"abc"}' } : { status: 200, texto: '{"cobranca":{"situacao":"A_RECEBER"},"boleto":{"nossoNumero":"77","linhaDigitavel":"123"},"pix":{"pixCopiaECola":"pix"}}' }))
    expect(await t.conector.emitir(cred, pedidoBase)).toEqual({ idNoBanco: 'abc' })
    expect(await t.conector.consultar(cred, 'abc')).toMatchObject({ situacao: 'emitido', nossoNumero: '77', linhaDigitavel: '123', pixCopiaECola: 'pix' })
    const [token, emissao, consulta] = t.chamadas
    expect(t.chamadas).toHaveLength(3) // um token só para as duas chamadas
    expect(token).toMatchObject({ url: 'https://cdpj-sandbox.partners.uatinter.co/oauth/v2/token', certificadoPem: 'CERT', chavePem: 'KEY' })
    expect(token.corpo).toContain('scope=boleto-cobranca.read+boleto-cobranca.write')
    expect(emissao.cabecalhos).toMatchObject({ Authorization: 'Bearer tok-1', 'x-conta-corrente': '123456' })
    expect(JSON.parse(emissao.corpo!)).toEqual({
      seuNumero: 'CR00001',
      valorNominal: 150.46,
      dataVencimento: '2027-01-10',
      numDiasAgenda: 60,
      pagador: { cpfCnpj: '12345678909', tipoPessoa: 'FISICA', nome: 'Fulano', endereco: 'Rua A', numero: '1', complemento: '', bairro: 'Centro', cidade: 'Brasília', uf: 'DF', cep: '70000000' },
      multa: { codigo: 'PERCENTUAL', taxa: 2 },
    })
    expect(consulta.url).toBe('https://cdpj-sandbox.partners.uatinter.co/cobranca/v3/cobrancas/abc')
  })

  it('produção usa o endereço de produção; token recusado é pedido de novo uma vez', async () => {
    let primeira = true
    const t = transporteFalso(() => {
      if (primeira) {
        primeira = false
        return { status: 401, texto: '' }
      }
      return { status: 200, texto: '{"pdf":"JVBERg=="}' }
    })
    expect((await t.conector.pdf({ ...cred, ambiente: 'producao' }, 'abc')).toString()).toBe('%PDF')
    expect(t.chamadas.map((c) => c.url.replace('https://cdpj.partners.bancointer.com.br', ''))).toEqual(['/oauth/v2/token', '/cobranca/v3/cobrancas/abc/pdf', '/oauth/v2/token', '/cobranca/v3/cobrancas/abc/pdf'])
  })

  it('erro do banco vira frase com o que ele recusou', async () => {
    const t = transporteFalso(() => ({ status: 400, texto: '{"title":"Requisição inválida","detail":"Dados inválidos","violacoes":[{"razao":"CEP inválido","propriedade":"pagador.cep"}]}' }))
    await expect(t.conector.emitir(cred, pedidoBase)).rejects.toThrow('O Inter recusou o pedido (400): Dados inválidos — pagador.cep: CEP inválido.')
    expect(mensagemDoErroInter(403, '')).toMatch(/Confira o Client ID/)
    expect(mensagemDoErroInter(503, '')).toMatch(/fora do ar/)
  })

  it('localizar ignora boleto cancelado e acha o vivo; teste de conexão aceita 404 do aviso', async () => {
    const t = transporteFalso((r) =>
      r.url.includes('/webhook')
        ? { status: 404, texto: '' }
        : {
            status: 200,
            texto: JSON.stringify({
              cobrancas: [
                { cobranca: { codigoSolicitacao: 'velho', seuNumero: 'CR00001', situacao: 'CANCELADO' } },
                { cobranca: { codigoSolicitacao: 'outro', seuNumero: 'CR00002', situacao: 'A_RECEBER' } },
                { cobranca: { codigoSolicitacao: 'vivo', seuNumero: 'CR00001', situacao: 'A_RECEBER' } },
              ],
            }),
          }
    )
    expect(await t.conector.localizar(cred, 'CR00001', '2027-01-10')).toBe('vivo')
    expect(await t.conector.testar(cred)).toMatch(/Homologação \(sandbox\)/)
  })
})
