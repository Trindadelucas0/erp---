/**
 * Estrutura WMS na API local: Departamento → Rua → Prédio → Nível → Apartamento.
 * Coleções no db.json:
 *   estruturaWms: nós da árvore (departamento, rua, predio, nivel)
 *   enderecosWms: apartamentos (folhas), com o código completo DEP-RUA-PRÉDIO-NÍVEL-APTO
 */
import {
  interpretarCodigosWms,
  interpretarListaWms,
  normalizarParteEnderecoWms,
  REGRAS_ENDERECO_WMS,
  validarParteEnderecoWms,
  type ParteEnderecoWms,
} from '@/lib/endereco-wms'
import { alterarBanco, colecao, lerBanco, novoId, type Banco, type Registro } from '@/lib/servidor/banco-json'
import { TIPOS_ENDERECO, tipoEnderecoValido } from '@/lib/servidor/caminho-wms'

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
  return ['ativo', 'bloqueado', 'inativo'].includes(s) ? s : 'ativo'
}

/**
 * Atributos do endereço: tipo (armazenagem ou área especial), zona e limite de peso.
 * Só mexe no que veio no corpo (trocar o status não apaga os atributos).
 */
function aplicarAtributos(ap: Registro, corpo: Record<string, unknown>) {
  if (corpo.tipoEndereco !== undefined) {
    if (!(TIPOS_ENDERECO as readonly string[]).includes(String(corpo.tipoEndereco))) throw new ErroWms('Tipo de endereço inválido.')
    ap.tipoEndereco = tipoEnderecoValido(corpo.tipoEndereco)
  }
  if (corpo.zona !== undefined) ap.zona = String(corpo.zona ?? '').trim().slice(0, 40) || null
  if (corpo.capacidadePesoKg !== undefined) {
    const texto = String(corpo.capacidadePesoKg ?? '').trim().replace(',', '.')
    const peso = texto === '' ? 0 : Number(texto)
    if (!Number.isFinite(peso) || peso < 0) throw new ErroWms('Limite de peso: informe um número em kg (ou deixe vazio).')
    ap.capacidadePesoKg = peso || null
  }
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

/** Recalcula código completo e partes de todos os apartamentos (após mudar a árvore). */
function recalcularApartamentos(banco: Banco) {
  const renomeados = new Map<string, string>()
  for (const ap of aps(banco)) {
    const c = cadeiaCodigos(banco, String(ap.nivelId))
    const anterior = typeof ap.codigoCompleto === 'string' ? ap.codigoCompleto : ''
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
}

/** Produtos guardam o código completo: acompanha quando o endereço é renomeado ou movido. */
function atualizarEnderecosDosProdutos(banco: Banco, renomeados: Map<string, string>) {
  if (!renomeados.size) return
  for (const produto of colecao(banco, 'produtos')) {
    const enderecos = produto.enderecosEstoque as Record<string, unknown>[] | undefined
    if (!Array.isArray(enderecos)) continue
    for (const e of enderecos) {
      for (const campo of ['endereco', 'codigoCompleto']) {
        const novo = typeof e[campo] === 'string' ? renomeados.get(e[campo] as string) : undefined
        if (novo) e[campo] = novo
      }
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

function apartamentoEmUso(banco: Banco, ap: Registro): boolean {
  return colecao(banco, 'produtos').some((p) =>
    ((p.enderecosEstoque as Record<string, unknown>[] | undefined) ?? []).some(
      (e) => e.enderecoId === ap.id || e.codigoCompleto === ap.codigoCompleto || e.endereco === ap.codigoCompleto
    )
  )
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
    ativo: true,
  }
  nos(banco).push(no)
  return { no, criado: true }
}

function montarArvore(banco: Banco) {
  const todosAps = aps(banco)
  const montar = (parentId: string | null): Record<string, unknown>[] =>
    ordenar(nos(banco).filter((n) => (n.parentId ?? null) === parentId)).map((n) => {
      const filhos = montar(n.id)
      const qtdAqui = n.nivel === 'nivel' ? todosAps.filter((a) => a.nivelId === n.id).length : 0
      const qtdFilhos = filhos.reduce((s, f) => s + (Number(f.qtdApartamentos) || 0), 0)
      return { ...n, ativo: n.status !== 'inativo', filhos, qtdApartamentos: qtdAqui + qtdFilhos }
    })
  return montar(null)
}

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
    if (!no) throw new ErroWms('Departamento não encontrado.', 404)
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
  const nivelIds = new Set<string>()
  let criados = 0
  let pulados = 0
  for (const [dep, rua, predio, nivel, codigo] of plano.combinacoes) {
    const noDep = garantirNo(banco, 'departamento', dep, null, plano.nomeDepartamento).no
    const noRua = garantirNo(banco, 'rua', rua, noDep.id).no
    const noPredio = garantirNo(banco, 'predio', predio, noRua.id).no
    const noNivel = garantirNo(banco, 'nivel', nivel, noPredio.id).no
    for (const id of [noDep.id, noRua.id, noPredio.id, noNivel.id]) expandir.add(id)
    nivelIds.add(noNivel.id)
    const irmaos = aps(banco).filter((a) => a.nivelId === noNivel.id)
    if (irmaos.some((a) => a.codigo === codigo)) {
      pulados++
      continue
    }
    aps(banco).push({
      id: novoId(),
      nivelId: noNivel.id,
      codigo,
      status: 'ativo',
      ativo: true,
      sequencia: proximaSequencia(irmaos),
    })
    criados++
  }
  recalcularApartamentos(banco)
  return { criados, pulados, idsParaExpandir: [...expandir], nivelIds: [...nivelIds] }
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

// ─── Entrada ─────────────────────────────────────────────────────────────────

export async function tratarWms(
  metodo: string,
  segmentos: string[],
  params: URLSearchParams,
  corpo: Record<string, unknown>
): Promise<Resposta | null> {
  const [recurso, id, acao] = segmentos

  if (recurso === 'estrutura-wms') {
    if (metodo === 'GET' && !id) {
      const banco = await lerBanco()
      return { corpo: { arvore: montarArvore(banco) } }
    }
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
        if (!nivel || nivel === 'apartamento') throw new ErroWms('Abaixo do nível vão apartamentos.')
        const codigo = codigoValido(nivel, corpo.codigo)
        const parentId = pai?.id ?? null
        if (nos(banco).some((n) => (n.parentId ?? null) === parentId && n.codigo === codigo)) {
          throw new ErroWms(`Já existe ${REGRAS_ENDERECO_WMS[nivel].rotulo.toLowerCase()} ${codigo} aqui.`, 409)
        }
        const { no: novo } = garantirNo(banco, nivel, codigo, parentId, String(corpo.nome ?? ''))
        novo.status = statusValido(corpo.status)
        novo.ativo = novo.status !== 'inativo'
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
        if (corpo.status !== undefined) {
          no.status = statusValido(corpo.status)
          no.ativo = no.status !== 'inativo'
        }
        recalcularApartamentos(banco)
        return no
      })
      return { corpo: { item: no, ...no } }
    }
    if (id && metodo === 'DELETE') {
      await alterarBanco((banco) => {
        if (!nos(banco).some((n) => n.id === id)) throw new ErroWms('Item não encontrado.', 404)
        const ids = idsDescendentes(banco, id)
        const apsAbaixo = aps(banco).filter((a) => ids.includes(String(a.nivelId)))
        const emUso = apsAbaixo.filter((a) => apartamentoEmUso(banco, a))
        if (emUso.length) {
          throw new ErroWms(
            `Há produto vinculado em ${emUso.map((a) => a.codigoCompleto).slice(0, 3).join(', ')}. Realoque antes de excluir.`,
            409
          )
        }
        banco.estruturaWms = nos(banco).filter((n) => !ids.includes(n.id))
        banco.enderecosWms = aps(banco).filter((a) => !ids.includes(String(a.nivelId)))
      })
      return { corpo: { ok: true } }
    }
    return null
  }

  if (recurso === 'enderecos-wms') {
    if (metodo === 'GET' && !id) {
      const banco = await lerBanco()
      let lista = aps(banco)
      const nivelId = params.get('nivelId')
      if (nivelId) lista = ordenar(lista.filter((a) => a.nivelId === nivelId))
      const termo = (params.get('q') ?? '').trim()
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
      return { corpo: { enderecos: lista.map((a) => ({ ...a, ativo: a.status !== 'inativo' })), total: lista.length } }
    }
    if (metodo === 'GET' && id) {
      const banco = await lerBanco()
      const ap = aps(banco).find((a) => a.id === id)
      if (!ap) throw new ErroWms('Endereço não encontrado.', 404)
      return { corpo: { endereco: ap } }
    }
    if (metodo === 'POST' && !id) {
      const ap = await alterarBanco((banco) => {
        const nivel = nos(banco).find((n) => n.id === corpo.nivelId && n.nivel === 'nivel')
        if (!nivel) throw new ErroWms('Escolha um nível para o apartamento.', 404)
        const codigo = codigoValido('apartamento', corpo.codigo)
        const irmaos = aps(banco).filter((a) => a.nivelId === nivel.id)
        if (irmaos.some((a) => a.codigo === codigo)) throw new ErroWms(`O apartamento ${codigo} já existe neste nível.`, 409)
        const novo: Registro = {
          id: novoId(),
          nivelId: nivel.id,
          codigo,
          status: statusValido(corpo.status),
          sequencia: proximaSequencia(irmaos),
        }
        novo.ativo = novo.status !== 'inativo'
        aplicarAtributos(novo, corpo)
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
        if (!ap || !alvo) throw new ErroWms('Apartamento não encontrado.', 404)
        if (aps(banco).some((a) => a.id !== ap.id && a.nivelId === alvo.nivelId && a.codigo === ap.codigo)) {
          throw new ErroWms(`O apartamento ${ap.codigo} já existe no destino.`, 409)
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
        const codigo = codigoValido('apartamento', corpo.codigo ?? ap.codigo)
        if (aps(banco).some((a) => a.id !== ap.id && a.nivelId === ap.nivelId && a.codigo === codigo)) {
          throw new ErroWms(`O apartamento ${codigo} já existe neste nível.`, 409)
        }
        ap.codigo = codigo
        if (corpo.status !== undefined) {
          ap.status = statusValido(corpo.status)
          ap.ativo = ap.status !== 'inativo'
        }
        aplicarAtributos(ap, corpo)
        recalcularApartamentos(banco)
        return ap
      })
      return { corpo: { endereco: ap, ...ap } }
    }
    if (id && metodo === 'DELETE') {
      await alterarBanco((banco) => {
        const ap = aps(banco).find((a) => a.id === id)
        if (!ap) throw new ErroWms('Endereço não encontrado.', 404)
        if (apartamentoEmUso(banco, ap)) {
          throw new ErroWms(`Há produto em ${ap.codigoCompleto}. Realoque antes de excluir.`, 409)
        }
        banco.enderecosWms = aps(banco).filter((a) => a.id !== id)
      })
      return { corpo: { ok: true } }
    }
    return null
  }

  return null
}