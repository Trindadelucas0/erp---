import { describe, expect, it } from 'vitest'
import {
  rotuloResumoStatusFiltro,
  STATUS_FILTRO_PADRAO,
  statusesIguais,
  pedidoCancelavel,
  pedidoEditavel,
  pedidoExibeAbaAvaliacao,
} from './pedido-compra-shared'

describe('filtro de status — pedido de compra', () => {
  it('padrão não inclui cancelado nem recebido', () => {
    expect(STATUS_FILTRO_PADRAO).not.toContain('cancelado')
    expect(STATUS_FILTRO_PADRAO).not.toContain('recebido')
    expect(STATUS_FILTRO_PADRAO).toEqual(['rascunho', 'enviado', 'aprovado', 'parcial'])
  })

  it('statusesIguais ignora ordem', () => {
    expect(statusesIguais(['rascunho', 'enviado'], ['enviado', 'rascunho'])).toBe(true)
    expect(statusesIguais(['rascunho'], ['enviado'])).toBe(false)
  })

  it('rotuloResumoStatusFiltro resume múltiplos status', () => {
    expect(rotuloResumoStatusFiltro(['rascunho', 'enviado'])).toBe('Rascunho, Enviado')
    expect(rotuloResumoStatusFiltro(['rascunho', 'enviado', 'parcial', 'recebido'])).toBe(
      'Rascunho, Enviado +2'
    )
    expect(
      rotuloResumoStatusFiltro(['rascunho', 'enviado', 'aprovado', 'parcial', 'recebido', 'cancelado'])
    ).toBe('Todos os status')
  })

  it('pedidoEditavel bloqueia aprovado', () => {
    expect(pedidoEditavel('enviado')).toBe(true)
    expect(pedidoEditavel('aprovado')).toBe(false)
    expect(pedidoEditavel('parcial')).toBe(false)
  })

  it('pedidoCancelavel aceita aprovado e recusa o que já recebeu mercadoria', () => {
    expect(['rascunho', 'enviado', 'aprovado'].map(pedidoCancelavel)).toEqual([true, true, true])
    expect(['parcial', 'recebido', 'cancelado'].map(pedidoCancelavel)).toEqual([false, false, false])
  })

  it('pedidoExibeAbaAvaliacao só para status pós-envio', () => {
    expect(pedidoExibeAbaAvaliacao('rascunho')).toBe(false)
    expect(pedidoExibeAbaAvaliacao('enviado')).toBe(true)
    expect(pedidoExibeAbaAvaliacao('aprovado')).toBe(true)
    expect(pedidoExibeAbaAvaliacao('cancelado')).toBe(false)
  })
})
