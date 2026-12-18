import { Prisma } from '@prisma/client'
import { z } from 'zod'
import { clientePrisma } from '../../compartilhado/banco-dados/cliente-prisma.js'
import { ErroDaAplicacao } from '../../compartilhado/erros/ErroDaAplicacao.js'
import { servicoDeEstoque } from '../estoque/servico-estoque.js'
import { variantesCodigoBarrasParaBusca } from '../../compartilhado/validacoes/codigo-barras-gtin.js'

type Db = Prisma.TransactionClient
type Identidade = { companyId: string; vendaId: string; usuarioId: string }
const zero = new Prisma.Decimal(0)
const codigo = z.string().trim().min(1).max(128)
const chave = z.string().uuid()
const quantidade = z.string().regex(/^\d{1,9}(\.\d{1,4})?$/).transform((valor) => new Prisma.Decimal(valor))
  .refine((valor) => valor.gt(0))
const motivo = z.string().trim().min(3).max(300)
export const esquemaAcaoMissao = z.discriminatedUnion('acao', [
  z.object({ acao: z.literal('assumir') }).strict(),
  z.object({ acao: z.literal('endereco'), itemId: chave, codigo }).strict(),
  z.object({ acao: z.literal('separar'), itemId: chave, codigo, quantidade, operacaoId: chave }).strict(),
  z.object({ acao: z.literal('pausar'), motivo }).strict(),
  z.object({ acao: z.literal('retomar') }).strict(),
  z.object({ acao: z.literal('falta'), itemId: chave, motivo }).strict(),
  z.object({ acao: z.literal('encaminhar'), volumes: z.number().int().min(1).max(10000), area: codigo.max(80) }).strict(),
  z.object({ acao: z.literal('iniciar-conferencia') }).strict(),
  z.object({ acao: z.literal('conferir'), codigo, quantidade, operacaoId: chave }).strict(),
  z.object({ acao: z.literal('concluir-conferencia') }).strict(),
  z.object({ acao: z.literal('recontar-conferencia') }).strict(),
  z.object({ acao: z.literal('reabrir'), motivo }).strict(),
])
export const esquemaLoteSeparacao = z.object({
  operacaoId: chave, vendasIds: z.array(chave).min(2).max(5).refine((ids) => new Set(ids).size === ids.length),
}).strict()
type Acao = z.output<typeof esquemaAcaoMissao>

const camposProduto = { nomeVenda: true, sku: true, codigoBarras: true, controlaEstoque: true, companyId: true } as const
const camposPosicao = {
  id: true, quantidade: true, lote: true, endereco: { select: { codigoCompleto: true, ativo: true, status: true } },
} as const
const incluirMissao = {
  itens: { orderBy: { id: 'asc' }, include: { posicao: { select: camposPosicao } } },
  conferencias: true,
  venda: {
    select: { numero: true, status: true, itens: { select: { produtoId: true, produto: { select: camposProduto } } } },
  },
} satisfies Prisma.MissaoVendaInclude
const osSeparacao = { tipoOperacao: 'separacao' } as const
const osPendente = { status: 'disponivel', responsavelId: null, iniciadoEm: null } as const
const naFila = (companyId: string) => ({
  status: 'paga', missao: null,
  requisicoes: { some: { companyId, ...osSeparacao, ...osPendente }, none: { companyId, ...osSeparacao, NOT: osPendente } },
  OR: [{ expedicao: null }, { expedicao: { saiuEm: null } }],
} satisfies Prisma.VendaCaixaWhereInput)

function somarItens(itens: { produtoId: string; quantidade: Prisma.Decimal }[]) {
  const soma = new Map<string, Prisma.Decimal>()
  for (const item of itens) soma.set(item.produtoId, (soma.get(item.produtoId) ?? zero).plus(item.quantidade))
  return soma
}

const conflito = (mensagem: string) => new ErroDaAplicacao(mensagem, 409)
const negado = () => new ErroDaAplicacao('A ação pertence a outro operador.', 403)

export async function travarVendaMissao(tx: Db, companyId: string, vendaId: string) {
  await tx.$queryRaw`SELECT id FROM "VendaCaixa" WHERE id = ${vendaId} AND "companyId" = ${companyId} FOR UPDATE`
}

async function travarSaldo(tx: Db, companyId: string, produtoId: string) {
  const [saldo] = await tx.$queryRaw<{ qtdFisica: Prisma.Decimal; qtdReservada: Prisma.Decimal; qtdBloqueada: Prisma.Decimal }[]>`
    SELECT "qtdFisica", "qtdReservada", "qtdBloqueada" FROM "EstoqueSaldo"
    WHERE "companyId" = ${companyId} AND "produtoId" = ${produtoId} FOR NO KEY UPDATE
  `
  if (!saldo) throw conflito('Produto sem saldo físico registrado.')
  return saldo
}

async function movimento(tx: Db, identidade: Identidade, produtoId: string, qtd: Prisma.Decimal, acao: 'reserva' | 'estorno' | 'saida') {
  const { companyId, vendaId, usuarioId } = identidade
  await servicoDeEstoque.registrarMovimentoEstoque({
    companyId, produtoId, usuarioId, quantidade: qtd.toNumber(),
    dimensao: acao === 'saida' ? 'fisico' : 'reserva', tipoMovimento: 'venda_' + acao,
    origem: 'missao_venda', origemId: vendaId, chaveIdempotencia: `missao:${vendaId}:${produtoId}:${acao}`,
  }, tx)
}

type Historico = { acao: string; motivo?: string; itemId?: string; produtoId?: string; quantidade?: Prisma.Decimal; operacaoId?: string }
async function evento(tx: Db, identidade: Identidade, historico: Historico) {
  await tx.missaoVendaEvento.create({ data: { ...identidade, ...historico } })
}

async function assumir(tx: Db, identidade: Identidade, lote?: { loteId: string; caixaLote: number }) {
  const { companyId, vendaId, usuarioId } = identidade
  const venda = await tx.vendaCaixa.findFirst({
    where: { id: vendaId, companyId, status: 'paga', orcamento: { companyId, pedidoVenda: { is: { companyId } } } },
    select: { missao: { select: { separadorId: true } }, expedicao: { select: { saiuEm: true } },
      itens: { select: { produtoId: true, quantidade: true, produto: { select: camposProduto } } } },
  })
  if (!venda) throw new ErroDaAplicacao('Venda paga não encontrada.', 404)
  if (!lote && venda.missao?.separadorId === usuarioId) return
  if (venda.missao || venda.expedicao?.saiuEm) throw conflito('Pedido indisponível para nova missão.')

  const ordens = await tx.$queryRaw<{ produtoId: string | null; quantidade: Prisma.Decimal | null; status: string; responsavelId: string | null; iniciadoEm: Date | null }[]>`
    SELECT "produtoId", quantidade, status, "responsavelId", "iniciadoEm" FROM "RequisicaoWms"
    WHERE "companyId" = ${companyId} AND "vendaCaixaId" = ${vendaId} AND "tipoOperacao" = 'separacao'
    FOR UPDATE
  `
  const esperado = somarItens(venda.itens)
  if (!esperado.size || ordens.length !== esperado.size || ordens.some((ordem) =>
    !ordem.produtoId || !ordem.quantidade?.eq(esperado.get(ordem.produtoId) ?? zero) ||
    ordem.status !== osPendente.status || ordem.responsavelId || ordem.iniciadoEm
  ) || new Set(ordens.map((ordem) => ordem.produtoId)).size !== esperado.size) {
    throw conflito('As requisições do pedido já foram iniciadas ou precisam de revisão.')
  }
  const produtos = new Map(venda.itens.map((item) => [item.produtoId, item.produto]))
  await tx.missaoVenda.create({ data: { companyId, vendaId, status: 'separando', separadorId: usuarioId, ...lote } })
  const linhas: Prisma.MissaoVendaItemCreateManyInput[] = []
  for (const [produtoId, qtd] of [...esperado].sort(([a], [b]) => a.localeCompare(b))) {
    const produto = produtos.get(produtoId)
    if (!produto || produto.companyId !== companyId || !qtd.gt(0)) throw conflito('Confira os itens do pedido.')
    if (!produto.controlaEstoque) {
      linhas.push({ companyId, vendaId, produtoId, quantidade: qtd, enderecoLido: true })
      continue
    }
    const saldo = await travarSaldo(tx, companyId, produtoId)
    if (saldo.qtdFisica.minus(saldo.qtdReservada).minus(saldo.qtdBloqueada).lt(qtd)) {
      throw conflito(`Saldo disponível insuficiente: ${produto.nomeVenda}.`)
    }
    const posicoes = await tx.estoquePosicao.findMany({
      where: { companyId, produtoId, quantidade: { gt: 0 }, endereco: { ativo: true, status: 'ativo' } },
      orderBy: [{ endereco: { sequencia: 'asc' } }, { endereco: { codigoCompleto: 'asc' } }, { lote: 'asc' }],
      select: { id: true, quantidade: true },
    })
    const reservas = await tx.missaoVendaItem.groupBy({
      by: ['posicaoId'], where: { companyId, produtoId, posicaoId: { not: null }, missao: { status: { not: 'expedida' } } },
      _sum: { quantidade: true },
    })
    const porPosicao = new Map(reservas.map((r) => [r.posicaoId, r._sum.quantidade ?? zero]))
    let restante = qtd
    for (const posicao of posicoes) {
      const alocar = Prisma.Decimal.min(restante, posicao.quantidade.minus(porPosicao.get(posicao.id) ?? zero))
      if (alocar.lte(0)) continue
      linhas.push({ companyId, vendaId, produtoId, posicaoId: posicao.id, quantidade: alocar })
      restante = restante.minus(alocar)
      if (restante.isZero()) break
    }
    if (restante.gt(0)) throw conflito(`Saldo confirmado em endereço insuficiente: ${produto.nomeVenda}.`)
    await movimento(tx, identidade, produtoId, qtd, 'reserva')
  }
  await tx.missaoVendaItem.createMany({ data: linhas })
  await evento(tx, identidade, { acao: 'assumir' })
}

async function travarConvocacoes(companyId: string, tx: Db) {
  await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtextextended(${companyId}, 2689030))`
}

export async function assumirLote(companyId: string, usuarioId: string, entrada: z.output<typeof esquemaLoteSeparacao>) {
  return clientePrisma.$transaction(async (tx) => {
    await travarConvocacoes(companyId, tx)
    const anterior = await tx.loteSeparacaoVenda.findUnique({
      where: { companyId_operacaoId: { companyId, operacaoId: entrada.operacaoId } },
      include: { missoes: { orderBy: { caixaLote: 'asc' }, select: { vendaId: true } } },
    })
    if (anterior) {
      if (anterior.separadorId !== usuarioId || anterior.missoes.length !== entrada.vendasIds.length ||
          anterior.missoes.some((m, i) => m.vendaId !== entrada.vendasIds[i])) throw conflito('Operação já usada para outro lote.')
      return { id: anterior.id }
    }
    const ofertada = await tx.convocacaoMissaoVenda.findFirst({
      where: { companyId, estado: 'ofertada', venceEm: { gt: new Date() },
        OR: [{ separadorId: usuarioId }, { vendaId: { in: entrada.vendasIds } },
          { outrosPedidos: { some: { companyId, vendaId: { in: entrada.vendasIds } } } }],
      }, select: { id: true },
    })
    if (ofertada) throw conflito('Há uma convocação aberta para o separador ou para um dos pedidos.')
    const nasMaos = await tx.missaoVenda.findFirst({
      where: { companyId, separadorId: usuarioId, status: { in: ['separando', 'pausada', 'falta', 'divergencia'] } },
      select: { vendaId: true },
    })
    if (nasMaos) throw conflito('Conclua a separação atual antes de iniciar outro lote.')
    for (const vendaId of [...entrada.vendasIds].sort()) await travarVendaMissao(tx, companyId, vendaId)
    const lote = await tx.loteSeparacaoVenda.create({ data: { companyId, separadorId: usuarioId, operacaoId: entrada.operacaoId } })
    for (const [i, vendaId] of entrada.vendasIds.entries()) {
      await assumir(tx, { companyId, usuarioId, vendaId }, { loteId: lote.id, caixaLote: i + 1 })
    }
    return { id: lote.id }
  }, { timeout: 25000 })
}

const incluirConvocacao = {
  id: true, venceEm: true, venda: { select: { id: true, numero: true } },
  outrosPedidos: { orderBy: { caixa: 'asc' }, select: { venda: { select: { id: true, numero: true } } } },
} satisfies Prisma.ConvocacaoMissaoVendaSelect

export async function buscarConvocacao(companyId: string, usuarioId: string, agrupar: boolean) {
  return clientePrisma.$transaction(async (tx) => {
    await travarConvocacoes(companyId, tx)
    const agora = new Date()
    await tx.convocacaoMissaoVenda.updateMany({
      where: { companyId, estado: 'ofertada', venceEm: { lte: agora } },
      data: { estado: 'expirada', encerradaEm: agora },
    })
    const pendente = await tx.convocacaoMissaoVenda.findFirst({
      where: { companyId, separadorId: usuarioId, estado: 'ofertada' }, select: incluirConvocacao,
    })
    if (pendente) return { convocacao: pendente }
    const trabalhando = await tx.missaoVenda.findFirst({
      where: { companyId, separadorId: usuarioId, status: { in: ['separando', 'pausada', 'falta', 'divergencia'] } },
      select: { vendaId: true },
    })
    if (trabalhando) return { convocacao: null }
    const indisponiveis = { OR: [
      { companyId, estado: 'ofertada' },
      { companyId, separadorId: usuarioId, estado: { in: ['recusada', 'expirada'] },
        encerradaEm: { gte: new Date(agora.getTime() - 120000) } },
    ] } satisfies Prisma.ConvocacaoMissaoVendaWhereInput
    const candidatas = await tx.vendaCaixa.findMany({
      where: { companyId, ...naFila(companyId), orcamento: { companyId, pedidoVenda: { is: { companyId } } },
        convocacoesWms: { none: indisponiveis },
        itensConvocacaoWms: { none: { companyId, convocacao: indisponiveis } },
      },
      orderBy: [{ pagaEm: 'asc' }, { id: 'asc' }], take: 30,
      select: { id: true, requisicoes: { where: { companyId, ...osSeparacao }, orderBy: { prioridade: 'asc' },
        take: 1, select: { prioridade: true },
      }, _count: { select: { itens: true } } },
    })
    candidatas.sort((a, b) => (a.requisicoes[0]?.prioridade ?? 3) - (b.requisicoes[0]?.prioridade ?? 3))
    const escolhida = candidatas[0]
    if (!escolhida) return { convocacao: null }
    const demais = agrupar && escolhida._count.itens <= 3
      ? candidatas.slice(1).filter((v) => v._count.itens > 0 && v._count.itens <= 3).slice(0, 2)
      : []
    const convocacao = await tx.convocacaoMissaoVenda.create({
      data: { companyId, vendaId: escolhida.id, separadorId: usuarioId, estado: 'ofertada', venceEm: new Date(agora.getTime() + 45000),
        outrosPedidos: { create: demais.map((pedido, i) => ({ vendaId: pedido.id, caixa: i + 2 })) },
      },
      select: incluirConvocacao,
    })
    return { convocacao }
  })
}

export async function responderConvocacao(companyId: string, usuarioId: string, convocacaoId: string, aceitar: boolean) {
  return clientePrisma.$transaction(async (tx) => {
    await travarConvocacoes(companyId, tx)
    const convocacao = await tx.convocacaoMissaoVenda.findFirst({
      where: { companyId, separadorId: usuarioId, id: convocacaoId },
      include: { venda: { select: { id: true, numero: true } }, outrosPedidos: { orderBy: { caixa: 'asc' } } },
    })
    if (!convocacao) throw new ErroDaAplicacao('Convocação não encontrada.', 404)
    if ((aceitar && convocacao.estado === 'aceita') || (!aceitar && convocacao.estado === 'recusada')) return convocacao.venda
    const agora = new Date()
    if (convocacao.estado !== 'ofertada' || convocacao.venceEm <= agora) throw conflito('Esta convocação não está mais disponível.')
    if (aceitar) {
      const vendas = [convocacao.vendaId, ...convocacao.outrosPedidos.map((i) => i.vendaId)]
      for (const vendaId of [...vendas].sort()) await travarVendaMissao(tx, companyId, vendaId)
      const lote = vendas.length > 1
        ? await tx.loteSeparacaoVenda.create({ data: { companyId, separadorId: usuarioId, operacaoId: convocacao.id } })
        : null
      for (const [i, vendaId] of vendas.entries()) {
        await assumir(tx, { companyId, vendaId, usuarioId }, lote ? { loteId: lote.id, caixaLote: i + 1 } : undefined)
      }
    }
    await tx.convocacaoMissaoVenda.update({
      where: { id: convocacao.id }, data: { estado: aceitar ? 'aceita' : 'recusada', encerradaEm: agora },
    })
    return convocacao.venda
  }, { timeout: 25000 })
}

export async function listarMissoes(companyId: string, usuarioId: string, contexto: 'missao' | 'conferencia', pagina: number, supervisor: boolean) {
  const separacao = contexto === 'missao'
  const ofertaAtiva = { companyId, estado: 'ofertada', venceEm: { gt: new Date() } }
  const fila: Prisma.VendaCaixaWhereInput = {
    ...naFila(companyId), convocacoesWms: { none: ofertaAtiva },
    itensConvocacaoWms: { none: { companyId, convocacao: ofertaAtiva } },
  }
  const emAndamento: Prisma.VendaCaixaWhereInput = { missao: separacao
    ? { status: { in: ['separando', 'pausada', 'falta', 'divergencia'] }, ...(supervisor ? {} : { separadorId: usuarioId }) }
    : { OR: [
        { status: 'conferencia', separadorId: { not: usuarioId } },
        { status: 'conferindo', conferenteId: usuarioId },
      ] } }
  const where = {
    companyId, status: 'paga', orcamento: { companyId, pedidoVenda: { is: { companyId } } },
    ...(separacao ? { OR: [emAndamento, fila] } : emAndamento),
  }
  const tamanho = 30
  const [vendas, total] = await clientePrisma.$transaction([
    clientePrisma.vendaCaixa.findMany({
      where, orderBy: [{ missao: { createdAt: 'asc' } }, { pagaEm: 'asc' }, { id: 'asc' }],
      skip: (pagina - 1) * tamanho, take: tamanho,
      select: { id: true, numero: true, missao: { select: { status: true, separadorId: true, conferenteId: true, loteId: true, caixaLote: true } } },
    }),
    clientePrisma.vendaCaixa.count({ where }),
  ], { isolationLevel: 'RepeatableRead' })
  return { total, tamanho, vendas: vendas.map(({ missao, ...venda }) => ({
    ...venda, status: missao?.status ?? 'disponivel', minha: missao?.[separacao ? 'separadorId' : 'conferenteId'] === usuarioId,
    loteId: missao?.loteId ?? null, caixaLote: missao?.caixaLote ?? null,
  })) }
}

export async function detalharMissao(identidade: Identidade, contexto: 'missao' | 'conferencia', supervisor: boolean) {
  const { companyId, vendaId, usuarioId } = identidade
  const missao = await clientePrisma.missaoVenda.findUnique({ where: { companyId_vendaId: { companyId, vendaId } }, include: incluirMissao })
  if (!missao || missao.venda.status !== 'paga') throw new ErroDaAplicacao('Missão não encontrada.', 404)
  const campos = { status: missao.status, numero: missao.venda.numero, area: missao.area, volumes: missao.volumes,
    ...(missao.loteId ? { loteId: missao.loteId, caixaLote: missao.caixaLote } : {}),
  }
  if (contexto === 'conferencia') {
    if (missao.conferenteId !== usuarioId) throw negado()
    const produtos = await clientePrisma.produto.findMany({
      where: { companyId, id: { in: missao.conferencias.map((i) => i.produtoId) } },
      select: { id: true, nomeVenda: true },
    })
    const nomes = new Map(produtos.map((i) => [i.id, i.nomeVenda]))
    return { ...campos, contagem: missao.conferencias.map((i) => ({
      produto: nomes.get(i.produtoId), produtoId: i.produtoId, quantidade: i.quantidade,
    })) }
  }
  if (missao.separadorId !== usuarioId && !supervisor) throw negado()
  const nomes = new Map(missao.venda.itens.map((i) => [i.produtoId, i.produto.nomeVenda]))
  return { ...campos, itens: missao.itens.map((i) => ({
    id: i.id, produto: nomes.get(i.produtoId), quantidade: i.quantidade, separada: i.separada,
    enderecoLido: i.enderecoLido, endereco: i.posicao?.endereco.codigoCompleto, lote: i.posicao?.lote,
  })).sort((a, b) => (a.endereco ?? '').localeCompare(b.endereco ?? '') || (a.lote ?? '').localeCompare(b.lote ?? '')) }
}

export async function executarAcaoMissao(identidade: Identidade, entrada: Acao, supervisor: boolean) {
  const { companyId, vendaId, usuarioId } = identidade
  return clientePrisma.$transaction(async (tx) => {
    if (entrada.acao === 'assumir') {
      await travarConvocacoes(companyId, tx)
      const oferta = await tx.convocacaoMissaoVenda.findFirst({
        where: { companyId, estado: 'ofertada', venceEm: { gt: new Date() }, OR: [
          { vendaId }, { separadorId: usuarioId }, { outrosPedidos: { some: { companyId, vendaId } } },
        ] },
        select: { id: true },
      })
      if (oferta) throw conflito('Existe uma convocação aberta. Atualize a fila ou responda à sua convocação.')
    }
    await travarVendaMissao(tx, companyId, vendaId)
    if (entrada.acao === 'assumir') return assumir(tx, identidade)
    const where = { companyId_vendaId: { companyId, vendaId } }
    const missao = await tx.missaoVenda.findUnique({ where, include: incluirMissao })
    if (!missao || missao.venda.status !== 'paga') throw new ErroDaAplicacao('Missão não encontrada.', 404)
    const historico: Historico = { acao: entrada.acao, ...('motivo' in entrada ? { motivo: entrada.motivo } : {}) }
    const registrarStatus = async (status: string, extra: Prisma.MissaoVendaUncheckedUpdateInput = {}) => {
      await tx.missaoVenda.update({ where, data: { ...extra, status } })
    }
    const exigirStatus = (status: string) => {
      if (missao.status !== status) throw conflito('A missão mudou de etapa. Atualize a tela.')
    }

    if (entrada.acao === 'reabrir') {
      if (!supervisor) throw negado()
      if (missao.status !== 'falta' && missao.status !== 'divergencia' && missao.status !== 'pausada') {
        throw conflito('Somente missões pausadas ou com ocorrência podem ser reabertas.')
      }
      await tx.missaoVendaContagem.deleteMany({ where: { companyId, vendaId } })
      await tx.missaoVendaItem.updateMany({ where: { companyId, vendaId }, data: { separada: zero, enderecoLido: false } })
      await tx.missaoVendaItem.updateMany({ where: { companyId, vendaId, posicaoId: null }, data: { enderecoLido: true } })
      await registrarStatus('separando', { conferenteId: null, volumes: null, area: null })
      return evento(tx, identidade, historico)
    }
    if (entrada.acao === 'iniciar-conferencia') {
      if (missao.separadorId === usuarioId) throw negado()
      exigirStatus('conferencia')
      await registrarStatus('conferindo', { conferenteId: usuarioId })
      return evento(tx, identidade, historico)
    }
    if (entrada.acao === 'recontar-conferencia') {
      if (missao.conferenteId !== usuarioId) throw negado()
      exigirStatus('divergencia')
      await tx.missaoVendaContagem.deleteMany({ where: { companyId, vendaId } })
      await registrarStatus('conferindo')
      return evento(tx, identidade, historico)
    }
    const conferindo = entrada.acao === 'conferir' || entrada.acao === 'concluir-conferencia'
    if ((conferindo ? missao.conferenteId : missao.separadorId) !== usuarioId) throw negado()
    if ('operacaoId' in entrada) {
      const repetida = await tx.missaoVendaEvento.findFirst({ where: { companyId, vendaId, operacaoId: entrada.operacaoId } })
      if (repetida) {
        if (repetida.acao !== entrada.acao || repetida.usuarioId !== usuarioId || repetida.motivo !== entrada.codigo ||
            !repetida.quantidade?.eq(entrada.quantidade) || (entrada.acao === 'separar' && repetida.itemId !== entrada.itemId)) {
          throw conflito('Este identificador já foi usado em outra leitura.')
        }
        return
      }
      Object.assign(historico, { operacaoId: entrada.operacaoId, quantidade: entrada.quantidade, motivo: entrada.codigo })
    }
    if (entrada.acao === 'retomar') {
      exigirStatus('pausada')
      await registrarStatus('separando')
    } else if (conferindo) {
      exigirStatus('conferindo')
      if (entrada.acao === 'conferir') {
        const produto = await resolverCodigoLeitura(tx, companyId, entrada.codigo)
        const quantidade = unidadesDaLeitura(entrada.quantidade, produto.multiplicador)
        const anterior = missao.conferencias.find((i) => i.produtoId === produto.id)?.quantidade ?? zero
        if (anterior.plus(quantidade).gte('100000000000000')) throw conflito('Quantidade acima do limite da conferência.')
        historico.produtoId = produto.id
        await tx.missaoVendaContagem.upsert({
          where: { companyId_vendaId_produtoId: { companyId, vendaId, produtoId: produto.id } },
          create: { companyId, vendaId, produtoId: produto.id, quantidade },
          update: { quantidade: { increment: quantidade } },
        })
      } else {
        const esperado = somarItens(missao.itens)
        const contado = somarItens(missao.conferencias)
        const confere = esperado.size === contado.size && [...esperado].every(([id, qtd]) => contado.get(id)?.eq(qtd))
        historico.acao = confere ? 'liberar' : 'divergencia'
        await registrarStatus(confere ? 'liberada' : 'divergencia')
      }
    } else {
      exigirStatus('separando')
      if (entrada.acao === 'pausar') await registrarStatus('pausada')
      if (entrada.acao === 'encaminhar') {
        if (!missao.itens.every((item) => item.separada.eq(item.quantidade))) throw conflito('Ainda há itens para separar.')
        await registrarStatus('conferencia', { volumes: entrada.volumes, area: entrada.area })
      }
      if ('itemId' in entrada) {
        const item = missao.itens.find((i) => i.id === entrada.itemId)
        if (!item) throw new ErroDaAplicacao('Item da missão não encontrado.', 404)
        historico.itemId = item.id
        historico.produtoId = item.produtoId
        if (entrada.acao === 'falta') await registrarStatus('falta')
        if (entrada.acao === 'endereco') {
          if (!item.posicao || item.posicao.endereco.codigoCompleto.trim().toUpperCase() !== entrada.codigo.toUpperCase() ||
              !item.posicao.endereco.ativo || item.posicao.endereco.status !== 'ativo') throw conflito('Endereço diferente ou bloqueado.')
          await tx.missaoVendaItem.update({ where: { id: item.id }, data: { enderecoLido: true } })
        }
        if (entrada.acao === 'separar') {
          if (!item.enderecoLido || (item.posicao && (!item.posicao.endereco.ativo || item.posicao.endereco.status !== 'ativo'))) {
            throw conflito('Confira o endereço ativo antes de ler o produto.')
          }
          const produto = await resolverCodigoLeitura(tx, companyId, entrada.codigo)
          if (produto.id !== item.produtoId) throw conflito('O código lido pertence a outro produto.')
          const total = item.separada.plus(unidadesDaLeitura(entrada.quantidade, produto.multiplicador))
          if (total.gt(item.quantidade)) throw conflito('Quantidade acima do saldo a separar neste item.')
          await tx.missaoVendaItem.update({ where: { id: item.id }, data: { separada: total } })
        }
      }
    }
    await evento(tx, identidade, historico)
  }, { timeout: 15000 })
}

function unidadesDaLeitura(quantidade: Prisma.Decimal, multiplicador: Prisma.Decimal) {
  const unidades = quantidade.mul(multiplicador)
  if (!unidades.gt(0) || unidades.decimalPlaces() > 4) throw conflito('Quantidade lida incompatível com a embalagem.')
  return unidades
}

async function resolverCodigoLeitura(tx: Db, companyId: string, leitura: string) {
  const barras = { in: [...new Set([leitura, ...variantesCodigoBarrasParaBusca(leitura)])], mode: 'insensitive' as const }
  const [unidades, embalagens] = await Promise.all([
    tx.produto.findMany({ where: { companyId, OR: [
      { sku: { equals: leitura, mode: 'insensitive' } }, { codigoBarras: barras },
    ] }, take: 2, select: { id: true } }),
    tx.produtoEmbalagemMaster.findMany({ where: { produto: { companyId }, codigoBarras: barras },
      take: 2, select: { produtoId: true, quantidade: true },
    }),
  ])
  const resultados = [
    ...unidades.map((p) => ({ id: p.id, multiplicador: new Prisma.Decimal(1) })),
    ...embalagens.map((p) => ({ id: p.produtoId, multiplicador: p.quantidade })),
  ]
  const [resolvido] = resultados
  if (resultados.length !== 1 || !resolvido.multiplicador.gt(0)) {
    throw conflito('Código de produto ou embalagem desconhecido, inválido ou ambíguo nesta empresa.')
  }
  return resolvido
}

export async function expedirMissao(tx: Db, identidade: Identidade) {
  const { companyId, vendaId } = identidade
  const where = { companyId_vendaId: { companyId, vendaId } }
  const missao = await tx.missaoVenda.findUnique({ where, include: incluirMissao })
  if (!missao) return
  if (missao.status !== 'liberada') throw conflito('A missão precisa estar liberada pela conferência.')
  const enderecados = missao.itens.filter((item) => item.posicaoId !== null)
  const totais = [...somarItens(enderecados)].sort(([a], [b]) => a.localeCompare(b))
  for (const [produtoId] of totais) await travarSaldo(tx, companyId, produtoId)
  await tx.missaoVenda.update({ where, data: { status: 'expedida' } })
  for (const item of enderecados) {
    const posicao = await tx.estoquePosicao.findFirst({ where: { id: item.posicaoId!, companyId }, select: camposPosicao })
    if (!posicao || posicao.quantidade.lt(item.quantidade) || !posicao.endereco.ativo || posicao.endereco.status !== 'ativo') {
      throw conflito('Confira o saldo e a situação do endereço antes de expedir.')
    }
    const atual = posicao.quantidade.minus(item.quantidade)
    await tx.estoquePosicao.update({ where: { id: posicao.id }, data: { quantidade: atual } })
    await tx.estoquePosicaoMovimento.create({ data: {
      companyId, posicaoId: posicao.id, operacaoId: item.id, anterior: posicao.quantidade, quantidade: atual,
      motivo: 'Saída de missão de separação', usuarioId: identidade.usuarioId,
    } })
  }
  for (const [produtoId, qtd] of totais) {
    await movimento(tx, identidade, produtoId, qtd.negated(), 'estorno')
    await movimento(tx, identidade, produtoId, qtd.negated(), 'saida')
  }
  await evento(tx, identidade, { acao: 'expedir' })
}

export async function indicadoresMissoes(companyId: string, dias: number) {
  const inicio = new Date(Date.now() - dias * 86_400_000)
  return clientePrisma.$transaction(async (tx) => {
    const estoque = await tx.missaoVenda.groupBy({
      by: ['status'], orderBy: { status: 'asc' }, where: { companyId, status: { not: 'expedida' } }, _count: { _all: true },
    })
    const eventos = await tx.missaoVendaEvento.groupBy({
      by: ['acao'], orderBy: { acao: 'asc' },
      where: { companyId, createdAt: { gte: inicio }, acao: { in: ['assumir', 'falta', 'divergencia', 'liberar', 'expedir'] } },
      _count: { _all: true },
    })
    return {
      inicio, emAndamento: estoque.map((linha) => ({ status: linha.status, quantidade: linha._count._all })),
      eventos: eventos.map((linha) => ({ acao: linha.acao, quantidade: linha._count._all })),
    }
  }, { isolationLevel: 'RepeatableRead' })
}
