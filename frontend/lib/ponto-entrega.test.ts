import { describe, expect, it } from 'vitest'
import { MAXIMO_PONTOS_POR_CLIENTE, chaveDoEndereco, guardarPontoNoCliente, pontoSalvoDoCliente } from './ponto-entrega'

const endereco = { cep: '72005-100', logradouro: 'Rua das Acácias', numero: '12', bairro: 'Centro', cidade: 'Brasília', uf: 'DF' }

describe('ponto de entrega guardado no cliente', () => {
  it('a chave ignora acento, caixa, pontuação e máscara do CEP', () => {
    expect(chaveDoEndereco(endereco)).toBe('72005100|rua das acacias|12')
    expect(chaveDoEndereco({ cep: '72005100', logradouro: ' RUA DAS ACACIAS. ', numero: '12' })).toBe(chaveDoEndereco(endereco))
    // Outro número é outro endereço.
    expect(chaveDoEndereco({ ...endereco, numero: '14' })).not.toBe(chaveDoEndereco(endereco))
  })

  it('sem logradouro não há endereço; sem CEP, a cidade entra na chave', () => {
    expect(chaveDoEndereco({ cep: '72005-100', logradouro: '' })).toBe('')
    expect(chaveDoEndereco({ logradouro: 'Rua A', numero: '1' })).toBe('')
    expect(chaveDoEndereco({ logradouro: 'Rua A', numero: '1', cidade: 'Goiânia' })).toBe('goiania|rua a|1')
    expect(chaveDoEndereco(null)).toBe('')
  })

  it('guarda o ponto e acha de novo pelo mesmo endereço', () => {
    const cliente: Record<string, unknown> = { id: 'c1' }
    expect(guardarPontoNoCliente(cliente, { ...endereco, latitude: -15.8, longitude: -48.03, referencia: ' portão azul ' }, '2026-12-21T10:00:00.000Z')).toBe(true)
    expect(pontoSalvoDoCliente(cliente, { cep: '72005100', logradouro: 'rua das acácias', numero: '12' })).toMatchObject({
      latitude: -15.8,
      longitude: -48.03,
      referencia: 'portão azul',
    })
    expect(pontoSalvoDoCliente(cliente, { ...endereco, numero: '99' })).toBeNull()
    expect(pontoSalvoDoCliente(null, endereco)).toBeNull()
  })

  it('o mesmo endereço atualiza o ponto em vez de repetir', () => {
    const cliente: Record<string, unknown> = {}
    guardarPontoNoCliente(cliente, { ...endereco, latitude: -15.8, longitude: -48.03 }, '2026-12-01T10:00:00.000Z')
    guardarPontoNoCliente(cliente, { ...endereco, latitude: -15.81, longitude: -48.04 }, '2026-12-21T10:00:00.000Z')
    expect(cliente.pontosEntrega).toHaveLength(1)
    expect(pontoSalvoDoCliente(cliente, endereco)).toMatchObject({ latitude: -15.81, longitude: -48.04, atualizadoEm: '2026-12-21T10:00:00.000Z' })
  })

  it('não grava sem ponto válido nem sem endereço', () => {
    const cliente: Record<string, unknown> = {}
    expect(guardarPontoNoCliente(cliente, { ...endereco, latitude: null, longitude: null }, 'x')).toBe(false)
    expect(guardarPontoNoCliente(cliente, { ...endereco, latitude: 200, longitude: 0 }, 'x')).toBe(false)
    expect(guardarPontoNoCliente(cliente, { cep: '', logradouro: '', latitude: -15, longitude: -48 }, 'x')).toBe(false)
    expect(guardarPontoNoCliente(cliente, null, 'x')).toBe(false)
    expect(cliente.pontosEntrega).toBeUndefined()
  })

  it('guarda no máximo o limite de endereços, saindo os mais antigos', () => {
    const cliente: Record<string, unknown> = {}
    for (let i = 0; i < MAXIMO_PONTOS_POR_CLIENTE + 5; i += 1) {
      guardarPontoNoCliente(cliente, { ...endereco, numero: String(i), latitude: -15, longitude: -48 }, `t${i}`)
    }
    expect(cliente.pontosEntrega).toHaveLength(MAXIMO_PONTOS_POR_CLIENTE)
    expect(pontoSalvoDoCliente(cliente, { ...endereco, numero: '0' })).toBeNull()
    expect(pontoSalvoDoCliente(cliente, { ...endereco, numero: String(MAXIMO_PONTOS_POR_CLIENTE + 4) })).not.toBeNull()
  })
})
