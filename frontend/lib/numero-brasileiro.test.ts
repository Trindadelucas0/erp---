import { describe, expect, it } from 'vitest'
import { lerNumeroBr, numeroIlegivel, numeroOpcional, numeroRecebido, textoDoNumero } from './numero-brasileiro'
import { lerLimiteDesconto } from './descontos'
import { lerNumero } from './precificacao'
import { lerValorLimite } from './regras-cargo'
import { validarConfigCompras } from './compras-gestao'
import { lerReais } from '@/components/receber-pagamento/pagamento-dividido'
import { itensProntos } from '@/components/receber-pagamento/formulario-venda-caixa'
import { parseNumeroBr } from '@/components/cartoes-pagamento/tipos-cartao'

describe('leitor único de número brasileiro', () => {
  it.each([
    ['1.500', 1500],
    ['1.500,00', 1500],
    ['4.50', 4.5],
    ['4,5', 4.5],
    ['1.234.567', 1234567],
    ['0.5', 0.5],
    ['0.500', 0.5],
    ['-3', -3],
    ['-1.500,25', -1500.25],
    ['95.5', 95.5],
    ['R$ 2.500,90', 2500.9],
    ['3,5%', 3.5],
    ['10,', 10],
    [',5', 0.5],
    ['0', 0],
  ])('lê "%s"', (texto, esperado) => {
    expect(lerNumeroBr(texto)).toBe(esperado)
  })

  it.each(['', '   ', 'abc', '1,2,3', '1,234.56', '1.23.4', '12a', '-', 'R$'])('não inventa número para "%s"', (texto) => {
    expect(lerNumeroBr(texto)).toBeNull()
  })

  it('vazio não é erro; texto que não é número é', () => {
    expect([numeroIlegivel(''), numeroIlegivel('doze'), numeroIlegivel('12')]).toEqual([false, true, false])
  })

  it('campo opcional: vazio é null, ilegível é NaN', () => {
    expect([numeroOpcional(' '), numeroOpcional('x'), numeroOpcional('1.500')]).toEqual([null, NaN, 1500])
  })

  it('na API, número já lido passa direto e texto digitado é lido', () => {
    expect([numeroRecebido(1.234), numeroRecebido('1.234'), numeroRecebido('')]).toEqual([1.234, 1234, NaN])
  })

  it('valor gravado vai para o campo com vírgula e volta igual', () => {
    for (const valor of [1.234, 1500, 0.5, 12.3456, 0]) expect(lerNumeroBr(textoDoNumero(valor))).toBe(valor)
    expect(textoDoNumero(null)).toBe('')
  })
})

describe('as telas usam o mesmo leitor', () => {
  it('"1.500" é mil e quinhentos em todas', () => {
    expect(lerNumero('1.500')).toBe(1500)
    expect(lerValorLimite('5.000')).toEqual({ valor: 5000, erro: '' })
    expect(lerReais('1.500')).toBe(1500)
    expect(parseNumeroBr('1.500')).toBe(1500)
    expect(validarConfigCompras({ limiteMensalPadrao: '50.000' }).config.limiteMensalPadrao).toBe(50000)
    expect(itensProntos([{ chave: 'a', produtoId: 'p', quantidade: '1.500' }] as never)).toEqual([{ produtoId: 'p', quantidade: 1500 }])
  })
  it('percentual com o sinal de % é aceito', () => {
    expect(lerLimiteDesconto('3,5%')).toEqual({ valor: 3.5, erro: '' })
  })
})
