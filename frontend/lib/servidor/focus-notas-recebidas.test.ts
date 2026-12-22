// @vitest-environment node
/**
 * Busca automática de notas de compra na Focus, pela API, com a Focus simulada: nenhuma chamada sai
 * para a internet.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { NextRequest } from 'next/server'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

type Rota = (req: NextRequest, contexto: { params: Promise<{ rota: string[] }> }) => Promise<Response>
type Linha = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any

const TOKEN = 'token-de-producao-de-teste-123'
const CNPJ = '11222333000181'
const FORNECEDOR = '12345678000195'
const chaveDe = (n: number) => `352612${FORNECEDOR}55001${String(n).padStart(9, '0')}1000012345`.slice(0, 44)
const xmlDe = (n: number, extra: { destinatario?: string; finalidade?: string } = {}) => `<?xml version="1.0"?><nfeProc><NFe><infNFe Id="NFe${chaveDe(n)}" versao="4.00">
<ide><nNF>${n}</nNF><serie>1</serie><dhEmi>2026-12-10T10:00:00-03:00</dhEmi><tpNF>1</tpNF><finNFe>${extra.finalidade ?? '1'}</finNFe><tpAmb>1</tpAmb></ide>
<emit><CNPJ>${FORNECEDOR}</CNPJ><xNome>Cimentos</xNome></emit><dest><CNPJ>${extra.destinatario ?? CNPJ}</CNPJ><xNome>Empresa</xNome></dest>
<det nItem="1"><prod><cProd>F1</cProd><cEAN>SEM GTIN</cEAN><xProd>CIMENTO</xProd><uCom>SC</uCom><qCom>10</qCom><vUnCom>30</vUnCom><vProd>300.00</vProd></prod></det>
<total><ICMSTot><vNF>300.00</vNF></ICMSTot></total></infNFe></NFe></nfeProc>`

const pastaOriginal = process.cwd()
let pasta = ''
let api: { GET: Rota; POST: Rota }
let motor: typeof import('./focus-notas-recebidas')

const arquivo = (nome: string) => path.join(pasta, 'dados', nome)
const banco = () => JSON.parse(readFileSync(arquivo('db.json'), 'utf8')) as Linha
const pessoa = (id: string, cargoId: string) => ({ id, nome: `Pessoa ${id}`, cargoId, ativo: true, acesso: { habilitado: true } })

function bancoDeTeste(recebidas: Linha | null, extra: Linha = {}) {
  const em = new Date().toISOString()
  return {
    usuarios: [],
    papeis: [],
    empresas: [{ id: 'e1', name: 'Empresa teste', cnpj: '11.222.333/0001-81', active: true }],
    cargos: [
      { id: 'cg-admin', nome: 'Administrador', acesso: { administrador: true, paginas: [], permissoes: [] } },
      { id: 'cg-comp', nome: 'Compras', acesso: { administrador: false, paginas: ['entrada-notas', 'configuracoes'], permissoes: ['compras:view', 'compras:edit', 'configuracoes:view', 'configuracoes:edit'], bloqueios: [] } },
      { id: 'cg-vend', nome: 'Vendas', acesso: { administrador: false, paginas: ['orcamentos'], permissoes: ['vendas:view'], bloqueios: [] } },
    ],
    funcionarios: [pessoa('adm', 'cg-admin'), pessoa('comp', 'cg-comp'), pessoa('vend', 'cg-vend')],
    sessoes: Object.fromEntries(['adm', 'comp', 'vend'].map((p) => [`tk-${p}`, { pessoaId: p, criadaEm: em }])),
    fornecedores: [],
    produtos: [],
    recebimentosCompra: [],
    focusNfe: { apiToken: 'token-de-homologacao', homologacao: true, ...(recebidas ? { recebidas } : {}) },
    ...extra,
  }
}
const LIGADA = { tokenProducao: TOKEN, ligada: true, cienciaAutomatica: true, desde: '2026-12-01', versao: 0 }
const gravar = (recebidas: Linha | null, extra: Linha = {}) => writeFileSync(arquivo('db.json'), JSON.stringify(bancoDeTeste(recebidas, extra)))

// ─── Focus simulada ──────────────────────────────────────────────────────────
let naFocus: Linha[] = []
let xmls: Record<string, string> = {}
let chamadas: { metodo: string; url: string; autorizacao: string; corpo: Linha | null }[] = []
let especial: ((metodo: string, url: string) => Response | null) | null = null
const resp = (corpo: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(typeof corpo === 'string' ? corpo : JSON.stringify(corpo), { status, headers })

const resumo = (n: number, extra: Linha = {}): Linha => ({
  chave_nfe: chaveDe(n), nome_emitente: 'Cimentos', documento_emitente: FORNECEDOR, valor_total: '300.00', data_emissao: '2026-12-10T10:00:00-03:00',
  situacao: 'autorizada', manifestacao_destinatario: 'nulo', nfe_completa: false, tipo_nfe: '1', versao: n, ...extra,
})

function focusSimulada(entrada: unknown, opcoes?: { method?: string; headers?: Record<string, string>; body?: string }) {
  const url = String(entrada)
  const metodo = opcoes?.method ?? 'GET'
  chamadas.push({ metodo, url, autorizacao: String(opcoes?.headers?.Authorization ?? ''), corpo: opcoes?.body ? JSON.parse(opcoes.body) : null })
  const forcada = especial?.(metodo, url)
  if (forcada) return Promise.resolve(forcada)
  const u = new URL(url)
  if (u.pathname === '/v2/nfes_recebidas') {
    const versao = Number(u.searchParams.get('versao') ?? 0)
    const lista = naFocus.filter((n) => n.versao > versao).sort((a, b) => a.versao - b.versao).slice(0, 100)
    return Promise.resolve(resp(lista, 200, { 'x-max-version': String(lista.at(-1)?.versao ?? versao) }))
  }
  const chave = /nfes_recebidas\/(\d{44})/.exec(u.pathname)![1]
  if (metodo === 'POST') return Promise.resolve(resp({ status: 'evento_registrado', status_sefaz: '135' }))
  return Promise.resolve(xmls[chave] ? resp(xmls[chave]) : resp({ codigo: 'nao_encontrada', mensagem: 'Documento fiscal não encontrado' }, 404))
}
const posts = () => chamadas.filter((c) => c.metodo === 'POST')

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
const buscar = async (antecipada = false) => {
  const b = motor.buscarNotas(antecipada)
  await b.fim
  return b.trabalho
}

beforeAll(async () => {
  pasta = mkdtempSync(path.join(tmpdir(), 'erp-focus-recebidas-teste-'))
  mkdirSync(path.join(pasta, 'dados'))
  gravar(null)
  process.chdir(pasta)
  api = (await import('@/app/api/[...rota]/route')) as unknown as typeof api
  motor = await import('./focus-notas-recebidas')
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

describe('busca automática de notas na Focus', () => {
  it('acha a nota, registra a ciência, baixa o XML e põe em Em análise, sem ninguém clicar', async () => {
    naFocus = [resumo(1)]
    xmls = { [chaveDe(1)]: xmlDe(1) }
    await motor.buscarSeChegouAHora()
    expect(posts()).toHaveLength(1)
    expect(posts()[0]).toMatchObject({ url: `https://api.focusnfe.com.br/v2/nfes_recebidas/${chaveDe(1)}/manifesto`, corpo: { tipo: 'ciencia' } })
    expect(chamadas.every((c) => c.url.startsWith('https://api.focusnfe.com.br/') && c.autorizacao === `Basic ${Buffer.from(`${TOKEN}:`).toString('base64')}`)).toBe(true)
    const b = banco()
    expect(b.recebimentosCompra).toHaveLength(1)
    expect(b.recebimentosCompra[0]).toMatchObject({ chaveAcesso: chaveDe(1), status: 'vinculo', origem: 'focus', valorTotal: 300 })
    expect(b.focusNfe.recebidas).toMatchObject({ versao: 1, erro: '' })
    // O token de emissão continua o mesmo.
    expect(b.focusNfe.apiToken).toBe('token-de-homologacao')
    const lista = (await chamar('GET', '/focus-nfe/nfe-recebidas?painel=analise')).json.notas
    expect(lista).toHaveLength(1)
    expect(lista[0].origem).toBe('focus')
  })

  it('só roda na hora marcada, e a segunda busca pede só o que é novo e não duplica', async () => {
    naFocus = [resumo(1)]
    xmls = { [chaveDe(1)]: xmlDe(1) }
    await motor.buscarSeChegouAHora()
    chamadas = []
    await motor.buscarSeChegouAHora()
    expect(chamadas).toHaveLength(0)
    await buscar()
    expect(chamadas).toHaveLength(1)
    expect(chamadas[0].url).toContain('versao=1')
    expect(banco().recebimentosCompra).toHaveLength(1)
  })

  it('XML ainda não liberado: espera sem repetir a ciência, e entra quando chega', async () => {
    naFocus = [resumo(1)]
    await buscar()
    expect(banco().notasFocusRecebidas[0]).toMatchObject({ status: 'aguardando', tentativas: 1 })
    chamadas = []
    await buscar()
    expect(chamadas.filter((c) => c.url.includes('.xml'))).toHaveLength(0)
    xmls = { [chaveDe(1)]: xmlDe(1) }
    // Quem clica em BUSCAR antecipa: não espera o prazo da próxima tentativa.
    await buscar(true)
    expect(posts()).toHaveLength(0)
    expect(banco().recebimentosCompra).toHaveLength(1)
  })

  it('a SEFAZ liberou o completo (a lista mudou): tenta na hora, sem esperar o prazo', async () => {
    naFocus = [resumo(1)]
    await buscar()
    naFocus = [resumo(1, { versao: 9, nfe_completa: true, manifestacao_destinatario: 'ciencia' })]
    xmls = { [chaveDe(1)]: xmlDe(1) }
    await buscar()
    expect(banco().recebimentosCompra).toHaveLength(1)
  })

  it('ciência automática desligada: não registra nada na SEFAZ; o botão da nota registra', async () => {
    gravar({ ...LIGADA, cienciaAutomatica: false })
    naFocus = [resumo(1)]
    xmls = { [chaveDe(1)]: xmlDe(1) }
    await buscar(true)
    expect(posts()).toHaveLength(0)
    const tela = (await chamar('GET', '/focus-nfe/nfe-recebidas/pendentes', {}, 'tk-comp')).json
    expect(tela.notas[0]).toMatchObject({ numero: '1', podeDarCiencia: true })
    const r = await chamar('POST', `/focus-nfe/nfe-recebidas/pendentes/${tela.notas[0].id}/ciencia`, {}, 'tk-comp')
    expect(r.status).toBe(200)
    expect(posts()).toHaveLength(1)
    expect(banco().recebimentosCompra).toHaveLength(1)
    expect(banco().notasFocusRecebidas[0].cienciaPorNome).toBe('Pessoa comp')
  })

  it('ciência fora do prazo: escreve o motivo e não insiste', async () => {
    naFocus = [resumo(1)]
    especial = (m) => (m === 'POST' ? resp({ status: 'erro', status_sefaz: '596', mensagem_sefaz: 'Evento apresentado fora do prazo' }) : null)
    for (let i = 0; i < 5; i++) await buscar()
    expect(posts()).toHaveLength(1)
    const tela = (await chamar('GET', '/focus-nfe/nfe-recebidas/pendentes')).json
    expect(tela.notas[0].explicacao).toMatch(/fora do prazo.*não tenta mais sozinho/)
  })

  it('SEFAZ fora do ar na ciência: tenta de novo sozinho quantas vezes precisar', async () => {
    naFocus = [resumo(1)]
    xmls = { [chaveDe(1)]: xmlDe(1) }
    especial = (m) => (m === 'POST' ? resp({ status: 'erro', status_sefaz: '108', mensagem_sefaz: 'Serviço paralisado' }) : null)
    for (let i = 0; i < 5; i++) await buscar(true)
    expect(posts()).toHaveLength(5)
    // Sozinho, respeita a espera entre as tentativas.
    await buscar()
    expect(posts()).toHaveLength(5)
    especial = null
    await buscar(true)
    expect(banco().recebimentosCompra).toHaveLength(1)
  })

  it('uma nota com problema na Focus não segura as outras', async () => {
    naFocus = [resumo(1), resumo(2)]
    xmls = { [chaveDe(1)]: xmlDe(1), [chaveDe(2)]: xmlDe(2) }
    especial = (_, url) => (url.includes(`${chaveDe(1)}.xml`) ? resp({}, 500) : null)
    await buscar()
    const b = banco()
    expect(b.recebimentosCompra.map((r: Linha) => r.chaveAcesso)).toEqual([chaveDe(2)])
    expect(b.notasFocusRecebidas.find((n: Linha) => n.chave === chaveDe(1)).proximaTentativaEm).toBeTruthy()
  })

  it('cancelada pelo fornecedor antes de entrar: nem a busca nem a importação à mão aceitam', async () => {
    naFocus = [resumo(1, { situacao: 'cancelada', data_emissao: '2026-10-01T10:00:00-03:00' })]
    await buscar()
    expect(posts()).toHaveLength(0)
    const r = await chamar('POST', '/focus-nfe/nfe-recebidas/importar-xml', { xml: xmlDe(1) })
    expect(r.status).toBe(409)
    expect(r.mensagem).toContain('cancelou')
    expect(banco().recebimentosCompra).toHaveLength(0)
  })

  it('recusada na SEFAZ depois de entrar na fila, ou anterior à nova data: não segue', async () => {
    gravar({ ...LIGADA, cienciaAutomatica: false })
    naFocus = [resumo(1), resumo(2)]
    await buscar()
    naFocus = [resumo(1, { versao: 9, manifestacao_destinatario: 'desconhecimento' })]
    await buscar()
    expect(banco().notasFocusRecebidas.find((n: Linha) => n.chave === chaveDe(1)).status).toBe('ignorada')
    await chamar('POST', '/focus-nfe/recebidas', { ligada: true, cienciaAutomatica: true, desde: '2026-12-15' })
    chamadas = []
    await buscar()
    expect(posts()).toHaveLength(0)
  })

  it('quem não pode importar notas não registra ciência', async () => {
    const semImportar = bancoDeTeste({ ...LIGADA, cienciaAutomatica: false })
    semImportar.cargos[1].acesso.bloqueios = ['entrada-notas/importar'] as never[]
    writeFileSync(arquivo('db.json'), JSON.stringify(semImportar))
    naFocus = [resumo(1)]
    await buscar()
    const { id } = banco().notasFocusRecebidas[0]
    expect((await chamar('POST', `/focus-nfe/nfe-recebidas/pendentes/${id}/ciencia`, {}, 'tk-comp')).status).toBe(403)
    expect(posts()).toHaveLength(0)
  })

  it('ciência que já existia na SEFAZ (573) conta como registrada', async () => {
    naFocus = [resumo(1)]
    xmls = { [chaveDe(1)]: xmlDe(1) }
    especial = (m) => (m === 'POST' ? resp({ status: 'erro', status_sefaz: '573', mensagem_sefaz: 'Duplicidade de evento' }, 400) : null)
    await buscar()
    expect(banco().recebimentosCompra).toHaveLength(1)
  })

  it('não traz: nota antiga, da própria empresa, de devolução e a que foi recusada aqui', async () => {
    gravar(LIGADA, { recebimentosCompra: [{ id: 'r4', numero: 1, chaveAcesso: chaveDe(4), status: 'cancelado' }] })
    naFocus = [
      resumo(1, { data_emissao: '2026-11-30T10:00:00-03:00' }),
      resumo(2, { documento_emitente: CNPJ }),
      resumo(3),
      resumo(4),
    ]
    xmls = { [chaveDe(3)]: xmlDe(3, { finalidade: '4' }), [chaveDe(4)]: xmlDe(4) }
    await buscar()
    expect(banco().recebimentosCompra).toHaveLength(1)
    expect(posts()).toHaveLength(1)
    const tela = (await chamar('GET', '/focus-nfe/nfe-recebidas/pendentes')).json
    expect(tela.notas.map((n: Linha) => [n.numero, n.status]).sort()).toEqual([['2', 'ignorada'], ['3', 'ignorada']])
    expect(tela.notas.find((n: Linha) => n.numero === '3').explicacao).toContain('devolução')
  })

  it('fornecedor cancelou depois: a nota fica travada e avisada', async () => {
    naFocus = [resumo(1)]
    xmls = { [chaveDe(1)]: xmlDe(1) }
    await buscar()
    naFocus = [resumo(1, { versao: 5, situacao: 'cancelada' })]
    await buscar()
    const { id } = banco().recebimentosCompra[0]
    const nota = (await chamar('GET', `/entrada-notas/${id}`)).json.nota
    expect(nota.analise.cadastro.bloqueios[0]).toContain('cancelou esta nota na SEFAZ')
    expect((await chamar('POST', `/entrada-notas/${id}/lancar`, { modo: 'contagem' })).mensagem).toContain('cancelou esta nota')
  })

  it('mais de 100 notas: lê todas as páginas e deixa o resto para daqui a pouco', async () => {
    naFocus = Array.from({ length: 130 }, (_, i) => resumo(i + 1))
    await buscar()
    const b = banco()
    expect(b.notasFocusRecebidas).toHaveLength(130)
    expect(b.focusNfe.recebidas.versao).toBe(130)
    expect(chamadas.length).toBeLessThan(100)
    expect(new Date(b.focusNfe.recebidas.proximaEm).getTime() - Date.now()).toBeLessThan(3 * 60_000)
  })

  it('Focus fora do ar, token recusado e limite: escreve o erro, não perde a versão e segue depois', async () => {
    naFocus = [resumo(1)]
    xmls = { [chaveDe(1)]: xmlDe(1) }
    for (const [status, texto] of [[503, 'com problema'], [401, 'recusou o token'], [429, 'esperar']] as const) {
      especial = () => resp({}, status)
      expect((await buscar()).mensagem).toContain(texto)
      expect(banco().focusNfe.recebidas.versao).toBe(0)
      expect((await chamar('GET', '/focus-nfe/nfe-recebidas/pendentes')).json.erro).toContain(texto)
    }
    especial = null
    await buscar()
    expect(banco().focusNfe.recebidas.erro).toBe('')
    expect(banco().recebimentosCompra).toHaveLength(1)
  })

  it('fase de testes: busca normalmente e, ao encerrar, a nota real volta para Em análise', async () => {
    gravar(LIGADA, { homologacao: { ativo: true, ligadoEm: new Date().toISOString() } })
    const inicio = banco()
    naFocus = [resumo(1)]
    xmls = { [chaveDe(1)]: xmlDe(1) }
    await buscar()
    expect(banco().recebimentosCompra).toHaveLength(1)
    const { aplicarEncerramento } = await import('./homologacao')
    const depois = banco()
    aplicarEncerramento(depois as never, inicio as never, 'Admin')
    writeFileSync(arquivo('db.json'), JSON.stringify(depois))
    expect(banco().recebimentosCompra).toHaveLength(0)
    chamadas = []
    await buscar()
    expect(banco().recebimentosCompra).toHaveLength(1)
    // A ciência já estava registrada: não repete o evento na SEFAZ.
    expect(posts()).toHaveLength(0)
  })

  it('BUSCAR antecipa pela tela e acompanha até terminar', async () => {
    naFocus = [resumo(1)]
    xmls = { [chaveDe(1)]: xmlDe(1) }
    const inicio = await chamar('POST', '/focus-nfe/jobs/sincronizar', {}, 'tk-comp')
    expect(inicio.status).toBe(200)
    await vi.waitFor(async () => {
      const { json } = await chamar('GET', `/focus-nfe/jobs/${inicio.json.jobId}`, {}, 'tk-comp')
      expect(json.job).toMatchObject({ status: 'ok' })
      expect(json.job.mensagem).toContain('1 nota(s) entraram')
    }, 10_000)
    expect((await chamar('POST', '/focus-nfe/jobs/sincronizar', {}, 'tk-vend')).status).toBe(403)
  })

  it('sem token: não chama a Focus e diz o que falta', async () => {
    gravar(null)
    await motor.buscarSeChegouAHora()
    const r = await chamar('POST', '/focus-nfe/jobs/sincronizar')
    expect(r.status).toBe(409)
    expect(r.mensagem).toContain('token de produção')
    expect(chamadas).toHaveLength(0)
  })
})

describe('configuração da busca', () => {
  const corpo = { tokenProducao: TOKEN, ligada: true, cienciaAutomatica: true, desde: '2026-12-01' }

  it('confere o token na Focus, liga e nunca devolve o token nem o grava na auditoria', async () => {
    gravar(null)
    const r = await chamar('POST', '/focus-nfe/recebidas', corpo)
    expect(r.status).toBe(200)
    expect(r.json.config).toMatchObject({ configurada: true, ligada: true, impedimento: '' })
    expect(JSON.stringify(r.json)).not.toContain(TOKEN)
    expect(JSON.stringify((await chamar('GET', '/focus-nfe/config')).json)).not.toContain(TOKEN)
    expect(posts()).toHaveLength(0)
    await vi.waitFor(() => expect(existsSync(arquivo('auditoria.jsonl'))).toBe(true))
    expect(readFileSync(arquivo('auditoria.jsonl'), 'utf8')).not.toContain(TOKEN)
  })

  it('token recusado ou recebimento desligado na Focus: explica e não salva', async () => {
    gravar(null)
    especial = () => resp('HTTP Basic: Access denied.', 401)
    expect((await chamar('POST', '/focus-nfe/recebidas', corpo)).mensagem).toMatch(/recusou o token.*Nada foi salvo/)
    especial = () => resp({ codigo: 'permissao_negada', mensagem: 'CNPJ não autorizado' }, 403)
    expect((await chamar('POST', '/focus-nfe/recebidas', corpo)).mensagem).toMatch(/CNPJ não autorizado.*recebimento de NF-e/)
    expect(banco().focusNfe.recebidas).toBeUndefined()
  })

  it('só o Administrador, com data válida', async () => {
    expect((await chamar('POST', '/focus-nfe/recebidas', corpo, 'tk-comp')).status).toBe(403)
    expect((await chamar('POST', '/focus-nfe/recebidas', { ...corpo, desde: '2026-02-31' })).status).toBe(400)
    expect(chamadas).toHaveLength(0)
  })

  it('trocar o token de emissão não apaga a busca, e desligar mantém o token', async () => {
    await chamar('POST', '/focus-nfe/config', { apiToken: 'outro-token-de-teste', homologacao: true })
    expect(banco().focusNfe.recebidas.tokenProducao).toBe(TOKEN)
    const r = await chamar('POST', '/focus-nfe/recebidas', { ...corpo, tokenProducao: '', ligada: false })
    expect(r.json.config).toMatchObject({ configurada: true, ligada: false })
    expect(r.json.config.impedimento).toContain('desligada')
  })
})
