/**
 * Janela "Minha comissão" (Orçamentos): o que a API devolve e a conta escrita linha a linha.
 * Quem calcula é o servidor (lib/servidor/vendas-gestao); aqui só se organiza para mostrar.
 */
import type { FaixaComissaoVenda, MomentoComissao } from '@/lib/vendas/comissao'
import type { SobraComissao } from '@/lib/vendas/sobra-comissao'

export type ItemDaLinha = {
  nome: string
  quantidade: number | null
  valor: number
  /** null = pago pelas faixas, ou não gera comissão (ver motivo). */
  percentual: number | null
  comissao: number
  /** Por que não gera comissão; vazio quando gera. */
  motivo: string
}

export type LinhaComissao = {
  id: string
  /** Número do pedido de venda (também na devolução). */
  numero: string
  data: string
  cliente: string
  valor: number
  /** Parte do valor que gera comissão. */
  base: number
  /** Negativa na devolução. */
  comissao: number
  itens: ItemDaLinha[]
}

export type MinhaComissao = {
  competencia: string
  mesAtual: string
  comissao: number
  /** Vendas que geram comissão, já sem as devoluções. */
  base: number
  /** Regra em palavras; vazio quando a pessoa não tem regra de comissão. */
  regra: string
  momento: MomentoComissao
  /** Vazio quando a regra é um percentual só. */
  faixas: FaixaComissaoVenda[]
  /** Base que anda nas faixas (sem os produtos de percentual próprio). */
  baseRegra: number
  semRegra: string
  sobra: SobraComissao
  contrachequeFechado: boolean
  vendas: LinhaComissao[]
  devolucoes: LinhaComissao[]
  /** Pedidos que esperam o pagamento: comissão prevista, ainda não contada. */
  aReceber: LinhaComissao[]
}

const arred = (v: number) => Math.round(v * 100) / 100
export const somarLinhas = (linhas: LinhaComissao[], campo: 'valor' | 'base' | 'comissao') => arred(linhas.reduce((s, l) => s + l[campo], 0))

export type PassoDaConta = { rotulo: string; valor: number }

/** Da comissão das vendas até o valor a receber. A soma dos passos é sempre a comissão do mês. */
export function contaDaComissao(d: MinhaComissao): PassoDaConta[] {
  const plural = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`
  const passos: PassoDaConta[] = [{ rotulo: `Comissão de ${plural(d.vendas.length, 'venda', 'vendas')}`, valor: somarLinhas(d.vendas, 'comissao') }]
  if (d.devolucoes.length) passos.push({ rotulo: `Desconto de ${plural(d.devolucoes.length, 'devolução', 'devoluções')}`, valor: somarLinhas(d.devolucoes, 'comissao') })
  if (d.semRegra) return passos
  if (d.sobra.trazido > 0) passos.push({ rotulo: 'Desconto que veio do mês anterior', valor: -d.sobra.trazido })
  if (d.sobra.trazido < 0) passos.push({ rotulo: 'Devolvido: descontado a mais em mês já fechado', valor: -d.sobra.trazido })
  const falta = arred(d.comissao - passos.reduce((s, p) => s + p.valor, 0))
  if (falta) passos.push({ rotulo: d.sobra.sobra > 0 ? 'Desconto que passa para o mês seguinte' : 'Desconto acima das vendas, não cobrado', valor: falta })
  return passos
}

/** Faixa em que o vendedor está e quanto falta vender para a próxima (null = já está na última). */
export function posicaoNasFaixas(faixas: FaixaComissaoVenda[], baseRegra: number): { atual: number; falta: number | null } {
  const base = Math.max(0, baseRegra)
  const i = faixas.findIndex((f) => f.ate == null || base < f.ate)
  const atual = i < 0 ? faixas.length - 1 : i
  const ate = faixas[atual]?.ate
  return { atual, falta: ate == null || atual === faixas.length - 1 ? null : arred(ate - base) }
}

export function mesVizinho(competencia: string, passo: 1 | -1): string {
  const [a, m] = competencia.split('-').map(Number)
  return new Date(Date.UTC(a, m - 1 + passo, 1)).toISOString().slice(0, 7)
}
