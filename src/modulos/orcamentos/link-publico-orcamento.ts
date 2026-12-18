import { createHash, randomBytes } from 'node:crypto'
import { z } from 'zod'
import { clientePrisma } from '../../compartilhado/banco-dados/cliente-prisma.js'
import { ErroDaAplicacao } from '../../compartilhado/erros/ErroDaAplicacao.js'
import { dataCivilFechamento } from './pagamento-orcamento.js'
import { totalDoOrcamento } from './repositorio-orcamentos.js'

const textoLinkIndisponivel = 'Este link de orçamento está indisponível.'
const validadeMaximaMs = 7 * 24 * 60 * 60 * 1000
const esquemaLink = z.object({
  referencia: z.string().regex(/^[0-9a-f]{24}$/),
  chave: z.string().regex(/^[0-9a-f]{64}$/),
}).strict()

function hashLink(referencia: string, chave: string) {
  return createHash('sha256').update(`${referencia}:${chave}`).digest('hex')
}

function filtroPublicavel(agora: Date) {
  const hoje = dataCivilFechamento(agora)
  hoje.setUTCHours(0, 0, 0, 0)
  return {
    status: { in: ['em_aberto', 'convertido'] },
    validade: { gte: hoje },
    clienteNome: { not: '' },
    itens: { some: { quantidade: { gt: 0 } } },
    company: { active: true },
  }
}

export async function gerarLinkPublicoOrcamento(companyId: string, id: string, usuarioId?: string) {
  const agora = new Date()
  const referencia = randomBytes(12).toString('hex')
  const chave = randomBytes(32).toString('hex')
  const expiraEm = new Date(agora.getTime() + validadeMaximaMs)
  await clientePrisma.$transaction(async (tx) => {
    const resultado = await tx.orcamento.updateMany({
      where: { id, companyId, ...filtroPublicavel(agora) },
      data: { linkClienteHash: hashLink(referencia, chave), linkClienteExpiraEm: expiraEm },
    })
    if (!resultado.count) throw new ErroDaAplicacao('Orçamento indisponível para compartilhar. Confira cliente, itens e validade.', 404)
    await tx.orcamentoHistorico.create({
      data: { orcamentoId: id, usuarioId, acao: 'link_gerado', descricao: 'Link público gerado' },
    })
  })
  return { caminho: `/orcamento-cliente/${referencia}#${chave}`, expiraEm: expiraEm.toISOString() }
}

export async function revogarLinkPublicoOrcamento(companyId: string, id: string, usuarioId?: string) {
  await clientePrisma.$transaction(async (tx) => {
    const resultado = await tx.orcamento.updateMany({
      where: { id, companyId, linkClienteHash: { not: null } },
      data: { linkClienteHash: null, linkClienteExpiraEm: null },
    })
    if (!resultado.count) {
      const orcamento = await tx.orcamento.findFirst({ where: { id, companyId }, select: { id: true } })
      if (!orcamento) throw new ErroDaAplicacao('Orçamento não encontrado', 404)
      return
    }
    await tx.orcamentoHistorico.create({
      data: { orcamentoId: id, usuarioId, acao: 'link_revogado', descricao: 'Link público revogado' },
    })
  })
}

export async function consultarLinkPublicoOrcamento(corpo: unknown) {
  const entrada = esquemaLink.safeParse(corpo)
  if (!entrada.success) throw new ErroDaAplicacao(textoLinkIndisponivel, 404)
  const agora = new Date()
  const { referencia, chave } = entrada.data
  const registro = await clientePrisma.orcamento.findFirst({
    where: {
      ...filtroPublicavel(agora),
      linkClienteHash: hashLink(referencia, chave),
      linkClienteExpiraEm: { gt: agora },
    },
    select: {
      company: { select: { name: true } },
      numero: true, data: true, validade: true, clienteNome: true, mensagem: true,
      condicaoPagamento: true, prazoEntrega: true, prazosBoleto: true, parcelasCredito: true,
      valorFrete: true, outrasDespesas: true,
      itens: {
        orderBy: { ordem: 'asc' },
        select: {
          descricao: true, codigo: true, unidade: true, quantidade: true,
          precoUnitario: true, percentualDesconto: true, valorSt: true,
        },
      },
    },
  })
  if (!registro) throw new ErroDaAplicacao(textoLinkIndisponivel, 404)
  const itens = registro.itens.map((item) => ({
    ...item,
    quantidade: Number(item.quantidade),
    precoUnitario: Number(item.precoUnitario),
    percentualDesconto: Number(item.percentualDesconto),
    valorSt: Number(item.valorSt),
  }))
  const valorFrete = Number(registro.valorFrete)
  const outrasDespesas = Number(registro.outrasDespesas)
  return {
    empresa: registro.company.name,
    numero: registro.numero,
    data: registro.data.toISOString().slice(0, 10),
    validade: registro.validade?.toISOString().slice(0, 10),
    cliente: registro.clienteNome,
    mensagem: registro.mensagem,
    condicaoPagamento: registro.condicaoPagamento,
    prazoEntrega: registro.prazoEntrega,
    prazosBoleto: registro.prazosBoleto,
    parcelasCredito: registro.parcelasCredito,
    valorFrete,
    outrasDespesas,
    itens,
    total: totalDoOrcamento({ itens, valorFrete, outrasDespesas }),
  }
}
