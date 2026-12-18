import { describe, expect, it } from 'vitest'
import { buscaEhNumero, buscarClientes, cidadeUf, destacarDigitos, destacarTrechos, documentoComRotulo } from '@/lib/busca-cliente'
import { filtrarCadastroPessoa } from '@/lib/normalizar-busca'

const clientes = [
  { id: 'a', codigo: 152, nome: 'Jose da Silva Junior', cpf: '12345678909', cidade: 'Uberlândia', estado: 'MG' },
  { id: 'b', codigo: 87, nome: 'José Junqueira Materiais Ltda', nomeFantasia: 'Casa Junqueira', cnpj: '12.345.678/0001-95' },
  { id: 'c', codigo: 2041, nome: 'Comercial Andrade e Filhos Ltda', nomeFantasia: 'Josias Jundiaí Acabamentos', cnpj: '98765432000110' },
  { id: 'd', codigo: 930, nome: 'Distribuidora Vale Verde Ltda', nomeFantasia: 'Vale Verde', cnpj: '45152880000127' },
  { id: 'e', codigo: 15, nome: 'Maria Jose Antunes', cpf: '98765432100' },
  { id: 'f', codigo: 3, nome: 'Loja 152 Utilidades', cnpj: '11222333000181' },
]
const ids = (busca: string) => buscarClientes(clientes, busca).map((r) => r.cliente.id)
const texto = (partes: { texto: string; destaque: boolean }[]) => partes.map((p) => (p.destaque ? `[${p.texto}]` : p.texto)).join('')

describe('busca de cliente', () => {
  it('"jos jun" acha quem tem os dois trechos no nome ou na fantasia, em qualquer ordem e sem acento', () => {
    // Os três começam com "jos" (o "c", pela fantasia): empate resolvido pela ordem alfabética da razão social.
    expect(ids('Jos Jun')).toEqual(['c', 'a', 'b'])
    expect(ids('jun jos').sort()).toEqual(['a', 'b', 'c'])
    expect(ids('JUNQUEIRA jose')).toEqual(['b'])
  })

  it('todos os trechos precisam aparecer: um só não basta', () => {
    expect(ids('jos xyz')).toEqual([])
    // "Maria Jose" tem "jos" mas não tem "jun".
    expect(ids('jos jun')).not.toContain('e')
  })

  it('ordem: razão social ou fantasia que começa com o trecho vem antes de quem só tem o trecho no meio', () => {
    expect(ids('jos')).toEqual(['c', 'a', 'b', 'e'])
    expect(ids('silva')).toEqual(['a'])
    expect(ids('vale')).toEqual(['d'])
  })

  it('número: código exato primeiro, depois nomes com o número e documentos que contêm os dígitos', () => {
    const r = buscarClientes(clientes, '152')
    expect(r.map((x) => [x.cliente.id, x.motivo])).toEqual([
      ['a', 'codigo'],
      ['f', 'nome'],
      ['d', 'documento'],
    ])
  })

  it('código é exato: "15" não traz o cliente 152 pelo código (só o "Loja 152", pelo nome)', () => {
    expect(buscarClientes(clientes, '15').map((x) => [x.cliente.id, x.motivo])).toEqual([
      ['e', 'codigo'],
      ['f', 'nome'],
    ])
    expect(ids('015')).toEqual(['e'])
    expect(ids('9999')).toEqual([])
  })

  it('CNPJ e CPF: com ou sem pontuação, a partir de 3 dígitos', () => {
    expect(ids('12.345.678/0001-95')).toEqual(['b'])
    expect(ids('12345678000195')).toEqual(['b'])
    expect(ids('123.456.789-09')).toEqual(['a'])
    expect(ids('880')).toEqual(['d'])
    // Dois dígitos não buscam documento (trariam quase todo mundo).
    expect(ids('88')).toEqual([])
  })

  it('sem nada digitado, lista todos em ordem alfabética', () => {
    expect(ids('  ')).toEqual(['c', 'd', 'a', 'b', 'f', 'e'])
  })

  it('cliente sem código não quebra a busca', () => {
    const lista = [{ id: 'x', nome: 'Sem Codigo Ltda', cnpj: '11222333000181' }, { id: 'y', codigo: null, nome: 'Outro' }]
    expect(buscarClientes(lista, '0').map((r) => r.cliente.id)).toEqual([])
    expect(buscarClientes(lista, 'sem cod').map((r) => r.cliente.id)).toEqual(['x'])
  })

  it('buscaEhNumero aceita a pontuação de documento e recusa letras', () => {
    expect(buscaEhNumero('152')).toBe(true)
    expect(buscaEhNumero(' 12.345.678/0001-95 ')).toBe(true)
    expect(buscaEhNumero('152a')).toBe(false)
    expect(buscaEhNumero('./-')).toBe(false)
    expect(buscaEhNumero('')).toBe(false)
  })
})

describe('destaque do que foi encontrado', () => {
  it('marca cada trecho no nome, mantendo acento e maiúsculas do cadastro', () => {
    expect(texto(destacarTrechos('Jose da Silva Junior', 'jos jun'))).toBe('[Jos]e da Silva [Jun]ior')
    expect(texto(destacarTrechos('José Junqueira', 'JOSE'))).toBe('[José] Junqueira')
    expect(texto(destacarTrechos('Vale Verde', 'jos'))).toBe('Vale Verde')
    expect(texto(destacarTrechos('Vale Verde', ''))).toBe('Vale Verde')
  })

  it('marca os dígitos no documento com máscara', () => {
    expect(texto(destacarDigitos('CNPJ 45.152.880/0001-27', '152'))).toBe('CNPJ 45.[152].880/0001-27')
    expect(texto(destacarDigitos('CNPJ 45.152.880/0001-27', '5215'))).toBe('CNPJ 45.152.880/0001-27')
    expect(texto(destacarDigitos('CNPJ 45.152.880/0001-27', '4515'))).toBe('CNPJ [45.15]2.880/0001-27')
    expect(texto(destacarDigitos('CPF 123.456.789-09', '12'))).toBe('CPF 123.456.789-09')
  })

  it('documento com rótulo e cidade/UF', () => {
    expect(documentoComRotulo(clientes[0])).toBe('CPF 123.456.789-09')
    expect(documentoComRotulo(clientes[2])).toBe('CNPJ 98.765.432/0001-10')
    expect(documentoComRotulo({ id: 'z', nome: 'Sem doc' })).toBe('')
    expect(cidadeUf(clientes[0])).toBe('Uberlândia/MG')
    expect(cidadeUf(clientes[1])).toBe('')
  })
})

describe('lista de clientes (filtro do cadastro)', () => {
  it('número sozinho acha o código exato, além de CPF/CNPJ', () => {
    expect(filtrarCadastroPessoa(clientes, '87').map((c) => c.id)).toEqual(['b'])
    expect(filtrarCadastroPessoa(clientes, '152').map((c) => c.id).sort()).toEqual(['a', 'd', 'f'])
  })
})
