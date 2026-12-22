/**
 * Quantidade das requisições que mexem no saldo dos endereços (guardar, repor, mover) e da
 * contagem: o que se aceita ao criar, ao conferir e o que acontece com o que ficou para trás.
 */
import { arredQtd } from '@/lib/missoes-separacao'
import { lerNumeroBr } from '@/lib/numero-brasileiro'
import type { Banco, Registro } from '@/lib/servidor/banco-json'
import { enderecoControlado, novaRequisicao, saldoNoEndereco } from '@/lib/servidor/estoque-enderecos'

/** Tipos que levam mercadoria de um lugar para outro: sem quantidade não há o que mover. */
export const MOVEM_SALDO = ['reposicao', 'movimentacao', 'armazenagem']

const nome = (v: number) => v.toLocaleString('pt-BR', { maximumFractionDigits: 3 })

/** Ao criar ou alterar a ordem. Devolve o problema em texto ou ''. */
export function problemaDaQuantidadePedida(tipo: string, quantidade: unknown): string {
  const vazia = quantidade == null || String(quantidade).trim() === ''
  if (vazia) return MOVEM_SALDO.includes(tipo) ? 'Informe a quantidade a levar (maior que zero).' : ''
  const qtd = Number(quantidade)
  if (!Number.isFinite(qtd) || qtd < 0 || (qtd === 0 && tipo !== 'inventario')) return 'Quantidade inválida: informe um número maior que zero.'
  return ''
}

/**
 * Quantidade informada na execução. Nas ordens que movem saldo, não passa do pedido nem do que
 * o endereço de origem tem; menos que o pedido vale como execução parcial.
 */
export function lerQuantidadeExecutada(banco: Banco, r: Registro, valor: string): { quantidade: number } | { problema: string } {
  if (/^\d{8,14}$/.test(valor)) return { problema: 'Isto parece um código de barras. Neste passo, digite a quantidade.' }
  const qtd = lerNumeroBr(valor)
  if (qtd === null || qtd < 0) return { problema: 'Quantidade inválida.' }
  if (!MOVEM_SALDO.includes(String(r.tipoOperacao))) return { quantidade: qtd }
  if (qtd === 0) return { problema: 'Informe quanto foi levado (maior que zero). Se não há o que levar, cancele a requisição.' }
  const pedida = Number(r.quantidade) || 0
  if (r.quantidade != null && qtd > pedida + 1e-9) {
    return { problema: `QUANTIDADE A MAIS: a ordem é de ${nome(pedida)} e foi informado ${nome(qtd)}.` }
  }
  const produtoId = r.produtoId ? String(r.produtoId) : ''
  const origem = r.origemCodigo ? String(r.origemCodigo) : ''
  if (produtoId && origem && enderecoControlado(banco, produtoId, origem)) {
    const saldo = saldoNoEndereco(banco, produtoId, origem)
    if (qtd > saldo + 1e-9) {
      return { problema: `O endereço ${origem} tem só ${nome(saldo)} no sistema e foi informado ${nome(qtd)}. Leve até ${nome(saldo)} ou peça a contagem do endereço.` }
    }
  }
  return { quantidade: qtd }
}

/**
 * Guarda concluída com menos que o pedido: a mercadoria que ficou continua esperando, então
 * nasce outra ordem só do que falta (mesmo destino, mesma devolução).
 */
export function criarRestoDaGuarda(banco: Banco, r: Registro): Registro | null {
  if (r.tipoOperacao !== 'armazenagem' || r.quantidade == null) return null
  const resto = arredQtd((Number(r.quantidade) || 0) - (Number(r.qtdExecutada) || 0))
  if (resto <= 0) return null
  const dados: Record<string, unknown> = {}
  for (const [campo, valor] of Object.entries(r)) {
    if (/^conferido|Em$|^qualidade$|^eventos$/.test(campo)) continue
    dados[campo] = valor
  }
  return novaRequisicao(banco, { ...dados, quantidade: resto, restoDaRequisicaoId: r.id }, `Faltou guardar ${nome(resto)} da requisição nº ${r.numero}.`)
}
