import { describe, expect, it } from 'vitest'
import { avisoProdutoRepetido, erroProdutosRepetidos, linhaDoProduto, produtosRepetidos, separarImportados } from './orcamento-layout'

const itens = [
  { produtoId: 'chaves', descricao: 'Jogo de chaves combinadas 12 peças' },
  { produtoId: 'martelo', descricao: 'Martelo unha 27mm' },
  { produtoId: null, descricao: 'Item avulso' },
]

describe('Orçamento: o mesmo produto não pode repetir', () => {
  it('acha a linha do produto que já está no orçamento', () => {
    expect(linhaDoProduto(itens, 'martelo')).toBe(2)
    expect(linhaDoProduto(itens, 'furadeira')).toBe(0)
    expect(linhaDoProduto(itens, null)).toBe(0)
    expect(avisoProdutoRepetido(itens[1], 2)).toMatch(/Martelo unha 27mm já está no orçamento \(linha 2\)/)
  })

  it('aponta as linhas repetidas para impedir salvar', () => {
    const comRepetido = [...itens, { produtoId: 'chaves', descricao: 'Jogo de chaves combinadas 12 peças' }]
    expect(produtosRepetidos(comRepetido)).toEqual([{ nome: 'Jogo de chaves combinadas 12 peças', linhas: [1, 4] }])
    expect(erroProdutosRepetidos(comRepetido)).toMatch(/linhas 1 e 4/)
    expect(erroProdutosRepetidos(itens)).toBe('')
    // Itens sem produto (avulsos) não contam como repetidos.
    expect(produtosRepetidos([...itens, { produtoId: null, descricao: 'Item avulso' }])).toEqual([])
  })

  it('importação: o que já está fica de fora; repetido na importação vira uma linha só', () => {
    const r = separarImportados(
      [
        { produtoId: 'martelo', quantidade: 3 },
        { produtoId: 'furadeira', quantidade: 1 },
        { produtoId: 'furadeira', quantidade: 2 },
      ],
      itens
    )
    expect(r.jaExistentes.map((i) => i.produtoId)).toEqual(['martelo'])
    expect(r.novos).toEqual([{ produtoId: 'furadeira', quantidade: 3 }])
  })
})
