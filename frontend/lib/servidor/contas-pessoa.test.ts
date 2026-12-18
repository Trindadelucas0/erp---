import { describe, expect, it } from 'vitest'
import { comContas, contasDaPessoa, documentoDaPessoa, gravarContasDaPessoa, migrarContasParaPessoa } from './contas-pessoa'
import type { Banco, Registro } from './banco-json'

describe('Contas bancárias da pessoa (uma vez por CPF/CNPJ)', () => {
  it('funcionário e fornecedor com o mesmo CPF veem as mesmas contas', () => {
    const banco = {
      funcionarios: [{ id: 'f1', cpf: '529.982.247-25', nome: 'Maria' }],
      fornecedores: [{ id: 'x1', cpf: '52998224725', nome: 'Maria' }],
    } as unknown as Banco
    gravarContasDaPessoa(banco, documentoDaPessoa({ cpf: '529.982.247-25' }), [{ banco: '001', agencia: '1', conta: '2', digitoConta: '3', pix: 'p' }])
    const doFuncionario = comContas(banco, (banco.funcionarios as Registro[])[0]).dadosBancarios
    const doFornecedor = comContas(banco, (banco.fornecedores as Registro[])[0]).dadosBancarios
    expect(doFuncionario).toEqual(doFornecedor)
    expect(doFuncionario[0]).toMatchObject({ banco: '001', pix: 'p', principal: true })
    // Nada é copiado para dentro dos cadastros.
    expect('dadosBancarios' in (banco.funcionarios as Record<string, unknown>[])[0]).toBe(false)
  })

  it('descarta contas vazias e deixa uma só principal', () => {
    const banco = {} as Banco
    gravarContasDaPessoa(banco, '123', [{ banco: '' }, { banco: '237', principal: true }, { pix: 'x', principal: true }])
    const contas = contasDaPessoa(banco, '123')
    expect(contas).toHaveLength(2)
    expect(contas.filter((c) => c.principal)).toHaveLength(1)
    expect(contas[0]).toMatchObject({ banco: '237', principal: true })
  })

  it('migra as contas gravadas dentro de fornecedor e transportadora', () => {
    const banco = {
      fornecedores: [{ id: 'a', cnpj: '11.222.333/0001-81', dadosBancarios: [{ banco: '341', conta: '9' }] }],
      transportadoras: [{ id: 'b', cnpj: '11222333000181', dadosBancarios: [] }],
    } as unknown as Banco
    expect(migrarContasParaPessoa(banco)).toBe(true)
    expect(contasDaPessoa(banco, '11222333000181')).toHaveLength(1)
    expect('dadosBancarios' in (banco.fornecedores as Record<string, unknown>[])[0]).toBe(false)
    expect('dadosBancarios' in (banco.transportadoras as Record<string, unknown>[])[0]).toBe(false)
  })
})
