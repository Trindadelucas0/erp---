import { Prisma } from '@prisma/client'
import { clientePrisma } from '../../compartilhado/banco-dados/cliente-prisma.js'
import type { FiltroListagemContasPagar } from './esquema-contas-a-pagar.js'
import { numeroNotaContaPagar } from './numero-nota-conta-pagar.js'

export class ErroBaixa extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ErroBaixa'
  }
}

const includeDetalhe = {
  pessoa: { select: { id: true, nome: true, nomeFantasia: true, cnpj: true, cpf: true } },
  planoFinanceiro: { select: { id: true, codigo: true, nome: true } },
  nfeRecebida: { select: { chaveNfe: true } },
  parcelas: {
    orderBy: { numeroParcela: 'asc' as const },
    include: {
      baixas: {
        orderBy: { pagoEm: 'desc' as const },
        include: {
          usuario: { select: { id: true, name: true } },
          contaEmpresa: { select: { id: true, nome: true } },
        },
      },
    },
  },
} satisfies Prisma.ContaPagarInclude

function decimalParaNumero(v: Prisma.Decimal | number | null | undefined): number {
  if (v == null) return 0
  if (typeof v === 'number') return v
  return Number(v)
}

function formatarCodigoArmazenado(seq: number): string {
  return String(seq)
}

/** Exibe o código no estilo EXITO (ex.: 451.113). */
export function formatarCodigoContaPagar(codigo: string): string {
  const n = Number(codigo.replace(/\D/g, ''))
  if (!Number.isFinite(n) || n <= 0) return codigo
  return n.toLocaleString('pt-BR')
}

function mapearBaixa(
  b: {
    id: string
    pagoEm: Date
    valorPrincipal: Prisma.Decimal | number
    valorJuros: Prisma.Decimal | number
    valorMulta: Prisma.Decimal | number
    valorDesconto: Prisma.Decimal | number
    canceladaEm: Date | null
    observacao: string | null
    createdAt: Date
    usuario?: { id: string; name: string } | null
    contaEmpresa?: { id: string; nome: string } | null
  }
) {
  const principal = decimalParaNumero(b.valorPrincipal)
  const juros = decimalParaNumero(b.valorJuros)
  const multa = decimalParaNumero(b.valorMulta)
  const desconto = decimalParaNumero(b.valorDesconto)
  return {
    id: b.id,
    pagoEm: b.pagoEm.toISOString(),
    valorPrincipal: principal,
    valorJuros: juros,
    valorMulta: multa,
    valorDesconto: desconto,
    valorTotalPago: Math.round((principal + juros + multa - desconto) * 100) / 100,
    canceladaEm: b.canceladaEm?.toISOString() ?? null,
    observacao: b.observacao,
    createdAt: b.createdAt.toISOString(),
    usuario: b.usuario ? { id: b.usuario.id, name: b.usuario.name } : null,
    conta: b.contaEmpresa ? { id: b.contaEmpresa.id, nome: b.contaEmpresa.nome } : null,
  }
}

export function mapearContaPagar(
  row: Prisma.ContaPagarGetPayload<{ include: typeof includeDetalhe }>
) {
  const parcela = row.parcelas[0] ?? null
  const vencimento = parcela?.vencimento ?? null
  const parcelas = row.parcelas.map((p) => {
    const valor = decimalParaNumero(p.valor)
    const valorPago = decimalParaNumero(p.valorPago)
    const baixas = (p.baixas ?? []).map(mapearBaixa)
    return {
      id: p.id,
      numeroParcela: p.numeroParcela,
      numeroDocumento: p.numeroDocumento,
      vencimento: p.vencimento.toISOString(),
      valor,
      valorPago,
      saldoDevedor: Math.max(0, Math.round((valor - valorPago) * 100) / 100),
      status: p.status,
      baixas,
    }
  })
  const saldoDevedor = Math.max(
    0,
    Math.round(parcelas.reduce((acc, p) => acc + p.saldoDevedor, 0) * 100) / 100
  )
  const valorPagoPrincipal = Math.round(
    parcelas.reduce((acc, p) => acc + p.valorPago, 0) * 100
  ) / 100
  const todasBaixas = parcelas.flatMap((p) =>
    p.baixas.map((b) => ({ ...b, numeroParcela: p.numeroParcela, parcelaId: p.id }))
  )
  const baixasAtivas = todasBaixas.filter((b) => b.canceladaEm == null)
  const totalJurosBaixas =
    Math.round(baixasAtivas.reduce((acc, b) => acc + b.valorJuros, 0) * 100) / 100
  const totalMultaBaixas =
    Math.round(baixasAtivas.reduce((acc, b) => acc + b.valorMulta, 0) * 100) / 100

  return {
    id: row.id,
    codigo: row.codigo,
    codigoExibicao: formatarCodigoContaPagar(row.codigo),
    tipo: row.tipo,
    tipoTributo: row.tipoTributo,
    codigoReceita: row.codigoReceita,
    numeroReferencia: row.numeroReferencia,
    pessoaId: row.pessoaId,
    pessoa: row.pessoa
      ? {
          id: row.pessoa.id,
          nome: row.pessoa.nome,
          nomeFantasia: row.pessoa.nomeFantasia,
          documento: row.pessoa.cnpj ?? row.pessoa.cpf ?? null,
        }
      : null,
    planoFinanceiroId: row.planoFinanceiroId,
    planoFinanceiro: row.planoFinanceiro
      ? {
          id: row.planoFinanceiro.id,
          codigo: row.planoFinanceiro.codigo,
          nome: row.planoFinanceiro.nome,
        }
      : null,
    origem: row.origem,
    nfeRecebidaId: row.nfeRecebidaId,
    numeroNota: numeroNotaContaPagar(
      row.origem,
      row.nfeRecebida?.chaveNfe,
      row.numeroDocumento
    ),
    despesaEntradaId: row.despesaEntradaId,
    numeroDocumento: row.numeroDocumento,
    dataEmissao: row.dataEmissao?.toISOString() ?? null,
    dataCadastro: row.createdAt.toISOString(),
    vencimento: vencimento?.toISOString() ?? null,
    status: row.status,
    valorTotal: decimalParaNumero(row.valorTotal),
    valorDesconto: decimalParaNumero(row.valorDesconto),
    valorJuros: decimalParaNumero(row.valorJuros),
    valorMulta: decimalParaNumero(row.valorMulta),
    valorImpostoRetido: decimalParaNumero(row.valorImpostoRetido),
    valorLiquido:
      decimalParaNumero(row.valorTotal) -
      decimalParaNumero(row.valorDesconto) -
      decimalParaNumero(row.valorImpostoRetido),
    saldoDevedor,
    valorPagoPrincipal,
    totalJurosBaixas,
    totalMultaBaixas,
    parcelaId: parcela?.id ?? null,
    observacao: row.observacao,
    parcelas,
    baixas: todasBaixas.sort(
      (a, b) => new Date(b.pagoEm).getTime() - new Date(a.pagoEm).getTime()
    ),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  }
}

/**
 * Reserva o próximo código fora da transação de create.
 * O upsert na mesma tx do create segura o lock de ContaPagarCodigoSeq até o
 * commit (include + parcelas) e estoura o timeout interativo padrão (5s) sob
 * contenção — ex.: gerar títulos NFe+CT-e na consolidação / resolver divergência.
 */
export async function alocarProximoCodigo(companyId: string, db: Pick<Prisma.TransactionClient, 'contaPagarCodigoSeq'> = clientePrisma): Promise<string> {
  const row = await db.contaPagarCodigoSeq.upsert({
    where: { companyId },
    create: { companyId, proximo: 2 },
    update: { proximo: { increment: 1 } },
  })
  return formatarCodigoArmazenado(row.proximo - 1)
}

const OPCOES_TX_CONTA_PAGAR = { maxWait: 15_000, timeout: 20_000 } as const

function montarWhere(
  companyId: string,
  filtro: FiltroListagemContasPagar
): Prisma.ContaPagarWhereInput {
  const where: Prisma.ContaPagarWhereInput = { companyId }

  if (filtro.pessoaId) where.pessoaId = filtro.pessoaId
  if (filtro.planoFinanceiroId) where.planoFinanceiroId = filtro.planoFinanceiroId
  if (filtro.tipo) where.tipo = filtro.tipo
  if (filtro.origem) where.origem = filtro.origem
  if (filtro.nfeRecebidaId) where.nfeRecebidaId = filtro.nfeRecebidaId
  if (filtro.status) where.status = filtro.status
  if (filtro.codigo) {
    const digits = filtro.codigo.replace(/\D/g, '')
    where.OR = [
      { codigo: { contains: filtro.codigo, mode: 'insensitive' } },
      ...(digits ? [{ codigo: { contains: digits } }] : []),
    ]
  }
  if (filtro.numeroDocumento) {
    const doc = filtro.numeroDocumento
    where.AND = [
      ...(Array.isArray(where.AND) ? where.AND : where.AND ? [where.AND] : []),
      {
        OR: [
          { numeroDocumento: { contains: doc, mode: 'insensitive' } },
          { parcelas: { some: { numeroDocumento: { contains: doc, mode: 'insensitive' } } } },
        ],
      },
    ]
  }
  if (filtro.valorMin != null || filtro.valorMax != null) {
    where.valorTotal = {}
    if (filtro.valorMin != null) where.valorTotal.gte = filtro.valorMin
    if (filtro.valorMax != null) where.valorTotal.lte = filtro.valorMax
  }

  const vencimentoFiltro: Prisma.DateTimeFilter = {}
  if (filtro.vencimentoDe) {
    const d = new Date(filtro.vencimentoDe)
    if (!Number.isNaN(d.getTime())) vencimentoFiltro.gte = d
  }
  if (filtro.vencimentoAte) {
    const d = new Date(filtro.vencimentoAte)
    if (!Number.isNaN(d.getTime())) {
      d.setHours(23, 59, 59, 999)
      vencimentoFiltro.lte = d
    }
  }
  if (Object.keys(vencimentoFiltro).length > 0) {
    where.parcelas = { some: { vencimento: vencimentoFiltro } }
  }

  const emissaoFiltro: Prisma.DateTimeFilter = {}
  if (filtro.emissaoDe) {
    const d = new Date(filtro.emissaoDe)
    if (!Number.isNaN(d.getTime())) emissaoFiltro.gte = d
  }
  if (filtro.emissaoAte) {
    const d = new Date(filtro.emissaoAte)
    if (!Number.isNaN(d.getTime())) {
      d.setHours(23, 59, 59, 999)
      emissaoFiltro.lte = d
    }
  }
  if (Object.keys(emissaoFiltro).length > 0) where.dataEmissao = emissaoFiltro

  if (filtro.q) {
    const q = filtro.q.trim()
    where.AND = [
      ...(Array.isArray(where.AND) ? where.AND : where.AND ? [where.AND] : []),
      {
        OR: [
          { codigo: { contains: q, mode: 'insensitive' } },
          { numeroDocumento: { contains: q, mode: 'insensitive' } },
          { pessoa: { nome: { contains: q, mode: 'insensitive' } } },
          { pessoa: { nomeFantasia: { contains: q, mode: 'insensitive' } } },
        ],
      },
    ]
  }

  return where
}

export const repositorioDeContasAPagar = {
  async listar(companyId: string, filtro: FiltroListagemContasPagar) {
    const rows = await clientePrisma.contaPagar.findMany({
      where: montarWhere(companyId, filtro),
      include: includeDetalhe,
      orderBy: [{ createdAt: 'desc' }],
      take: 500,
    })
    return rows.map(mapearContaPagar)
  },

  async buscarPorId(companyId: string, id: string) {
    const row = await clientePrisma.contaPagar.findFirst({
      where: { id, companyId },
      include: {
        ...includeDetalhe,
        anexos: {
          orderBy: { createdAt: 'desc' },
          include: { usuario: { select: { id: true, name: true } } },
        },
      },
    })
    if (!row) return null
    const mapped = mapearContaPagar(row)
    return {
      ...mapped,
      anexos: (row.anexos ?? []).map((a) => ({
        id: a.id,
        nomeArquivo: a.nomeArquivo,
        mimeType: a.mimeType,
        tamanhoBytes: a.tamanhoBytes,
        createdAt: a.createdAt.toISOString(),
        usuario: a.usuario ? { id: a.usuario.id, name: a.usuario.name } : null,
      })),
    }
  },

  async listarAnexos(companyId: string, contaPagarId: string) {
    const conta = await clientePrisma.contaPagar.findFirst({
      where: { id: contaPagarId, companyId },
      select: { id: true },
    })
    if (!conta) return null
    const rows = await clientePrisma.contaPagarAnexo.findMany({
      where: { contaPagarId, companyId },
      orderBy: { createdAt: 'desc' },
      include: { usuario: { select: { id: true, name: true } } },
    })
    return rows.map((a) => ({
      id: a.id,
      nomeArquivo: a.nomeArquivo,
      mimeType: a.mimeType,
      tamanhoBytes: a.tamanhoBytes,
      createdAt: a.createdAt.toISOString(),
      usuario: a.usuario ? { id: a.usuario.id, name: a.usuario.name } : null,
    }))
  },

  async criarAnexo(
    companyId: string,
    contaPagarId: string,
    dados: {
      nomeArquivo: string
      mimeType: string
      caminhoArquivo: string
      tamanhoBytes: number
      usuarioId: string | null
    }
  ) {
    const row = await clientePrisma.contaPagarAnexo.create({
      data: {
        companyId,
        contaPagarId,
        nomeArquivo: dados.nomeArquivo,
        mimeType: dados.mimeType,
        caminhoArquivo: dados.caminhoArquivo,
        tamanhoBytes: dados.tamanhoBytes,
        usuarioId: dados.usuarioId,
      },
      include: { usuario: { select: { id: true, name: true } } },
    })
    return {
      id: row.id,
      nomeArquivo: row.nomeArquivo,
      mimeType: row.mimeType,
      tamanhoBytes: row.tamanhoBytes,
      createdAt: row.createdAt.toISOString(),
      usuario: row.usuario ? { id: row.usuario.id, name: row.usuario.name } : null,
    }
  },

  async buscarAnexo(companyId: string, contaPagarId: string, anexoId: string) {
    return clientePrisma.contaPagarAnexo.findFirst({
      where: { id: anexoId, contaPagarId, companyId },
    })
  },

  async deletarAnexo(anexoId: string) {
    await clientePrisma.contaPagarAnexo.delete({ where: { id: anexoId } })
  },

  async criar(
    companyId: string,
    dados: {
      tipo: string
      tipoTributo: string | null
      codigoReceita: string | null
      numeroReferencia: string | null
      pessoaId: string | null
      planoFinanceiroId: string | null
      numeroDocumento: string | null
      dataEmissao: Date | null
      valorTotal: number
      valorDesconto: number
      valorJuros: number
      valorMulta: number
      valorImpostoRetido: number
      observacao: string | null
      vencimento: Date
    }
  ) {
    const codigo = await alocarProximoCodigo(companyId)
    const row = await clientePrisma.$transaction(async (tx) => {
      return tx.contaPagar.create({
        data: {
          companyId,
          codigo,
          tipo: dados.tipo,
          tipoTributo: dados.tipoTributo,
          codigoReceita: dados.codigoReceita,
          numeroReferencia: dados.numeroReferencia,
          pessoaId: dados.pessoaId,
          planoFinanceiroId: dados.planoFinanceiroId,
          origem: 'manual',
          numeroDocumento: dados.numeroDocumento,
          dataEmissao: dados.dataEmissao,
          status: 'aberto',
          valorTotal: dados.valorTotal,
          valorDesconto: dados.valorDesconto,
          valorJuros: dados.valorJuros,
          valorMulta: dados.valorMulta,
          valorImpostoRetido: dados.valorImpostoRetido,
          observacao: dados.observacao,
          parcelas: {
            create: [
              {
                numeroParcela: 1,
                numeroDocumento: dados.numeroDocumento,
                vencimento: dados.vencimento,
                valor: dados.valorTotal,
                status: 'aberta',
              },
            ],
          },
        },
        include: includeDetalhe,
      })
    }, OPCOES_TX_CONTA_PAGAR)
    return mapearContaPagar(row)
  },

  async buscarPorDespesaEntradaId(companyId: string, despesaEntradaId: string) {
    const row = await clientePrisma.contaPagar.findFirst({
      where: { companyId, despesaEntradaId },
      include: includeDetalhe,
    })
    return row ? mapearContaPagar(row) : null
  },

  async buscarPorNfeOrigem(companyId: string, nfeRecebidaId: string, origem: string) {
    const row = await clientePrisma.contaPagar.findFirst({
      where: { companyId, nfeRecebidaId, origem },
      include: includeDetalhe,
    })
    return row ? mapearContaPagar(row) : null
  },

  /**
   * Cria título a partir da Entrada (NFe/CT-e) com N parcelas.
   * Idempotente: se já existir por despesaEntradaId ou (nfeRecebidaId+origem), devolve o existente.
   */
  async criarDeEntrada(
    companyId: string,
    dados: {
      origem: 'nfe' | 'cte'
      tipo?: string
      pessoaId: string | null
      planoFinanceiroId: string | null
      nfeRecebidaId: string | null
      despesaEntradaId: string | null
      numeroDocumento: string | null
      dataEmissao: Date | null
      observacao: string | null
      parcelas: Array<{
        numeroDocumento: string | null
        vencimento: Date
        valor: number
      }>
    }
  ) {
    if (dados.despesaEntradaId) {
      const existente = await this.buscarPorDespesaEntradaId(companyId, dados.despesaEntradaId)
      if (existente) return { conta: existente, criado: false as const }
    }
    if (dados.nfeRecebidaId && dados.origem === 'nfe') {
      const existente = await this.buscarPorNfeOrigem(companyId, dados.nfeRecebidaId, 'nfe')
      if (existente) return { conta: existente, criado: false as const }
    }

    if (!dados.parcelas.length) {
      throw new ErroBaixa('Título da entrada exige ao menos uma parcela com vencimento')
    }
    for (const p of dados.parcelas) {
      if (!p.vencimento || Number.isNaN(p.vencimento.getTime())) {
        throw new ErroBaixa('Data de vencimento é obrigatória em cada parcela')
      }
      if (!(p.valor > 0)) {
        throw new ErroBaixa('Valor de cada parcela deve ser maior que zero')
      }
    }

    const valorTotal =
      Math.round(dados.parcelas.reduce((acc, p) => acc + p.valor, 0) * 100) / 100

    const codigo = await alocarProximoCodigo(companyId)

    try {
      const row = await clientePrisma.$transaction(async (tx) => {
        if (dados.despesaEntradaId) {
          const ja = await tx.contaPagar.findFirst({
            where: { despesaEntradaId: dados.despesaEntradaId },
            include: includeDetalhe,
          })
          if (ja) return { row: ja, criado: false as const }
        }
        if (dados.nfeRecebidaId && dados.origem === 'nfe') {
          const ja = await tx.contaPagar.findFirst({
            where: { companyId, nfeRecebidaId: dados.nfeRecebidaId, origem: 'nfe' },
            include: includeDetalhe,
          })
          if (ja) return { row: ja, criado: false as const }
        }

        const criado = await tx.contaPagar.create({
          data: {
            companyId,
            codigo,
            tipo: dados.tipo ?? 'duplicata',
            tipoTributo: null,
            codigoReceita: null,
            numeroReferencia: null,
            pessoaId: dados.pessoaId,
            planoFinanceiroId: dados.planoFinanceiroId,
            origem: dados.origem,
            nfeRecebidaId: dados.nfeRecebidaId,
            despesaEntradaId: dados.despesaEntradaId,
            numeroDocumento: dados.numeroDocumento,
            dataEmissao: dados.dataEmissao,
            status: 'aberto',
            valorTotal,
            valorDesconto: 0,
            valorJuros: 0,
            valorMulta: 0,
            valorImpostoRetido: 0,
            observacao: dados.observacao,
            parcelas: {
              create: dados.parcelas.map((p, idx) => ({
                numeroParcela: idx + 1,
                numeroDocumento: p.numeroDocumento,
                vencimento: p.vencimento,
                valor: p.valor,
                status: 'aberta',
              })),
            },
          },
          include: includeDetalhe,
        })
        return { row: criado, criado: true as const }
      }, OPCOES_TX_CONTA_PAGAR)

      return { conta: mapearContaPagar(row.row), criado: row.criado }
    } catch (e) {
      // Corrida: outro request criou o mesmo título — devolve o existente.
      if (
        e instanceof Prisma.PrismaClientKnownRequestError &&
        e.code === 'P2002' &&
        dados.despesaEntradaId
      ) {
        const existente = await this.buscarPorDespesaEntradaId(companyId, dados.despesaEntradaId)
        if (existente) return { conta: existente, criado: false as const }
      }
      if (
        e instanceof Prisma.PrismaClientKnownRequestError &&
        e.code === 'P2002' &&
        dados.nfeRecebidaId &&
        dados.origem === 'nfe'
      ) {
        const existente = await this.buscarPorNfeOrigem(companyId, dados.nfeRecebidaId, 'nfe')
        if (existente) return { conta: existente, criado: false as const }
      }
      throw e
    }
  },

  /**
   * Troca as parcelas do título (ex.: 1 parcela com total → N duplicatas do XML).
   * Só se status aberto, sem baixas e sem valorPago nas parcelas.
   */
  async substituirParcelasSemBaixa(
    companyId: string,
    contaId: string,
    parcelas: Array<{
      numeroDocumento: string | null
      vencimento: Date
      valor: number
    }>
  ) {
    if (!parcelas.length) {
      throw new ErroBaixa('Título da entrada exige ao menos uma parcela com vencimento')
    }
    for (const p of parcelas) {
      if (!p.vencimento || Number.isNaN(p.vencimento.getTime())) {
        throw new ErroBaixa('Data de vencimento é obrigatória em cada parcela')
      }
      if (!(p.valor > 0)) {
        throw new ErroBaixa('Valor de cada parcela deve ser maior que zero')
      }
    }

    const valorTotal =
      Math.round(parcelas.reduce((acc, p) => acc + p.valor, 0) * 100) / 100

    const row = await clientePrisma.$transaction(async (tx) => {
      const existente = await tx.contaPagar.findFirst({
        where: { id: contaId, companyId },
        include: {
          parcelas: { include: { baixas: { take: 1, select: { id: true } } } },
        },
      })
      if (!existente) return null
      if (existente.status !== 'aberto') return null
      if (existente.parcelas.some((p) => p.baixas.length > 0 || decimalParaNumero(p.valorPago) > 0)) {
        return null
      }

      await tx.contaPagarParcela.deleteMany({ where: { contaPagarId: contaId } })
      await tx.contaPagar.update({
        where: { id: contaId },
        data: {
          valorTotal,
          parcelas: {
            create: parcelas.map((p, idx) => ({
              numeroParcela: idx + 1,
              numeroDocumento: p.numeroDocumento,
              vencimento: p.vencimento,
              valor: p.valor,
              status: 'aberta',
            })),
          },
        },
      })

      return tx.contaPagar.findFirst({
        where: { id: contaId, companyId },
        include: includeDetalhe,
      })
    }, OPCOES_TX_CONTA_PAGAR)

    return row ? mapearContaPagar(row) : null
  },

  async atualizar(
    companyId: string,
    id: string,
    dados: {
      tipo: string
      tipoTributo: string | null
      codigoReceita: string | null
      numeroReferencia: string | null
      pessoaId: string | null
      planoFinanceiroId: string | null
      numeroDocumento: string | null
      dataEmissao: Date | null
      valorTotal: number
      valorDesconto: number
      valorJuros: number
      valorMulta: number
      valorImpostoRetido: number
      observacao: string | null
      vencimento: Date
    }
  ) {
    const row = await clientePrisma.$transaction(async (tx) => {
      const existente = await tx.contaPagar.findFirst({
        where: { id, companyId },
        include: { parcelas: true },
      })
      if (!existente) return null

      await tx.contaPagar.update({
        where: { id },
        data: {
          tipo: dados.tipo,
          tipoTributo: dados.tipoTributo,
          codigoReceita: dados.codigoReceita,
          numeroReferencia: dados.numeroReferencia,
          pessoaId: dados.pessoaId,
          planoFinanceiroId: dados.planoFinanceiroId,
          numeroDocumento: dados.numeroDocumento,
          dataEmissao: dados.dataEmissao,
          valorTotal: dados.valorTotal,
          valorDesconto: dados.valorDesconto,
          valorJuros: dados.valorJuros,
          valorMulta: dados.valorMulta,
          valorImpostoRetido: dados.valorImpostoRetido,
          observacao: dados.observacao,
        },
      })

      const parcela = existente.parcelas.find((p) => p.numeroParcela === 1) ?? existente.parcelas[0]
      if (parcela) {
        await tx.contaPagarParcela.update({
          where: { id: parcela.id },
          data: {
            numeroDocumento: dados.numeroDocumento,
            vencimento: dados.vencimento,
            valor: dados.valorTotal,
          },
        })
      } else {
        await tx.contaPagarParcela.create({
          data: {
            contaPagarId: id,
            numeroParcela: 1,
            numeroDocumento: dados.numeroDocumento,
            vencimento: dados.vencimento,
            valor: dados.valorTotal,
            status: 'aberta',
          },
        })
      }

      return tx.contaPagar.findFirst({
        where: { id, companyId },
        include: includeDetalhe,
      })
    })
    return row ? mapearContaPagar(row) : null
  },

  async buscarParaExcluir(companyId: string, id: string) {
    return clientePrisma.contaPagar.findFirst({
      where: { id, companyId },
      include: {
        parcelas: { include: { baixas: { take: 1, select: { id: true } } } },
      },
    })
  },

  async deletar(id: string) {
    await clientePrisma.contaPagar.delete({ where: { id } })
  },

  async listarParaBaixar(companyId: string, filtro: FiltroListagemContasPagar) {
    const where = montarWhere(companyId, {
      ...filtro,
      status: undefined,
    })
    where.status = { in: ['aberto', 'parcial'] }
    const rows = await clientePrisma.contaPagar.findMany({
      where,
      include: includeDetalhe,
      orderBy: [{ createdAt: 'desc' }],
      take: 500,
    })
    const saida: ReturnType<typeof mapearContaPagar>[] = []
    const vencimentoDe = filtro.vencimentoDe ? new Date(filtro.vencimentoDe) : null
    const vencimentoAte = filtro.vencimentoAte ? new Date(filtro.vencimentoAte) : null
    if (vencimentoAte && !Number.isNaN(vencimentoAte.getTime())) {
      vencimentoAte.setHours(23, 59, 59, 999)
    }
    for (const row of rows) {
      const mapped = mapearContaPagar(row)
      for (const p of mapped.parcelas) {
        if (p.status === 'paga' || p.status === 'cancelada') continue
        if (p.saldoDevedor <= 0) continue
        const vencimento = new Date(p.vencimento)
        if (vencimentoDe && !Number.isNaN(vencimentoDe.getTime()) && vencimento < vencimentoDe) continue
        if (vencimentoAte && !Number.isNaN(vencimentoAte.getTime()) && vencimento > vencimentoAte) continue
        saida.push({
          ...mapped,
          parcelaId: p.id,
          vencimento: p.vencimento,
          saldoDevedor: p.saldoDevedor,
          numeroDocumento: p.numeroDocumento ?? mapped.numeroDocumento,
        })
      }
    }
    return saida
  },

  async listarHistoricoBaixas(
    companyId: string,
    filtro: {
      pessoaId?: string
      contaPagarId?: string
      nfeRecebidaId?: string
      pagoEmDe?: string
      pagoEmAte?: string
      q?: string
    }
  ) {
    const where: Prisma.ContaPagarBaixaWhereInput = { companyId }
    const pagoEm: Prisma.DateTimeFilter = {}
    if (filtro.pagoEmDe) {
      const d = new Date(filtro.pagoEmDe)
      if (!Number.isNaN(d.getTime())) pagoEm.gte = d
    }
    if (filtro.pagoEmAte) {
      const d = new Date(filtro.pagoEmAte)
      if (!Number.isNaN(d.getTime())) {
        d.setHours(23, 59, 59, 999)
        pagoEm.lte = d
      }
    }
    if (Object.keys(pagoEm).length > 0) where.pagoEm = pagoEm

    const parcelaWhere: Prisma.ContaPagarParcelaWhereInput = {}
    const contaWhere: Prisma.ContaPagarWhereInput = { companyId }
    if (filtro.contaPagarId) contaWhere.id = filtro.contaPagarId
    if (filtro.pessoaId) contaWhere.pessoaId = filtro.pessoaId
    if (filtro.nfeRecebidaId) contaWhere.nfeRecebidaId = filtro.nfeRecebidaId
    if (filtro.q?.trim()) {
      const q = filtro.q.trim()
      contaWhere.OR = [
        { codigo: { contains: q, mode: 'insensitive' } },
        { numeroDocumento: { contains: q, mode: 'insensitive' } },
        { pessoa: { nome: { contains: q, mode: 'insensitive' } } },
      ]
    }
    parcelaWhere.contaPagar = contaWhere
    where.parcela = parcelaWhere

    const rows = await clientePrisma.contaPagarBaixa.findMany({
      where,
      include: {
        usuario: { select: { id: true, name: true } },
        contaEmpresa: { select: { id: true, nome: true } },
        parcela: {
          include: {
            contaPagar: {
              include: includeDetalhe,
            },
          },
        },
      },
      orderBy: [{ pagoEm: 'desc' }, { createdAt: 'desc' }],
      take: 300,
    })

    return rows.map((b) => {
      const conta = mapearContaPagar(b.parcela.contaPagar)
      const baixa = mapearBaixa(b)
      return {
        ...baixa,
        parcelaId: b.parcela.id,
        numeroParcela: b.parcela.numeroParcela,
        contaPagarId: conta.id,
        codigo: conta.codigo,
        codigoExibicao: conta.codigoExibicao,
        numeroDocumento: conta.numeroDocumento,
        pessoa: conta.pessoa,
        origem: conta.origem,
        statusConta: conta.status,
        valorTotalTitulo: conta.valorTotal,
        valorPagoPrincipalTitulo: conta.valorPagoPrincipal,
        saldoDevedorTitulo: conta.saldoDevedor,
        totalJurosBaixas: conta.totalJurosBaixas,
        totalMultaBaixas: conta.totalMultaBaixas,
      }
    })
  },

  async executarBaixas(
    companyId: string,
    usuarioId: string,
    pagoEm: Date,
    contaEmpresaId: string,
    itens: Array<{
      parcelaId: string
      valorPrincipal: number
      valorJuros: number
      valorMulta: number
      valorDesconto: number
      observacao: string | null
    }>
  ) {
    return clientePrisma.$transaction(async (tx) => {
      const resultados: Array<{
        parcelaId: string
        contaPagarId: string
        codigo: string
        baixaId: string
        saldoDevedor: number
        statusParcela: string
        statusConta: string
      }> = []

      for (const item of itens) {
        const parcela = await tx.contaPagarParcela.findFirst({
          where: {
            id: item.parcelaId,
            contaPagar: { companyId },
          },
          include: {
            contaPagar: { select: { id: true, codigo: true, status: true, tipo: true, origem: true } },
          },
        })
        if (!parcela) {
          throw new ErroBaixa(`Parcela não encontrada: ${item.parcelaId}`)
        }
        if (parcela.contaPagar.tipo === 'credito' && parcela.contaPagar.origem === 'devolucao_venda') {
          throw new ErroBaixa('Crédito de devolução é compensado no Caixa do cliente.')
        }
        if (parcela.status === 'paga' || parcela.status === 'cancelada') {
          throw new ErroBaixa(`Parcela ${parcela.id} não está aberta para baixa`)
        }

        const valor = decimalParaNumero(parcela.valor)
        const pagoAtual = decimalParaNumero(parcela.valorPago)
        const saldo = Math.round((valor - pagoAtual) * 100) / 100
        if (item.valorPrincipal <= 0) {
          throw new ErroBaixa('Valor principal da baixa deve ser maior que zero')
        }
        if (item.valorPrincipal > saldo + 0.009) {
          throw new ErroBaixa(
            `Principal (${item.valorPrincipal}) maior que o saldo (${saldo}) do título ${parcela.contaPagar.codigo}`
          )
        }

        const baixa = await tx.contaPagarBaixa.create({
          data: {
            contaPagarParcelaId: parcela.id,
            companyId,
            contaEmpresaId,
            pagoEm,
            valorPrincipal: item.valorPrincipal,
            valorJuros: item.valorJuros,
            valorMulta: item.valorMulta,
            valorDesconto: item.valorDesconto,
            usuarioId,
            observacao: item.observacao,
          },
        })

        const novoPago = Math.round((pagoAtual + item.valorPrincipal) * 100) / 100
        const novoSaldo = Math.max(0, Math.round((valor - novoPago) * 100) / 100)
        const statusParcela = novoSaldo <= 0.009 ? 'paga' : 'parcial'

        await tx.contaPagarParcela.update({
          where: { id: parcela.id },
          data: {
            valorPago: novoPago,
            status: statusParcela,
            pagoEm: statusParcela === 'paga' ? pagoEm : parcela.pagoEm,
          },
        })

        const todas = await tx.contaPagarParcela.findMany({
          where: { contaPagarId: parcela.contaPagarId },
          select: { status: true },
        })
        const todasPagas = todas.every((p) => p.status === 'paga')
        const algumaMovida = todas.some((p) => p.status === 'parcial' || p.status === 'paga')
        const statusConta = todasPagas ? 'pago' : algumaMovida ? 'parcial' : 'aberto'

        await tx.contaPagar.update({
          where: { id: parcela.contaPagarId },
          data: { status: statusConta },
        })

        resultados.push({
          parcelaId: parcela.id,
          contaPagarId: parcela.contaPagarId,
          codigo: parcela.contaPagar.codigo,
          baixaId: baixa.id,
          saldoDevedor: novoSaldo <= 0.009 ? 0 : novoSaldo,
          statusParcela,
          statusConta,
        })
      }

      return resultados
    })
  },

  async cancelarBaixa(companyId: string, usuarioId: string, baixaId: string) {
    return clientePrisma.$transaction(async (tx) => {
      const baixa = await tx.contaPagarBaixa.findFirst({
        where: { id: baixaId, companyId },
        include: {
          parcela: {
            include: { contaPagar: { select: { id: true, status: true } } },
          },
        },
      })
      if (!baixa) throw new ErroBaixa('Baixa não encontrada')
      if (baixa.canceladaEm) throw new ErroBaixa('Esta baixa já foi cancelada')
      if (baixa.parcela.contaPagar.status === 'cancelado') {
        throw new ErroBaixa('Não é possível cancelar baixa de título cancelado')
      }

      const marcada = await tx.contaPagarBaixa.updateMany({
        where: { id: baixaId, companyId, canceladaEm: null },
        data: { canceladaEm: new Date(), canceladaPorId: usuarioId },
      })
      if (marcada.count !== 1) throw new ErroBaixa('Esta baixa já foi cancelada')

      const baixasAtivas = await tx.contaPagarBaixa.findMany({
        where: { contaPagarParcelaId: baixa.contaPagarParcelaId, canceladaEm: null },
        orderBy: [{ pagoEm: 'desc' }, { createdAt: 'desc' }],
        select: { valorPrincipal: true, pagoEm: true },
      })
      const parcela = await tx.contaPagarParcela.findUniqueOrThrow({
        where: { id: baixa.contaPagarParcelaId },
        select: { id: true, contaPagarId: true, valor: true },
      })
      const valor = decimalParaNumero(parcela.valor)
      const valorPago = Math.round(
        baixasAtivas.reduce((total, item) => total + decimalParaNumero(item.valorPrincipal), 0) * 100
      ) / 100
      const saldo = Math.max(0, Math.round((valor - valorPago) * 100) / 100)
      const statusParcela = saldo <= 0.009 ? 'paga' : valorPago <= 0 ? 'aberta' : 'parcial'
      const pagoEm = statusParcela === 'paga' ? baixasAtivas[0]?.pagoEm ?? null : null

      await tx.contaPagarParcela.update({
        where: { id: parcela.id },
        data: { valorPago, status: statusParcela, pagoEm },
      })
      const parcelas = await tx.contaPagarParcela.findMany({
        where: { contaPagarId: parcela.contaPagarId },
        select: { status: true },
      })
      const todasPagas = parcelas.every((item) => item.status === 'paga')
      const algumaMovida = parcelas.some((item) => item.status === 'parcial' || item.status === 'paga')
      const statusConta = todasPagas ? 'pago' : algumaMovida ? 'parcial' : 'aberto'
      await tx.contaPagar.update({
        where: { id: parcela.contaPagarId },
        data: { status: statusConta },
      })
      return { saldoDevedor: saldo, statusConta, statusParcela }
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable })
  },
}
