

/**
 * Monta a string de conexão postgresql://...
 * @returns 
 */
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'

export function montarUrlDoBancoDeDados(): string {
  const { DB_HOST, DB_PORT, DB_NAME, DB_USER, DB_PASSWORD } = process.env

  if (!DB_HOST || !DB_PORT || !DB_NAME || !DB_USER) {
    throw new Error(
      'Configure DB_HOST, DB_PORT, DB_NAME e DB_USER no arquivo .env'
    )
  }

  const marcador = resolve(process.cwd(), '.main2-db-guard')
  if (existsSync(marcador)) {
    const bancosPermitidos = readFileSync(marcador, 'utf8')
      .split(/\r?\n/)
      .map((linha) => linha.trim())
      .filter(Boolean)
    const destinoVpsExplicito = process.env.ERP_MAIN2_VPS === '1' &&
      process.env.ERP_MAIN2_DB_NAME === DB_NAME &&
      process.env.ERP_MAIN2_DB_HOST === DB_HOST
    if (!bancosPermitidos.includes(DB_NAME) && !destinoVpsExplicito) {
      throw new Error(`Ambiente main2 aceita somente DB_NAME em: ${bancosPermitidos.join(', ') || '[não configurado]'}.`)
    }
    if (!['localhost', '127.0.0.1', '::1', '[::1]'].includes(DB_HOST) && !destinoVpsExplicito) {
      throw new Error('Ambiente main2 exige um PostgreSQL local.')
    }
  }

  const senhaCodificada = encodeURIComponent(DB_PASSWORD ?? '')

  return `postgresql://${DB_USER}:${senhaCodificada}@${DB_HOST}:${DB_PORT}/${DB_NAME}`
}

/**
 * Define DATABASE_URL no process.env para o Prisma usar.
 * @returns void
 */
export function definirUrlDoBancoNoAmbiente(): void {
  process.env.DATABASE_URL = montarUrlDoBancoDeDados()
}
