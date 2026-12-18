/**
 * Bancos de boleto ligados de verdade. Banco novo: criar o conector aqui ao lado, registrar
 * abaixo e marcar `integrado: true` no catálogo (lib/parametros-boleto.ts).
 */
import { bancoBoleto } from '@/lib/parametros-boleto'
import { criarConectorExtratoInter, criarConectorInter, criarConectorPixInter } from './inter'
import type { ConectorBoleto, ConectorExtrato, ConectorPix, CredenciaisBoleto } from './tipos'

const CONECTORES: Record<string, ConectorBoleto> = {
  inter: criarConectorInter(),
}

export function conectorDoBanco(codigo: unknown): ConectorBoleto | null {
  return CONECTORES[String(codigo ?? '')] ?? null
}

/** Só para testes: troca o conector de um banco (devolve a função que desfaz). */
export function trocarConectorParaTeste(codigo: string, conector: ConectorBoleto): () => void {
  const anterior = CONECTORES[codigo]
  CONECTORES[codigo] = conector
  return () => {
    if (anterior) CONECTORES[codigo] = anterior
    else delete CONECTORES[codigo]
  }
}

const CONECTORES_PIX: Record<string, ConectorPix> = {
  inter: criarConectorPixInter(),
}

/** Conector do Pix por QR Code do banco, ou nada se o banco ainda não tem. */
export function conectorPixDoBanco(codigo: unknown): ConectorPix | null {
  return CONECTORES_PIX[String(codigo ?? '')] ?? null
}

/** Só para testes: troca o conector de Pix de um banco (devolve a função que desfaz). */
export function trocarConectorPixParaTeste(codigo: string, conector: ConectorPix): () => void {
  const anterior = CONECTORES_PIX[codigo]
  CONECTORES_PIX[codigo] = conector
  return () => {
    if (anterior) CONECTORES_PIX[codigo] = anterior
    else delete CONECTORES_PIX[codigo]
  }
}

const CONECTORES_EXTRATO: Record<string, ConectorExtrato> = {
  inter: criarConectorExtratoInter(),
}

/** Conector de extrato e saldo do banco, ou nada se o banco ainda não tem. */
export function conectorExtratoDoBanco(codigo: unknown): ConectorExtrato | null {
  return CONECTORES_EXTRATO[String(codigo ?? '')] ?? null
}

/** Só para testes: troca o conector de extrato de um banco (devolve a função que desfaz). */
export function trocarConectorExtratoParaTeste(codigo: string, conector: ConectorExtrato): () => void {
  const anterior = CONECTORES_EXTRATO[codigo]
  CONECTORES_EXTRATO[codigo] = conector
  return () => {
    if (anterior) CONECTORES_EXTRATO[codigo] = anterior
    else delete CONECTORES_EXTRATO[codigo]
  }
}

type Parametro = Record<string, unknown>

/** O que falta para buscar extrato e saldo neste banco conectado (lista vazia = pronto). */
export function faltasDoExtrato(p: Parametro): string[] {
  const banco = bancoBoleto(String(p.banco ?? ''))
  if (!banco?.integrado || !conectorExtratoDoBanco(banco.codigo)) return ['um banco com extrato integrado']
  const faltas = faltasDaConexao(p)
  if (!p.extratoContaId) faltas.push('conta do sistema deste banco')
  return faltas
}

/** O que falta na conexão para gerar o QR Code do Pix (lista vazia = pronto). */
export function faltasDoPix(p: Parametro): string[] {
  const banco = bancoBoleto(String(p.banco ?? ''))
  if (!banco?.integrado || !conectorPixDoBanco(banco.codigo)) return ['um banco com Pix integrado']
  const c = credenciaisDoParametro(p)
  const faltas: string[] = []
  if (banco.credenciais.includes('clientId') && !c.clientId) faltas.push('Client ID')
  if (banco.credenciais.includes('clientSecret') && !c.clientSecret) faltas.push('Client Secret')
  if (banco.credenciais.includes('certificado') && !ehCertificadoPem(c.certificadoPem)) faltas.push('certificado (.crt)')
  if (banco.credenciais.includes('chavePrivada') && !ehChavePem(c.chavePem)) faltas.push('chave (.key)')
  if (!String(p.pixChave ?? '').trim()) faltas.push('chave Pix deste banco')
  return faltas
}

/** Texto PEM de um arquivo enviado pela tela (guardado como data URL ou base64). */
export function pemDoArquivo(guardado: unknown): string {
  const texto = String(guardado ?? '')
  if (!texto) return ''
  if (texto.includes('-----BEGIN')) return texto
  const base64 = texto.includes(',') ? texto.slice(texto.indexOf(',') + 1) : texto
  try {
    return Buffer.from(base64, 'base64').toString('utf8')
  } catch {
    return ''
  }
}

export const ehCertificadoPem = (pem: string) => /-----BEGIN CERTIFICATE-----/.test(pem)
export const ehChavePem = (pem: string) => /-----BEGIN (RSA |EC |ENCRYPTED )?PRIVATE KEY-----/.test(pem)

export function credenciaisDoParametro(p: Parametro): CredenciaisBoleto {
  return {
    ambiente: p.ambiente === 'producao' ? 'producao' : 'homologacao',
    clientId: String(p.clientId ?? '').trim(),
    clientSecret: String(p.clientSecret ?? '').trim(),
    certificadoPem: pemDoArquivo(p.certificadoBase64),
    chavePem: pemDoArquivo(p.chaveBase64),
    contaCorrente: String(p.contaCorrente ?? '').replace(/\D/g, '').replace(/^0+/, ''),
  }
}

/** O que falta nas credenciais da conexão com o banco (lista vazia = conexão completa). */
export function faltasDaConexao(p: Parametro): string[] {
  const banco = bancoBoleto(String(p.banco ?? ''))
  if (!banco?.integrado) return []
  const c = credenciaisDoParametro(p)
  const faltas: string[] = []
  if (banco.credenciais.includes('clientId') && !c.clientId) faltas.push('Client ID')
  if (banco.credenciais.includes('clientSecret') && !c.clientSecret) faltas.push('Client Secret')
  if (banco.credenciais.includes('certificado') && !ehCertificadoPem(c.certificadoPem)) faltas.push('certificado (.crt)')
  if (banco.credenciais.includes('chavePrivada') && !ehChavePem(c.chavePem)) faltas.push('chave (.key)')
  return faltas
}

/** O que falta no parâmetro para emitir boleto neste banco (lista vazia = pronto). */
export function faltasDoParametro(p: Parametro): string[] {
  const banco = bancoBoleto(String(p.banco ?? ''))
  if (!banco?.integrado) return []
  const faltas = faltasDaConexao(p)
  if (!p.contaRecebimentoId) faltas.push('conta do sistema deste banco')
  return faltas
}
