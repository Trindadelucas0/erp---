import { randomUUID } from 'node:crypto'
import { describe, expect, it } from 'vitest'

const urlDeTeste = process.env.ERP_TEST_DATABASE_URL

describe('clientes no PostgreSQL isolado', () => {
  it.skipIf(!urlDeTeste)('grava e lê cliente sem e-mail', async () => {
    const url = new URL(urlDeTeste!)
    expect(url.pathname).toBe('/erp_main2_test')
    process.env.DATABASE_URL = urlDeTeste

    const { clientePrisma } = await import('../../compartilhado/banco-dados/cliente-prisma.js')
    const { repositorioDeClientes } = await import('./repositorio-clientes.js')
    const { esquemaDeCriacaoDeCliente } = await import('./esquema-clientes.js')
    const company = await clientePrisma.company.create({
      data: { name: 'Teste integração Clientes', cnpj: `teste-${randomUUID()}` },
    })
    let pessoaId: string | undefined

    try {
      const dados = esquemaDeCriacaoDeCliente.parse({
        tipo: 'PF', nome: 'Cliente teste sem e-mail', cpf: '52998224725', telefone: '(11) 99999-9999',
      })
      const criado = await repositorioDeClientes.criar(dados, company.id)
      pessoaId = criado.id
      expect(criado.email).toBeNull()
      expect(criado.telefone).toBe('11999999999')

      const lido = await repositorioDeClientes.buscarPorId(criado.id)
      expect(lido?.email).toBeNull()
      expect(lido?.contatos).toEqual(expect.arrayContaining([
        expect.objectContaining({ tipo: 'telefone', valor: '11999999999' }),
      ]))
      expect(lido?.contatos.some((contato) => contato.tipo === 'email')).toBe(false)
    } finally {
      if (pessoaId) await clientePrisma.pessoa.delete({ where: { id: pessoaId } })
      await clientePrisma.company.delete({ where: { id: company.id } })
      await clientePrisma.$disconnect()
    }
  })
})
