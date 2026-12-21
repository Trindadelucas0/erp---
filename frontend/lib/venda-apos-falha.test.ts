import { describe, expect, it } from 'vitest'
import { servidorRecusou, situacaoDaVendaAposFalha } from './venda-apos-falha'

describe('situacaoDaVendaAposFalha', () => {
  it('recusa do servidor (4xx): nada foi gravado, nem consulta', async () => {
    let consultou = false
    const situacao = await situacaoDaVendaAposFalha({ response: { status: 409 } }, async () => {
      consultou = true
      return true
    })
    expect(situacao).toBe('recusada')
    expect(consultou).toBe(false)
    expect(servidorRecusou({ response: { status: 400 } })).toBe(true)
  })

  it('sem resposta ou erro 5xx: pergunta ao servidor se o orçamento já foi recebido', async () => {
    expect(servidorRecusou(new Error('Network Error'))).toBe(false)
    expect(servidorRecusou({ response: { status: 500 } })).toBe(false)
    expect(await situacaoDaVendaAposFalha(new Error('Network Error'), async () => true)).toBe('gravada')
    expect(await situacaoDaVendaAposFalha({ response: { status: 502 } }, async () => false)).toBe('recusada')
  })

  it('nem a consulta responde: situação incerta (a tela não desfaz o cartão)', async () => {
    const situacao = await situacaoDaVendaAposFalha(new Error('timeout'), async () => {
      throw new Error('Network Error')
    })
    expect(situacao).toBe('incerta')
  })
})
