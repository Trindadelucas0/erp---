/**
 * Minha missão sem depender da rede a cada leitura.
 *
 * O coletor confere a leitura na hora, com o que a missão já trouxe do servidor, mostra o
 * resultado ao operador e guarda a leitura numa fila; a fila é enviada em segundo plano e o
 * servidor continua sendo quem decide (o que ele recusar aparece como divergência na tela).
 *
 * A separação é às cegas: o código de barras não vai para o coletor. Vai só uma "impressão"
 * (hash) de cada código aceito, que serve para comparar com o que foi bipado e não aparece
 * na tela. Não é segredo forte; o objetivo é o operador não ler o código para digitar.
 *
 * Funções puras, usadas pela tela e pelo servidor (mesma regra nos dois lados).
 */
import { confereEndereco, normalizarCodigo } from '@/lib/logistica'
import { arredQtd } from '@/lib/missoes-separacao'
import { numeroRecebido } from '@/lib/numero-brasileiro'

/** Impressão de um código (cyrb53), misturada com o `sal` da missão. */
export function impressaoDoCodigo(sal: string, codigo: unknown): string {
  const texto = `${sal}|${normalizarCodigo(codigo)}`
  let h1 = 0xdeadbeef
  let h2 = 0x41c6ce57
  for (let i = 0; i < texto.length; i++) {
    const c = texto.charCodeAt(i)
    h1 = Math.imul(h1 ^ c, 2654435761)
    h2 = Math.imul(h2 ^ c, 1597334677)
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909)
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909)
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36)
}

export type CodigoAceito = { h: string; fator: number; embalagem: boolean }

/**
 * Códigos que valem para o produto, na mesma ordem de `lerCodigoProduto` (lib/logistica):
 * código de barras e SKU somam 1; a caixa fechada soma a quantidade da caixa.
 */
export function codigosAceitosDoProduto(sal: string, produto: Record<string, unknown> | null | undefined): CodigoAceito[] {
  if (!produto) return []
  const lista: CodigoAceito[] = []
  const tem = (c: unknown) => c != null && !!String(c).trim() && !!normalizarCodigo(c)
  for (const c of [produto.codigoBarras, produto.sku]) {
    if (tem(c)) lista.push({ h: impressaoDoCodigo(sal, c), fator: 1, embalagem: false })
  }
  for (const e of Array.isArray(produto.embalagensMaster) ? produto.embalagensMaster : []) {
    const emb = (e ?? {}) as { codigoBarras?: unknown; quantidade?: unknown }
    if (!tem(emb.codigoBarras)) continue
    const fator = Number(emb.quantidade)
    lista.push({ h: impressaoDoCodigo(sal, emb.codigoBarras), fator: Number.isFinite(fator) && fator > 0 ? fator : 1, embalagem: true })
  }
  for (const e of Array.isArray(produto.codigosBarrasEmbalagem) ? produto.codigosBarrasEmbalagem : []) {
    const codigo = typeof e === 'object' && e ? (e as { codigo?: unknown }).codigo : e
    if (!tem(codigo)) continue
    const fator = typeof e === 'object' && e ? Number((e as { quantidade?: unknown }).quantidade) : NaN
    lista.push({ h: impressaoDoCodigo(sal, codigo), fator: Number.isFinite(fator) && fator > 0 ? fator : 1, embalagem: true })
  }
  return lista
}

/** O que a conferência local precisa de cada item da missão. */
export type ItemLocal = {
  requisicaoId: string
  produtoNome: string
  endereco: string | null
  enderecoConferido: boolean
  quantidade: number
  separada: number
  completo: boolean
  emFalta: boolean
  codigos: CodigoAceito[]
}

/** O que a conferência local precisa da missão. */
export type MissaoLocal = {
  id: string
  status: string
  sal: string
  itens: ItemLocal[]
  itemAtualId: string | null
  itensCompletos: number
  unidadesSeparadas: number
  /** Leituras que o servidor já recebeu (as mais recentes), pelo id que o coletor deu. */
  leiturasRecebidas: string[]
}

/** Leitura guardada no coletor até o servidor responder. */
export type LeituraPendente = {
  id: string
  missaoId: string
  valor: string
  requisicaoId?: string
  quantidade?: string
  digitado: boolean
  em: string
  /** O que o coletor mostrou ao operador: se o servidor decidir diferente, é divergência. */
  esperado: 'ok' | 'erro'
}

export type ResultadoLocal =
  | { ok: true; tipo: 'endereco'; requisicaoId: string }
  | { ok: true; tipo: 'produto'; requisicaoId: string; soma: number; embalagem: boolean }
  | { ok: false; mensagem: string; requisicaoId: string | null }

/**
 * Confere uma leitura com os dados da missão que estão no coletor e devolve a missão como
 * fica depois dela. Mesmas regras e mensagens de `biparRequisicao` (lib/servidor/logistica).
 */
export function aplicarLeituraLocal<M extends MissaoLocal>(
  missao: M,
  leitura: Pick<LeituraPendente, 'valor' | 'requisicaoId' | 'quantidade'>
): { missao: M; resultado: ResultadoLocal } {
  const recusa = (mensagem: string, requisicaoId: string | null = null) => ({ missao, resultado: { ok: false as const, mensagem, requisicaoId } })
  if (missao.status !== 'em_execucao') {
    return recusa(missao.status === 'pausada' ? 'Missão pausada: retome para continuar.' : 'Aceite a missão antes de bipar.')
  }
  const valor = String(leitura.valor ?? '').trim()
  if (!valor) return recusa('Bipe ou digite um código.')
  const alvo =
    (leitura.requisicaoId && missao.itens.find((i) => i.requisicaoId === leitura.requisicaoId && !i.completo)) ||
    missao.itens.find((i) => !i.completo)
  if (!alvo) return recusa('Todos os itens já foram separados. Conclua a missão.')
  const id = alvo.requisicaoId

  const trocar = (novo: ItemLocal): M => {
    const itens = missao.itens.map((i) => (i.requisicaoId === id ? { ...i, ...novo } : i))
    return {
      ...missao,
      itens,
      itemAtualId: itens.find((i) => !i.completo)?.requisicaoId ?? null,
      itensCompletos: itens.filter((i) => i.completo).length,
      unidadesSeparadas: arredQtd(itens.reduce((s, i) => s + Math.min(i.separada, i.quantidade), 0)),
    }
  }

  // 1º endereço: confirma que está no lugar certo.
  if (alvo.endereco && !alvo.enderecoConferido) {
    if (!confereEndereco(valor, alvo.endereco)) {
      return recusa(`ENDEREÇO INCORRETO: você bipou "${valor}", o produto fica em ${alvo.endereco}. Vá até o endereço e bipe a etiqueta dele.`, id)
    }
    return { missao: trocar({ ...alvo, enderecoConferido: true }), resultado: { ok: true, tipo: 'endereco', requisicaoId: id } }
  }

  // 2º produto.
  const impressao = impressaoDoCodigo(missao.sal, valor)
  const codigo = normalizarCodigo(valor) ? alvo.codigos.find((c) => c.h === impressao) : undefined
  if (!codigo) return recusa(`PRODUTO INCORRETO: o código "${valor}" não é de ${alvo.produtoNome || 'o produto desta ordem'}.`, id)
  if (alvo.separada >= alvo.quantidade - 1e-9) return recusa('QUANTIDADE A MAIS: esta ordem já está completa. Conclua a separação.', id)
  let vezes = 1
  if (leitura.quantidade != null && String(leitura.quantidade).trim() !== '') {
    vezes = numeroRecebido(leitura.quantidade)
    if (!Number.isFinite(vezes) || vezes <= 0) return recusa('Quantidade da leitura inválida: informe um número maior que zero.', id)
  }
  const soma = arredQtd(codigo.fator * vezes)
  const falta = arredQtd(alvo.quantidade - alvo.separada)
  if (soma > falta + 1e-9) {
    return recusa(
      codigo.embalagem
        ? `QUANTIDADE A MAIS: a caixa tem ${codigo.fator} e faltam só ${falta}. Abra a caixa e bipe as unidades.`
        : `QUANTIDADE A MAIS: a leitura soma ${soma} e faltam só ${falta}.`,
      id
    )
  }
  const separada = arredQtd(alvo.separada + soma)
  return {
    missao: trocar({ ...alvo, separada, completo: separada >= alvo.quantidade - 1e-9 }),
    resultado: { ok: true, tipo: 'produto', requisicaoId: id, soma, embalagem: codigo.embalagem },
  }
}

/**
 * A missão como o operador deve vê-la: o que veio do servidor mais as leituras que ainda
 * estão na fila do coletor. As que o servidor já recebeu não são somadas de novo.
 */
export function projetarMissao<M extends MissaoLocal>(missao: M, pendentes: readonly LeituraPendente[]): M {
  let atual = missao
  const recebidas = new Set(missao.leiturasRecebidas ?? [])
  for (const l of pendentes) {
    if (l.missaoId !== missao.id || recebidas.has(l.id)) continue
    atual = aplicarLeituraLocal(atual, l).missao
  }
  return atual
}

/** Quantas leituras o servidor guarda por missão para reconhecer um reenvio. */
export const LEITURAS_LEMBRADAS = 300
/** Quantas dessas vão na resposta para o coletor. */
export const LEITURAS_NA_TELA = 100
