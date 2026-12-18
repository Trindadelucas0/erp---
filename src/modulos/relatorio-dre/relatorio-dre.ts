import { Prisma } from '@prisma/client'
import { z } from 'zod'
import { clientePrisma } from '../../compartilhado/banco-dados/cliente-prisma.js'
import { ErroDaAplicacao } from '../../compartilhado/erros/ErroDaAplicacao.js'

const dia = z.string().regex(/^20\d{2}-\d{2}-\d{2}$/).refine((valor) => {
  const data = new Date(`${valor}T00:00:00Z`)
  return Number.isFinite(data.getTime()) && data.toISOString().slice(0, 10) === valor
})
const esquemaPeriodo = z.object({
  inicio: dia,
  fim: dia,
  regime: z.enum(['competencia', 'caixa']).default('competencia'),
})
type Grupo = { planoId: string | null; tipo: 'receita' | 'despesa'; valor: Prisma.Decimal }
type Plano = {
  id: string; parentId: string | null; tipo: string; codigo: string; nome: string
  mostrarNaDre: boolean; ativo: boolean
}
const zero = new Prisma.Decimal(0)
const moeda = (valor: Prisma.Decimal) => valor.toDecimalPlaces(2).toNumber()

export function consolidarDre(planos: Plano[], movimentos: Grupo[]) {
  const porId = new Map(planos.map((plano) => [plano.id, plano]))
  const valores = new Map<string, Prisma.Decimal>()
  const totais = { receita: zero, despesa: zero }
  const semPlano = { receita: zero, despesa: zero }

  function hierarquia(plano: Plano) {
    const caminho: Plano[] = []
    const vistos = new Set<string>()
    let atual: Plano | undefined = plano
    while (atual && !vistos.has(atual.id)) {
      caminho.push(atual)
      vistos.add(atual.id)
      atual = atual.parentId ? porId.get(atual.parentId) : undefined
    }
    return caminho
  }

  for (const { planoId, tipo, valor } of movimentos) {
    const plano = planoId ? porId.get(planoId) : undefined
    if (plano && (!plano.ativo || !plano.mostrarNaDre)) continue
    totais[tipo] = totais[tipo].add(valor)
    if (!plano || plano.tipo !== tipo) {
      semPlano[tipo] = semPlano[tipo].add(valor)
      continue
    }
    for (const no of hierarquia(plano)) {
      if (no.tipo !== tipo) break
      valores.set(no.id, (valores.get(no.id) ?? zero).add(valor))
    }
  }

  const linhas = planos
    .filter(({ ativo, mostrarNaDre, tipo }) => ativo && mostrarNaDre && ['receita', 'despesa'].includes(tipo))
    .sort((a, b) => a.codigo.localeCompare(b.codigo, 'pt-BR', { numeric: true }))
    .map((p) => ({
      id: p.id, codigo: p.codigo, nome: p.nome, tipo: p.tipo,
      nivel: hierarquia(p).length - 1,
      valor: moeda(valores.get(p.id) ?? zero),
    }))
  return {
    linhas,
    receitas: moeda(totais.receita),
    despesas: moeda(totais.despesa),
    resultado: moeda(totais.receita.sub(totais.despesa)),
    semPlano: { receita: moeda(semPlano.receita), despesa: moeda(semPlano.despesa) },
  }
}

export async function obterDre(companyId: string, query: unknown) {
  const resultado = esquemaPeriodo.safeParse(query)
  if (!resultado.success) throw new ErroDaAplicacao('Informe datas válidas para o relatório.', 400)
  const periodo = resultado.data
  const inicio = new Date(`${periodo.inicio}T00:00:00Z`)
  const fim = new Date(`${periodo.fim}T00:00:00Z`)
  const dias = (fim.getTime() - inicio.getTime()) / 86_400_000 + 1
  if (dias < 1 || dias > 366) throw new ErroDaAplicacao('Escolha um período de até 366 dias, em ordem crescente.', 400)
  fim.setUTCDate(fim.getUTCDate() + 1)

  const consulta = periodo.regime === 'competencia' ? Prisma.sql`
    SELECT "planoFinanceiroId" AS "planoId", 'receita' AS tipo,
      SUM("valorTotal" - "valorDesconto") AS valor
    FROM "ContaReceber"
    WHERE "companyId" = ${companyId} AND status <> 'cancelado'
      AND COALESCE("dataEmissao", "createdAt") >= ${inicio}
      AND COALESCE("dataEmissao", "createdAt") < ${fim}
    GROUP BY "planoFinanceiroId"
    UNION ALL
    SELECT "planoFinanceiroId", 'despesa',
      SUM("valorTotal" - "valorDesconto" - "valorImpostoRetido")
    FROM "ContaPagar"
    WHERE "companyId" = ${companyId} AND status <> 'cancelado'
      AND COALESCE("dataEmissao", "createdAt") >= ${inicio}
      AND COALESCE("dataEmissao", "createdAt") < ${fim}
    GROUP BY "planoFinanceiroId"` : Prisma.sql`
    SELECT c."planoFinanceiroId" AS "planoId", 'receita' AS tipo,
      SUM(b."valorPrincipal" + b."valorJuros" + b."valorMulta" - b."valorDesconto") AS valor
    FROM "ContaReceberBaixa" b
    JOIN "ContaReceberParcela" p ON p.id = b."contaReceberParcelaId"
    JOIN "ContaReceber" c ON c.id = p."contaReceberId" AND c."companyId" = b."companyId"
    WHERE b."companyId" = ${companyId} AND c.status <> 'cancelado'
      AND b."pagoEm" >= ${inicio} AND b."pagoEm" < ${fim}
    GROUP BY c."planoFinanceiroId"
    UNION ALL
    SELECT c."planoFinanceiroId", 'despesa',
      SUM(b."valorPrincipal" + b."valorJuros" + b."valorMulta" - b."valorDesconto")
    FROM "ContaPagarBaixa" b
    JOIN "ContaPagarParcela" p ON p.id = b."contaPagarParcelaId"
    JOIN "ContaPagar" c ON c.id = p."contaPagarId" AND c."companyId" = b."companyId"
    WHERE b."companyId" = ${companyId} AND c.status <> 'cancelado' AND b."canceladaEm" IS NULL
      AND b."pagoEm" >= ${inicio} AND b."pagoEm" < ${fim}
    GROUP BY c."planoFinanceiroId"`

  const [planos, movimentos, [vendas]] = await clientePrisma.$transaction([
    clientePrisma.planoFinanceiro.findMany({
      where: { companyId },
      select: { id: true, parentId: true, tipo: true, codigo: true, nome: true, ativo: true, mostrarNaDre: true },
    }),
    clientePrisma.$queryRaw<Grupo[]>(consulta),
    clientePrisma.$queryRaw<{ receita: Prisma.Decimal; custo: Prisma.Decimal; itensSemCusto: number }[]>`
      SELECT COALESCE(SUM(i.total), 0) AS receita,
        COALESCE(SUM(i.quantidade * p."precoCusto"), 0) AS custo,
        COUNT(*) FILTER (WHERE p."precoCusto" IS NULL)::int AS "itensSemCusto"
      FROM "PedidoVendaItem" i
      JOIN "PedidoVenda" v ON v.id = i."pedidoVendaId"
      LEFT JOIN "Produto" p ON p.id = i."produtoId" AND p."companyId" = v."companyId"
      WHERE v."companyId" = ${companyId} AND v.data >= ${inicio}::date AND v.data < ${fim}::date
    `,
  ], { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead })

  return {
    periodo,
    ...consolidarDre(planos, movimentos),
    vendas: {
      receita: moeda(vendas.receita),
      custoEstimado: vendas.itensSemCusto ? null : moeda(vendas.custo),
      margemEstimada: vendas.itensSemCusto ? null : moeda(vendas.receita.sub(vendas.custo)),
      margemPercentual: vendas.itensSemCusto || vendas.receita.isZero()
        ? null
        : vendas.receita.sub(vendas.custo).div(vendas.receita).mul(100).toDecimalPlaces(2).toNumber(),
      itensSemCusto: vendas.itensSemCusto,
    },
  }
}
