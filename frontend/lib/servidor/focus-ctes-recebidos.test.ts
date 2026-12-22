// @vitest-environment node
/** Busca de CT-e na Focus, filtro de frete FOB e vínculo com a NF-e, pela API, com a Focus simulada: nada sai para a internet. */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { NextRequest } from 'next/server'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

type Rota = (req: NextRequest, contexto: { params: Promise<{ rota: string[] }> }) => Promise<Response>
type Linha = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any

const TOKEN = 'token-de-producao-de-teste-123'
const CNPJ = '11222333000181'
const FORNECEDOR = '12345678000195'
const TRANSPORTADORA = '98765432000110'
const chaveNfe = (n: number, emitente = FORNECEDOR) => `352612${emitente}55001${String(n).padStart(9, '0')}1000012345`.slice(0, 44)
const chaveCte = (n: number) => `352612${TRANSPORTADORA}57001${String(n).padStart(9, '0')}1000012345`.slice(0, 44)

const DEST = '<toma3><toma>3</toma></toma3>'
const xmlCte = (n: number, e: { toma?: string; notas?: string[]; tipo?: string; dup?: [string, string][]; receber?: string; troca?: string } = {}) => `<?xml version="1.0"?><cteProc><CTe><infCte Id="CTe${chaveCte(n)}" versao="4.00">
<ide><mod>57</mod><nCT>${n}</nCT><dhEmi>2026-12-11T10:00:00-03:00</dhEmi><tpCTe>${e.tipo ?? '0'}</tpCTe>${e.toma ?? DEST}</ide>
<emit><CNPJ>${TRANSPORTADORA}</CNPJ><xNome>Rápido &amp; Cia</xNome></emit>
<rem><CNPJ>${FORNECEDOR}</CNPJ><xNome>Cimentos</xNome></rem><dest><CNPJ>${CNPJ}</CNPJ><xNome>Empresa</xNome></dest>
<vPrest><vTPrest>150.00</vTPrest><vRec>${e.receber ?? '140.00'}</vRec></vPrest>
<infCTeNorm><infDoc>${(e.notas ?? [chaveNfe(1)]).map((c) => `<infNFe><chave>${c}</chave></infNFe>`).join('')}</infDoc>${e.dup ? `<cobr>${e.dup.map(([d, v]) => `<dup><dVenc>${d}</dVenc><vDup>${v}</vDup></dup>`).join('')}</cobr>` : ''}${e.troca ? `<infCteSub><chCte>${e.troca}</chCte></infCteSub>` : ''}</infCTeNorm></infCte></CTe></cteProc>`

const nota = (n: number, modFrete: string, extra: Linha = {}) => ({
  id: `nf${n}`, numero: n, numeroNota: String(n), chaveAcesso: chaveNfe(n), status: 'vinculo', fornecedorNome: 'Cimentos',
  xml: `<nfeProc><transp><modFrete>${modFrete}</modFrete></transp></nfeProc>`, ...extra,
})

const pastaOriginal = process.cwd()
let pasta = ''
let api: { GET: Rota; POST: Rota }
let motor: typeof import('./focus-ctes-recebidos')
let frete: typeof import('./frete-cte')
const db = () => path.join(pasta, 'dados', 'db.json')
const banco = () => JSON.parse(readFileSync(db(), 'utf8')) as Linha
const salvarBanco = (b: Linha) => writeFileSync(db(), JSON.stringify(b))

function gravar(ctes: Linha | null, notas: Linha[] = []) {
  const criadaEm = new Date().toISOString()
  salvarBanco({
    usuarios: [], papeis: [], fornecedores: [], produtos: [], contasAPagar: [],
    empresas: [{ id: 'e1', name: 'Empresa teste', cnpj: '11.222.333/0001-81', active: true }],
    cargos: [
      { id: 'cg-admin', nome: 'Administrador', acesso: { administrador: true, paginas: [], permissoes: [] } },
      { id: 'cg-comp', nome: 'Compras', acesso: { administrador: false, paginas: ['entrada-notas', 'configuracoes'], permissoes: ['compras:view', 'compras:edit', 'configuracoes:view', 'configuracoes:edit'], bloqueios: [] } },
    ],
    funcionarios: [['adm', 'cg-admin'], ['comp', 'cg-comp']].map(([id, cargoId]) => ({ id, nome: `Pessoa ${id}`, cargoId, ativo: true, acesso: { habilitado: true } })),
    sessoes: { 'tk-adm': { pessoaId: 'adm', criadaEm }, 'tk-comp': { pessoaId: 'comp', criadaEm } },
    recebimentosCompra: notas,
    focusNfe: { apiToken: 'token-de-homologacao', homologacao: true, recebidas: { tokenProducao: TOKEN, ligada: false, desde: '2026-12-01' }, ...(ctes ? { ctes } : {}) },
  })
}
const LIGADA = { ligada: true, desde: '2026-12-01', versao: 0 }

let naFocus: Linha[] = []
let xmls: Record<string, string> = {}
let chamadas: { metodo: string; url: string }[] = []
let especial: ((url: string) => Response | null) | null = null
const resp = (corpo: unknown, status = 200) => new Response(typeof corpo === 'string' ? corpo : JSON.stringify(corpo), { status })
const resumo = (n: number, extra: Linha = {}): Linha => ({
  chave: chaveCte(n), nome_emitente: 'Rápido & Cia', documento_emitente: TRANSPORTADORA, valor_total: '150.00', data_emissao: '2026-12-11T10:00:00-03:00', situacao: 'autorizado', versao: n, ...extra,
})
function focusSimulada(entrada: unknown, opcoes?: { method?: string }) {
  const url = String(entrada)
  chamadas.push({ metodo: opcoes?.method ?? 'GET', url })
  const forcada = especial?.(url)
  if (forcada) return Promise.resolve(forcada)
  const u = new URL(url)
  if (u.pathname === '/v2/ctes_recebidas') {
    const versao = Number(u.searchParams.get('versao') ?? 0)
    return Promise.resolve(resp(naFocus.filter((n) => n.versao > versao).sort((a, b) => a.versao - b.versao).slice(0, 100)))
  }
  const chave = /ctes_recebidas\/(\d{44})\.xml$/.exec(u.pathname)?.[1] ?? ''
  return Promise.resolve(xmls[chave] ? resp(xmls[chave]) : resp({}, 404))
}
/** Põe o CT-e n na Focus. */
const naLista = (n: number, xml = xmlCte(n), extra: Linha = {}) => {
  naFocus.push(resumo(n, extra))
  xmls[chaveCte(n)] = xml
}

async function chamar(metodo: 'GET' | 'POST', caminho: string, corpo: Linha = {}, token = 'tk-adm') {
  const req = new NextRequest(`http://localhost/api${caminho}`, {
    method: metodo,
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    ...(metodo === 'POST' ? { body: JSON.stringify(corpo) } : {}),
  })
  const r = await api[metodo](req, { params: Promise.resolve({ rota: caminho.split('?')[0].split('/').filter(Boolean) }) })
  const json = ((await r.json().catch(() => null)) ?? {}) as Linha
  return { status: r.status, json, mensagem: String(json.mensagem ?? '') }
}
const CAMINHO = '/focus-nfe/recebidas/ctes'
const tela = async () => (await chamar('GET', CAMINHO)).json
const unico = async () => (await tela()).ctes[0] as Linha

beforeAll(async () => {
  pasta = mkdtempSync(path.join(tmpdir(), 'erp-focus-ctes-teste-'))
  mkdirSync(path.join(pasta, 'dados'))
  gravar(null)
  process.chdir(pasta)
  api = (await import('@/app/api/[...rota]/route')) as unknown as typeof api
  motor = await import('./focus-ctes-recebidos')
  frete = await import('./frete-cte')
}, 120_000)
afterAll(() => {
  process.chdir(pastaOriginal)
  rmSync(pasta, { recursive: true, force: true })
})
beforeEach(() => {
  naFocus = []
  xmls = {}
  chamadas = []
  especial = null
  gravar(LIGADA)
  vi.stubGlobal('fetch', vi.fn(focusSimulada))
})
afterEach(() => vi.unstubAllGlobals())

describe('leitura do XML do CT-e', () => {
  it('lê transportadora, valores, notas e quem paga em cada forma de tomador', () => {
    const lido = frete.lerXmlCte(xmlCte(7, { notas: [chaveNfe(1), chaveNfe(2), chaveNfe(1)] }))
    expect(lido).toMatchObject({ chave: chaveCte(7), numero: '7', transportadoraNome: 'Rápido & Cia', transportadoraCnpj: TRANSPORTADORA, valorPrestacao: 150, valorReceber: 140, tomadorDocumento: CNPJ })
    expect(lido!.chavesNfe).toEqual([chaveNfe(1), chaveNfe(2)])
    const pagador = (toma: string) => frete.lerXmlCte(xmlCte(1, { toma }))!.tomadorDocumento
    expect(pagador('<toma3><toma>0</toma></toma3>')).toBe(FORNECEDOR)
    expect(pagador('<toma03><toma>3</toma></toma03>')).toBe(CNPJ)
    expect(pagador('<toma4><toma>4</toma><CNPJ>55666777000188</CNPJ></toma4>')).toBe('55666777000188')
    expect(pagador('<toma3><toma>1</toma></toma3>')).toBe('')
    expect(frete.lerXmlCte('<nfeProc/>')).toBeNull()
  })

  it('CT-e simplificado: tomador e chaves em outro lugar do arquivo', () => {
    const xml = `<CTeSimp><infCte Id="CTe${chaveCte(9)}"><ide><nCT>9</nCT><tpCTe>5</tpCTe></ide><emit><CNPJ>${TRANSPORTADORA}</CNPJ><xNome>T</xNome></emit><toma><toma>4</toma><indIEToma>1</indIEToma><CNPJ>${CNPJ}</CNPJ></toma><det nItem="1"><infNFe><chNFe>${chaveNfe(1)}</chNFe></infNFe></det><total><vTPrest>90.00</vTPrest><vTRec>80.00</vTRec></total></infCte></CTeSimp>`
    expect(frete.lerXmlCte(xml)).toMatchObject({ tomadorDocumento: CNPJ, chavesNfe: [chaveNfe(1)], valorPrestacao: 90, valorReceber: 80 })
  })
})

describe('busca de CT-e e vínculo com a NF-e', () => {
  it('frete FOB: vincula sozinho pela chave, só consultando; antes da entrada nada é lançado', async () => {
    gravar(LIGADA, [nota(1, '1')])
    naLista(1)
    await motor.buscarCtesSeChegouAHora()
    expect(await unico()).toMatchObject({ situacao: 'vinculado', numero: '1', valor: 140, notas: [{ id: 'nf1', numero: '1' }] })
    expect(chamadas.every((c) => c.metodo === 'GET' && c.url.startsWith('https://api.focusnfe.com.br/v2/ctes_recebidas'))).toBe(true)
    const b = banco()
    expect(b.contasAPagar).toEqual([])
    expect(b.recebimentosCompra).toEqual([nota(1, '1')])
    expect(b.focusNfe).toMatchObject({ apiToken: 'token-de-homologacao', recebidas: { tokenProducao: TOKEN }, ctes: { versao: 1, erro: '' } })
    // Só na hora marcada, e só o que é novo.
    chamadas = []
    await motor.buscarCtesSeChegouAHora()
    expect(chamadas).toHaveLength(0)
    await motor.buscarCtes()
    expect(chamadas.map((c) => c.url)).toEqual([expect.stringContaining('versao=1')])
    expect(banco().ctesFocusRecebidos).toHaveLength(1)
  })

  it('a nota mostra quem paga o frete e o CT-e vinculado; o cancelado e o de outro pagador ficam fora', async () => {
    gravar(LIGADA, [nota(1, '1', { itens: [], parcelas: [] })])
    const daNota = async () => (await chamar('GET', '/entrada-notas/nf1')).json.nota.frete
    expect(await daNota()).toEqual({ pagador: 'por conta do destinatário (FOB)', pagoPelaEmpresa: true, ctes: [] })
    naLista(1, xmlCte(1, { notas: [chaveNfe(1), chaveNfe(2)] }))
    naLista(2, xmlCte(2, { toma: '<toma3><toma>0</toma></toma3>' }))
    naLista(3, xmlCte(3), { situacao: 'cancelado' })
    await motor.buscarCtes()
    const [cte, ...outros] = (await daNota()).ctes
    expect(outros).toEqual([])
    expect(cte).toEqual({ id: expect.any(String), numero: '1', transportadoraNome: 'Rápido & Cia', valor: 140, notas: 2 })

    // Na lista, o selo sai na linha da nota; ao clicar, abre o CT-e só por uma nota vinculada a ele.
    const linha = (await chamar('GET', '/entrada-notas/painel')).json
    const linhas = [...linha.notas, ...(await chamar('GET', '/entrada-notas/painel?fila=receber')).json.notas]
    expect(linhas.find((n: Linha) => n.id === 'nf1').ctes).toEqual([cte])
    const aberto = await chamar('GET', `/entrada-notas/nf1/ctes/${cte.id}`, {}, 'tk-comp')
    expect(aberto.status).toBe(200)
    expect(aberto.json.visualizacao).toMatchObject({ tipoDocumento: 'cte', numero: '1', valorTotal: 140, emitente: { nome: 'Rápido & Cia' } })
    expect(aberto.json.visualizacao.descricaoServico).toContain('Notas transportadas: NF 1, NF 2')
    expect(aberto.json.xml).toContain('<nCT>1</nCT>')
    const cancelado = (banco().ctesFocusRecebidos as Linha[]).find((c) => c.chave === chaveCte(3))!
    expect((await chamar('GET', `/entrada-notas/nf1/ctes/${cancelado.id}`)).status).toBe(404)
  })

  it('CT-e chega antes da nota: espera e vincula quando ela entra; se a entrada some, volta a esperar', async () => {
    naLista(1, xmlCte(1, { notas: [chaveNfe(1), chaveNfe(2)] }))
    await motor.buscarCtes()
    expect(await unico()).toMatchObject({ situacao: 'aguardando', explicacao: expect.stringContaining('NF 1, NF 2') })
    const b = banco()
    salvarBanco({ ...b, recebimentosCompra: [nota(1, '1')] })
    expect(await unico()).toMatchObject({ situacao: 'aguardando', explicacao: expect.stringContaining('NF 2'), notas: [{ id: 'nf1' }] })
    salvarBanco({ ...b, recebimentosCompra: [nota(1, '1'), nota(2, '1')] })
    expect((await unico()).situacao).toBe('vinculado')
    salvarBanco({ ...b, recebimentosCompra: [] })
    expect((await unico()).situacao).toBe('aguardando')
  })

  it('frete pago pelo fornecedor (CIF): fica fora e o arquivo não é guardado', async () => {
    gravar(LIGADA, [nota(1, '0')])
    naLista(1, xmlCte(1, { toma: '<toma3><toma>0</toma></toma3>' }))
    await motor.buscarCtes()
    expect((await unico()).situacao).toBe('ignorado')
    expect(banco().ctesFocusRecebidos[0].xml).toBeUndefined()
  })

  it.each([
    ['nota CIF, mas o CT-e cobra da empresa', [nota(1, '0')], {}, 'por conta do fornecedor'],
    ['nota FOB, mas o CT-e cobra do fornecedor', [nota(1, '1')], { toma: '<toma3><toma>0</toma></toma3>' }, 'cobra de outra pessoa'],
    ['nota sem o arquivo guardado', [nota(1, '1', { xml: undefined })], {}, 'não informado'],
    ['nota recusada', [nota(1, '1', { status: 'cancelado' })], {}, 'recusada ou cancelada'],
    ['CT-e sem chave de NF-e', [], { notas: [] }, 'não traz a chave'],
    ['CT-e sem pagador', [], { toma: '' }, 'não diz quem paga'],
    ['CT-e complementar', [nota(1, '1')], { tipo: '1' }, 'complementar'],
    ['CT-e substituto', [nota(1, '1')], { tipo: '3' }, 'substitui outro'],
  ])('%s: vai para conferir', async (_, notas, xml, texto) => {
    gravar(LIGADA, notas)
    naLista(1, xmlCte(1, xml))
    await motor.buscarCtes()
    expect(await unico()).toMatchObject({ situacao: 'conferir', explicacao: expect.stringContaining(texto) })
  })

  it('frete de venda (nota da própria empresa) e CT-e cancelado não contam', async () => {
    gravar(LIGADA, [nota(1, '1')])
    naLista(1, xmlCte(1, { notas: [chaveNfe(5, CNPJ)] }))
    naLista(2)
    await motor.buscarCtes()
    expect((await tela()).totais).toMatchObject({ vinculado: 1, ignorado: 1 })
    naFocus.push(resumo(2, { versao: 9, situacao: 'cancelado' }))
    await motor.buscarCtes()
    expect((await tela()).totais).toMatchObject({ vinculado: 0, ignorado: 2 })
  })

  it('nota recusada e importada de novo: vale a que está em uso', async () => {
    gravar(LIGADA, [nota(1, '1', { id: 'nova' }), nota(1, '1', { status: 'cancelado' })])
    naLista(1)
    await motor.buscarCtes()
    expect(await unico()).toMatchObject({ situacao: 'vinculado', notas: [{ id: 'nova' }] })
  })

  it('arquivo ainda não liberado ou de outro CT-e: não segura os outros e tenta mais tarde', async () => {
    gravar(LIGADA, [nota(1, '1')])
    naFocus = [resumo(1)]
    naLista(2, xmlCte(3))
    naLista(4)
    await motor.buscarCtes()
    expect((await tela()).totais).toMatchObject({ lendo: 2, vinculado: 1 })
    chamadas = []
    await motor.buscarCtes()
    expect(chamadas).toHaveLength(1)
    xmls[chaveCte(1)] = xmlCte(1)
    await motor.buscarCtes(true)
    expect((await tela()).totais).toMatchObject({ lendo: 1, vinculado: 2 })
  })

  it('anterior à data não entra; data mais antiga relê a lista', async () => {
    naLista(1, xmlCte(1), { data_emissao: '2026-11-20T10:00:00-03:00' })
    await motor.buscarCtes()
    expect(banco().ctesFocusRecebidos ?? []).toHaveLength(0)
    expect((await chamar('POST', CAMINHO, { ligada: true, desde: '2026-11-01' })).status).toBe(200)
    await motor.buscarCtes()
    expect((await tela()).ctes).toHaveLength(1)
  })

  it('mais de 100 CT-e: lê todas as páginas, baixa por partes e volta logo', async () => {
    for (let n = 1; n <= 130; n++) naLista(n)
    await motor.buscarCtes()
    const b = banco()
    expect(b.ctesFocusRecebidos).toHaveLength(130)
    expect(b.ctesFocusRecebidos.filter((c: Linha) => c.lido)).toHaveLength(30)
    expect(new Date(b.focusNfe.ctes.proximaEm).getTime() - Date.now()).toBeLessThan(3 * 60_000)
  })

  it('Focus fora do ar, token recusado ou recebimento desligado: escreve o erro e não perde a versão', async () => {
    naLista(1)
    for (const [status, texto] of [[503, 'com problema'], [401, 'recusou o token'], [403, 'recebimento de CT-e']] as const) {
      especial = () => resp({}, status)
      await motor.buscarCtes()
      expect((await tela()).erro).toContain(texto)
      expect(banco().focusNfe.ctes.versao).toBe(0)
    }
    especial = null
    await motor.buscarCtes()
    expect(await tela()).toMatchObject({ erro: '', totais: { aguardando: 1 } })
  })
})

describe('busca conforme as notas que esperam CT-e', () => {
  const haDias = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString()
  const horas = (n: number) => new Date(Date.now() - n * 3_600_000).toISOString()
  /** Deixa a última busca há tantas horas, com a próxima do intervalo normal já vencida. */
  const passou = (n: number, notas: Linha[], extra: Linha = {}) => {
    gravar({ ligada: true, desde: haDias(100).slice(0, 10), versao: 0, ultimaEm: horas(n), proximaEm: horas(n - 0.25), ...extra }, notas)
    chamadas = []
  }
  const buscou = async () => {
    await motor.buscarCtesSeChegouAHora()
    return chamadas.length > 0
  }

  it('com nota FOB esperando busca no intervalo normal; sem nenhuma, não consulta a Focus', async () => {
    passou(1, [nota(1, '1', { emitidaEm: haDias(2) })])
    expect(await tela()).toMatchObject({ semEspera: false, esperandoCte: { total: 1, notas: [{ id: 'nf1' }] }, semCte: { total: 0 } })
    expect(await buscou()).toBe(true)
    for (const notas of [[], [nota(1, '0', { emitidaEm: haDias(2) })], [nota(1, '1', { emitidaEm: haDias(2), status: 'cancelado' })]]) {
      passou(1, notas)
      expect((await tela()).semEspera).toBe(true)
      expect(await buscou()).toBe(false)
      passou(500, notas)
      expect(await buscou()).toBe(false)
    }
  })

  it('nota que chega faz a busca voltar na hora; CT-e encontrado faz parar', async () => {
    passou(1, [])
    expect(await buscou()).toBe(false)
    salvarBanco({ ...banco(), recebimentosCompra: [nota(1, '1', { emitidaEm: haDias(0) })] })
    naLista(1, xmlCte(1), { data_emissao: haDias(0) })
    expect(await buscou()).toBe(true)
    expect(await tela()).toMatchObject({ semEspera: true, esperandoCte: { total: 0 }, totais: { vinculado: 1 } })
  })

  it('limite de dias ajustável: depois dele a nota sai da espera e aparece como sem CT-e', async () => {
    const notas = [nota(1, '1', { emitidaEm: haDias(20) })]
    passou(1, notas)
    expect(await tela()).toMatchObject({ diasLimite: 30, esperandoCte: { total: 1 } })
    passou(1, notas, { diasLimite: 10 })
    expect(await tela()).toMatchObject({ diasLimite: 10, semEspera: true, esperandoCte: { total: 0 }, semCte: { total: 1, notas: [{ id: 'nf1' }] } })
    expect(await buscou()).toBe(false)
    const desde = haDias(100).slice(0, 10)
    for (const errado of [0, 181, 2.5, null, 'x']) expect((await chamar('POST', CAMINHO, { ligada: true, desde, diasLimite: errado })).status).toBe(400)
    expect((await chamar('POST', CAMINHO, { ligada: true, desde, diasLimite: 25 })).json).toMatchObject({ diasLimite: 25, esperandoCte: { total: 1 } })
    // Sem o campo, o limite salvo continua.
    expect((await chamar('POST', CAMINHO, { ligada: true, desde })).json.diasLimite).toBe(25)
  })

  it('cada regra pode ser desativada: buscar sempre, ou esperar sem limite de dias', async () => {
    const velha = [nota(1, '1', { emitidaEm: haDias(60) })]
    passou(1, velha)
    expect(await tela()).toMatchObject({ soComNota: true, usarLimite: true, semEspera: true, semCte: { total: 1 } })
    const desde = haDias(100).slice(0, 10)
    expect((await chamar('POST', CAMINHO, { ligada: true, desde, usarLimite: false })).json).toMatchObject({ usarLimite: false, semEspera: false, esperandoCte: { total: 1, notas: [{ ate: null }] }, semCte: { total: 0 } })
    passou(1, velha, { usarLimite: false })
    expect(await buscou()).toBe(true)
    passou(1, [])
    expect((await chamar('POST', CAMINHO, { ligada: true, desde, soComNota: false })).json).toMatchObject({ soComNota: false, semEspera: false })
    passou(1, [], { soComNota: false })
    expect(await buscou()).toBe(true)
    // Desligada por completo, nada roda.
    passou(1, velha, { usarLimite: false, soComNota: false, ligada: false })
    expect(await buscou()).toBe(false)
  })

  it('erro ou arquivo ainda sem ler: continua tentando enquanto a nota espera; o botão busca mesmo sem nota', async () => {
    const notas = [nota(1, '1', { emitidaEm: haDias(1) })]
    passou(1, notas, { erro: 'fora do ar' })
    naFocus.push(resumo(1, { data_emissao: haDias(1) }))
    expect(await buscou()).toBe(true)
    expect(await tela()).toMatchObject({ semEspera: false, totais: { lendo: 1 } })
    passou(1, [])
    expect((await chamar('POST', `${CAMINHO}/buscar`)).status).toBe(200)
    await motor.buscarCtes()
    expect(chamadas.length).toBeGreaterThan(0)
  })

  it('aceita a chave nos dois nomes que a Focus usa', async () => {
    naLista(1, xmlCte(1), { chave: undefined, chave_cte: chaveCte(1) })
    naLista(2)
    await motor.buscarCtes()
    expect((await tela()).ctes).toHaveLength(2)
  })
})

describe('configuração e acesso', () => {
  it('nasce desligada e não consulta nada até ser ligada', async () => {
    gravar(null)
    await motor.buscarCtesSeChegouAHora()
    expect(chamadas).toHaveLength(0)
    expect(await tela()).toMatchObject({ ligada: false, desde: '2026-12-01', impedimento: expect.stringContaining('desligada') })
    expect((await chamar('POST', `${CAMINHO}/buscar`)).status).toBe(409)
  })

  it('confere na Focus antes de ligar; recusada, não salva', async () => {
    gravar(null)
    especial = () => resp({ mensagem: 'CNPJ não autorizado' }, 403)
    const r = await chamar('POST', CAMINHO, { ligada: true, desde: '2026-12-01' })
    expect(r).toMatchObject({ status: 400, mensagem: expect.stringMatching(/CNPJ não autorizado.*Nada foi salvo/) })
    expect(banco().focusNfe.ctes).toBeUndefined()
    expect((await chamar('POST', CAMINHO, { ligada: true, desde: '2026-02-31' })).status).toBe(400)
  })

  it('só o Administrador vê, altera e busca; o token nunca volta', async () => {
    expect((await chamar('GET', CAMINHO, {}, 'tk-comp')).status).toBe(403)
    expect((await chamar('POST', CAMINHO, { ligada: false, desde: '2026-12-01' }, 'tk-comp')).status).toBe(403)
    expect((await chamar('POST', `${CAMINHO}/buscar`, {}, 'tk-comp')).status).toBe(403)
    expect(JSON.stringify(await tela())).not.toContain(TOKEN)
    expect(chamadas).toHaveLength(0)
  })
})

describe('frete no custo e no contas a pagar', () => {
  const DUP: [string, string][] = [['2027-01-15', '140.00']]
  const item = (id: string, produtoId: string, qtd: number, valor: number, extra: Linha = {}) => ({ id, numeroItem: 1, descricao: id, produtoId, quantidade: qtd, fator: 1, qtdContada: qtd, valorTotal: valor, custoTotal: valor, ...extra })
  const entrada = (n: number, itens: Linha[], extra: Linha = {}) => nota(n, '1', { status: 'concluido', entradaEm: '2026-12-12T12:00:00.000Z', destino: 'revenda', itens, ...extra })
  const compra = (nf: string, produtoId: string, quantidade: number) => ({ id: `m-${nf}-${produtoId}-${quantidade}`, produtoId, tipoMovimento: 'compra', origemId: nf, quantidade })
  const produto = (id: string, estoque: number, custo: number, extra: Linha = {}) => ({ id, nomeVenda: id, estoque, precoCusto: custo, ultimoCustoCompra: custo, ...extra })
  const montar = (partes: Linha) => salvarBanco({ ...banco(), ...partes })
  const prod = (id: string) => banco().produtos.find((p: Linha) => p.id === id)

  it('divide sem perder centavos', () => {
    expect(frete.ratear(100, [1, 1, 1]).reduce((s, v) => s + v, 0)).toBeCloseTo(100, 10)
    expect(frete.ratear(140, [100, 300])).toEqual([35, 105])
    expect(frete.ratear(10, [0, 0])).toEqual([5, 5])
  })

  it('rateia por valor nos itens, cria a conta da transportadora e não repete', async () => {
    montar({
      recebimentosCompra: [entrada(1, [item('a', 'pa', 10, 100), item('b', 'pb', 5, 300)])],
      produtos: [produto('pa', 10, 10), produto('pb', 5, 60)],
      movimentosEstoque: [compra('nf1', 'pa', 10), compra('nf1', 'pb', 5)],
      transportadoras: [{ id: 't1', razaoSocial: 'Rápido Ltda', cnpj: '98.765.432/0001-10' }],
      planosFinanceiros: [{ id: 'fv', codigo: '2.2.1', nome: 'Frete sobre vendas' }, { id: 'fc', codigo: '2.1.2', nome: 'Frete sobre compras' }],
    })
    naLista(1, xmlCte(1, { dup: DUP }))
    await motor.buscarCtes()
    expect(prod('pa')).toMatchObject({ precoCusto: 13.5, ultimoCustoCompra: 13.5 })
    expect(prod('pb')).toMatchObject({ precoCusto: 81, ultimoCustoCompra: 81 })
    const [conta] = banco().contasAPagar
    expect(banco().contasAPagar).toHaveLength(1)
    expect(conta).toMatchObject({ origem: 'cte', pessoaId: 't1', valorTotal: 140, saldoDevedor: 140, vencimento: '2027-01-15', status: 'aberto', numeroDocumento: 'CT-e 1', planoFinanceiroId: 'fc', dataEmissao: '2026-12-11' })
    expect(await unico()).toMatchObject({ situacao: 'vinculado', contas: [conta.codigo], custos: [{ nota: '1', valor: 140, noCusto: 140, foraDoCusto: 0 }] })
    // Nem com nova rodada, nem se alguém excluir a conta.
    const antes = banco()
    salvarBanco({ ...antes, contasAPagar: [] })
    await motor.buscarCtes()
    await motor.buscarCtesSeChegouAHora()
    expect(banco().contasAPagar).toEqual([])
    expect(banco().produtos).toEqual(antes.produtos)
  })

  it('CT-e depois de vender parte: só o que resta recebe o frete; compra posterior não conta como resto', async () => {
    // Entraram 10, saíram 6, e depois entraram mais 20 de outra nota: 24 em estoque, 4 desta compra.
    montar({
      recebimentosCompra: [entrada(1, [item('a', 'pa', 10, 100)])],
      produtos: [produto('pa', 24, 10)],
      movimentosEstoque: [compra('nf1', 'pa', 10), { id: 'v', produtoId: 'pa', tipoMovimento: 'venda', quantidade: -6 }, compra('nf9', 'pa', 20)],
    })
    naLista(1, xmlCte(1, { dup: DUP }))
    await motor.buscarCtes()
    expect(prod('pa').precoCusto).toBeCloseTo(10 + 56 / 24, 4)
    // O último custo é o da compra mais nova, que não teve este frete.
    expect(prod('pa').ultimoCustoCompra).toBe(10)
    expect((await unico()).custos).toEqual([expect.objectContaining({ noCusto: 56, foraDoCusto: 84, motivoFora: expect.stringContaining('já saiu') })])
    expect(banco().contasAPagar[0].valorTotal).toBe(140)
  })

  it('tudo vendido: custo não muda, a conta nasce mesmo assim', async () => {
    montar({ recebimentosCompra: [entrada(1, [item('a', 'pa', 10, 100)])], produtos: [produto('pa', 0, 10)], movimentosEstoque: [compra('nf1', 'pa', 10)] })
    naLista(1, xmlCte(1, { dup: DUP }))
    await motor.buscarCtes()
    expect(prod('pa').precoCusto).toBe(10)
    expect(banco().contasAPagar).toHaveLength(1)
  })

  it('duas notas no CT-e: cada uma recebe a sua parte quando entra, com uma conta só', async () => {
    const segunda = entrada(2, [item('b', 'pb', 10, 300)])
    montar({
      recebimentosCompra: [entrada(1, [item('a', 'pa', 10, 100)]), { ...segunda, status: 'vinculo', entradaEm: undefined }],
      produtos: [produto('pa', 10, 10), produto('pb', 0, 30)],
      movimentosEstoque: [compra('nf1', 'pa', 10)],
    })
    naLista(1, xmlCte(1, { notas: [chaveNfe(1), chaveNfe(2)], dup: DUP }))
    await motor.buscarCtes()
    expect(prod('pa').precoCusto).toBe(13.5)
    expect(prod('pb').precoCusto).toBe(30)
    const b = banco()
    montar({ recebimentosCompra: [b.recebimentosCompra[0], segunda], produtos: [prod('pa'), produto('pb', 10, 30)], movimentosEstoque: [...b.movimentosEstoque, compra('nf2', 'pb', 10)] })
    await motor.buscarCtesSeChegouAHora()
    expect(prod('pa').precoCusto).toBe(13.5)
    expect(prod('pb').precoCusto).toBe(40.5)
    expect(banco().contasAPagar).toHaveLength(1)
  })

  it('item que não veio não leva frete; uso e consumo e mercadoria já recebida não mudam o custo médio', async () => {
    montar({
      recebimentosCompra: [
        entrada(1, [item('a', 'pa', 10, 100), item('b', 'pb', 5, 300, { qtdContada: 0 })]),
        entrada(2, [item('c', 'pc', 10, 100, { qtdContada: null })], { semEstoque: 'ja_recebida' }),
        entrada(3, [item('d', 'pc', 10, 100, { qtdContada: null })], { semEstoque: 'destino', destino: 'consumo' }),
      ],
      produtos: [produto('pa', 10, 10), produto('pb', 5, 60), produto('pc', 10, 10)],
      movimentosEstoque: [compra('nf1', 'pa', 10)],
    })
    for (const n of [1, 2, 3]) naLista(n, xmlCte(n, { notas: [chaveNfe(n)], dup: DUP }))
    await motor.buscarCtes()
    expect(prod('pa').precoCusto).toBe(24)
    expect(prod('pb').precoCusto).toBe(60)
    expect(prod('pc')).toMatchObject({ precoCusto: 10, ultimoCustoCompra: 10 })
    expect(banco().contasAPagar).toHaveLength(3)
    // A Precificação parte da nota: a já recebida leva o frete por unidade; a de uso e consumo, não.
    expect(banco().recebimentosCompra.map((r: Linha) => r.itens[0].freteCtePorUnidade)).toEqual([14, 14, undefined])
  })

  it('duas parcelas no CT-e viram duas contas; parcelas que não fecham pedem o vencimento', async () => {
    montar({ recebimentosCompra: [entrada(1, []), entrada(2, [])] })
    naLista(1, xmlCte(1, { dup: [['2027-01-15', '70.00'], ['2027-02-15', '70.00']] }))
    naLista(2, xmlCte(2, { notas: [chaveNfe(2)], dup: [['2027-01-15', '50.00']] }))
    await motor.buscarCtes()
    expect(banco().contasAPagar.map((c: Linha) => [c.numeroDocumento, c.vencimento, c.valorTotal])).toEqual([['CT-e 1 1/2', '2027-01-15', 70], ['CT-e 1 2/2', '2027-02-15', 70]])
    expect((await tela()).totais).toMatchObject({ vinculado: 1, vencimento: 1 })
  })

  it('sem vencimento: o custo entra, a conta espera a data do Administrador e vira pendência', async () => {
    montar({ recebimentosCompra: [entrada(1, [item('a', 'pa', 10, 100)])], produtos: [produto('pa', 10, 10)], movimentosEstoque: [compra('nf1', 'pa', 10)] })
    naLista(1)
    await motor.buscarCtes()
    const cte = await unico()
    expect(cte).toMatchObject({ situacao: 'vencimento', contas: [] })
    expect(prod('pa').precoCusto).toBe(24)
    const { calcularPendencias } = await import('./pendencias')
    const pendentes = () => calcularPendencias(banco() as never).filter((p) => p.tipo === 'frete_vencimento')
    expect(pendentes()).toHaveLength(1)
    const caminho = `${CAMINHO}/${cte.id}/vencimento`
    expect((await chamar('POST', caminho, { vencimento: '2027-02-31' })).status).toBe(400)
    expect((await chamar('POST', caminho, { vencimento: '2027-01-20' }, 'tk-comp')).status).toBe(403)
    expect((await chamar('POST', caminho, { vencimento: '2027-01-20' })).mensagem).toContain('20/01/2027')
    expect(banco().contasAPagar).toEqual([expect.objectContaining({ vencimento: '2027-01-20', valorTotal: 140, pessoaId: null })])
    expect(prod('pa').precoCusto).toBe(24)
    expect((await chamar('POST', caminho, { vencimento: '2027-01-21' })).status).toBe(409)
    expect(pendentes()).toHaveLength(0)
  })

  it('caso em dúvida ou busca desligada: nada é lançado', async () => {
    const itens = [item('a', 'pa', 10, 100, { detalheCusto: { frete: 20 } })]
    montar({ recebimentosCompra: [entrada(1, itens)], produtos: [produto('pa', 10, 10)], movimentosEstoque: [compra('nf1', 'pa', 10)] })
    naLista(1, xmlCte(1, { dup: DUP }))
    await motor.buscarCtes()
    expect(await unico()).toMatchObject({ situacao: 'conferir', explicacao: expect.stringContaining('já cobra frete') })
    const b = banco()
    b.recebimentosCompra[0].itens[0].detalheCusto.frete = 0
    b.focusNfe.ctes.ligada = false
    salvarBanco(b)
    await motor.buscarCtesSeChegouAHora()
    expect(banco().contasAPagar).toEqual([])
    expect(prod('pa').precoCusto).toBe(10)
  })

  it('CT-e cancelado depois de lançado: avisa, sem desfazer', async () => {
    montar({ recebimentosCompra: [entrada(1, [])] })
    naLista(1, xmlCte(1, { dup: DUP }))
    await motor.buscarCtes()
    naFocus.push(resumo(1, { versao: 9, situacao: 'cancelado' }))
    await motor.buscarCtes()
    expect(await unico()).toMatchObject({ situacao: 'conferir', explicacao: expect.stringMatching(/Cancelado.*já tinha sido lançado/) })
    expect(banco().contasAPagar).toHaveLength(1)
  })

  // Uma nota de 10 unidades a R$ 10, já no estoque: o CT-e de R$ 140 leva o custo a R$ 24.
  const umaNota = () => ({ recebimentosCompra: [entrada(1, [item('a', 'pa', 10, 100)])], produtos: [produto('pa', 10, 10)], movimentosEstoque: [compra('nf1', 'pa', 10)] })
  const doCte = async (n: number) => (await tela()).ctes.find((c: Linha) => c.numero === String(n)) as Linha
  const agir = async (n: number, acao: string, corpo: Linha = {}, token?: string) => chamar('POST', `${CAMINHO}/${(await doCte(n)).id}/${acao}`, corpo, token)
  const pendentes = async (tipo: string) => (await import('./pendencias')).calcularPendencias(banco() as never).filter((p) => p.tipo === tipo)

  it('CT-e substituído: só o novo é lançado, uma vez', async () => {
    montar(umaNota())
    naLista(1, xmlCte(1, { dup: DUP }))
    naLista(2, xmlCte(2, { tipo: '3', troca: chaveCte(1), receber: '100.00', dup: [['2027-01-15', '100.00']] }))
    await motor.buscarCtes()
    expect(banco().contasAPagar.map((c: Linha) => [c.numeroDocumento, c.valorTotal])).toEqual([['CT-e 2', 100]])
    expect(prod('pa').precoCusto).toBe(20)
    expect(await doCte(1)).toMatchObject({ situacao: 'ignorado', explicacao: expect.stringContaining('Substituído pelo CT-e 2') })
  })

  it('substituto depois do original lançado: espera; desfazer o antigo lança o novo', async () => {
    montar(umaNota())
    naLista(1, xmlCte(1, { dup: DUP }))
    await motor.buscarCtes()
    naLista(2, xmlCte(2, { tipo: '3', troca: chaveCte(1), receber: '100.00', dup: [['2027-01-15', '100.00']] }))
    await motor.buscarCtes()
    expect(prod('pa').precoCusto).toBe(24)
    expect(await doCte(1)).toMatchObject({ situacao: 'conferir', lancado: true })
    expect(await doCte(2)).toMatchObject({ situacao: 'conferir', podeLancar: false })
    expect(await pendentes('frete_conferir')).toHaveLength(2)
    expect((await agir(1, 'nao-lancar', { motivo: 'x' })).status).toBe(400)
    expect((await agir(1, 'nao-lancar', { motivo: 'substituído' }, 'tk-comp')).status).toBe(403)
    expect((await agir(1, 'nao-lancar', { motivo: 'substituído' })).status).toBe(200)
    expect(banco().contasAPagar.map((c: Linha) => [c.numeroDocumento, c.status, c.saldoDevedor])).toEqual([['CT-e 1', 'cancelado', 0], ['CT-e 2', 'aberto', 100]])
    expect(prod('pa')).toMatchObject({ precoCusto: 20, ultimoCustoCompra: 20 })
    expect(banco().recebimentosCompra[0].itens[0].freteCtePorUnidade).toBe(10)
    expect(await pendentes('frete_conferir')).toHaveLength(0)
  })

  it('CT-e anulado: não é lançado', async () => {
    montar(umaNota())
    naLista(1, xmlCte(1, { dup: DUP }))
    naLista(2, xmlCte(2, { tipo: '2', troca: chaveCte(1) }))
    await motor.buscarCtes()
    expect(banco().contasAPagar).toEqual([])
    expect((await tela()).totais).toMatchObject({ ignorado: 2, conferir: 0 })
    expect(prod('pa').precoCusto).toBe(10)
  })

  it('custo mexido depois do frete: desfaz a conta, não chuta o custo e diz qual produto conferir', async () => {
    montar(umaNota())
    naLista(1, xmlCte(1, { dup: DUP }))
    await motor.buscarCtes()
    montar({ produtos: [{ ...prod('pa'), precoCusto: 30 }] })
    const r = await agir(1, 'nao-lancar', { motivo: 'transportadora cancelou' })
    expect(r.mensagem).toContain('confira no cadastro: pa')
    expect(prod('pa')).toMatchObject({ precoCusto: 30, ultimoCustoCompra: 10 })
    expect(await doCte(1)).toMatchObject({ situacao: 'resolvido', lancado: false })
    // Não volta sozinho; reaberto, lança de novo uma vez.
    await motor.lancarFretesPendentes()
    expect(banco().contasAPagar.filter((c: Linha) => c.status === 'aberto')).toEqual([])
    expect((await agir(1, 'reabrir')).status).toBe(200)
    expect(banco().contasAPagar.filter((c: Linha) => c.status === 'aberto')).toHaveLength(1)
    expect(prod('pa').ultimoCustoCompra).toBe(24)
  })

  it('duas notas com o mesmo produto: desfazer volta o custo inteiro', async () => {
    montar({
      recebimentosCompra: [entrada(1, [item('a', 'pa', 10, 100)]), entrada(2, [item('b', 'pa', 10, 100)])],
      produtos: [produto('pa', 20, 10)],
      movimentosEstoque: [compra('nf1', 'pa', 10), compra('nf2', 'pa', 10)],
    })
    naLista(1, xmlCte(1, { notas: [chaveNfe(1), chaveNfe(2)], dup: DUP }))
    await motor.buscarCtes()
    expect(prod('pa').precoCusto).toBe(17)
    await agir(1, 'nao-lancar', { motivo: 'frete errado' })
    expect(prod('pa')).toMatchObject({ precoCusto: 10, ultimoCustoCompra: 10 })
  })

  it('frete já lançado à mão: para e pergunta; a pessoa escolhe só o custo ou outro frete', async () => {
    const aMao = { id: 'mao', codigo: 'CP00001', origem: 'manual', status: 'pago', numeroDocumento: 'CTE 0001', valorTotal: 140, vencimento: '2026-12-20', pessoa: { documento: '98.765.432/0001-10' } }
    montar({ ...umaNota(), contasAPagar: [aMao] })
    naLista(1, xmlCte(1, { dup: DUP }))
    await motor.buscarCtes()
    expect(banco().contasAPagar).toHaveLength(1)
    expect(prod('pa').precoCusto).toBe(10)
    expect(await doCte(1)).toMatchObject({ situacao: 'conferir', podeLancar: true, parecidas: ['CP00001'] })
    const antes = banco()
    expect((await agir(1, 'lancar', { soCusto: true })).mensagem).toContain('CP00001')
    expect(banco().contasAPagar).toHaveLength(1)
    expect(prod('pa').precoCusto).toBe(24)
    expect(await doCte(1)).toMatchObject({ situacao: 'vinculado', contas: [], contasAMao: ['CP00001'] })
    salvarBanco(antes)
    expect((await agir(1, 'lancar')).status).toBe(200)
    expect(banco().contasAPagar).toHaveLength(2)
    expect((await agir(1, 'lancar')).status).toBe(409)
  })

  it('conta lançada à mão enquanto o CT-e esperava o vencimento: pergunta antes de criar outra', async () => {
    montar(umaNota())
    naLista(1)
    await motor.buscarCtes()
    expect((await doCte(1)).situacao).toBe('vencimento')
    montar({ contasAPagar: [{ id: 'mao', codigo: 'CP00001', origem: 'manual', status: 'aberto', numeroDocumento: 'frete', valorTotal: 140, vencimento: '2026-12-28', pessoa: { documento: TRANSPORTADORA } }] })
    expect(await doCte(1)).toMatchObject({ situacao: 'conferir', podeLancar: true, parecidas: ['CP00001'] })
    expect((await agir(1, 'vencimento', { vencimento: '2027-01-20' })).status).toBe(409)
    expect((await agir(1, 'lancar', { soCusto: true })).status).toBe(200)
    expect(await doCte(1)).toMatchObject({ situacao: 'vinculado', contasAMao: ['CP00001'] })
    expect(banco().contasAPagar).toHaveLength(1)
    expect(prod('pa').precoCusto).toBe(24)
  })

  it('versão guardada quando a chave era lida do campo errado: relê a lista do começo', async () => {
    montar({ ...umaNota(), focusNfe: { ...(banco().focusNfe as object), ctes: { ligada: true, desde: '2026-12-01', versao: 9117, versaoCnpj: CNPJ } } })
    naLista(1)
    await motor.buscarCtes()
    expect((await tela()).ctes).toHaveLength(1)
  })

  it('lista sem a chave dos documentos: mostra o erro e não dá a lista por lida', async () => {
    montar(umaNota())
    naLista(1, undefined, { chave: undefined })
    await motor.buscarCtes()
    const t = await tela()
    expect(t.erro).toContain('sem a chave')
    expect((banco().focusNfe as { ctes: { versao?: number } }).ctes.versao ?? 0).toBe(0)
  })

  it('conta lançada à mão de um CT-e não segura os outros do mesmo valor', async () => {
    montar({ recebimentosCompra: [entrada(1, []), entrada(2, [])], contasAPagar: [{ id: 'mao', codigo: 'CP00001', origem: 'manual', status: 'aberto', numeroDocumento: 'CT-e 1', valorTotal: 140, vencimento: '2026-12-20', pessoa: { documento: TRANSPORTADORA } }] })
    naLista(1, xmlCte(1, { dup: DUP }))
    naLista(2, xmlCte(2, { notas: [chaveNfe(2)], dup: DUP }))
    await motor.buscarCtes()
    expect((await tela()).totais).toMatchObject({ conferir: 1, vinculado: 1 })
    expect(banco().contasAPagar.map((c: Linha) => c.numeroDocumento)).toEqual(['CT-e 1', 'CT-e 2'])
  })

  it('conta de outra transportadora, ou antiga de mesmo valor, não é repetida', async () => {
    montar({
      ...umaNota(),
      contasAPagar: [
        { id: 'c1', codigo: 'CP1', origem: 'manual', status: 'aberto', numeroDocumento: 'CT-e 1', valorTotal: 140, vencimento: '2026-12-20', pessoa: { documento: FORNECEDOR } },
        { id: 'c2', codigo: 'CP2', origem: 'manual', status: 'aberto', numeroDocumento: '777', valorTotal: 140, vencimento: '2026-06-20', pessoa: { documento: TRANSPORTADORA } },
        { id: 'c3', codigo: 'CP3', origem: 'manual', status: 'cancelado', numeroDocumento: 'CT-e 1', valorTotal: 140, vencimento: '2026-12-20', pessoa: { documento: TRANSPORTADORA } },
      ],
    })
    naLista(1, xmlCte(1, { dup: DUP }))
    await motor.buscarCtes()
    expect(banco().contasAPagar).toHaveLength(4)
  })

  it('cancelado depois de lançado: vira pendência; conta paga pede estorno ou fica como está', async () => {
    montar(umaNota())
    naLista(1, xmlCte(1, { dup: DUP }))
    await motor.buscarCtes()
    naFocus.push(resumo(1, { versao: 9, situacao: 'cancelado' }))
    await motor.buscarCtes()
    expect(await pendentes('frete_conferir')).toMatchObject([{ descricao: expect.stringContaining('Cancelado pela transportadora'), telas: [] }])
    const b = banco()
    montar({ contasAPagar: [{ ...b.contasAPagar[0], status: 'pago', valorPagoPrincipal: 140 }] })
    expect(await agir(1, 'nao-lancar', { motivo: 'cancelado' })).toMatchObject({ status: 409, mensagem: expect.stringContaining('Estorne') })
    expect(prod('pa').precoCusto).toBe(24)
    expect((await agir(1, 'conferido', { motivo: 'vai devolver' })).status).toBe(200)
    expect(await pendentes('frete_conferir')).toHaveLength(0)
    expect(await doCte(1)).toMatchObject({ situacao: 'resolvido', lancado: true })
    expect(prod('pa').precoCusto).toBe(24)
  })

  it('em dúvida: vira pendência, e confirmar lança; dúvida nova volta a perguntar', async () => {
    montar({ recebimentosCompra: [entrada(1, [item('a', 'pa', 10, 100, { detalheCusto: { frete: 20 } })])], produtos: [produto('pa', 10, 10)], movimentosEstoque: [compra('nf1', 'pa', 10)] })
    naLista(1)
    await motor.buscarCtes()
    expect(await pendentes('frete_conferir')).toHaveLength(1)
    expect((await agir(1, 'lancar', { soCusto: true })).status).toBe(409)
    expect((await agir(1, 'lancar')).mensagem).toContain('Falta informar o vencimento')
    expect(prod('pa').precoCusto).toBe(24)
    const b = banco()
    b.recebimentosCompra[0].xml = '<nfeProc><transp><modFrete>0</modFrete></transp></nfeProc>'
    salvarBanco(b)
    expect(await doCte(1)).toMatchObject({ situacao: 'conferir', lancado: true })
  })

  it('NF-e que nunca chega vira pendência depois de 15 dias', async () => {
    const dias = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString()
    montar({ focusNfe: { ...banco().focusNfe, ctes: { ...LIGADA, desde: '2026-01-01' } } })
    naLista(1, xmlCte(1), { data_emissao: dias(3) })
    await motor.buscarCtes()
    expect(await pendentes('frete_conferir')).toHaveLength(0)
    montar({ ctesFocusRecebidos: [{ ...banco().ctesFocusRecebidos[0], dataEmissao: dias(20) }] })
    expect(await pendentes('frete_conferir')).toHaveLength(1)
    await agir(1, 'nao-lancar', { motivo: 'nota recusada na porta' })
    expect(await pendentes('frete_conferir')).toHaveLength(0)
  })

  it('valor a receber zero: não cria conta', async () => {
    montar(umaNota())
    naLista(1, xmlCte(1, { receber: '0.00', dup: [['2027-01-15', '150.00']] }))
    await motor.buscarCtes()
    expect(banco().contasAPagar).toEqual([])
    expect(await doCte(1)).toMatchObject({ situacao: 'conferir', valor: 0, podeLancar: false, explicacao: expect.stringContaining('zero') })
  })

  it('vencimento com o ano trocado é recusado; a conta criada pode ser corrigida e excluída', async () => {
    montar(umaNota())
    naLista(1)
    await motor.buscarCtes()
    for (const errado of ['0206-01-20', '2206-01-20', '2026-12-01']) expect((await agir(1, 'vencimento', { vencimento: errado })).status).toBe(400)
    expect(banco().contasAPagar).toEqual([])
    expect((await agir(1, 'vencimento', { vencimento: '2027-01-20' })).status).toBe(200)
    const { contaEditavel } = await import('@/lib/contas-a-pagar')
    const [conta] = banco().contasAPagar
    expect(contaEditavel(conta)).toBe(true)
    expect(contaEditavel({ ...conta, status: 'pago' })).toBe(false)
    expect(contaEditavel({ ...conta, origem: 'recebimento_compra' })).toBe(false)
    montar({ contasAPagar: [] })
    expect(await doCte(1)).toMatchObject({ situacao: 'vinculado', contas: [], contasExcluidas: [conta.codigo] })
  })

  it('nota FOB que entrou sem CT-e aparece na tela até o CT-e chegar', async () => {
    montar({ recebimentosCompra: [entrada(1, []), nota(2, '1')] })
    expect(await tela()).toMatchObject({ esperandoCte: { total: 2 } })
    naLista(1, xmlCte(1, { dup: DUP }))
    await motor.buscarCtes()
    expect((await tela()).esperandoCte).toMatchObject({ total: 1, notas: [{ id: 'nf2', entradaEm: null }] })
  })

  it('fim da homologação: custo de compra antiga volta, e o frete é lançado de novo uma vez', async () => {
    montar({ recebimentosCompra: [entrada(1, [item('a', 'pa', 10, 100)])], produtos: [produto('pa', 10, 10)], movimentosEstoque: [compra('nf1', 'pa', 10)] })
    const inicio = banco()
    naLista(1, xmlCte(1, { dup: DUP }))
    await motor.buscarCtes()
    const atual = banco()
    const { aplicarEncerramento } = await import('./homologacao')
    aplicarEncerramento(atual as never, inicio as never, 'Ana')
    expect(atual.produtos[0]).toMatchObject({ precoCusto: 10, ultimoCustoCompra: 10 })
    expect(atual.contasAPagar).toEqual([])
    salvarBanco(atual)
    await motor.lancarFretesPendentes()
    expect(prod('pa').precoCusto).toBe(24)
    expect(banco().contasAPagar).toHaveLength(1)
  })
})

describe('precificação', () => {
  it('frete de CT-e entra cheio no custo, sem gerar crédito', async () => {
    const { custoDeAquisicao } = await import('@/lib/precificacao')
    const { normalizarParametrizacao } = await import('@/lib/parametrizacao-custos')
    const p = normalizarParametrizacao({ regimeTributario: 'lucro_real', pis: 1.65, cofins: 7.6 } as never)
    const base = { precoTabela: 100, desconto: 0, ipi: 0, frete: 0, outras: 0, st: 0, icms: 18, cbsIbs: 0 }
    const sem = custoDeAquisicao(base, p, null, '2026-12-22')
    const com = custoDeAquisicao({ ...base, freteForaDaNota: 14 }, p, null, '2026-12-22')
    expect(com.custo - sem.custo).toBeCloseTo(14, 6)
    expect(com).toMatchObject({ frete: 14, creditoPisCofins: sem.creditoPisCofins })
  })
})
