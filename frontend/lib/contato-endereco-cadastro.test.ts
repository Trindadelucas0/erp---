import { describe, expect, it } from 'vitest'
import type { ContatoForm } from '@/components/clientes/lista-contatos'
import type { EnderecoForm } from '@/components/clientes/lista-enderecos'
import {
  camposSimplesDosContatos,
  camposSimplesDosContatosComCelular,
  camposSimplesDosEnderecos,
  campoOpcional,
  contatoSimplesDaLista,
  corpoContatoEndereco,
} from './contato-endereco-cadastro'

const contato = (tipo: 'email' | 'telefone', valor: string, extra: Partial<ContatoForm> = {}): ContatoForm => ({ tipo, valor, descricao: '', whatsapp: false, principal: false, ...extra })
const endereco = (extra: Partial<EnderecoForm> = {}): EnderecoForm => ({
  tipo: 'principal', apelido: '', cep: '30110-000', logradouro: 'RUA A', numero: '1', complemento: '', bairro: 'CENTRO', cidade: 'BH', estado: 'MG', codigoIbge: '', ...extra,
})
const form = {
  email: '', telefone: '', celularWhatsapp: false, cep: '', logradouro: '', numero: '', complemento: '', bairro: '', cidade: '', estado: '', codigoIbge: '',
  contatos: [] as ContatoForm[], enderecos: [] as EnderecoForm[],
}

describe('lista de contatos e campos simples', () => {
  it('os campos simples seguem o principal, e o WhatsApp vai para o celular', () => {
    const lista = [contato('email', 'a@exemplo.com'), contato('email', 'b@exemplo.com', { principal: true }), contato('telefone', '3133330000', { principal: true }), contato('telefone', '31988887777', { whatsapp: true })]
    expect(contatoSimplesDaLista(lista)).toEqual({ email: 'b@exemplo.com', telefone: '3133330000', celular: '31988887777', celularWhatsapp: true })
    expect(contatoSimplesDaLista([])).toEqual({ email: null, telefone: null, celular: null, celularWhatsapp: false })
  })

  it('"Modo simples" traz o que estava na lista, não o valor antigo do formulário', () => {
    const lista = [contato('email', 'novo@exemplo.com', { principal: true }), contato('telefone', '31988887777', { principal: true, whatsapp: true })]
    expect(camposSimplesDosContatos(lista)).toEqual({ email: 'novo@exemplo.com', telefone: '31988887777', celularWhatsapp: true, contatos: [] })
    expect(camposSimplesDosContatosComCelular(lista)).toMatchObject({ telefone: '31988887777', celular: '', celularWhatsapp: true })
    expect(camposSimplesDosEnderecos([endereco({ tipo: 'entrega', logradouro: 'RUA B' }), endereco()])).toMatchObject({ logradouro: 'RUA A', enderecos: [] })
  })
})

describe('corpo da gravação', () => {
  it('campo vazio vai como null na edição e fica de fora no cadastro novo', () => {
    expect(campoOpcional('', true)).toBeNull()
    expect(campoOpcional('', false)).toBeUndefined()
    expect(campoOpcional('x', true)).toBe('x')
    expect(corpoContatoEndereco(form, form, true)).toMatchObject({ email: null, telefone: null, complemento: null })
  })

  it('só apaga a lista quem a tinha aberta', () => {
    expect(corpoContatoEndereco(form, form, true)).not.toHaveProperty('contatos')
    const inicial = { contatos: [contato('email', 'a@exemplo.com')], enderecos: [endereco()] }
    expect(corpoContatoEndereco(form, inicial, true)).toMatchObject({ contatos: [], enderecos: [] })
  })

  it('com lista de endereços, os campos simples antigos não vão junto', () => {
    const corpo = corpoContatoEndereco({ ...form, logradouro: 'RUA VELHA', enderecos: [endereco()] }, form, true)
    expect(corpo).not.toHaveProperty('logradouro')
    expect(corpo).toMatchObject({ enderecos: [{ cep: '30110000', logradouro: 'RUA A' }] })
  })
})