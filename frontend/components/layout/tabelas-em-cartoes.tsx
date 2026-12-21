'use client'

import { useEffect } from 'react'

/** Até aqui (639 px, o mesmo limite do `max-sm:` do Tailwind) a tabela vira cartões. */
const TELA_ESTREITA = '(max-width: 639px)'

/** Tabela com menos colunas que isto cabe no celular do jeito que é. */
const MINIMO_DE_COLUNAS = 3

/** Texto do cabeçalho, com espaço entre os blocos ("Pontualidade" em cima, "meta 95 %" embaixo) e sem as setas. */
function textoDe(elemento: Element, soVisivel: boolean): string {
  const partes: string[] = []
  const andar = (no: Node) => {
    if (no.nodeType === Node.TEXT_NODE) partes.push(no.textContent ?? '')
    if (!(no instanceof Element) || (soVisivel && no.classList.contains('sr-only'))) return
    const bloco = !['SPAN', 'STRONG', 'EM', 'B', 'SMALL'].includes(no.tagName) || no.classList.contains('block')
    if (bloco) partes.push(' ')
    no.childNodes.forEach(andar)
    if (bloco) partes.push(' ')
  }
  andar(elemento)
  return partes.join('').replace(/[▲▼↕]/g, '').replace(/\s+/g, ' ').trim()
}

/** Nome da coluna para mostrar no cartão. Coluna de caixinha ("selecionar todos") fica sem nome. */
function nomeDaColuna(th: HTMLTableCellElement): string {
  if (th.querySelector('input, [role="checkbox"]')) return ''
  // O texto só para leitor de tela ("clique para ordenar") só vale quando é o único nome da coluna.
  return textoDe(th, true) || textoDe(th, false)
}

/** Rótulo de cada coluna do cabeçalho, contando as células que ocupam mais de uma. */
function rotulosDoCabecalho(tabela: HTMLTableElement): string[] {
  const linhas = tabela.tHead?.rows
  if (!linhas?.length) return []
  // Com cabeçalho em duas linhas, a última é a que nomeia cada coluna.
  return [...linhas[linhas.length - 1].cells].flatMap((th) =>
    Array.from({ length: th.colSpan || 1 }, () => nomeDaColuna(th))
  )
}

function escrever(elemento: HTMLElement, chave: string, valor: string) {
  if (elemento.dataset[chave] !== valor) elemento.dataset[chave] = valor
}

/** Marca as tabelas da tela (inclusive as das janelas) e escreve o nome da coluna em cada célula. */
export function marcarTabelasEmCartoes(raiz: ParentNode = document) {
  for (const tabela of raiz.querySelectorAll<HTMLTableElement>('table:not([data-sem-cartoes])')) {
    if (tabela.closest('.documento-impressao')) continue
    const rotulos = rotulosDoCabecalho(tabela)
    if (rotulos.length < MINIMO_DE_COLUNAS) continue
    escrever(tabela, 'cartoes', '1')
    for (const th of tabela.tHead?.querySelectorAll('th') ?? []) {
      if (th.querySelector('input[type="checkbox"], [role="checkbox"]') && !textoDe(th, true)) escrever(th, 'selecionarTodos', '')
    }
    const linhas = [...tabela.tBodies].flatMap((corpo) => [...corpo.rows]).concat([...(tabela.tFoot?.rows ?? [])])
    for (const linha of linhas) {
      let coluna = 0
      for (const celula of linha.cells) {
        const ocupa = celula.colSpan || 1
        // Célula que junta colunas (aviso de lista vazia, total, detalhe) usa a largura toda, sem nome;
        // também a alça e o nome das listas em árvore (data-cartao="alca" e "titulo").
        escrever(celula, 'rotulo', ocupa > 1 || celula.dataset.cartao ? '' : (rotulos[coluna] ?? ''))
        // Um valor só (texto, selo, campo): dá para alinhar em duas colunas.
        const simples = celula.childNodes.length === 1 && celula.querySelectorAll('button, a').length < 2
        if (simples !== 'simples' in celula.dataset) {
          if (simples) celula.dataset.simples = ''
          else delete celula.dataset.simples
        }
        coluna += ocupa
      }
    }
  }
}

function desmarcarTabelas() {
  for (const tabela of document.querySelectorAll<HTMLTableElement>('table[data-cartoes]')) delete tabela.dataset.cartoes
}

/**
 * No celular, cada linha de tabela vira um cartão com o nome da coluna ao lado do valor
 * (o visual está em globals.css, em `table[data-cartoes]`). Vale para todas as telas;
 * uma tabela fica de fora com o atributo `data-sem-cartoes`.
 * `sempre`: modo coletor, em qualquer largura.
 */
export function useTabelasEmCartoes(sempre = false) {
  useEffect(() => {
    const consulta = window.matchMedia?.(TELA_ESTREITA)
    const ligado = () => sempre || Boolean(consulta?.matches)
    const aplicar = () => {
      if (ligado()) marcarTabelasEmCartoes()
    }
    const aoMudarLargura = () => (ligado() ? marcarTabelasEmCartoes() : desmarcarTabelas())
    aplicar()
    const observador = new MutationObserver(aplicar)
    observador.observe(document.body, { childList: true, subtree: true, characterData: true })
    consulta?.addEventListener('change', aoMudarLargura)
    return () => {
      observador.disconnect()
      consulta?.removeEventListener('change', aoMudarLargura)
      desmarcarTabelas()
    }
  }, [sempre])
}

/** Liga os cartões nas telas que usam a casca comum ou não usam casca nenhuma (links públicos). */
export function TabelasEmCartoes() {
  useTabelasEmCartoes()
  return null
}