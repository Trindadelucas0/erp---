import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import Fastify from 'fastify'
import { registrarRotas } from '../src/infraestrutura/http/registrar-rotas.js'

async function arquivos(diretorio: string): Promise<string[]> {
  const entradas = await readdir(diretorio, { withFileTypes: true })
  const listas = await Promise.all(entradas.map(async (entrada) => {
    const caminho = join(diretorio, entrada.name)
    if (entrada.isDirectory()) return ['.next', 'node_modules', 'out', 'build'].includes(entrada.name) ? [] : arquivos(caminho)
    return /\.(tsx?|jsx?)$/.test(entrada.name) ? [caminho] : []
  }))
  return listas.flat()
}

async function main() {
  const app = Fastify()
  await registrarRotas(app)
  await app.ready()
  const faltantes = new Map<string, Set<string>>()
  let conferidas = 0
  for (const arquivo of await arquivos(join(process.cwd(), 'frontend'))) {
    const fonte = await readFile(arquivo, 'utf8')
    const exp = /clienteHttp\.(get|post|put|patch|delete)(?:<[^\n]*?>)?\(\s*['"`]((?:\/[a-zA-Z0-9_./-]+))['"`]/g
    for (const match of fonte.matchAll(exp)) {
      const metodo = match[1].toUpperCase()
      const rota = match[2]
      conferidas++
      if (app.hasRoute({ method: metodo, url: rota })) continue
      const chave = `${metodo} ${rota}`
      if (!faltantes.has(chave)) faltantes.set(chave, new Set())
      faltantes.get(chave)!.add(arquivo.replace(process.cwd() + '\\', ''))
    }
  }
  for (const [rota, origem] of [...faltantes].sort(([a], [b]) => a.localeCompare(b))) {
    console.log(`${rota}\t${[...origem].join(', ')}`)
  }
  console.log(`Conferidas: ${conferidas}; rotas literais sem registro: ${faltantes.size}`)
  await app.close()
  if (faltantes.size) process.exitCode = 1
}

main().catch((erro) => { console.error(erro); process.exitCode = 1 })
