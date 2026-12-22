/**
 * Código (SKU) do produto: único e nunca vazio nos cadastros novos.
 *
 *  - Criar: sem código, o sistema dá o próximo; código que já existe é recusado.
 *  - Editar: só confere quando o código MUDA. Produto antigo sem código, ou com código repetido,
 *    continua podendo ser editado normalmente.
 */
import { colecao, type Banco, type Registro } from '@/lib/servidor/banco-json'
import { normalizarSkuProduto } from '@/lib/normalizar-sku'

const comparavel = (sku: unknown) => (normalizarSkuProduto(sku == null ? null : String(sku)) ?? '').toUpperCase()

/** Próximo código livre: o maior número já usado + 1, com 6 dígitos. */
export function proximoSku(banco: Banco): string {
  const maior = colecao(banco, 'produtos').reduce(
    (max, p) => Math.max(max, Number(String(p.sku ?? '').replace(/\D/g, '')) || 0),
    0
  )
  return String(maior + 1).padStart(6, '0')
}

/** Mensagem quando outro produto já usa o código; vazio = livre (ou sem código). */
export function codigoRepetido(banco: Banco, sku: unknown, ignorarId?: unknown): string {
  const codigo = comparavel(sku)
  if (!codigo) return ''
  const dono = colecao(banco, 'produtos').find((p) => p.id !== ignorarId && comparavel(p.sku) === codigo)
  return dono ? `O código ${codigo} já é do produto ${String(dono.nomeVenda ?? 'sem nome')}. Use outro código.` : ''
}

/** Criação: confere e preenche o código no corpo; devolve o motivo da recusa (vazio = pode gravar). */
export function prepararCodigoNovo(banco: Banco, corpo: Record<string, unknown>): string {
  const repetido = codigoRepetido(banco, corpo.sku)
  if (repetido) return repetido
  corpo.sku = normalizarSkuProduto(corpo.sku == null ? null : String(corpo.sku)) ?? proximoSku(banco)
  return ''
}

/** Edição com código no corpo: ajusta o corpo e devolve o motivo da recusa (vazio = pode gravar). */
export function prepararTrocaDeCodigo(banco: Banco, atual: Registro, corpo: Record<string, unknown>): string {
  // O mesmo código de antes (ou vazio, como já estava): fica exatamente como está gravado.
  if (comparavel(corpo.sku) === comparavel(atual.sku)) {
    delete corpo.sku
    return ''
  }
  if (!comparavel(corpo.sku)) return `O produto ${String(atual.nomeVenda ?? '')} não pode ficar sem código.`
  corpo.sku = normalizarSkuProduto(String(corpo.sku))
  return codigoRepetido(banco, corpo.sku, atual.id)
}
