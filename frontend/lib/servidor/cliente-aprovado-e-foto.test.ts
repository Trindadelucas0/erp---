// @vitest-environment node
/**
 * Pela API, num banco de teste em pasta temporária: fornecedor e transportadora que também são cliente
 * aprovado (item 84) e a foto do produto recém-criado por quem não edita produto (item 41).
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { NextRequest } from 'next/server'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

type Registro = Record<string, any>
type Tratar = (req: NextRequest, contexto: { params: Promise<{ rota: string[] }> }) => Promise<Response>

const pastaOriginal = process.cwd()
let pasta = ''
let tratar: Record<string, Tratar>
const agora = new Date().toISOString()
const CNPJ = '11222333000181'
const OUTRO = '11444777000161'

const cargo = (id: string, permitidas: string[]) => ({ id, nome: id, acesso: { administrador: false, permitidas } })
const pessoa = (id: string, cargoId: string) => ({ id, nome: `Pessoa ${id}`, cargoId, ativo: true, acesso: { habilitado: true } })
const FORNECEDORES = ['fornecedores/ver', 'fornecedores/create', 'fornecedores/edit', 'transportadoras/ver', 'transportadoras/create', 'transportadoras/edit']

const dados = {
  tipo: 'PJ', nome: 'COMERCIAL TESTE LTDA', nomeFantasia: 'TESTE', cnpj: CNPJ, ie: '123456789', email: 'a@exemplo.com', telefone: '3133330000',
  cep: '30110000', logradouro: 'RUA DAS FLORES', numero: '10', bairro: 'CENTRO', cidade: 'BELO HORIZONTE', estado: 'MG',
}

function bancoDeTeste(extra: Registro = {}): Registro {
  const pessoas = ['adm', 'forn', 'liberado', 'semEditarCliente', 'cria', 'cria2', 'edita']
  return {
    usuarios: [], papeis: [], ncms: [], auditoria: [], pessoas: {}, contasBancariasPessoas: {},
    cargos: [
      { id: 'cg-admin', nome: 'Administrador', fixo: 'administrador', acesso: { administrador: true, permitidas: [] } },
      cargo('cg-forn', FORNECEDORES),
      cargo('cg-lib', [...FORNECEDORES, 'clientes/ver', 'clientes/edit', 'clientes/editar-aprovado']),
      cargo('cg-ver', [...FORNECEDORES, 'clientes/ver', 'clientes/edit']),
      cargo('cg-cria', ['produtos/ver', 'produtos/create']),
      cargo('cg-edita', ['produtos/ver', 'produtos/create', 'produtos/edit']),
    ],
    funcionarios: [
      pessoa('adm', 'cg-admin'), pessoa('forn', 'cg-forn'), pessoa('liberado', 'cg-lib'), pessoa('semEditarCliente', 'cg-ver'),
      pessoa('cria', 'cg-cria'), pessoa('cria2', 'cg-cria'), pessoa('edita', 'cg-edita'),
    ],
    sessoes: Object.fromEntries(pessoas.map((p) => [`tk-${p}`, { pessoaId: p, criadaEm: agora }])),
    clientes: [{ id: 'c1', codigo: 1, ...dados, statusAprovacao: 'ativo', ativo: true, createdAt: agora, updatedAt: agora }],
    fornecedores: [{ id: 'f1', ...dados, tipoRevenda: true, ativo: true, createdAt: agora, updatedAt: agora }],
    transportadoras: [],
    produtos: [],
    ...extra,
  }
}

const arquivo = () => path.join(pasta, 'dados', 'db.json')
const achar = (colecao: string, id: string): Registro => JSON.parse(readFileSync(arquivo(), 'utf8'))[colecao].find((r: Registro) => r.id === id)
const usarBanco = (extra: Registro = {}) => writeFileSync(arquivo(), JSON.stringify(bancoDeTeste(extra)))

async function chamar(quem: string, metodo: string, rota: string, corpo?: unknown) {
  const req = new NextRequest(`http://localhost/api${rota}`, {
    method: metodo,
    headers: { authorization: `Bearer tk-${quem}`, 'content-type': 'application/json' },
    body: corpo === undefined ? undefined : JSON.stringify(corpo),
  })
  const r = await tratar[metodo](req, { params: Promise.resolve({ rota: rota.split('/').filter(Boolean) }) })
  return { status: r.status, json: (await r.json().catch(() => ({}))) as Registro }
}

beforeAll(async () => {
  pasta = mkdtempSync(path.join(tmpdir(), 'erp-aprovado-'))
  mkdirSync(path.join(pasta, 'dados'))
  usarBanco()
  process.chdir(pasta)
  tratar = (await import('@/app/api/[...rota]/route')) as unknown as Record<string, Tratar>
}, 120_000)
beforeEach(() => usarBanco())
afterAll(() => {
  process.chdir(pastaOriginal)
  rmSync(pasta, { recursive: true, force: true })
})

describe('fornecedor que também é cliente aprovado (item 84)', () => {
  it.each([
    ['nome', { nome: 'OUTRO NOME LTDA' }],
    ['IE', { ie: '999' }],
    ['telefone', { telefone: '3199998888' }],
    ['endereço', { logradouro: 'RUA NOVA' }],
    ['campo esvaziado', { email: null }],
  ])('sem a liberação não muda %s, e nada é gravado', async (_o, mudanca) => {
    const r = await chamar('forn', 'PUT', '/fornecedores/f1', { ...mudanca, observacoes: 'x' })
    expect(r.status).toBe(403)
    expect(JSON.stringify(r.json)).toContain('Editar cliente já aprovado')
    expect(achar('clientes', 'c1')).toMatchObject(dados)
    expect(achar('fornecedores', 'f1')).toMatchObject(dados)
    expect(achar('fornecedores', 'f1').observacoes).toBeUndefined()
  })

  it('ter a tela Clientes e editar cliente não basta sem “Editar cliente já aprovado”', async () => {
    expect((await chamar('semEditarCliente', 'PUT', '/fornecedores/f1', { nome: 'X LTDA' })).status).toBe(403)
  })

  it('o que é só do fornecedor continua livre, mesmo com os dados iguais (com máscara) no corpo', async () => {
    const r = await chamar('forn', 'PUT', '/fornecedores/f1', {
      ...dados, cep: '30110-000', telefone: '(31) 3333-0000', celularWhatsapp: false, complemento: null, contatos: [], observacoes: 'entrega às terças', pedidoMinimo: 500,
    })
    expect(r.status).toBe(200)
    expect(achar('fornecedores', 'f1')).toMatchObject({ observacoes: 'entrega às terças', pedidoMinimo: 500 })
    expect((await chamar('forn', 'PATCH', '/fornecedores/f1/ativo', { ativo: false })).status).toBe(200)
  })

  it('com a liberação (ou Administrador) muda, e o cliente recebe', async () => {
    expect((await chamar('liberado', 'PUT', '/fornecedores/f1', { nome: 'NOME NOVO LTDA' })).status).toBe(200)
    expect(achar('clientes', 'c1').nome).toBe('NOME NOVO LTDA')
    expect((await chamar('adm', 'PUT', '/fornecedores/f1', { nome: 'DO ADM LTDA' })).status).toBe(200)
  })

  it('cliente pendente ou empresa que não é cliente: edita normalmente', async () => {
    usarBanco({ clientes: [{ ...bancoDeTeste().clientes[0], statusAprovacao: 'pendente_aprovacao' }] })
    expect((await chamar('forn', 'PUT', '/fornecedores/f1', { nome: 'PENDENTE LTDA' })).status).toBe(200)
    usarBanco({ clientes: [] })
    expect((await chamar('forn', 'PUT', '/fornecedores/f1', { nome: 'SO FORNECEDOR LTDA' })).status).toBe(200)
  })

  it('cadastro novo com o CNPJ do cliente: aproveita os dados dele e não os troca', async () => {
    usarBanco({ fornecedores: [] })
    expect((await chamar('forn', 'POST', '/fornecedores', { ...dados, nome: 'TROCADO LTDA', tipoRevenda: true })).status).toBe(403)
    const novo = await chamar('forn', 'POST', '/fornecedores', { tipo: 'PJ', cnpj: CNPJ, tipoRevenda: true })
    expect(novo.status).toBe(201)
    expect(achar('fornecedores', novo.json.id)).toMatchObject({ nome: dados.nome, ie: dados.ie, logradouro: dados.logradouro })
    expect(achar('clientes', 'c1')).toMatchObject(dados)
  })

  it('cadastro novo sem contas bancárias não apaga as que o cliente já tem', async () => {
    const contas = [{ banco: '001', agencia: '1', conta: '2', principal: true }]
    usarBanco({ fornecedores: [], contasBancariasPessoas: { [CNPJ]: contas } })
    expect((await chamar('forn', 'POST', '/fornecedores', { tipo: 'PJ', cnpj: CNPJ, dadosBancarios: [] })).status).toBe(201)
    expect(JSON.parse(readFileSync(arquivo(), 'utf8')).contasBancariasPessoas[CNPJ]).toEqual(contas)
  })

  it('trocar o CNPJ de um fornecedor para o do cliente não leva os dados do fornecedor para ele', async () => {
    usarBanco({ fornecedores: [{ id: 'f2', ...dados, cnpj: OUTRO, nome: 'OUTRA EMPRESA', ativo: true }] })
    expect((await chamar('forn', 'PUT', '/fornecedores/f2', { cnpj: CNPJ, nome: 'OUTRA EMPRESA' })).status).toBe(403)
    expect(achar('clientes', 'c1').nome).toBe(dados.nome)
  })

  it('a transportadora segue a mesma regra', async () => {
    usarBanco({ transportadoras: [{ id: 't1', ...dados, ativo: true }] })
    expect((await chamar('forn', 'PUT', '/transportadoras/t1', { cidade: 'CONTAGEM' })).status).toBe(403)
    expect((await chamar('forn', 'PUT', '/transportadoras/t1', { antt: '123' })).status).toBe(200)
  })

  it('a tela recebe do servidor se os dados estão travados', async () => {
    const travados = async (quem: string, doc = CNPJ) => (await chamar(quem, 'GET', `/fornecedores/por-documento/${doc}`)).json.dadosTravados
    expect(await travados('forn')).toBe(true)
    expect(await travados('liberado')).toBe(false)
    expect(await travados('adm')).toBe(false)
  })
})

describe('foto do produto recém-criado (item 41)', () => {
  const foto = { principal: 'data:image/jpeg;base64,AAAA', miniatura: 'data:image/jpeg;base64,BBBB' }
  const criar = async (quem: string) => String((await chamar(quem, 'POST', '/produtos', { nomeVenda: 'LAMPADA', criadoPorId: 'cria2' })).json.id)

  it('quem cadastra e não edita põe a foto no que criou, uma vez', async () => {
    const id = await criar('cria')
    expect(achar('produtos', id).criadoPorId).toBe('cria')
    expect((await chamar('cria', 'POST', `/produtos/${id}/foto`, foto)).status).toBe(200)
    expect(achar('produtos', id).urlFotoPrincipal).toBe(foto.principal)
    // Já tem foto: trocar ou tirar é editar.
    expect((await chamar('cria', 'POST', `/produtos/${id}/foto`, foto)).status).toBe(403)
    expect((await chamar('cria', 'DELETE', `/produtos/${id}/foto`)).status).toBe(403)
  })

  it('os outros campos e os produtos dos outros continuam fechados', async () => {
    const id = await criar('cria')
    expect((await chamar('cria', 'PUT', `/produtos/${id}`, { nomeVenda: 'OUTRO' })).status).toBe(403)
    expect((await chamar('cria2', 'POST', `/produtos/${id}/foto`, foto)).status).toBe(403)
    expect((await chamar('forn', 'POST', `/produtos/${id}/foto`, foto)).status).toBe(403)
  })

  it('copia a foto do produto duplicado', async () => {
    usarBanco({ produtos: [{ id: 'p1', sku: '1', nomeVenda: 'A', urlFotoPrincipal: foto.principal, urlFotoMiniatura: foto.miniatura }] })
    const id = await criar('cria')
    expect((await chamar('cria', 'POST', `/produtos/${id}/foto/copiar-de/p1`)).status).toBe(200)
    expect((await chamar('cria', 'POST', '/produtos/p1/foto', foto)).status).toBe(403)
  })

  it('passada uma hora, só quem edita; e quem edita não muda quem criou', async () => {
    const velho = new Date(Date.now() - 61 * 60_000).toISOString()
    usarBanco({ produtos: [{ id: 'p1', sku: '1', nomeVenda: 'A', criadoPorId: 'cria', createdAt: velho }] })
    expect((await chamar('cria', 'POST', '/produtos/p1/foto', foto)).status).toBe(403)
    expect((await chamar('edita', 'PUT', '/produtos/p1', { nomeVenda: 'B', criadoPorId: 'cria2' })).status).toBe(200)
    expect(achar('produtos', 'p1').criadoPorId).toBe('cria')
    expect((await chamar('edita', 'POST', '/produtos/p1/foto', foto)).status).toBe(200)
  })
})