/**
 * Endereços do estoque na API local: Local → Rua → Prédio → Nível → Posição.
 * Coleções no db.json:
 *   estruturaWms: nós da árvore (local, rua, prédio, nível). O local é gravado como
 *                 `departamento` e a posição como `apartamento` (nomes que já estavam nos dados).
 *   enderecosWms: posições (folhas), com o código completo LOCAL-RUA-PRÉDIO-NÍVEL-POSIÇÃO, e as
 *                 áreas de cada local (recebimento, expedição com as vagas, e avaria), que têm
 *                 `area` e `localId` no lugar de `nivelId`.
 *
 * Situação: `ativo` (em uso) ou `bloqueado`. Bloquear um nó bloqueia tudo abaixo dele
 * (ver enderecosForaDeUso em caminho-wms.ts).
 */
import {
  AREAS_DO_LOCAL,
  codigoDaArea,
  interpretarCodigosWms,
  interpretarListaWms,
  normalizarParteEnderecoWms,
  normalizarVagaExpedicao,
  REGRAS_ENDERECO_WMS,
  ROTULO_AREA,
  SIGLA_AREA,
  validarParteEnderecoWms,
  type AreaDoLocal,
  type ParteEnderecoWms,
} from '@/lib/endereco-wms'
import { alterarBanco, colecao, lerBanco, novoId, type Banco, type Registro } from '@/lib/servidor/banco-json'
import { areaDoRegistro, enderecosForaDeUso, locaisWms } from '@/lib/servidor/caminho-wms'
import { atividadesDaPessoa } from '@/lib/servidor/funcoes-logistica'
import { normalizarCodigo } from '@/lib/logistica'
import { acompanharEnderecosRenomeados, limparSaldosZerados, usoDoEndereco } from '@/lib/servidor/enderecos-em-uso'
import { numeroRecebido } from '@/lib/numero-brasileiro'
import { chaveDoLugar, contextoDasLinhas, pickingsDoProduto } from '@/lib/servidor/estoque-enderecos'

const NIVEIS = ['departamento', 'rua', 'predio', 'nivel'] as const
type Nivel = (typeof NIVEIS)[number]

const FILHO: Record<Nivel, Nivel | 'apartamento'> = {
  departamento: 'rua',
  rua: 'predio',
  predio: 'nivel',
  nivel: 'apartamento',
}

const LIMITE_GERACAO = 5000

export class ErroWms extends Error {
  constructor(
    mensagem: string,
    public status = 400
  ) {
    super(mensagem)
  }
}

type Resposta = { corpo: unknown; status?: number }

// ─── Utilitários ─────────────────────────────────────────────────────────────

function nos(banco: Banco) {
  return colecao(banco, 'estruturaWms')
}

function aps(banco: Banco) {
  return colecao(banco, 'enderecosWms')
}

function ordenar<T extends Registro>(lista: T[]): T[] {
  return [...lista].sort(
    (a, b) =>
      (Number(a.sequencia) || 0) - (Number(b.sequencia) || 0) ||
      String(a.codigo).localeCompare(String(b.codigo), undefined, { numeric: true })
  )
}

function codigoValido(parte: ParteEnderecoWms, valor: unknown): string {
  const bruto = String(valor ?? '').trim()
  const erro = validarParteEnderecoWms(parte, bruto)
  if (erro) throw new ErroWms(erro)
  return normalizarParteEnderecoWms(parte, bruto)
}

function statusValido(valor: unknown): string {
  const s = String(valor ?? 'ativo')
  if (!['ativo', 'bloqueado'].includes(s)) throw new ErroWms('Situação inválida: use em uso ou bloqueada.')
  return s
}

/** Limite de peso (kg) de cada posição do nível; vazio ou zero = sem limite. */
function pesoValido(valor: unknown): number | null {
  const peso = String(valor ?? '').trim() === '' ? 0 : numeroRecebido(valor)
  if (!Number.isFinite(peso) || peso < 0) throw new ErroWms('Limite de peso: informe um número em kg (ou deixe vazio).')
  return peso || null
}

// ─── Áreas do local (recebimento, expedição e avaria) ────────────────────────

function areasDoLocal(banco: Banco, localId: unknown): Registro[] {
  return aps(banco).filter((a) => a.localId === localId && areaDoRegistro(a))
}

/** Cria as áreas que faltam no local (as três, sem vaga). Local que usa as de outro não ganha. */
export function garantirAreasDoLocal(banco: Banco, local: Registro) {
  if (local.usaAreasDe) return
  const atuais = areasDoLocal(banco, local.id)
  for (const area of AREAS_DO_LOCAL) {
    if (atuais.some((a) => a.area === area && !a.vaga)) continue
    aps(banco).push({
      id: novoId(),
      localId: local.id,
      area,
      codigo: SIGLA_AREA[area],
      status: 'ativo',
      codigoCompleto: codigoDaArea(String(local.codigo), area),
    })
  }
}

/** Tira as áreas do local (ele vai usar as de outro, ou está sendo excluído). Recusa se alguma está em uso. */
function removerAreasDoLocal(banco: Banco, local: Registro, motivo: string) {
  const areas = areasDoLocal(banco, local.id)
  const usos = areas.map((a) => usoDoEndereco(banco, a)).filter(Boolean)
  if (usos.length) throw new ErroWms(`${motivo}: ${usos.slice(0, 3).join('; ')}. Esvazie as áreas antes.`, 409)
  limparSaldosZerados(banco, areas)
  const ids = new Set(areas.map((a) => a.id))
  banco.enderecosWms = aps(banco).filter((a) => !ids.has(a.id))
}

/** Define de quem são as áreas do local: próprias (vazio) ou as de um local vizinho. */
function definirAreasDoLocal(banco: Banco, local: Registro, usaAreasDe: unknown) {
  const alvoId = String(usaAreasDe ?? '').trim() || null
  if ((local.usaAreasDe ?? null) === alvoId) return
  if (alvoId) {
    const alvo = nos(banco).find((n) => n.id === alvoId && n.nivel === 'departamento')
    if (!alvo || alvo.id === local.id) throw new ErroWms('Escolha outro local para compartilhar as áreas.')
    if (alvo.usaAreasDe) throw new ErroWms(`O local ${alvo.codigo} já usa as áreas de outro. Escolha um local que tenha as próprias áreas.`)
    const dependente = nos(banco).find((n) => n.usaAreasDe === local.id)
    if (dependente) throw new ErroWms(`O local ${dependente.codigo} usa as áreas deste. Mude isso nele antes.`, 409)
    removerAreasDoLocal(banco, local, `Não dá para passar a usar as áreas do local ${alvo.codigo}`)
    local.usaAreasDe = alvo.id
    return
  }
  local.usaAreasDe = null
  garantirAreasDoLocal(banco, local)
}

/** Códigos de departamento → nível do nó informado. */
function cadeiaCodigos(banco: Banco, noId: string): Partial<Record<Nivel, string>> {
  const resultado: Partial<Record<Nivel, string>> = {}
  let atual = nos(banco).find((n) => n.id === noId)
  while (atual) {
    resultado[atual.nivel as Nivel] = String(atual.codigo)
    atual = atual.parentId ? nos(banco).find((n) => n.id === atual!.parentId) : undefined
  }
  return resultado
}

/**
 * Recalcula o código completo de todas as posições e áreas (após mudar a árvore). Quem guardava
 * o código antigo (produtos, saldos, requisições) acompanha.
 */
export function recalcularApartamentos(banco: Banco) {
  const renomeados = new Map<string, string>()
  for (const ap of aps(banco)) {
    const anterior = typeof ap.codigoCompleto === 'string' ? ap.codigoCompleto : ''
    const area = areaDoRegistro(ap)
    if (area) {
      const local = nos(banco).find((n) => n.id === ap.localId)
      const codigoCompleto = codigoDaArea(String(local?.codigo ?? ''), area, ap.vaga ? String(ap.vaga) : null)
      if (anterior && anterior !== codigoCompleto) renomeados.set(anterior, codigoCompleto)
      ap.codigoCompleto = codigoCompleto
      continue
    }
    const c = cadeiaCodigos(banco, String(ap.nivelId))
    const codigoCompleto = [c.departamento, c.rua, c.predio, c.nivel, ap.codigo].join('-')
    if (anterior && anterior !== codigoCompleto) renomeados.set(anterior, codigoCompleto)
    Object.assign(ap, {
      departamento: c.departamento ?? '',
      rua: c.rua ?? '',
      predio: c.predio ?? '',
      nivel: c.nivel ?? '',
      codigoCompleto,
    })
  }
  atualizarEnderecosDosProdutos(banco, renomeados)
  acompanharEnderecosRenomeados(banco, renomeados)
}

/** O picking do produto guarda o código completo: acompanha quando o endereço é renomeado ou movido. */
function atualizarEnderecosDosProdutos(banco: Banco, renomeados: Map<string, string>) {
  if (!renomeados.size) return
  const mapa = new Map([...renomeados].map(([de, para]) => [normalizarCodigo(de), para]))
  for (const produto of colecao(banco, 'produtos')) {
    const enderecos = produto.enderecosEstoque as Record<string, unknown>[] | undefined
    if (!Array.isArray(enderecos)) continue
    for (const e of enderecos) {
      const novo = e.endereco ? mapa.get(normalizarCodigo(e.endereco)) : undefined
      if (novo) e.endereco = novo
    }
  }
}

function idsDescendentes(banco: Banco, id: string): string[] {
  const ids = [id]
  for (let i = 0; i < ids.length; i++) {
    for (const filho of nos(banco)) if (filho.parentId === ids[i]) ids.push(filho.id)
  }
  return ids
}

function proximaSequencia(lista: Registro[]): number {
  return lista.reduce((max, item) => Math.max(max, Number(item.sequencia) || 0), 0) + 1
}

function garantirNo(banco: Banco, nivel: Nivel, codigo: string, parentId: string | null, nome?: string) {
  const irmaos = nos(banco).filter((n) => (n.parentId ?? null) === parentId)
  const existente = irmaos.find((n) => n.codigo === codigo)
  if (existente) return { no: existente, criado: false }
  const no: Registro = {
    id: novoId(),
    nivel,
    codigo,
    nome: nome?.trim() || codigo,
    parentId,
    sequencia: proximaSequencia(irmaos),
    status: 'ativo',
  }
  nos(banco).push(no)
  if (nivel === 'departamento') garantirAreasDoLocal(banco, no)
  return { no, criado: true }
}

/** Posição ou área com a marca de bloqueio herdado de cima (o cadastro dela pode estar "em uso"). */
function paraTela(a: Registro, foraDeUso: Set<string>) {
  return { ...a, bloqueadoPorCima: a.status !== 'bloqueado' && foraDeUso.has(normalizarCodigo(a.codigoCompleto)) }
}

function montarArvore(banco: Banco) {
  const todosAps = aps(banco)
  const foraDeUso = enderecosForaDeUso(banco)
  const montar = (parentId: string | null, bloqueadoPorCima: boolean): Record<string, unknown>[] =>
    ordenar(nos(banco).filter((n) => (n.parentId ?? null) === parentId)).map((n) => {
      const filhos = montar(n.id, bloqueadoPorCima || n.status === 'bloqueado')
      const qtdAqui = n.nivel === 'nivel' ? todosAps.filter((a) => a.nivelId === n.id).length : 0
      const qtdFilhos = filhos.reduce((s, f) => s + (Number(f.qtdApartamentos) || 0), 0)
      const areas =
        n.nivel === 'departamento'
          ? areasDoLocal(banco, n.id)
              .sort((a, b) => String(a.codigoCompleto).localeCompare(String(b.codigoCompleto)))
              .map((a) => paraTela(a, foraDeUso))
          : undefined
      return { ...n, bloqueadoPorCima, filhos, areas, qtdApartamentos: qtdAqui + qtdFilhos }
    })
  return montar(null, false)
}

// ─── Mapa: o que está em cada posição e área ─────────────────────────────────

export type ProdutoNoEndereco = {
  produtoId: string
  nome: string
  sku: string | null
  unidade: string
  quantidade: number
  tipo: 'picking' | 'pulmao' | null
  minimo: number
  maximo: number
  lancado: boolean
  contadoEm: string | null
  /** Nº da reposição e da contagem abertas para o produto aqui, se houver. */
  reposicaoAberta: number | null
  contagemAberta: number | null
}

/** Posições de um local, com o que há em cada uma, e o que há nas áreas. Chave = código completo. */
function mapaDoDeposito(banco: Banco) {
  const { reposicoes, contagens, foraDeUso } = contextoDasLinhas(banco)
  const produtos = new Map(colecao(banco, 'produtos').map((p) => [String(p.id), p]))
  const conteudo = new Map<string, Map<string, ProdutoNoEndereco>>()
  const lugar = (codigo: unknown, p: Registro): ProdutoNoEndereco => {
    const chave = normalizarCodigo(codigo)
    const aqui = conteudo.get(chave) ?? new Map<string, ProdutoNoEndereco>()
    conteudo.set(chave, aqui)
    const existente = aqui.get(String(p.id))
    if (existente) return existente
    const novo: ProdutoNoEndereco = { produtoId: String(p.id), nome: String(p.nomeVenda ?? ''), sku: (p.sku as string) ?? null, unidade: String(p.unidade ?? 'UN'), quantidade: 0, tipo: null, minimo: 0, maximo: 0, lancado: false, contadoEm: null, reposicaoAberta: reposicoes.get(chaveDoLugar(p.id, codigo)) ?? null, contagemAberta: contagens.get(chaveDoLugar(p.id, codigo)) ?? null }
    aqui.set(novo.produtoId, novo)
    return novo
  }
  for (const p of produtos.values()) {
    if (p.ativo === false) continue
    for (const c of pickingsDoProduto(p)) Object.assign(lugar(c.endereco, p), { tipo: 'picking', minimo: c.minimo, maximo: c.maximo })
  }
  for (const s of colecao(banco, 'saldosEndereco')) {
    const p = produtos.get(String(s.produtoId))
    const quantidade = Number(s.quantidade) || 0
    // Saldo zerado só interessa se ali é o picking do produto.
    if (!p || (quantidade <= 0 && !conteudo.get(normalizarCodigo(s.endereco))?.has(String(p.id)))) continue
    const x = lugar(s.endereco, p)
    Object.assign(x, { quantidade, lancado: true, contadoEm: typeof s.contadoEm === 'string' ? s.contadoEm : null, tipo: x.tipo ?? 'pulmao' })
  }
  const lista = (codigo: unknown) => [...(conteudo.get(normalizarCodigo(codigo))?.values() ?? [])]
  return {
    posicoes: ordenar(aps(banco).filter((a) => a.nivelId)).map((a) => ({
      id: String(a.id),
      nivelId: String(a.nivelId),
      codigo: String(a.codigo),
      codigoCompleto: String(a.codigoCompleto),
      status: String(a.status ?? 'ativo'),
      bloqueadoPorCima: a.status !== 'bloqueado' && foraDeUso.has(normalizarCodigo(a.codigoCompleto)),
      produtos: lista(a.codigoCompleto),
    })),
    areas: aps(banco)
      .filter((a) => areaDoRegistro(a))
      .map((a) => ({ id: String(a.id), produtos: lista(a.codigoCompleto).filter((x) => x.quantidade > 0).length })),
  }
}
export type MapaDoDeposito = ReturnType<typeof mapaDoDeposito>
export type PosicaoDoMapa = MapaDoDeposito['posicoes'][number]

// ─── Cadastro em lote (listas/faixas ou códigos colados) ─────────────────────

type Combinacao = [departamento: string, rua: string, predio: string, nivel: string, apartamento: string]

type PlanoGeracao = {
  combinacoes: Combinacao[]
  nomeDepartamento?: string
}

function listaObrigatoria(parte: ParteEnderecoWms, texto: unknown): string[] {
  const { valores, erro } = interpretarListaWms(parte, String(texto ?? ''))
  if (erro) throw new ErroWms(erro)
  return valores
}

function planejar(banco: Banco, corpo: Record<string, unknown>): PlanoGeracao {
  if (typeof corpo.codigos === 'string') {
    const { codigos, erros } = interpretarCodigosWms(corpo.codigos)
    if (erros.length) throw new ErroWms(`Linha ${erros[0].linha}: ${erros[0].erro}`)
    if (!codigos.length) throw new ErroWms('Cole pelo menos um código.')
    if (codigos.length > LIMITE_GERACAO) {
      throw new ErroWms(`São ${codigos.length} códigos. O limite por vez é ${LIMITE_GERACAO}.`)
    }
    return { combinacoes: codigos.map((c) => c.split('-') as Combinacao) }
  }

  let departamento: string
  let nomeDepartamento: string | undefined
  if (corpo.departamentoId) {
    const no = nos(banco).find((n) => n.id === corpo.departamentoId && n.nivel === 'departamento')
    if (!no) throw new ErroWms('Local não encontrado.', 404)
    departamento = String(no.codigo)
  } else {
    departamento = codigoValido('departamento', corpo.departamentoCodigo)
    nomeDepartamento = String(corpo.departamentoNome ?? '')
  }
  const ruas = listaObrigatoria('rua', corpo.ruas)
  const predios = listaObrigatoria('predio', corpo.predios)
  const niveis = listaObrigatoria('nivel', corpo.niveis)
  const apartamentos = listaObrigatoria('apartamento', corpo.apartamentos)
  const total = ruas.length * predios.length * niveis.length * apartamentos.length
  if (total > LIMITE_GERACAO) {
    throw new ErroWms(`Isso dá ${total} endereços. O limite por vez é ${LIMITE_GERACAO}.`)
  }
  const combinacoes: Combinacao[] = []
  for (const rua of ruas)
    for (const predio of predios)
      for (const nivel of niveis)
        for (const ap of apartamentos) combinacoes.push([departamento, rua, predio, nivel, ap])
  return { combinacoes, nomeDepartamento }
}

/** Acha um nó pelo caminho de códigos, sem criar. */
function acharNo(banco: Banco, codigos: string[]): Registro | undefined {
  let pai: string | null = null
  let no: Registro | undefined
  for (const codigo of codigos) {
    no = nos(banco).find((n) => (n.parentId ?? null) === pai && n.codigo === codigo)
    if (!no) return undefined
    pai = no.id
  }
  return no
}

function apartamentoExiste(banco: Banco, c: Combinacao): boolean {
  const nivel = acharNo(banco, c.slice(0, 4))
  return Boolean(nivel && aps(banco).some((a) => a.nivelId === nivel.id && a.codigo === c[4]))
}

function previa(banco: Banco, plano: PlanoGeracao) {
  const novos = plano.combinacoes.filter((c) => !apartamentoExiste(banco, c))
  const codigos = novos.map((c) => c.join('-'))
  const exemplos = codigos.length > 9 ? [...codigos.slice(0, 8), '…', codigos[codigos.length - 1]] : codigos
  return {
    total: plano.combinacoes.length,
    novos: novos.length,
    existentes: plano.combinacoes.length - novos.length,
    exemplos,
  }
}

function gerar(banco: Banco, plano: PlanoGeracao) {
  const expandir = new Set<string>()
  const novos: Registro[] = []
  let pulados = 0
  for (const [dep, rua, predio, nivel, codigo] of plano.combinacoes) {
    const noDep = garantirNo(banco, 'departamento', dep, null, plano.nomeDepartamento).no
    const noRua = garantirNo(banco, 'rua', rua, noDep.id).no
    const noPredio = garantirNo(banco, 'predio', predio, noRua.id).no
    const noNivel = garantirNo(banco, 'nivel', nivel, noPredio.id).no
    for (const id of [noDep.id, noRua.id, noPredio.id, noNivel.id]) expandir.add(id)
    const irmaos = aps(banco).filter((a) => a.nivelId === noNivel.id)
    if (irmaos.some((a) => a.codigo === codigo)) {
      pulados++
      continue
    }
    const novo: Registro = {
      id: novoId(),
      nivelId: noNivel.id,
      codigo,
      status: 'ativo',
      sequencia: proximaSequencia(irmaos),
    }
    aps(banco).push(novo)
    novos.push(novo)
  }
  recalcularApartamentos(banco)
  // Os códigos novos vão para as etiquetas; os ids, para a lista abrir onde mudou.
  return { criados: novos.length, pulados, codigos: novos.map((a) => String(a.codigoCompleto)), idsParaExpandir: [...expandir] }
}

// ─── Vagas da expedição ──────────────────────────────────────────────────────

/** Vaga da expedição do local (A-EXP-01): onde a separação pronta espera para sair. */
function criarVagaDaExpedicao(banco: Banco, corpo: Record<string, unknown>): Registro {
  const local = nos(banco).find((n) => n.id === corpo.localId && n.nivel === 'departamento')
  if (!local) throw new ErroWms('Local não encontrado.', 404)
  if (local.usaAreasDe) throw new ErroWms(`O local ${local.codigo} usa a expedição de outro local. Crie a vaga lá.`)
  const vaga = normalizarVagaExpedicao(corpo.vaga)
  if (!vaga) throw new ErroWms('Vaga: informe um número de 1 a 99.')
  const area: AreaDoLocal = 'expedicao'
  if (aps(banco).some((a) => a.localId === local.id && a.area === area && a.vaga === vaga)) {
    throw new ErroWms(`A vaga ${vaga} já existe na expedição do local ${local.codigo}.`, 409)
  }
  const nova: Registro = {
    id: novoId(),
    localId: local.id,
    area,
    vaga,
    nome: String(corpo.nome ?? '').trim().slice(0, 40) || null,
    codigo: `${SIGLA_AREA[area]}-${vaga}`,
    status: 'ativo',
    codigoCompleto: codigoDaArea(String(local.codigo), area, vaga),
  }
  aps(banco).push(nova)
  return nova
}

// ─── Mover (arrastar) ────────────────────────────────────────────────────────

function reposicionar(irmaos: Registro[], item: Registro, alvo: Registro, posicao: string) {
  const lista = ordenar(irmaos.filter((i) => i.id !== item.id))
  const indice = lista.findIndex((i) => i.id === alvo.id)
  lista.splice(posicao === 'antes' ? indice : indice + 1, 0, item)
  lista.forEach((i, n) => {
    i.sequencia = n + 1
  })
}

/** Quem trabalha no depósito (a função do cargo tem atividade da logística) e os locais de cada um. */
function pessoasELocais(banco: Banco) {
  const locais = locaisWms(banco).map((l) => ({ id: String(l.id), codigo: String(l.codigo), nome: String(l.nome ?? l.codigo) }))
  const pessoas = colecao(banco, 'funcionarios')
    .filter((f) => f.ativo !== false && atividadesDaPessoa(banco, String(f.id)).length > 0)
    .map((f) => ({
      id: String(f.id),
      nome: String(f.nome ?? ''),
      locais: (Array.isArray(f.locaisDeTrabalho) ? (f.locaisDeTrabalho as unknown[]).map(String) : []).filter((id) => locais.some((l) => l.id === id)),
    }))
    .sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'))
  return { locais, pessoas }
}

// ─── Entrada ─────────────────────────────────────────────────────────────────

export async function tratarWms(
  metodo: string,
  segmentos: string[],
  params: URLSearchParams,
  corpo: Record<string, unknown>
): Promise<Resposta | null> {
  const [recurso, id, acao] = segmentos

  if (recurso === 'estrutura-wms') {
    // Separadores por local: em que locais cada pessoa do depósito trabalha (vazio = todos).
    if (id === 'pessoas') {
      if (metodo === 'GET') {
        const banco = await lerBanco()
        return { corpo: pessoasELocais(banco) }
      }
      if (metodo === 'PUT' && acao) {
        const resultado = await alterarBanco((banco) => {
          const pessoa = colecao(banco, 'funcionarios').find((f) => f.id === acao)
          if (!pessoa) throw new ErroWms('Pessoa não encontrada.', 404)
          if (!Array.isArray(corpo.locais)) throw new ErroWms('Informe os locais em que a pessoa trabalha.')
          const validos = locaisWms(banco).map((l) => String(l.id))
          const marcados = [...new Set((corpo.locais as unknown[]).map(String))]
          const estranho = marcados.find((l) => !validos.includes(l))
          if (estranho) throw new ErroWms('Um dos locais marcados não existe mais em Endereços. Atualize a tela e marque de novo.', 409)
          // Todos marcados é o mesmo que nenhum: a pessoa trabalha em qualquer local, inclusive nos que forem criados depois.
          pessoa.locaisDeTrabalho = marcados.length === validos.length ? [] : marcados
          return pessoasELocais(banco)
        })
        return { corpo: resultado }
      }
      throw new ErroWms('Ação não suportada.', 405)
    }
    if (metodo === 'GET' && !id) {
      const banco = await lerBanco()
      return { corpo: { arvore: montarArvore(banco) } }
    }
    if (metodo === 'GET' && id === 'mapa') return { corpo: mapaDoDeposito(await lerBanco()) }
    if (metodo === 'POST' && (id === 'gerar-preview' || id === 'gerar')) {
      if (id === 'gerar-preview') {
        const banco = await lerBanco()
        return { corpo: previa(banco, planejar(banco, corpo)) }
      }
      const resultado = await alterarBanco((banco) => gerar(banco, planejar(banco, corpo)))
      return { corpo: resultado }
    }
    if (metodo === 'POST' && !id) {
      const no = await alterarBanco((banco) => {
        const pai = corpo.parentId ? nos(banco).find((n) => n.id === corpo.parentId) : null
        if (corpo.parentId && !pai) throw new ErroWms('Item pai não encontrado.', 404)
        const nivel = pai ? FILHO[pai.nivel as Nivel] : 'departamento'
        if (!nivel || nivel === 'apartamento') throw new ErroWms('Abaixo do nível vão posições.')
        const codigo = codigoValido(nivel, corpo.codigo)
        const parentId = pai?.id ?? null
        if (nos(banco).some((n) => (n.parentId ?? null) === parentId && n.codigo === codigo)) {
          throw new ErroWms(`Já existe ${REGRAS_ENDERECO_WMS[nivel].rotulo.toLowerCase()} ${codigo} aqui.`, 409)
        }
        const { no: novo } = garantirNo(banco, nivel, codigo, parentId, String(corpo.nome ?? ''))
        novo.status = statusValido(corpo.status)
        if (nivel === 'departamento' && corpo.usaAreasDe) definirAreasDoLocal(banco, novo, corpo.usaAreasDe)
        if (nivel === 'nivel' && corpo.capacidadePesoKg !== undefined) novo.capacidadePesoKg = pesoValido(corpo.capacidadePesoKg)
        return novo
      })
      return { corpo: { item: no, ...no }, status: 201 }
    }
    if (id && acao === 'mover' && metodo === 'PATCH') {
      await alterarBanco((banco) => {
        const no = nos(banco).find((n) => n.id === id)
        const alvo = nos(banco).find((n) => n.id === corpo.alvoId)
        if (!no || !alvo) throw new ErroWms('Item não encontrado.', 404)
        let novoPai: string | null
        if (corpo.posicao === 'dentro') {
          if (FILHO[alvo.nivel as Nivel] !== no.nivel) throw new ErroWms('Não dá para mover para esse nível.')
          novoPai = alvo.id
        } else {
          if (alvo.nivel !== no.nivel) throw new ErroWms('Só dá para reordenar itens do mesmo nível.')
          novoPai = (alvo.parentId as string | null) ?? null
        }
        if (idsDescendentes(banco, no.id).includes(String(novoPai))) throw new ErroWms('Movimento inválido.')
        if (nos(banco).some((n) => n.id !== no.id && (n.parentId ?? null) === novoPai && n.codigo === no.codigo)) {
          throw new ErroWms(`Já existe ${no.codigo} no destino.`, 409)
        }
        no.parentId = novoPai
        const irmaos = nos(banco).filter((n) => (n.parentId ?? null) === novoPai)
        if (corpo.posicao === 'dentro') no.sequencia = proximaSequencia(irmaos.filter((n) => n.id !== no.id))
        else reposicionar(irmaos, no, alvo, String(corpo.posicao))
        recalcularApartamentos(banco)
      })
      return { corpo: { ok: true } }
    }
    if (id && (metodo === 'PUT' || metodo === 'PATCH')) {
      const no = await alterarBanco((banco) => {
        const no = nos(banco).find((n) => n.id === id)
        if (!no) throw new ErroWms('Item não encontrado.', 404)
        const codigo = codigoValido(no.nivel as Nivel, corpo.codigo ?? no.codigo)
        if (nos(banco).some((n) => n.id !== no.id && (n.parentId ?? null) === (no.parentId ?? null) && n.codigo === codigo)) {
          throw new ErroWms(`Já existe ${codigo} aqui.`, 409)
        }
        no.codigo = codigo
        if (corpo.nome !== undefined) no.nome = String(corpo.nome).trim() || codigo
        if (corpo.status !== undefined) no.status = statusValido(corpo.status)
        if (no.nivel === 'departamento' && corpo.usaAreasDe !== undefined) definirAreasDoLocal(banco, no, corpo.usaAreasDe)
        if (no.nivel === 'nivel' && corpo.capacidadePesoKg !== undefined) no.capacidadePesoKg = pesoValido(corpo.capacidadePesoKg)
        recalcularApartamentos(banco)
        return no
      })
      return { corpo: { item: no, ...no } }
    }
    if (id && metodo === 'DELETE') {
      await alterarBanco((banco) => {
        const no = nos(banco).find((n) => n.id === id)
        if (!no) throw new ErroWms('Item não encontrado.', 404)
        const dependente = nos(banco).find((n) => n.usaAreasDe === no.id)
        if (dependente) throw new ErroWms(`Não dá para excluir: o local ${dependente.codigo} usa as áreas deste. Mude isso nele antes.`, 409)
        const ids = idsDescendentes(banco, id)
        // As áreas do local saem junto com ele.
        const apsAbaixo = aps(banco).filter((a) => ids.includes(String(a.nivelId)) || a.localId === no.id)
        const usos = apsAbaixo.map((a) => usoDoEndereco(banco, a)).filter(Boolean)
        if (usos.length) {
          throw new ErroWms(`Não dá para excluir: ${usos.slice(0, 3).join('; ')}${usos.length > 3 ? ` e mais ${usos.length - 3} endereço(s)` : ''}. Realoque antes de excluir.`, 409)
        }
        limparSaldosZerados(banco, apsAbaixo)
        banco.estruturaWms = nos(banco).filter((n) => !ids.includes(n.id))
        banco.enderecosWms = aps(banco).filter((a) => !apsAbaixo.includes(a))
      })
      return { corpo: { ok: true } }
    }
    return null
  }

  if (recurso === 'enderecos-wms') {
    if (metodo === 'GET' && !id) {
      const banco = await lerBanco()
      let lista = aps(banco)
      // Picking e guarda escolhem só posição: as áreas ficam fora da busca.
      if (params.get('somentePosicoes') === '1') lista = lista.filter((a) => !areaDoRegistro(a))
      const nivelId = params.get('nivelId')
      if (nivelId) lista = ordenar(lista.filter((a) => a.nivelId === nivelId))
      const termo = (params.get('q') ?? '').trim().toUpperCase()
      if (termo) {
        const partes = termo.split(/[\s-]+/).filter(Boolean)
        lista = lista.filter((a) => {
          const segs = String(a.codigoCompleto).split('-')
          const texto = String(a.codigoCompleto)
          return texto.includes(termo) || partes.every((p) => segs.includes(p) || texto.includes(p))
        })
        lista = [...lista].sort((a, b) =>
          String(a.codigoCompleto).localeCompare(String(b.codigoCompleto), undefined, { numeric: true })
        )
      }
      const take = Number(params.get('take') ?? 0)
      if (take > 0) lista = lista.slice(0, take)
      const foraDeUso = enderecosForaDeUso(banco)
      return { corpo: { enderecos: lista.map((a) => paraTela(a, foraDeUso)), total: lista.length } }
    }
    if (metodo === 'GET' && id) {
      const banco = await lerBanco()
      const ap = aps(banco).find((a) => a.id === id)
      if (!ap) throw new ErroWms('Endereço não encontrado.', 404)
      return { corpo: { endereco: ap } }
    }
    if (metodo === 'POST' && !id) {
      const ap = await alterarBanco((banco) => {
        if (corpo.localId) return criarVagaDaExpedicao(banco, corpo)
        const nivel = nos(banco).find((n) => n.id === corpo.nivelId && n.nivel === 'nivel')
        if (!nivel) throw new ErroWms('Escolha um nível para a posição.', 404)
        const codigo = codigoValido('apartamento', corpo.codigo)
        const irmaos = aps(banco).filter((a) => a.nivelId === nivel.id)
        if (irmaos.some((a) => a.codigo === codigo)) throw new ErroWms(`A posição ${codigo} já existe neste nível.`, 409)
        const novo: Registro = {
          id: novoId(),
          nivelId: nivel.id,
          codigo,
          status: statusValido(corpo.status),
          sequencia: proximaSequencia(irmaos),
        }
        aps(banco).push(novo)
        recalcularApartamentos(banco)
        return novo
      })
      return { corpo: { endereco: ap, ...ap }, status: 201 }
    }
    if (id && acao === 'mover' && metodo === 'PATCH') {
      await alterarBanco((banco) => {
        const ap = aps(banco).find((a) => a.id === id)
        const alvo = aps(banco).find((a) => a.id === corpo.alvoId)
        if (!ap || !alvo) throw new ErroWms('Posição não encontrada.', 404)
        if (areaDoRegistro(ap) || areaDoRegistro(alvo)) throw new ErroWms('As áreas do local não mudam de lugar.')
        if (aps(banco).some((a) => a.id !== ap.id && a.nivelId === alvo.nivelId && a.codigo === ap.codigo)) {
          throw new ErroWms(`A posição ${ap.codigo} já existe no destino.`, 409)
        }
        ap.nivelId = alvo.nivelId
        reposicionar(aps(banco).filter((a) => a.nivelId === alvo.nivelId), ap, alvo, String(corpo.posicao))
        recalcularApartamentos(banco)
      })
      return { corpo: { ok: true } }
    }
    if (id && (metodo === 'PUT' || metodo === 'PATCH')) {
      const ap = await alterarBanco((banco) => {
        const ap = aps(banco).find((a) => a.id === id)
        if (!ap) throw new ErroWms('Endereço não encontrado.', 404)
        if (corpo.status !== undefined) ap.status = statusValido(corpo.status)
        // Área: o código vem do local. Só a situação e o nome da vaga mudam.
        if (areaDoRegistro(ap)) {
          if (ap.vaga && corpo.nome !== undefined) ap.nome = String(corpo.nome ?? '').trim().slice(0, 40) || null
          return ap
        }
        const codigo = codigoValido('apartamento', corpo.codigo ?? ap.codigo)
        if (aps(banco).some((a) => a.id !== ap.id && a.nivelId === ap.nivelId && a.codigo === codigo)) {
          throw new ErroWms(`A posição ${codigo} já existe neste nível.`, 409)
        }
        ap.codigo = codigo
        recalcularApartamentos(banco)
        return ap
      })
      return { corpo: { endereco: ap, ...ap } }
    }
    if (id && metodo === 'DELETE') {
      await alterarBanco((banco) => {
        const ap = aps(banco).find((a) => a.id === id)
        if (!ap) throw new ErroWms('Endereço não encontrado.', 404)
        const area = areaDoRegistro(ap)
        if (area && !ap.vaga) throw new ErroWms(`A área de ${ROTULO_AREA[area].toLowerCase()} faz parte do local e não é excluída. Para não usá-la, bloqueie.`, 409)
        const uso = usoDoEndereco(banco, ap)
        if (uso) throw new ErroWms(`Não dá para excluir: ${uso}. Realoque antes de excluir.`, 409)
        limparSaldosZerados(banco, [ap])
        banco.enderecosWms = aps(banco).filter((a) => a.id !== id)
      })
      return { corpo: { ok: true } }
    }
    return null
  }

  return null
}