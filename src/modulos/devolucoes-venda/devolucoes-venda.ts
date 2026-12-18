import { createHash, randomUUID } from 'node:crypto'
import { Prisma } from '@prisma/client'
import { z } from 'zod'
import { clientePrisma } from '../../compartilhado/banco-dados/cliente-prisma.js'
import { ErroDaAplicacao } from '../../compartilhado/erros/ErroDaAplicacao.js'
import { alocarProximoCodigo } from '../contas-a-pagar/repositorio-contas-a-pagar.js'
import { servicoDeEstoque } from '../estoque/servico-estoque.js'
import { travarVendaMissao } from '../missoes-venda/missoes-venda.js'
import { travarCaixaDaEmpresa } from '../vendas-caixa/repositorio-vendas-caixa.js'
import { fotoDevolucaoEsquema, lerFotoDevolucao, removerFotoDevolucao, salvarFotoDevolucao, validarFotoDevolucao } from './foto-devolucao.js'

type Db = Prisma.TransactionClient
export type AutorDevolucao = { companyId: string; usuarioId: string }
const id = z.string().uuid()
const qt = z.string().regex(/^\d{1,9}([.,]\d{1,4})?$/).transform((v) => new Prisma.Decimal(v.replace(',', '.'))).refine((v) => v.gt(0))
const motivo = z.string().trim().min(3).max(300)
const dia = (data: string) => new Date(data + 'T00:00:00Z')
const hojeLocal = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' })
const hash = (valor: unknown) => createHash('sha256').update(JSON.stringify(valor)).digest('hex')
const zero = new Prisma.Decimal(0)
const conflito = (mensagem: string) => new ErroDaAplicacao(mensagem, 409)
const ausente = () => new ErroDaAplicacao('Devolução não encontrada.', 404)
const pagas = new Set(['dinheiro', 'pix', 'cartao_debito', 'cartao_credito'])
const formasAceitas = [...pagas, 'credito_cliente']
const partes = z.object({ pedidoItemId: id, quantidade: qt }).strict()
export const solicitarEsquema = z.object({
  vendaId: id, operacaoId: id, motivo, itens: z.array(partes).min(1).max(100),
}).strict().refine((v) => new Set(v.itens.map((i) => i.pedidoItemId)).size === v.itens.length)
export const cancelarEsquema = z.object({ motivo }).strict()
export const bipEsquema = z.object({ itemId: id, codigo: z.string().trim().min(1).max(128), quantidade: qt, operacaoId: id }).strict()
export const qualidadeEsquema = z.object({
  itemId: id, condicao: z.enum(['revenda', 'avariada']), foto: fotoDevolucaoEsquema,
  destinoCodigo: z.string().trim().min(1).max(120).nullable(), lote: z.string().trim().max(80).nullable(),
}).strict()
export const receberEsquema = z.object({
  restituicao: z.enum(['reembolso', 'credito']).optional(),
  creditoConferido: z.string().regex(/^\d{1,16}(\.\d{1,2})?$/).optional(),
  operacaoId: id, planoFinanceiroId: id.optional(), vencimento: z.string().regex(/^20\d{2}-\d{2}-\d{2}$/)
    .refine((v) => Number.isFinite(dia(v).getTime()) && dia(v).toISOString().slice(0, 10) === v).optional(),
}).strict()

const produto = {
  companyId: true, id: true, sku: true, codigoBarras: true, controlaEstoque: true,
} as const
const itensPedido = {
  id: true, descricao: true, codigo: true, quantidade: true, unidade: true, total: true, produto: { select: produto },
} as const
const vendaCampos = {
  id: true, numero: true, clienteNome: true, formaPagamento: true, status: true,
  pagamentos: { select: { id: true, forma: true, valor: true, contaReceber: { select: { pessoaId: true } } } },
  expedicao: { select: { saiuEm: true } },
  orcamento: { select: { companyId: true, cnpj: true, pedidoVenda: {
    select: { companyId: true, numero: true, id: true, descontoTotal: true, totalSt: true, itens: { select: itensPedido, orderBy: { ordem: 'asc' } } },
  } } },
} satisfies Prisma.VendaCaixaSelect
const elegivel = {
  status: 'paga', expedicao: { saiuEm: { not: null } },
  OR: [{ formaPagamento: { in: [...pagas] }, pagamentos: { none: {} } }, {
    pagamentos: { some: {}, every: { forma: { in: formasAceitas } } },
  }],
} satisfies Prisma.VendaCaixaWhereInput

async function lerVenda(tx: Db, companyId: string, vendaId: string) {
  const venda = await tx.vendaCaixa.findFirst({ where: { id: vendaId, companyId }, select: vendaCampos })
  if (!venda) throw new ErroDaAplicacao('Venda não encontrada.', 404)
  const pedido = venda.orcamento?.pedidoVenda
  const formas = venda.pagamentos.length ? venda.pagamentos.map((p) => p.forma) : [venda.formaPagamento ?? '']
  if (venda.status !== 'paga' || !venda.expedicao?.saiuEm || !formas.every((forma) => formasAceitas.includes(forma)) ||
      venda.orcamento?.companyId !== companyId || pedido?.companyId !== companyId) {
    throw conflito('Selecione uma venda expedida e paga por dinheiro, Pix, cartão ou crédito do cliente.')
  }
  if (pedido.descontoTotal.gt(0) || pedido.totalSt.gt(0)) {
    throw conflito('Este pedido exige conferência fiscal do desconto geral ou da substituição tributária.')
  }
  return { venda, pedido, documento: venda.orcamento?.cnpj.replace(/\D/g, '') ?? '' }
}

async function calcularRestituicao(tx: Db, companyId: string, registro: Pick<Registro, 'status' | 'vendaId' | 'valorTotal' | 'creditoRestituido'>,
  pagamentos: Awaited<ReturnType<typeof lerVenda>>['venda']['pagamentos']) {
  const pagamento = pagamentos.find((p) => p.forma === 'credito_cliente')
  if (!pagamento) return { pagamento, credito: zero, financeiro: registro.valorTotal }
  if (registro.status === 'recebida') {
    return { pagamento, credito: registro.creditoRestituido, financeiro: registro.valorTotal.minus(registro.creditoRestituido) }
  }
  const totalPago = pagamentos.reduce((soma, parte) => soma.plus(parte.valor), zero)
  const { _sum: anterior } = await tx.devolucaoVenda.aggregate({
    where: { companyId, vendaId: registro.vendaId, status: 'recebida' }, _sum: { valorTotal: true, creditoRestituido: true },
  })
  const acumulado = (anterior.valorTotal ?? zero).plus(registro.valorTotal)
  if (acumulado.gt(totalPago)) throw conflito('O total da devolução excede o valor pago pela venda.')
  // O rateio acumulado usa centavos inteiros para fechar o valor mesmo em devoluções de um centavo.
  const centavos = (valor: Prisma.Decimal) => BigInt(valor.mul(100).toFixed(0))
  const divisor = centavos(totalPago)
  const proporcional = (2n * centavos(acumulado) * centavos(pagamento.valor) + divisor) / (2n * divisor)
  const credito = new Prisma.Decimal(proporcional.toString()).div(100).minus(anterior.creditoRestituido ?? zero)
  if (credito.lt(0) || credito.gt(registro.valorTotal)) throw conflito('O histórico de restituições precisa ser conferido.')
  return { pagamento, credito, financeiro: registro.valorTotal.minus(credito) }
}

export async function preverRestituicao(companyId: string, id: string) {
  return clientePrisma.$transaction(async (tx) => {
    const registro = await tx.devolucaoVenda.findUnique({ where: { companyId_id: { companyId, id } } })
    if (!registro) throw ausente()
    const { venda } = await lerVenda(tx, companyId, registro.vendaId)
    const valores = await calcularRestituicao(tx, companyId, registro, venda.pagamentos)
    return { usaCreditoDaVenda: !!valores.pagamento, credito: valores.credito, financeiro: valores.financeiro }
  }, { isolationLevel: 'RepeatableRead' })
}

async function restaurarCredito(tx: Db, companyId: string, devolucaoId: string, pagamentoId: string, pessoaId: string, valor: Prisma.Decimal) {
  let restante = valor
  const usos = await tx.creditoClienteUso.findMany({ where: { companyId, pagamentoId }, orderBy: { tituloId: 'asc' }, include: {
    restituicoes: { select: { valor: true } },
    titulo: { select: { id: true, status: true, tipo: true, origem: true, pessoaId: true, parcelas: { where: { numeroParcela: 1 }, take: 1 } } },
  } })
  for (const uso of usos) {
    if (restante.isZero()) break
    const jaRestituido = uso.restituicoes.reduce((s, r) => s.plus(r.valor), zero)
    const parte = Prisma.Decimal.min(restante, uso.valor.minus(jaRestituido))
    if (parte.lte(0)) continue
    const parcela = uso.titulo.parcelas[0]
    if (!parcela || parcela.valorPago.lt(parte) || uso.titulo.pessoaId !== pessoaId || uso.titulo.tipo !== 'credito' || uso.titulo.origem !== 'devolucao_venda' ||
        !['pago', 'parcial'].includes(uso.titulo.status)) throw conflito('O título de crédito original precisa ser conferido.')
    const pago = parcela.valorPago.minus(parte)
    await tx.contaPagarParcela.update({ where: { id: parcela.id, contaPagarId: uso.tituloId }, data: {
      valorPago: pago, status: pago.isZero() ? 'aberta' : 'parcial', pagoEm: null,
    } })
    await tx.contaPagar.update({ where: { companyId_id: { companyId, id: uso.tituloId } }, data: { status: pago.isZero() ? 'aberto' : 'parcial' } })
    await tx.creditoClienteRestituicao.create({ data: { companyId, devolucaoId, pagamentoId, tituloId: uso.tituloId, valor: parte } })
    restante = restante.minus(parte)
  }
  if (restante.gt(0)) throw conflito('O crédito original da venda é insuficiente para esta restituição.')
}

async function devolvido(tx: Db, companyId: string, vendaId: string, ids: string[]) {
  const resultado = await tx.devolucaoVendaItem.groupBy({
    by: ['pedidoItemId'], where: {
      companyId, pedidoItemId: { in: ids }, devolucao: { companyId, vendaId, status: { not: 'cancelada' } },
    }, _sum: { quantidade: true, valor: true },
  })
  return new Map(resultado.map((i) => [i.pedidoItemId, { quantidade: i._sum.quantidade ?? zero, valor: i._sum.valor ?? zero }]))
}

export async function listarVendasDevolucao(companyId: string, busca: string) {
  return clientePrisma.vendaCaixa.findMany({
    where: { companyId, ...elegivel, orcamento: { companyId, pedidoVenda: { is: { companyId } } },
      ...(busca ? { clienteNome: { contains: busca, mode: 'insensitive' } } : {}),
    },
    orderBy: { pagaEm: 'desc' }, take: 50,
    select: { id: true, numero: true, clienteNome: true, orcamento: { select: { pedidoVenda: { select: { numero: true } } } } },
  })
}

export async function verItensDevolucao(companyId: string, vendaId: string) {
  const { pedido } = await lerVenda(clientePrisma, companyId, vendaId)
  const quantidades = await devolvido(clientePrisma, companyId, vendaId, pedido.itens.map((i) => i.id))
  return pedido.itens.map((i) => ({
    id: i.id, descricao: i.descricao, codigo: i.codigo, unidade: i.unidade,
    disponivel: i.quantidade.minus(quantidades.get(i.id)?.quantidade ?? zero),
  }))
}

async function evento(tx: Db, autor: AutorDevolucao, devolucaoId: string, acao: string,
  extra: { observacao?: string; operacaoId?: string; hashOperacao?: string } = {}) {
  await tx.devolucaoVendaEvento.create({ data: { ...autor, devolucaoId, acao, ...extra } })
}

export async function solicitarDevolucao(autor: AutorDevolucao, entrada: z.output<typeof solicitarEsquema>) {
  const { companyId, usuarioId } = autor
  const hashSolicitacao = hash(entrada)
  try {
    return await clientePrisma.$transaction(async (tx) => {
      await travarVendaMissao(tx, companyId, entrada.vendaId)
      const anterior = await tx.devolucaoVenda.findUnique({
        where: { companyId_operacaoId: { companyId, operacaoId: entrada.operacaoId } },
      })
      if (anterior) {
        if (anterior.hashSolicitacao !== hashSolicitacao || anterior.solicitadaPor !== usuarioId) throw conflito('Operação já utilizada.')
        return { id: anterior.id }
      }
      const { pedido } = await lerVenda(tx, companyId, entrada.vendaId)
      const itens = new Map(pedido.itens.map((i) => [i.id, i]))
      const retornos = await devolvido(tx, companyId, entrada.vendaId, entrada.itens.map((i) => i.pedidoItemId))
      const linhas = entrada.itens.map((linha) => {
        const item = itens.get(linha.pedidoItemId)
        const antes = retornos.get(linha.pedidoItemId)
        const acumulado = linha.quantidade.plus(antes?.quantidade ?? zero)
        if (!item || !item.produto || item.produto.companyId !== companyId || acumulado.gt(item.quantidade)) {
          throw conflito('Confira a quantidade disponível para devolução e o produto do pedido.')
        }
        const proporcional = item.total.mul(acumulado).div(item.quantidade).toDecimalPlaces(2)
        return { ...linha, valor: Prisma.Decimal.max(0, proporcional.minus(antes?.valor ?? zero)) }
      })
      const registro = await tx.devolucaoVenda.create({
        data: {
          companyId, vendaId: entrada.vendaId, status: 'solicitada', motivo: entrada.motivo, operacaoId: entrada.operacaoId,
          hashSolicitacao, solicitadaPor: usuarioId, valorTotal: linhas.reduce((s, i) => s.plus(i.valor), zero),
          itens: { createMany: { data: linhas } },
        },
        select: { id: true },
      })
      await evento(tx, autor, registro.id, 'solicitar')
      return registro
    })
  } catch (erro) {
    if (erro instanceof Prisma.PrismaClientKnownRequestError && erro.code === 'P2002') throw conflito('Operação já utilizada.')
    throw erro
  }
}

const ficha = {
  venda: { select: { numero: true, clienteNome: true } },
  itens: { orderBy: { id: 'asc' }, include: { pedidoItem: { select: itensPedido } } },
} satisfies Prisma.DevolucaoVendaInclude

export async function filaDevolucoes(companyId: string, pagina: number, logistica: boolean) {
  const where = { companyId, ...(logistica ? { status: 'solicitada' } : {}) }
  const [lista, total] = await clientePrisma.$transaction([
    clientePrisma.devolucaoVenda.findMany({
      where, take: 25, skip: (pagina - 1) * 25, orderBy: [{ criadaEm: 'desc' }, { id: 'asc' }],
      select: { id: true, status: true, criadaEm: true, venda: ficha.venda, ...(!logistica ? { valorTotal: true } : {}) },
    }),
    clientePrisma.devolucaoVenda.count({ where }),
  ], { isolationLevel: 'RepeatableRead' })
  return { lista, total, porPagina: 25 }
}

export async function detalharDevolucao(companyId: string, id: string, logistica: boolean) {
  const registro = await clientePrisma.devolucaoVenda.findUnique({ where: { companyId_id: { companyId, id } }, include: ficha })
  if (!registro) throw ausente()
  const eventos = await clientePrisma.devolucaoVendaEvento.findMany({
    where: { companyId, devolucaoId: id }, orderBy: { criadaEm: 'desc' }, take: 30,
    select: { id: true, acao: true, criadaEm: true, observacao: true },
  })
  return {
    id: registro.id, status: registro.status, motivo: registro.motivo, venda: registro.venda, eventos,
    ...(!logistica ? { valorTotal: registro.valorTotal, contaPagarId: registro.contaPagarId, creditoRestituido: registro.creditoRestituido } : {}),
    itens: registro.itens.map((i) => ({
      id: i.id, descricao: i.pedidoItem.descricao, codigo: i.pedidoItem.codigo, unidade: i.pedidoItem.unidade, quantidade: i.quantidade,
      conferida: i.conferida, condicao: i.condicao, temFoto: !!i.fotoId, destinoCodigo: i.destinoCodigo, lote: i.lote,
      controlaEstoque: i.pedidoItem.produto?.controlaEstoque ?? false,
      ...(!logistica ? { valor: i.valor } : {}),
    })),
  }
}

async function travarDevolucao(tx: Db, companyId: string, id: string) {
  await tx.$queryRaw`SELECT id FROM "DevolucaoVenda" WHERE "companyId" = ${companyId} AND id = ${id} FOR UPDATE`
  const registro = await tx.devolucaoVenda.findUnique({ where: { companyId_id: { companyId, id } }, include: ficha })
  if (!registro) throw ausente()
  return registro
}

type Registro = Awaited<ReturnType<typeof travarDevolucao>>
const solicitarNova = (d: Registro) => {
  if (d.status !== 'solicitada') throw conflito('A devolução já está encerrada.')
}
function conferirOperador(d: Registro, usuarioId: string) {
  solicitarNova(d)
  if (d.solicitadaPor === usuarioId) throw new ErroDaAplicacao('O conferente precisa ser outro operador.', 403)
  if (d.conferenteId && d.conferenteId !== usuarioId) throw new ErroDaAplicacao('Outro operador está conferindo esta devolução.', 403)
}

export async function cancelarDevolucao(autor: AutorDevolucao, id: string, motivo: string) {
  await clientePrisma.$transaction(async (tx) => {
    const registro = await travarDevolucao(tx, autor.companyId, id)
    solicitarNova(registro)
    await tx.devolucaoVenda.update({ where: { id }, data: { status: 'cancelada' } })
    await evento(tx, autor, id, 'cancelar', { observacao: motivo })
  })
}

export async function conferirItemDevolucao(autor: AutorDevolucao, id: string, entrada: z.output<typeof bipEsquema>) {
  const { companyId, usuarioId } = autor
  await clientePrisma.$transaction(async (tx) => {
    const registro = await travarDevolucao(tx, companyId, id)
    conferirOperador(registro, usuarioId)
    const anterior = await tx.devolucaoVendaEvento.findUnique({
      where: { companyId_devolucaoId_operacaoId: { companyId, devolucaoId: id, operacaoId: entrada.operacaoId } },
    })
    const hashOperacao = hash(entrada)
    if (anterior) {
      if (anterior.usuarioId !== usuarioId || anterior.hashOperacao !== hashOperacao) throw conflito('Leitura já utilizada.')
      return
    }
    const item = registro.itens.find((i) => i.id === entrada.itemId)
    const produto = item?.pedidoItem.produto
    if (!item || !produto || produto.companyId !== companyId) throw ausente()
    const codigo = entrada.codigo.toUpperCase()
    if (![produto.codigoBarras, produto.sku, item.pedidoItem.codigo].some((v) => v?.trim().toUpperCase() === codigo)) {
      throw conflito('O código lido não pertence ao item selecionado.')
    }
    if (item.conferida.plus(entrada.quantidade).gt(item.quantidade)) throw conflito('A quantidade supera a solicitada.')
    await tx.devolucaoVendaItem.update({ where: { id: item.id }, data: { conferida: { increment: entrada.quantidade } } })
    await tx.devolucaoVenda.update({ where: { id }, data: { conferenteId: usuarioId } })
    await evento(tx, autor, id, 'conferir', { operacaoId: entrada.operacaoId, hashOperacao, observacao: item.pedidoItem.descricao.slice(0, 300) })
  })
}

async function buscarEndereco(tx: Db, companyId: string, codigoCompleto: string | null, avariada: boolean) {
  const endereco = codigoCompleto && await tx.enderecoWms.findFirst({
    where: { companyId, codigoCompleto, ativo: true, status: avariada ? 'bloqueado' : 'ativo' }, select: { id: true },
  })
  if (!endereco) throw conflito(avariada ? 'Informe um endereço WMS bloqueado para quarentena.' : 'Informe um endereço WMS ativo para o item.')
  return endereco
}

export async function classificarDevolucao(autor: AutorDevolucao, id: string, entrada: z.output<typeof qualidadeEsquema>) {
  const { companyId, usuarioId } = autor
  const foto = validarFotoDevolucao(entrada.foto)
  const arquivo = { companyId, devolucaoId: id, fotoId: randomUUID() }
  let gravado = false
  try {
    const antiga = await clientePrisma.$transaction(async (tx) => {
      const registro = await travarDevolucao(tx, companyId, id)
      conferirOperador(registro, usuarioId)
      const item = registro.itens.find((i) => i.id === entrada.itemId)
      const produto = item?.pedidoItem.produto
      if (!item || !produto || produto.companyId !== companyId) throw ausente()
      if (!item.conferida.eq(item.quantidade)) throw conflito('Conclua a quantidade antes de registrar a qualidade.')
      if (produto.controlaEstoque) await buscarEndereco(tx, companyId, entrada.destinoCodigo, entrada.condicao === 'avariada')
      await salvarFotoDevolucao(arquivo, foto)
      gravado = true
      await tx.devolucaoVendaItem.update({
        where: { id: item.id }, data: {
          condicao: entrada.condicao, fotoId: arquivo.fotoId, fotoTipo: entrada.foto.mimeType, fotoBytes: foto.length,
          destinoCodigo: produto.controlaEstoque ? entrada.destinoCodigo : null, lote: produto.controlaEstoque ? entrada.lote : null,
        },
      })
      await evento(tx, autor, id, 'classificar', { observacao: item.pedidoItem.descricao.slice(0, 270) + ' · ' + entrada.condicao })
      return item.fotoId
    }, { timeout: 20000 })
    if (antiga) await removerFotoDevolucao({ ...arquivo, fotoId: antiga })
  } catch (erro) {
    if (gravado) {
      const salvo = await clientePrisma.devolucaoVendaItem.findFirst({ where: { companyId, devolucaoId: id, fotoId: arquivo.fotoId } })
      if (!salvo) await removerFotoDevolucao(arquivo)
    }
    throw erro
  }
}

export async function obterFotoDevolucao(companyId: string, id: string, itemId: string) {
  const item = await clientePrisma.devolucaoVendaItem.findFirst({
    where: { companyId, devolucaoId: id, id: itemId }, select: { fotoId: true, fotoTipo: true },
  })
  if (!item?.fotoId || !item.fotoTipo) throw ausente()
  return { tipo: item.fotoTipo, bytes: await lerFotoDevolucao({ companyId, devolucaoId: id, fotoId: item.fotoId }) }
}

async function devolverEstoque(tx: Db, autor: AutorDevolucao, registro: Registro) {
  const { companyId, usuarioId } = autor
  const itens = [...registro.itens].sort((a, b) => (a.pedidoItem.produto?.id ?? '').localeCompare(b.pedidoItem.produto?.id ?? ''))
  for (const item of itens) {
    const produto = item.pedidoItem.produto
    if (!produto || produto.companyId !== companyId) throw conflito('Revise o vínculo do item com o catálogo.')
    if (!produto.controlaEstoque) continue
    const endereco = await buscarEndereco(tx, companyId, item.destinoCodigo, item.condicao === 'avariada')
    const comum = {
      companyId, produtoId: produto.id, tipoMovimento: 'devolucao_venda', quantidade: item.quantidade.toNumber(),
      origem: 'devolucao_venda', origemId: registro.id, usuarioId,
    } as const
    await servicoDeEstoque.registrarMovimentoEstoque({
      ...comum, dimensao: 'fisico', chaveIdempotencia: 'devolucao:' + item.id + ':entrada',
    }, tx)
    if (item.condicao === 'avariada') await servicoDeEstoque.registrarMovimentoEstoque({
      ...comum, dimensao: 'bloqueio', chaveIdempotencia: 'devolucao:' + item.id + ':avaria',
    }, tx)
    const chave = { companyId, produtoId: produto.id, enderecoId: endereco.id, lote: item.lote ?? '' }
    const where = { companyId_produtoId_enderecoId_lote: chave }
    const anterior = await tx.estoquePosicao.findUnique({ where, select: { quantidade: true } })
    const posicao = await tx.estoquePosicao.upsert({
      where, create: { ...chave, quantidade: item.quantidade }, update: { quantidade: { increment: item.quantidade } },
    })
    await tx.estoquePosicaoMovimento.create({ data: {
      companyId, posicaoId: posicao.id, operacaoId: item.id, anterior: anterior?.quantidade ?? zero,
      quantidade: posicao.quantidade, usuarioId, motivo: 'Recebimento de devolução',
    } })
  }
}

export async function confirmarDevolucao(autor: AutorDevolucao, id: string, entrada: z.output<typeof receberEsquema>) {
  const { companyId, usuarioId } = autor
  const hashOperacao = hash(entrada)
  return clientePrisma.$transaction(async (tx) => {
    await travarCaixaDaEmpresa(companyId, tx)
    const vendaAlvo = await tx.devolucaoVenda.findUnique({ where: { companyId_id: { companyId, id } }, select: { vendaId: true } })
    if (!vendaAlvo) throw ausente()
    await travarVendaMissao(tx, companyId, vendaAlvo.vendaId)
    const registro = await travarDevolucao(tx, companyId, id)
    if (registro.status === 'recebida' && registro.recebimentoId === entrada.operacaoId) {
      const anterior = await tx.devolucaoVendaEvento.findFirst({ where: { companyId, devolucaoId: id, acao: 'receber' } })
      if (anterior?.hashOperacao !== hashOperacao || anterior.usuarioId !== usuarioId) throw conflito('Operação já utilizada.')
      return { id, contaPagarId: registro.contaPagarId, creditoRestituido: registro.creditoRestituido }
    }
    conferirOperador(registro, usuarioId)
    if (!registro.itens.every((i) => i.conferida.eq(i.quantidade) && !!i.condicao && !!i.fotoId)) {
      throw conflito('Confira todos os itens e registre a qualidade e a foto antes de receber.')
    }
    const { documento, pedido, venda } = await lerVenda(tx, companyId, registro.vendaId)
    const { credito, financeiro, pagamento } = await calcularRestituicao(tx, companyId, registro, venda.pagamentos)
    if (pagamento && (entrada.creditoConferido === undefined || !credito.eq(entrada.creditoConferido) || entrada.restituicao === 'credito')) {
      throw conflito('A divisão da restituição mudou. Confira os valores atualizados antes de confirmar.')
    }
    const pessoaOriginal = pagamento?.contaReceber.pessoaId
    if (pagamento && !pessoaOriginal) throw conflito('Confira o cliente vinculado ao pagamento original.')
    await devolverEstoque(tx, autor, registro)
    if (pagamento && pessoaOriginal && credito.gt(0)) await restaurarCredito(tx, companyId, id, pagamento.id, pessoaOriginal, credito)
    let contaPagarId: string | null = null
    if (financeiro.gt(0)) {
      const vencimento = entrada.vencimento
      if (!entrada.planoFinanceiroId || !vencimento || vencimento < hojeLocal()) {
        throw conflito('Informe um plano de despesa ativo e a data de vencimento.')
      }
      const plano = await tx.planoFinanceiro.findFirst({
        where: { id: entrada.planoFinanceiroId, companyId, ativo: true, tipo: 'despesa' }, select: { id: true },
      })
      if (!plano) throw conflito('Informe um plano de despesa ativo e a data de vencimento.')
      const cliente = (pessoaOriginal || documento) && await tx.pessoa.findFirst({
        where: { companyId, ...(pessoaOriginal ? { id: pessoaOriginal } : { OR: [{ cpf: documento }, { cnpj: documento }] }),
          papeis: { some: { papel: 'cliente' } } },
        select: { id: true },
      })
      if (!cliente) throw conflito('Cadastre o cliente do pedido com o CPF ou CNPJ antes de gerar o reembolso.')
      const referencia = ('Devolução do pedido ' + pedido.numero).slice(0, 60)
      const codigoTitulo = await alocarProximoCodigo(companyId, tx)
      const titulo = await tx.contaPagar.create({ data: {
        companyId, codigo: codigoTitulo, tipo: entrada.restituicao === 'credito' ? 'credito' : 'duplicata',
        origem: 'devolucao_venda', pessoaId: cliente.id,
        planoFinanceiroId: plano.id, valorTotal: financeiro, dataEmissao: dia(hojeLocal()), numeroDocumento: referencia,
        parcelas: { create: { numeroParcela: 1, vencimento: dia(vencimento), valor: financeiro } },
      }, select: { id: true } })
      contaPagarId = titulo.id
    }
    await tx.devolucaoVenda.update({ where: { id }, data: {
      status: 'recebida', recebidaEm: new Date(), recebimentoId: entrada.operacaoId, conferenteId: usuarioId, contaPagarId, creditoRestituido: credito,
    } })
    await evento(tx, autor, id, 'receber', { operacaoId: entrada.operacaoId, hashOperacao })
    return { id, contaPagarId, creditoRestituido: credito }
  }, { timeout: 20000 })
}
