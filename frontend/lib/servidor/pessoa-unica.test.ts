import { describe, expect, it } from 'vitest'
import type { Banco, Registro } from './banco-json'
import { gravarPessoaDoRegistro, mensagemDeRepetido, migrarParaPessoaUnica, papeisDaPessoa, removerPessoaSemPapel, repetidoNoMesmoPapel } from './pessoa-unica'

const CNPJ = '11222333000181'
const CPF = '52998224725'
const lista = (banco: Banco, nome: string) => (banco as unknown as Record<string, Registro[]>)[nome]
const pessoas = (banco: Banco) => (banco as unknown as { pessoas: Record<string, Record<string, unknown>> }).pessoas

describe('Cadastro único da pessoa (por CPF/CNPJ)', () => {
  it('alterar o cliente altera o fornecedor e a transportadora do mesmo CNPJ', () => {
    const banco = {
      clientes: [{ id: 'c1', cnpj: '11.222.333/0001-81', nome: 'Empresa', telefone: '111', tipoCliente: 'revenda' }],
      fornecedores: [{ id: 'f1', cnpj: CNPJ, nome: 'Empresa', telefone: '111', tipoRevenda: true }],
      transportadoras: [{ id: 't1', cnpj: CNPJ, nome: 'Empresa', antt: '9' }],
      funcionarios: [],
    } as unknown as Banco
    const cliente = lista(banco, 'clientes')[0]
    const corpo = { telefone: '999', cidade: 'Brasília', tipoCliente: 'consumo' }
    Object.assign(cliente, corpo)
    gravarPessoaDoRegistro(banco, 'clientes', cliente, corpo)
    expect(lista(banco, 'fornecedores')[0]).toMatchObject({ telefone: '999', cidade: 'Brasília', tipoRevenda: true })
    expect(lista(banco, 'transportadoras')[0]).toMatchObject({ telefone: '999', cidade: 'Brasília', antt: '9' })
    // O que é só do papel não passa para os outros.
    expect('tipoCliente' in lista(banco, 'fornecedores')[0]).toBe(false)
    expect(pessoas(banco)[CNPJ]).toMatchObject({ documento: CNPJ, nome: 'Empresa', telefone: '999', cidade: 'Brasília' })
  })

  it('cadastro novo de quem já existe recebe os dados que a tela não enviou', () => {
    const banco = {
      clientes: [{ id: 'c1', cpf: CPF, nome: 'Maria', email: 'maria@exemplo.com', cep: '70000-000', updatedAt: '2026-01-01' }],
      fornecedores: [],
      transportadoras: [],
      funcionarios: [],
    } as unknown as Banco
    const corpo = { cpf: CPF, nome: 'Maria da Silva', tipoConsumo: true }
    const novo: Registro = { id: 'f1', ...corpo }
    lista(banco, 'fornecedores').push(novo)
    gravarPessoaDoRegistro(banco, 'fornecedores', novo, corpo)
    expect(novo).toMatchObject({ email: 'maria@exemplo.com', cep: '70000-000', nome: 'Maria da Silva' })
    // O nome novo vale também para o cliente.
    expect(lista(banco, 'clientes')[0].nome).toBe('Maria da Silva')
    expect(papeisDaPessoa(banco, CPF)).toEqual(['cliente', 'fornecedor'])
  })

  it('funcionário só compartilha nome e e-mail (o "tipo" dele é o tipo de contrato)', () => {
    const banco = {
      clientes: [],
      fornecedores: [{ id: 'f1', cpf: CPF, nome: 'Maria', tipo: 'PF', telefone: '111', email: 'a@exemplo.com' }],
      transportadoras: [],
      funcionarios: [{ id: 'x1', cpf: '529.982.247-25', nome: 'Maria', tipo: 'clt', email: 'a@exemplo.com' }],
    } as unknown as Banco
    const fornecedor = lista(banco, 'fornecedores')[0]
    const corpo = { nome: 'Maria Souza', tipo: 'PF', telefone: '222', email: 'b@exemplo.com' }
    Object.assign(fornecedor, corpo)
    gravarPessoaDoRegistro(banco, 'fornecedores', fornecedor, corpo)
    const funcionario = lista(banco, 'funcionarios')[0]
    expect(funcionario).toMatchObject({ nome: 'Maria Souza', email: 'b@exemplo.com', tipo: 'clt' })
    expect('telefone' in funcionario).toBe(false)
    // E o contrário: o nome alterado no funcionário vale para o fornecedor, sem tocar no tipo PF.
    const doFuncionario = { nome: 'Maria S. Lima', tipo: 'pj' }
    Object.assign(funcionario, doFuncionario)
    gravarPessoaDoRegistro(banco, 'funcionarios', funcionario, doFuncionario)
    expect(fornecedor).toMatchObject({ nome: 'Maria S. Lima', tipo: 'PF', telefone: '222' })
  })

  it('o mesmo CPF/CNPJ não entra duas vezes no mesmo papel; em outro papel, sim', () => {
    const banco = {
      clientes: [{ id: 'c1', cnpj: CNPJ, nome: 'Empresa' }],
      fornecedores: [],
      transportadoras: [],
      funcionarios: [{ id: 'x1', cpf: CPF, nome: 'Maria' }],
    } as unknown as Banco
    const repetido = repetidoNoMesmoPapel(banco, 'clientes', CNPJ)
    expect(repetido?.id).toBe('c1')
    expect(mensagemDeRepetido('clientes', CNPJ, repetido!)).toMatch(/CNPJ já cadastrado como cliente: Empresa/)
    // Editar o próprio cadastro não é repetição.
    expect(repetidoNoMesmoPapel(banco, 'clientes', CNPJ, 'c1')).toBeNull()
    expect(repetidoNoMesmoPapel(banco, 'fornecedores', CNPJ)).toBeNull()
    // Funcionário: a recontratação cria outro cadastro com o mesmo CPF (regra própria).
    expect(repetidoNoMesmoPapel(banco, 'funcionarios', CPF)).toBeNull()
    // Sem documento não há como comparar.
    expect(repetidoNoMesmoPapel(banco, 'clientes', '')).toBeNull()
  })

  it('migração: monta a pessoa com o preenchido mais recente e iguala os papéis', () => {
    const banco = {
      clientes: [{ id: 'c1', cnpj: CNPJ, nome: 'Empresa Antiga', telefone: '111', email: '', updatedAt: '2026-01-01T00:00:00Z' }],
      fornecedores: [{ id: 'f1', cnpj: CNPJ, nome: 'Empresa Nova', email: 'novo@exemplo.com', updatedAt: '2026-06-01T00:00:00Z' }],
      transportadoras: [{ id: 't1', nome: 'Sem documento' }],
      funcionarios: [{ id: 'x1', cpf: CPF, nome: 'Maria', email: 'maria@exemplo.com', tipo: 'clt' }],
    } as unknown as Banco
    // Só o cliente e o fornecedor do mesmo CNPJ precisam ser igualados.
    expect(migrarParaPessoaUnica(banco)).toBe(2)
    expect(lista(banco, 'clientes')[0]).toMatchObject({ nome: 'Empresa Nova', telefone: '111', email: 'novo@exemplo.com' })
    expect(lista(banco, 'fornecedores')[0]).toMatchObject({ nome: 'Empresa Nova', telefone: '111', email: 'novo@exemplo.com' })
    expect(Object.keys(pessoas(banco)).sort()).toEqual([CNPJ, CPF].sort())
    expect(lista(banco, 'funcionarios')[0]).toEqual({ id: 'x1', cpf: CPF, nome: 'Maria', email: 'maria@exemplo.com', tipo: 'clt' })
    // Rodar de novo não muda nada.
    expect(migrarParaPessoaUnica(banco)).toBe(0)
  })

  it('a pessoa sai do cadastro único quando o último papel é excluído', () => {
    const banco = { clientes: [{ id: 'c1', cnpj: CNPJ, nome: 'Empresa' }], fornecedores: [{ id: 'f1', cnpj: CNPJ, nome: 'Empresa' }], transportadoras: [], funcionarios: [] } as unknown as Banco
    migrarParaPessoaUnica(banco)
    lista(banco, 'clientes').pop()
    removerPessoaSemPapel(banco, CNPJ)
    expect(pessoas(banco)[CNPJ]).toBeDefined()
    lista(banco, 'fornecedores').pop()
    removerPessoaSemPapel(banco, CNPJ)
    expect(pessoas(banco)[CNPJ]).toBeUndefined()
  })
})
