/**
 * Acesso do cargo como LISTA DO QUE É PERMITIDO ("tela/item").
 *
 * Tudo começa negado: o cargo só pode o que está na lista. Um item novo do catálogo
 * (lib/liberacoes) nasce desligado para todos até o Administrador marcar.
 *
 * Itens de cada tela: "ver" (abrir a tela) + as ações (criar, editar…) + os detalhes
 * (ações especiais e campos). Dependências valem sempre: sem "ver" nada vale; um detalhe
 * só vale com a ação de que depende (lib/liberacoes, campo `depende`).
 *
 * Compatibilidade: as telas e o servidor ainda leem o formato antigo (páginas + permissões
 * "modulo:acao" + bloqueios). `detalhadoDasPermitidas` gera esse formato a partir da lista,
 * sempre na hora da leitura, então um item novo do catálogo já sai bloqueado.
 */
import {
  CATALOGO_TELAS,
  chaveLiberacao,
  itemLiberado,
  itensDaTela,
  rotuloLiberacao,
  type AcessoDetalhado,
  type TelaCatalogo,
} from '@/lib/liberacoes'

export const ITEM_VER = 'ver'

/** O acesso gravado no cargo: novo (lista do permitido) ou antigo (páginas, permissões e bloqueios). */
export type AcessoGravado = {
  administrador?: boolean
  permitidas?: string[] | null
  paginas?: string[]
  permissoes?: string[]
  bloqueios?: string[]
}

/** Ações das quais o item depende (basta uma). Lista vazia = só precisa de "ver". */
function exigencias(tela: TelaCatalogo, item: string): string[] {
  const detalhe = tela.detalhes.find((d) => d.chave === item)
  if (!detalhe?.depende) return []
  const lista = Array.isArray(detalhe.depende) ? detalhe.depende : [detalhe.depende]
  return lista.filter((a) => (tela.acoes as readonly string[]).includes(a))
}

/** Só chaves do catálogo e só o que tem as dependências cumpridas. */
export function normalizarPermitidas(lista: readonly string[]): string[] {
  const marcadas = new Set(lista)
  const saida: string[] = []
  for (const tela of CATALOGO_TELAS) {
    if (!marcadas.has(chaveLiberacao(tela.chave, ITEM_VER))) continue
    saida.push(chaveLiberacao(tela.chave, ITEM_VER))
    for (const item of itensDaTela(tela)) {
      if (!marcadas.has(chaveLiberacao(tela.chave, item))) continue
      const precisa = exigencias(tela, item)
      if (precisa.length && !precisa.some((a) => marcadas.has(chaveLiberacao(tela.chave, a)))) continue
      saida.push(chaveLiberacao(tela.chave, item))
    }
  }
  return saida
}

/** Lista do permitido a partir do formato da tela de cargos (páginas, permissões e bloqueios). */
export function permitidasDoDetalhado(acesso: AcessoDetalhado): string[] {
  const lista: string[] = []
  for (const tela of CATALOGO_TELAS) {
    if (!acesso.paginas.includes(tela.chave)) continue
    lista.push(chaveLiberacao(tela.chave, ITEM_VER))
    for (const item of itensDaTela(tela)) if (itemLiberado(acesso, tela, item)) lista.push(chaveLiberacao(tela.chave, item))
  }
  return normalizarPermitidas(lista)
}

/**
 * Conversão única dos cargos gravados no formato antigo, sem ganhar nem perder acesso.
 * "Aprovar" na tela Clientes (que na prática liberava editar cliente já aprovado) vira o
 * detalhe "Editar cliente já aprovado".
 */
export function converterAcessoAntigo(acesso: AcessoGravado): string[] {
  const antigo: AcessoDetalhado = { paginas: acesso.paginas ?? [], permissoes: acesso.permissoes ?? [], bloqueios: acesso.bloqueios ?? [] }
  const lista = permitidasDoDetalhado(antigo)
  const aprovavaEmClientes =
    antigo.paginas.includes('clientes') && antigo.permissoes.includes('clientes:approve') && !antigo.bloqueios.includes('clientes/approve')
  return aprovavaEmClientes ? normalizarPermitidas([...lista, 'clientes/editar-aprovado']) : lista
}

/** Formato antigo (o que as telas e o servidor leem), gerado a partir da lista do permitido. */
export function detalhadoDasPermitidas(permitidas: readonly string[]): AcessoDetalhado {
  const marcadas = new Set(normalizarPermitidas(permitidas))
  const paginas: string[] = []
  const permissoes = new Set<string>()
  const bloqueios: string[] = []
  for (const tela of CATALOGO_TELAS) {
    if (!marcadas.has(chaveLiberacao(tela.chave, ITEM_VER))) continue
    paginas.push(tela.chave)
    if (tela.modulo) permissoes.add(`${tela.modulo}:view`)
    for (const item of itensDaTela(tela)) {
      const chave = chaveLiberacao(tela.chave, item)
      if (!marcadas.has(chave)) {
        bloqueios.push(chave)
        continue
      }
      if (tela.modulo && (tela.acoes as readonly string[]).includes(item)) permissoes.add(`${tela.modulo}:${item}`)
    }
  }
  return { paginas, permissoes: [...permissoes], bloqueios }
}

/** Acesso do cargo no formato que as telas e o servidor leem (novo ou antigo). */
export function acessoDetalhadoDoCargo(acesso: AcessoGravado | null | undefined): AcessoDetalhado {
  if (Array.isArray(acesso?.permitidas)) return detalhadoDasPermitidas(acesso.permitidas)
  return { paginas: acesso?.paginas ?? [], permissoes: acesso?.permissoes ?? [], bloqueios: acesso?.bloqueios ?? [] }
}

/** Lista do permitido do cargo (convertendo, se ainda estiver no formato antigo). */
export function permitidasDoCargo(acesso: AcessoGravado | null | undefined): string[] {
  if (Array.isArray(acesso?.permitidas)) return normalizarPermitidas(acesso.permitidas)
  return converterAcessoAntigo(acesso ?? {})
}

// ─── Edição da lista (tela de cargos) ────────────────────────────────────────

/** A lista tem o item desta tela. */
export function temPermitida(lista: readonly string[], tela: TelaCatalogo, item: string): boolean {
  return lista.includes(chaveLiberacao(tela.chave, item))
}

/** Liga um item e o que ele exige: "ver" e, num detalhe, a (primeira) ação de que depende. */
export function ligarPermitida(lista: readonly string[], tela: TelaCatalogo, item: string): string[] {
  const marcadas = new Set(lista)
  marcadas.add(chaveLiberacao(tela.chave, ITEM_VER))
  if (item !== ITEM_VER) {
    marcadas.add(chaveLiberacao(tela.chave, item))
    const precisa = exigencias(tela, item)
    if (precisa.length && !precisa.some((a) => marcadas.has(chaveLiberacao(tela.chave, a)))) {
      marcadas.add(chaveLiberacao(tela.chave, precisa[0]))
    }
  }
  return normalizarPermitidas([...marcadas])
}

/** Desliga um item. Sem "ver" a tela sai inteira; detalhes que dependiam da ação saem junto. */
export function desligarPermitida(lista: readonly string[], tela: TelaCatalogo, item: string): string[] {
  const prefixo = `${tela.chave}/`
  if (item === ITEM_VER) return normalizarPermitidas(lista.filter((c) => !c.startsWith(prefixo)))
  return normalizarPermitidas(lista.filter((c) => c !== chaveLiberacao(tela.chave, item)))
}

/** Detalhes que saem junto se a ação for desligada (para avisar antes). */
export function dependentesDaAcao(lista: readonly string[], tela: TelaCatalogo, acao: string): string[] {
  const depois = new Set(desligarPermitida(lista, tela, acao))
  return tela.detalhes.filter((d) => temPermitida(lista, tela, d.chave) && !depois.has(chaveLiberacao(tela.chave, d.chave))).map((d) => d.rotulo)
}

export type NivelAtalho = 'nenhum' | 'consulta' | 'operador' | 'tudo'

export const ATALHOS: readonly { nivel: NivelAtalho; rotulo: string; explicacao: string }[] = [
  { nivel: 'nenhum', rotulo: 'Nenhum', explicacao: 'Tira o acesso a todas as telas deste grupo.' },
  { nivel: 'consulta', rotulo: 'Só consulta', explicacao: 'Abre as telas, sem criar, editar nem excluir.' },
  { nivel: 'operador', rotulo: 'Operador', explicacao: 'Ver, criar e editar. Sem excluir, aprovar nem as liberações especiais.' },
  { nivel: 'tudo', rotulo: 'Tudo', explicacao: 'Tudo o que as telas deste grupo permitem.' },
]

/** Aplica um atalho às telas de um grupo; as telas de fora ficam como estão. */
export function aplicarAtalho(lista: readonly string[], telas: readonly TelaCatalogo[], nivel: NivelAtalho): string[] {
  const chaves = new Set(telas.map((t) => t.chave))
  const fora = lista.filter((c) => !chaves.has(c.split('/')[0]))
  const novas: string[] = []
  if (nivel !== 'nenhum') {
    for (const tela of telas) {
      novas.push(chaveLiberacao(tela.chave, ITEM_VER))
      if (nivel === 'consulta') continue
      for (const a of tela.acoes) if (nivel === 'tudo' || a === 'create' || a === 'edit') novas.push(chaveLiberacao(tela.chave, a))
      if (nivel === 'tudo') for (const d of tela.detalhes) novas.push(chaveLiberacao(tela.chave, d.chave))
    }
  }
  return normalizarPermitidas([...fora, ...novas])
}

/** "Clientes: abrir a tela" / "Clientes: Criar" — para resumos e mensagens. */
export function rotuloPermitida(chave: string): string {
  const [telaChave, item] = chave.split('/')
  if (item !== ITEM_VER) return rotuloLiberacao(chave)
  const tela = CATALOGO_TELAS.find((t) => t.chave === telaChave)
  return `${tela?.rotulo ?? telaChave}: abrir a tela`
}

/** O que uma lista tem a mais e a menos que a outra (rótulos prontos para mostrar). */
export function diferencaPermitidas(antes: readonly string[], depois: readonly string[]): { ganha: string[]; perde: string[] } {
  const a = new Set(normalizarPermitidas(antes))
  const d = new Set(normalizarPermitidas(depois))
  return {
    ganha: [...d].filter((c) => !a.has(c)).map(rotuloPermitida),
    perde: [...a].filter((c) => !d.has(c)).map(rotuloPermitida),
  }
}

export type ResumoTelaPermitida = { tela: TelaCatalogo; pode: string[]; fora: string[] }

/** Por tela aberta: o que o cargo pode e o que fica de fora dentro dela. */
export function resumoPermitidas(lista: readonly string[]): ResumoTelaPermitida[] {
  const marcadas = new Set(normalizarPermitidas(lista))
  const saida: ResumoTelaPermitida[] = []
  for (const tela of CATALOGO_TELAS) {
    if (!marcadas.has(chaveLiberacao(tela.chave, ITEM_VER))) continue
    const pode: string[] = []
    const fora: string[] = []
    for (const item of itensDaTela(tela)) {
      const rotulo = rotuloLiberacao(chaveLiberacao(tela.chave, item)).slice(tela.rotulo.length + 2)
      ;(marcadas.has(chaveLiberacao(tela.chave, item)) ? pode : fora).push(rotulo)
    }
    saida.push({ tela, pode, fora })
  }
  return saida
}

/**
 * Acesso de cargo pronto para gravar: só o administrador e a lista do permitido normalizada.
 * Os campos antigos saem (são gerados na leitura).
 */
export function acessoParaGravar(acesso: AcessoGravado): { administrador: boolean; permitidas: string[] } {
  const administrador = !!acesso.administrador
  if (administrador) return { administrador, permitidas: [] }
  if (Array.isArray(acesso.permitidas)) return { administrador, permitidas: normalizarPermitidas(acesso.permitidas) }
  // Corpo no formato da tela de cargos (sem a lista): converte o que está marcado.
  return {
    administrador,
    permitidas: permitidasDoDetalhado({ paginas: acesso.paginas ?? [], permissoes: acesso.permissoes ?? [], bloqueios: acesso.bloqueios ?? [] }),
  }
}
