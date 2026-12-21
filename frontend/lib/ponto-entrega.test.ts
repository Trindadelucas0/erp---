import { describe, expect, it } from 'vitest'
import {
  MAXIMO_ENDERECOS_POR_CLIENTE,
  chaveDoEndereco,
  espelharEnderecoPrincipal,
  guardarEnderecoDeEntregaNoCliente,
  pontoDoEnderecoDoCadastro,
  pontoSalvoDoCliente,
} from './ponto-entrega'

const endereco = { cep: '72005-100', logradouro: 'Rua das Acácias', numero: '12', bairro: 'Centro', cidade: 'Brasília', uf: 'DF' }
const comPonto = { ...endereco, latitude: -15.8, longitude: -48.03, referencia: ' portão azul ' }
const AGORA = '2026-12-21T10:00:00.000Z'

describe('chave do endereço', () => {
  it('ignora acento, caixa, pontuação e máscara do CEP', () => {
    expect(chaveDoEndereco(endereco)).toBe('72005100|rua das acacias|12')
    expect(chaveDoEndereco({ cep: '72005100', logradouro: ' RUA DAS ACACIAS. ', numero: '12' })).toBe(chaveDoEndereco(endereco))
    expect(chaveDoEndereco({ ...endereco, numero: '14' })).not.toBe(chaveDoEndereco(endereco))
  })

  it('sem logradouro não há endereço; sem CEP, a cidade entra na chave', () => {
    expect(chaveDoEndereco({ cep: '72005-100', logradouro: '' })).toBe('')
    expect(chaveDoEndereco({ logradouro: 'Rua A', numero: '1' })).toBe('')
    expect(chaveDoEndereco({ logradouro: 'Rua A', numero: '1', cidade: 'Goiânia' })).toBe('goiania|rua a|1')
    expect(chaveDoEndereco(null)).toBe('')
  })
})

describe('pedido pago: endereço de entrega no cadastro do cliente', () => {
  it('endereço que já está na lista recebe o ponto, dentro do próprio endereço', () => {
    const cliente: Record<string, unknown> = {
      enderecos: [
        { tipo: 'principal', cep: '70040010', logradouro: 'SBN QUADRA 1', numero: '10', cidade: 'BRASÍLIA' },
        { tipo: 'entrega', apelido: 'OBRA', cep: '72005100', logradouro: 'RUA DAS ACACIAS', numero: '12', cidade: 'BRASÍLIA' },
      ],
    }
    expect(guardarEnderecoDeEntregaNoCliente(cliente, comPonto, AGORA, { criarNovo: true })).toBe('ponto')
    const lista = cliente.enderecos as Record<string, unknown>[]
    expect(lista).toHaveLength(2)
    expect(lista[0].ponto).toBeUndefined()
    expect(lista[1].ponto).toMatchObject({ latitude: -15.8, longitude: -48.03, referencia: 'portão azul', atualizadoEm: AGORA })
    expect(pontoSalvoDoCliente(cliente, endereco)).toMatchObject({ latitude: -15.8, longitude: -48.03 })
    // O outro endereço do mesmo cliente não herda o ponto.
    expect(pontoSalvoDoCliente(cliente, lista[0])).toBeNull()
  })

  it('cadastro com um endereço só: ele vira o principal da lista e guarda o ponto', () => {
    const cliente: Record<string, unknown> = { cep: '72005100', logradouro: 'RUA DAS ACACIAS', numero: '12', bairro: 'CENTRO', cidade: 'BRASÍLIA', estado: 'DF' }
    expect(guardarEnderecoDeEntregaNoCliente(cliente, comPonto, AGORA, { criarNovo: true })).toBe('ponto')
    expect(cliente.enderecos).toHaveLength(1)
    expect((cliente.enderecos as Record<string, unknown>[])[0]).toMatchObject({ tipo: 'principal', logradouro: 'RUA DAS ACACIAS', estado: 'DF' })
    expect(pontoSalvoDoCliente(cliente, endereco)).not.toBeNull()
  })

  it('endereço novo entra como endereço de entrega, mantendo o principal', () => {
    const cliente: Record<string, unknown> = { cep: '70040010', logradouro: 'SBN QUADRA 1', numero: '10', cidade: 'BRASÍLIA', estado: 'DF' }
    expect(guardarEnderecoDeEntregaNoCliente(cliente, comPonto, AGORA, { criarNovo: true })).toBe('novo')
    const lista = cliente.enderecos as Record<string, unknown>[]
    expect(lista.map((e) => e.tipo)).toEqual(['principal', 'entrega'])
    expect(lista[1]).toMatchObject({ apelido: 'CENTRO', cep: '72005100', logradouro: 'RUA DAS ACÁCIAS', numero: '12', cidade: 'BRASÍLIA', estado: 'DF' })
    expect(pontoDoEnderecoDoCadastro(lista[1])).toMatchObject({ latitude: -15.8 })
    // Pagar outro pedido no mesmo endereço não repete o endereço.
    expect(guardarEnderecoDeEntregaNoCliente(cliente, { ...comPonto, latitude: -15.81 }, AGORA, { criarNovo: true })).toBe('ponto')
    expect(cliente.enderecos).toHaveLength(2)
    expect(pontoSalvoDoCliente(cliente, endereco)).toMatchObject({ latitude: -15.81 })
  })

  it('endereço novo sem ponto marcado também entra; sem `criarNovo` não entra', () => {
    const cliente: Record<string, unknown> = {}
    expect(guardarEnderecoDeEntregaNoCliente(cliente, endereco, AGORA, { criarNovo: false })).toBeNull()
    expect(cliente.enderecos).toBeUndefined()
    expect(guardarEnderecoDeEntregaNoCliente(cliente, endereco, AGORA, { criarNovo: true })).toBe('novo')
    expect((cliente.enderecos as Record<string, unknown>[])[0].ponto).toBeUndefined()
    expect(pontoSalvoDoCliente(cliente, endereco)).toBeNull()
  })

  it('não grava sem endereço reconhecível, com ponto inválido num endereço que já existe, nem com o cadastro cheio', () => {
    expect(guardarEnderecoDeEntregaNoCliente({}, { cep: '', logradouro: '', latitude: -15, longitude: -48 }, AGORA, { criarNovo: true })).toBeNull()
    expect(guardarEnderecoDeEntregaNoCliente({}, null, AGORA, { criarNovo: true })).toBeNull()
    const existente: Record<string, unknown> = { enderecos: [{ tipo: 'principal', ...endereco }] }
    expect(guardarEnderecoDeEntregaNoCliente(existente, { ...endereco, latitude: 200, longitude: 0 }, AGORA, { criarNovo: true })).toBeNull()
    const cheio: Record<string, unknown> = {
      enderecos: Array.from({ length: MAXIMO_ENDERECOS_POR_CLIENTE }, (_, i) => ({ tipo: 'entrega', cep: '70000000', logradouro: 'RUA X', numero: String(i) })),
    }
    expect(guardarEnderecoDeEntregaNoCliente(cheio, comPonto, AGORA, { criarNovo: true })).toBeNull()
    expect(cheio.enderecos).toHaveLength(MAXIMO_ENDERECOS_POR_CLIENTE)
  })

  it('endereço editado no cadastro: o ponto antigo deixa de valer', () => {
    const cliente: Record<string, unknown> = { enderecos: [{ tipo: 'principal', ...endereco }] }
    guardarEnderecoDeEntregaNoCliente(cliente, comPonto, AGORA, { criarNovo: true })
    const principal = (cliente.enderecos as Record<string, unknown>[])[0]
    principal.numero = '500'
    expect(pontoDoEnderecoDoCadastro(principal)).toBeNull()
    expect(pontoSalvoDoCliente(cliente, { ...endereco, numero: '500' })).toBeNull()
  })

  it('ainda acha o ponto gravado no formato antigo (lista à parte no cliente)', () => {
    const cliente = { pontosEntrega: [{ chave: chaveDoEndereco(endereco), latitude: -15.7, longitude: -48, atualizadoEm: 'x' }] }
    expect(pontoSalvoDoCliente(cliente, endereco)).toMatchObject({ latitude: -15.7 })
    expect(pontoSalvoDoCliente(null, endereco)).toBeNull()
  })
})

describe('campos simples acompanham o endereço principal', () => {
  it('copia o principal da lista para os campos do cliente', () => {
    const corpo: Record<string, unknown> = {
      logradouro: 'ANTIGO',
      enderecos: [
        { tipo: 'entrega', logradouro: 'RUA B', cep: '72000000' },
        { tipo: 'principal', cep: '70040010', logradouro: 'SBN QUADRA 1', numero: '10', bairro: 'ASA NORTE', cidade: 'BRASÍLIA', estado: 'DF', codigoIbge: '5300108' },
      ],
    }
    espelharEnderecoPrincipal(corpo)
    expect(corpo).toMatchObject({ cep: '70040010', logradouro: 'SBN QUADRA 1', numero: '10', cidade: 'BRASÍLIA', estado: 'DF', codigoIbge: '5300108', complemento: '' })
  })

  it('sem lista ou sem principal não mexe', () => {
    const corpo: Record<string, unknown> = { logradouro: 'RUA A', enderecos: [] }
    espelharEnderecoPrincipal(corpo)
    expect(corpo.logradouro).toBe('RUA A')
    const semLista: Record<string, unknown> = { logradouro: 'RUA A' }
    espelharEnderecoPrincipal(semLista)
    expect(semLista.logradouro).toBe('RUA A')
  })
})
