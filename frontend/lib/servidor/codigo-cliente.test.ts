// @vitest-environment node
/**
 * Código do cliente, pela API, num banco de teste em pasta temporária: os cadastros antigos
 * são numerados pela ordem de cadastro, o novo recebe o próximo número e ninguém edita.
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { NextRequest } from 'next/server'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
// Só tipos aqui em cima: o banco-json guarda o caminho de dados/ ao ser importado, então os módulos
// do servidor só podem ser carregados DEPOIS do chdir para a pasta temporária (import() lá embaixo).
import type { Banco } from '@/lib/servidor/banco-json'

type Tratar = (req: NextRequest, contexto: { params: Promise<{ rota: string[] }> }) => Promise<Response>
type Linha = Record<string, unknown>

const pastaOriginal = process.cwd()
let pasta = ''
let metodos: Record<string, Tratar>

const agora = new Date().toISOString()
const cliente = (id: string, nome: string, cnpj: string, extra: Linha = {}) => ({ id, tipo: 'PJ', nome, cnpj, ativo: true, statusAprovacao: 'ativo', ...extra })

function bancoDeTeste() {
  return {
    usuarios: [],
    papeis: [],
    empresas: [{ id: 'e1', name: 'Empresa teste', active: true }],
    cargos: [{ id: 'cg-admin', nome: 'Administrador', acesso: { administrador: true, paginas: [], permissoes: [] } }],
    funcionarios: [{ id: 'adm', nome: 'Pessoa adm', cargoId: 'cg-admin', ativo: true, acesso: { habilitado: true } }],
    sessoes: { 'tk-adm': { pessoaId: 'adm', criadaEm: agora } },
    // Fora de ordem de propósito: o código segue a data de cadastro, não a posição.
    clientes: [
      cliente('c-novo', 'Cliente mais novo', '11222333000181', { createdAt: '2026-03-10T10:00:00.000Z' }),
      cliente('c-antigo', 'Cliente mais antigo', '11444777000161', { createdAt: '2025-01-05T10:00:00.000Z' }),
      cliente('c-meio', 'Cliente do meio', '45997418000153', { createdAt: '2025-08-20T10:00:00.000Z' }),
      cliente('c-pendente', 'Cliente pendente', '04252011000110', { createdAt: '2026-04-01T10:00:00.000Z', statusAprovacao: 'pendente_aprovacao' }),
    ],
  }
}

async function chamar(metodo: string, caminho: string, corpo?: Linha) {
  const req = new NextRequest(`http://localhost/api${caminho}`, {
    method: metodo,
    headers: { authorization: 'Bearer tk-adm', 'content-type': 'application/json' },
    body: metodo === 'GET' ? undefined : JSON.stringify(corpo ?? {}),
  })
  const resposta = await metodos[metodo](req, { params: Promise.resolve({ rota: caminho.split('/').filter(Boolean) }) })
  const json = ((await resposta.json().catch(() => null)) ?? {}) as Linha
  return { status: resposta.status, json, mensagem: String(json.mensagem ?? '') }
}

const gravados = () => JSON.parse(readFileSync(path.join(pasta, 'dados', 'db.json'), 'utf8')).clientes as Linha[]
const codigoDe = (id: string) => gravados().find((c) => c.id === id)?.codigo
const listar = async () => (await chamar('GET', '/clientes')).json.clientes as Linha[]

beforeAll(async () => {
  pasta = mkdtempSync(path.join(tmpdir(), 'erp-codigo-cliente-teste-'))
  mkdirSync(path.join(pasta, 'dados'))
  writeFileSync(path.join(pasta, 'dados', 'db.json'), JSON.stringify(bancoDeTeste()))
  process.chdir(pasta)
  metodos = (await import('@/app/api/[...rota]/route')) as unknown as Record<string, Tratar>
}, 120_000)

afterAll(() => {
  process.chdir(pastaOriginal)
  rmSync(pasta, { recursive: true, force: true })
})

describe('código do cliente', () => {
  it('os clientes que já existiam recebem o código pela ordem de cadastro', async () => {
    const lista = await listar()
    const porId = Object.fromEntries(lista.map((c) => [c.id, c.codigo]))
    expect(porId).toEqual({ 'c-antigo': 1, 'c-meio': 2, 'c-novo': 3, 'c-pendente': 4 })
    // Ficou gravado, não é calculado a cada consulta.
    expect(codigoDe('c-antigo')).toBe(1)
  })

  it('cliente novo recebe o próximo número, e o código enviado pela tela é ignorado', async () => {
    const r = await chamar('POST', '/clientes', { tipo: 'PJ', nome: 'Cliente criado agora', cnpj: '60701190000104', codigo: 999 })
    expect(r.status).toBe(201)
    expect(r.json.codigo).toBe(5)
    expect(codigoDe(String(r.json.id))).toBe(5)
  })

  it('ninguém edita o código: a alteração do cadastro mantém o número', async () => {
    const r = await chamar('PUT', '/clientes/c-meio', { nome: 'Cliente do meio renomeado', codigo: 77 })
    expect(r.status).toBe(200)
    expect(r.json).toMatchObject({ nome: 'Cliente do meio renomeado', codigo: 2 })
    expect(codigoDe('c-meio')).toBe(2)
    await chamar('PATCH', '/clientes/c-meio', { codigo: null })
    expect(codigoDe('c-meio')).toBe(2)
  })

  it('a aprovação do cadastro também não troca o código', async () => {
    const r = await chamar('POST', '/clientes/c-pendente/aprovacao', { aprovado: true, codigo: 1, nome: 'Cliente aprovado' })
    expect(r.status).toBe(200)
    expect(gravados().find((c) => c.id === 'c-pendente')).toMatchObject({ codigo: 4, nome: 'Cliente aprovado', statusAprovacao: 'ativo' })
  })

  it('o número de um cliente excluído não volta a ser usado', async () => {
    const ultimo = await chamar('POST', '/clientes', { tipo: 'PJ', nome: 'Cliente a excluir', cnpj: '33000167000101' })
    expect(ultimo.json.codigo).toBe(6)
    expect((await chamar('DELETE', `/clientes/${ultimo.json.id}`)).status).toBeLessThan(300)
    const seguinte = await chamar('POST', '/clientes', { tipo: 'PJ', nome: 'Cliente seguinte', cnpj: '00000000000191' })
    expect(seguinte.json.codigo).toBe(7)
  })

  it('não há dois clientes com o mesmo código', async () => {
    const codigos = (await listar()).map((c) => c.codigo)
    expect(new Set(codigos).size).toBe(codigos.length)
    expect(codigos.every((c) => Number.isInteger(c) && Number(c) > 0)).toBe(true)
  })
})

describe('numeração dos cadastros antigos (função)', () => {
  it('quem já tem código fica como está; os demais continuam a sequência', async () => {
    const { numerarClientesSemCodigo, proximoCodigoCliente } = await import('@/lib/servidor/codigo-cliente')
    const banco = {
      clientes: [
        { id: 'a', nome: 'A', createdAt: '2026-02-01' },
        { id: 'b', nome: 'B', codigo: 10, createdAt: '2025-01-01' },
        { id: 'c', nome: 'C' },
        { id: 'd', nome: 'D', codigo: 'x', createdAt: '2026-01-01' },
      ],
    } as unknown as Banco
    expect(numerarClientesSemCodigo(banco)).toBe(true)
    const porId = Object.fromEntries((banco.clientes as Linha[]).map((c) => [c.id, c.codigo]))
    // Sem data vem antes; depois, por data. O código inválido ("x") é refeito.
    expect(porId).toEqual({ b: 10, c: 11, d: 12, a: 13 })
    expect(numerarClientesSemCodigo(banco)).toBe(false)
    expect(proximoCodigoCliente(banco)).toBe(14)
  })
})
