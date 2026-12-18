/**
 * Aguarda uma porta TCP aceitar conexão (ex.: API pronta antes do Next no dev).
 * Uso: node scripts/aguardar-porta-tcp.mjs [host] [porta] [timeoutMs]
 */
import net from 'node:net'
import { fileURLToPath } from 'node:url'
import { config } from 'dotenv'

config({ path: fileURLToPath(new URL('../.env', import.meta.url)) })

const host = process.argv[2]?.trim() || '127.0.0.1'
const portaConfigurada = process.argv[3] ?? (process.env.PORT?.trim() || '8886')
const port = Number(portaConfigurada)
const timeoutMs = Number(process.argv[4] ?? 120_000)

if (!Number.isInteger(port) || port < 1 || port > 65535) {
  console.error('[aguardar-porta-tcp] Porta inválida:', portaConfigurada)
  process.exit(1)
}

function tentarConectar() {
  return new Promise((resolve) => {
    const socket = net.connect({ host, port }, () => {
      socket.destroy()
      resolve(true)
    })
    socket.on('error', () => resolve(false))
    socket.setTimeout(500, () => {
      socket.destroy()
      resolve(false)
    })
  })
}

const inicio = Date.now()
while (Date.now() - inicio < timeoutMs) {
  if (await tentarConectar()) {
    process.exit(0)
  }
  await new Promise((r) => setTimeout(r, 250))
}

console.error(
  `[aguardar-porta-tcp] Timeout (${timeoutMs}ms) aguardando ${host}:${port}`
)
process.exit(1)
