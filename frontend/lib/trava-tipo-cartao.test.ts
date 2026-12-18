import { describe, expect, it } from 'vitest'
import { tipoCartaoTravado } from './trava-tipo-cartao'

const vazio = {
  cartaoJaSalvo: false,
  bandeira: '',
  nomeExibicao: '',
  adquirenteId: '',
  taxas: [{ numeroParcelas: 1, taxaPercentual: '0,00', prazoDias: 30, valorFixo: '0,00' }],
}

describe('tipoCartaoTravado', () => {
  it('formulário novo vazio não trava', () => {
    expect(tipoCartaoTravado(vazio)).toBe(false)
  })

  it('cartão já salvo trava', () => {
    expect(tipoCartaoTravado({ ...vazio, cartaoJaSalvo: true })).toBe(true)
  })

  it('cartão novo já preenchido (bandeira, nome, adquirente, taxas) ainda deixa trocar o tipo', () => {
    expect(
      tipoCartaoTravado({
        ...vazio,
        bandeira: 'visa',
        nomeExibicao: 'Visa Crédito',
        adquirenteId: '11111111-1111-4111-8111-111111111111',
        taxas: [
          { numeroParcelas: 1, taxaPercentual: '3,49', prazoDias: 30, valorFixo: '0,00' },
          { numeroParcelas: 2, taxaPercentual: '4,10', prazoDias: 30, valorFixo: '0,00' },
        ],
      })
    ).toBe(false)
  })
})
