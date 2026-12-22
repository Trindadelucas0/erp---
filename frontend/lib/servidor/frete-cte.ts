/**
 * Frete de compra pago pela empresa (CT-e FOB): leitura do XML, vínculo com a NF-e, rateio no custo e
 * conta a pagar da transportadora. Quem traz os CT-e é lib/servidor/focus-ctes-recebidos.ts.
 *
 * O dinheiro só se mexe depois que alguém dá entrada na mercadoria (lancarFretes):
 *   - custo: o frete é dividido entre as notas do CT-e e entre os itens de cada uma, pelo valor, e entra
 *     no custo médio só da parte que ainda está no estoque. Vale igual para o CT-e que chega depois.
 *   - conta a pagar: uma por CT-e (ou por duplicata do CT-e), em nome da transportadora, sem repetir.
 * O frete entra cheio no custo: nenhum crédito de imposto é descontado.
 *
 * Caso em dúvida (Para conferir) não se lança sozinho: o Administrador decide na tela, e a decisão fica no CT-e.
 */
import type { FreteDaNota } from '@/lib/entrada-notas'
import { planoEhDespesa, planoEhSubgrupo, type PlanoCatalogo } from '@/lib/plano-financeiro'
import { colecao, novoId, type Banco, type Registro } from '@/lib/servidor/banco-json'
import { destinoDaNota } from '@/lib/servidor/destino-nota'
import { novaConta, proximoCodigo } from '@/lib/servidor/financeiro-vendas'
import type { DocumentoDaFocus } from '@/lib/servidor/focus-busca'
import { blocos, documento, tag } from '@/lib/servidor/xml-fiscal'
import { ErroRecebimentoCompra, esperado, evento, hojeLocal, type ItemRecebimento } from '@/lib/servidor/recebimento-compras'

const agora = () => new Date().toISOString()
const soDigitos = (v: unknown) => String(v ?? '').replace(/\D/g, '')
const r2 = (v: number) => Math.round(v * 100) / 100
const r4 = (v: number) => Math.round(v * 10000) / 10000
const reais = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })

// ─── XML do CT-e ─────────────────────────────────────────────────────────────

export type CteLido = {
  chave: string
  numero: string
  emitidoEm: string | null
  transportadoraNome: string
  transportadoraCnpj: string
  /** tpCTe: 0 normal, 1 complementar, 2 anulação, 3 substituto, 5 simplificado, 6 substituto do simplificado. */
  tipo: string
  /** CNPJ ou CPF de quem paga o frete ('' = o XML não traz). */
  tomadorDocumento: string
  valorPrestacao: number
  /** O que a transportadora tem a receber (vRec). null = o XML não diz; zero = nada a pagar. */
  valorReceber: number | null
  chavesNfe: string[]
  /** CT-e que este substitui, anula ou complementa. */
  chaveReferida?: string
}

/** Lê o XML do CT-e. null = não é um CT-e. */
export function lerXmlCte(xml: string): CteLido | null {
  const texto = String(xml ?? '')
  const chave = /<(?:\w+:)?infCte[^>]*\bId="CTe(\d{44})"/.exec(texto)?.[1]
  if (!chave) return null
  const ide = blocos(texto, 'ide')[0] ?? ''
  const emitente = blocos(texto, 'emit')[0] ?? ''
  const valores = blocos(texto, 'vPrest')[0] ?? blocos(texto, 'total')[0] ?? ''
  const receber = tag(valores, 'vRec') || tag(valores, 'vTRec')
  const referencia = blocos(texto, 'infCteSub')[0] ?? blocos(texto, 'infCteAnu')[0] ?? blocos(texto, 'infCteComp')[0] ?? ''
  const notas = [...blocos(texto, 'infNFe').map((b) => tag(b, 'chave') || tag(b, 'chNFe')), ...blocos(texto, 'chNFe')].map(soDigitos).filter((c) => c.length === 44)
  return {
    chave,
    numero: tag(ide, 'nCT'),
    emitidoEm: tag(ide, 'dhEmi') || null,
    transportadoraNome: tag(emitente, 'xNome') || 'Transportadora sem nome no XML',
    transportadoraCnpj: documento(emitente),
    tipo: tag(ide, 'tpCTe') || '0',
    tomadorDocumento: tomadorDoXml(texto, ide),
    valorPrestacao: Number(tag(valores, 'vTPrest')) || 0,
    valorReceber: receber === '' ? null : Number(receber) || 0,
    chavesNfe: [...new Set(notas)],
    chaveReferida: soDigitos(tag(referencia, 'chCte') || tag(referencia, 'chCTe') || tag(referencia, 'chave')),
  }
}

function tomadorDoXml(texto: string, ide: string): string {
  // Pagador que não é nenhuma das partes: vem com o próprio documento.
  const outro = blocos(ide, 'toma0?4')[0]
  if (outro) return documento(outro)
  const parte = blocos(ide, 'toma0?3')[0]
  if (parte) {
    const quem = { '0': 'rem', '1': 'exped', '2': 'receb', '3': 'dest' }[tag(parte, 'toma')]
    return quem ? documento(blocos(texto, quem)[0] ?? '') : ''
  }
  // CT-e simplificado: <toma><toma>4</toma><CNPJ>…
  return /<(?:\w+:)?toma>\s*<(?:\w+:)?toma>\d<\/(?:\w+:)?toma>[\s\S]*?<(?:\w+:)?(?:CNPJ|CPF)>(\d+)</.exec(texto)?.[1] ?? ''
}

// ─── Dados guardados ─────────────────────────────────────────────────────────

/** O que o Administrador resolveu num CT-e em dúvida. */
export type DecisaoDoCte = {
  /** so_custo = a conta a pagar já existe, lançada à mão · conferido = alerta já visto, fica como está */
  tipo: 'lancar' | 'so_custo' | 'nao_lancar' | 'conferido'
  motivo: string
  por: string
  em: string
  /** lancar e so_custo: dúvidas que a pessoa viu. Dúvida nova volta para conferir. */
  duvidas?: Duvida[]
  /** so_custo: as contas que já existiam. Se todas sumirem, a conta do CT-e volta a ser necessária. */
  contaIds?: string[]
  /** conferido: o alerta que foi visto. */
  explicacao?: string
}

export type CteDaFocus = DocumentoDaFocus<CteLido> & {
  decisao?: DecisaoDoCte
  transportadoraNome: string
  valorTotal: number
  /** AAAA-MM-DD, digitado na tela quando o CT-e não traz a cobrança. */
  vencimentoInformado?: string
  vencimentoInformadoPor?: string
}

// ─── FOB e vínculo ───────────────────────────────────────────────────────────

/** lendo = falta o XML · aguardando = falta chegar NF-e · conferir = alguém precisa olhar · ignorado = não é frete de compra da empresa */
export type SituacaoCte = 'vinculado' | 'aguardando' | 'conferir' | 'lendo' | 'ignorado'

const ROTULO_FRETE: Record<string, string> = {
  '0': 'por conta do fornecedor (CIF)',
  '1': 'por conta do destinatário (FOB)',
  '2': 'por conta de terceiros',
  '3': 'transporte próprio do fornecedor',
  '4': 'transporte próprio do destinatário',
  '9': 'sem frete',
}

type NotaDoCte = { id: string; numero: string; fornecedorNome: string; frete: string }
/** O que faz um CT-e esperar alguém, mas ainda pode ser lançado se a pessoa confirmar. */
export type Duvida = 'complementar' | 'substituto' | 'frete_da_nota' | 'frete_dentro' | 'repetida'
export type Classificacao = {
  situacao: SituacaoCte
  explicacao: string
  notas: NotaDoCte[]
  /** Só em conferir: as dúvidas que a pessoa pode aceitar para lançar. Vazio = não dá para lançar. */
  duvidas: Duvida[]
  /** Contas já lançadas de outro jeito que parecem ser deste frete. */
  parecidas: Registro[]
}

export const numeroDaChave = (chave: string) => String(Number(chave.slice(25, 34)) || '')
const listaDeNumeros = (chaves: string[]) => chaves.slice(0, 5).map((c) => `NF ${numeroDaChave(c)}`).join(', ') + (chaves.length > 5 ? ` e mais ${chaves.length - 5}` : '')

/** Notas de compra por chave. A que está valendo vence a recusada com a mesma chave. */
export function notasPorChave(banco: Banco): Map<string, Registro> {
  const mapa = new Map<string, Registro>()
  for (const r of colecao(banco, 'recebimentosCompra')) {
    const chave = String(r.chaveAcesso ?? '')
    if (chave && (!mapa.has(chave) || r.status !== 'cancelado')) mapa.set(chave, r)
  }
  return mapa
}

const itensDe = (r: Registro) => (r.itens as ItemRecebimento[] | undefined) ?? []

/** O que a transportadora cobra da empresa. */
export const valorDoCte = (cte: { lido: CteLido | null }) => r2(cte.lido?.valorReceber ?? cte.lido?.valorPrestacao ?? 0)

/** Quem paga o frete segundo a NF-e (modFrete), ou '' se o XML não foi guardado. */
const freteDaNota = (r: Registro) => /<(?:\w+:)?modFrete>\s*(\d)/.exec(String(r.xml ?? ''))?.[1] ?? ''

/** Tudo o que se consulta para decidir sobre os CT-e, montado uma vez por leitura do banco. */
export type ContextoDosCtes = {
  notas: Map<string, Registro>
  cnpj: string
  porChave: Map<string, CteDaFocus>
  /** Chave do CT-e que perdeu o valor → o CT-e que o substituiu ou anulou. */
  trocas: Map<string, CteDaFocus>
  /** Contas a pagar que valem (as canceladas ficam fora). */
  contas: Registro[]
  contasDoCte: Map<string, Registro[]>
  partesDoCte: Map<string, { nota: Registro; frete: FreteLancado }[]>
}

const juntar = <T>(mapa: Map<string, T[]>, chave: string, valor: T) => void mapa.set(chave, [...(mapa.get(chave) ?? []), valor])
const autorizado = (c: CteDaFocus) => c.situacao.startsWith('autoriz')
const emitenteDaChave = (chave: string) => chave.slice(6, 20)

export function contextoDosCtes(banco: Banco, cnpj: string): ContextoDosCtes {
  const ctes = colecao(banco, 'ctesFocusRecebidos') as CteDaFocus[]
  const trocas = new Map<string, CteDaFocus>()
  for (const c of ctes) {
    const original = c.lido?.chaveReferida ?? ''
    if (autorizado(c) && ['2', '3', '6'].includes(c.lido?.tipo ?? '') && original && emitenteDaChave(original) === emitenteDaChave(c.chave)) trocas.set(original, c)
  }
  const contas = colecao(banco, 'contasAPagar').filter((c) => c.status !== 'cancelado')
  const contasDoCte = new Map<string, Registro[]>()
  for (const c of contas) if (c.origem === 'cte') juntar(contasDoCte, String(c.origemId), c)
  const partesDoCte = new Map<string, { nota: Registro; frete: FreteLancado }[]>()
  for (const nota of colecao(banco, 'recebimentosCompra')) for (const frete of fretesDe(nota)) juntar(partesDoCte, frete.cteId, { nota, frete })
  return { notas: notasPorChave(banco), cnpj, porChave: new Map(ctes.map((c) => [c.chave, c])), trocas, contas, contasDoCte, partesDoCte }
}

const jaLancado = (ctx: ContextoDosCtes, cteId: string) => ctx.contasDoCte.has(cteId) || ctx.partesDoCte.has(cteId)
/** A conta a pagar deste CT-e já foi criada (mesmo que alguém a tenha excluído depois). */
const temContaCriada = (ctx: ContextoDosCtes, cteId: string) => ctx.contasDoCte.has(cteId) || (ctx.partesDoCte.get(cteId) ?? []).some((p) => p.frete.contas.length > 0)
const semEspacos = (v: unknown) => String(v ?? '').trim().toLowerCase().replace(/\s+/g, ' ')

/** Contas da mesma transportadora com o número deste CT-e, ou com o mesmo valor perto da emissão: o frete já pode ter sido lançado à mão. */
function contasParecidas(ctx: ContextoDosCtes, cte: CteDaFocus): Registro[] {
  const lido = cte.lido
  if (!lido) return []
  const valor = valorDoCte(cte)
  const emissao = Date.parse(String(lido.emitidoEm ?? cte.dataEmissao ?? ''))
  const temNumero = (c: Registro, numero?: string) => !!numero && new RegExp(`(^|\\D)0*${numero}(\\D|$)`).test(String(c.numeroDocumento ?? ''))
  const outros = [...ctx.porChave.values()].filter((x) => x.id !== cte.id && x.lido?.transportadoraCnpj === lido.transportadoraCnpj)
  return ctx.contas.filter((c) => {
    if (c.origem === 'cte') return false
    const pessoa = c.pessoa as { documento?: unknown; nome?: unknown } | null | undefined
    const doc = soDigitos(pessoa?.documento)
    if (doc ? doc !== lido.transportadoraCnpj : !pessoa?.nome || semEspacos(pessoa.nome) !== semEspacos(lido.transportadoraNome)) return false
    if (temNumero(c, lido.numero)) return true
    // Conta que já é de outro CT-e (pelo número ou porque alguém disse) não vale pelo valor igual.
    if (outros.some((x) => temNumero(c, x.lido?.numero) || (x.decisao?.tipo === 'so_custo' && x.decisao.contaIds?.includes(String(c.id))))) return false
    if (Math.abs((Number(c.valorTotal) || 0) - valor) > 0.009) return false
    const dias = Math.abs(Date.parse(String(c.vencimento ?? '')) - emissao) / 86_400_000
    return Number.isNaN(dias) || dias <= 45
  })
}

/** Decide se o CT-e é frete de compra pago pela empresa e a quais notas ele pertence. */
export function classificar(cte: CteDaFocus, ctx: ContextoDosCtes): Classificacao {
  const { notas, cnpj: cnpjEmpresa } = ctx
  const responder = (situacao: SituacaoCte, explicacao: string, achadas: NotaDoCte[] = [], duvidas: Duvida[] = [], parecidas: Registro[] = []): Classificacao => ({ situacao, explicacao, notas: achadas, duvidas, parecidas })
  if (cte.situacao.startsWith('cancel')) return responder('ignorado', 'Cancelado pela transportadora na SEFAZ.')
  if (cte.situacao.startsWith('deneg')) return responder('ignorado', 'Uso denegado pela SEFAZ: o CT-e não vale.')
  const troca = ctx.trocas.get(cte.chave)
  if (troca) return responder('ignorado', `${troca.lido?.tipo === '2' ? 'Anulado' : 'Substituído'} pelo CT-e ${troca.lido?.numero ?? ''} da transportadora: este não vale mais.`)
  if (cte.situacao.startsWith('subst')) return responder('ignorado', 'Substituído por outro CT-e da transportadora: este não vale mais.')
  const lido = cte.lido
  if (!lido) return responder('lendo', 'Esperando o arquivo completo da Focus. O sistema tenta de novo sozinho.')

  // Nota emitida pela própria empresa (posições 7 a 20 da chave): é frete de venda ou devolução.
  const deCompra = lido.chavesNfe.filter((c) => emitenteDaChave(c) !== cnpjEmpresa)
  if (lido.chavesNfe.length && !deCompra.length) return responder('ignorado', 'Frete de nota emitida pela própria empresa: não é de compra.')

  const empresaPaga = lido.tomadorDocumento === cnpjEmpresa
  const registros = deCompra.flatMap((c) => notas.get(c) ?? [])
  const achadas = registros.map((r) => ({
    id: r.id,
    numero: String(r.numeroNota ?? ''),
    fornecedorNome: String(r.fornecedorNome ?? ''),
    frete: ROTULO_FRETE[freteDaNota(r)] ?? 'não informado no arquivo da nota',
  }))

  if (!empresaPaga) {
    const fob = registros.filter((r) => freteDaNota(r) === '1')
    if (fob.length) {
      return responder('conferir', `A NF ${fob.map((r) => r.numeroNota).join(', ')} diz que o frete é por conta da empresa, mas ${lido.tomadorDocumento ? 'o CT-e cobra de outra pessoa' : 'o CT-e não diz quem paga'}.`, achadas)
    }
    if (!lido.tomadorDocumento) return responder('conferir', 'O CT-e não diz quem paga o frete.', achadas)
    return responder('ignorado', 'O frete não é pago pela empresa.', achadas)
  }

  // O que impede de lançar, mesmo que alguém confirme.
  const original = ctx.porChave.get(lido.chaveReferida ?? '')
  const numeroDoOriginal = lido.chaveReferida ? ` ${numeroDaChave(lido.chaveReferida)}` : ''
  if (lido.tipo === '2') {
    if (original) return responder('ignorado', `CT-e de anulação: desfaz o CT-e${numeroDoOriginal}, que não vale mais.`, achadas)
    return responder('conferir', `CT-e de anulação: desfaz o CT-e${numeroDoOriginal}, que não está na lista. Veja se o frete dele foi lançado à mão.`, achadas)
  }
  const substitui = lido.tipo === '3' || lido.tipo === '6'
  if (substitui && original && jaLancado(ctx, original.id)) {
    return responder('conferir', `Substitui o CT-e${numeroDoOriginal}, que já foi lançado. Use “Não lançar” no CT-e${numeroDoOriginal} para desfazer; depois este é lançado sozinho.`, achadas)
  }
  if (!deCompra.length) {
    return responder('conferir', `${lido.tipo === '1' ? `CT-e complementar do CT-e${numeroDoOriginal}: a` : 'A'} empresa paga este frete, mas o CT-e não traz a chave de nenhuma NF-e. Lance a conta à mão em Contas a pagar e marque aqui “Não lançar”.`)
  }
  if (deCompra.length !== lido.chavesNfe.length) return responder('conferir', 'O CT-e junta notas de compra e notas emitidas pela própria empresa. Lance a conta à mão em Contas a pagar e marque aqui “Não lançar”.', achadas)
  const recusadas = registros.filter((r) => r.status === 'cancelado' || r.canceladaNaSefazEm)
  if (recusadas.length) return responder('conferir', `A NF ${recusadas.map((r) => r.numeroNota).join(', ')} deste frete foi recusada ou cancelada.`, achadas)
  if (!(valorDoCte(cte) > 0)) return responder('conferir', 'O CT-e está sem valor a pagar: o valor a receber da transportadora é zero.', achadas)

  // Dúvidas: param o lançamento até alguém confirmar.
  const duvidas: [Duvida, string][] = []
  if (lido.tipo === '1') duvidas.push(['complementar', `CT-e complementar: acrescenta valor ao CT-e${numeroDoOriginal || ' de outro frete'}.`])
  if (substitui && !original) duvidas.push(['substituto', `CT-e que substitui outro (${numeroDoOriginal.trim() || 'sem número'}), que não está na lista. Confira se o frete antigo já foi lançado à mão.`])
  const outras = registros.filter((r) => freteDaNota(r) !== '1')
  if (outras.length) duvidas.push(['frete_da_nota', `A empresa paga este CT-e, mas ${outras.map((r) => `na NF ${r.numeroNota} o frete está como ${ROTULO_FRETE[freteDaNota(r)] ?? 'não informado'}`).join('; ')}.`])
  const comFrete = registros.filter((r) => itensDe(r).some((i) => Number(i.detalheCusto?.frete) > 0))
  if (comFrete.length) duvidas.push(['frete_dentro', `A NF ${comFrete.map((r) => r.numeroNota).join(', ')} já cobra frete dentro dela. Confira para o frete não contar duas vezes.`])
  // Com a conta deste CT-e criada, conta nova da mesma transportadora é outro frete.
  const parecidas = temContaCriada(ctx, cte.id) ? [] : contasParecidas(ctx, cte)
  if (parecidas.length) duvidas.push(['repetida', `Este frete já pode ter sido lançado à mão: ${parecidas.slice(0, 3).map((c) => `conta ${c.codigo}, de ${reais(Number(c.valorTotal) || 0)}`).join('; ')}.`])
  const aceitas = cte.decisao?.duvidas ?? []
  if (duvidas.some(([d]) => !aceitas.includes(d))) return responder('conferir', duvidas.map(([, texto]) => texto).join(' '), achadas, duvidas.map(([d]) => d), parecidas)

  const faltam = deCompra.filter((c) => !notas.has(c))
  if (faltam.length) return responder('aguardando', `Falta chegar em Entrada de Notas: ${listaDeNumeros(faltam)}. O vínculo é feito sozinho quando a nota entrar.`, achadas)
  return responder('vinculado', `Frete FOB vinculado a ${achadas.length === 1 ? '1 nota' : `${achadas.length} notas`}.`, achadas)
}

// ─── Lançamento: custo e conta a pagar ───────────────────────────────────────

/**
 * O que o CT-e lançou numa nota. Fica gravado na própria nota, que volta junto com o estoque e as contas
 * no fim do modo homologação: aí o frete é lançado de novo sozinho, sem marca sobrando.
 */
export type FreteLancado = {
  cteId: string
  cteNumero: string
  transportadoraNome: string
  /** Parte do frete que cabe a esta nota. */
  valor: number
  /** Quanto entrou no custo médio do que ainda estava no estoque. */
  noCusto: number
  /** Quanto ficou fora do custo médio, e por quê. */
  foraDoCusto: number
  motivoFora: string
  /** Produtos com o custo mudado: o fim da homologação devolve o custo deles. */
  produtoIds: string[]
  /** O que mudou, para poder desfazer: custo dos produtos [antes, depois] e frete por unidade de cada item. */
  custos: { produtoId: string; campo: 'precoCusto' | 'ultimoCustoCompra'; antes: number; depois: number }[]
  itens: { id: string; porUnidade: number }[]
  /** Contas a pagar criadas. Marcadas aqui para não nascerem de novo se alguém excluir a conta. */
  contas: string[]
  em: string
  /** Desfeito por alguém: fica guardado, mas não vale mais. */
  desfeitoEm?: string
}
const todosOsFretes = (r: Registro) => (r.fretes as FreteLancado[] | undefined) ?? []
/** Fretes de CT-e que valem para a nota. */
export const fretesDe = (r: Registro) => todosOsFretes(r).filter((f) => !f.desfeitoEm)

/** Divide um valor em centavos conforme os pesos; a soma das partes é sempre o valor. Pesos zerados: partes iguais. */
export function ratear(valor: number, pesos: number[]): number[] {
  const usados = pesos.some((p) => p > 0) ? pesos.map((p) => Math.max(0, p)) : pesos.map(() => 1)
  const total = usados.reduce((s, p) => s + p, 0)
  let acumulado = 0
  let dado = 0
  return usados.map((p) => {
    acumulado += p
    const ate = r2((valor * acumulado) / total)
    const parte = r2(ate - dado)
    dado = ate
    return parte
  })
}

const entrou = (r: Registro) => r.status === 'concluido' && !!r.entradaEm

/** Vencimentos da cobrança do CT-e: os do próprio CT-e, ou o informado na tela. null = falta informar. */
function parcelasDoCte(cte: CteDaFocus): { vencimento: string; valor: number }[] | null {
  const valor = valorDoCte(cte)
  const cobranca = blocos(String(cte.xml ?? ''), 'cobr')[0] ?? ''
  const duplicatas = blocos(cobranca, 'dup').map((d) => ({ vencimento: tag(d, 'dVenc').slice(0, 10), valor: r2(Number(tag(d, 'vDup')) || 0) }))
  const soma = duplicatas.reduce((s, d) => s + d.valor, 0)
  if (duplicatas.length && Math.abs(soma - valor) < 0.01 && duplicatas.every((d) => d.valor > 0 && /^\d{4}-\d{2}-\d{2}$/.test(d.vencimento))) return duplicatas
  return cte.vencimentoInformado ? [{ vencimento: cte.vencimentoInformado, valor }] : null
}

/** Plano do frete: o único do cadastro da transportadora; senão, um plano de despesa de frete que não seja de venda. */
function planoDoFrete(banco: Banco, transportadora?: Registro) {
  const planos = colecao(banco, 'planosFinanceiros').filter((p) => p.ativo !== false && planoEhDespesa(p as unknown as PlanoCatalogo) && planoEhSubgrupo(p as unknown as PlanoCatalogo))
  const doCadastro = (transportadora?.planosFinanceirosIds as string[] | undefined) ?? []
  const nome = (p: Registro) => String(p.nome ?? '')
  const achado =
    (doCadastro.length === 1 ? planos.find((p) => p.id === doCadastro[0]) : undefined) ??
    planos.find((p) => /frete/i.test(nome(p)) && /compra/i.test(nome(p))) ??
    planos.find((p) => /frete/i.test(nome(p)) && !/venda|entrega/i.test(nome(p)))
  return achado ? { id: achado.id, codigo: achado.codigo, nome: achado.nome } : null
}

function criarContas(banco: Banco, cte: CteDaFocus, lido: CteLido, numerosDasNotas: string[]): Registro[] {
  const parcelas = parcelasDoCte(cte)
  if (!parcelas) return []
  const contas = colecao(banco, 'contasAPagar')
  const peloCnpj = (nome: string) => colecao(banco, nome).find((x) => soDigitos(x.cnpj ?? x.cpf) === lido.transportadoraCnpj)
  const cadastro = lido.transportadoraCnpj ? peloCnpj('transportadoras') ?? peloCnpj('fornecedores') : undefined
  return parcelas.map((p, i) => {
    const conta = novaConta({
      codigo: proximoCodigo(banco, contas, 'CP'),
      pessoa: {
        id: cadastro?.id ?? (null as unknown as string),
        nome: String(cadastro?.razaoSocial ?? cadastro?.nome ?? lido.transportadoraNome),
        nomeFantasia: (cadastro?.nomeFantasia as string) ?? null,
        documento: lido.transportadoraCnpj || null,
      },
      plano: planoDoFrete(banco, cadastro),
      numeroDocumento: `CT-e ${lido.numero}${parcelas.length > 1 ? ` ${i + 1}/${parcelas.length}` : ''}`,
      vencimento: p.vencimento,
      valor: p.valor,
      pago: false,
      observacao:
        `Frete de compra (FOB) da NF ${numerosDasNotas.join(', ')}, lançado pelo CT-e.` +
        (cte.vencimentoInformado && p.vencimento === cte.vencimentoInformado ? ` Vencimento informado na tela${cte.vencimentoInformadoPor ? ` por ${cte.vencimentoInformadoPor}` : ''}.` : ''),
      origem: 'cte',
      origemId: cte.id,
    })
    if (/^\d{4}-\d{2}-\d{2}/.test(String(lido.emitidoEm ?? ''))) conta.dataEmissao = String(lido.emitidoEm).slice(0, 10)
    contas.push(conta)
    return conta
  })
}

/** Põe no custo a parte do frete que cabe à nota. */
function lancarNoCusto(banco: Banco, r: Registro, valor: number): Pick<FreteLancado, 'noCusto' | 'foraDoCusto' | 'motivoFora' | 'produtoIds' | 'custos' | 'itens'> {
  const custos: FreteLancado['custos'] = []
  const porItem: FreteLancado['itens'] = []
  const fora = (motivoFora: string) => ({ noCusto: 0, foraDoCusto: valor, motivoFora, produtoIds: [] as string[], custos, itens: porItem })
  if (destinoDaNota(r).destino !== 'revenda') return fora('a nota não é de mercadoria para revenda')
  const contou = !r.semEstoque
  const quantidade = (i: ItemRecebimento) => (contou ? Number(i.qtdContada) || 0 : i.conversaoPendente ? 0 : esperado(i))
  // O frete é todo de quem chegou: item que não veio não fica com parte nenhuma.
  const itens = itensDe(r).filter((i) => i.produtoId && quantidade(i) > 0)
  if (!itens.length) return fora('nenhum item da nota está ligado a produto do estoque')
  const pesos = itens.map((i) => (Number(i.valorTotal) || 0) * (esperado(i) > 0 ? quantidade(i) / esperado(i) : 1))
  const partes = ratear(valor, pesos)
  const porProduto = new Map<string, number>()
  itens.forEach((i, n) => {
    // A Precificação lê daqui: ela parte do custo da última nota, e não do custo médio.
    const porUnidade = r4(partes[n] / quantidade(i))
    i.freteCtePorUnidade = r4((Number(i.freteCtePorUnidade) || 0) + porUnidade)
    porItem.push({ id: String(i.id), porUnidade })
    porProduto.set(String(i.produtoId), (porProduto.get(String(i.produtoId)) ?? 0) + partes[n])
  })
  if (!contou) return fora('a mercadoria já tinha sido recebida antes da nota')

  const movimentos = colecao(banco, 'movimentosEstoque')
  let noCusto = 0
  const produtoIds: string[] = []
  for (const [produtoId, frete] of porProduto) {
    const produto = colecao(banco, 'produtos').find((p) => p.id === produtoId)
    if (!produto) continue
    let recebido = 0
    let compradoDepois = 0
    for (const m of movimentos) {
      if (m.produtoId !== produtoId || m.tipoMovimento !== 'compra') continue
      if (m.origemId === r.id) {
        recebido += Number(m.quantidade) || 0
        compradoDepois = 0
      } else if (recebido > 0) compradoDepois += Number(m.quantidade) || 0
    }
    const custo = Number(produto.precoCusto) || 0
    const mudarCusto = (campo: 'precoCusto' | 'ultimoCustoCompra', depois: number) => {
      custos.push({ produtoId, campo, antes: Number(produto[campo]), depois })
      produto[campo] = depois
    }
    if (!(recebido > 0) || !(custo > 0)) continue
    const ultimaCompra = compradoDepois === 0
    if (ultimaCompra && Number(produto.ultimoCustoCompra) > 0 && pesos.some((p) => p > 0)) mudarCusto('ultimoCustoCompra', r4(Number(produto.ultimoCustoCompra) + frete / recebido))
    if (produto.controlaEstoque === false) {
      if (!ultimaCompra) continue
      mudarCusto('precoCusto', r4(custo + frete / recebido))
      noCusto += frete
    } else {
      // O que saiu, saiu do mais antigo: o que resta desta nota é o saldo menos o que foi comprado depois dela.
      const estoque = Number(produto.estoque) || 0
      const resta = Math.min(recebido, Math.max(0, estoque - compradoDepois))
      if (resta > 0) {
        const parte = (frete * resta) / recebido
        mudarCusto('precoCusto', r4(custo + parte / estoque))
        noCusto += parte
      }
    }
    produtoIds.push(produtoId)
  }
  noCusto = r2(noCusto)
  const foraDoCusto = r2(valor - noCusto)
  return { noCusto, foraDoCusto, motivoFora: foraDoCusto > 0 ? 'mercadoria que já saiu do estoque ou produto sem custo' : '', produtoIds, custos, itens: porItem }
}

const notasDoCte = (ctx: ContextoDosCtes, lido: CteLido) => lido.chavesNfe.flatMap((c) => ctx.notas.get(c) ?? [])

/** O que falta lançar de um CT-e vinculado, e o que já foi lançado. */
export function situacaoDoLancamento(cte: CteDaFocus, ctx: ContextoDosCtes) {
  const contas = ctx.contasDoCte.get(cte.id) ?? []
  const partes = ctx.partesDoCte.get(cte.id) ?? []
  const comFrete = new Set(partes.map((p) => p.nota.id))
  const entradas = cte.lido ? notasDoCte(ctx, cte.lido).filter(entrou) : []
  const criadas = [...new Set(partes.flatMap((p) => p.frete.contas))]
  const aMao = cte.decisao?.tipo === 'so_custo' ? ctx.contas.filter((c) => cte.decisao?.contaIds?.includes(String(c.id))) : []
  const semConta = entradas.length > 0 && !contas.length && !criadas.length && !aMao.length
  return {
    contas: contas.map((c) => String(c.codigo)),
    /** Contas que este frete criou e que alguém excluiu depois. */
    contasExcluidas: criadas.filter((codigo) => !contas.some((c) => c.codigo === codigo)),
    /** Contas lançadas à mão que valem para este frete. */
    contasAMao: aMao.map((c) => String(c.codigo)),
    partes: partes.map((p) => ({ nota: String(p.nota.numeroNota ?? ''), frete: p.frete })),
    lancado: contas.length > 0 || partes.length > 0,
    /** Notas que já entraram e ainda não receberam a sua parte do frete no custo. */
    semCusto: entradas.filter((r) => !comFrete.has(r.id)),
    semConta,
    faltaVencimento: semConta && !parcelasDoCte(cte),
  }
}

const naoLancar = (cte: CteDaFocus) => cte.decisao?.tipo === 'nao_lancar'

/** Há algo para lançar agora? (falta de vencimento não conta: depende de alguém informar) */
export function temFreteALancar(cte: CteDaFocus, ctx: ContextoDosCtes): boolean {
  if (!cte.lido || naoLancar(cte) || classificar(cte, ctx).situacao !== 'vinculado') return false
  const falta = situacaoDoLancamento(cte, ctx)
  return falta.semCusto.length > 0 || (falta.semConta && !falta.faltaVencimento)
}

/** Lança o que falta de um CT-e vinculado. Pode ser chamada de novo com o banco relido: não repete nada. Devolve true se lançou algo. */
export function lancarFrete(banco: Banco, cte: CteDaFocus, ctx: ContextoDosCtes): boolean {
  const lido = cte.lido
  if (!lido || naoLancar(cte) || classificar(cte, ctx).situacao !== 'vinculado') return false
  const registros = notasDoCte(ctx, lido)
  const { semCusto, semConta, faltaVencimento } = situacaoDoLancamento(cte, ctx)
  const partes = ratear(valorDoCte(cte), registros.map((r) => itensDe(r).reduce((s, i) => s + (Number(i.valorTotal) || 0), 0) || Number(r.valorTotal) || 0))
  const usuario = { id: '', nome: 'Sistema' } as Registro
  for (const r of semCusto) {
    const valor = partes[registros.indexOf(r)]
    const custo = lancarNoCusto(banco, r, valor)
    r.fretes = [...todosOsFretes(r), { cteId: cte.id, cteNumero: lido.numero, transportadoraNome: lido.transportadoraNome, valor, ...custo, contas: [], em: agora() } satisfies FreteLancado]
    evento(
      r,
      'frete',
      `Frete do CT-e ${lido.numero} (${lido.transportadoraNome}): ${reais(valor)} desta nota. ${reais(custo.noCusto)} entraram no custo médio.` +
        (custo.foraDoCusto > 0 ? ` ${reais(custo.foraDoCusto)} ficaram fora: ${custo.motivoFora}.` : ''),
      usuario
    )
  }
  if (!semConta || faltaVencimento) return semCusto.length > 0
  const codigos = criarContas(banco, cte, lido, registros.map((r) => String(r.numeroNota ?? ''))).map((c) => String(c.codigo))
  for (const r of registros) {
    const frete = fretesDe(r).find((f) => f.cteId === cte.id)
    if (!frete) continue
    frete.contas = codigos
    evento(r, 'frete', `Conta a pagar do frete (CT-e ${lido.numero}): ${codigos.join(', ')}.`, usuario)
  }
  return true
}

/**
 * Desfaz o que o CT-e lançou: cancela as contas em aberto e devolve o custo. O custo de um produto só volta
 * se ninguém mexeu nele depois (compra nova, outro frete ou edição): os que não voltam saem em `conferir`.
 */
export function desfazerFrete(banco: Banco, cte: CteDaFocus, ctx: ContextoDosCtes, motivo: string, quem: string): { erro: string } | { canceladas: string[]; conferir: string[] } {
  const contas = ctx.contasDoCte.get(cte.id) ?? []
  const pagas = contas.filter((c) => c.status !== 'aberto' || Number(c.valorPagoPrincipal) > 0)
  if (pagas.length) {
    return { erro: `A conta ${pagas.map((c) => c.codigo).join(', ')} já tem pagamento. Estorne o pagamento em Contas a pagar antes, ou use “Já conferi, manter como está”.` }
  }
  for (const c of contas) {
    c.status = 'cancelado'
    c.saldoDevedor = 0
    c.observacao = `${c.observacao ?? ''} Cancelada por ${quem}: ${motivo}`.trim()
    c.updatedAt = agora()
  }
  const partes = ctx.partesDoCte.get(cte.id) ?? []
  const produtos = new Map(colecao(banco, 'produtos').map((p) => [String(p.id), p]))
  // Do último para o primeiro: duas notas do mesmo CT-e podem ter mudado o mesmo produto.
  let faltam = partes.flatMap((p) => p.frete.custos).reverse()
  for (let voltou = true; voltou; ) {
    voltou = false
    faltam = faltam.filter((m) => {
      const produto = produtos.get(m.produtoId)
      if (!produto || Number(produto[m.campo]) !== m.depois) return true
      produto[m.campo] = m.antes
      voltou = true
      return false
    })
  }
  const conferir = [...new Set(faltam.map((m) => m.produtoId))].flatMap((id) => {
    const p = produtos.get(id)
    return p ? [String(p.nomeVenda ?? p.nome ?? p.descricao ?? 'produto sem nome')] : []
  })
  for (const { nota, frete } of partes) {
    for (const { id, porUnidade } of frete.itens) {
      const item = itensDe(nota).find((i) => String(i.id) === id)
      if (item) item.freteCtePorUnidade = r4(Math.max(0, (Number(item.freteCtePorUnidade) || 0) - porUnidade))
    }
    frete.desfeitoEm = agora()
    evento(nota, 'frete', `Frete do CT-e ${frete.cteNumero} desfeito. Motivo: ${motivo}`, { id: '', nome: quem } as Registro)
  }
  return { canceladas: contas.map((c) => String(c.codigo)), conferir }
}

/** Chaves das NF-e que já têm um CT-e válido. */
const chavesComCte = (ctes: CteDaFocus[]) => new Set(ctes.filter((c) => c.situacao.startsWith('autoriz')).flatMap((c) => c.lido?.chavesNfe ?? []))

/**
 * A nota ainda não entrou, o frete é por conta da empresa (FOB) e o CT-e não chegou. Só com a busca de CT-e
 * ligada e para nota emitida desde a data dela: fora disso o CT-e nunca chegaria, e o aviso seria falso.
 */
export function faltaCte(banco: Banco, r: Registro): boolean {
  const config = (banco.focusNfe as { ctes?: { ligada?: boolean; desde?: string } } | undefined)?.ctes
  if (r.status !== 'vinculo' || !config?.ligada || freteDaNota(r) !== '1') return false
  if (r.emitidaEm && config.desde && String(r.emitidaEm).slice(0, 10) < config.desde) return false
  return !chavesComCte(colecao(banco, 'ctesFocusRecebidos') as CteDaFocus[]).has(String(r.chaveAcesso))
}

/** Quem paga o frete e os CT-e vinculados, para a tela da nota. Só os CT-e que a empresa paga e que ainda valem. */
export function freteNaNota(banco: Banco, r: Registro): FreteDaNota {
  const ctes = colecao(banco, 'ctesFocusRecebidos') as CteDaFocus[]
  const trocados = new Set(ctes.filter((c) => autorizado(c) && ['2', '3', '6'].includes(c.lido?.tipo ?? '')).map((c) => c.lido?.chaveReferida))
  const chave = String(r.chaveAcesso)
  return {
    pagador: ROTULO_FRETE[freteDaNota(r)] ?? 'não informado',
    pagoPelaEmpresa: freteDaNota(r) === '1',
    // O XML só fica guardado quando a empresa é quem paga o CT-e.
    ctes: ctes.flatMap((c) =>
      autorizado(c) && c.xml && c.lido?.tipo !== '2' && c.lido?.chavesNfe.includes(chave) && !trocados.has(c.chave)
        ? [{ id: c.id, numero: c.lido.numero || numeroDaChave(c.chave), transportadoraNome: c.transportadoraNome, valor: valorDoCte(c), notas: c.lido.chavesNfe.length }]
        : []
    ),
  }
}

/** O CT-e vinculado à nota, para abrir na tela, com o arquivo XML. null = não está vinculado a ela. */
export function cteDaNota(banco: Banco, r: Registro, cteId: string) {
  if (!freteNaNota(banco, r).ctes.some((c) => c.id === cteId)) return null
  const cte = (colecao(banco, 'ctesFocusRecebidos') as CteDaFocus[]).find((c) => c.id === cteId)!
  const xml = String(cte.xml)
  const lido = cte.lido!
  const ide = blocos(xml, 'ide')[0] ?? ''
  const emitente = blocos(xml, 'emit')[0] ?? ''
  const destino = blocos(xml, 'dest')[0] ?? ''
  const endereco = blocos(emitente, 'enderEmit')[0] ?? ''
  const local = (cidade: string, uf: string) => [tag(ide, cidade), tag(ide, uf)].filter(Boolean).join('/')
  const vencimentos = blocos(blocos(xml, 'cobr')[0] ?? '', 'dup').map((d) => tag(d, 'dVenc').split('-').reverse().join('/')).filter(Boolean)
  const remetente = tag(blocos(xml, 'rem')[0] ?? '', 'xNome')
  return {
    xml,
    visualizacao: {
      tipoDocumento: 'cte',
      chaveNfe: cte.chave,
      numero: lido.numero || numeroDaChave(cte.chave),
      serie: tag(ide, 'serie') || null,
      naturezaOperacao: tag(ide, 'natOp') || null,
      dataEmissao: lido.emitidoEm ?? cte.dataEmissao ?? null,
      emitente: { nome: lido.transportadoraNome, documento: lido.transportadoraCnpj || null, endereco: [tag(endereco, 'xLgr'), tag(endereco, 'nro'), tag(endereco, 'xMun'), tag(endereco, 'UF')].filter(Boolean).join(', ') || null },
      destinatario: { nome: tag(destino, 'xNome') || null, documento: documento(destino) || null },
      valorTotal: valorDoCte(cte),
      prazoPagamento: vencimentos.join(', ') || null,
      descricaoServico: [
        remetente && `Remetente: ${remetente}`,
        local('xMunIni', 'UFIni') && `Trajeto: ${local('xMunIni', 'UFIni')} até ${local('xMunFim', 'UFFim') || 'não informado'}`,
        `Notas transportadas: ${listaDeNumeros(lido.chavesNfe)}`,
        `Valor da prestação: ${reais(lido.valorPrestacao)}`,
      ]
        .filter(Boolean)
        .join('\n'),
      itens: [],
    },
  }
}

/** Motivo de quem seguiu com a entrada sem o CT-e, ou ''. */
export const motivoSemCte = (r: Registro) => String((r.entradaSemCte as { motivo?: string } | undefined)?.motivo ?? '')

/** Nota FOB sem CT-e só segue com o motivo escrito; ele fica na nota e no histórico. */
export function exigirMotivoSemCte(banco: Banco, r: Registro, corpo: Record<string, unknown>, usuario: Registro) {
  if (!faltaCte(banco, r)) return
  const motivo = String(corpo.motivoSemCte ?? '').trim().slice(0, 300)
  if (motivo.length < 5) throw new ErroRecebimentoCompra('O frete desta nota é por conta da empresa (FOB) e o CT-e ainda não chegou. Escreva o motivo para continuar sem ele.', 409)
  r.entradaSemCte = { motivo, por: String(usuario.nome ?? ''), em: agora() }
  evento(r, 'sem_cte', `Seguiu sem o CT-e do frete (FOB). Motivo: ${motivo}`, usuario)
}

export type NotaSemCte = {
  nota: Registro
  /** Último dia (AAAA-MM-DD) em que o sistema busca sozinho o CT-e desta nota. null = sem limite. */
  ate: string | null
  esperando: boolean
}

/** Notas FOB sem nenhum CT-e, tenham entrado ou não. Cada uma espera `dias` desde a emissão (null = até encontrar). */
export function notasFobSemCte(banco: Banco, desde: string, dias: number | null): NotaSemCte[] {
  const comCte = chavesComCte(colecao(banco, 'ctesFocusRecebidos') as CteDaFocus[])
  const hoje = hojeLocal()
  return colecao(banco, 'recebimentosCompra').flatMap((r) => {
    if (r.status === 'cancelado' || r.canceladaNaSefazEm) return []
    const emitida = [r.emitidaEm, r.createdAt].map((d) => String(d ?? '').slice(0, 10)).find((d) => !Number.isNaN(Date.parse(d))) ?? hoje
    if (emitida < desde && !(entrou(r) && String(r.entradaEm).slice(0, 10) >= desde)) return []
    if (freteDaNota(r) !== '1' || comCte.has(String(r.chaveAcesso))) return []
    const ate = dias === null ? null : new Date(Date.parse(emitida) + dias * 86_400_000).toISOString().slice(0, 10)
    return [{ nota: r, ate, esperando: !ate || hoje <= ate }]
  })
}
