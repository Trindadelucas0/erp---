import { describe, expect, it } from 'vitest'
import { CONFIGURACAO_TEF_PADRAO, formaUsaTef, lerDadosTef, normalizarConfiguracaoTef, validarConfiguracaoTef } from './tef'
import { clienteTefSimulador } from '@/lib/tef/cliente-tef'

describe('configuração do TEF', () => {
  it('normaliza com os padrões (desligado) e ignora provedor desconhecido', () => {
    expect(normalizarConfiguracaoTef(undefined)).toEqual(CONFIGURACAO_TEF_PADRAO)
    expect(normalizarConfiguracaoTef({ ativo: true, provedor: 'xpto' })).toMatchObject({ ativo: true, provedor: 'simulador' })
  })
  it('agente local exige endereço, loja e terminal', () => {
    const base = normalizarConfiguracaoTef({ ativo: true, provedor: 'agente_local', codigoLoja: '00000000', terminal: 'PDV01' })
    expect(validarConfiguracaoTef(base)).toBe('')
    expect(validarConfiguracaoTef({ ...base, enderecoAgente: 'localhost' })).toMatch(/Endereço/)
    expect(validarConfiguracaoTef({ ...base, terminal: '' })).toMatch(/terminal/)
    // Desligado não é validado.
    expect(validarConfiguracaoTef({ ...base, ativo: false, terminal: '' })).toBe('')
  })
  it('só cartão passa pelo TEF', () => {
    expect(formaUsaTef('cartao_credito')).toBe(true)
    expect(formaUsaTef('cartao_debito')).toBe(true)
    expect(formaUsaTef('pix')).toBe(false)
  })
})

describe('dados da transação aprovada', () => {
  it('exige transação, NSU e autorização', () => {
    const ok = lerDadosTef({ transacaoId: 't1', nsu: '123', codigoAutorizacao: 'A1', bandeira: 'VISA' }, 'simulador')
    expect(ok).toMatchObject({ dados: { provedor: 'simulador', transacaoId: 't1', nsu: '123', codigoAutorizacao: 'A1', bandeira: 'VISA' } })
    expect(lerDadosTef({ transacaoId: 't1', nsu: '123' }, 'simulador')).toEqual({ erro: expect.stringMatching(/NSU ou autorização/) })
    expect(lerDadosTef(null, 'simulador')).toEqual({ erro: 'Dados do TEF ausentes.' })
  })
})

describe('simulador de TEF', () => {
  const pedido = { transacaoId: 'x', forma: 'cartao_credito' as const, valor: 40.7, parcelas: 2, referencia: 'Orçamento 14' }

  it('aprova e passa pelos estados escritos na tela', async () => {
    const estados: string[] = []
    const r = await clienteTefSimulador(1).iniciar(pedido, (e) => estados.push(e))
    expect(estados).toEqual(['aguardando_cartao', 'processando'])
    expect(r.estado).toBe('aprovada')
    if (r.estado === 'aprovada') expect(r.nsu).toMatch(/^\d+$/)
  })
  it('nega valor terminado em 51 centavos e respeita o cancelamento', async () => {
    expect((await clienteTefSimulador(1).iniciar({ ...pedido, valor: 10.51 }, () => {})).estado).toBe('negada')
    const sim = clienteTefSimulador(20)
    const andamento = sim.iniciar({ ...pedido, transacaoId: 'c' }, () => {})
    await sim.cancelar('c')
    expect((await andamento).estado).toBe('cancelada')
  })
})
