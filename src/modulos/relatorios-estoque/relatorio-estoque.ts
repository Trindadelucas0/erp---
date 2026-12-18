import { clientePrisma } from '../../compartilhado/banco-dados/cliente-prisma.js'
import { calcularQtdDisponivel, decimalParaNumero } from '../estoque/tipos-estoque.js'

type Produto = {
  id: string; sku: string | null; nomeVenda: string; unidade: string
  precoCusto: unknown; precoVenda: unknown
  estoqueSaldo: { qtdFisica: unknown; qtdReservada: unknown; qtdBloqueada: unknown } | null
}
type Venda = { produtoId: string | null; codigo: string; quantidade: unknown; pedidoVenda: { data: Date } }

const arred = (valor: number) => Math.round(valor * 100) / 100
const diaIso = (data: Date) => data.toISOString().slice(0, 10)

export function montarRelatorioEstoque(produtos: Produto[], vendas: Venda[], hoje: Date) {
  const inicio30 = new Date(hoje); inicio30.setUTCDate(inicio30.getUTCDate() - 30)
  const inicio90 = new Date(hoje); inicio90.setUTCDate(inicio90.getUTCDate() - 90)
  const vendidos30 = new Map<string, number>()
  const vendidos90 = new Map<string, number>()
  const porSku = new Map(produtos.filter(p => p.sku).map(p => [p.sku!, p.id]))
  for (const item of vendas) {
    const id = item.produtoId ?? porSku.get(item.codigo)
    if (!id || item.pedidoVenda.data < inicio90) continue
    const qtd = decimalParaNumero(item.quantidade)
    vendidos90.set(id, (vendidos90.get(id) ?? 0) + qtd)
    if (item.pedidoVenda.data >= inicio30) vendidos30.set(id, (vendidos30.get(id) ?? 0) + qtd)
  }
  const linhas = produtos.map(p => {
    const fisico = decimalParaNumero(p.estoqueSaldo?.qtdFisica)
    const reservado = decimalParaNumero(p.estoqueSaldo?.qtdReservada)
    const disponivel = calcularQtdDisponivel({ qtdFisica: fisico, qtdReservada: reservado, qtdBloqueada: decimalParaNumero(p.estoqueSaldo?.qtdBloqueada) })
    const custo = decimalParaNumero(p.precoCusto)
    const venda = decimalParaNumero(p.precoVenda)
    const v30 = vendidos30.get(p.id) ?? 0
    const v90 = vendidos90.get(p.id) ?? 0
    const coberturaDias = v30 > 0 ? Math.floor(disponivel / (v30 / 30)) : null
    const situacao = fisico <= 0 ? 'zerado' : v90 === 0 ? 'sem_giro' : coberturaDias != null && coberturaDias < 7 ? 'cobertura_baixa' : 'ok'
    return { id: p.id, sku: p.sku ?? '', nome: p.nomeVenda, unidade: p.unidade, fisico, reservado, disponivel, custo, venda,
      valorCusto: arred(fisico * custo), valorVenda: arred(fisico * venda), vendidos30: v30, coberturaDias, situacao, curva: 'C' as 'A' | 'B' | 'C' }
  })
  const totalCusto = linhas.reduce((s, l) => s + Math.max(0, l.valorCusto), 0)
  let acumulado = 0
  for (const linha of [...linhas].sort((a, b) => b.valorCusto - a.valorCusto)) {
    const fracaoAnterior = totalCusto ? acumulado / totalCusto : 1
    acumulado += Math.max(0, linha.valorCusto)
    linha.curva = linha.valorCusto <= 0 ? 'C' : fracaoAnterior < .8 ? 'A' : fracaoAnterior < .95 ? 'B' : 'C'
  }
  linhas.sort((a, b) => b.valorCusto - a.valorCusto)
  return { data: diaIso(hoje), linhas, totais: {
    produtos: linhas.length, valorCusto: arred(linhas.reduce((s, l) => s + l.valorCusto, 0)),
    valorVenda: arred(linhas.reduce((s, l) => s + l.valorVenda, 0)),
    zerados: linhas.filter(l => l.situacao === 'zerado').length,
    semGiro: linhas.filter(l => l.situacao === 'sem_giro').length,
    coberturaBaixa: linhas.filter(l => l.situacao === 'cobertura_baixa').length,
  } }
}

export async function obterRelatorioEstoque(companyId: string) {
  const hoje = new Date()
  const inicio90 = new Date(hoje); inicio90.setUTCDate(inicio90.getUTCDate() - 90)
  const [produtos, vendas] = await Promise.all([
    clientePrisma.produto.findMany({ where: { companyId, ativo: true, controlaEstoque: true },
      select: { id: true, sku: true, nomeVenda: true, unidade: true, precoCusto: true, precoVenda: true,
        estoqueSaldo: { select: { qtdFisica: true, qtdReservada: true, qtdBloqueada: true } } } }),
    clientePrisma.pedidoVendaItem.findMany({ where: { pedidoVenda: { companyId, data: { gte: inicio90 } } },
      select: { produtoId: true, codigo: true, quantidade: true, pedidoVenda: { select: { data: true } } } }),
  ])
  return montarRelatorioEstoque(produtos, vendas, hoje)
}
