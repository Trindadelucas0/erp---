/**
 * O CFOP da nota de compra diz se há o que pagar: venda sempre tem pagamento, mesmo que o fornecedor
 * escreva "sem pagamento"; bonificação e amostra grátis nunca têm. Nos outros (remessa, por exemplo)
 * vale o que a nota declara. O CFOP é o do fornecedor (saída: 5, 6 ou 7 e mais três algarismos).
 */
import type { Registro } from '@/lib/servidor/banco-json'

export const cfopsDaNota = (r: Registro) => new Set([...String(r.xml ?? '').matchAll(/<(?:\w+:)?CFOP>\s*(\d{4})/g)].map((m) => m[1]))

const BONIFICACAO = ['910', '911']
/** 116 e 117 ficam fora: são a entrega de uma compra já cobrada na nota de faturamento (922). */
function ehVenda(cfop: string): boolean {
  const n = Number(cfop.slice(1))
  return (n >= 101 && n <= 125 && n !== 116 && n !== 117) || (n >= 251 && n <= 258) || (n >= 401 && n <= 405) || n === 551 || (n >= 651 && n <= 656) || [922, 929, 933].includes(n)
}

export type PagamentoPeloCfop = {
  tipo: 'venda' | 'bonificacao' | 'outro'
  /** Venda com itens de bonificação na mesma nota: as parcelas podem somar menos que o total. */
  comBonificacao: boolean
}

export function pagamentoPeloCfop(r: Registro): PagamentoPeloCfop {
  const cfops = [...cfopsDaNota(r)].filter((c) => /^[567]/.test(c))
  const bonificados = cfops.filter((c) => BONIFICACAO.includes(c.slice(1)))
  if (cfops.some(ehVenda)) return { tipo: 'venda', comBonificacao: bonificados.length > 0 }
  return { tipo: cfops.length > 0 && bonificados.length === cfops.length ? 'bonificacao' : 'outro', comBonificacao: bonificados.length > 0 }
}
