import { Prisma } from '@prisma/client'
import { z } from 'zod'
import { clientePrisma } from '../../compartilhado/banco-dados/cliente-prisma.js'
import { ErroDaAplicacao } from '../../compartilhado/erros/ErroDaAplicacao.js'

const entrada = z.object({ produtoId: z.string().uuid() }).strict()

export async function gerarGuardaDoSaldo(companyId: string, corpo: unknown) {
  const dados = entrada.safeParse(corpo)
  if (!dados.success) throw new ErroDaAplicacao('Produto inválido para guarda.', 400)
  return clientePrisma.$transaction(async (tx) => {
    const [saldo] = await tx.$queryRaw<{ qtdFisica: Prisma.Decimal }[]>`
      SELECT s."qtdFisica" FROM "EstoqueSaldo" s
      JOIN "Produto" p ON p.id = s."produtoId" AND p."companyId" = s."companyId"
      WHERE s."companyId" = ${companyId} AND s."produtoId" = ${dados.data.produtoId}
        AND p.ativo AND p."controlaEstoque"
      FOR NO KEY UPDATE OF s
    `
    if (!saldo) throw new ErroDaAplicacao('Produto sem estoque físico nesta empresa.', 404)
    const existentes = await tx.requisicaoWms.findMany({ where: {
      companyId, produtoId: dados.data.produtoId, tipoOperacao: 'armazenagem',
      observacao: 'Guarda do saldo sem endereço', status: { notIn: ['concluida', 'cancelada'] },
    }, select: { numero: true, quantidade: true, destinoEndereco: { select: { codigoCompleto: true } } } })
    if (existentes.length) return { requisicoes: existentes.map((r) => ({ numero: r.numero,
      quantidade: r.quantidade?.toNumber() ?? null, destinoCodigo: r.destinoEndereco?.codigoCompleto ?? null })) }
    const totalEndereco = await tx.estoquePosicao.aggregate({ where: { companyId, produtoId: dados.data.produtoId }, _sum: { quantidade: true } })
    const semEndereco = saldo.qtdFisica.minus(totalEndereco._sum.quantidade ?? new Prisma.Decimal(0))
    if (semEndereco.lte(0)) throw new ErroDaAplicacao('Não há saldo sem endereço para guardar.', 409)
    const produto = await tx.produto.findFirst({ where: { id: dados.data.produtoId, companyId, ativo: true },
      select: { enderecosEstoque: { orderBy: { ordem: 'asc' }, select: { endereco: true } } } })
    const codigos = produto?.enderecosEstoque.map((e) => e.endereco.toUpperCase()) ?? []
    const destino = codigos.length ? await tx.enderecoWms.findFirst({
      where: { companyId, codigoCompleto: { in: codigos }, ativo: true, status: 'ativo' },
      orderBy: { codigoCompleto: 'asc' }, select: { id: true, codigoCompleto: true },
    }) : null
    if (!destino) throw new ErroDaAplicacao('Cadastre um endereço WMS ativo no produto antes de gerar a guarda.', 409)
    const ultimo = await tx.requisicaoWms.aggregate({ where: { companyId }, _max: { numero: true } })
    const ordem = await tx.requisicaoWms.create({ data: {
      companyId, numero: (ultimo._max.numero ?? 0) + 1, tipoOperacao: 'armazenagem',
      prioridade: 3, status: 'disponivel', produtoId: dados.data.produtoId,
      destinoEnderecoId: destino.id, quantidade: semEndereco, observacao: 'Guarda do saldo sem endereço',
    }, select: { numero: true } })
    return { requisicoes: [{ numero: ordem.numero, quantidade: semEndereco.toNumber(), destinoCodigo: destino.codigoCompleto }] }
  }, { isolationLevel: 'Serializable' })
}
