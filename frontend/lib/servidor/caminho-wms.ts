/**
 * Caminho do depósito, áreas de cada local e bloqueio.
 *
 *  - Caminho: a ordem em que a pessoa anda. Vem da árvore de endereços (campo `sequencia`
 *    de local, rua, prédio, nível e posição — a ordem arrastada na tela Endereços). Em
 *    serpentina, as ruas alternam o sentido: sobe uma, desce a outra, sem voltar vazio ao
 *    começo. Endereço fora da árvore cai na ordem do código, depois dos demais.
 *  - Áreas: cada local tem recebimento, expedição e avaria prontas (ou usa as de outro local).
 *    Área não entra na guarda dirigida; do recebimento só se separa em último caso; o que
 *    está na avaria não conta como disponível para venda.
 *  - Galpão: o local dono das áreas mais os vizinhos que usam as áreas dele. Cada galpão recebe,
 *    separa e expede por conta própria; entre galpões a mercadoria anda por transferência.
 *  - Bloqueio: bloquear local, rua, prédio ou nível bloqueia todas as posições abaixo. O que
 *    está em posição bloqueada não é separado nem vendido.
 */
import { compararEnderecos } from '@/lib/missoes-separacao'
import { normalizarCodigo } from '@/lib/logistica'
import { AREAS_DO_LOCAL, type AreaDoLocal } from '@/lib/endereco-wms'
import { colecao, type Banco, type Registro } from '@/lib/servidor/banco-json'

const porSequencia = (a: Registro, b: Registro) =>
  (Number(a.sequencia) || 0) - (Number(b.sequencia) || 0) || String(a.codigo).localeCompare(String(b.codigo), undefined, { numeric: true })

/** Área do registro de endereço (recebimento, expedição ou avaria), ou null se é posição comum. */
export function areaDoRegistro(a: Registro | undefined): AreaDoLocal | null {
  return a && (AREAS_DO_LOCAL as readonly string[]).includes(String(a.area)) ? (a.area as AreaDoLocal) : null
}

/** Cadastro do endereço (posição, área ou vaga) pelo código completo. */
export function cadastroDoEndereco(banco: Banco, codigo: unknown): Registro | undefined {
  if (!codigo) return undefined
  const alvo = normalizarCodigo(codigo)
  return colecao(banco, 'enderecosWms').find((a) => a.codigoCompleto && normalizarCodigo(a.codigoCompleto) === alvo)
}

/** Área em que o código fica, ou null se é posição comum (ou não está cadastrado). */
export function areaDoEndereco(banco: Banco, codigo: unknown): AreaDoLocal | null {
  return areaDoRegistro(cadastroDoEndereco(banco, codigo))
}

/** Códigos (normalizados) dos endereços que são área, com a área de cada um. */
export function areasEspeciais(banco: Banco): Map<string, AreaDoLocal> {
  const mapa = new Map<string, AreaDoLocal>()
  for (const a of colecao(banco, 'enderecosWms')) {
    const area = areaDoRegistro(a)
    if (area && a.codigoCompleto) mapa.set(normalizarCodigo(a.codigoCompleto), area)
  }
  return mapa
}

/** Locais (galpões) na ordem da tela Endereços. */
export function locaisWms(banco: Banco): Registro[] {
  return colecao(banco, 'estruturaWms')
    .filter((n) => n.nivel === 'departamento')
    .sort(porSequencia)
}

/** Local cujas áreas este local usa: ele mesmo, ou o vizinho que ele aponta em `usaAreasDe`. */
export function localDasAreas(banco: Banco, local: Registro): Registro {
  const outro = local.usaAreasDe ? colecao(banco, 'estruturaWms').find((n) => n.id === local.usaAreasDe && n.nivel === 'departamento') : undefined
  return outro ?? local
}

/** Em trânsito: o que saiu de um galpão por transferência e ainda não chegou ao outro. Ninguém cadastra. */
export const LUGAR_EM_TRANSITO = 'EM-TRANSITO'
export const ehEmTransito = (codigo: unknown) => normalizarCodigo(codigo) === normalizarCodigo(LUGAR_EM_TRANSITO)

/** Local (galpão) em que o endereço fica: posições e áreas começam pela sigla do local (A-07-12-02-03, A-REC). */
export function localDoEndereco(banco: Banco, codigo: unknown): Registro | undefined {
  if (!codigo || ehEmTransito(codigo)) return undefined
  const sigla = String(codigo).trim().toUpperCase().split('-')[0]
  return locaisWms(banco).find((l) => String(l.codigo).toUpperCase() === sigla)
}

/**
 * Galpão do endereço, para a operação: o id do local dono das áreas (recebimento, expedição e
 * avaria) que o local do endereço usa. Locais vizinhos que dividem as áreas formam um galpão só.
 */
export function galpaoDoEndereco(banco: Banco, codigo: unknown): string | null {
  const local = localDoEndereco(banco, codigo)
  return local ? String(localDasAreas(banco, local).id) : null
}

/** O mesmo, para muitos endereços de uma vez (lê os locais uma vez só). */
export function leitorDeGalpao(banco: Banco): (codigo: unknown) => string | null {
  const porSigla = new Map(locaisWms(banco).map((l) => [String(l.codigo).toUpperCase(), String(localDasAreas(banco, l).id)]))
  return (codigo) => (codigo && !ehEmTransito(codigo) ? porSigla.get(String(codigo).trim().toUpperCase().split('-')[0]) ?? null : null)
}

/**
 * Separadores por local: a pessoa só recebe trabalho dos locais marcados no cadastro dela
 * (`locaisDeTrabalho`, ids de locais). Sem nenhum marcado, trabalha em todos. O supervisor
 * continua podendo entregar a tarefa a qualquer pessoa na hora.
 */
export function trabalhaNosEnderecos(banco: Banco, pessoaId: string, codigos: unknown[]): boolean {
  const pessoa = colecao(banco, 'funcionarios').find((f) => f.id === pessoaId)
  const marcados = Array.isArray(pessoa?.locaisDeTrabalho) ? (pessoa.locaisDeTrabalho as unknown[]).map(String) : []
  if (!marcados.length) return true
  const locais = locaisWms(banco)
  const validos = marcados.filter((id) => locais.some((l) => l.id === id))
  if (!validos.length) return true
  return codigos.every((codigo) => {
    const local = localDoEndereco(banco, codigo)
    return !local || validos.includes(String(local.id))
  })
}

/** Galpões da empresa: cada local com áreas próprias, com os vizinhos que usam as áreas dele. */
export function galpoes(banco: Banco): { id: string; codigo: string; nome: string; locais: string[] }[] {
  const locais = locaisWms(banco)
  return locais
    .filter((l) => localDasAreas(banco, l).id === l.id)
    .map((dono) => ({
      id: String(dono.id),
      codigo: String(dono.codigo),
      nome: String(dono.nome ?? dono.codigo),
      locais: locais.filter((l) => localDasAreas(banco, l).id === dono.id).map((l) => String(l.codigo)),
    }))
}

/** "Galpão A" ou, com vizinhos, "Galpão A (locais A e C)". */
export function nomeDoGalpao(banco: Banco, galpaoId: unknown): string {
  const g = galpoes(banco).find((x) => x.id === galpaoId)
  if (!g) return 'galpão'
  return g.locais.length > 1 ? `Galpão ${g.codigo} (locais ${g.locais.join(', ')})` : `Galpão ${g.codigo}`
}

/** Endereço da área (ex.: o recebimento) de um galpão, se existe e não está bloqueada. */
export function areaDoGalpao(banco: Banco, galpaoId: unknown, area: AreaDoLocal): string | null {
  if (!galpaoId) return null
  const registro = colecao(banco, 'enderecosWms').find((a) => a.localId === galpaoId && a.area === area && !a.vaga && a.codigoCompleto)
  return registro && !enderecosForaDeUso(banco).has(normalizarCodigo(registro.codigoCompleto)) ? String(registro.codigoCompleto) : null
}

/**
 * Endereço da área que vale quando a operação não diz o galpão: a do primeiro galpão (na ordem da
 * tela Endereços) que não está bloqueada.
 */
export function areaDoTipo(banco: Banco, area: AreaDoLocal): string | null {
  for (const g of galpoes(banco)) {
    const codigo = areaDoGalpao(banco, g.id, area)
    if (codigo) return codigo
  }
  return null
}

/**
 * Etiquetas que valem como expedição ao concluir a separação: a área e as vagas, fora as
 * bloqueadas. Com `galpaoId`, só as daquele galpão.
 */
export function lugaresDaExpedicao(banco: Banco, galpaoId?: string | null): string[] {
  const foraDeUso = enderecosForaDeUso(banco)
  return colecao(banco, 'enderecosWms')
    .filter((a) => a.area === 'expedicao' && a.codigoCompleto && (!galpaoId || a.localId === galpaoId) && !foraDeUso.has(normalizarCodigo(a.codigoCompleto)))
    .map((a) => String(a.codigoCompleto))
    .sort(compararEnderecos)
}

/** Ids dos nós da árvore bloqueados por si ou por alguém acima (local, rua, prédio, nível). */
function nosBloqueados(banco: Banco): Set<string> {
  const nos = colecao(banco, 'estruturaWms')
  const porId = new Map(nos.map((n) => [String(n.id), n]))
  const resultado = new Map<string, boolean>()
  const bloqueado = (n: Registro | undefined, passos = 0): boolean => {
    if (!n || passos > 8) return false
    const id = String(n.id)
    const sabido = resultado.get(id)
    if (sabido !== undefined) return sabido
    const valor = n.status === 'bloqueado' || bloqueado(n.parentId ? porId.get(String(n.parentId)) : undefined, passos + 1)
    resultado.set(id, valor)
    return valor
  }
  return new Set(nos.filter((n) => bloqueado(n)).map((n) => String(n.id)))
}

/**
 * Endereços (códigos normalizados) bloqueados: a própria posição, ou o nível, prédio, rua ou
 * local onde ela fica. Ninguém separa, repõe nem guarda neles.
 */
export function enderecosForaDeUso(banco: Banco): Set<string> {
  const bloqueados = nosBloqueados(banco)
  return new Set(
    colecao(banco, 'enderecosWms')
      .filter((a) => a.codigoCompleto && (a.status === 'bloqueado' || bloqueados.has(String(a.nivelId ?? a.localId ?? ''))))
      .map((a) => normalizarCodigo(a.codigoCompleto))
  )
}

/** Limite de peso (kg) de cada posição, definido no nível onde ela fica. Posição sem limite não entra. */
export function limitesDePeso(banco: Banco): Map<string, number> {
  const doNivel = new Map<string, number>()
  for (const n of colecao(banco, 'estruturaWms')) if (n.nivel === 'nivel' && Number(n.capacidadePesoKg) > 0) doNivel.set(String(n.id), Number(n.capacidadePesoKg))
  const mapa = new Map<string, number>()
  if (!doNivel.size) return mapa
  for (const a of colecao(banco, 'enderecosWms')) {
    const limite = a.nivelId ? doNivel.get(String(a.nivelId)) : undefined
    if (limite && a.codigoCompleto) mapa.set(normalizarCodigo(a.codigoCompleto), limite)
  }
  return mapa
}

/** Avaria: a mercadoria está na loja, mas não é para vender. */
export const areaForaDaVenda = (area: AreaDoLocal | null | undefined) => area === 'avaria'

/**
 * Guarda de devolução com problema que foi cancelada: a mercadoria continua na loja, sem lugar, e
 * não volta à venda. Sai desta conta quando a guarda é reaberta e termina (na avaria ou como perfeita).
 */
export function defeitoComGuardaCancelada(banco: Banco, r: Registro): boolean {
  if (r.status !== 'cancelada' || r.tipoOperacao !== 'armazenagem' || !r.devolucaoId || !r.produtoId) return false
  const condicao = condicaoDaDevolvida(banco, r)
  return !!condicao && condicao !== 'perfeita'
}

/**
 * Mercadoria devolvida com problema que já entrou no estoque e ainda não foi guardada (por
 * produto): não está na área de avaria, mas também não volta à venda. Cancelar a guarda não muda isso.
 */
export function comProblemaAGuardar(banco: Banco): Map<string, number> {
  const total = new Map<string, number>()
  for (const r of colecao(banco, 'requisicoes')) {
    if (!r.devolucaoId || !r.produtoId || r.tipoOperacao !== 'armazenagem' || r.status === 'concluida') continue
    const condicao = condicaoDaDevolvida(banco, r)
    if (condicao && condicao !== 'perfeita') total.set(String(r.produtoId), (total.get(String(r.produtoId)) ?? 0) + (Number(r.quantidade) || 0))
  }
  return total
}

/** Condição da mercadoria de uma guarda de devolução: a de quem guarda (nesta vez ou antes de reabrir) ou a da baixa. */
export function condicaoDaDevolvida(banco: Banco, r: Registro): string | null {
  type Conferencia = Record<string, { qualidade?: { condicao?: string } | null } | undefined>
  const condicao = (q: unknown) => (q as { condicao?: string } | null | undefined)?.condicao
  const deQuemGuarda = condicao(r.qualidade) ?? condicao(r.qualidadeAnterior)
  if (deQuemGuarda) return deQuemGuarda
  const d = colecao(banco, 'devolucoesVenda').find((x) => x.id === r.devolucaoId)
  return (d?.conferencia as Conferencia | undefined)?.[String(r.devolucaoItemId)]?.qualidade?.condicao ?? null
}

/**
 * Quanto de cada produto está na loja mas não pode ser vendido: na avaria, em endereço
 * bloqueado, ou devolvido com problema. Única conta do "bloqueado" do disponível.
 */
export function foraDaVendaPorProduto(banco: Banco): Map<string, number> {
  const total = comProblemaAGuardar(banco)
  const areas = areasEspeciais(banco)
  const foraDeUso = enderecosForaDeUso(banco)
  if (areas.size || foraDeUso.size) {
    for (const s of colecao(banco, 'saldosEndereco')) {
      const codigo = normalizarCodigo(s.endereco)
      // O que está na expedição já foi vendido: sai do disponível pela reserva do pedido, não por aqui.
      if (areas.get(codigo) === 'expedicao' || (!foraDeUso.has(codigo) && !areaForaDaVenda(areas.get(codigo)))) continue
      const id = String(s.produtoId)
      total.set(id, (total.get(id) ?? 0) + (Number(s.quantidade) || 0))
    }
  }
  return total
}

/** O mesmo, de um produto só. */
export function bloqueadoEmAreas(banco: Banco, produtoId: string): number {
  return Math.round((foraDaVendaPorProduto(banco).get(produtoId) ?? 0) * 1000) / 1000
}

// ─── Caminho ─────────────────────────────────────────────────────────────────

export type ParametrosCaminho = { serpentina: boolean }

export function parametrosCaminho(banco: Banco): ParametrosCaminho {
  const p = (banco.caminhoWms as Partial<ParametrosCaminho> | undefined) ?? {}
  return { serpentina: p.serpentina === true }
}

/** Endereços da árvore na ordem do caminho (códigos completos). */
export function enderecosNoCaminho(banco: Banco, parametros = parametrosCaminho(banco)): string[] {
  const filhosDe = new Map<string, Registro[]>()
  for (const n of colecao(banco, 'estruturaWms')) {
    const pai = String(n.parentId ?? '')
    filhosDe.set(pai, [...(filhosDe.get(pai) ?? []), n])
  }
  const apsDe = new Map<string, Registro[]>()
  for (const a of colecao(banco, 'enderecosWms')) {
    if (!a.nivelId) continue
    const nivel = String(a.nivelId)
    apsDe.set(nivel, [...(apsDe.get(nivel) ?? []), a])
  }
  const filhos = (id: string) => [...(filhosDe.get(id) ?? [])].sort(porSequencia)
  const ordem: string[] = []
  for (const departamento of filhos('')) {
    filhos(departamento.id).forEach((rua, indice) => {
      const predios = filhos(rua.id)
      // Serpentina: ruas em posição par vão do começo ao fim; as ímpares voltam.
      if (parametros.serpentina && indice % 2 === 1) predios.reverse()
      for (const predio of predios) {
        for (const nivel of filhos(predio.id)) {
          for (const ap of [...(apsDe.get(nivel.id) ?? [])].sort(porSequencia)) {
            if (ap.codigoCompleto) ordem.push(String(ap.codigoCompleto))
          }
        }
      }
    })
  }
  return ordem
}

/** Compara dois endereços pela ordem do caminho (monte uma vez e use em toda a ordenação). */
export function comparadorDoCaminho(banco: Banco): (a: string | null | undefined, b: string | null | undefined) => number {
  const posicao = new Map<string, number>()
  enderecosNoCaminho(banco).forEach((codigo, i) => posicao.set(normalizarCodigo(codigo), i))
  return (a, b) => {
    const pa = a ? posicao.get(normalizarCodigo(a)) : undefined
    const pb = b ? posicao.get(normalizarCodigo(b)) : undefined
    if (pa != null && pb != null) return pa - pb
    if (pa != null) return -1
    if (pb != null) return 1
    return compararEnderecos(a, b)
  }
}
