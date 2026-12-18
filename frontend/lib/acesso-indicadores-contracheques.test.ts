import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const raiz = resolve(process.cwd(), '..')
const registro = readFileSync(resolve(raiz, 'src/compartilhado/paginas/registro-de-paginas.ts'), 'utf8')

describe('acesso às páginas da migração', () => {
  it.each([
    ['Indicadores de separação', 'separacao-indicadores', 'separacao/indicadores'],
    ['Contracheques', 'contracheques-rh', 'pessoas/contra-cheques'],
  ])('%s usa a chave cadastrada para a mesma rota', (_tela, chave, caminho) => {
    const pagina = readFileSync(resolve(raiz, 'frontend/app', caminho, 'page.tsx'), 'utf8')
    expect(registro).toContain(`chave: '${chave}', caminho: '/${caminho}'`)
    expect(pagina).toContain(`<ProtegerRota chaveDaPagina="${chave}">`)
  })
})
