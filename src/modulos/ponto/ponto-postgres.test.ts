import { randomUUID } from 'node:crypto'
import { expect, it } from 'vitest'

const executar = process.env.ERP_RUN_POSTGRES_TESTS === '1' && process.env.DB_NAME === 'erp_main2_test'

it.skipIf(!executar)('grava um original por operação e faz ajustes sem reescrever o ponto', async () => {
  await import('../../../scripts/carregar-url-do-banco.js')
  const { clientePrisma: db } = await import('../../compartilhado/banco-dados/cliente-prisma.js')
  const { registrarAjustePonto, registrarMarcacaoPonto } = await import('./ponto.js')
  const desfazerFixture = new Error('Encerrar teste sem manter registros de ponto fictícios')
  try {
    await expect(db.$transaction(async (tx) => {
      const nome = 'Empresa de ponto teste'
      const company = await tx.company.create({ data: { name: nome, cnpj: randomUUID() } })
      const outra = await tx.company.create({ data: { name: 'Empresa sem vínculo', cnpj: randomUUID() } })
      const companyId = company.id
      const cargo = await tx.cargo.create({ data: { companyId, nome: 'Logística' } })
      const cpf = '52998224725'
      const pessoa = await tx.pessoa.create({ data: { companyId, cpf, nome: 'Colaborador teste', tipo: 'PF' } })
      const funcionario = await tx.funcionario.create({
        data: { companyId, pessoaId: pessoa.id, cargoId: cargo.id, dataAdmissao: '2025-01-01' },
      })
      const usuario = await tx.user.create({ data: {
        name: pessoa.nome, email: randomUUID() + '@erp.invalid', password: randomUUID(),
        companies: { create: [{ companyId }, { companyId: outra.id }] },
      } })
      await tx.funcionarioAcesso.create({ data: { companyId, funcionarioId: funcionario.id, userId: usuario.id } })
      const identidade = { companyId, usuarioId: usuario.id }
      const operacaoId = randomUUID()
      const original = await registrarMarcacaoPonto(tx, identidade, operacaoId)
      const reenvio = await registrarMarcacaoPonto(tx, identidade, operacaoId)
      const seguinte = await registrarMarcacaoPonto(tx, identidade, randomUUID())
      expect(reenvio).toEqual(original)
      expect(original).toMatchObject({ numero: 1, empregado: pessoa.nome, documentoEmpregado: cpf, empregador: nome })
      expect(seguinte).toMatchObject({ numero: 2, resumoAnterior: original.resumo })
      const [linha] = await tx.pontoMarcacao.findMany({ where: { companyId }, orderBy: { numero: 'asc' } })
      const acao = { tipo: 'desconsiderada' as const, marcacaoId: linha.id, motivo: 'Inclusão repetida', operacaoId: randomUUID() }
      const ajuste = await registrarAjustePonto(tx, identidade, funcionario.id, acao)
      expect(await registrarAjustePonto(tx, identidade, funcionario.id, acao)).toEqual(ajuste)
      await expect(registrarAjustePonto(tx, identidade, funcionario.id, { ...acao, motivo: 'Outra revisão' })).rejects.toMatchObject({ codigoHttp: 409 })
      await expect(registrarAjustePonto(tx, { ...identidade, companyId: outra.id }, funcionario.id, acao)).rejects.toMatchObject({ codigoHttp: 404 })
      await expect(registrarMarcacaoPonto(tx, { ...identidade, companyId: outra.id }, randomUUID())).rejects.toMatchObject({ codigoHttp: 403 })
      expect(await tx.pontoAjuste.count({ where: { companyId } })).toBe(1)
      expect(await tx.pontoMarcacao.count({ where: { companyId } })).toBe(2)
      await tx.$executeRawUnsafe('SAVEPOINT validar_original')
      await expect(tx.pontoMarcacao.update({ where: { id: linha.id }, data: { hora: '10:00' } })).rejects.toThrow('REGISTRO_PONTO_IMUTAVEL')
      await tx.$executeRawUnsafe('ROLLBACK TO SAVEPOINT validar_original')
      await tx.$executeRawUnsafe('SAVEPOINT validar_ajuste')
      await expect(tx.pontoAjuste.delete({ where: { id: ajuste.id } })).rejects.toThrow('REGISTRO_PONTO_IMUTAVEL')
      await tx.$executeRawUnsafe('ROLLBACK TO SAVEPOINT validar_ajuste')
      expect((await tx.pontoMarcacao.findUniqueOrThrow({ where: { id: linha.id } })).hora).toBe(original.hora)
      throw desfazerFixture
    }, { timeout: 15000 })).rejects.toBe(desfazerFixture)
  } finally {
    await db.$disconnect()
  }
}, 30000)
