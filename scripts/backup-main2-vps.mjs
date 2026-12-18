import { execFileSync } from 'node:child_process'
import { mkdirSync, existsSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { verificarDeployMain2 } from './preflight-main2-vps.mjs'

verificarDeployMain2()

process.umask(0o077)
const raiz = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const destino = resolve(raiz, '..', 'erp-backups', 'main2')
mkdirSync(destino, { recursive: true, mode: 0o700 })
const instante = new Date().toISOString().replace(/[:.]/g, '-')
const base = `main2-${instante}`
const banco = resolve(destino, `${base}.dump`)
execFileSync('pg_dump', ['-Fc', '-f', banco, process.env.DB_NAME], {
  cwd: raiz,
  stdio: 'inherit',
  env: {
    ...process.env,
    PGHOST: process.env.DB_HOST,
    PGPORT: process.env.DB_PORT,
    PGUSER: process.env.DB_USER,
    PGPASSWORD: process.env.DB_PASSWORD ?? '',
  },
})
if (existsSync(resolve(raiz, 'uploads'))) {
  execFileSync('tar', ['-czf', resolve(destino, `${base}-uploads.tar.gz`), '-C', raiz, 'uploads'], { stdio: 'inherit' })
}
console.log(`Backup concluído em ${destino}: ${base}`)
