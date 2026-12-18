import { readdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import ts from 'typescript'

const raiz = process.cwd()
const diretorios = ['frontend', 'src', 'prisma']
const extensoesCodigo = new Set(['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs'])
const nomesProibidos = new Set(['db.json', 'seed.json'])
const catchAllDaOrigem = /^frontend\/app\/api\/\[\.\.\.rota\]\/route\.[^.]+$/i
const padroesProibidos = [
  { regex: /banco-json/i, motivo: 'módulo de persistência JSON' },
  { regex: /(?:dados[\\/])?db\.json/i, motivo: 'arquivo db.json usado como banco' },
  { regex: /seed\.json/i, motivo: 'arquivo seed.json usado como banco' },
]

const ignorar = new Set(['node_modules', '.next', 'dist', 'coverage'])
const falhas = []

// Cada gravação existente é conferida pelo arquivo e pelos argumentos, não só pelo nome da chave.
const gravacoesPermitidas = new Map([
  ['frontend/app/entrada-notas/page.tsx', ['sessionStorage.setItem(STORAGE_FILTROS, JSON.stringify(f))']],
  ['frontend/app/portal-fornecedor/login/page.tsx', ['localStorage.setItem(CHAVE_TOKEN_PORTAL_FORNECEDOR, data.token)']],
  ['frontend/components/compartilhado/sessao-do-usuario.tsx', ["localStorage.setItem('empresaAtivaId', empresas[0].company.id)"]],
  ['frontend/components/layout/seletor-de-empresa.tsx', ["localStorage.setItem('empresaAtivaId', empresa.company.id)"]],
  ['frontend/lib/reauth-assinatura.ts', ['sessionStorage.setItem(CHAVE_TOKEN, token)', 'sessionStorage.setItem(CHAVE_EXPIRA_EM, expiraEm)']],
  ['frontend/lib/sessao-local.ts', ["localStorage.setItem('token', token)"]],
])

function conferirArmazenamentoDoNavegador(relativo, conteudo) {
  const arquivo = ts.createSourceFile(relativo, conteudo, ts.ScriptTarget.Latest, true)
  const nomes = new Set(['localStorage', 'sessionStorage', 'indexedDB'])

  function visitar(no) {
    const ehNome = (ts.isIdentifier(no) || ts.isStringLiteral(no)) && nomes.has(no.text)
    if (ehNome) {
      const acesso = no.parent
      const receptor = ts.isPropertyAccessExpression(acesso) && acesso.name === no ? acesso : no
      const metodo = receptor.parent
      const chamada = metodo.parent
      const chamadaDireta = ts.isPropertyAccessExpression(metodo) &&
        metodo.expression === receptor && chamada && ts.isCallExpression(chamada) &&
        chamada.expression === metodo

      const leituraOuLimpeza = chamadaDireta && ['getItem', 'removeItem'].includes(metodo.name.text)
      const gravacaoConhecida = chamadaDireta &&
        gravacoesPermitidas.get(relativo)?.includes(chamada.getText(arquivo))
      if (no.text === 'indexedDB' || (!leituraOuLimpeza && !gravacaoConhecida)) {
        const { line } = arquivo.getLineAndCharacterOfPosition(no.getStart(arquivo))
        falhas.push(`${relativo}:${line + 1}: uso de ${no.text} fora dos fluxos permitidos`)
      }
    }
    ts.forEachChild(no, visitar)
  }

  visitar(arquivo)
}

async function percorrer(diretorio) {
  const entradas = await readdir(diretorio, { withFileTypes: true })
  for (const entrada of entradas) {
    if (ignorar.has(entrada.name)) continue
    const absoluto = path.join(diretorio, entrada.name)
    const relativo = path.relative(raiz, absoluto).split(path.sep).join('/')
    if (entrada.isDirectory()) {
      await percorrer(absoluto)
      continue
    }

    if (nomesProibidos.has(entrada.name.toLowerCase())) {
      falhas.push(`${relativo}: arquivo de banco JSON proibido`)
    }
    if (catchAllDaOrigem.test(relativo)) {
      falhas.push(`${relativo}: API catch-all da origem proibida`)
    }
    if (!extensoesCodigo.has(path.extname(entrada.name).toLowerCase())) continue

    const conteudo = await readFile(absoluto, 'utf8')
    if (relativo.startsWith('frontend/') && !/\.(?:test|spec)\.[^.]+$/.test(relativo)) {
      conferirArmazenamentoDoNavegador(relativo, conteudo)
    }
    for (const padrao of padroesProibidos) {
      if (padrao.regex.test(conteudo)) {
        falhas.push(`${relativo}: referência a ${padrao.motivo}`)
      }
    }
  }
}

for (const diretorio of diretorios) {
  await percorrer(path.join(raiz, diretorio))
}

if (falhas.length > 0) {
  console.error('[sem-banco-json] Persistência incompatível com a arquitetura da main2:')
  for (const falha of falhas) console.error(`- ${falha}`)
  process.exit(1)
}

console.log('[sem-banco-json] OK: código operacional usa Fastify e PostgreSQL.')
