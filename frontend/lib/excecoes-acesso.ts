/**
 * Exceções de acesso por pessoa: o que uma pessoa pode A MAIS ou A MENOS que o cargo dela.
 *
 * Cada exceção vale para uma tela, tem motivo obrigatório e data de fim opcional. Ao vencer
 * (ou ao ser encerrada pelo Administrador) deixa de valer sozinha e continua registrada.
 * "Retirar" vale mais que "Dar": se as duas tocam o mesmo item, a pessoa fica sem.
 *
 * Só o Administrador cria ou encerra exceções, pelo servidor (POST/DELETE
 * /funcionarios/:id/excecoes), que guarda quem fez e quando (lib/servidor/excecoes-acesso).
 */
import { CATALOGO_TELAS, chaveLiberacao, telaDoCatalogo } from '@/lib/liberacoes'
import { ITEM_VER, desligarPermitida, ligarPermitida, normalizarPermitidas, permitidasDoCargo, rotuloPermitida, type AcessoGravado } from '@/lib/permissoes'

export type TipoExcecao = 'conceder' | 'retirar'

export type ExcecaoAcesso = {
  id: string
  tipo: TipoExcecao
  tela: string
  /** Itens da tela ("ver", "create", "finalizar", "campo:preco-venda"…). */
  itens: string[]
  motivo: string
  /** Último dia em que vale (AAAA-MM-DD); null = até alguém encerrar. */
  validaAte: string | null
  criadaEm: string
  criadaPor: string
  encerradaEm?: string | null
  encerradaPor?: string | null
}

export const ROTULO_TIPO_EXCECAO: Record<TipoExcecao, string> = {
  conceder: 'Dar a mais',
  retirar: 'Tirar',
}

export type SituacaoExcecao = 'vale' | 'vencida' | 'encerrada'

export function hojeIso(d = new Date()): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

export function situacaoExcecao(e: ExcecaoAcesso, hoje: string): SituacaoExcecao {
  if (e.encerradaEm) return 'encerrada'
  if (e.validaAte && e.validaAte < hoje) return 'vencida'
  return 'vale'
}

export function excecoesValidas(lista: readonly ExcecaoAcesso[] | null | undefined, hoje: string): ExcecaoAcesso[] {
  return (lista ?? []).filter((e) => situacaoExcecao(e, hoje) === 'vale')
}

/** Lista do permitido do cargo com as exceções que valem hoje (retirar vale mais que dar). */
export function aplicarExcecoes(permitidas: readonly string[], excecoes: readonly ExcecaoAcesso[] | null | undefined, hoje: string): string[] {
  let lista = normalizarPermitidas(permitidas)
  const validas = excecoesValidas(excecoes, hoje)
  for (const e of validas.filter((x) => x.tipo === 'conceder')) {
    const tela = telaDoCatalogo(e.tela)
    if (tela) for (const item of e.itens) lista = ligarPermitida(lista, tela, item)
  }
  for (const e of validas.filter((x) => x.tipo === 'retirar')) {
    const tela = telaDoCatalogo(e.tela)
    if (tela) for (const item of e.itens) lista = desligarPermitida(lista, tela, item)
  }
  return lista
}

/** O que a pessoa pode hoje: cargo (lista do permitido) + exceções. Administrador = tudo. */
export function permitidasDaPessoa(
  cargo: { acesso?: AcessoGravado | null } | null | undefined,
  excecoes: readonly ExcecaoAcesso[] | null | undefined,
  hoje: string
): { administrador: boolean; permitidas: string[] } {
  if (cargo?.acesso?.administrador) return { administrador: true, permitidas: [] }
  return { administrador: false, permitidas: aplicarExcecoes(cargo ? permitidasDoCargo(cargo.acesso) : [], excecoes, hoje) }
}

/** "Orçamentos: Criar; Fechar pedido" — para listas e histórico. */
export function descreverExcecao(e: Pick<ExcecaoAcesso, 'tela' | 'itens'>): string {
  const tela = telaDoCatalogo(e.tela)
  const nomes = e.itens.map((i) => rotuloPermitida(chaveLiberacao(e.tela, i)).split(': ').slice(1).join(': '))
  return `${tela?.rotulo ?? e.tela}: ${nomes.join('; ')}`
}

export type ExcecaoNova = { tipo: TipoExcecao; tela: string; itens: string[]; motivo: string; validaAte: string | null }

/** Confere uma exceção nova vinda da tela. Devolve a exceção limpa ou a mensagem de erro. */
export function validarExcecaoNova(corpo: unknown, hoje: string): { excecao: ExcecaoNova } | { erro: string } {
  const c = (corpo ?? {}) as Record<string, unknown>
  const tipo = c.tipo === 'conceder' || c.tipo === 'retirar' ? c.tipo : null
  if (!tipo) return { erro: 'Escolha se a exceção dá acesso a mais ou tira acesso.' }
  const tela = telaDoCatalogo(String(c.tela ?? ''))
  if (!tela) return { erro: 'Escolha a tela da exceção.' }
  const validos = [ITEM_VER, ...tela.acoes, ...tela.detalhes.map((d) => d.chave)]
  const itens = [...new Set((Array.isArray(c.itens) ? c.itens : []).map(String))].filter((i) => validos.includes(i))
  if (!itens.length) return { erro: 'Marque pelo menos um item da tela.' }
  const motivo = String(c.motivo ?? '').trim()
  if (motivo.length < 5) return { erro: 'Escreva o motivo da exceção (pelo menos 5 letras).' }
  if (motivo.length > 300) return { erro: 'O motivo pode ter no máximo 300 letras.' }
  const validaAte = c.validaAte ? String(c.validaAte) : null
  if (validaAte && !/^\d{4}-\d{2}-\d{2}$/.test(validaAte)) return { erro: 'Data de fim inválida.' }
  if (validaAte && validaAte < hoje) return { erro: 'A data de fim não pode ser antes de hoje.' }
  // Na ordem do catálogo, para ler igual em todo lugar.
  return { excecao: { tipo, tela: tela.chave, itens: validos.filter((i) => itens.includes(i)), motivo, validaAte } }
}

// ─── "Quem pode…?" ───────────────────────────────────────────────────────────

export type PermissaoDoCatalogo = { chave: string; rotulo: string }

/** Todas as permissões do catálogo ("Clientes: abrir a tela", "Orçamentos: Fechar pedido"…). */
export function todasAsPermissoes(): PermissaoDoCatalogo[] {
  return CATALOGO_TELAS.flatMap((t) =>
    [ITEM_VER, ...t.acoes, ...t.detalhes.map((d) => d.chave)].map((i) => {
      const chave = chaveLiberacao(t.chave, i)
      return { chave, rotulo: rotuloPermitida(chave) }
    })
  )
}

type CargoQuem = { id: string; nome: string; acesso?: AcessoGravado | null }
type PessoaQuem = {
  id: string
  nome: string
  cargoId?: string | null
  dataDesligamento?: string | null
  ativo?: boolean
  acesso?: { habilitado?: boolean; excecoes?: ExcecaoAcesso[] | null } | null
}

export type QuemPode = {
  cargos: { id: string; nome: string; administrador: boolean }[]
  pessoas: { id: string; nome: string; cargo: string; como: string }[]
  /** Pessoas cujo cargo pode, mas uma exceção tira. */
  semPorExcecao: { id: string; nome: string; cargo: string }[]
}

/** Quem pode uma permissão hoje: cargos e pessoas ativas com login (pelo cargo ou por exceção). */
export function quemPode(chave: string, cargos: readonly CargoQuem[], pessoas: readonly PessoaQuem[], hoje: string): QuemPode {
  const cargoPode = (c: CargoQuem | undefined) => !!c && (!!c.acesso?.administrador || permitidasDoCargo(c.acesso).includes(chave))
  const resultado: QuemPode = {
    cargos: cargos.filter((c) => cargoPode(c)).map((c) => ({ id: c.id, nome: c.nome, administrador: !!c.acesso?.administrador })),
    pessoas: [],
    semPorExcecao: [],
  }
  for (const p of pessoas) {
    if (!p.acesso?.habilitado || p.ativo === false || (p.dataDesligamento && p.dataDesligamento <= hoje)) continue
    const cargo = cargos.find((c) => c.id === p.cargoId)
    const nomeCargo = cargo?.nome ?? 'Sem cargo'
    const { administrador, permitidas } = permitidasDaPessoa(cargo, p.acesso.excecoes, hoje)
    const pode = administrador || permitidas.includes(chave)
    if (pode) {
      const porExcecao = !cargoPode(cargo)
      const fim = excecoesValidas(p.acesso.excecoes, hoje).find((e) => e.tipo === 'conceder' && chave.startsWith(`${e.tela}/`))?.validaAte
      resultado.pessoas.push({
        id: p.id,
        nome: p.nome,
        cargo: nomeCargo,
        como: porExcecao ? `por exceção${fim ? ` até ${fim.split('-').reverse().join('/')}` : ''}` : 'pelo cargo',
      })
    } else if (cargoPode(cargo)) {
      resultado.semPorExcecao.push({ id: p.id, nome: p.nome, cargo: nomeCargo })
    }
  }
  resultado.pessoas.sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'))
  return resultado
}
