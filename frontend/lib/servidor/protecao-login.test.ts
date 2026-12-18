import { beforeEach, describe, expect, it } from 'vitest'
import {
  JANELA_TENTATIVAS_MS,
  MAXIMO_POR_ENDERECO,
  MAXIMO_POR_PESSOA,
  ehSenhaDeExemplo,
  enderecoDaRequisicao,
  limparTentativasDeLogin,
  minutosDeEspera,
  registrarFalhaDeLogin,
  registrarLoginCerto,
} from './protecao-login'

beforeEach(() => limparTentativasDeLogin())

describe('limite de tentativas de login', () => {
  it('bloqueia depois de 5 erros da mesma pessoa e libera ao fim de 15 minutos', () => {
    const t0 = 1_000_000
    for (let i = 0; i < MAXIMO_POR_PESSOA - 1; i++) registrarFalhaDeLogin('admin', '1.1.1.1', t0)
    expect(minutosDeEspera('admin', '1.1.1.1', t0)).toBe(0)
    registrarFalhaDeLogin('admin', '1.1.1.1', t0)
    expect(minutosDeEspera('admin', '1.1.1.1', t0)).toBe(15)
    expect(minutosDeEspera('admin', '1.1.1.1', t0 + 14 * 60_000 + 1)).toBe(1)
    expect(minutosDeEspera('admin', '1.1.1.1', t0 + JANELA_TENTATIVAS_MS)).toBe(0)
  })

  it('CPF com ou sem pontuação é a mesma pessoa; maiúsculas não importam', () => {
    for (let i = 0; i < MAXIMO_POR_PESSOA; i++) registrarFalhaDeLogin('123.456.789-09', '1.1.1.1', 0)
    expect(minutosDeEspera('12345678909', '1.1.1.1', 0)).toBeGreaterThan(0)
    for (let i = 0; i < MAXIMO_POR_PESSOA; i++) registrarFalhaDeLogin('Admin', '1.1.1.1', 0)
    expect(minutosDeEspera('admin', '1.1.1.1', 0)).toBeGreaterThan(0)
  })

  it('erros vindos de outro endereço não travam a pessoa em outro lugar', () => {
    for (let i = 0; i < MAXIMO_POR_PESSOA; i++) registrarFalhaDeLogin('admin', '9.9.9.9', 0)
    expect(minutosDeEspera('admin', '9.9.9.9', 0)).toBeGreaterThan(0)
    expect(minutosDeEspera('admin', '1.1.1.1', 0)).toBe(0)
  })

  it('login certo zera os erros da pessoa', () => {
    for (let i = 0; i < MAXIMO_POR_PESSOA - 1; i++) registrarFalhaDeLogin('admin', '1.1.1.1', 0)
    registrarLoginCerto('admin', '1.1.1.1')
    registrarFalhaDeLogin('admin', '1.1.1.1', 0)
    expect(minutosDeEspera('admin', '1.1.1.1', 0)).toBe(0)
  })

  it('um endereço testando muitas pessoas também é bloqueado', () => {
    for (let i = 0; i < MAXIMO_POR_ENDERECO; i++) registrarFalhaDeLogin(`pessoa${i}@teste.local`, '9.9.9.9', 0)
    expect(minutosDeEspera('outra@teste.local', '9.9.9.9', 0)).toBeGreaterThan(0)
    expect(minutosDeEspera('outra@teste.local', '1.1.1.1', 0)).toBe(0)
  })
})

describe('enderecoDaRequisicao', () => {
  const cabecalhos = (valores: Record<string, string>) => ({ get: (nome: string) => valores[nome] ?? null })

  it('usa o primeiro endereço informado pelo proxy', () => {
    expect(enderecoDaRequisicao(cabecalhos({ 'x-forwarded-for': '200.1.2.3, 10.0.0.1' }))).toBe('200.1.2.3')
    expect(enderecoDaRequisicao(cabecalhos({ 'x-real-ip': '200.1.2.4' }))).toBe('200.1.2.4')
  })

  it('sem proxy é "local"', () => {
    expect(enderecoDaRequisicao(cabecalhos({}))).toBe('local')
  })
})

describe('ehSenhaDeExemplo', () => {
  it('reconhece a senha do administrador inicial e não confunde com outras', () => {
    expect(ehSenhaDeExemplo('admin123')).toBe(true)
    expect(ehSenhaDeExemplo('Admin123')).toBe(false)
    expect(ehSenhaDeExemplo('uma senha forte de verdade')).toBe(false)
  })
})
