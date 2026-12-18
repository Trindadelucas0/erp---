/**
 * Confirmação por senha das ações irreversíveis.
 *
 * Quem confere a senha em /auth/verificar-senha recebe um token de uso único, válido por
 * 5 minutos e só para a própria pessoa. A ação irreversível precisa mandar esse token no
 * cabeçalho X-Confirmacao-Senha — chamar a API direto, sem a senha, não passa.
 * Os tokens ficam só na memória do servidor (somem ao reiniciar, o que só pede a senha de novo).
 */
import { randomUUID } from 'node:crypto'

const VALIDADE_MS = 5 * 60 * 1000

type Confirmacao = { pessoaId: string; expiraEm: number }

const memoria = globalThis as typeof globalThis & { __confirmacoesSenha?: Map<string, Confirmacao> }
const confirmacoes = (memoria.__confirmacoesSenha ??= new Map<string, Confirmacao>())

export function emitirConfirmacao(pessoaId: string): { token: string; expiraEm: string } {
  const agora = Date.now()
  for (const [token, c] of confirmacoes) if (c.expiraEm <= agora) confirmacoes.delete(token)
  const token = randomUUID()
  const expiraEm = agora + VALIDADE_MS
  confirmacoes.set(token, { pessoaId, expiraEm })
  return { token, expiraEm: new Date(expiraEm).toISOString() }
}

/** O token vale para esta pessoa agora? (não gasta) */
export function confirmacaoValida(token: string | null, pessoaId: string): boolean {
  if (!token) return false
  const c = confirmacoes.get(token)
  return !!c && c.pessoaId === pessoaId && c.expiraEm > Date.now()
}

/** Gasta o token depois que a ação deu certo (uso único; se a ação falhou, pode tentar de novo). */
export function gastarConfirmacao(token: string | null) {
  if (token) confirmacoes.delete(token)
}
