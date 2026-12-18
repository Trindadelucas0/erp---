import { describe, expect, it } from 'vitest'
import { descontoDoOrcamento, lerLimiteDesconto, limiteDoCargo, passaDoLimite, textoDoLimite } from './descontos'

describe('descontoDoOrcamento', () => {
  it('sem itens ou sem valor é 0', () => {
    expect(descontoDoOrcamento({ itens: [] })).toBe(0)
    expect(descontoDoOrcamento({})).toBe(0)
  })

  it('pega o maior desconto de item', () => {
    const itens = [
      { quantidade: 1, precoUnitario: 100, percentualDesconto: 5 },
      { quantidade: 1, precoUnitario: 10, percentualDesconto: 12 },
    ]
    expect(descontoDoOrcamento({ itens })).toBe(12)
  })

  it('soma o desconto em R$ ao desconto geral', () => {
    const itens = [{ quantidade: 2, precoUnitario: 100, percentualDesconto: 0 }]
    expect(descontoDoOrcamento({ itens, descontoTotal: 30 })).toBe(15)
  })

  it('itens com desconto + desconto em R$', () => {
    const itens = [{ quantidade: 1, precoUnitario: 100, percentualDesconto: 10 }]
    expect(descontoDoOrcamento({ itens, descontoTotal: 10 })).toBe(20)
  })

  it('item com quantidade zero não conta', () => {
    const itens = [
      { quantidade: 0, precoUnitario: 100, percentualDesconto: 50 },
      { quantidade: 1, precoUnitario: 100, percentualDesconto: 0 },
    ]
    expect(descontoDoOrcamento({ itens })).toBe(0)
  })
})

describe('passaDoLimite', () => {
  it('sem limite nunca passa', () => {
    expect(passaDoLimite(80, null)).toBe(false)
    expect(passaDoLimite(80, undefined)).toBe(false)
  })
  it('igual ao limite não passa; acima passa', () => {
    expect(passaDoLimite(10, 10)).toBe(false)
    expect(passaDoLimite(10.01, 10)).toBe(true)
    expect(passaDoLimite(0.5, 0)).toBe(true)
  })
})

describe('lerLimiteDesconto', () => {
  it('cargo em branco = não permite desconto', () => {
    expect(limiteDoCargo(null)).toBe(0)
    expect(limiteDoCargo(undefined)).toBe(0)
    expect(limiteDoCargo(12)).toBe(12)
    expect(limiteDoCargo(150)).toBe(0)
    expect(passaDoLimite(1, limiteDoCargo(null))).toBe(true)
    expect(textoDoLimite(limiteDoCargo(null))).toBe('não permite desconto')
  })
  it('em branco grava null', () => {
    expect(lerLimiteDesconto('  ')).toEqual({ valor: null, erro: '' })
  })
  it('aceita vírgula', () => {
    expect(lerLimiteDesconto('7,5')).toEqual({ valor: 7.5, erro: '' })
  })
  it('recusa fora de 0 a 100 e texto', () => {
    expect(lerLimiteDesconto('120').erro).not.toBe('')
    expect(lerLimiteDesconto('-1').erro).not.toBe('')
    expect(lerLimiteDesconto('abc').erro).not.toBe('')
  })
})

describe('textoDoLimite', () => {
  it('escreve o limite', () => {
    expect(textoDoLimite(null)).toBe('sem limite')
    expect(textoDoLimite(10)).toBe('até 10%')
  })
})
