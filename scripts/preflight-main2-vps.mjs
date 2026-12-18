import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { config } from 'dotenv'

const arquivo = fileURLToPath(import.meta.url)
const raiz = resolve(dirname(arquivo), '..')
config({ path: resolve(raiz, '.env') })

function exigir(condicao, mensagem) {
  if (!condicao) throw new Error(mensagem)
}

export function verificarDeployMain2() {
  const { DB_HOST, DB_NAME, DB_PORT, DB_USER, ERP_MAIN2_DB_HOST, ERP_MAIN2_DB_NAME, ERP_MAIN2_VPS, NEXT_PUBLIC_API_URL } = process.env
  exigir(process.cwd() === raiz, 'Execute os comandos na raiz do ERP.')
  exigir(ERP_MAIN2_VPS === '1', 'Configure ERP_MAIN2_VPS=1 no .env da VPS.')
  exigir(Boolean(DB_HOST && DB_NAME && DB_PORT && DB_USER), 'Confira DB_HOST, DB_NAME, DB_PORT e DB_USER no .env.')
  exigir(DB_HOST === ERP_MAIN2_DB_HOST && DB_NAME === ERP_MAIN2_DB_NAME,
    'O banco selecionado não corresponde ao destino main2 declarado no .env.')
  exigir(Boolean(NEXT_PUBLIC_API_URL?.startsWith('https://') && NEXT_PUBLIC_API_URL.endsWith('/api')),
    'Configure NEXT_PUBLIC_API_URL com a URL pública HTTPS terminada em /api.')
  exigir(existsSync(resolve(raiz, '.main2-db-guard')), 'A trava do banco da main2 não está presente.')
  const branch = execFileSync('git', ['branch', '--show-current'], { cwd: raiz, encoding: 'utf8' }).trim()
  exigir(branch === 'main2', `A branch ativa deve ser main2; atual: ${branch || '(nenhuma)'}.`)
  const pendencias = execFileSync('git', ['status', '--porcelain'], { cwd: raiz, encoding: 'utf8' }).trim()
  exigir(!pendencias, 'O checkout contém alterações locais. Revise antes do deploy.')
  execFileSync('pg_dump', ['--version'], { stdio: 'ignore' })
  const ambientePg = {
    ...process.env,
    PGHOST: DB_HOST,
    PGPORT: DB_PORT,
    PGUSER: DB_USER,
    PGPASSWORD: process.env.DB_PASSWORD ?? '',
  }
  const bancoConectado = execFileSync('psql', ['-X', '-A', '-t', '-d', DB_NAME, '-c', 'SELECT current_database()'], {
    cwd: raiz,
    env: ambientePg,
    encoding: 'utf8',
  }).trim()
  exigir(bancoConectado === DB_NAME, 'O PostgreSQL conectado não corresponde ao banco declarado.')
  console.log(`Pré conferência aprovada: branch main2; banco ${DB_NAME} em ${DB_HOST}:${DB_PORT}.`)
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(arquivo)) {
  try {
    verificarDeployMain2()
  } catch (erro) {
    console.error(erro instanceof Error ? erro.message : String(erro))
    process.exitCode = 1
  }
}
