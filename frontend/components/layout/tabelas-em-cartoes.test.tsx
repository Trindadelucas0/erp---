import { afterEach, describe, expect, it } from 'vitest'
import { marcarTabelasEmCartoes } from '@/components/layout/tabelas-em-cartoes'

function montar(html: string) {
  document.body.innerHTML = html
  marcarTabelasEmCartoes()
  return document.querySelector('table') as HTMLTableElement
}

const rotulos = (tabela: HTMLTableElement) => [...tabela.querySelectorAll('tbody td')].map((td) => (td as HTMLElement).dataset.rotulo)

afterEach(() => {
  document.body.innerHTML = ''
})

describe('tabelas em cartões no celular', () => {
  it('escreve o nome da coluna em cada célula, sem as setas de ordenar', () => {
    const tabela = montar(`<table>
      <thead><tr><th><button>Código ▲<span class="sr-only">, ordem crescente</span></button></th><th>Nome</th><th>Total</th></tr></thead>
      <tbody><tr><td>1</td><td>Areia</td><td>R$ 10,00</td></tr></tbody></table>`)
    expect(tabela.dataset.cartoes).toBe('1')
    expect(rotulos(tabela)).toEqual(['Código', 'Nome', 'Total'])
  })

  it('a coluna de seleção fica sem nome e o cabeçalho dela vira "Selecionar todos"', () => {
    const tabela = montar(`<table>
      <thead><tr><th><input type="checkbox" aria-label="Selecionar todos"></th><th>Nome</th><th>Total</th></tr></thead>
      <tbody><tr><td><input type="checkbox"></td><td>Areia</td><td>R$ 10,00</td></tr></tbody></table>`)
    expect(rotulos(tabela)).toEqual(['', 'Nome', 'Total'])
    expect('selecionarTodos' in (tabela.querySelector('th') as HTMLElement).dataset).toBe(true)
  })

  it('célula que junta colunas fica sem nome e as seguintes não saem do lugar', () => {
    const tabela = montar(`<table>
      <thead><tr><th>Item</th><th>Qtd</th><th>Total</th></tr></thead>
      <tbody><tr><td colspan="2">Soma</td><td>R$ 10,00</td></tr></tbody></table>`)
    expect(rotulos(tabela)).toEqual(['', 'Total'])
  })

  it('não mexe em tabela pequena nem na que tem data-sem-cartoes', () => {
    const pequena = montar('<table><thead><tr><th>A</th><th>B</th></tr></thead><tbody><tr><td>1</td><td>2</td></tr></tbody></table>')
    expect(pequena.dataset.cartoes).toBeUndefined()
    const fora = montar('<table data-sem-cartoes><thead><tr><th>A</th><th>B</th><th>C</th></tr></thead><tbody><tr><td>1</td><td>2</td><td>3</td></tr></tbody></table>')
    expect(fora.dataset.cartoes).toBeUndefined()
  })
})
