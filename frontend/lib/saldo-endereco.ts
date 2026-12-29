/** Regras do saldo por endereço usadas pela tela e pelo servidor. */

type LugarDoProduto = { tipo: 'picking' | 'pulmao' | null; minimo: number; quantidade: number; lancado: boolean }

/** Picking com menos que o mínimo. Endereço que nunca teve saldo lançado ainda não é controlado: não conta. */
export function pickingAbaixoDoMinimo(e: LugarDoProduto): boolean {
  return e.tipo === 'picking' && e.lancado && e.minimo > 0 && e.quantidade < e.minimo
}

type Lugar = LugarDoProduto & {
  endereco: string
  area: 'recebimento' | 'expedicao' | 'avaria' | 'transito' | null
  foraDeUso: boolean
  bloqueadoAteContagem: boolean
  reposicaoAberta: number | null
  contagemAberta: number | null
}
type Linha = { estoque: number; controlaEndereco: boolean; aEnderecar: number; enderecos: Lugar[] }

export type SituacaoDoProduto = { tom: 'neutro' | 'atencao' | 'problema' | 'andamento'; texto: string }

/** A situação que mais pede ação, uma só por produto (a lista mostra; o painel detalha). */
export function situacaoDoProduto(l: Linha): SituacaoDoProduto {
  if (!l.controlaEndereco) return l.estoque > 1e-9 ? { tom: 'neutro', texto: 'Sem controle por endereço' } : { tom: 'neutro', texto: 'Sem estoque' }
  if (l.aEnderecar > 1e-9) return { tom: 'problema', texto: 'Sem lugar' }
  if (l.aEnderecar < -1e-9) return { tom: 'problema', texto: 'Lugares somam a mais' }
  const cheios = l.enderecos.filter((e) => e.quantidade > 0)
  if (cheios.some((e) => e.foraDeUso)) return { tom: 'problema', texto: 'Endereço bloqueado' }
  if (l.enderecos.some((e) => e.bloqueadoAteContagem && e.contagemAberta == null)) return { tom: 'problema', texto: 'Bloqueado até contagem' }
  const baixos = l.enderecos.filter(pickingAbaixoDoMinimo)
  if (baixos.some((e) => e.reposicaoAberta == null)) return { tom: 'atencao', texto: 'Picking abaixo do mínimo' }
  if (l.enderecos.some((e) => e.contagemAberta != null)) return { tom: 'andamento', texto: 'Em contagem' }
  if (baixos.length) return { tom: 'andamento', texto: 'Reposição a caminho' }
  return l.estoque > 1e-9 ? { tom: 'neutro', texto: 'Em ordem' } : { tom: 'neutro', texto: 'Sem estoque' }
}

/** Onde ir buscar: picking com saldo, depois pulmão, depois recebimento. `outros` = mais lugares com saldo. */
export function ondePegar(l: Pick<Linha, 'enderecos'>): { endereco: string | null; outros: number } {
  const ordem = (e: Lugar) => (e.tipo === 'picking' ? 0 : e.tipo === 'pulmao' ? 1 : e.area === 'recebimento' ? 2 : 3)
  const cheios = l.enderecos.filter((e) => e.quantidade > 0)
  const pegaveis = cheios.filter((e) => ordem(e) < 3 && !e.foraDeUso && !e.bloqueadoAteContagem).sort((a, b) => ordem(a) - ordem(b))
  return { endereco: pegaveis[0]?.endereco ?? null, outros: cheios.length - (pegaveis.length ? 1 : 0) }
}
