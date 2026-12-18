import type { Prisma } from '@prisma/client'
import { ErroDaAplicacao } from '../../compartilhado/erros/ErroDaAplicacao.js'

const incluir = { pessoa: { select: { cpf: true, nome: true } }, cargo: { select: { nome: true } }, jornada: { select: { nome: true } } } as const

export async function criarFuncionarioNoBanco(
  tx: Prisma.TransactionClient,
  dados: Omit<Prisma.FuncionarioUncheckedCreateInput, 'pessoaId'> & { cpf: string; nome: string },
) {
  const { cpf, nome, ...funcionario } = dados
  const { companyId } = funcionario
  let pessoa = await tx.pessoa.findFirst({ where: { companyId, cpf, tipo: 'PF' }, select: { id: true } })
  if (!pessoa) pessoa = await tx.pessoa.create({ data: { companyId, tipo: 'PF', cpf, nome }, select: { id: true } })
  const existente = await tx.funcionario.findUnique({ where: { pessoaId: pessoa.id }, select: { id: true } })
  if (existente) throw new ErroDaAplicacao('CPF já cadastrado como funcionário nesta empresa', 409)
  return tx.funcionario.create({ data: { ...funcionario, pessoaId: pessoa.id }, include: incluir })
}
