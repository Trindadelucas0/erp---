import { describe, expect, it } from 'vitest'
import { contaBancariaPreenchida, erroDasContasBancarias } from './conta-bancaria-cadastro'

const conta = (extra = {}) => ({ banco: '', agencia: '', conta: '', digitoConta: '', pix: '', favorecido: 'EMPRESA TESTE', ...extra })

describe('contas bancárias do cadastro', () => {
  it('só o Pix basta; conta inteira também', () => {
    expect(erroDasContasBancarias([conta({ pix: 'pix@exemplo.com' })])).toBeUndefined()
    expect(erroDasContasBancarias([conta({ banco: '001', agencia: '1', conta: '2', digitoConta: '3' })])).toBeUndefined()
  })
  it('conta pela metade é recusada, com ou sem Pix', () => {
    expect(erroDasContasBancarias([conta({ banco: '001' })])).toMatch(/pela metade/)
    expect(erroDasContasBancarias([conta({ banco: '001', pix: 'x' })])).toMatch(/pela metade/)
  })
  it('linha só com o favorecido (como nasce) não trava nem é gravada', () => {
    expect(erroDasContasBancarias([conta()])).toBeUndefined()
    expect(contaBancariaPreenchida(conta())).toBe(false)
    expect(contaBancariaPreenchida(conta({ pix: 'x' }))).toBe(true)
  })
})