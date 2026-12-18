import { clientePrisma } from '../../compartilhado/banco-dados/cliente-prisma.js'
import { ErroDaAplicacao } from '../../compartilhado/erros/ErroDaAplicacao.js'
import { servicoConfiguracaoCompras } from './servico-configuracao-compras.js'

type Pedido = {
  id: string
  fornecedorPessoaId: string
  valorFrete: unknown
  creditoAplicado: unknown
  itens: { total: unknown; totalLiquido: unknown; produto: { marca: string } }[]
}
const valorItem = (i: Pedido['itens'][number]) => Number(i.totalLiquido ?? i.total)
const valorPedido = (p: Pedido) => p.itens.reduce((s, i) => s + valorItem(i), 0) + Number(p.valorFrete ?? 0) - Number(p.creditoAplicado ?? 0)
const dinheiro = (n: number) => n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })

export async function conferirLimiteCompra(companyId: string, atual: Pedido, ehAdmin: boolean, agora = new Date()) {
  const config = await servicoConfiguracaoCompras.obter(companyId)
  const competencia = `${agora.getFullYear()}-${String(agora.getMonth() + 1).padStart(2, '0')}`
  const valor = valorPedido(atual)
  if (config.alcadaAprovacao != null && valor > config.alcadaAprovacao + 0.005 && !ehAdmin) {
    throw new ErroDaAplicacao(`Pedido de ${dinheiro(valor)} passa da alçada de ${dinheiro(config.alcadaAprovacao)}: só o Administrador aprova.`, 403)
  }
  const inicio = new Date(agora.getFullYear(), agora.getMonth(), 1)
  const fim = new Date(agora.getFullYear(), agora.getMonth() + 1, 1)
  const outros = await clientePrisma.pedidoCompra.findMany({
    where: { companyId, id: { not: atual.id }, status: { in: ['aprovado', 'enviado', 'parcial', 'recebido'] },
      OR: [{ aprovadoEm: { gte: inicio, lt: fim } }, { aprovadoEm: null, createdAt: { gte: inicio, lt: fim } }] },
    select: { id: true, fornecedorPessoaId: true, valorFrete: true, creditoAplicado: true,
      itens: { select: { total: true, totalLiquido: true, produto: { select: { marca: true } } } } },
  })
  const estouros: string[] = []
  const comparar = (rotulo: string, limite: number | null, comprometido: number, deste: number) => {
    if (limite != null && deste > 0 && comprometido + deste > limite + 0.005) {
      estouros.push(`${rotulo}: limite ${dinheiro(limite)}, já comprometido ${dinheiro(comprometido)}, este pedido ${dinheiro(deste)}`)
    }
  }
  comparar('Limite geral do mês', config.limitesPorMes[competencia] ?? config.limiteMensalPadrao,
    outros.reduce((s, p) => s + valorPedido(p), 0), valor)
  const limiteFornecedor = config.limitesFornecedor.find(f => f.fornecedorId === atual.fornecedorPessoaId)
  if (limiteFornecedor) comparar(`Limite de ${limiteFornecedor.fornecedorNome}`, limiteFornecedor.valorMensal,
    outros.filter(p => p.fornecedorPessoaId === atual.fornecedorPessoaId).reduce((s, p) => s + valorPedido(p), 0), valor)
  for (const marca of config.limitesMarca) {
    const valorMarca = (p: Pedido) => p.itens.filter(i => i.produto.marca.toLocaleLowerCase('pt-BR') === marca.marca.toLocaleLowerCase('pt-BR'))
      .reduce((s, i) => s + valorItem(i), 0)
    comparar(`Limite da marca ${marca.marca}`, marca.valorMensal, outros.reduce((s, p) => s + valorMarca(p), 0), valorMarca(atual))
  }
  if (estouros.length) {
    const detalhe = estouros.join('; ')
    if (config.politica === 'bloquear') throw new ErroDaAplicacao(`Pedido bloqueado pelo limite de compras. ${detalhe}.`, 409)
    if (config.politica === 'exigir_aprovacao' && !ehAdmin) throw new ErroDaAplicacao(`Este pedido estoura o limite de compras e precisa da aprovação do Administrador. ${detalhe}.`, 403)
    return `Atenção: limite de compras estourado. ${detalhe}.`
  }
  return null
}
