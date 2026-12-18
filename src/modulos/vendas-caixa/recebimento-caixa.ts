import { createHash } from 'node:crypto'
import { Prisma } from '@prisma/client'
import { z } from 'zod'
import { clientePrisma as db } from '../../compartilhado/banco-dados/cliente-prisma.js'
import { ErroDaAplicacao } from '../../compartilhado/erros/ErroDaAplicacao.js'
import { normalizarDocumento } from '../../compartilhado/validacoes/documentos.js'
import { alocarProximoCodigo } from '../contas-a-receber/repositorio-contas-a-receber.js'
import { repositorioDeOrcamentos } from '../orcamentos/repositorio-orcamentos.js'
import { normalizarSkuProduto } from '../produtos/normalizar-sku.js'
import { MSG_ORCAMENTO_JA_RECEBIDO, STATUS_CHAMADO_ATENDENTE, STATUS_ORCAMENTO_RECEBIVEL } from './esquema-vendas-caixa.js'
import { agruparItensVenda, gerarOsSeparacaoDaVenda } from './gerar-os-separacao-venda.js'
import { repositorioDeVendasCaixa, travarCaixaDaEmpresa } from './repositorio-vendas-caixa.js'

const id = z.string().uuid()
const moeda = z.string().trim().regex(/^\d{1,12}(?:[.,]\d{1,2})?$/)
  .transform((valor) => new Prisma.Decimal(valor.replace(',', '.')))
const positivo = moeda.refine((v) => v.gt(0))
const formas = z.discriminatedUnion('forma', [
  z.object({ forma: z.literal('credito_cliente'), valor: positivo }).strict(),
  z.object({ forma: z.literal('dinheiro'), valor: positivo, valorEntregue: positivo }).strict(),
  z.object({ forma: z.literal('pix'), valor: positivo, contaId: id }).strict(),
  z.object({ forma: z.literal('cartao_credito'), valor: positivo, cartaoId: id, parcelas: z.number().int().min(1).max(48), tefTransacaoId: z.string().trim().min(4).max(120).optional(), contingenciaTef: z.boolean().optional() }).strict(),
  z.object({ forma: z.literal('cartao_debito'), valor: positivo, cartaoId: id, tefTransacaoId: z.string().trim().min(4).max(120).optional(), contingenciaTef: z.boolean().optional() }).strict(),
])
export const abrirTurnoSchema = z.object({ carteiraId: id, valorAbertura: moeda }).strict()
export const fecharTurnoSchema = z.object({ valorContado: moeda, observacao: z.string().trim().max(500).optional() }).strict()
export const receberCaixaSchema = z.object({
  operacaoId: id, planoId: id, pagamentos: z.array(formas).min(1).max(3),
  observacao: z.string().trim().max(500).optional(),
}).strict().refine(({ pagamentos }) => new Set(pagamentos.map((p) => p.forma)).size === pagamentos.length)

type Identidade = { companyId: string; usuarioId: string }
type Tx = Prisma.TransactionClient
type Pagamento = z.output<typeof formas>
const zero = new Prisma.Decimal(0)
const somar = (valores: Prisma.Decimal[]) => valores.reduce((soma, valor) => soma.plus(valor), zero)
const diaCivil = (instante: Date) => new Date(instante.toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' }) + 'T00:00:00.000Z')
const dataFutura = (dia: Date, dias: number) => new Date(dia.getTime() + dias * 86400000)
const selecaoPlano = (companyId: string) => ({ companyId, tipo: 'receita', ativo: true, children: { none: {} } } as const)
const titulosCredito = (companyId: string, pessoaId: string) => ({
  companyId, pessoaId, tipo: 'credito', origem: 'devolucao_venda', status: { in: ['aberto', 'parcial'] },
} satisfies Prisma.ContaPagarWhereInput)

async function creditosDisponiveis(tx: Tx, companyId: string, pessoaId: string) {
  return tx.contaPagar.findMany({ where: titulosCredito(companyId, pessoaId), orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: { id: true, parcelas: { where: { numeroParcela: 1, status: { in: ['aberta', 'parcial'] } },
      select: { id: true, valor: true, valorPago: true },
    } },
  })
}

async function pessoaDoOrcamento(tx: Tx, companyId: string, orcamento: { cnpj: string; clienteCodigo: string }) {
  const documento = normalizarDocumento(orcamento.cnpj || orcamento.clienteCodigo)
  if (!documento) return null
  return tx.pessoa.findFirst({
    where: { companyId, ativo: true, papeis: { some: { papel: 'cliente' } }, OR: [{ cnpj: documento }, { cpf: documento }] },
    select: { id: true },
  })
}

export async function consultarCreditoCaixa(companyId: string, orcamentoId: string) {
  const orcamento = await repositorioDeOrcamentos.buscarPorId(companyId, orcamentoId)
  if (!orcamento) throw new ErroDaAplicacao('Orçamento não encontrado.', 404)
  const pessoa = await pessoaDoOrcamento(db, companyId, orcamento)
  const titulos = pessoa ? await creditosDisponiveis(db, companyId, pessoa.id) : []
  return { saldo: somar(titulos.flatMap((t) => t.parcelas.map((p) => p.valor.minus(p.valorPago)))) }
}

async function consumirCredito(tx: Tx, companyId: string, pessoaId: string | undefined, pagamentoId: string, valor: Prisma.Decimal, pagoEm: Date) {
  if (!pessoaId) throw new ErroDaAplicacao('Cadastre o cliente antes de usar o crédito.', 409)
  let restante = valor
  for (const titulo of await creditosDisponiveis(tx, companyId, pessoaId)) {
    if (restante.isZero()) break
    const parcela = titulo.parcelas[0]
    if (!parcela || parcela.valor.lte(parcela.valorPago)) continue
    const usado = Prisma.Decimal.min(restante, parcela.valor.minus(parcela.valorPago))
    const pago = parcela.valorPago.plus(usado)
    const quitado = pago.eq(parcela.valor)
    const alterada = await tx.contaPagarParcela.updateMany({
      where: { id: parcela.id, valorPago: parcela.valorPago, contaPagar: titulosCredito(companyId, pessoaId) },
      data: { valorPago: pago, status: quitado ? 'paga' : 'parcial', pagoEm: quitado ? pagoEm : null },
    })
    if (!alterada.count) throw new ErroDaAplicacao('O saldo de crédito mudou. Consulte o orçamento novamente.', 409)
    await tx.contaPagar.update({ where: { id: titulo.id }, data: { status: quitado ? 'pago' : 'parcial' } })
    await tx.creditoClienteUso.create({ data: { companyId, tituloId: titulo.id, pagamentoId, valor: usado } })
    restante = restante.minus(usado)
  }
  if (!restante.isZero()) throw new ErroDaAplicacao('O cliente não possui saldo suficiente.', 409)
}

async function contaAtiva(tx: Tx, companyId: string, id: string, tipo: 'caixa' | 'bancaria') {
  const conta = await tx.contaEmpresa.findFirst({ where: { companyId, id, ativo: true, tipo }, select: { id: true } })
  if (!conta) throw new ErroDaAplicacao('Selecione uma conta ativa da empresa compatível com o pagamento.', 400)
  return conta.id
}

export async function consultarCaixa({ companyId, usuarioId }: Identidade) {
  const [turno, contas, planos, cartoes, tef] = await Promise.all([
    db.turnoCaixa.findFirst({
      where: { companyId, operadorId: usuarioId, fechadoEm: null },
      include: { carteira: { select: { nome: true } }, pagamentos: { select: { valor: true, vendaId: true } } },
    }),
    db.contaEmpresa.findMany({ where: { companyId, ativo: true }, select: { id: true, nome: true, tipo: true }, orderBy: { nome: 'asc' } }),
    db.planoFinanceiro.findMany({ where: selecaoPlano(companyId), select: { id: true, nome: true, codigo: true }, orderBy: { codigo: 'asc' } }),
    db.cartaoPagamento.findMany({
      where: { companyId, ativo: true, adquirente: { companyId, ativo: true }, taxas: { some: {} } },
      select: { id: true, nomeExibicao: true, tipo: true, permitirParcelamento: true, taxas: { select: { numeroParcelas: true } } },
      orderBy: { nomeExibicao: 'asc' },
    }),
    db.configuracaoTef.findUnique({ where: { companyId }, select: { ativo: true, enderecoLocal: true, provedor: true, enderecoAgente: true, codigoLoja: true, terminal: true, permitirContingencia: true } }),
  ])
  const operador = turno ? await db.user.findUnique({ where: { id: usuarioId }, select: { name: true } }) : null
  return { contas, planos, cartoes, tef: tef ?? { ativo: false, enderecoLocal: 'http://127.0.0.1:9090', provedor: 'simulador', enderecoAgente: 'http://localhost:8686', codigoLoja: '', terminal: '', permitirContingencia: true }, turno: turno && {
    id: turno.id, numero: turno.numero, abertoEm: turno.abertoEm, valorAbertura: turno.valorAbertura,
    carteira: turno.carteira.nome, valorVendas: somar(turno.pagamentos.map((p) => p.valor)),
    operadorNome: operador?.name ?? '', quantidadeVendas: new Set(turno.pagamentos.map((p) => p.vendaId)).size,
  } }
}

export async function abrirTurno({ companyId, usuarioId }: Identidade, entrada: z.output<typeof abrirTurnoSchema>) {
  return db.$transaction(async (tx) => {
    await travarCaixaDaEmpresa(companyId, tx)
    const anterior = await tx.turnoCaixa.findFirst({ where: { companyId, operadorId: usuarioId, fechadoEm: null } })
    if (anterior) {
      if (anterior.carteiraId !== entrada.carteiraId || !anterior.valorAbertura.eq(entrada.valorAbertura)) {
        throw new ErroDaAplicacao('Já existe um turno aberto para este operador.', 409)
      }
      return anterior
    }
    await contaAtiva(tx, companyId, entrada.carteiraId, 'caixa')
    const ultimo = await tx.turnoCaixa.findFirst({ where: { companyId }, orderBy: { numero: 'desc' }, select: { numero: true } })
    const turno = await tx.turnoCaixa.create({ data: { companyId, operadorId: usuarioId, numero: (ultimo?.numero ?? 0) + 1, ...entrada } })
    await tx.logDeAuditoria.create({ data: { usuarioId, entidade: 'TurnoCaixa', entidadeId: turno.id, acao: 'abrir' } })
    return turno
  })
}

/** A interface da origem usa a carteira padrão sem pedir sua escolha na tela. */
export async function abrirTurnoNaCarteira(identidade: Identidade, valorAbertura: Prisma.Decimal) {
  const { companyId } = identidade
  const contas = await db.contaEmpresa.findMany({
    where: { companyId, tipo: 'caixa', ativo: true },
    select: { id: true, nome: true },
    orderBy: { nome: 'asc' },
  })
  let carteira = contas.find((conta) => /carteira/i.test(conta.nome))
  if (!carteira) {
    const criadaOuExistente = await db.contaEmpresa.upsert({
      where: { companyId_nome: { companyId, nome: 'Carteira' } },
      create: { companyId, nome: 'Carteira', tipo: 'caixa' },
      update: {},
      select: { id: true, nome: true, ativo: true, tipo: true },
    })
    if (!criadaOuExistente.ativo || criadaOuExistente.tipo !== 'caixa') {
      throw new ErroDaAplicacao('A conta Carteira precisa estar ativa e ser do tipo Caixa.', 409)
    }
    carteira = criadaOuExistente
  }
  return abrirTurno(identidade, { carteiraId: carteira.id, valorAbertura })
}

export async function fecharTurno({ companyId, usuarioId }: Identidade, turnoId: string, valorContado: Prisma.Decimal, observacao?: string) {
  return db.$transaction(async (tx) => {
    await travarCaixaDaEmpresa(companyId, tx)
    const turno = await tx.turnoCaixa.findFirst({
      where: { id: turnoId, companyId, operadorId: usuarioId },
      include: { pagamentos: { select: { valor: true, contaReceberId: true } } },
    })
    if (!turno || (turno.fechadoEm && !turno.valorContado?.eq(valorContado))) {
      throw new ErroDaAplicacao('Turno indisponível para este fechamento.', turno ? 409 : 404)
    }
    const valorEsperado = turno.valorAbertura.plus(somar(turno.pagamentos.map((p) => p.valor)))
    if (!turno.fechadoEm) {
      const baixas = await tx.contaReceberBaixa.updateMany({
        where: { companyId, contaEmpresaId: null, observacao: 'Recebimento em dinheiro no turno do caixa',
          parcela: { contaReceberId: { in: turno.pagamentos.map((p) => p.contaReceberId) } } },
        data: { contaEmpresaId: turno.carteiraId },
      })
      if (baixas.count !== turno.pagamentos.length) {
        throw new ErroDaAplicacao('Uma baixa do turno foi alterada. Confira o financeiro antes de fechar.', 409)
      }
      await tx.turnoCaixa.update({ where: { id: turno.id }, data: { valorContado, fechadoEm: new Date() } })
      await tx.logDeAuditoria.create({ data: { usuarioId, entidade: 'TurnoCaixa', entidadeId: turno.id, acao: 'fechar',
        valoresDepois: { valorContado: valorContado.toFixed(2), valorEsperado: valorEsperado.toFixed(2), ...(observacao ? { observacao } : {}) },
      } })
    }
    return { valorEsperado, valorContado, diferenca: valorContado.minus(valorEsperado) }
  })
}

function dividirValor(total: Prisma.Decimal, n: number) {
  const cada = total.div(n).toDecimalPlaces(2, Prisma.Decimal.ROUND_DOWN)
  const centavosRestantes = total.minus(cada.mul(n)).mul(100).toNumber()
  return Array.from({ length: n }, (_, i) => i < centavosRestantes ? cada.plus('0.01') : cada)
}

async function criarTitulo(tx: Tx, dados: {
  companyId: string; usuarioId: string; orcamentoNumero: string; pessoaId: string | null; planoId: string; data: Date
}, pagamento: Pagamento, turnoId: string | null) {
  const { companyId, usuarioId, orcamentoNumero, pessoaId, planoId, data } = dados
  const dia = diaCivil(data)
  let contaId: string | null = null
  let cartaoId: string | null = null
  let valorLiquido = pagamento.valor
  let vencimentos = [dia]
  let observacao = 'Recebimento por Pix no caixa'
  if (pagamento.forma === 'pix') contaId = await contaAtiva(tx, companyId, pagamento.contaId, 'bancaria')
  if (pagamento.forma === 'credito_cliente') observacao = 'Compensação com crédito de devolução do cliente'
  if (pagamento.forma === 'dinheiro') {
    if (!turnoId) throw new ErroDaAplicacao('Abra o turno do caixa antes de receber dinheiro.', 409)
    if (pagamento.valorEntregue.lt(pagamento.valor)) throw new ErroDaAplicacao('Valor entregue abaixo da parte em dinheiro.', 400)
    observacao = 'Recebimento em dinheiro no turno do caixa'
  }
  if (pagamento.forma === 'cartao_credito' || pagamento.forma === 'cartao_debito') {
    const n = pagamento.forma === 'cartao_credito' ? pagamento.parcelas : 1
    const tipo = pagamento.forma === 'cartao_credito' ? 'credito' : 'debito'
    const cartao = await tx.cartaoPagamento.findFirst({
      where: { id: pagamento.cartaoId, companyId, tipo, ativo: true, adquirente: { companyId, ativo: true } },
      select: { id: true, nomeExibicao: true, permitirParcelamento: true, taxas: { where: { numeroParcelas: n } } },
    })
    const taxa = cartao?.taxas[0]
    if (!cartao || !taxa || (n > 1 && !cartao.permitirParcelamento)) {
      throw new ErroDaAplicacao('Cartão ou número de parcelas indisponível para a empresa.', 400)
    }
    cartaoId = cartao.id
    const retido = pagamento.valor.mul(taxa.taxaPercentual).div(100).plus(taxa.valorFixo).toDecimalPlaces(2)
    valorLiquido = pagamento.valor.minus(retido)
    vencimentos = Array.from({ length: n }, (_, i) => dataFutura(dia, taxa.prazoDias + i * 30))
    observacao = 'Recebível de ' + cartao.nomeExibicao + '. Taxa retida: R$ ' + retido.toFixed(2)
  }
  const recebido = cartaoId === null
  const parcelas = dividirValor(valorLiquido, vencimentos.length)
  if (parcelas.some((p) => p.lte(0))) throw new ErroDaAplicacao('O valor líquido não cobre todas as parcelas.', 400)
  const titulo = await tx.contaReceber.create({
    data: { companyId, codigo: await alocarProximoCodigo(companyId, tx), tipo: 'duplicata', origem: 'venda_caixa',
      pessoaId, planoFinanceiroId: planoId, numeroDocumento: orcamentoNumero, dataEmissao: dia,
      status: recebido ? 'pago' : 'aberto', observacao, valorTotal: valorLiquido,
      parcelas: { create: vencimentos.map((vencimento, i) => {
        const valor = parcelas[i]
        return { numeroParcela: i + 1, vencimento, valor, valorPago: recebido ? valor : zero,
          status: recebido ? 'paga' : 'aberta', baixas: recebido && pagamento.forma !== 'credito_cliente' ? { create: {
            companyId, usuarioId, contaEmpresaId: contaId, pagoEm: data, valorPrincipal: valor, observacao,
          } } : undefined,
        }
      }) },
    }, select: { id: true },
  })
  return { contaReceberId: titulo.id, cartaoPagamentoId: cartaoId }
}

const incluirPagamento = {
  pagamentos: { orderBy: { ordem: 'asc' as const }, select: { forma: true, valor: true, valorEntregue: true } },
  requisicoes: { where: { tipoOperacao: 'separacao' }, select: { numero: true }, orderBy: { numero: 'asc' as const } },
} satisfies Prisma.VendaCaixaInclude

export async function receberNoCaixa(
  { companyId, usuarioId }: Identidade, orcamentoId: string, entrada: z.output<typeof receberCaixaSchema>,
) {
  const { pagamentos, planoId, observacao, operacaoId } = entrada
  const hash = createHash('sha256').update(JSON.stringify({ usuarioId, orcamentoId, pagamentos, planoId, observacao })).digest('hex')
  return db.$transaction(async (tx) => {
    await travarCaixaDaEmpresa(companyId, tx)
    const anterior = await tx.vendaCaixa.findUnique({
      where: { companyId_operacaoCaixaId: { companyId, operacaoCaixaId: operacaoId } }, include: incluirPagamento,
    })
    if (anterior) {
      if (anterior.operacaoCaixaHash !== hash) throw new ErroDaAplicacao('Chave de operação já usada com outros dados.', 409)
      return respostaCaixa(anterior)
    }

    await tx.$queryRaw`SELECT id FROM "Orcamento" WHERE id = ${orcamentoId} AND "companyId" = ${companyId} FOR UPDATE`
    const orcamento = await repositorioDeOrcamentos.buscarPorId(companyId, orcamentoId, tx)
    if (!orcamento || !(STATUS_ORCAMENTO_RECEBIVEL as readonly string[]).includes(orcamento.status)) {
      throw new ErroDaAplicacao('Orçamento indisponível para pagamento.', 404)
    }
    const existente = await tx.vendaCaixa.findUnique({ where: { companyId_orcamentoId: { companyId, orcamentoId } } })
    if (existente && existente.status !== STATUS_CHAMADO_ATENDENTE) throw new ErroDaAplicacao(MSG_ORCAMENTO_JA_RECEBIDO, 409)
    if (!somar(pagamentos.map((p) => p.valor)).eq(orcamento.total)) {
      throw new ErroDaAplicacao('A soma dos pagamentos deve ser igual ao total atualizado do orçamento.', 400)
    }
    const plano = await tx.planoFinanceiro.findFirst({ where: { ...selecaoPlano(companyId), id: planoId }, select: { id: true } })
    if (!plano) throw new ErroDaAplicacao('Selecione um plano de receita ativo da empresa.', 400)
    const turno = pagamentos.some((p) => p.forma === 'dinheiro')
      ? await tx.turnoCaixa.findFirst({ where: { companyId, operadorId: usuarioId, fechadoEm: null }, select: { id: true } })
      : null
    const pessoa = await pessoaDoOrcamento(tx, companyId, orcamento)
    const parametrosVenda = await tx.parametrizacaoCustoVenda.findUnique({ where: { companyId } })
    const orcamentoPersistido = await tx.orcamento.findFirst({
      where: { companyId, id: orcamentoId },
      select: { condicaoPagamentoId: true },
    })
    if (parametrosVenda?.travarFormaMaisCara) {
      const negociada = await tx.condicaoPagamentoVenda.findFirst({ where: orcamentoPersistido?.condicaoPagamentoId
        ? { id: orcamentoPersistido.condicaoPagamentoId, companyId }
        : { companyId, ativa: true, forma: orcamento.condicaoPagamento }, orderBy: { custoPercentual: 'asc' } })
      if (negociada) {
        const custo = (c: typeof negociada, parcelas?: number) => c.forma === 'cartao_credito' && parcelas
          ? Number(c.custoParcelas[parcelas - 1] ?? c.custoPercentual) : Number(c.custoPercentual)
        const custoNegociado = custo(negociada, negociada.parcelasMax ?? 1)
        for (const pagamento of pagamentos) {
          if (pagamento.forma === 'credito_cliente') continue
          const alternativa = await tx.condicaoPagamentoVenda.findFirst({ where: { companyId, forma: pagamento.forma, ativa: true }, orderBy: { custoPercentual: 'asc' } })
          const custoEscolhido = alternativa ? custo(alternativa, pagamento.forma === 'cartao_credito' ? pagamento.parcelas : 1) : 0
          if (custoEscolhido > custoNegociado) {
            throw new ErroDaAplicacao(`A forma escolhida custa ${custoEscolhido.toFixed(2)}% e supera os ${custoNegociado.toFixed(2)}% negociados.`, 409)
          }
        }
      }
    }
    const configTef = await tx.configuracaoTef.findUnique({ where: { companyId } })
    for (const pagamento of pagamentos) {
      if (pagamento.forma !== 'cartao_credito' && pagamento.forma !== 'cartao_debito') continue
      if (!configTef?.ativo) continue
      if (!pagamento.tefTransacaoId && !(pagamento.contingenciaTef && configTef.permitirContingencia)) {
        throw new ErroDaAplicacao('Confirme a transação no TEF ou use a contingência autorizada.', 409)
      }
      if (pagamento.tefTransacaoId) {
        const repetida = await tx.pagamentoVendaCaixa.findFirst({ where: { companyId, tefTransacaoId: pagamento.tefTransacaoId }, select: { id: true } })
        if (repetida) throw new ErroDaAplicacao('Esta transação TEF já foi utilizada.', 409)
      }
    }
    const itens = agruparItensVenda(await Promise.all(orcamento.itens.filter((i) => i.codigo.trim() || i.descricao.trim()).map(async (i) => {
      const sku = normalizarSkuProduto(i.codigo)
      const produto = sku && await tx.produto.findFirst({ where: { companyId, sku }, select: { id: true } })
      if (!produto) throw new ErroDaAplicacao('Produto do orçamento sem SKU válido: ' + i.descricao, 400)
      return { produtoId: produto.id, quantidade: i.quantidade }
    })))
    if (!itens.length) throw new ErroDaAplicacao('Orçamento sem itens válidos para separação.', 400)
    const data = new Date()
    const valores = {
      status: 'paga', formaPagamento: pagamentos.map((p) => p.forma).join('+'),
      pagaEm: data, operacaoCaixaId: operacaoId, operacaoCaixaHash: hash, observacao: observacao || null,
    }
    const venda = existente
      ? await tx.vendaCaixa.update({
        where: { id: existente.id, companyId, status: STATUS_CHAMADO_ATENDENTE },
        data: { ...valores, itens: { deleteMany: {}, create: itens } },
      })
      : await tx.vendaCaixa.create({ data: { ...valores, companyId, orcamentoId, clienteNome: orcamento.clienteNome,
        numero: await repositorioDeVendasCaixa.proximoNumero(companyId, tx), itens: { create: itens },
      } })
    for (const [ordem, pagamento] of pagamentos.entries()) {
      const titulo = await criarTitulo(tx, { companyId, usuarioId, orcamentoNumero: orcamento.numero,
        pessoaId: pessoa?.id ?? null, planoId, data,
      }, pagamento, turno?.id ?? null)
      const parte = await tx.pagamentoVendaCaixa.create({ data: {
        companyId, vendaId: venda.id, ordem, forma: pagamento.forma, valor: pagamento.valor,
        valorEntregue: pagamento.forma === 'dinheiro' ? pagamento.valorEntregue : null,
        turnoId: pagamento.forma === 'dinheiro' ? turno?.id : null,
        tefTransacaoId: pagamento.forma === 'cartao_credito' || pagamento.forma === 'cartao_debito' ? pagamento.tefTransacaoId ?? null : null,
        contingenciaTef: pagamento.forma === 'cartao_credito' || pagamento.forma === 'cartao_debito' ? pagamento.contingenciaTef === true : false,
        ...titulo,
      } })
      if (pagamento.forma === 'credito_cliente') await consumirCredito(tx, companyId, pessoa?.id, parte.id, pagamento.valor, data)
      if (pagamentos.length === 1 && (titulo.cartaoPagamentoId || pagamento.forma === 'dinheiro')) {
        await tx.vendaCaixa.update({ where: { id: venda.id }, data: {
          cartaoPagamentoId: titulo.cartaoPagamentoId,
          numeroParcelas: pagamento.forma === 'cartao_credito' ? pagamento.parcelas : null,
          valorRecebido: pagamento.forma === 'dinheiro' ? pagamento.valorEntregue : null,
        } })
      }
    }
    await gerarOsSeparacaoDaVenda({ companyId, vendaCaixaId: venda.id, numeroVenda: venda.numero, usuarioId, itens, tx })
    await tx.logDeAuditoria.create({ data: { usuarioId, entidade: 'VendaCaixa', entidadeId: venda.id, acao: 'receber_no_caixa',
      valoresDepois: { operacaoId, total: orcamento.total.toFixed(2), formas: pagamentos.map((p) => p.forma) },
    } })
    return respostaCaixa(await tx.vendaCaixa.findUniqueOrThrow({ where: { id: venda.id }, include: incluirPagamento }))
  }, { timeout: 20000, maxWait: 15000 }).catch((erro: unknown) => {
    if (erro instanceof Prisma.PrismaClientKnownRequestError && ['P2002', 'P2025'].includes(erro.code)) {
      throw new ErroDaAplicacao('O caixa foi atualizado por outra operação. Confira o orçamento e tente novamente.', 409)
    }
    throw erro
  })
}

function respostaCaixa(venda: Prisma.VendaCaixaGetPayload<{ include: typeof incluirPagamento }>) {
  return {
    venda: { id: venda.id, numero: venda.numero, formaPagamento: venda.formaPagamento,
      separacoes: venda.requisicoes.map((r) => r.numero), pagamentos: venda.pagamentos },
    total: somar(venda.pagamentos.map((p) => p.valor)),
  }
}
