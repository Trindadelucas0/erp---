import fs from 'node:fs'
import path from 'node:path'

/** Versão do app do coletor publicada para os aparelhos (public/coletor-app/versao.json). */
export function versaoPublicadaDoColetor(): { codigo: number; nome: string } | null {
  try {
    const bruto = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'public', 'coletor-app', 'versao.json'), 'utf8')) as { versionCode?: unknown; versionName?: unknown }
    const codigo = Number(bruto.versionCode)
    return Number.isInteger(codigo) && codigo > 0 ? { codigo, nome: String(bruto.versionName ?? codigo) } : null
  } catch {
    return null
  }
}