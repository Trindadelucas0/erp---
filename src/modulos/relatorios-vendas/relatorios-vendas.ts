import { Prisma } from '@prisma/client'
import { z } from 'zod'
import { clientePrisma } from '../../compartilhado/banco-dados/cliente-prisma.js'
import { ErroDaAplicacao } from '../../compartilhado/erros/ErroDaAplicacao.js'
import { acompanhamentoCompras } from '../configuracoes/acompanhamento-compras.js'

type Db = Prisma.TransactionClient
const zero = new Prisma.Decimal(0)
const diaMs = 86400000
const civil = (d: Date) => d.toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' })
const dia = (d: string) => new Date(d + 'T00:00:00Z')
const instante = (d: string) => new Date(d + 'T03:00:00Z')
const somarDias = (d: string, n: number) => new Date(dia(d).getTime() + n * diaMs).toISOString().slice(0, 10)
const data = z.string().regex(/^20\d\d-\d\d-\d\d$/).refine((v) =>
  Number.isFinite(dia(v).getTime()) && dia(v).toISOString().slice(0, 10) === v)
export const periodoVendas = z.object({ inicio: data, fim: data }).refine((v) =>
  v.inicio <= v.fim && dia(v.fim).getTime() - dia(v.inicio).getTime() <= 366 * diaMs)
export const competenciaComissao = z.string().regex(/^20\d\d-(0[1-9]|1[0-2])$/)
const vendedorId = z.string().trim().min(1).max(40)
const percentualComissao = z.string().regex(/^\d{1,3}([.,]\d{1,4})?$/)
  .transform((v) => new Prisma.Decimal(v.replace(',', '.'))).refine((v) => v.lte(100))
const limiteDaFaixa = z.string().regex(/^\d{1,14}([.,]\d{1,2})?$/)
  .transform((v) => new Prisma.Decimal(v.replace(',', '.'))).refine((v) => v.gt(0))
const faixasComissao = z.array(z.object({ ate: limiteDaFaixa.nullable(), percentual: percentualComissao }).strict())
  .min(2).max(12).refine((faixas) => faixas.every((faixa, i) =>
    i === faixas.length - 1 ? faixa.ate === null : faixa.ate !== null && (i === 0 || faixas[i - 1].ate?.lt(faixa.ate) === true),
  ))
export const regraComissao = z.union([
  z.object({ vendedorId, percentual: percentualComissao }).strict(),
  z.object({ vendedorId, faixas: faixasComissao }).strict(),
])

const selectItem = {
  id: true, codigo: true, descricao: true, quantidade: true, total: true, precoUnitario: true, produtoId: true,
  produto: { select: { companyId: true, precoCusto: true, flagComissao: true } },
} as const
const selectPedido = {
  id: true, numero: true, clienteNome: true, clienteCodigo: true, data: true, total: true, descontoTotal: true,
  condicaoPagamento: true, orcamento: { select: { vendedorId: true } }, itens: { select: selectItem },
} satisfies Prisma.PedidoVendaSelect

async function consultarMovimento(db: Db, companyId: string, inicio: string, fim: string, vendedorId?: string) {
  const ate = somarDias(fim, 1)
  const pedidos = await db.pedidoVenda.findMany({
    where: { companyId, orcamento: { companyId, ...(vendedorId ? { vendedorId } : {}) }, data: { gte: dia(inicio), lt: dia(ate) } },
    select: selectPedido, orderBy: [{ data: 'desc' }, { id: 'asc' }],
  })
  const devolucoes = await consultarDevolucoes(db, companyId, inicio, ate, vendedorId)
  return { pedidos, devolucoes }
}

function consultarDevolucoes(db: Db, companyId: string, inicio: string, ate: string, vendedorId?: string) {
  return db.devolucaoVenda.findMany({
    where: { companyId, status: 'recebida', recebidaEm: { gte: instante(inicio), lt: instante(ate) },
      venda: { companyId, orcamento: { companyId, ...(vendedorId ? { vendedorId } : {}), pedidoVenda: { is: { companyId } } } } },
    select: {
      recebidaEm: true, valorTotal: true, itens: { select: { quantidade: true, valor: true, pedidoItem: { select: selectItem } } },
      venda: { select: { status: true, clienteNome: true, orcamento: {
        select: { vendedorId: true, pedidoVenda: { select: {
          clienteCodigo: true, clienteNome: true, condicaoPagamento: true, descontoTotal: true,
        } } },
      } } },
    },
  })
}

type Movimento = Awaited<ReturnType<typeof consultarMovimento>>
const grupo = (mapa: Map<string, { nome: string; valor: Prisma.Decimal; quantidade: Prisma.Decimal }>, id: string, nome: string, valor: Prisma.Decimal, quantidade: Prisma.Decimal) => {
  const atual = mapa.get(id)
  mapa.set(id, { nome, valor: (atual?.valor ?? zero).plus(valor), quantidade: (atual?.quantidade ?? zero).plus(quantidade) })
}
const linhas = (mapa: Parameters<typeof grupo>[0]) => [...mapa].map(([id, v]) => ({ id, ...v })).sort((a, b) => b.valor.comparedTo(a.valor))

async function vendedorRestrito(companyId: string, usuarioId: string) {
  const [usuario, acesso] = await Promise.all([
    clientePrisma.user.findUnique({ where: { id: usuarioId }, select: { cargo: true, roles: { select: { role: { select: { name: true } } } } } }),
    clientePrisma.funcionarioAcesso.findUnique({ where: { userId_companyId: { companyId, userId: usuarioId } },
      select: { funcionario: { select: { cargo: { select: { nome: true } } } } } }),
  ])
  if (usuario?.roles.some((p) => p.role.name === 'admin')) return false
  return /vendedor/i.test(acesso?.funcionario.cargo.nome ?? usuario?.cargo ?? '')
}

export async function vendasDoPeriodo(companyId: string, { inicio, fim }: z.output<typeof periodoVendas>, usuarioId?: string) {
  const somenteProprias = usuarioId ? await vendedorRestrito(companyId, usuarioId) : false
  return clientePrisma.$transaction(async (tx) => {
    const { pedidos, devolucoes } = await consultarMovimento(tx, companyId, inicio, fim, somenteProprias ? usuarioId : undefined)
    const vendedores = await nomesVendedores(tx, companyId, [
      ...pedidos.map((p) => p.orcamento.vendedorId), ...devolucoes.map((d) => d.venda.orcamento?.vendedorId ?? ''),
    ])
    const porDia = new Map<string, { nome: string; valor: Prisma.Decimal; quantidade: Prisma.Decimal }>()
    const porVendedor = new Map(porDia)
    const porCliente = new Map(porDia)
    const porPagamento = new Map(porDia)
    const porProduto = new Map(porDia)
    const detalheProduto = new Map<string, { codigo: string; custo: Prisma.Decimal; custoCompleto: boolean }>()
    const devolucoesVendedor = new Map<string, Prisma.Decimal>()
    let bruto = zero
    let descontos = zero
    let devolvido = zero
    let unidades = zero
    let custo = zero
    let baseItens = zero
    let custoCompleto = true
    const custoItem = (item: { produto: { companyId: string; precoCusto: Prisma.Decimal | null } | null; produtoId: string | null; codigo: string | null; id: string }, qtd: Prisma.Decimal) => {
      const id = item.produtoId || item.codigo || item.id
      const anterior = detalheProduto.get(id)
      const valido = item.produto?.companyId === companyId && item.produto.precoCusto?.gt(0) === true
      const valor = valido ? item.produto!.precoCusto!.mul(qtd) : zero
      if (!valido) custoCompleto = false
      else custo = custo.plus(valor)
      detalheProduto.set(id, { codigo: item.codigo || anterior?.codigo || '', custo: (anterior?.custo ?? zero).plus(valor), custoCompleto: (anterior?.custoCompleto ?? true) && valido })
    }
    for (const p of pedidos) {
      const data = p.data.toISOString().slice(0, 10)
      const vendedor = p.orcamento.vendedorId
      const pagamento = p.condicaoPagamento || 'Sem condição registrada'
      bruto = bruto.plus(p.total)
      descontos = descontos.plus(p.descontoTotal)
      grupo(porDia, data, data, p.total, new Prisma.Decimal(1))
      grupo(porVendedor, vendedor, vendedores.get(vendedor)!, p.total, new Prisma.Decimal(1))
      grupo(porCliente, p.clienteCodigo || p.clienteNome, p.clienteNome, p.total, new Prisma.Decimal(1))
      grupo(porPagamento, pagamento, pagamento, p.total, new Prisma.Decimal(1))
      for (const i of p.itens) {
        unidades = unidades.plus(i.quantidade)
        baseItens = baseItens.plus(i.total)
        descontos = descontos.plus(Prisma.Decimal.max(0, i.precoUnitario.mul(i.quantidade).toDecimalPlaces(2).minus(i.total)))
        grupo(porProduto, i.produtoId || i.codigo || i.id, i.descricao, i.total, i.quantidade)
        custoItem(i, i.quantidade)
      }
    }
    for (const d of devolucoes) {
      const data = civil(d.recebidaEm!)
      const vendedor = d.venda.orcamento?.vendedorId ?? ''
      devolvido = devolvido.plus(d.valorTotal)
      devolucoesVendedor.set(vendedor, (devolucoesVendedor.get(vendedor) ?? zero).plus(d.valorTotal))
      grupo(porDia, data, data, d.valorTotal.negated(), zero)
      grupo(porVendedor, vendedor, vendedores.get(vendedor)!, d.valorTotal.negated(), zero)
      const pedido = d.venda.orcamento?.pedidoVenda
      if (pedido) {
        const pagamento = pedido.condicaoPagamento || 'Sem condição registrada'
        grupo(porCliente, pedido.clienteCodigo || pedido.clienteNome, pedido.clienteNome, d.valorTotal.negated(), zero)
        grupo(porPagamento, pagamento, pagamento, d.valorTotal.negated(), zero)
      }
      for (const { pedidoItem: item, quantidade, valor } of d.itens) {
        unidades = unidades.minus(quantidade)
        baseItens = baseItens.minus(valor)
        grupo(porProduto, item.produtoId || item.codigo || item.id, item.descricao, valor.negated(), quantidade.negated())
        custoItem(item, quantidade.negated())
      }
    }
    const grupos = (mapa: typeof porDia) => linhas(mapa)
    const margem = custoCompleto && pedidos.length > 0 ? baseItens.minus(custo).toDecimalPlaces(2) : null
    return {
      periodo: { inicio, fim }, somenteProprias,
      totais: { pedidos: pedidos.length, itensVendidos: unidades, faturamento: bruto, descontos, devolucoes: devolvido,
        liquido: bruto.minus(devolvido), custo: custoCompleto ? custo : null, margem,
        margemPercentual: margem !== null && bruto.minus(devolvido).gt(0) ? margem.div(bruto.minus(devolvido)).mul(100).toDecimalPlaces(2) : null,
        ticketMedio: pedidos.length ? bruto.div(pedidos.length).toDecimalPlaces(2) : zero },
      porDia: grupos(porDia).sort((a, b) => a.id.localeCompare(b.id)).map((v) => ({ data: v.id, pedidos: v.quantidade, valor: v.valor })),
      porVendedor: grupos(porVendedor).map((v) => ({ vendedorId: v.id, nome: v.nome, pedidos: v.quantidade,
        valor: v.valor, devolucoes: devolucoesVendedor.get(v.id) ?? zero,
        ticketMedio: v.quantidade.gt(0) ? v.valor.div(v.quantidade).toDecimalPlaces(2) : zero })),
      porProduto: grupos(porProduto).map((v) => { const detalhe = detalheProduto.get(v.id)!;
        const margemProduto = detalhe.custoCompleto ? v.valor.minus(detalhe.custo) : null
        return { codigo: detalhe.codigo, descricao: v.nome, quantidade: v.quantidade, valor: v.valor,
          custo: detalhe.custoCompleto ? detalhe.custo : null, margem: margemProduto,
          margemPercentual: margemProduto !== null && v.valor.gt(0) ? margemProduto.div(v.valor).mul(100).toDecimalPlaces(2) : null } }),
      porCliente: grupos(porCliente).map((v) => ({ nome: v.nome, pedidos: v.quantidade, valor: v.valor })),
      porPagamento: grupos(porPagamento).map((v) => ({ forma: v.nome, pedidos: v.quantidade, valor: v.valor })),
      pedidos: pedidos.map((p) => ({ id: p.id, numero: p.numero, data: p.data.toISOString().slice(0, 10), cliente: p.clienteNome,
        vendedor: vendedores.get(p.orcamento.vendedorId) ?? 'Sem vendedor', pagamento: p.condicaoPagamento || 'Sem condição registrada',
        itens: p.itens.reduce((s, i) => s.plus(i.quantidade), zero), valor: p.total })),
    }
  }, { isolationLevel: 'RepeatableRead', timeout: 15000 })
}

async function nomesVendedores(db: Db, companyId: string, ids: string[]) {
  const unicos = [...new Set(ids)]
  const membros = await db.userCompany.findMany({
    where: { companyId, userId: { in: unicos } }, select: { userId: true, user: { select: { name: true } } },
  })
  const mapa = new Map<string, string>(unicos.map((id) => [id, id ? 'Vendedor ' + id : 'Sem vendedor']))
  for (const m of membros) mapa.set(m.userId, m.user.name)
  return mapa
}

export async function calcularComissaoVendas(companyId: string, competencia: string) {
  const inicio = competencia + '-01'
  const fim = instante(inicio)
  fim.setUTCMonth(fim.getUTCMonth() + 1)
  return clientePrisma.$transaction(async (tx) => {
    const vendas = await tx.vendaCaixa.findMany({
      where: { companyId, pagaEm: { gte: instante(inicio), lt: fim }, status: 'paga',
        orcamento: { companyId, pedidoVenda: { is: { companyId } } } },
      select: { orcamento: { select: { vendedorId: true, pedidoVenda: { select: { descontoTotal: true, itens: { select: selectItem } } } } } },
    })
    const devolucoes = await consultarDevolucoes(tx, companyId, inicio, fim.toISOString().slice(0, 10))
    const regras = await tx.comissaoVendasRegra.findMany({ where: { companyId, competencia },
      include: { faixas: { orderBy: { ordem: 'asc' }, select: { ate: true, percentual: true } } },
    })
    const elegivel = (i: { produto: { companyId: string; flagComissao: boolean } | null }) =>
      i.produto?.companyId === companyId && i.produto.flagComissao
    const valores = new Map<string, { base: Prisma.Decimal; devolvido: Prisma.Decimal }>()
    let semVendedor = 0
    let outrosDescontos = 0
    function atual(id: string) {
      const v = valores.get(id) ?? { base: zero, devolvido: zero }
      valores.set(id, v)
      return v
    }
    for (const { orcamento } of vendas) {
      if (!orcamento?.pedidoVenda) continue
      if (!orcamento.vendedorId) { semVendedor++; continue }
      if (orcamento.pedidoVenda.descontoTotal.gt(0)) { outrosDescontos++; continue }
      const v = atual(orcamento.vendedorId)
      for (const i of orcamento.pedidoVenda.itens) if (elegivel(i)) v.base = v.base.plus(i.total)
    }
    for (const d of devolucoes) {
      const identificador = d.venda.orcamento?.vendedorId
      const pedido = d.venda.orcamento?.pedidoVenda
      if (!identificador || !pedido || d.venda.status !== 'paga' || pedido.descontoTotal.gt(0)) continue
      const v = atual(identificador)
      for (const i of d.itens) if (elegivel(i.pedidoItem)) v.devolvido = v.devolvido.plus(i.valor)
    }
    const nomes = await nomesVendedores(tx, companyId, [...valores.keys()])
    const regrasPorVendedor = new Map(regras.map((r) => [r.vendedorId, r]))
    const vendedores = [...valores].map(([id, { base, devolvido }]) => {
      const regra = regrasPorVendedor.get(id)
      const percentual = regra?.percentual ?? null
      const faixas = regra?.faixas ?? []
      const liquido = base.minus(devolvido)
      const baseComissao = Prisma.Decimal.max(0, liquido)
      const comissao = percentual !== null ? baseComissao.mul(percentual).div(100).toDecimalPlaces(2)
        : faixas.length ? calcularPorFaixas(baseComissao, faixas) : null
      return { id, nome: nomes.get(id), base, devolvido, liquido, percentual, faixas, comissao }
    }).sort((a, b) => (a.nome ?? '').localeCompare(b.nome ?? ''))
    return { vendedores, semVendedor, outrosDescontos }
  }, { isolationLevel: 'RepeatableRead', timeout: 15000 })
}

function calcularPorFaixas(base: Prisma.Decimal, faixas: { ate: Prisma.Decimal | null; percentual: Prisma.Decimal }[]) {
  let inferior = zero
  let total = zero
  for (const { ate, percentual } of faixas) {
    if (base.lte(inferior)) break
    const superior = ate === null ? base : Prisma.Decimal.min(ate, base)
    total = total.plus(superior.minus(inferior).mul(percentual).div(100))
    inferior = superior
  }
  return total.toDecimalPlaces(2)
}

export async function gravarComissaoVendas(companyId: string, usuarioId: string, competencia: string, entrada: z.output<typeof regraComissao>) {
  await clientePrisma.$transaction(async (tx) => {
    const { vendedorId } = entrada
    const percentual = 'percentual' in entrada ? entrada.percentual : null
    const faixas = 'faixas' in entrada ? entrada.faixas : []
    const chave = [companyId, vendedorId, competencia].join(':')
    await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtextextended(${chave}, 2689029))`
    const vinculo = await tx.orcamento.findFirst({ where: { companyId, vendedorId }, select: { id: true } })
    if (!vinculo) throw new ErroDaAplicacao('Vendedor não encontrado nos orçamentos desta empresa.', 404)
    const where = { companyId_vendedorId_competencia: { companyId, vendedorId, competencia } }
    const anterior = await tx.comissaoVendasRegra.findUnique({ where, include: { faixas: { orderBy: { ordem: 'asc' } } } })
    const registro = await tx.comissaoVendasRegra.upsert({
      where, create: { companyId, vendedorId, competencia, percentual, atualizadoPor: usuarioId },
      update: { percentual, atualizadoPor: usuarioId },
    })
    await tx.comissaoVendasFaixa.deleteMany({ where: { companyId, regraId: registro.id } })
    if (faixas.length) await tx.comissaoVendasFaixa.createMany({
      data: faixas.map((faixa, ordem) => ({ ...faixa, ordem, companyId, regraId: registro.id })),
    })
    await tx.logDeAuditoria.create({ data: {
      usuarioId, entidade: 'ComissaoVendasRegra', entidadeId: registro.id, acao: 'salvar_regra',
      valoresAntes: anterior ? serializarRegra(anterior.percentual, anterior.faixas) : undefined,
      valoresDepois: { ...serializarRegra(percentual, faixas), competencia },
    } })
  })
}

function serializarRegra(percentual: Prisma.Decimal | null, faixas: { ate: Prisma.Decimal | null; percentual: Prisma.Decimal }[]) {
  return { percentual: percentual?.toString() ?? null,
    faixas: faixas.map((f) => ({ ate: f.ate?.toString() ?? null, percentual: f.percentual.toString() })),
  }
}

function somarVendas(m: Movimento, de: string, ate: string) {
  const pedidos = m.pedidos.filter((p) => p.data >= dia(de) && p.data <= dia(ate))
  const devolucoes = m.devolucoes.filter((v) => v.recebidaEm! >= instante(de) && v.recebidaEm! < instante(somarDias(ate, 1)))
  const bruto = pedidos.reduce((s, p) => s.plus(p.total), zero)
  const devolvido = devolucoes.reduce((s, d) => s.plus(d.valorTotal), zero)
  return { bruto, devolvido, liquido: bruto.minus(devolvido), pedidos: pedidos.length }
}

export async function dashboardVendas(companyId: string, hoje = civil(new Date())) {
  const inicioAno = hoje.slice(0, 4) + '-01-01'
  const anoAnterior = String(Number(hoje.slice(0, 4)) - 1)
  const inicioAnterior = anoAnterior + '-01-01'
  const dataAnterior = (ano: string) => hoje.slice(4) === '-02-29' && dia(ano + '-02-29').toISOString().slice(0, 10) !== ano + '-02-29'
    ? ano + '-02-28' : ano + hoje.slice(4)
  const mesAnterior = new Date(Date.UTC(Number(hoje.slice(0, 4)), Number(hoje.slice(5, 7)) - 2, 1)).toISOString().slice(0, 7)
  const fimMesAnterior = new Date(Date.UTC(Number(mesAnterior.slice(0, 4)), Number(mesAnterior.slice(5, 7)), 0)).getUTCDate()
  const ateMesAnterior = mesAnterior + '-' + String(Math.min(Number(hoje.slice(8, 10)), fimMesAnterior)).padStart(2, '0')
  const mes = hoje.slice(0, 7)
  const compras = await acompanhamentoCompras(companyId, mes, dia(hoje))
  return clientePrisma.$transaction(async (tx) => {
    const movimento = await consultarMovimento(tx, companyId, inicioAnterior, hoje)
    const ultimoDia = dia(somarDias(hoje, 7))
    const vencimento = dia(hoje)
    const temSaldo = { in: ['aberta', 'parcial'] }
    const receber = await tx.contaReceberParcela.findMany({
      where: { status: temSaldo, contaReceber: { companyId, status: { in: ['aberto','parcial'] } } },
      select: { valor: true, valorPago: true, vencimento: true },
    })
    const pagar = await tx.contaPagarParcela.findMany({
      where: { status: temSaldo, contaPagar: { companyId, status: { in: ['aberto','parcial'] } } },
      select: { valor: true, valorPago: true, vencimento: true },
    })
    function pendencias(itens: typeof receber) {
      const saldo = (p: typeof receber[number]) => Prisma.Decimal.max(0, p.valor.minus(p.valorPago))
      const soma = (lista: typeof receber) => ({ valor: lista.reduce((s, p) => s.plus(saldo(p)), zero), quantidade: lista.length })
      return {
        emAberto: soma(itens), vencidas: soma(itens.filter((p) => p.vencimento < vencimento)),
        venceHoje: soma(itens.filter((p) => p.vencimento.getTime() === vencimento.getTime())),
        proximos7Dias: soma(itens.filter((p) => p.vencimento > vencimento && p.vencimento <= ultimoDia)),
      }
    }
    const [contas, requisicoes] = await Promise.all([
      tx.contaEmpresa.findMany({ where: { companyId, ativo: true }, select: { id: true, nome: true, limiteChequeEspecial: true } }),
      tx.requisicaoWms.findMany({ where: { companyId, tipoOperacao: 'separacao', OR: [
        { status: { in: ['pendente', 'disponivel', 'atribuida', 'em_execucao', 'pausada'] } },
        { concluidoEm: { gte: instante(mes + '-01'), lt: instante(somarDias(hoje, 1)) } },
      ] }, select: { id: true, vendaCaixaId: true, status: true, createdAt: true, iniciadoEm: true, concluidoEm: true } }),
    ])
    // ContaEmpresa ainda não guarda saldo inicial. Baixas isoladas não provam o saldo real.
    const contasComSaldo = contas.map((c) => ({ id: c.id, nome: c.nome, saldo: null, limite: c.limiteChequeEspecial ?? zero }))
    const chavePedido = (r: typeof requisicoes[number]) => r.vendaCaixaId ?? r.id
    const concluidas = requisicoes.filter((r) => r.status === 'concluida')
    const porPedido = new Map<string, typeof requisicoes>()
    for (const r of concluidas) porPedido.set(chavePedido(r), [...(porPedido.get(chavePedido(r)) ?? []), r])
    const separacao: number[] = [], espera: number[] = []
    for (const ordens of porPedido.values()) {
      const inicios = ordens.map((r) => r.iniciadoEm?.getTime()).filter((n): n is number => n !== undefined)
      const finais = ordens.map((r) => r.concluidoEm?.getTime()).filter((n): n is number => n !== undefined)
      if (!inicios.length || !finais.length) continue
      const inicio = Math.min(...inicios), fim = Math.max(...finais)
      if (fim >= inicio) separacao.push((fim - inicio) / 60000)
      const criado = Math.min(...ordens.map((r) => r.createdAt.getTime()))
      if (inicio >= criado) espera.push((inicio - criado) / 60000)
    }
    const media = (valores: number[]) => valores.length ? Math.round(valores.reduce((s, n) => s + n, 0) / valores.length * 100) / 100 : null
    const periodo = (de: string, ate: string) => { const v = somarVendas(movimento, de, ate); return {
      total: v.liquido, bruto: v.bruto, devolvido: v.devolvido, pedidos: v.pedidos,
      ticketMedio: v.pedidos ? v.bruto.div(v.pedidos).toDecimalPlaces(2) : zero,
    } }
    const comparado = (atual: ReturnType<typeof periodo>, anterior: ReturnType<typeof periodo>) => ({ ...atual,
      anterior: anterior.total, variacao: anterior.total.gt(0) ? atual.total.minus(anterior.total).div(anterior.total).mul(100).toDecimalPlaces(2) : null })
    const porMes = Array.from({ length: Number(hoje.slice(5, 7)) }, (_, i) => { const numero = String(i + 1).padStart(2, '0');
      return { mes: hoje.slice(0, 4) + '-' + numero, total: periodo(hoje.slice(0, 4) + '-' + numero + '-01', i === Number(hoje.slice(5, 7)) - 1 ? hoje : somarDias(hoje.slice(0, 4) + '-' + String(i + 2).padStart(2, '0') + '-01', -1)).total } })
    const metas = compras.metas.filter((m) => m.meta != null)
    return { geradoEm: new Date().toISOString(), hoje, vendas: {
      dia: comparado(periodo(hoje, hoje), periodo(somarDias(hoje, -1), somarDias(hoje, -1))),
      mes: comparado(periodo(mes + '-01', hoje), periodo(mesAnterior + '-01', ateMesAnterior)),
      ano: { ...comparado(periodo(inicioAno, hoje), periodo(inicioAnterior, dataAnterior(anoAnterior))), porMes },
    }, contasAPagar: pendencias(pagar), contasAReceber: pendencias(receber),
      saldoContas: { contas: contasComSaldo, total: null, disponivelComLimite: null },
      limiteCompras: { competencia: mes, ...compras.geral, pedidosNoMes: compras.pedidosNoMes },
      metasCompras: { definidas: metas.length, atingidas: metas.filter((m) => m.atingida === true).length, itens: [
        ...metas.map((m) => ({ rotulo: m.rotulo, meta: m.meta, realizado: m.realizado, unidade: m.unidade, sentido: m.sentido, atingida: m.atingida })),
        ...compras.volumeFornecedores.map((v) => ({ rotulo: `Volume com ${v.fornecedorNome}`, meta: v.valorMensal, realizado: v.realizado, unidade: 'R$', sentido: 'minimo' as const, atingida: v.falta <= 0 })),
      ] },
      logistica: { tempoMedioSeparacaoMin: media(separacao), tempoMedioEsperaMin: media(espera), pedidosSeparadosMes: porPedido.size,
        ordensConcluidasMes: concluidas.length, emSeparacaoAgora: new Set(requisicoes.filter((r) => ['em_execucao', 'pausada'].includes(r.status)).map(chavePedido)).size,
        aguardandoSeparador: new Set(requisicoes.filter((r) => ['pendente', 'disponivel', 'atribuida'].includes(r.status)).map(chavePedido)).size },
    }
  }, { isolationLevel: 'RepeatableRead', timeout: 15000 })
}
