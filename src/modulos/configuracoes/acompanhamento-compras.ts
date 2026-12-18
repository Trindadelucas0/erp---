import { clientePrisma } from '../../compartilhado/banco-dados/cliente-prisma.js'
import { ErroDaAplicacao } from '../../compartilhado/erros/ErroDaAplicacao.js'
import { servicoConfiguracaoCompras } from './servico-configuracao-compras.js'
import type { ConfiguracaoCompras } from './esquema-configuracao-compras.js'

const arred = (n: number) => Math.round(n * 100) / 100
function uso(limite: number | null, comprometido: number, alerta: number) {
  const percentual = limite == null ? null : limite > 0 ? arred(comprometido / limite * 100) : comprometido > 0 ? 100 : 0
  const situacao = limite == null ? 'sem_limite' : comprometido > limite + 0.005 ? 'estourado' : percentual! >= alerta ? 'alerta' : 'ok'
  return { limite, comprometido: arred(comprometido), saldo: limite == null ? null : arred(limite - comprometido), percentual, situacao }
}
function prazo(condicao: string | null, prazos: unknown): number | null {
  if (Array.isArray(prazos) && prazos.length) {
    const dias = prazos.map(p => Number(p?.dias ?? p?.prazo)).filter(Number.isFinite)
    if (dias.length) return dias.reduce((s, d) => s + d, 0) / dias.length
  }
  if (!condicao) return null
  if (/vista/i.test(condicao)) return 0
  const dias = (condicao.match(/\d+/g) ?? []).map(Number).filter(n => n <= 720)
  return dias.length ? dias.reduce((s, d) => s + d, 0) / dias.length : null
}
const defs = [
  { chave: 'prazoMedioPagamentoMin', rotulo: 'Prazo médio de pagamento', unidade: 'dias', sentido: 'minimo' },
  { chave: 'descontoMedioMin', rotulo: 'Desconto médio negociado', unidade: '%', sentido: 'minimo' },
  { chave: 'giroEstoqueMin', rotulo: 'Giro de estoque', unidade: 'vezes/ano', sentido: 'minimo' },
  { chave: 'coberturaEstoqueMax', rotulo: 'Cobertura de estoque', unidade: 'dias', sentido: 'maximo' },
  { chave: 'concentracaoFornecedorMax', rotulo: 'Concentração no maior fornecedor', unidade: '%', sentido: 'maximo' },
  { chave: 'comprasSobreVendasMax', rotulo: 'Compras sobre vendas', unidade: '%', sentido: 'maximo' },
] as const satisfies { chave: keyof ConfiguracaoCompras['metas']; rotulo: string; unidade: string; sentido: 'minimo' | 'maximo' }[]

export async function acompanhamentoCompras(companyId: string, competencia: string, hoje = new Date()) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(competencia)) throw new ErroDaAplicacao('Mês inválido (use AAAA-MM)', 400)
  const [ano, numeroMes] = competencia.split('-').map(Number)
  const inicio = new Date(ano, numeroMes - 1, 1)
  const fim = new Date(ano, numeroMes, 1)
  const inicio12 = new Date(hoje.getFullYear() - 1, hoje.getMonth(), hoje.getDate())
  const inicio90 = new Date(hoje.getTime() - 90 * 86400000)
  const [config, pedidos, vendas, produtos] = await Promise.all([
    servicoConfiguracaoCompras.obter(companyId),
    clientePrisma.pedidoCompra.findMany({
      where: { companyId, status: { in: ['aprovado', 'enviado', 'parcial', 'recebido'] },
        OR: [{ aprovadoEm: { gte: inicio, lt: fim } }, { aprovadoEm: null, createdAt: { gte: inicio, lt: fim } }] },
      select: { fornecedorPessoaId: true, condicaoPagamento: true, prazosPagamento: true, valorFrete: true, creditoAplicado: true,
        itens: { select: { quantidade: true, precoUnitario: true, valorDesconto: true, percentualDesconto: true, total: true, totalLiquido: true,
          produto: { select: { marca: true } } } } },
    }),
    clientePrisma.pedidoVenda.findMany({ where: { companyId, data: { gte: inicio < inicio12 ? inicio : inicio12 } }, select: {
      data: true, total: true, itens: { select: { quantidade: true, produto: { select: { precoCusto: true } } } },
    } }),
    clientePrisma.produto.findMany({ where: { companyId }, select: { precoCusto: true, estoqueSaldo: { select: { qtdFisica: true } } } }),
  ])
  const totalPedido = (p: typeof pedidos[number]) => p.itens.reduce((s, i) => s + Number(i.totalLiquido ?? i.total), 0) + Number(p.valorFrete ?? 0) - Number(p.creditoAplicado ?? 0)
  const totalCompras = pedidos.reduce((s, p) => s + totalPedido(p), 0)
  const porFornecedor = new Map<string, number>()
  const porMarca = new Map<string, number>()
  let bruto = 0, desconto = 0, somaPrazo = 0, pesoPrazo = 0
  for (const p of pedidos) {
    const total = totalPedido(p)
    porFornecedor.set(p.fornecedorPessoaId, (porFornecedor.get(p.fornecedorPessoaId) ?? 0) + total)
    const dias = prazo(p.condicaoPagamento, p.prazosPagamento)
    if (dias != null) { somaPrazo += dias * total; pesoPrazo += total }
    for (const i of p.itens) {
      const valorBruto = Number(i.quantidade) * Number(i.precoUnitario)
      bruto += valorBruto
      desconto += Number(i.valorDesconto ?? 0) || valorBruto * Number(i.percentualDesconto ?? 0) / 100
      const marca = i.produto.marca.trim().toLocaleLowerCase('pt-BR')
      if (marca) porMarca.set(marca, (porMarca.get(marca) ?? 0) + Number(i.totalLiquido ?? i.total))
    }
  }
  const valorEstoque = produtos.reduce((s, p) => s + Math.max(0, Number(p.estoqueSaldo?.qtdFisica ?? 0)) * Number(p.precoCusto ?? 0), 0)
  let cmv12 = 0, cmv90 = 0, faturamentoMes = 0
  for (const venda of vendas) {
    if (venda.data >= inicio && venda.data < fim) faturamentoMes += Number(venda.total)
    for (const item of venda.itens) {
      const custo = Number(item.quantidade) * Number(item.produto?.precoCusto ?? 0)
      if (venda.data >= inicio12) cmv12 += custo
      if (venda.data >= inicio90) cmv90 += custo
    }
  }
  const maiorFornecedor = Math.max(0, ...porFornecedor.values())
  const realizado: Record<keyof ConfiguracaoCompras['metas'], number | null> = {
    prazoMedioPagamentoMin: pesoPrazo > 0 ? arred(somaPrazo / pesoPrazo) : null,
    descontoMedioMin: bruto > 0 ? arred(desconto / bruto * 100) : null,
    giroEstoqueMin: valorEstoque > 0 ? arred(cmv12 / valorEstoque) : null,
    coberturaEstoqueMax: cmv90 > 0 ? Math.round(valorEstoque / (cmv90 / 90)) : null,
    concentracaoFornecedorMax: totalCompras > 0 ? arred(maiorFornecedor / totalCompras * 100) : null,
    comprasSobreVendasMax: faturamentoMes > 0 ? arred(totalCompras / faturamentoMes * 100) : null,
  }
  return {
    competencia, pedidosNoMes: pedidos.length, totalCompras: arred(totalCompras), faturamentoMes: arred(faturamentoMes), valorEstoque: arred(valorEstoque),
    geral: uso(config.limitesPorMes[competencia] ?? config.limiteMensalPadrao, totalCompras, config.alertaPercentual),
    fornecedores: config.limitesFornecedor.map(f => ({ ...f, ...uso(f.valorMensal, porFornecedor.get(f.fornecedorId) ?? 0, config.alertaPercentual) })),
    marcas: config.limitesMarca.map(m => ({ ...m, ...uso(m.valorMensal, porMarca.get(m.marca.toLocaleLowerCase('pt-BR')) ?? 0, config.alertaPercentual) })),
    metas: defs.map(d => { const meta = config.metas[d.chave], valor = realizado[d.chave]; return { ...d, meta, realizado: valor,
      atingida: meta == null || valor == null ? null : d.sentido === 'minimo' ? valor >= meta : valor <= meta } }),
    volumeFornecedores: config.metasVolumeFornecedor.map(f => { const valor = porFornecedor.get(f.fornecedorId) ?? 0; return { ...f, realizado: arred(valor), percentual: arred(valor / f.valorMensal * 100), falta: arred(Math.max(0, f.valorMensal - valor)) } }),
  }
}
