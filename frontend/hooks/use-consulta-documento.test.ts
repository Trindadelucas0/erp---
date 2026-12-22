import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useConsultaDocumento } from './use-consulta-documento'

const buscar = vi.fn()
const get = vi.fn()
vi.mock('@/lib/brasil-api', () => ({ buscarDadosCnpj: (...a: unknown[]) => buscar(...a) }))
vi.mock('@/services/api', () => ({ clienteHttp: { get: (...a: unknown[]) => get(...a) } }))

const CNPJ_A = '11.222.333/0001-81'
const CNPJ_B = '11.444.777/0001-61'

/** Consulta à Receita que só responde quando o teste manda. */
function receitaPresa() {
  const responder: Record<string, (v: unknown) => void> = {}
  buscar.mockImplementation((cnpj: string) => new Promise((ok) => { responder[cnpj] = ok }))
  return responder
}

function montar() {
  const form = { documento: CNPJ_A, tipo: 'PJ' as 'PF' | 'PJ' }
  const aplicar = vi.fn()
  const processar = vi.fn()
  const hook = renderHook(() =>
    useConsultaDocumento({
      getForm: () => form, getModoEdicao: () => false, endpointPorDocumento: '/clientes/por-documento',
      tocarCampo: () => {}, aoAplicarDadosCnpj: aplicar, aoProcessarResposta: processar,
    })
  )
  return { form, aplicar, processar, hook }
}

describe('consulta de CNPJ', () => {
  beforeEach(() => {
    buscar.mockReset()
    get.mockReset()
    get.mockResolvedValue({ data: { encontrado: false } })
  })

  it('formulário fechado e aberto de novo: a resposta antiga não preenche nada', async () => {
    const receita = receitaPresa()
    const { aplicar, processar, hook } = montar()
    await act(async () => {
      const consulta = hook.result.current.aoSairDocumento()
      hook.result.current.resetarConsulta()
      receita['11222333000181']({ nome: 'EMPRESA A' })
      await consulta
    })
    expect(aplicar).not.toHaveBeenCalled()
    expect(processar).not.toHaveBeenCalled()
    expect(hook.result.current.carregandoBrasilApi).toBe(false)
  })

  it('documento trocado durante a consulta: só o novo preenche', async () => {
    const receita = receitaPresa()
    const { form, aplicar, processar, hook } = montar()
    await act(async () => {
      const primeira = hook.result.current.aoSairDocumento()
      form.documento = CNPJ_B
      const segunda = hook.result.current.aoSairDocumento()
      receita['11444777000161']({ nome: 'EMPRESA B' })
      await segunda
      receita['11222333000181']({ nome: 'EMPRESA A' })
      await primeira
    })
    expect(aplicar.mock.calls).toEqual([[{ nome: 'EMPRESA B' }]])
    expect(processar).toHaveBeenCalledTimes(1)
  })

  it('o mesmo documento não é consultado duas vezes ao mesmo tempo', async () => {
    const receita = receitaPresa()
    const { aplicar, hook } = montar()
    await act(async () => {
      const primeira = hook.result.current.aoSairDocumento()
      await hook.result.current.aoSairDocumento()
      receita['11222333000181']({ nome: 'EMPRESA A' })
      await primeira
    })
    expect(buscar).toHaveBeenCalledTimes(1)
    expect(aplicar).toHaveBeenCalledTimes(1)
  })
})