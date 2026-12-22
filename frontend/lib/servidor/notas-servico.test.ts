// @vitest-environment node
/** Notas de serviço (NFS-e Nacional) da Focus à conta a pagar, pela API, com a Focus simulada: nada sai para a internet. */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { NextRequest } from 'next/server'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

type Rota = (req: NextRequest, contexto: { params: Promise<{ rota: string[] }> }) => Promise<Response>
type Linha = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any

const TOKEN = 'token-de-producao-de-teste-123'
const CNPJ = '11222333000181'
const PRESTADOR = '12345678000195'
const chave = (n: number) => `31062001${PRESTADOR}`.padEnd(40, '0') + String(n).padStart(10, '0')

const xmlNfse = (n: number, e: { toma?: string; servico?: string; liquido?: string; federais?: string; issRetido?: string; retido?: string; prest?: string } = {}) => `<?xml version="1.0"?>
<NFSe xmlns="http://www.sped.fazenda.gov.br/nfse" versao="1.00"><infNFSe Id="NFS${chave(n)}"><nNFSe>${n}</nNFSe><dhProc>2026-12-10T10:05:00-03:00</dhProc>
<emit><CNPJ>${PRESTADOR}</CNPJ><xNome>Contábil &amp; Filhos</xNome></emit>
<valores><vISSQN>20.00</vISSQN>${e.retido ? `<vTotalRet>${e.retido}</vTotalRet>` : ''}<vLiq>${e.liquido ?? '1000.00'}</vLiq></valores>
<DPS versao="1.00"><infDPS Id="DPS1"><dhEmi>2026-12-10T10:00:00-03:00</dhEmi><dCompet>2026-12-01</dCompet>
<prest>${e.prest ?? `<CNPJ>${PRESTADOR}</CNPJ>`}</prest><toma><CNPJ>${e.toma ?? CNPJ}</CNPJ><xNome>Empresa</xNome></toma>
<serv><cServ><cTribNac>171901</cTribNac><xDescServ>Honorários contábeis</xDescServ></cServ></serv>
<valores><vServPrest><vServ>${e.servico ?? '1000.00'}</vServ></vServPrest><trib><tribMun><tpRetISSQN>${e.issRetido ?? '1'}</tpRetISSQN></tribMun><tribFed>${e.federais ?? ''}</tribFed></trib></valores>
</infDPS></DPS></infNFSe></NFSe>`

const pastaOriginal = process.cwd()
let pasta = ''
let api: { GET: Rota; POST: Rota }
let motor: typeof import('./notas-servico')
const db = () => path.join(pasta, 'dados', 'db.json')
const banco = () => JSON.parse(readFileSync(db(), 'utf8')) as Linha
const salvarBanco = (b: Linha) => writeFileSync(db(), JSON.stringify(b))
const montar = (partes: Linha) => salvarBanco({ ...banco(), ...partes })

function gravar() {
  const criadaEm = new Date().toISOString()
  salvarBanco({
    usuarios: [], papeis: [], fornecedores: [], produtos: [], contasAPagar: [], recebimentosCompra: [],
    empresas: [{ id: 'e1', name: 'Empresa teste', cnpj: '11.222.333/0001-81', active: true }],
    planosFinanceiros: [{ id: 'ps', codigo: '2.3.1', nome: 'Contabilidade' }, { id: 'pr', codigo: '1.1.1', nome: 'Venda' }],
    cargos: [
      { id: 'cg-admin', nome: 'Administrador', acesso: { administrador: true, paginas: [], permissoes: [] } },
      { id: 'cg-fin', nome: 'Financeiro', acesso: { administrador: false, paginas: ['contas-a-pagar'], permissoes: ['financeiro:view', 'financeiro:create', 'financeiro:edit'], bloqueios: [] } },
      { id: 'cg-ver', nome: 'Consulta', acesso: { administrador: false, paginas: ['contas-a-pagar'], permissoes: ['financeiro:view'], bloqueios: [] } },
      { id: 'cg-comp', nome: 'Compras', acesso: { administrador: false, paginas: ['entrada-notas'], permissoes: ['compras:view', 'compras:edit'], bloqueios: [] } },
    ],
    funcionarios: [['adm', 'cg-admin'], ['fin', 'cg-fin'], ['ver', 'cg-ver'], ['comp', 'cg-comp']].map(([id, cargoId]) => ({ id, nome: `Pessoa ${id}`, cargoId, ativo: true, acesso: { habilitado: true } })),
    sessoes: Object.fromEntries(['adm', 'fin', 'ver', 'comp'].map((id) => [`tk-${id}`, { pessoaId: id, criadaEm }])),
    focusNfe: { apiToken: 'token-de-homologacao', homologacao: true, recebidas: { tokenProducao: TOKEN, ligada: false, desde: '2026-12-01' }, nfses: { ligada: true, desde: '2026-12-01', versao: 0 } },
  })
}

let naFocus: Linha[] = []
let xmls: Record<string, string> = {}
let chamadas: { metodo: string; url: string }[] = []
const resp = (corpo: unknown, status = 200) => new Response(typeof corpo === 'string' ? corpo : JSON.stringify(corpo), { status })
const resumo = (n: number, extra: Linha = {}): Linha => ({
  chave_nfse: chave(n), nome_prestador: 'Contábil & Filhos', documento_prestador: PRESTADOR, valor_total: '1000.00', data_emissao: '2026-12-10T10:00:00-03:00', situacao: 'autorizado', versao: n, ...extra,
})
function focusSimulada(entrada: unknown, opcoes?: { method?: string }) {
  const url = new URL(String(entrada))
  chamadas.push({ metodo: opcoes?.method ?? 'GET', url: String(entrada) })
  if (url.pathname === '/v2/nfsens_recebidas') return Promise.resolve(resp(naFocus.filter((n) => n.versao > Number(url.searchParams.get('versao') ?? 0))))
  const pedida = /nfsens_recebidas\/(\d+)\.xml$/.exec(url.pathname)?.[1] ?? ''
  return Promise.resolve(xmls[pedida] ? resp(xmls[pedida]) : resp({}, 404))
}
const naLista = (n: number, xml = xmlNfse(n), extra: Linha = {}) => {
  naFocus.push(resumo(n, extra))
  xmls[chave(n)] = xml
}

async function chamar(metodo: 'GET' | 'POST', caminho: string, corpo: Linha = {}, token = 'tk-fin') {
  const req = new NextRequest(`http://localhost/api${caminho}`, {
    method: metodo,
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    ...(metodo === 'POST' ? { body: JSON.stringify(corpo) } : {}),
  })
  const r = await api[metodo](req, { params: Promise.resolve({ rota: caminho.split('/').filter(Boolean) }) })
  const json = ((await r.json().catch(() => null)) ?? {}) as Linha
  return { status: r.status, json, mensagem: String(json.mensagem ?? '') }
}
const CONFIG = '/focus-nfe/recebidas/nfses'
const lista = async () => (await chamar('GET', '/notas-servico')).json
const unica = async () => (await lista()).notas[0] as Linha
const lancar = async (extra: Linha = {}, token?: string) => chamar('POST', `/notas-servico/${banco().nfsesFocusRecebidas[0].id}/lancar`, { vencimento: '2027-01-10', planoFinanceiroId: 'ps', ...extra }, token)

beforeAll(async () => {
  pasta = mkdtempSync(path.join(tmpdir(), 'erp-nfse-teste-'))
  mkdirSync(path.join(pasta, 'dados'))
  gravar()
  process.chdir(pasta)
  api = (await import('@/app/api/[...rota]/route')) as unknown as typeof api
  motor = await import('./notas-servico')
}, 120_000)
afterAll(() => {
  process.chdir(pastaOriginal)
  rmSync(pasta, { recursive: true, force: true })
})
beforeEach(() => {
  naFocus = []
  xmls = {}
  chamadas = []
  gravar()
  vi.stubGlobal('fetch', vi.fn(focusSimulada))
})
afterEach(() => vi.unstubAllGlobals())

describe('leitura do XML da NFS-e', () => {
  it('lê prestador, tomador, serviço e valores; sem retenção, paga o valor cheio', () => {
    expect(motor.lerXmlNfse(xmlNfse(7))).toMatchObject({
      chave: chave(7), numero: '7', prestadorNome: 'Contábil & Filhos', prestadorDocumento: PRESTADOR, tomadorDocumento: CNPJ,
      descricao: 'Honorários contábeis', competencia: '2026-12-01', valorServico: 1000, valorLiquido: 1000, totalRetido: 0, retencoes: [],
    })
    expect(motor.lerXmlNfse('<nfeProc/>')).toBeNull()
  })

  it('separa as retenções; sem o líquido na nota, desconta o total retido', () => {
    const federais = '<vRetCP>110.00</vRetCP><vRetIRRF>15.00</vRetIRRF><vRetCSLL>46.50</vRetCSLL>'
    const lida = motor.lerXmlNfse(xmlNfse(1, { federais, issRetido: '2', retido: '200.00', liquido: '' }))!
    expect(lida.retencoes).toEqual([
      { imposto: 'ISS', valor: 20 }, { imposto: 'INSS', valor: 110 }, { imposto: 'IRRF', valor: 15 }, { imposto: 'PIS/COFINS/CSLL', valor: 46.5 }, { imposto: 'Outras retenções', valor: 8.5 },
    ])
    expect(lida).toMatchObject({ totalRetido: 200, valorLiquido: 800 })
  })

  it('nota emitida pelo tomador: vale o prestador, e não quem emitiu', () => {
    const lida = motor.lerXmlNfse(xmlNfse(1, { prest: '<CPF>12345678909</CPF><xNome>Autônomo</xNome>' }))
    expect(lida).toMatchObject({ prestadorDocumento: '12345678909', prestadorNome: 'Autônomo' })
  })
})

describe('da busca à conta a pagar', () => {
  it('só consulta a Focus e não lança nada sozinho; a nota vira pendência', async () => {
    naLista(1)
    await motor.buscarNfses()
    expect(chamadas.map((c) => c.metodo)).toEqual(['GET', 'GET'])
    expect(chamadas[0].url).toContain(`/v2/nfsens_recebidas?cnpj=${CNPJ}`)
    expect(await unica()).toMatchObject({ situacao: 'lancar', numero: '1', valorLiquido: 1000, sugestao: { vencimento: '', planoFinanceiroId: '', prestadorCadastrado: false, parecidas: [] } })
    expect(banco().contasAPagar).toEqual([])
    const { calcularPendencias } = await import('./pendencias')
    expect(calcularPendencias(banco() as never).find((p) => p.tipo === 'nota_servico')).toMatchObject({ telas: ['contas-a-pagar'], titulo: expect.stringContaining('1 nota') })
  })

  it('conferida: cria uma conta do líquido, com as retenções escritas, e não repete', async () => {
    montar({ fornecedores: [{ id: 'f1', razaoSocial: 'Contábil Ltda', cnpj: '12.345.678/0001-95', planosFinanceirosIds: ['ps'] }] })
    naLista(1, xmlNfse(1, { federais: '<vRetIRRF>15.00</vRetIRRF>', retido: '15.00', liquido: '985.00' }))
    await motor.buscarNfses()
    expect((await unica()).sugestao).toMatchObject({ prestadorCadastrado: true, planoFinanceiroId: 'ps' })
    expect((await lancar({ vencimento: '2027-02-30' })).status).toBe(400)
    for (const errado of ['0206-01-10', '2206-01-10']) expect((await lancar({ vencimento: errado })).status).toBe(400)
    expect((await lancar({ planoFinanceiroId: '' })).status).toBe(400)
    expect((await lancar({ planoFinanceiroId: 'pr' })).status).toBe(400)
    expect((await lista()).planos).toEqual([{ id: 'ps', codigo: '2.3.1', nome: 'Contabilidade' }])
    const r = await lancar()
    expect(r).toMatchObject({ status: 200, mensagem: expect.stringContaining('10/01/2027') })
    expect(banco().contasAPagar).toEqual([
      expect.objectContaining({ origem: 'nfse', pessoaId: 'f1', valorTotal: 985, saldoDevedor: 985, status: 'aberto', vencimento: '2027-01-10', dataEmissao: '2026-12-10', numeroDocumento: 'NFS-e 1', planoFinanceiroId: 'ps', observacao: expect.stringMatching(/IRRF.*15,00.*à parte/) }),
    ])
    expect(await unica()).toMatchObject({ situacao: 'lancada', contaCodigo: r.json.notas[0].contaCodigo })
    expect((await lancar()).status).toBe(409)
    expect(banco().contasAPagar).toHaveLength(1)
  })

  it('conta do mesmo prestador e valor já lançada à mão: só cria se a pessoa confirmar; ou marca para não lançar', async () => {
    montar({ contasAPagar: [{ id: 'c1', codigo: 'CP00009', origem: 'manual', status: 'pago', valorTotal: 1000, vencimento: '2026-12-20', pessoa: { documento: '12.345.678/0001-95' } }] })
    naLista(1)
    await motor.buscarNfses()
    expect((await unica()).sugestao.parecidas).toEqual([{ codigo: 'CP00009', valor: 1000, vencimento: '2026-12-20' }])
    expect(await lancar()).toMatchObject({ status: 409, mensagem: expect.stringContaining('CP00009') })
    const id = banco().nfsesFocusRecebidas[0].id
    expect((await chamar('POST', `/notas-servico/${id}/dispensar`, { motivo: 'x' })).status).toBe(400)
    expect((await chamar('POST', `/notas-servico/${id}/dispensar`, { motivo: 'já lançada à mão' })).status).toBe(200)
    expect(await unica()).toMatchObject({ situacao: 'dispensada', explicacao: expect.stringContaining('já lançada à mão') })
    expect((await lancar({ confirmarRepetida: true })).status).toBe(409)
    await chamar('POST', `/notas-servico/${id}/reabrir`)
    expect((await lancar({ confirmarRepetida: true })).status).toBe(200)
    expect(banco().contasAPagar).toHaveLength(2)
  })

  it('despesa recorrente: traz vencimento e plano dela, e a agenda passa a mostrar que chegou', async () => {
    montar({
      fornecedores: [{ id: 'f1', razaoSocial: 'Contábil Ltda', cnpj: PRESTADOR }],
      recorrenciasFinanceiras: [{ id: 'r1', descricao: 'Contador', fornecedorPessoaId: 'f1', planoFinanceiroId: 'ps', valor: 1000, toleranciaPercentual: 0, periodicidade: 'mensal', diaVencimento: 15, competenciaInicio: '2026-01', competenciaFim: null, ativo: true }],
    })
    naLista(1)
    naLista(2)
    await motor.buscarNfses()
    expect((await lista()).notas.map((n: Linha) => n.sugestao.recorrencia)).toEqual(['Contador', 'Contador'])
    expect((await unica()).sugestao).toMatchObject({ vencimento: '2026-12-15', planoFinanceiroId: 'ps' })
    const { agendaDoMes } = await import('./recorrencias-financeiras')
    const agenda = () => agendaDoMes(banco() as never, '2026-12', new Date(2026, 11, 22)).itens[0]
    expect(agenda().situacao).toBe('atrasada')
    await lancar()
    expect(agenda()).toMatchObject({ situacao: 'chegou', numeroNota: 'NFS-e 1', valorNota: 1000, contaCodigo: banco().contasAPagar[0].codigo })
    // A segunda nota do mês já não é a da recorrência, e o valor igual pede confirmação.
    expect((await lista()).notas.find((n: Linha) => n.situacao === 'lancar').sugestao).toMatchObject({ recorrencia: null, parecidas: [expect.anything()] })
  })

  it('cancelada ou substituída: sai da lista; se já tinha conta, avisa', async () => {
    naLista(1)
    naLista(2, xmlNfse(2), { situacao: 'cancelado' })
    naLista(3, xmlNfse(3, { toma: '55666777000188' }))
    await motor.buscarNfses()
    expect((await lista()).totais).toMatchObject({ lancar: 1, fora: 2 })
    await lancar()
    naFocus.push(resumo(1, { versao: 9, situacao: 'substituido' }))
    await motor.buscarNfses()
    expect(await unica()).toMatchObject({ situacao: 'conferir', explicacao: expect.stringMatching(/Substituída.*já tinha sido criada/) })
    expect(banco().contasAPagar).toHaveLength(1)
    // Conta já paga, por exemplo: quem resolveu registra e o alerta some das pendências.
    const id = (await unica()).id
    expect((await chamar('POST', `/notas-servico/${id}/dispensar`, { motivo: 'prestador vai devolver' })).status).toBe(200)
    expect((await lista()).totais).toMatchObject({ conferir: 0, fora: 3 })
    expect(motor.notasServicoPendentes(banco() as never)).toBe(0)
  })

  it('conta cancelada ou apagada no fim da homologação: a nota volta para conferir', async () => {
    const inicio = banco()
    naLista(1)
    await motor.buscarNfses()
    await lancar()
    const b = banco()
    salvarBanco({ ...b, contasAPagar: [{ ...b.contasAPagar[0], status: 'cancelado' }] })
    expect((await unica()).situacao).toBe('lancar')
    const { aplicarEncerramento } = await import('./homologacao')
    aplicarEncerramento(b as never, inicio as never, 'Ana')
    salvarBanco(b)
    expect((await unica()).situacao).toBe('lancar')
  })
})

describe('acesso', () => {
  it('configurar é do Administrador; ver e lançar é de Contas a pagar; o token nunca volta', async () => {
    naLista(1)
    await motor.buscarNfses()
    expect((await chamar('GET', CONFIG)).status).toBe(403)
    expect((await chamar('POST', CONFIG, { ligada: false, desde: '2026-12-01' })).status).toBe(403)
    const config = await chamar('GET', CONFIG, {}, 'tk-adm')
    expect(config.json).toMatchObject({ ligada: true, totais: { lancar: 1 } })
    expect(JSON.stringify([config.json, await lista()])).not.toContain(TOKEN)
    expect((await chamar('GET', '/notas-servico', {}, 'tk-comp')).status).toBe(403)
    expect((await lancar({}, 'tk-comp')).status).toBe(403)
    expect((await chamar('GET', '/notas-servico', {}, 'tk-ver')).status).toBe(200)
    expect((await lancar({}, 'tk-ver')).status).toBe(403)
    expect(banco().contasAPagar).toEqual([])
  })

  it('Focus sem o recebimento ligado: não salva e explica', async () => {
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(resp({ codigo: 'empresa_nao_habilitada', mensagem: 'Empresa ainda não habilitada.' }, 400))))
    const r = await chamar('POST', CONFIG, { ligada: true, desde: '2026-11-01' }, 'tk-adm')
    expect(r).toMatchObject({ status: 400, mensagem: expect.stringMatching(/ainda não habilitada\. Confira.*NFS-e.*Nada foi salvo/) })
    expect(banco().focusNfe.nfses.desde).toBe('2026-12-01')
  })
})
