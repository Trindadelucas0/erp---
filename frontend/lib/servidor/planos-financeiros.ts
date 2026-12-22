/**
 * Planos financeiros: a árvore da tela, o próximo código livre, a criação já com código e a mudança
 * de lugar. O resto (listar para os seletores, editar, habilitar) é o cadastro comum.
 *
 * O código é "raiz.grupo.subgrupo": raiz 1 = receita, 2 = despesa, 3 = resultado. Quando a raiz também
 * está cadastrada ("2 Despesas"), os grupos ficam embaixo dela, e a tela a mostra como uma linha à parte.
 *
 *   GET   /planos-financeiros?incluirInativos=true&tipo=        → { arvore, planos, total }
 *   GET   /planos-financeiros/proximo-codigo?tipo=&parentId=    → { segmentoGrupo, segmentoSubgrupo }
 *   POST  /planos-financeiros                                    → cria com código
 *   PATCH /planos-financeiros/:id/mover                          → { alvoId, posicao: antes|depois|dentro }
 */
import { colecao, novoId, type Banco, type Registro } from '@/lib/servidor/banco-json'
import {
  SUFIXO_CODIGO_MAX,
  compararCodigoPlano,
  mensagemCodigoDuplicado,
  montarCodigoPorSegmentos,
  raizCodigoPlano,
  raizDoTipoPlano,
  sufixoCodigoValido,
  type TipoPlanoFinanceiro,
} from '@/lib/plano-financeiro'

type Resposta = { corpo: unknown; status?: number }
const falha = (mensagem: string, status = 400): Resposta => ({ corpo: { mensagem }, status })

const TIPO_DA_RAIZ: Record<string, TipoPlanoFinanceiro> = { '1': 'receita', '2': 'despesa', '3': 'resultado' }
const ehTipo = (t: unknown): t is TipoPlanoFinanceiro => t === 'receita' || t === 'despesa' || t === 'resultado'
const planosDe = (banco: Banco) => colecao(banco, 'planosFinanceiros')

/** Plano acima deste (cadastros antigos usavam paiId). */
export const paiDoPlano = (p: Registro) => String(p.paiId ?? p.parentId ?? '')

/** Planos criados pela tela antiga ficaram sem código, só com os números digitados: monta a partir deles. */
export function codigoDoPlano(p: Registro): string {
  const codigo = String(p.codigo ?? '').trim()
  if (codigo || !ehTipo(p.tipo) || !sufixoCodigoValido(Number(p.segmentoGrupoCodigo ?? NaN))) return codigo
  const sub = p.segmentoSubgrupoCodigo
  return montarCodigoPorSegmentos(p.tipo, Number(p.segmentoGrupoCodigo), sub == null ? null : Number(sub))
}

/** Tipo do plano: o gravado; sem ele, o da raiz do código ou o do plano de cima. */
export function tipoDoPlano(planos: Registro[], p: Registro): TipoPlanoFinanceiro {
  let atual: Registro | undefined = p
  for (let i = 0; atual && i < 10; i++) {
    if (ehTipo(atual.tipo)) return atual.tipo
    const daRaiz = TIPO_DA_RAIZ[raizCodigoPlano(codigoDoPlano(atual)) ?? '']
    if (daRaiz) return daRaiz
    const idPai: string = paiDoPlano(atual)
    atual = idPai ? planos.find((x) => x.id === idPai) : undefined
  }
  return 'resultado'
}

const ehRaiz = (p: Registro) => /^\d$/.test(codigoDoPlano(p))

/** Grupo em que a tela mostra o plano (null = primeiro nível). Nível mais fundo sobe até o grupo. */
function grupoNaTela(planos: Registro[], p: Registro): Registro | null {
  let grupo: Registro | null = null
  let atual = p
  for (let i = 0; i < 10; i++) {
    const idPai = paiDoPlano(atual)
    const acima = idPai ? planos.find((x) => x.id === idPai) : undefined
    if (!acima || acima === p || ehRaiz(acima)) break
    grupo = acima
    atual = acima
  }
  return grupo
}

const porCodigo = (a: Registro, b: Registro) => compararCodigoPlano(codigoDoPlano(a), codigoDoPlano(b))

function arvoreDe(banco: Banco, tipo: TipoPlanoFinanceiro | null) {
  const planos = planosDe(banco)
  const lista = planos.filter((p) => !tipo || tipoDoPlano(planos, p) === tipo).sort(porCodigo)
  const no = (p: Registro, parentId: string | null) => ({
    ...p,
    codigo: codigoDoPlano(p),
    nome: String(p.nome ?? ''),
    tipo: tipoDoPlano(planos, p),
    classificacao: (p.classificacao as string) ?? null,
    mostrarNaDre: p.mostrarNaDre !== false,
    ativo: p.ativo !== false,
    parentId,
  })
  // Grupo de outro tipo (cadastro misturado) não está nesta aba: o plano aparece no primeiro nível.
  const grupo = (p: Registro) => {
    const g = grupoNaTela(planos, p)
    return g && lista.includes(g) ? g : null
  }
  const arvore = lista
    .filter((p) => !grupo(p))
    .map((g) => ({ ...no(g, null), filhos: lista.filter((p) => grupo(p) === g).map((p) => no(p, String(g.id))) }))
  return { arvore, planos: lista.map((p) => no(p, String(grupo(p)?.id ?? '') || null)), total: lista.length }
}

const ultimoSegmento = (codigo: string) => Number(codigo.split('.').pop())

/** Próximo número livre logo abaixo do prefixo ("2" → grupos; "2.1" → subgrupos). null = acabaram. */
function proximoNumero(banco: Banco, prefixo: string): number | null {
  const usados = new Set(
    planosDe(banco)
      .map(codigoDoPlano)
      .filter((c) => c.startsWith(`${prefixo}.`) && c.split('.').length === prefixo.split('.').length + 1)
      .map(ultimoSegmento)
  )
  const seguinte = Math.max(0, ...usados) + 1
  if (seguinte <= SUFIXO_CODIGO_MAX) return seguinte
  for (let n = 1; n <= SUFIXO_CODIGO_MAX; n++) if (!usados.has(n)) return n
  return null
}

function criar(banco: Banco, corpo: Record<string, unknown>): Resposta {
  const planos = planosDe(banco)
  const nome = String(corpo.nome ?? '').trim()
  if (!nome) return falha('Informe o nome do plano financeiro.')
  const acima = corpo.parentId ? planos.find((p) => p.id === corpo.parentId) : undefined
  if (corpo.parentId && !acima) return falha('O grupo escolhido não existe mais. Atualize a tela e escolha de novo.', 404)
  const tipo = ehTipo(corpo.tipo) ? corpo.tipo : acima ? tipoDoPlano(planos, acima) : TIPO_DA_RAIZ[raizCodigoPlano(String(corpo.codigo ?? '')) ?? '']
  if (!tipo) return falha('Informe o tipo do plano: receita, despesa ou resultado.')

  let codigo = String(corpo.codigo ?? '').trim()
  if (!codigo) {
    const prefixo = acima ? codigoDoPlano(acima) : raizDoTipoPlano(tipo)
    if (!prefixo) return falha(`O grupo ${String(acima?.nome ?? '')} está sem código. Edite e salve o grupo antes.`)
    const segmento = acima && !ehRaiz(acima) ? corpo.segmentoSubgrupoCodigo : corpo.segmentoGrupoCodigo
    const numero = segmento == null || segmento === '' ? proximoNumero(banco, prefixo) : Number(segmento)
    if (numero == null || !sufixoCodigoValido(numero)) return falha(`Informe o número do plano, de 0 a ${SUFIXO_CODIGO_MAX}.`)
    codigo = `${prefixo}.${numero}`
  }
  const repetido = planos.find((p) => codigoDoPlano(p) === codigo)
  if (repetido) return falha(mensagemCodigoDuplicado(codigo, String(repetido.nome ?? '')), 409)

  // Grupo de primeiro nível fica embaixo da raiz, quando ela está cadastrada: é assim que a DRE soma.
  const raiz = codigo.includes('.') ? planos.find((p) => codigoDoPlano(p) === codigo.split('.')[0]) : undefined
  const agora = new Date().toISOString()
  const plano: Registro = { ativo: true, ...corpo, id: novoId(), nome, tipo, codigo, parentId: acima?.id ?? raiz?.id ?? null, createdAt: agora, updatedAt: agora }
  planos.push(plano)
  return { corpo: { ...plano, plano }, status: 201 }
}

/** Muda de lugar: os irmãos ficam com os mesmos números, na ordem nova, e os subgrupos acompanham o grupo. */
function mover(banco: Banco, id: string, corpo: Record<string, unknown>): Resposta {
  const planos = planosDe(banco)
  const plano = planos.find((p) => p.id === id)
  const alvo = planos.find((p) => p.id === corpo.alvoId)
  const posicao = String(corpo.posicao ?? '')
  if (!plano || !alvo) return falha('Plano financeiro não encontrado. Atualize a tela.', 404)
  if (plano === alvo || !['antes', 'depois', 'dentro'].includes(posicao)) return falha('Escolha onde soltar o plano.')
  if (ehRaiz(plano)) return falha('O plano principal não muda de lugar.', 409)
  const tipo = tipoDoPlano(planos, plano)
  if (tipoDoPlano(planos, alvo) !== tipo) return falha('Só dá para mover dentro do mesmo tipo (receita, despesa ou resultado).', 409)

  const destino = posicao === 'dentro' && !ehRaiz(alvo) ? alvo : grupoNaTela(planos, alvo)
  if (destino === plano) return falha('Um grupo não pode ir para dentro dele mesmo.', 409)
  if (destino && planos.some((p) => paiDoPlano(p) === plano.id)) return falha('Este grupo tem subgrupos e não pode virar subgrupo de outro.', 409)

  const raiz = planos.find((p) => codigoDoPlano(p) === raizDoTipoPlano(tipo))
  const prefixo = destino ? codigoDoPlano(destino) : raizDoTipoPlano(tipo)
  if (!prefixo) return falha('O grupo de destino está sem código. Edite e salve o grupo antes.', 409)
  const mesmoNivel = (p: Registro) => {
    const c = codigoDoPlano(p)
    return c.startsWith(`${prefixo}.`) && c.split('.').length === prefixo.split('.').length + 1
  }
  const irmaos = planos.filter((p) => p !== plano && mesmoNivel(p)).sort(porCodigo)
  const numeros = irmaos.map((p) => ultimoSegmento(codigoDoPlano(p)))
  const meu = mesmoNivel(plano) ? ultimoSegmento(codigoDoPlano(plano)) : proximoNumero(banco, prefixo)
  if (meu == null) return falha('O grupo de destino já usa todos os números de 0 a 99.', 409)
  numeros.push(meu)
  numeros.sort((a, b) => a - b)

  const noAlvo = irmaos.indexOf(alvo)
  const lugar = noAlvo < 0 ? (ehRaiz(alvo) && posicao !== 'dentro' ? 0 : irmaos.length) : posicao === 'antes' ? noAlvo : noAlvo + 1
  irmaos.splice(lugar, 0, plano)

  // Calcula tudo antes de gravar: a troca de números não pode olhar para um código já trocado.
  const antes = new Map(planos.map((p) => [p, codigoDoPlano(p)]))
  const agora = new Date().toISOString()
  irmaos.forEach((p, i) => {
    const velho = antes.get(p) ?? ''
    const novo = `${prefixo}.${numeros[i]}`
    if (velho === novo) return
    Object.assign(p, { codigo: novo, updatedAt: agora })
    if (!velho) return
    for (const [filho, codigo] of antes) {
      if (codigo.startsWith(`${velho}.`)) Object.assign(filho, { codigo: novo + codigo.slice(velho.length), updatedAt: agora })
    }
  })
  delete plano.paiId
  plano.parentId = destino?.id ?? raiz?.id ?? null
  return { corpo: { plano, ok: true } }
}

/** null = não é daqui (segue o cadastro comum). */
export function tratarPlanosFinanceiros(banco: Banco, metodo: string, segmentos: string[], params: URLSearchParams, corpo: Record<string, unknown>): Resposta | null {
  const [, id, acao] = segmentos
  if (metodo === 'GET' && !id && params.has('incluirInativos')) {
    const tipo = params.get('tipo')
    return { corpo: arvoreDe(banco, ehTipo(tipo) ? tipo : null) }
  }
  if (metodo === 'GET' && id === 'proximo-codigo') {
    const tipo = params.get('tipo')
    if (!ehTipo(tipo)) return falha('Informe o tipo do plano: receita, despesa ou resultado.')
    const acima = params.get('parentId') ? planosDe(banco).find((p) => p.id === params.get('parentId')) : undefined
    if (!acima || ehRaiz(acima)) return { corpo: { segmentoGrupo: proximoNumero(banco, raizDoTipoPlano(tipo)), segmentoSubgrupo: null } }
    const codigo = codigoDoPlano(acima)
    return { corpo: { segmentoGrupo: ultimoSegmento(codigo), segmentoSubgrupo: proximoNumero(banco, codigo) } }
  }
  if (metodo === 'POST' && !id) return criar(banco, corpo)
  if (metodo === 'PATCH' && id && acao === 'mover') return mover(banco, id, corpo)
  return null
}

/** Plano antigo sem código: ao ser editado, passa a ter o código que a tela já mostra. */
export function completarCodigoDoPlano(banco: Banco, id: string, corpo: Record<string, unknown>) {
  const plano = planosDe(banco).find((p) => p.id === id)
  if (!plano || plano.codigo || corpo.codigo) return
  const codigo = codigoDoPlano(plano)
  if (codigo && !planosDe(banco).some((p) => p !== plano && codigoDoPlano(p) === codigo)) corpo.codigo = codigo
}