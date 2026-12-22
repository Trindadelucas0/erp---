/**
 * Cadastro de fornecedor (puro): planos e CFOPs liberados e fornecedores do mesmo grupo.
 *
 * O banco guarda só os ids; a tela mostra código e descrição, buscados no catálogo. Item que o
 * catálogo não tem (excluído, ou catálogo ainda carregando) continua na lista, com aviso escrito,
 * e volta igual ao salvar: abrir o cadastro nunca apaga o que estava gravado.
 */
import type { PlanoCfopPar } from '@/components/fornecedores/lista-pares-plano-cfop'
import type { ItemCatalogo } from '@/components/fornecedores/selecao-multipla-catalogo'

export type ItemDoCatalogo = { id: string; codigo?: string; descricao?: string; nome?: string; tipo?: string }
/** null = ainda carregando. */
export type Catalogo = readonly ItemDoCatalogo[] | null

const achar = (id: string, catalogo: Catalogo) => catalogo?.find((i) => i.id === id)
const semNome = (catalogo: Catalogo) => (catalogo === null ? 'carregando…' : 'não encontrado no cadastro')

/** Itens da tela a partir dos ids gravados (sem código até o catálogo chegar). */
export function itensDosIds(ids: readonly string[] | null | undefined): ItemCatalogo[] {
  return (ids ?? []).filter(Boolean).map((id) => ({ id, codigo: '', descricao: '' }))
}

export function completarItens(itens: readonly ItemCatalogo[], catalogo: Catalogo): ItemCatalogo[] {
  return itens.map((item) => {
    if (item.codigo) return item
    const achado = achar(item.id, catalogo)
    return achado?.codigo
      ? { id: item.id, codigo: achado.codigo, descricao: achado.descricao || achado.nome || '', tipo: achado.tipo }
      : { ...item, descricao: semNome(catalogo) }
  })
}

export function completarPares(pares: readonly PlanoCfopPar[], planos: Catalogo, cfops: Catalogo): PlanoCfopPar[] {
  return pares.map((par) => {
    const [plano] = completarItens([{ id: par.planoFinanceiroId, codigo: par.planoCodigo, descricao: par.planoDescricao, tipo: par.planoTipo }], planos)
    const [cfop] = completarItens([{ id: par.cfopId, codigo: par.cfopCodigo, descricao: par.cfopDescricao }], cfops)
    return {
      ...par,
      ...(par.planoFinanceiroId ? { planoCodigo: plano.codigo, planoDescricao: plano.descricao, planoTipo: plano.tipo } : {}),
      ...(par.cfopId ? { cfopCodigo: cfop.codigo, cfopDescricao: cfop.descricao } : {}),
    }
  })
}

export type FornecedorDaRede = {
  id: string
  nome: string
  cpf?: string | null
  cnpj?: string | null
  fornecedoresVinculadosIds?: string[] | null
}

export type FornecedorRelacionadoItem = {
  id: string
  nome: string
  documento: string | null
  /** Vínculo feito neste cadastro (dá para remover aqui). */
  vinculoDireto: boolean
}

/**
 * Fornecedores do mesmo grupo: os vinculados neste cadastro e os que chegam pela rede (vínculo
 * feito no cadastro do outro, ou em comum com um terceiro). O vínculo vale nos dois sentidos.
 */
export function fornecedoresRelacionados(
  fornecedores: readonly FornecedorDaRede[],
  idAtual: string,
  vinculadosIds: readonly string[]
): FornecedorRelacionadoItem[] {
  const vizinhos = new Map<string, Set<string>>()
  const ligar = (a: string, b: string) => {
    for (const [de, para] of [[a, b], [b, a]]) vizinhos.set(de, (vizinhos.get(de) ?? new Set()).add(para))
  }
  for (const f of fornecedores) {
    // Do cadastro aberto vale o que está na tela, e não o que está gravado.
    if (f.id !== idAtual) for (const id of f.fornecedoresVinculadosIds ?? []) ligar(f.id, id)
  }
  for (const id of vinculadosIds) ligar(idAtual, id)

  const alcancados = new Set([idAtual])
  // O Set cresce durante a volta: percorre a rede inteira.
  for (const id of alcancados) for (const vizinho of vizinhos.get(id) ?? []) alcancados.add(vizinho)
  return fornecedores
    .filter((f) => f.id !== idAtual && alcancados.has(f.id))
    .map((f) => ({ id: f.id, nome: f.nome, documento: f.cnpj || f.cpf || null, vinculoDireto: vinculadosIds.includes(f.id) }))
    .sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'))
}