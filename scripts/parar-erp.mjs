import { fileURLToPath } from 'node:url'
import { config } from 'dotenv'
import killPort from 'kill-port'

config({ path: fileURLToPath(new URL('../.env', import.meta.url)) })

const portas = [
  Number(process.env.PORT?.trim() || '8886'),
  Number(process.env.FRONTEND_PORT?.trim() || '3334'),
]

if (portas.some((porta) => !Number.isInteger(porta) || porta < 1 || porta > 65535)) {
  throw new Error('PORT e FRONTEND_PORT devem ser portas entre 1 e 65535.')
}

await Promise.all([...new Set(portas)].map((porta) => killPort(porta)))
