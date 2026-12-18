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

import { buscarExtratoNoBanco, saldoNoBanco, situacaoDoExtratoDoBanco, testarExtratoDoParametro, tratarExtratoDoBanco } from '@/lib/servidor/extrato-banco'
import { tratarParametrosBoleto } from '@/lib/servidor/recebimento'
import { tratarConciliacao } from '@/lib/servidor/conciliacao-bancaria'
import { trocarConectorExtratoParaTeste } from '@/lib/servidor/boleto-bancos'
import { criarConectorExtratoInter } from '@/lib/servidor/boleto-bancos/inter'
import { ErroBancoBoleto, type ConectorExtrato, type LancamentoNoBanco, type RequisicaoHttp } from '@/lib/servidor/boleto-bancos/tipos'

const arquivo = (texto: string) => `data:application/octet-stream;base64,${Buffer.from(texto).toString('base64')}`
const CERTIFICADO = arquivo('-----BEGIN CERTIFICATE-----\nteste\n-----END CERTIFICATE-----')
const CHAVE = arquivo(`-----BEGIN ${'PRIVATE'} KEY-----\nteste\n-----END ${'PRIVATE'} KEY-----`)

function bancoBase(extra: Record<string, unknown> = {}): Banco {
  return {
    contas: [
      { id: 'conta-inter', nome: 'Inter - Movimento', tipo: 'bancaria', ativo: true },
      { id: 'conta-itau', nome: 'Itaú', tipo: 'bancaria', ativo: true },
    ],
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
        extratoAtivo: true,
        extratoContaId: 'conta-inter',
        ...extra,
      },
    ],
    linhasExtrato: [],
    extratosBancarios: [],
    movimentacoesFinanceiras: [],
  } as unknown as Banco
}

const linhas = () => memoria.banco.linhasExtrato as Registro[]
const extratos = () => memoria.banco.extratosBancarios as Registro[]
const LANCAMENTOS: LancamentoNoBanco[] = [
  { idNoBanco: 'T1', data: '2026-12-01', historico: 'Pix recebido - Padaria Boa', documento: null, valor: 150 },
  { idNoBanco: 'T2', data: '2026-12-02', historico: 'Tarifa', documento: null, valor: -9.9 },
]

let pedidos: { de: string; ate: string }[]
let devolver: LancamentoNoBanco[]
let falhar: Error | null
let desfazer: () => void

beforeEach(() => {
  memoria.banco = bancoBase()
  pedidos = []
  devolver = LANCAMENTOS
  falhar = null
  const conector: ConectorExtrato = {
    banco: 'inter',
    nome: 'Banco Inter',
    diasMaximos: 90,
    async saldo() {
      if (falhar) throw falhar
      return { disponivel: 1234.56, bloqueado: 10 }
    },
    async extrato(_c, de, ate) {
      if (falhar) throw falhar
      pedidos.push({ de, ate })
      return devolver
    },
  }
  desfazer = trocarConectorExtratoParaTeste('inter', conector)
  vi.useFakeTimers({ now: new Date('2026-12-11T15:00:00Z'), toFake: ['Date'] })
})
afterEach(() => {
  desfazer()
  vi.useRealTimers()
})

describe('Extrato e saldo pelo banco', () => {
  it('só fica ligado com banco escolhido, credenciais e a conta do sistema', () => {
    expect(situacaoDoExtratoDoBanco(memoria.banco as Banco)).toMatchObject({ ativo: true, bancoNome: 'Banco Inter', contaEmpresaId: 'conta-inter' })
    expect(situacaoDoExtratoDoBanco(bancoBase({ extratoAtivo: false }))).toMatchObject({ ativo: false, motivo: '' })
    expect(situacaoDoExtratoDoBanco(bancoBase({ ativo: false }))).toMatchObject({ ativo: false, motivo: '' })
    expect(situacaoDoExtratoDoBanco(bancoBase({ extratoContaId: null })).motivo).toContain('conta do sistema')
    expect(situacaoDoExtratoDoBanco(bancoBase({ extratoContaId: 'apagada' })).motivo).toContain('não existe mais')
    expect(situacaoDoExtratoDoBanco(bancoBase({ clientSecret: '' })).motivo).toContain('Client Secret')
  })

  it('traz os lançamentos do banco para a conciliação da conta, com o sinal certo', async () => {
    const r = await buscarExtratoNoBanco({ dataDe: '2026-12-01', dataAte: '2026-12-10' }, 'Financeiro')
    expect(r.status).toBe(201)
    expect(r.corpo).toMatchObject({ importadas: 2, duplicadas: 0, noBanco: 2, contaEmpresaId: 'conta-inter' })
    expect(pedidos).toEqual([{ de: '2026-12-01', ate: '2026-12-10' }])
    expect(linhas().map((l) => [l.contaEmpresaId, l.data, l.valor, l.historico])).toEqual([
      ['conta-inter', '2026-12-01', 150, 'Pix recebido - Padaria Boa'],
      ['conta-inter', '2026-12-02', -9.9, 'Tarifa'],
    ])
    expect(extratos()[0]).toMatchObject({ origem: 'banco', arquivo: 'Banco Inter (01/12/2026 a 10/12/2026)', usuario: 'Financeiro', linhas: 2, periodoDe: '2026-12-01', periodoAte: '2026-12-02' })
    // A tela da conciliação enxerga as linhas como as de um arquivo importado.
    const tela = tratarConciliacao(memoria.banco as Banco, 'GET', ['conciliacao-bancaria'], new URLSearchParams('contaEmpresaId=conta-inter&dataDe=2026-12-01&dataAte=2026-12-31'), {}, { id: 'u1' }).corpo as { extrato: { total: number } }
    expect(tela.extrato.total).toBe(2)
  })

  it('buscar de novo não repete o que já veio; só entra o que é novo', async () => {
    await buscarExtratoNoBanco({ dataDe: '2026-12-01', dataAte: '2026-12-10' }, 'Financeiro')
    const repetida = await buscarExtratoNoBanco({ dataDe: '2026-12-01', dataAte: '2026-12-10' }, 'Financeiro')
    expect(repetida.status).toBe(200)
    expect(repetida.corpo).toMatchObject({ importadas: 0, duplicadas: 2, extratoId: null })
    expect(extratos()).toHaveLength(1)
    devolver = [...LANCAMENTOS, { idNoBanco: 'T3', data: '2026-12-05', historico: 'Pix enviado', documento: null, valor: -40 }]
    expect((await buscarExtratoNoBanco({ dataDe: '2026-12-01', dataAte: '2026-12-10' }, 'Financeiro')).corpo).toMatchObject({ importadas: 1, duplicadas: 2 })
    expect(linhas()).toHaveLength(3)
  })

  it('sem identificação do banco, dois lançamentos iguais no mesmo dia continuam sendo dois', async () => {
    devolver = [
      { idNoBanco: '', data: '2026-12-03', historico: 'Tarifa Pix', documento: null, valor: -1.5 },
      { idNoBanco: '', data: '2026-12-03', historico: 'Tarifa Pix', documento: null, valor: -1.5 },
    ]
    expect((await buscarExtratoNoBanco({ dataDe: '2026-12-03', dataAte: '2026-12-03' }, 'F')).corpo).toMatchObject({ importadas: 2 })
    expect((await buscarExtratoNoBanco({ dataDe: '2026-12-03', dataAte: '2026-12-03' }, 'F')).corpo).toMatchObject({ importadas: 0, duplicadas: 2 })
  })

  it('recusa período inválido, longo demais, serviço desligado e erro do banco (sem gravar nada)', async () => {
    const msg = async (corpo: Record<string, unknown>) => ((await buscarExtratoNoBanco(corpo, 'F')).corpo as { mensagem: string }).mensagem
    expect(await msg({ dataDe: '', dataAte: '2026-12-10' })).toContain('data inicial')
    expect(await msg({ dataDe: '2026-12-10', dataAte: '2026-12-01' })).toContain('depois da data final')
    expect(await msg({ dataDe: '2026-12-20', dataAte: '2026-12-25' })).toContain('ainda não começou')
    expect(await msg({ dataDe: '2026-08-01', dataAte: '2026-12-10' })).toContain('até 90 dias')
    expect(pedidos).toHaveLength(0)
    // Período que passa de hoje é buscado só até hoje (11/12/2026 no relógio do teste).
    await buscarExtratoNoBanco({ dataDe: '2026-12-01', dataAte: '2026-12-31' }, 'F')
    expect(pedidos).toEqual([{ de: '2026-12-01', ate: '2026-12-11' }])
    memoria.banco = bancoBase()
    pedidos = []
    falhar = new ErroBancoBoleto('O Inter recusou o acesso (403).', 403)
    const recusa = await buscarExtratoNoBanco({ dataDe: '2026-12-01', dataAte: '2026-12-10' }, 'F')
    expect(recusa.status).toBe(502)
    expect((recusa.corpo as { mensagem: string }).mensagem).toContain('403')
    expect((await saldoNoBanco()).status).toBe(502)
    falhar = null
    memoria.banco = bancoBase({ extratoAtivo: false })
    expect((await buscarExtratoNoBanco({ dataDe: '2026-12-01', dataAte: '2026-12-10' }, 'F')).status).toBe(409)
    expect((await saldoNoBanco()).status).toBe(409)
    expect(linhas()).toHaveLength(0)
  })

  it('período sem lançamentos no banco não cria extrato vazio', async () => {
    devolver = []
    const r = await buscarExtratoNoBanco({ dataDe: '2026-12-01', dataAte: '2026-12-10' }, 'F')
    expect(r.corpo).toMatchObject({ importadas: 0, noBanco: 0 })
    expect(extratos()).toHaveLength(0)
  })

  it('rotas: situação, saldo e teste da conexão', async () => {
    const usuario = { id: 'u1', nome: 'Financeiro' }
    expect((await tratarExtratoDoBanco('GET', ['conciliacao-bancaria', 'banco'], {}, usuario)).corpo).toEqual({ ativo: true, motivo: '', bancoNome: 'Banco Inter', contaEmpresaId: 'conta-inter' })
    expect((await tratarExtratoDoBanco('GET', ['conciliacao-bancaria', 'banco', 'saldo'], {}, usuario)).corpo).toMatchObject({ saldo: { disponivel: 1234.56, bloqueado: 10, contaEmpresaId: 'conta-inter' } })
    expect((await tratarExtratoDoBanco('POST', ['conciliacao-bancaria', 'banco', 'extrato'], { dataDe: '2026-12-01', dataAte: '2026-12-10' }, usuario)).status).toBe(201)
    expect(extratos()[0].usuario).toBe('Financeiro')
    expect((await tratarExtratoDoBanco('DELETE', ['conciliacao-bancaria', 'banco'], {}, usuario)).status).toBe(404)
    const teste = (await testarExtratoDoParametro('pb1')).corpo as { sucesso: boolean; mensagem: string }
    expect(teste.sucesso).toBe(true)
    expect(teste.mensagem).toContain('1.234,56')
    memoria.banco = bancoBase({ certificadoBase64: '' })
    expect((await testarExtratoDoParametro('pb1')).corpo).toMatchObject({ sucesso: false, mensagem: expect.stringContaining('certificado') })
    expect((await testarExtratoDoParametro('nao-existe')).status).toBe(404)
  })

  it('tela Bancos: o extrato liga por banco conectado, cada um na conta do sistema dele', async () => {
    const servico = async (corpo: Record<string, unknown>) => tratarParametrosBoleto('PUT', ['parametros-boleto', 'servicos'], new URLSearchParams(), corpo)
    const lista = memoria.banco.parametrosBoleto as Registro[]
    const situacao = (contaId: string) => situacaoDoExtratoDoBanco(memoria.banco as Banco, contaId)
    lista.push({ ...lista[0], id: 'pb2', nome: 'Inter filial', padrao: false, extratoAtivo: false, extratoContaId: null })
    // Sem conta no cadastro do banco, o extrato dele não liga.
    expect(((await servico({ servico: 'extrato', parametroId: 'pb2' }))?.corpo as { mensagem: string }).mensagem).toContain('conta do sistema')
    expect(lista.map((p) => p.extratoAtivo)).toEqual([true, false])
    // Com a conta, ligar o segundo não desliga o primeiro.
    await tratarParametrosBoleto('PUT', ['parametros-boleto', 'pb2'], new URLSearchParams(), { contaId: 'conta-itau' })
    expect((await servico({ servico: 'extrato', parametroId: 'pb2' }))?.status ?? 200).toBeLessThan(400)
    expect(lista.map((p) => [p.extratoAtivo, p.extratoContaId])).toEqual([[true, 'conta-inter'], [true, 'conta-itau']])
    expect(situacao('conta-itau')).toMatchObject({ ativo: true, contaEmpresaId: 'conta-itau' })
    expect(situacao('conta-itau').parametro?.id).toBe('pb2')
    expect(situacao('conta-inter').parametro?.id).toBe('pb1')
    expect(situacao('conta-sem-banco')).toMatchObject({ ativo: false, motivo: '' })
    const tela = (await tratarParametrosBoleto('GET', ['parametros-boleto', 'pb2'], new URLSearchParams(), {}))?.corpo as { parametro: Record<string, unknown> }
    expect(tela.parametro).toMatchObject({ extratoAtivo: true, extratoContaId: 'conta-itau', contaId: 'conta-itau', contaNome: 'Itaú', extratoDisponivel: true, extratoFaltas: [] })
    // Cada conta busca no seu banco.
    const usuario = { id: 'u1', nome: 'Financeiro' }
    expect((await tratarExtratoDoBanco('GET', ['conciliacao-bancaria', 'banco', 'saldo'], {}, usuario, 'conta-itau')).corpo).toMatchObject({ saldo: { contaEmpresaId: 'conta-itau' } })
    const r = await buscarExtratoNoBanco({ dataDe: '2026-12-01', dataAte: '2026-12-10', contaEmpresaId: 'conta-itau' }, 'Financeiro')
    expect(r.corpo).toMatchObject({ contaEmpresaId: 'conta-itau' })
    expect((await buscarExtratoNoBanco({ dataDe: '2026-12-01', dataAte: '2026-12-10', contaEmpresaId: 'conta-sem-banco' }, 'F')).status).toBe(409)
    // Desligar um não mexe no outro; "não usar" não existe mais para o extrato.
    await servico({ servico: 'extrato', parametroId: 'pb2', ativo: false })
    expect(lista.map((p) => p.extratoAtivo)).toEqual([true, false])
    expect(situacao('conta-itau').ativo).toBe(false)
    expect((await servico({ servico: 'extrato', parametroId: null }))?.status ?? 400).toBe(400)
  })
})
describe('Conector de extrato do Banco Inter', () => {
  const credenciais = { ambiente: 'producao' as const, clientId: 'id', clientSecret: 'segredo', certificadoPem: 'cert', chavePem: 'chave', contaCorrente: '' }

  function transporteFalso(responder: (r: RequisicaoHttp, url: URL) => { status: number; corpo: unknown }) {
    const chamadas: RequisicaoHttp[] = []
    const transporte = async (r: RequisicaoHttp) => {
      chamadas.push(r)
      const url = new URL(r.url)
      const resposta = url.pathname === '/oauth/v2/token' ? { status: 200, corpo: { access_token: 'token-extrato', expires_in: 3600 } } : responder(r, url)
      return { status: resposta.status, texto: JSON.stringify(resposta.corpo) }
    }
    return { chamadas, transporte }
  }

  it('pede o token com a permissão de extrato e lê o saldo com os bloqueios somados', async () => {
    const { chamadas, transporte } = transporteFalso(() => ({ status: 200, corpo: { disponivel: 1500.25, bloqueadoCheque: 10, bloqueadoJudicialmente: 5.5, bloqueadoAdministrativo: 0, limite: 0 } }))
    expect(await criarConectorExtratoInter(transporte).saldo(credenciais, '2026-12-11')).toEqual({ disponivel: 1500.25, bloqueado: 15.5 })
    expect(new URLSearchParams(chamadas[0].corpo).get('scope')).toBe('extrato.read')
    expect(chamadas[1].url).toBe('https://cdpj.partners.bancointer.com.br/banking/v2/saldo?dataSaldo=2026-12-11')
    expect(chamadas[1].cabecalhos?.Authorization).toBe('Bearer token-extrato')
    expect(chamadas[1].certificadoPem).toBe('cert')
  })

  it('lê o extrato completo página a página: crédito positivo, débito negativo', async () => {
    const paginas = [
      { totalPaginas: 2, ultimaPagina: false, transacoes: [
        { idTransacao: 'A1', dataTransacao: '2026-12-01', tipoOperacao: 'C', tipoTransacao: 'PIX', valor: '150.00', titulo: 'Pix recebido', descricao: 'Padaria Boa' },
        { idTransacao: 'A2', dataTransacao: '2026-12-02T10:00:00', tipoOperacao: 'D', tipoTransacao: 'PAGAMENTO', valor: '9.90', titulo: 'Tarifa', descricao: '' },
      ] },
      { totalPaginas: 2, ultimaPagina: true, transacoes: [
        { idTransacao: 'A3', dataTransacao: '2026-12-03', tipoOperacao: 'D', valor: 40, titulo: '', descricao: '', tipoTransacao: 'PIX' },
        { idTransacao: 'A4', dataTransacao: 'sem data', tipoOperacao: 'C', valor: '1.00' },
      ] },
    ]
    const { chamadas, transporte } = transporteFalso((_r, url) => ({ status: 200, corpo: paginas[Number(url.searchParams.get('pagina'))] }))
    const lancamentos = await criarConectorExtratoInter(transporte).extrato(credenciais, '2026-12-01', '2026-12-10')
    expect(lancamentos).toEqual([
      { idNoBanco: 'A1', data: '2026-12-01', historico: 'Pix recebido - Padaria Boa', documento: null, valor: 150 },
      { idNoBanco: 'A2', data: '2026-12-02', historico: 'Tarifa', documento: null, valor: -9.9 },
      { idNoBanco: 'A3', data: '2026-12-03', historico: 'PIX', documento: null, valor: -40 },
    ])
    expect(chamadas.filter((c) => c.url.includes('/extrato/completo')).map((c) => new URL(c.url).search)).toEqual([
      '?dataInicio=2026-12-01&dataFim=2026-12-10&pagina=0',
      '?dataInicio=2026-12-01&dataFim=2026-12-10&pagina=1',
    ])
  })

  it('se o banco não tiver o extrato completo, usa o simples', async () => {
    const { transporte } = transporteFalso((_r, url) =>
      url.pathname.endsWith('/completo')
        ? { status: 404, corpo: { title: 'Not Found' } }
        : { status: 200, corpo: { transacoes: [{ dataEntrada: '2026-12-04', tipoOperacao: 'C', valor: '20.00', titulo: 'Depósito', descricao: 'Boleto' }] } }
    )
    expect(await criarConectorExtratoInter(transporte).extrato(credenciais, '2026-12-01', '2026-12-10')).toEqual([
      { idNoBanco: '', data: '2026-12-04', historico: 'Depósito - Boleto', documento: null, valor: 20 },
    ])
  })

  it('sem a permissão de extrato, a mensagem diz qual permissão marcar', async () => {
    const transporte = async () => ({ status: 403, texto: JSON.stringify({ error_description: 'scope não autorizado' }) })
    await expect(criarConectorExtratoInter(transporte).saldo(credenciais, '2026-12-11')).rejects.toThrow(/permissão de Extrato/)
  })
})
