/**
 * Sobe o Next com NODE_OPTIONS no ambiente (workers do webpack herdam o heap).
 * Uso: node ./scripts/dev-next.mjs [dev|build|start ...]
 */
import { spawn } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { config } from 'dotenv'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const frontendRoot = path.resolve(__dirname, '..')
config({ path: path.join(frontendRoot, '..', '.env') })
if (!process.env.API_PROXY_DESTINO?.trim()) {
  const portaApi = process.env.PORT?.trim() || '8886'
  process.env.API_PROXY_DESTINO = `http://127.0.0.1:${portaApi}`
}

const heapMb = process.env.ERP_NEXT_HEAP_MB?.trim() || '8192'
const flagHeap = `--max-old-space-size=${heapMb}`
const existente = process.env.NODE_OPTIONS?.trim() ?? ''
process.env.NODE_OPTIONS = existente.includes('max-old-space-size')
  ? existente
  : existente
    ? `${existente} ${flagHeap}`
    : flagHeap

const nextCli = path.join(frontendRoot, 'node_modules', 'next', 'dist', 'bin', 'next')
const args = process.argv.slice(2)
if (args.length === 0) args.push('dev')
const temPortaExplicita = args.slice(1).some((arg) => /^(-p|--port)(=|$)/.test(arg))
if (['dev', 'start'].includes(args[0]) && !temPortaExplicita) {
  const porta = Number(process.env.FRONTEND_PORT?.trim() || '3334')
  if (!Number.isInteger(porta) || porta < 1 || porta > 65535) {
    throw new Error('FRONTEND_PORT deve ser uma porta entre 1 e 65535.')
  }
  args.push('-p', String(porta))
}

const child = spawn(process.execPath, [nextCli, ...args], {
  cwd: frontendRoot,
  stdio: 'inherit',
  env: process.env,
})

child.on('exit', (code, signal) => {
  if (signal) process.kill(process.pid, signal)
  process.exit(code ?? 1)
})
