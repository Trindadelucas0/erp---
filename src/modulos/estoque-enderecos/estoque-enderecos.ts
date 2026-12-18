import { Prisma } from '@prisma/client'
import { z } from 'zod'
import { clientePrisma } from '../../compartilhado/banco-dados/cliente-prisma.js'
import { ErroDaAplicacao } from '../../compartilhado/erros/ErroDaAplicacao.js'
import { montarFiltroBuscaTextual, tokensBusca } from '../../compartilhado/utilitarios/filtro-busca-textual.js'
import { orProdutoPorToken } from '../produtos/filtro-busca-produto.js'
import { idsProdutoCamposSemPonto } from '../produtos/repositorio-produtos.js'

const quantidade = z.string().trim().regex(/^\d{1,14}(?:[,.]\d{1,4})?$/)
  .transform((valor) => new Prisma.Decimal(valor.replace(',', '.')))
const esquemaAjuste = z.object({
  produtoId: z.string().uuid(),
  endereco: z.string().trim().min(1).max(120).transform((valor) => valor.toUpperCase()),
  lote: z.string().trim().max(80).default(''),
  quantidade,
  saldoEsperado: quantidade,
  operacaoId: z.string().uuid(),
  motivo: z.string().trim().min(3).max(300),
}).strict()
const esquemaPesquisa = z.object({
  q: z.string().trim().max(120).default(''),
  pagina: z.coerce.number().int().min(1).max(100_000).default(1),
})

export async function listarEstoqueEnderecos(companyId: string, query: unknown) {
  const entrada = esquemaPesquisa.safeParse(query)
  if (!entrada.success) throw new ErroDaAplicacao('Pesquisa inválida.', 400)
  const { q, pagina } = entrada.data
  const idsPorToken = new Map(await Promise.all(
    [...new Set(tokensBusca(q))].map(async (token) => [token, await idsProdutoCamposSemPonto(companyId, token)] as const)
  ))
  const busca = montarFiltroBuscaTextual(q, (token): Prisma.ProdutoWhereInput => ({
    OR: [
      ...(orProdutoPorToken(token, idsPorToken.get(token)).OR ?? []),
      { estoqueSaldo: { companyId, posicoes: { some: {
        companyId,
        endereco: { codigoCompleto: { contains: token, mode: 'insensitive' } },
      } } } },
    ],
  }))
  const where: Prisma.ProdutoWhereInput = { companyId, ativo: true, controlaEstoque: true, ...busca }
  const [produtos, total] = await clientePrisma.$transaction([
    clientePrisma.produto.findMany({
      where,
      take: 25,
      skip: (pagina - 1) * 25,
      orderBy: [{ nomeVenda: 'asc' }, { id: 'asc' }],
      select: {
        id: true, sku: true, nomeVenda: true, unidade: true,
        enderecosEstoque: { select: { endereco: true } },
        estoqueSaldo: { select: {
          companyId: true, qtdFisica: true, qtdReservada: true, qtdBloqueada: true,
          posicoes: {
            where: { companyId, quantidade: { gt: 0 } },
            orderBy: [{ endereco: { codigoCompleto: 'asc' } }, { lote: 'asc' }],
            select: {
              id: true, lote: true, quantidade: true,
              endereco: { select: { codigoCompleto: true, status: true, ativo: true, area: true, tipoEndereco: true } },
            },
          },
        } },
      },
    }),
    clientePrisma.produto.count({ where }),
  ], { isolationLevel: 'RepeatableRead' })
  const linhas = produtos.map(({ estoqueSaldo: registro, ...produto }) => {
    const estoqueSaldo = registro?.companyId === companyId ? registro : null
    const fisico = estoqueSaldo?.qtdFisica ?? new Prisma.Decimal(0)
    const posicoes = estoqueSaldo?.posicoes ?? []
    const enderecado = posicoes.reduce((total, posicao) => total.plus(posicao.quantidade), new Prisma.Decimal(0))
    return {
      ...produto, fisico: fisico.toNumber(),
      reservado: estoqueSaldo?.qtdReservada.toNumber() ?? 0,
      bloqueado: estoqueSaldo?.qtdBloqueada.toNumber() ?? 0,
      enderecado: enderecado.toNumber(),
      semEndereco: fisico.minus(enderecado).toNumber(),
      posicoes: posicoes.map((posicao) => ({ ...posicao, quantidade: posicao.quantidade.toString() })),
    }
  })
  return { linhas, total, pagina, porPagina: 25 }
}

export async function listarMovimentosEndereco(companyId: string, query: unknown) {
  const filtro = z.object({ produtoId: z.string().uuid().optional() }).safeParse(query)
  if (!filtro.success) throw new ErroDaAplicacao('Produto inválido.', 400)
  const movimentos = await clientePrisma.estoquePosicaoMovimento.findMany({
    where: { companyId, ...(filtro.data.produtoId ? { posicao: { produtoId: filtro.data.produtoId } } : {}) },
    take: 100,
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    select: {
      id: true, anterior: true, quantidade: true, motivo: true, usuarioId: true, createdAt: true,
      posicao: { select: {
        lote: true,
        endereco: { select: { codigoCompleto: true } },
        saldo: { select: { produto: { select: { nomeVenda: true } } } },
      } },
    },
  })
  const usuarios = await clientePrisma.user.findMany({
    where: { id: { in: [...new Set(movimentos.map((registro) => registro.usuarioId))] } },
    select: { id: true, name: true },
  })
  const nomeUsuario = new Map(usuarios.map((usuario) => [usuario.id, usuario.name]))
  return {
    movimentos: movimentos.map(({ posicao, usuarioId, ...registro }) => ({
      ...registro, produto: posicao.saldo.produto.nomeVenda, endereco: posicao.endereco.codigoCompleto,
      lote: posicao.lote, operador: nomeUsuario.get(usuarioId) ?? 'Operador removido',
    })),
  }
}

export async function ajustarEstoqueEndereco(companyId: string, usuarioId: string, corpo: unknown) {
  const entrada = esquemaAjuste.safeParse(corpo)
  if (!entrada.success) throw new ErroDaAplicacao('Confira produto, endereço, quantidades e motivo do ajuste.', 400)
  const { produtoId, endereco, lote, quantidade: contada, saldoEsperado, operacaoId, motivo } = entrada.data
  try {
    return await clientePrisma.$transaction(async (tx) => {
      const [fisico] = await tx.$queryRaw<{ qtdFisica: Prisma.Decimal }[]>`
        SELECT s."qtdFisica" FROM "EstoqueSaldo" s
        JOIN "Produto" p ON p.id = s."produtoId" AND p."companyId" = s."companyId"
        WHERE s."companyId" = ${companyId} AND s."produtoId" = ${produtoId}
          AND p.ativo AND p."controlaEstoque"
        FOR NO KEY UPDATE OF s
      `
      if (!fisico) throw new ErroDaAplicacao('Produto sem estoque físico cadastrado nesta empresa.', 404)
      const local = await tx.enderecoWms.findFirst({
        where: { companyId, codigoCompleto: endereco },
        select: { id: true, ativo: true, status: true },
      })
      if (!local) throw new ErroDaAplicacao('Endereço WMS não encontrado nesta empresa.', 404)
      const repetido = await tx.estoquePosicaoMovimento.findUnique({
        where: { companyId_operacaoId: { companyId, operacaoId } },
        select: {
          id: true, quantidade: true, anterior: true, motivo: true, usuarioId: true,
          posicao: { select: { produtoId: true, enderecoId: true, lote: true } },
        },
      })
      if (repetido) {
        if (repetido.posicao.produtoId !== produtoId || repetido.posicao.enderecoId !== local.id ||
            repetido.posicao.lote !== lote || repetido.motivo !== motivo || repetido.usuarioId !== usuarioId ||
            !repetido.quantidade.equals(contada) || !repetido.anterior.equals(saldoEsperado)) {
          throw new ErroDaAplicacao('Esta operação já foi usada em outro ajuste.', 409)
        }
        return { movimentoId: repetido.id, quantidade: contada.toNumber() }
      }
      const chave = { companyId, produtoId, enderecoId: local.id, lote }
      const where = { companyId_produtoId_enderecoId_lote: chave }
      const posicao = await tx.estoquePosicao.findUnique({ where, select: { quantidade: true } })
      const anterior = posicao?.quantidade ?? new Prisma.Decimal(0)
      if (!anterior.equals(saldoEsperado)) {
        throw new ErroDaAplicacao('O saldo deste endereço mudou. Consulte novamente antes de ajustar.', 409)
      }
      if ((!local.ativo || local.status !== 'ativo') && (!posicao || contada.greaterThanOrEqualTo(anterior))) {
        throw new ErroDaAplicacao('Em endereço inativo ou bloqueado, só é permitido reduzir saldo existente.', 409)
      }
      const soma = await tx.estoquePosicao.aggregate({ where: { companyId, produtoId }, _sum: { quantidade: true } })
      const total = (soma._sum.quantidade ?? new Prisma.Decimal(0)).minus(anterior).plus(contada)
      if (total.greaterThan(Prisma.Decimal.max(fisico.qtdFisica, 0))) {
        throw new ErroDaAplicacao('A soma dos endereços ultrapassaria o estoque físico.', 409)
      }
      const atualizada = posicao
        ? await tx.estoquePosicao.update({ where, data: { quantidade: contada }, select: { id: true } })
        : await tx.estoquePosicao.create({ data: { ...chave, quantidade: contada }, select: { id: true } })
      const movimento = await tx.estoquePosicaoMovimento.create({
        data: { companyId, posicaoId: atualizada.id, operacaoId, anterior, quantidade: contada, motivo, usuarioId },
        select: { id: true },
      })
      return { movimentoId: movimento.id, quantidade: contada.toNumber() }
    })
  } catch (erro) {
    if (erro instanceof Error && erro.message.includes('ESTOQUE_POSICAO_RESERVADA_MISSAO')) {
      throw new ErroDaAplicacao('O ajuste reduziria o estoque reservado para missões.', 409)
    }
    if (erro instanceof Prisma.PrismaClientKnownRequestError && erro.code === 'P2002') {
      throw new ErroDaAplicacao('Esta operação já foi usada em outro ajuste.', 409)
    }
    throw erro
  }
}
