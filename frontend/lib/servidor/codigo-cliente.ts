/**
 * Código do cliente: número em sequência, pela ordem de cadastro.
 *
 * Quem dá o número é sempre o sistema, ao criar o cadastro. Ninguém edita: a API descarta o
 * `codigo` que vier no corpo (criação, edição, aprovação). O número de um cliente excluído
 * não volta a ser usado, porque a sequência fica guardada em `banco.contadores`.
 */
import { colecao, type Banco, type Registro } from '@/lib/servidor/banco-json'

const SEQUENCIA = 'clientesCodigo'

const codigoValido = (r: Registro) => {
  const n = Number(r.codigo)
  return Number.isInteger(n) && n > 0 ? n : 0
}

/** Reserva e devolve o próximo código (maior já usado + 1). */
export function proximoCodigoCliente(banco: Banco): number {
  const contadores = (banco.contadores ?? {}) as Record<string, number>
  const maior = colecao(banco, 'clientes').reduce((m, c) => Math.max(m, codigoValido(c)), 0)
  const codigo = Math.max(Number(contadores[SEQUENCIA]) || 0, maior) + 1
  banco.contadores = { ...contadores, [SEQUENCIA]: codigo }
  return codigo
}

export function haClienteSemCodigo(banco: Banco): boolean {
  return colecao(banco, 'clientes').some((c) => !codigoValido(c))
}

/**
 * Dá código aos clientes que ainda não têm, do cadastro mais antigo para o mais novo
 * (sem data de cadastro: na ordem em que estão gravados, antes dos que têm data).
 * Quem já tem código fica como está. Devolve se mudou algo.
 */
export function numerarClientesSemCodigo(banco: Banco): boolean {
  const semCodigo = colecao(banco, 'clientes')
    .map((cliente, posicao) => ({ cliente, posicao, criado: String(cliente.createdAt ?? '') }))
    .filter((x) => !codigoValido(x.cliente))
    .sort((a, b) => a.criado.localeCompare(b.criado) || a.posicao - b.posicao)
  for (const { cliente } of semCodigo) cliente.codigo = proximoCodigoCliente(banco)
  return semCodigo.length > 0
}
