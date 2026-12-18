import { createHash } from 'node:crypto'
import { Prisma } from '@prisma/client'
import { z } from 'zod'
import { clientePrisma } from '../../compartilhado/banco-dados/cliente-prisma.js'
import { ErroDaAplicacao } from '../../compartilhado/erros/ErroDaAplicacao.js'
import { validarCnpj, validarCpf } from '../../compartilhado/validacoes/documentos.js'

type Db = Prisma.TransactionClient
export type AutorFiscal = { companyId: string; usuarioId: string }
const chave = z.string().uuid()
const texto = (n: number) => z.string().trim().min(1).max(n)
const valor = (casas: number) => z.string().regex(new RegExp(`^\\d{1,10}(?:[.,]\\d{1,${casas}})?$`))
  .transform((v) => new Prisma.Decimal(v.replace(',', '.')))
const reais = valor(2)
const aliquota = valor(4).refine((v) => v.lte(100))
const centavos = (v: Prisma.Decimal) => v.toDecimalPlaces(2)
const zero = new Prisma.Decimal(0)
const uf = z.enum(['AC','AL','AP','AM','BA','CE','DF','ES','GO','MA','MT','MS','PA','PB','PR','PE','PI','RJ','RN','RS','RO','RR','SC','SP','SE','TO'])
export const conflitoFiscal = (mensagem: string) => new ErroDaAplicacao(mensagem, 409)
export const notaAusente = () => new ErroDaAplicacao('Nota fiscal não encontrada.', 404)

export const configEmissaoEsquema = z.object({
  inscricaoEstadual: z.string().regex(/^\d{2,20}$/), codigoMunicipio: z.string().regex(/^\d{7}$/),
  serie: z.number().int().min(1).max(999), regimeNormal: z.literal(true),
}).strict()
const destinatario = z.object({
  destinatario: texto(120), documento: z.string().max(22).transform((v) => v.replace(/\D/g, '')).refine((v) => validarCpf(v) || validarCnpj(v)),
  indicadorIe: z.enum(['1', '2', '9']), ieDestinatario: z.string().trim().regex(/^\d{2,20}$/).nullable(),
  logradouro: texto(60), numeroEndereco: texto(60), bairro: texto(60),
  municipio: texto(60), codigoMunicipio: z.string().regex(/^\d{7}$/), uf,
  cep: z.string().max(9).transform((v) => v.replace(/\D/g, '')).refine((v) => v.length === 8),
}).strict().refine((d) => d.indicadorIe !== '1' || !!d.ieDestinatario)

const fiscalItem = z.object({
  cfop: z.string().regex(/^[1256]\d{3}$/),
  cstIcms: z.enum(['00', '40', '41']),
  cstPis: z.enum(['01', '07', '08', '09']),
  cstCofins: z.enum(['01', '07', '08', '09']),
  aliquotaIcms: aliquota, aliquotaPis: aliquota, aliquotaCofins: aliquota,
}).strict()

const avulsoItem = z.object({
  codigo: texto(60), descricao: texto(120), ncm: z.string().regex(/^\d{8}$/),
  unidade: texto(6), origem: z.string().regex(/^[0-8]$/),
  quantidade: valor(4).refine((v) => v.gt(0)), preco: valor(4).refine((v) => v.gt(0)), desconto: reais,
  fiscal: fiscalItem,
}).strict()
const formaPagamento = z.enum(['01', '03', '04', '15', '17', '20', '90'])
const formasVenda: Record<string, string> = { dinheiro: '01', cartao_credito: '03', cartao_debito: '04', boleto: '15', pix: '17', credito_cliente: '21' }

export const notaEmissaoEsquema = z.discriminatedUnion('origem', [
  z.object({ origem: z.literal('pedido'), pedidoId: chave, destinatario, fiscais: z.array(fiscalItem).min(1).max(100),
    tipoPix: z.enum(['17', '20']).optional(), operacaoId: chave,
  }).strict(),
  z.object({
    origem: z.literal('avulsa'), tipo: z.enum(['entrada', 'saida']), natureza: texto(60), destinatario,
    frete: reais, formaPagamento, chaveReferenciada: z.string().regex(/^\d{44}$/).nullable(),
    itens: z.array(avulsoItem).min(1).max(100), operacaoId: chave,
  }).strict(),
])
type Entrada = z.output<typeof notaEmissaoEsquema>
type Linha = z.output<typeof avulsoItem>

const incluir = { pagamentos: { orderBy: { ordem: 'asc' }, select: { forma: true, valor: true } },
  itens: { orderBy: { ordem: 'asc' } }, tentativas: {
  orderBy: { iniciadaEm: 'desc' }, take: 20, select: { iniciadaEm: true, encerradaEm: true, tipo: true, status: true, codigo: true, codigoHttp: true },
} } satisfies Prisma.NotaFiscalEmissaoInclude

export async function consultarConfiguracaoEmissao(companyId: string) {
  const config = await clientePrisma.fiscalEmissaoConfig.findUnique({
    where: { companyId }, select: { serie: true, codigoMunicipio: true, inscricaoEstadual: true },
  })
  const focus = await clientePrisma.configuracaoFocusNfe.findFirst({
    where: { companyId, homologacao: true, ativo: true, apiToken: { not: '' } }, select: { id: true },
  })
  return { config, homologacaoDisponivel: !!focus }
}

export async function configurarEmissao(companyId: string, { regimeNormal: _confirmacao, ...dados }: z.output<typeof configEmissaoEsquema>) {
  await clientePrisma.fiscalEmissaoConfig.upsert({ where: { companyId }, create: { companyId, ...dados }, update: dados })
}

const camposPedidoFiscal = {
  id: true, numero: true, clienteNome: true, total: true, valorFrete: true, descontoTotal: true, totalSt: true, outrasDespesas: true,
  orcamento: { select: {
    companyId: true, cnpj: true, logradouro: true, numeroEndereco: true, bairro: true, cidade: true, uf: true, cep: true,
  } },
  itens: { orderBy: [{ ordem: 'asc' }, { id: 'asc' }], select: {
    codigo: true, descricao: true, quantidade: true, unidade: true, precoUnitario: true, total: true,
    produto: { select: { ncm: true, codigoOrigem: true, companyId: true } },
  } },
} satisfies Prisma.PedidoVendaSelect

export async function listarPedidosFiscais(companyId: string) {
  return clientePrisma.pedidoVenda.findMany({
    where: { companyId, orcamento: { companyId, vendasCaixa: { some: { companyId, status: 'paga' } } },
      notasFiscaisEmissao: { none: { companyId, status: { not: 'descartada' } } } },
    select: { id: true, numero: true, clienteNome: true, total: true }, orderBy: { createdAt: 'desc' }, take: 50,
  })
}

export async function obterPedidoFiscal(db: Db, companyId: string, id: string) {
  const pedido = await db.pedidoVenda.findFirst({
    where: { companyId, id, orcamento: { companyId, vendasCaixa: { some: { companyId, status: 'paga' } } } },
    select: camposPedidoFiscal,
  })
  if (!pedido) throw new ErroDaAplicacao('Pedido pago não encontrado.', 404)
  const venda = await db.vendaCaixa.findFirst({
    where: { companyId, status: 'paga', orcamento: { companyId, pedidoVenda: { is: { companyId, id } } } },
    select: { formaPagamento: true, pagamentos: { where: { companyId },
      orderBy: { ordem: 'asc' }, select: { forma: true, valor: true, valorEntregue: true },
    } },
  })
  if (!venda) throw new ErroDaAplicacao('Pagamento do pedido não encontrado.', 404)
  return { ...pedido, venda }
}

async function daVenda(tx: Db, companyId: string, entrada: Extract<Entrada, { origem: 'pedido' }>) {
  await tx.$queryRaw`SELECT id FROM "PedidoVenda" WHERE "companyId" = ${companyId} AND id = ${entrada.pedidoId} FOR UPDATE`
  const pedido = await obterPedidoFiscal(tx, companyId, entrada.pedidoId)
  if (pedido.totalSt.gt(0) || pedido.outrasDespesas.gt(0) || pedido.descontoTotal.gt(0)) {
    throw conflitoFiscal('O pedido exige conferência fiscal de ST, despesas ou desconto geral antes de ser emitido por este fluxo.')
  }
  if (pedido.itens.length !== entrada.fiscais.length) throw conflitoFiscal('O pedido mudou. Consulte novamente os itens.')
  const { venda } = pedido
  const itens = pedido.itens.map((i, indice): Linha => {
    const ncm = i.produto?.ncm?.replace(/\D/g, '') ?? ''
    const origem = i.produto?.codigoOrigem ?? ''
    const bruto = centavos(i.quantidade.mul(i.precoUnitario))
    if (i.produto?.companyId !== companyId || ncm.length !== 8 || !/^[0-8]$/.test(origem) ||
        !i.codigo.trim() || !i.unidade.trim() || !i.descricao.trim() || i.total.gt(bruto) || !i.total.gt(0)) {
      throw conflitoFiscal('Confira NCM, origem, unidade, código e valores no cadastro e nos itens do pedido.')
    }
    return { codigo: i.codigo.slice(0, 60), descricao: i.descricao.slice(0, 120), unidade: i.unidade.slice(0, 6), ncm, origem,
      quantidade: i.quantidade, preco: i.precoUnitario, desconto: bruto.minus(i.total), fiscal: entrada.fiscais[indice] }
  })
  const total = itens.reduce((soma, i) => soma.plus(centavos(i.quantidade.mul(i.preco)).minus(i.desconto)), pedido.valorFrete)
  if (!total.eq(pedido.total)) throw conflitoFiscal('O total dos itens e do frete diverge do total do pedido.')
  let troco = zero
  const pagamentos = venda.pagamentos.map((p) => {
    const forma = p.forma === 'pix' ? entrada.tipoPix : formasVenda[p.forma]
    if (!forma) throw conflitoFiscal(p.forma === 'pix' ? 'Informe se o Pix do caixa foi estático ou dinâmico.' : 'Meio de pagamento indisponível para emissão.')
    const valor = p.forma === 'dinheiro' ? p.valorEntregue ?? p.valor : p.valor
    troco = troco.plus(valor.minus(p.valor))
    return { forma, valor }
  })
  const pagamentoPrincipal = pagamentos[0]?.forma ?? formasVenda[venda.formaPagamento ?? '']
  if (!pagamentoPrincipal) throw conflitoFiscal('Forma de pagamento da venda indisponível para emissão.')
  if (pagamentos.length && !pagamentos.reduce((soma, p) => soma.plus(p.valor), zero).minus(troco).eq(total)) {
    throw conflitoFiscal('Os pagamentos registrados no caixa divergem do total fiscal do pedido.')
  }
  return { total, frete: pedido.valorFrete, itens, tipo: 'saida', natureza: 'Venda de mercadoria',
    formaPagamento: pagamentoPrincipal, chaveReferenciada: null, pagamentos, troco,
  }
}

function totalizar(itens: Linha[], frete: Prisma.Decimal) {
  return itens.reduce((soma, i) => soma.plus(centavos(i.preco.mul(i.quantidade)).minus(i.desconto)), frete)
}

function calcularItens(itens: Linha[], frete: Prisma.Decimal) {
  const liquido = totalizar(itens, zero)
  if (!liquido.gt(0)) throw conflitoFiscal('Informe itens com valor positivo após desconto.')
  let distribuido = zero
  let acumulado = zero
  return itens.map(({ fiscal, ...item }, ordem) => {
    const { aliquotaCofins, aliquotaIcms, aliquotaPis, cstCofins, cstIcms, cstPis, cfop } = fiscal
    const bruto = centavos(item.preco.mul(item.quantidade))
    const net = bruto.minus(item.desconto)
    if (!net.gt(0)) throw conflitoFiscal('Desconto não pode consumir o valor do item.')
    acumulado = acumulado.plus(net)
    const cumulativo = centavos(frete.mul(acumulado).div(liquido))
    const freteItem = cumulativo.minus(distribuido)
    distribuido = cumulativo
    const base = net.plus(freteItem)
    const baseIcms = cstIcms === '00' ? base : zero
    const icms = centavos(baseIcms.mul(aliquotaIcms).div(100))
    const basePis = cstPis === '01' ? Prisma.Decimal.max(0, base.minus(icms)) : zero
    const baseCofins = cstCofins === '01' ? Prisma.Decimal.max(0, base.minus(icms)) : zero
    const pis = centavos(basePis.mul(aliquotaPis).div(100))
    const cofins = centavos(baseCofins.mul(aliquotaCofins).div(100))
    if ((cstIcms === '00') !== aliquotaIcms.gt(0) || (cstPis === '01') !== aliquotaPis.gt(0) ||
        (cstCofins === '01') !== aliquotaCofins.gt(0)) throw conflitoFiscal('Confira a compatibilidade do CST com a alíquota de cada tributo.')
    return { ...item, ordem: ordem + 1, bruto, frete: freteItem, cfop, cstIcms, cstPis, cstCofins, baseIcms, basePis, baseCofins,
      aliquotaIcms, aliquotaPis, aliquotaCofins, icms, pis, cofins }
  })
}

export async function criarNotaEmissao({ companyId, usuarioId }: AutorFiscal, entrada: Entrada) {
  const solicitacaoHash = createHash('sha256').update(JSON.stringify(entrada)).digest('hex')
  const buscar = async (db: Db) => {
    const repetida = await db.notaFiscalEmissao.findUnique({
      where: { companyId_operacaoId: { companyId, operacaoId: entrada.operacaoId } }, select: { id: true, solicitacaoHash: true, criadoPor: true },
    })
    if (repetida && (repetida.solicitacaoHash !== solicitacaoHash || repetida.criadoPor !== usuarioId)) throw conflitoFiscal('Operação já utilizada em outra nota.')
    return repetida?.id
  }
  try {
    return await clientePrisma.$transaction(async (tx) => {
      const existente = await buscar(tx)
      if (existente) return { id: existente }
      const empresa = await tx.company.findFirst({ where: { id: companyId, active: true }, select: { estado: true } })
      if (!empresa?.estado) throw conflitoFiscal('Informe a UF da empresa emitente.')
      const preparado = entrada.origem === 'pedido' ? await daVenda(tx, companyId, entrada) : {
        ...entrada, total: totalizar(entrada.itens, entrada.frete), troco: zero, pagamentos: [],
      }
      const interestadual = entrada.destinatario.uf !== empresa.estado
      const prefixo = preparado.tipo === 'entrada' ? (interestadual ? '2' : '1') : (interestadual ? '6' : '5')
      if (interestadual && preparado.tipo === 'saida' && entrada.destinatario.indicadorIe === '9') {
        throw conflitoFiscal('A emissão interestadual para não contribuinte exige tratamento fiscal adicional.')
      }
      const codigos = [...new Set(preparado.itens.map((i) => i.fiscal.cfop))]
      if (codigos.some((codigo) => !codigo.startsWith(prefixo)) ||
          await tx.cfop.count({ where: { companyId, codigo: { in: codigos }, ativo: true } }) !== codigos.length) {
        throw conflitoFiscal('Selecione CFOP ativo da empresa e compatível com a operação e a UF.')
      }
      const { total, tipo, natureza, chaveReferenciada, frete, formaPagamento } = preparado
      if (chaveReferenciada && formaPagamento !== '90') throw conflitoFiscal('Nesta emissão referenciada use a opção sem pagamento.')
      const itens = calcularItens(preparado.itens, preparado.frete)
      return tx.notaFiscalEmissao.create({ data: {
        companyId, criadoPor: usuarioId, operacaoId: entrada.operacaoId, solicitacaoHash,
        pedidoId: entrada.origem === 'pedido' ? entrada.pedidoId : null,
        total, tipo, natureza, chaveReferenciada, frete, formaPagamento, troco: preparado.troco, ...entrada.destinatario,
        itens: { createMany: { data: itens } },
        pagamentos: { createMany: { data: preparado.pagamentos.map((p, ordem) => ({ ...p, ordem })) } },
      }, select: { id: true } })
    })
  } catch (erro) {
    if (erro instanceof Prisma.PrismaClientKnownRequestError && erro.code === 'P2002') {
      const ja = await buscar(clientePrisma)
      if (ja) return { id: ja }
      throw conflitoFiscal('O pedido já possui uma nota fiscal.')
    }
    throw erro
  }
}

export async function listarNotasEmissao(companyId: string, pagina: number) {
  const where = { companyId, status: { not: 'descartada' } }
  const [lista, total] = await clientePrisma.$transaction([
    clientePrisma.notaFiscalEmissao.findMany({
      where, orderBy: [{ criadoEm: 'desc' }, { id: 'asc' }], skip: (pagina - 1) * 25, take: 25,
      select: { id: true, tipo: true, natureza: true, status: true, destinatario: true, total: true, criadoEm: true, numeroAutorizado: true },
    }),
    clientePrisma.notaFiscalEmissao.count({ where }),
  ], { isolationLevel: 'RepeatableRead' })
  return { lista, total, porPagina: 25 }
}

export async function detalharNotaEmissao(companyId: string, id: string) {
  const nota = await clientePrisma.notaFiscalEmissao.findFirst({ where: { companyId, id, status: { not: 'descartada' } }, include: incluir })
  if (!nota) throw notaAusente()
  const { solicitacaoHash: _hash, operacaoId: _op, ...dados } = nota
  return dados
}

export async function descartarNotaRascunho(companyId: string, id: string) {
  const atualizado = await clientePrisma.notaFiscalEmissao.updateMany({
    where: { companyId, id, status: { in: ['rascunho', 'rejeitada'] }, ultimoPrazo: null },
    data: { status: 'descartada' },
  })
  if (!atualizado.count) throw conflitoFiscal('Só uma nota em rascunho ou rejeitada pode ser descartada.')
}
