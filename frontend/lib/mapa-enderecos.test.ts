import { describe, expect, it } from 'vitest'
import { juntarFaixaWms, separarFaixaWms, type ItemEstruturaWms } from './estrutura-wms'
import { contarUso, filtrarPosicoes, niveisDaRua, posicoesAbaixo, posicoesPorNivel, usoDaPosicao } from './mapa-enderecos'
import { ondePegar, situacaoDoProduto } from './saldo-endereco'
import type { PosicaoDoMapa } from './servidor/wms'

const naPosicao = (nome: string, extra: Record<string, unknown> = {}) => ({ nome, sku: null, tipo: 'pulmao', quantidade: 5, minimo: 0, lancado: true, ...extra })
const pos = (nivelId: string, codigo: string, produtos: unknown[] = [], extra: Record<string, unknown> = {}) =>
  ({ id: codigo, nivelId, codigo: codigo.slice(-2), codigoCompleto: codigo, status: 'ativo', bloqueadoPorCima: false, produtos, ...extra }) as unknown as PosicaoDoMapa
const no = (id: string, nivel: string, codigo: string, filhos: unknown[] = [], nome = codigo) => ({ id, nivel, codigo, nome, filhos }) as unknown as ItemEstruturaWms

const rua = no('r', 'rua', '01', [no('p1', 'predio', '01', [no('n1', 'nivel', '01'), no('n2', 'nivel', '02')]), no('p2', 'predio', '02', [no('n3', 'nivel', '10')])], 'Tintas')
const arvore = [no('d', 'departamento', 'A', [rua])]
const posicoes = [
  pos('n1', 'A-01-01-01-01', [naPosicao('Tinta branca', { tipo: 'picking', minimo: 10 })]),
  pos('n1', 'A-01-01-01-02', [naPosicao('Tinta azul', { tipo: 'picking' })]),
  pos('n2', 'A-01-01-02-01', [naPosicao('Cabo')]),
  pos('n3', 'A-01-02-10-01'),
  pos('n3', 'A-01-02-10-02', [naPosicao('Cabo')], { bloqueadoPorCima: true }),
]

describe('mapa dos endereços', () => {
  it('diz o uso de cada posição; bloqueio vence o conteúdo', () => {
    expect(posicoes.map(usoDaPosicao)).toEqual(['repor', 'picking', 'pulmao', 'livre', 'bloqueada'])
    expect(contarUso(posicoes)).toEqual({ total: 5, livres: 1, bloqueadas: 1, ocupadas: 3 })
  })

  it('filtra por começo do código, produto, nome da rua e situação', () => {
    const achar = (busca: string, situacao: Parameters<typeof filtrarPosicoes>[3] = 'todas') => filtrarPosicoes(arvore, posicoes, busca, situacao).map((p) => p.id)
    expect(achar('a-01-02')).toEqual(['A-01-02-10-01', 'A-01-02-10-02'])
    expect(achar('tinta azul')).toEqual(['A-01-01-01-02'])
    expect(achar('tintas')).toHaveLength(5)
    expect(achar('cabo', 'bloqueada')).toEqual(['A-01-02-10-02'])
  })

  it('põe o nível mais alto em cima e junta o que está abaixo de cada item', () => {
    expect(niveisDaRua(rua)).toEqual(['10', '02', '01'])
    const porNivel = posicoesPorNivel(posicoes)
    expect(posicoesAbaixo(rua, porNivel)).toHaveLength(5)
    expect(posicoesAbaixo(rua.filhos![0], porNivel)).toHaveLength(3)
  })

  it('separa e junta a faixa dos campos De e Até', () => {
    expect([separarFaixaWms('1-10'), separarFaixaWms('5')]).toEqual([{ de: '1', ate: '10' }, { de: '5', ate: '' }])
    expect([juntarFaixaWms('1', '10'), juntarFaixaWms('5', '')]).toEqual(['1-10', '5'])
  })
})

describe('situação do produto', () => {
  type Linha = Parameters<typeof situacaoDoProduto>[0]
  const lugar = (extra: Partial<Linha['enderecos'][number]> = {}): Linha['enderecos'][number] => ({ endereco: 'A-01-01-01-01', tipo: 'picking', minimo: 10, quantidade: 20, lancado: true, area: null, foraDeUso: false, bloqueadoAteContagem: false, reposicaoAberta: null, contagemAberta: null, ...extra })
  const texto = (enderecos: Linha['enderecos'], extra: Partial<Linha> = {}) => situacaoDoProduto({ estoque: 20, controlaEndereco: true, aEnderecar: 0, enderecos, ...extra }).texto

  it('mostra uma só, a que mais pede ação', () => {
    expect(texto([lugar()])).toBe('Em ordem')
    expect(texto([lugar({ quantidade: 2 })])).toBe('Picking abaixo do mínimo')
    expect(texto([lugar({ quantidade: 2, reposicaoAberta: 7 })])).toBe('Reposição a caminho')
    expect(texto([lugar({ quantidade: 0, lancado: false })])).toBe('Em ordem')
    expect(texto([lugar({ contagemAberta: 3 })])).toBe('Em contagem')
    expect(texto([lugar({ quantidade: 2, contagemAberta: 3 })])).toBe('Picking abaixo do mínimo')
    expect(texto([lugar({ bloqueadoAteContagem: true })])).toBe('Bloqueado até contagem')
    expect(texto([lugar({ bloqueadoAteContagem: true, contagemAberta: 3 })])).toBe('Em contagem')
    expect(texto([lugar({ foraDeUso: true })])).toBe('Endereço bloqueado')
    expect(texto([lugar({ quantidade: 2 })], { aEnderecar: 5 })).toBe('Sem lugar')
    expect(texto([lugar()], { aEnderecar: -5 })).toBe('Lugares somam a mais')
    expect(texto([], { controlaEndereco: false })).toBe('Sem controle por endereço')
  })

  it('manda pegar no picking, depois no pulmão, nunca na avaria nem no bloqueado', () => {
    const pulmao = lugar({ endereco: 'A-01-01-02-01', tipo: 'pulmao' })
    const avaria = lugar({ endereco: 'A-AVA', tipo: null, area: 'avaria' })
    expect(ondePegar({ enderecos: [avaria, pulmao, lugar()] })).toEqual({ endereco: 'A-01-01-01-01', outros: 2 })
    expect(ondePegar({ enderecos: [lugar({ foraDeUso: true }), pulmao] })).toEqual({ endereco: 'A-01-01-02-01', outros: 1 })
    expect(ondePegar({ enderecos: [avaria] })).toEqual({ endereco: null, outros: 1 })
  })
})
