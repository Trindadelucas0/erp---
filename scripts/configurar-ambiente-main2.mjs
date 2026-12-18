import { readFile, writeFile, open } from 'node:fs/promises'
import { randomBytes } from 'node:crypto'
import { resolve } from 'node:path'

const origem = process.argv[2]
if (!origem) throw new Error('Informe o caminho do .env do ERP original.')

const destino = resolve(process.cwd(), '.env')
try {
  const arquivo = await open(destino, 'r')
  await arquivo.close()
  throw new Error('O .env da main2 já existe; configuração preservada.')
} catch (erro) {
  if (erro.code !== 'ENOENT') throw erro
}

const linhas = (await readFile(origem, 'utf8')).split(/\r?\n/)
const valores = new Map()
for (const linha of linhas) {
  const encontrado = linha.replace(/^\uFEFF/, '').match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=(.*)$/)
  if (encontrado) valores.set(encontrado[1], encontrado[2])
}
const chaves = ['DB_HOST', 'DB_PORT', 'DB_NAME', 'DB_USER', 'DB_PASSWORD']
for (const chave of chaves) {
  if (!valores.get(chave)) throw new Error(`Falta ${chave} no ambiente de origem.`)
}

const nomeOriginal = valores.get('DB_NAME').replace(/^["']|["']$/g, '')
if (!/^[A-Za-z][A-Za-z0-9_]*$/.test(nomeOriginal)) throw new Error('Nome do banco original inválido.')
const nomeNovo = `${nomeOriginal}_main2`
if (nomeNovo === nomeOriginal) throw new Error('O banco de destino coincide com o original.')

const conteudo = [
  ...chaves.filter((chave) => chave !== 'DB_NAME').map((chave) => `${chave}=${valores.get(chave)}`),
  `DB_NAME=${nomeNovo}`,
  `ERP_MAIN2_DB_NAME=${nomeNovo}`,
  `JWT_SECRET=${randomBytes(48).toString('hex')}`,
  'PORT=8886',
  'FRONTEND_PORT=3334',
  'JOBS_WORKER=false',
  'FOCUS_NFE_AGENDADOR=false',
  '',
].join('\n')

await writeFile(destino, conteudo, { flag: 'wx', mode: 0o600 })
console.log(`Ambiente isolado configurado para ${nomeNovo}; tarefas externas desativadas.`)
