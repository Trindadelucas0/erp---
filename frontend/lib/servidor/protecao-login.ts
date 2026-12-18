/**
 * Proteções do login para o sistema publicado na internet:
 *  - limite de tentativas erradas (por pessoa + endereço e por endereço);
 *  - senha de exemplo (admin123 e as do banco de exemplo) não entra em produção.
 * A contagem fica na memória do processo: o sistema roda em uma cópia só.
 */
import { createHash } from 'crypto'
import { readFileSync } from 'fs'
import path from 'path'

export const JANELA_TENTATIVAS_MS = 15 * 60 * 1000
/** Erros seguidos da mesma pessoa, vindos do mesmo endereço. */
export const MAXIMO_POR_PESSOA = 5
/** Erros do mesmo endereço, somando todas as pessoas (várias pessoas podem dividir uma rede). */
export const MAXIMO_POR_ENDERECO = 30
const MAXIMO_DE_CHAVES = 20_000

type Contagem = { quantidade: number; desde: number }
const falhas = new Map<string, Contagem>()

const normalizar = (texto: string) => {
  const limpo = texto.trim().toLowerCase()
  const digitos = limpo.replace(/\D/g, '')
  // CPF digitado com ou sem pontuação conta como a mesma pessoa.
  return digitos.length === 11 ? digitos : limpo
}

function chaves(identificador: string, endereco: string) {
  return { pessoa: `p|${endereco}|${normalizar(identificador)}`, endereco: `e|${endereco}` }
}

function contagemValida(chave: string, agora: number): Contagem | null {
  const c = falhas.get(chave)
  if (!c) return null
  if (agora - c.desde >= JANELA_TENTATIVAS_MS) {
    falhas.delete(chave)
    return null
  }
  return c
}

/** Minutos que faltam para poder tentar de novo; 0 = pode tentar. */
export function minutosDeEspera(identificador: string, endereco: string, agora = Date.now()): number {
  const k = chaves(identificador, endereco)
  const pessoa = contagemValida(k.pessoa, agora)
  const end = contagemValida(k.endereco, agora)
  const fim = Math.max(
    pessoa && pessoa.quantidade >= MAXIMO_POR_PESSOA ? pessoa.desde + JANELA_TENTATIVAS_MS : 0,
    end && end.quantidade >= MAXIMO_POR_ENDERECO ? end.desde + JANELA_TENTATIVAS_MS : 0
  )
  return fim > agora ? Math.max(1, Math.ceil((fim - agora) / 60_000)) : 0
}

export function registrarFalhaDeLogin(identificador: string, endereco: string, agora = Date.now()) {
  if (falhas.size >= MAXIMO_DE_CHAVES) {
    for (const [chave, c] of falhas) if (agora - c.desde >= JANELA_TENTATIVAS_MS) falhas.delete(chave)
    // Ainda cheio (ataque com muitos endereços): descarta as mais antigas.
    for (const chave of falhas.keys()) {
      if (falhas.size < MAXIMO_DE_CHAVES) break
      falhas.delete(chave)
    }
  }
  const k = chaves(identificador, endereco)
  for (const chave of [k.pessoa, k.endereco]) {
    const atual = contagemValida(chave, agora)
    falhas.set(chave, atual ? { ...atual, quantidade: atual.quantidade + 1 } : { quantidade: 1, desde: agora })
  }
}

/** Entrou com a senha certa: zera os erros daquela pessoa (os do endereço continuam contando). */
export function registrarLoginCerto(identificador: string, endereco: string) {
  falhas.delete(chaves(identificador, endereco).pessoa)
}

export function limparTentativasDeLogin() {
  falhas.clear()
}

/** Endereço de quem chama: o proxy (Caddy) informa em X-Forwarded-For; sem proxy, "local". */
export function enderecoDaRequisicao(cabecalhos: { get(nome: string): string | null }): string {
  const encaminhado = cabecalhos.get('x-forwarded-for')?.split(',')[0]?.trim()
  return encaminhado || cabecalhos.get('x-real-ip')?.trim() || 'local'
}

// ─── Senha de exemplo ────────────────────────────────────────────────────────

const sha256 = (texto: string) => createHash('sha256').update(texto).digest('hex')

let senhasDeExemplo: Set<string> | null = null

/** SHA-256 das senhas de exemplo: a do administrador inicial e as do dados/seed.json, se existir. */
function hashesDeExemplo(): Set<string> {
  if (senhasDeExemplo) return senhasDeExemplo
  const conjunto = new Set<string>([sha256('admin123')])
  try {
    const seed = JSON.parse(readFileSync(path.join(process.cwd(), 'dados', 'seed.json'), 'utf8')) as {
      usuarios?: Array<{ senhaHash?: unknown }>
    }
    for (const u of seed.usuarios ?? []) {
      if (typeof u.senhaHash === 'string' && /^[0-9a-f]{64}$/.test(u.senhaHash)) conjunto.add(u.senhaHash)
    }
  } catch {
    // Sem banco de exemplo no servidor: vale só a senha do administrador inicial.
  }
  senhasDeExemplo = conjunto
  return conjunto
}

/** A senha digitada é uma das senhas de exemplo (conhecidas de quem tem o código)? */
export function ehSenhaDeExemplo(senha: string): boolean {
  return hashesDeExemplo().has(sha256(senha))
}

/** Sistema publicado (next start): senha de exemplo não entra. No computador (npm run dev) continua valendo. */
export function bloqueiaSenhaDeExemplo(): boolean {
  return process.env.NODE_ENV === 'production'
}

export const MENSAGEM_SENHA_DE_EXEMPLO =
  'Esta é a senha de exemplo do sistema e não é aceita. Peça ao administrador para definir outra senha no seu cadastro (Funcionários › editar › Acesso ao sistema).'

export const MENSAGEM_SENHA_DE_EXEMPLO_NO_CADASTRO =
  'Esta senha é a senha de exemplo do sistema e não é aceita no login. Escolha outra senha.'
