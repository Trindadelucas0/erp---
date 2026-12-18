/**
 * Código de barras e linha digitável do boleto (padrão FEBRABAN).
 * Usado na geração em homologação: os números têm o formato e os dígitos certos,
 * mas não foram registrados em banco nenhum.
 */
import { BANCOS_BOLETO } from '@/lib/parametros-boleto'

export const CODIGO_BANCO: Record<string, string> = Object.fromEntries(BANCOS_BOLETO.map((b) => [b.codigo, b.febraban]))

/** Dias desde 07/10/1997; a partir de 22/02/2025 o fator recomeça em 1000. */
export function fatorVencimento(iso: string): string {
  const [a, m, d] = iso.slice(0, 10).split('-').map(Number)
  const dias = Math.round((Date.UTC(a, m - 1, d) - Date.UTC(1997, 9, 7)) / 86400000)
  const fator = dias > 9999 ? ((dias - 10000) % 9000) + 1000 : dias
  return String(fator).padStart(4, '0')
}

export function modulo10(numero: string): number {
  let soma = 0
  let peso = 2
  for (let i = numero.length - 1; i >= 0; i--) {
    const produto = Number(numero[i]) * peso
    soma += produto > 9 ? Math.floor(produto / 10) + (produto % 10) : produto
    peso = peso === 2 ? 1 : 2
  }
  return (10 - (soma % 10)) % 10
}

/** Dígito geral do código de barras (módulo 11, pesos 2 a 9; 0, 10 e 11 viram 1). */
export function modulo11Boleto(numero: string): number {
  let soma = 0
  let peso = 2
  for (let i = numero.length - 1; i >= 0; i--) {
    soma += Number(numero[i]) * peso
    peso = peso === 9 ? 2 : peso + 1
  }
  const dv = 11 - (soma % 11)
  return dv === 0 || dv === 10 || dv === 11 ? 1 : dv
}

export function montarCodigoBoleto(dados: { codigoBanco: string; vencimento: string; valor: number; nossoNumero: number | string }): {
  codigoBarras: string
  linhaDigitavel: string
} {
  const banco = dados.codigoBanco.padStart(3, '0').slice(-3)
  const fator = fatorVencimento(dados.vencimento)
  const valor = String(Math.round(dados.valor * 100)).padStart(10, '0').slice(-10)
  const campoLivre = String(dados.nossoNumero).replace(/\D/g, '').padStart(25, '0').slice(-25)
  const semDv = `${banco}9${fator}${valor}${campoLivre}`
  const dv = modulo11Boleto(semDv)
  const codigoBarras = `${banco}9${dv}${fator}${valor}${campoLivre}`
  const c1 = `${banco}9${campoLivre.slice(0, 5)}`
  const c2 = campoLivre.slice(5, 15)
  const c3 = campoLivre.slice(15, 25)
  const comDv = (c: string) => `${c}${modulo10(c)}`
  const [l1, l2, l3] = [comDv(c1), comDv(c2), comDv(c3)]
  const linhaDigitavel = `${l1.slice(0, 5)}.${l1.slice(5)} ${l2.slice(0, 5)}.${l2.slice(5)} ${l3.slice(0, 5)}.${l3.slice(5)} ${dv} ${fator}${valor}`
  return { codigoBarras, linhaDigitavel }
}
