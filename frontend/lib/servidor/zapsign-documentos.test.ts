// @vitest-environment node
/** ZapSign com o banco em memória e a rede simulada: nada sai do computador. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Banco, Registro } from '@/lib/servidor/banco-json'

const memoria = vi.hoisted(() => ({ banco: {} as Record<string, unknown> }))
vi.mock('@/lib/servidor/banco-json', async (original) => {
  const real = await original<typeof import('@/lib/servidor/banco-json')>()
  return {
    ...real,
    lerBanco: async () => memoria.banco,
    alterarBanco: async <T,>(alterar: (banco: Banco) => T | Promise<T>) => alterar(memoria.banco as Banco),
  }
})

import { tratarContratacao } from '@/lib/servidor/contratacao'
import { tratarZapsign } from '@/lib/servidor/zapsign'

type Corpo = Record<string, unknown>
const PDF = Buffer.from('%PDF-1.4 contrato de teste').toString('base64')
const rede = vi.fn()
const responder = (status: number, dados: unknown) => rede.mockResolvedValueOnce({ status, json: async () => dados })
const documento = (status: string, extra: Corpo = {}) => ({ token: 'doc-1', status, signers: [{ name: 'Cliente Teste', email: 'cliente@exemplo.com', status: 'new', sign_url: 'https://assinar.exemplo/s1' }], ...extra })

beforeEach(() => {
  rede.mockReset()
  vi.stubGlobal('fetch', rede)
  memoria.banco = {
    zapsignConfig: { apiToken: 'token-teste', sandbox: true, webhookSecret: '' },
    clientes: [
      { id: 'c1', nome: 'Cliente Teste', email: 'cliente@exemplo.com', statusAprovacao: 'ativo' },
      { id: 'c2', nome: 'Cliente Sem Email', email: null, statusAprovacao: 'ativo' },
      { id: 'c3', nome: 'Cliente Pendente', email: 'p@exemplo.com', statusAprovacao: 'pendente_aprovacao' },
    ],
  }
})
afterEach(() => vi.unstubAllGlobals())

describe('contrato de cliente (item 80)', () => {
  const chamar = async (metodo: string, caminho: string, corpo: Corpo = {}, ehAdmin = true) => {
    const r = await tratarZapsign(metodo, ['zapsign', ...caminho.split('/')], corpo, 'Admin Teste', ehAdmin)
    return { status: r?.status ?? 200, corpo: (r?.corpo ?? {}) as Corpo }
  }
  const enviar = (corpo: Corpo = {}, ehAdmin = true) => chamar('POST', 'documentos', { nomeDocumento: 'Contrato', clienteId: 'c1', base64Pdf: PDF, ...corpo }, ehAdmin)

  it('envia o PDF ao e-mail do cliente, guarda o documento e não muda o cadastro', async () => {
    responder(200, documento('pending'))
    const r = await enviar()
    expect(r).toMatchObject({ status: 201, corpo: { linkAssinatura: 'https://assinar.exemplo/s1' } })
    const [url, init] = rede.mock.calls[0]
    expect(url).toBe('https://sandbox.api.zapsign.com.br/api/v1/docs/')
    const pedido = JSON.parse(init.body)
    expect(pedido).toMatchObject({ name: 'Contrato', base64_pdf: PDF, external_id: 'cliente-c1', signers: [{ name: 'Cliente Teste', email: 'cliente@exemplo.com', send_automatic_email: true }] })
    expect(pedido).not.toHaveProperty('markdown_text')
    const { documentos } = (await chamar('GET', 'documentos')).corpo as { documentos: Corpo[] }
    expect(documentos).toMatchObject([{ tokenZapsign: 'doc-1', nomeDocumento: 'Contrato', status: 'pending', signatarioNome: 'Cliente Teste', criadoPor: 'Admin Teste' }])
    expect(JSON.stringify(memoria.banco)).not.toContain(PDF)
    expect((memoria.banco.clientes as Corpo[])[0].statusAprovacao).toBe('ativo')
  })

  it('recusa sem chamar a ZapSign: arquivo que não é PDF, sem e-mail, cadastro pendente, quem não é Administrador', async () => {
    expect((await enviar({ base64Pdf: Buffer.from('texto').toString('base64') })).corpo.mensagem).toMatch(/não é um PDF/)
    expect((await enviar({ clienteId: 'c2' })).corpo.mensagem).toMatch(/não tem e-mail/)
    expect((await enviar({ clienteId: 'c3' })).status).toBe(409)
    expect((await enviar({}, false)).status).toBe(403)
    expect((await chamar('GET', 'documentos', {}, false)).status).toBe(403)
    expect(rede).not.toHaveBeenCalled()
  })

  it('erro da ZapSign aparece escrito e nada é guardado; clique duplo envia uma vez só', async () => {
    responder(401, {})
    expect(await enviar()).toMatchObject({ status: 502, corpo: { mensagem: expect.stringMatching(/recusou o token/) } })
    expect(memoria.banco.documentosZapsign ?? []).toEqual([])
    responder(200, documento('pending'))
    expect((await Promise.all([enviar(), enviar()])).map((r) => r.status).sort()).toEqual([201, 409])
    expect(memoria.banco.documentosZapsign).toHaveLength(1)
  })

  it('atualizar traz assinado e recusado, e não pergunta de novo o que já terminou', async () => {
    const doc = (id: string, extra: Corpo = {}) => ({ id, tokenZapsign: id, status: 'pending', sandbox: true, criadoEm: '2026-01-01', ...extra })
    memoria.banco.documentosZapsign = [doc('d1'), doc('d2'), doc('d3', { status: 'signed' }), doc('d4', { sandbox: false }), doc('d5')]
    responder(200, documento('signed', { signers: [{ status: 'signed', signed_at: '2026-01-02T10:00:00Z' }] }))
    responder(200, documento('pending', { signers: [{ status: 'refused' }] }))
    responder(404, {})
    const r = await chamar('POST', 'documentos/sincronizar')
    expect(r.corpo).toMatchObject({ atualizados: 2, falhas: 1, mensagem: expect.stringMatching(/1 documento.*não encontrado/i) })
    expect(rede).toHaveBeenCalledTimes(3)
    expect((memoria.banco.documentosZapsign as Corpo[]).map((d) => d.status)).toEqual(['signed', 'refused', 'signed', 'pending', 'pending'])
    expect((memoria.banco.documentosZapsign as Corpo[])[0].assinadoEm).toBe('2026-01-02T10:00:00Z')
  })
})

describe('contrato de trabalho recusado, expirado ou excluído (item 79)', () => {
  const ADMIN = { id: 'adm', nome: 'Admin Teste', email: 'adm@exemplo.com' } as unknown as Registro
  const funcionario = () => (memoria.banco.funcionarios as Corpo[])[0]
  const contrato = () => funcionario().contratoTrabalho as Corpo
  const chamar = async (caminho: string) => {
    const r = await tratarContratacao('POST', caminho.split('/'), {}, ADMIN, true)
    return { status: r?.status ?? 200, corpo: (r?.corpo ?? {}) as Corpo }
  }
  beforeEach(() => {
    memoria.banco.funcionarios = [{ id: 'f1', nome: 'Pessoa Um', contratoTrabalho: { status: 'enviado', zapsignToken: 'doc-1', sandbox: true, geradoEm: '2026-01-01', geradoPor: 'Admin Teste', signatarios: [] } }]
  })

  it.each([
    ['recusado', 200, documento('refused')],
    ['recusado', 200, documento('pending', { signers: [{ name: 'Pessoa Um', status: 'refused' }] })],
    ['expirado', 200, documento('expired')],
    ['excluido', 200, documento('pending', { deleted: true })],
    ['excluido', 404, {}],
    ['assinado', 200, documento('signed')],
    ['enviado', 200, documento('pending')],
  ])('atualizar guarda "%s"', async (esperado, http, dados) => {
    responder(http, dados)
    expect((await chamar('aprovacoes-pendentes/f1/contrato/atualizar')).status).toBe(200)
    expect(contrato().status).toBe(esperado)
  })

  it('sem conexão, token recusado ou conta de outro ambiente não mudam a situação', async () => {
    responder(401, {})
    expect((await chamar('aprovacoes-pendentes/f1/contrato/atualizar')).status).toBe(502)
    memoria.banco.zapsignConfig = { apiToken: 'outro', sandbox: false, webhookSecret: '' }
    responder(404, {})
    expect((await chamar('aprovacoes-pendentes/f1/contrato/atualizar')).status).toBe(502)
    expect(contrato().status).toBe('enviado')
  })

  it('só deixa gerar outro quando o anterior não vale mais, e guarda o rastro dele', async () => {
    expect((await chamar('aprovacoes-pendentes/f1/contrato')).status).toBe(409)
    contrato().status = 'recusado'
    const r = await chamar('aprovacoes-pendentes/f1/contrato')
    // O cadastro de teste está incompleto: chega à geração (antes era barrado com 409) e diz o que falta.
    expect(r.status).toBe(200)
    expect(contrato()).toMatchObject({ status: 'erro', erro: expect.stringMatching(/falta/), anteriores: [{ status: 'recusado', zapsignToken: 'doc-1' }] })
    expect(rede).not.toHaveBeenCalled()
  })
})
