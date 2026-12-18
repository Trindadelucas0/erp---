import { afterEach, describe, expect, it, vi } from 'vitest'
import { consultarDocumentoZapsign, criarDocumentoZapsign } from './zapsign'
import type { Banco } from './banco-json'

const banco = { zapsignConfig: { apiToken: 'token-teste', sandbox: true, webhookSecret: '' } } as unknown as Banco

afterEach(() => vi.unstubAllGlobals())

describe('ZapSign', () => {
  it('cria o documento pelo texto e devolve os links de assinatura', async () => {
    const fetchFalso = vi.fn().mockResolvedValue({
      status: 200,
      json: async () => ({
        token: 'doc-1',
        status: 'pending',
        signers: [{ name: 'Maria', email: 'm@x.com', status: 'new', sign_url: 'https://app.zapsign.com.br/verificar/s1', signed_at: null }],
      }),
    })
    vi.stubGlobal('fetch', fetchFalso)
    const r = await criarDocumentoZapsign(banco, {
      nome: 'Contrato',
      markdown: '# Contrato',
      signatarios: [{ nome: 'Maria', email: 'm@x.com', telefone: '(61) 99999-0000', qualificacao: 'Empregado' }, { nome: 'Empresa' }],
    })
    const [url, init] = fetchFalso.mock.calls[0]
    expect(url).toBe('https://sandbox.api.zapsign.com.br/api/v1/docs/')
    expect(init.headers.Authorization).toBe('Bearer token-teste')
    const corpo = JSON.parse(init.body)
    expect(corpo).toMatchObject({ name: 'Contrato', markdown_text: '# Contrato', lang: 'pt-br' })
    expect(corpo.signers[0]).toMatchObject({ name: 'Maria', email: 'm@x.com', send_automatic_email: true, phone_country: '55', phone_number: '61999990000', qualification: 'Empregado' })
    // Sem e-mail: não pede envio automático (a ZapSign exigiria o e-mail).
    expect(corpo.signers[1]).toEqual({ name: 'Empresa', auth_mode: 'assinaturaTela' })
    expect(r).toEqual({
      documento: {
        token: 'doc-1',
        status: 'pending',
        sandbox: true,
        signatarios: [{ nome: 'Maria', email: 'm@x.com', status: 'new', linkAssinatura: 'https://app.zapsign.com.br/verificar/s1', assinadoEm: null }],
      },
    })
  })

  it('erro de token e falta de configuração viram mensagem escrita', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ status: 401, json: async () => ({ detail: 'invalid token' }) }))
    const r = await consultarDocumentoZapsign(banco, 'doc-1')
    expect('erro' in r && r.erro).toMatch(/recusou o token/)
    const semConfig = await criarDocumentoZapsign({} as Banco, { nome: 'x', markdown: 'x', signatarios: [] })
    expect('erro' in semConfig && semConfig.erro).toMatch(/não está configurada/)
  })
})
