/**
 * Coletores (aparelhos com o app Android): quem está usando, que versão do app tem e quando foi visto.
 *   POST /coletores/presenca   ← o app avisa de tempos em tempos (lib/coletor-app.ts)
 *   GET  /coletores            → lista para o gestor (Indicadores da separação)
 * O "visto por último" fica na memória do servidor; o banco só é gravado quando muda algo que
 * importa (aparelho novo, outra versão, outro operador) ou de tempos em tempos.
 */
import { colecao, type Banco, type Registro } from '@/lib/servidor/banco-json'

export type AparelhoInformado = { id: string; modelo: string; android: string; versao: string; codigo: number }

/** Regrava o "visto por último" no banco no máximo a cada tanto (o resto do tempo fica na memória). */
const REGRAVAR_APOS_MS = 6 * 60 * 60 * 1000
/** Visto há menos que isto: o aparelho está em uso agora. */
export const COLETOR_ATIVO_MS = 15 * 60 * 1000

const LIMITE_DE_COLETORES = 500

const vistos = new Map<string, number>()

const curto = (v: unknown, tamanho: number) => String(v ?? '').trim().slice(0, tamanho)

/** Confere o que o app mandou. Devolve null se não dá para identificar o aparelho. */
export function lerAparelho(corpo: Record<string, unknown>): AparelhoInformado | null {
  const id = curto(corpo.id, 64)
  if (!/^[A-Za-z0-9-]{8,64}$/.test(id)) return null
  const codigo = Number(corpo.codigo)
  return {
    id,
    modelo: curto(corpo.modelo, 80) || 'Aparelho',
    android: curto(corpo.android, 20),
    versao: curto(corpo.versao, 20) || '?',
    codigo: Number.isInteger(codigo) && codigo > 0 ? codigo : 0,
  }
}

const lista = (banco: Banco) => colecao(banco, 'coletores')

export function presencaPrecisaGravar(banco: Banco, a: AparelhoInformado, usuario: Registro, agora = Date.now()): boolean {
  const r = lista(banco).find((x) => x.id === a.id)
  if (!r) return true
  if (r.versaoCodigo !== a.codigo || r.versao !== a.versao || r.modelo !== a.modelo || r.android !== a.android) return true
  if (r.operadorId !== usuario.id) return true
  return agora - new Date(String(r.vistoEm ?? 0)).getTime() > REGRAVAR_APOS_MS
}

export function gravarPresenca(banco: Banco, a: AparelhoInformado, usuario: Registro, agora = Date.now()) {
  const todos = lista(banco)
  let r = todos.find((x) => x.id === a.id)
  const iso = new Date(agora).toISOString()
  if (!r) {
    // Limite de segurança: a lista não cresce sem fim se alguém mandar identificações inventadas.
    if (todos.length >= LIMITE_DE_COLETORES) return
    r = { id: a.id, createdAt: iso }
    todos.push(r)
  }
  Object.assign(r, { modelo: a.modelo, android: a.android, versao: a.versao, versaoCodigo: a.codigo, operadorId: usuario.id, operadorNome: String(usuario.nome ?? ''), vistoEm: iso })
}

export function marcarColetorVisto(id: string, agora = Date.now()) {
  vistos.set(id, agora)
}

export function listarColetores(banco: Banco, versaoPublicada: { codigo: number; nome: string } | null, agora = Date.now()) {
  return lista(banco)
    .map((r) => {
      const visto = Math.max(vistos.get(String(r.id)) ?? 0, new Date(String(r.vistoEm ?? 0)).getTime() || 0)
      const codigo = Number(r.versaoCodigo) || 0
      return {
        id: String(r.id),
        modelo: String(r.modelo ?? 'Aparelho'),
        android: String(r.android ?? ''),
        versao: String(r.versao ?? '?'),
        versaoCodigo: codigo,
        operadorNome: String(r.operadorNome ?? ''),
        vistoEm: visto ? new Date(visto).toISOString() : null,
        emUso: visto > 0 && agora - visto < COLETOR_ATIVO_MS,
        desatualizado: !!versaoPublicada && codigo > 0 && codigo < versaoPublicada.codigo,
      }
    })
    .sort((a, b) => String(b.vistoEm ?? '').localeCompare(String(a.vistoEm ?? '')))
}