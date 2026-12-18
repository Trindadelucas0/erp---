/**
 * Contas bancárias e PIX da pessoa, num só lugar por CPF/CNPJ.
 *
 * Cliente, fornecedor, transportadora e funcionário podem ser a mesma pessoa. As
 * telas continuam enviando e recebendo `dadosBancarios`, mas a API grava em
 * banco.contasBancariasPessoas[<documento>] e não dentro de cada cadastro: assim o
 * funcionário que vira fornecedor (ou o contrário) já tem as contas, sem cópia.
 */
import { colecao, type Banco, type Registro } from '@/lib/servidor/banco-json'

/** Mesmo formato que as telas de fornecedor e transportadora já usam. */
export type ContaBancariaPessoa = {
  apelido?: string
  banco?: string
  agencia?: string
  conta?: string
  digitoConta?: string
  tipoConta?: string
  pix?: string
  favorecido?: string
  documentoFavorecido?: string
  principal?: boolean
}

/** Coleções de pessoas que têm contas bancárias. */
export const COLECOES_COM_CONTAS = new Set(['clientes', 'fornecedores', 'transportadoras', 'funcionarios'])

export function documentoDaPessoa(r: Record<string, unknown>): string {
  const limpar = (v: unknown) => String(v ?? '').toUpperCase().replace(/[^0-9A-Z]/g, '')
  return limpar(r.cpf) || limpar(r.cnpj)
}

function armazem(banco: Banco): Record<string, ContaBancariaPessoa[]> {
  const b = banco as Record<string, unknown>
  if (!b.contasBancariasPessoas || typeof b.contasBancariasPessoas !== 'object') b.contasBancariasPessoas = {}
  return b.contasBancariasPessoas as Record<string, ContaBancariaPessoa[]>
}

export function contasDaPessoa(banco: Banco, documento: string): ContaBancariaPessoa[] {
  if (!documento) return []
  const lista = ((banco as Record<string, unknown>).contasBancariasPessoas as Record<string, ContaBancariaPessoa[]> | undefined)?.[documento]
  return Array.isArray(lista) ? lista : []
}

function normalizarContas(valor: unknown): ContaBancariaPessoa[] {
  if (!Array.isArray(valor)) return []
  const texto = (v: unknown) => String(v ?? '').trim().slice(0, 120)
  const contas = valor
    .filter((c): c is Record<string, unknown> => !!c && typeof c === 'object')
    .map((c) => ({
      apelido: texto(c.apelido),
      banco: texto(c.banco),
      agencia: texto(c.agencia),
      conta: texto(c.conta),
      digitoConta: texto(c.digitoConta),
      tipoConta: texto(c.tipoConta),
      pix: texto(c.pix),
      favorecido: texto(c.favorecido),
      documentoFavorecido: texto(c.documentoFavorecido),
      principal: c.principal === true,
    }))
    .filter((c) => c.banco || c.conta || c.pix)
  // Uma conta principal: a primeira marcada, ou a primeira da lista.
  const principal = Math.max(0, contas.findIndex((c) => c.principal))
  return contas.map((c, i) => ({ ...c, principal: i === principal }))
}

/** Grava as contas da pessoa (substitui a lista). Sem documento, não há onde guardar. */
export function gravarContasDaPessoa(banco: Banco, documento: string, contas: unknown): void {
  if (!documento) return
  armazem(banco)[documento] = normalizarContas(contas)
}

/** Registro com as contas da pessoa, para devolver à tela. */
export function comContas<T extends Registro>(banco: Banco, registro: T): T & { dadosBancarios: ContaBancariaPessoa[] } {
  return { ...registro, dadosBancarios: contasDaPessoa(banco, documentoDaPessoa(registro)) }
}

/**
 * Uma vez: as contas gravadas dentro de fornecedores e transportadoras (versão anterior)
 * passam para o cadastro único. Se a mesma pessoa tinha contas em dois cadastros, fica a
 * lista mais completa.
 */
export function migrarContasParaPessoa(banco: Banco): boolean {
  let alterou = false
  const lojas = armazem(banco)
  for (const nome of COLECOES_COM_CONTAS) {
    for (const r of colecao(banco, nome)) {
      if (!('dadosBancarios' in r)) continue
      const doc = documentoDaPessoa(r)
      const contas = normalizarContas(r.dadosBancarios)
      if (doc && contas.length > (lojas[doc]?.length ?? 0)) lojas[doc] = contas
      delete r.dadosBancarios
      alterou = true
    }
  }
  return alterou
}
