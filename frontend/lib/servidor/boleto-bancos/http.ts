/**
 * Chamada HTTP aos bancos, com certificado do cliente (mTLS) quando o banco exige.
 * Usa o módulo https do Node porque o fetch não aceita certificado por requisição.
 */
import http from 'node:http'
import https from 'node:https'
import { ErroBancoBoleto, type RequisicaoHttp, type RespostaHttp } from './tipos'

const TEMPO_LIMITE_MS = 25_000

export function requisitar(r: RequisicaoHttp): Promise<RespostaHttp> {
  return new Promise((resolve, reject) => {
    const url = new URL(r.url)
    const seguro = url.protocol === 'https:'
    const opcoes: https.RequestOptions = {
      method: r.metodo,
      hostname: url.hostname,
      port: url.port || (seguro ? 443 : 80),
      path: `${url.pathname}${url.search}`,
      headers: { ...(r.cabecalhos ?? {}), ...(r.corpo ? { 'Content-Length': String(Buffer.byteLength(r.corpo)) } : {}) },
      timeout: TEMPO_LIMITE_MS,
      ...(seguro && r.certificadoPem && r.chavePem ? { cert: r.certificadoPem, key: r.chavePem } : {}),
    }
    let req: http.ClientRequest
    try {
      req = (seguro ? https : http).request(opcoes, (res) => {
        const partes: Buffer[] = []
        res.on('data', (p: Buffer) => partes.push(p))
        res.on('end', () => resolve({ status: res.statusCode ?? 0, texto: Buffer.concat(partes).toString('utf8') }))
      })
    } catch (falha) {
      // Certificado ou chave em formato que o Node não aceita: falha antes de conectar.
      reject(new ErroBancoBoleto(`O certificado ou a chave não foram aceitos (${(falha as Error).message}). Envie de novo os arquivos .crt e .key do banco.`))
      return
    }
    req.on('timeout', () => req.destroy(new Error('tempo esgotado')))
    req.on('error', (falha: Error & { code?: string }) => {
      const detalhe = falha.code ?? falha.message
      const certificado = /ERR_OSSL|ERR_TLS|ERR_SSL|EPROTO|key values mismatch|PEM/i.test(`${falha.code} ${falha.message}`)
      reject(
        new ErroBancoBoleto(
          certificado
            ? `O banco recusou o certificado (${detalhe}). Confira se o .crt e a .key são do mesmo par e se o certificado não venceu.`
            : `Não foi possível falar com o banco (${detalhe}). Tente de novo em instantes.`
        )
      )
    })
    if (r.corpo) req.write(r.corpo)
    req.end()
  })
}
