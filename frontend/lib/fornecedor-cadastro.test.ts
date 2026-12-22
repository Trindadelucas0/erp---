import { describe, expect, it } from 'vitest'
import { completarItens, completarPares, fornecedoresRelacionados, itensDosIds } from './fornecedor-cadastro'

const planos = [{ id: 'pl1', codigo: '2.1.1', nome: 'Material de escritório', tipo: 'despesa' }]
const cfops = [{ id: 'cf1', codigo: '1556', descricao: 'Uso e consumo' }]

describe('planos e CFOPs do fornecedor', () => {
  it('os ids gravados voltam com código e descrição', () => {
    expect(completarItens(itensDosIds(['pl1']), planos)).toEqual([{ id: 'pl1', codigo: '2.1.1', descricao: 'Material de escritório', tipo: 'despesa' }])
  })
  it('catálogo carregando ou item excluído: o id continua, com aviso', () => {
    expect(completarItens(itensDosIds(['pl1']), null)).toEqual([{ id: 'pl1', codigo: '', descricao: 'carregando…' }])
    expect(completarItens(itensDosIds(['x']), planos)[0]).toMatchObject({ id: 'x', codigo: '', descricao: 'não encontrado no cadastro' })
  })
  it('pares: completa o que tem id e deixa em branco o que falta escolher', () => {
    const par = { planoFinanceiroId: 'pl1', planoCodigo: '', planoDescricao: '', cfopId: 'cf1', cfopCodigo: '', cfopDescricao: '' }
    expect(completarPares([par, { ...par, cfopId: '' }], planos, cfops)).toMatchObject([
      { planoCodigo: '2.1.1', planoTipo: 'despesa', cfopCodigo: '1556' },
      { planoCodigo: '2.1.1', cfopId: '', cfopCodigo: '', cfopDescricao: '' },
    ])
  })
})

describe('fornecedores relacionados', () => {
  const lista = [
    { id: 'a', nome: 'ALFA', cnpj: '11222333000181' },
    { id: 'b', nome: 'BETA', fornecedoresVinculadosIds: ['c'] },
    { id: 'c', nome: 'CASA' },
    { id: 'd', nome: 'DELTA' },
  ]
  it('vínculo direto e pela rede, nos dois sentidos', () => {
    expect(fornecedoresRelacionados(lista, 'a', ['b'])).toEqual([
      { id: 'b', nome: 'BETA', documento: null, vinculoDireto: true },
      { id: 'c', nome: 'CASA', documento: null, vinculoDireto: false },
    ])
    expect(fornecedoresRelacionados(lista, 'c', []).map((f) => f.id)).toEqual(['b'])
  })
  it('tirado na tela, sai junto com quem vinha por ele; cadastro novo também vincula', () => {
    expect(fornecedoresRelacionados([{ ...lista[0], fornecedoresVinculadosIds: ['b'] }, ...lista.slice(1)], 'a', [])).toEqual([])
    expect(fornecedoresRelacionados(lista, '', ['d']).map((f) => f.id)).toEqual(['d'])
  })
})