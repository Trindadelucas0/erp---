// @vitest-environment node
/**
 * Cadastros de pessoas pela API, num banco de teste em pasta temporária: indicador de IE, contatos,
 * endereços e ponto do mapa entre os papéis do mesmo CNPJ, reprovação e CPF/CNPJ repetido.
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { NextRequest } from 'next/server'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { chaveDoEndereco } from '@/lib/ponto-entrega'

type Tratar = (req: NextRequest, contexto: { params: Promise<{ rota: string[] }> }) => Promise<Response>
type Dados = Record<string, unknown>

const pastaOriginal = process.cwd()
let pasta = ''
let tratar: Tratar

const CNPJ = '11222333000181'
const CPF = '52998224725'
const agora = new Date().toISOString()

const rua = { cep: '30110000', logradouro: 'RUA DAS FLORES', numero: '10', complemento: '', bairro: 'CENTRO', cidade: 'BELO HORIZONTE', estado: 'MG', codigoIbge: '3106200' }
const obra = { ...rua, logradouro: 'RUA DA OBRA', numero: '99' }
const pontoDe = (e: typeof rua) => ({ latitude: -19.9, longitude: -43.9, chave: chaveDoEndereco(e), atualizadoEm: agora })

function bancoDeTeste(extra: Dados = {}): Dados {
  return {
    usuarios: [],
    papeis: [],
    contasBancariasPessoas: {},
    ncms: [],
    auditoria: [],
    pessoas: {},
    cargos: [{ id: 'cg-admin', nome: 'Administrador', acesso: { administrador: true, paginas: [], permissoes: [] } }],
    funcionarios: [{ id: 'adm', nome: 'adm', cargoId: 'cg-admin', ativo: true, acesso: { habilitado: true } }],
    sessoes: { 'tk-adm': { pessoaId: 'adm', criadaEm: agora } },
    clientes: [],
    fornecedores: [],
    transportadoras: [],
    ...extra,
  }
}

const cliente = (extra: Dados = {}): Dados => ({
  id: 'c1', codigo: 1, tipo: 'PJ', nome: 'COMERCIAL TESTE LTDA', cnpj: CNPJ, ie: '123456789', indicadorIe: '1', statusAprovacao: 'ativo', ativo: true, createdAt: agora, updatedAt: agora, ...extra,
})

const caminhoDoBanco = () => path.join(pasta, 'dados', 'db.json')
const lista = (nome: string) => JSON.parse(readFileSync(caminhoDoBanco(), 'utf8'))[nome] as Dados[]
const registro = (nome: string, id: string) => lista(nome).find((r) => r.id === id)!

async function chamar(metodo: string, rota: string, corpo?: unknown) {
  const req = new NextRequest(`http://localhost/api${rota}`, {
    method: metodo,
    headers: { authorization: 'Bearer tk-adm', 'content-type': 'application/json' },
    body: corpo === undefined ? undefined : JSON.stringify(corpo),
  })
  const resposta = await tratar(req, { params: Promise.resolve({ rota: rota.split('/').filter(Boolean) }) })
  return { status: resposta.status, json: ((await resposta.json().catch(() => null)) ?? {}) as Dados }
}

const usarBanco = (extra: Dados) => writeFileSync(caminhoDoBanco(), JSON.stringify(bancoDeTeste(extra)))

beforeAll(async () => {
  pasta = mkdtempSync(path.join(tmpdir(), 'erp-cadastros-teste-'))
  mkdirSync(path.join(pasta, 'dados'))
  usarBanco({})
  process.chdir(pasta)
  tratar = (await import('@/app/api/[...rota]/route')).POST as unknown as Tratar
}, 120_000)

beforeEach(() => usarBanco({}))

afterAll(() => {
  process.chdir(pastaOriginal)
  rmSync(pasta, { recursive: true, force: true })
})

describe('indicador de IE (item 18)', () => {
  it('cadastrar o cliente também como transportadora mantém o indicador, mesmo com a tela antiga enviando 9', async () => {
    usarBanco({ clientes: [cliente()] })
    const r = await chamar('POST', '/transportadoras', { tipo: 'PJ', nome: 'COMERCIAL TESTE LTDA', cnpj: CNPJ, indicadorIe: '9' })
    expect(r.status).toBe(201)
    expect(registro('clientes', 'c1').indicadorIe).toBe('1')
    expect(lista('transportadoras')[0].indicadorIe).toBe('1')
  })

  it('marcar "IE isento" na transportadora continua valendo', async () => {
    usarBanco({ clientes: [cliente()], transportadoras: [cliente({ id: 't1' })] })
    await chamar('PUT', '/transportadoras/t1', { ie: 'ISENTO', indicadorIe: '2' })
    expect(registro('clientes', 'c1').indicadorIe).toBe('2')
  })
})

describe('contatos: lista e campos simples iguais (item 70)', () => {
  const contatos = [
    { tipo: 'email', valor: 'antigo@exemplo.com', descricao: '', whatsapp: false, principal: true },
    { tipo: 'telefone', valor: '3133330000', descricao: '', whatsapp: false, principal: true },
  ]

  it('a lista enviada atualiza o e-mail e o telefone que boleto e nota leem', async () => {
    usarBanco({ clientes: [cliente({ email: 'velho@exemplo.com', telefone: '1', celular: '31988887777' })] })
    await chamar('PUT', '/clientes/c1', { contatos })
    expect(registro('clientes', 'c1')).toMatchObject({ email: 'antigo@exemplo.com', telefone: '3133330000', celular: null })
  })

  it('campo simples alterado por outro papel entra na lista', async () => {
    const dados = { contatos, email: 'antigo@exemplo.com', telefone: '3133330000' }
    usarBanco({ clientes: [cliente(dados)], fornecedores: [cliente({ id: 'f1', ...dados })] })
    await chamar('PUT', '/fornecedores/f1', { email: 'novo@exemplo.com' })
    const c = registro('clientes', 'c1')
    expect(c.email).toBe('novo@exemplo.com')
    expect((c.contatos as Dados[]).map((x) => x.valor)).toEqual(['novo@exemplo.com', '3133330000'])
  })

  it('e-mail trocado no cadastro de funcionário chega à lista de contatos do cliente', async () => {
    const pf = { tipo: 'PF', cnpj: undefined, cpf: CPF, contatos, email: 'antigo@exemplo.com' }
    usarBanco({
      clientes: [cliente(pf)],
      funcionarios: [...(bancoDeTeste().funcionarios as Dados[]), { id: 'fn1', nome: 'FULANO TESTE', cpf: CPF, email: 'antigo@exemplo.com', ativo: true }],
    })
    await chamar('PUT', '/funcionarios/fn1', { email: 'novo@exemplo.com' })
    const c = registro('clientes', 'c1')
    expect(c.email).toBe('novo@exemplo.com')
    expect((c.contatos as Dados[])[0].valor).toBe('novo@exemplo.com')
  })

  it('voltar ao modo simples apaga a lista', async () => {
    usarBanco({ clientes: [cliente({ contatos, email: 'antigo@exemplo.com' })] })
    await chamar('PUT', '/clientes/c1', { email: 'novo@exemplo.com', telefone: null, contatos: [] })
    expect(registro('clientes', 'c1')).toMatchObject({ email: 'novo@exemplo.com', telefone: null, contatos: [] })
  })
})

describe('endereços e ponto do mapa (itens 70 e 71)', () => {
  const comPonto = [{ tipo: 'principal', apelido: '', ...rua, ponto: pontoDe(rua) }]
  const semPonto = [{ tipo: 'principal', apelido: '', ...rua }]

  it('salvar o fornecedor não apaga o ponto do mapa do cliente de mesmo CNPJ', async () => {
    // Situação antiga: o ponto ficou só no cliente, sem chegar ao fornecedor.
    usarBanco({
      clientes: [cliente({ ...rua, enderecos: comPonto })],
      fornecedores: [cliente({ id: 'f1', ...rua, enderecos: semPonto })],
      pessoas: { [CNPJ]: { documento: CNPJ, ...rua, enderecos: semPonto } },
    })
    await chamar('PUT', '/fornecedores/f1', { nome: 'NOVO NOME', enderecos: semPonto })
    const c = registro('clientes', 'c1')
    expect(c.nome).toBe('NOVO NOME')
    expect((c.enderecos as Dados[])[0].ponto).toMatchObject({ latitude: -19.9 })
  })

  it('endereço de entrega que só o cliente tinha continua; o que o fornecedor tirou sai', async () => {
    const extra = { tipo: 'entrega', apelido: 'OBRA', ...obra, ponto: pontoDe(obra) }
    usarBanco({
      clientes: [cliente({ ...rua, enderecos: [...comPonto, extra] })],
      fornecedores: [cliente({ id: 'f1', ...rua, enderecos: semPonto })],
      pessoas: { [CNPJ]: { documento: CNPJ, ...rua, enderecos: semPonto } },
    })
    await chamar('PUT', '/fornecedores/f1', { enderecos: semPonto })
    expect((registro('clientes', 'c1').enderecos as Dados[]).map((e) => e.logradouro)).toEqual([rua.logradouro, obra.logradouro])
    await chamar('PUT', '/fornecedores/f1', { enderecos: semPonto })
    expect(registro('clientes', 'c1').enderecos).toHaveLength(1)
  })

  it('modo simples: endereço novo vale, e o ponto do endereço que não mudou continua', async () => {
    usarBanco({ clientes: [cliente({ ...rua, enderecos: comPonto })] })
    await chamar('PUT', '/clientes/c1', { ...rua, enderecos: [] })
    expect((registro('clientes', 'c1').enderecos as Dados[])[0].ponto).toBeTruthy()
    await chamar('PUT', '/clientes/c1', { ...obra, enderecos: [] })
    expect(registro('clientes', 'c1')).toMatchObject({ logradouro: obra.logradouro, enderecos: [] })
  })
})

describe('campo opcional apagado (item 40)', () => {
  it('null na edição apaga o valor antigo', async () => {
    usarBanco({ clientes: [cliente({ observacoes: 'x', nomeFantasia: 'LOJA' })] })
    await chamar('PUT', '/clientes/c1', { observacoes: null, nomeFantasia: null })
    expect(registro('clientes', 'c1')).toMatchObject({ observacoes: null, nomeFantasia: null })
  })
})

describe('cliente reprovado (item 73)', () => {
  it('editado, volta para a fila da aprovação; aprovado continua aprovado', async () => {
    usarBanco({ clientes: [cliente({ statusAprovacao: 'reprovado', motivoReprovacao: 'Endereço errado' })] })
    await chamar('PUT', '/clientes/c1', { nome: 'CORRIGIDO' })
    expect(registro('clientes', 'c1')).toMatchObject({ statusAprovacao: 'pendente_aprovacao', motivoReprovacao: null })
    usarBanco({ clientes: [cliente()] })
    await chamar('PUT', '/clientes/c1', { nome: 'OUTRO' })
    expect(registro('clientes', 'c1').statusAprovacao).toBe('ativo')
  })
})

describe('planos, CFOPs e vínculos do fornecedor (itens 72 e 115)', () => {
  it('são gravados e voltam na lista, e o catálogo traz os mesmos ids', async () => {
    usarBanco({
      fornecedores: [cliente({ id: 'f1' })],
      planosFinanceiros: [{ id: 'pl1', codigo: '2.1.1', nome: 'Material', tipo: 'despesa' }],
      cfops: [{ id: 'cf1', codigo: '1556', descricao: 'Uso e consumo', tipo: 'entrada' }],
    })
    const enviado = { planosFinanceirosIds: ['pl1'], cfopsEntradaIds: ['cf1'], fornecedoresVinculadosIds: ['f2'], paresPlanoCfopPadrao: [{ planoFinanceiroId: 'pl1', cfopId: 'cf1' }] }
    await chamar('PUT', '/fornecedores/f1', enviado)
    expect(((await chamar('GET', '/fornecedores')).json.fornecedores as Dados[])[0]).toMatchObject(enviado)
    expect((await chamar('GET', '/planos-financeiros')).json.planos).toMatchObject([{ id: 'pl1', codigo: '2.1.1' }])
    expect((await chamar('GET', '/cfops')).json.cfops).toMatchObject([{ id: 'cf1', codigo: '1556' }])
  })
})

describe('dois cadastros ao mesmo tempo (item 119)', () => {
  it('o mesmo CNPJ entra uma vez só', async () => {
    const corpo = { tipo: 'PJ', nome: 'COMERCIAL TESTE LTDA', cnpj: CNPJ }
    const respostas = await Promise.all([1, 2, 3].map(() => chamar('POST', '/clientes', corpo)))
    expect(respostas.map((r) => r.status).sort()).toEqual([201, 409, 409])
    expect(String(respostas.find((r) => r.status === 409)!.json.mensagem)).toMatch(/já cadastrado como cliente/)
    expect(lista('clientes')).toHaveLength(1)
  })

  it('o mesmo CPF de funcionário entra uma vez só', async () => {
    const respostas = await Promise.all([1, 2].map(() => chamar('POST', '/funcionarios', { nome: 'FULANO TESTE', cpf: CPF })))
    expect(respostas.map((r) => r.status).sort()).toEqual([201, 409])
    expect(lista('funcionarios').filter((f) => f.cpf === CPF)).toHaveLength(1)
  })
})