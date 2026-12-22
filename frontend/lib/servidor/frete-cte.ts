/**
 * Frete de compra pago pela empresa (CT-e FOB): leitura do XML, vínculo com a NF-e, rateio no custo e
 * conta a pagar da transportadora. Quem traz os CT-e é lib/servidor/focus-ctes-recebidos.ts.
 *
 * O dinheiro só se mexe depois que alguém dá entrada na mercadoria (lancarFretes):
 *   - custo: o frete é dividido entre as notas do CT-e e entre os itens de cada uma, pelo valor, e entra
 *     no custo médio só da parte que ainda está no estoque. Vale igual para o CT-e que chega depois.
 *   - conta a pagar: uma por CT-e (ou por duplicata do CT-e), em nome da transportadora, sem repetir.
 * O frete entra cheio no custo: nenhum crédito de imposto é descontado.
 */
import { planoEhDespesa, planoEhSubgrupo, type PlanoCatalogo } from '@/lib/plano-financeiro'
import { colecao, novoId, type Banco, type Registro } from '@/lib/servidor/banco-json'
import { destinoDaNota } from '@/lib/servidor/destino-nota'
import { novaConta, proximoCodigo } from '@/lib/servidor/financeiro-vendas'
import type { DocumentoDaFocus } from '@/lib/servidor/focus-busca'
import { blocos, documento, tag } from '@/lib/servidor/xml-fiscal'
import { ErroRecebimentoCompra, esperado, evento, type ItemRecebimento } from '@/lib/servidor/recebimento-compras'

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
  /** O que a transportadora tem a receber (vRec). */
  valorReceber: number
  chavesNfe: string[]
}

/** Lê o XML do CT-e. null = não é um CT-e. */
export function lerXmlCte(xml: string): CteLido | null {
  const texto = String(xml ?? '')
  const chave = /<(?:\w+:)?infCte[^>]*\bId="CTe(\d{44})"/.exec(texto)?.[1]
  if (!chave) return null
  const ide = blocos(texto, 'ide')[0] ?? ''
  const emitente = blocos(texto, 'emit')[0] ?? ''
  const valores = blocos(texto, 'vPrest')[0] ?? blocos(texto, 'total')[0] ?? ''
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
    valorReceber: Number(tag(valores, 'vRec')) || Number(tag(valores, 'vTRec')) || 0,
    chavesNfe: [...new Set(notas)],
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

export type CteDaFocus = DocumentoDaFocus<CteLido> & {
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
export type Classificacao = { situacao: SituacaoCte; explicacao: string; notas: NotaDoCte[] }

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
export const valorDoCte = (cte: { lido: CteLido | null }) => r2(cte.lido?.valorReceber || cte.lido?.valorPrestacao || 0)

/** Quem paga o frete segundo a NF-e (modFrete), ou '' se o XML não foi guardado. */
const freteDaNota = (r: Registro) => /<(?:\w+:)?modFrete>\s*(\d)/.exec(String(r.xml ?? ''))?.[1] ?? ''

/** Decide se o CT-e é frete de compra pago pela empresa e a quais notas ele pertence. */
export function classificar(cte: Pick<CteDaFocus, 'situacao' | 'lido'>, notas: Map<string, Registro>, cnpjEmpresa: string): Classificacao {
  const responder = (situacao: SituacaoCte, explicacao: string, achadas: NotaDoCte[] = []): Classificacao => ({ situacao, explicacao, notas: achadas })
  if (cte.situacao.startsWith('cancel')) return responder('ignorado', 'Cancelado pela transportadora na SEFAZ.')
  if (cte.situacao.startsWith('deneg')) return responder('ignorado', 'Uso denegado pela SEFAZ: o CT-e não vale.')
  const lido = cte.lido
  if (!lido) return responder('lendo', 'Esperando o arquivo completo da Focus. O sistema tenta de novo sozinho.')

  // Nota emitida pela própria empresa (posições 7 a 20 da chave): é frete de venda ou devolução.
  const deCompra = lido.chavesNfe.filter((c) => c.slice(6, 20) !== cnpjEmpresa)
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

  if (lido.tipo === '1') return responder('conferir', 'CT-e complementar: acrescenta valor a outro CT-e. Confira a qual frete ele pertence.', achadas)
  if (lido.tipo === '2') return responder('conferir', 'CT-e de anulação: desfaz outro CT-e. Confira qual.', achadas)
  if (lido.tipo === '3' || lido.tipo === '6') return responder('conferir', 'CT-e que substitui outro. Confira para o frete não contar duas vezes.', achadas)
  if (!deCompra.length) return responder('conferir', 'A empresa paga este frete, mas o CT-e não traz a chave de nenhuma NF-e.')
  if (deCompra.length !== lido.chavesNfe.length) return responder('conferir', 'O CT-e junta notas de compra e notas emitidas pela própria empresa.', achadas)

  const recusadas = registros.filter((r) => r.status === 'cancelado' || r.canceladaNaSefazEm)
  if (recusadas.length) return responder('conferir', `A NF ${recusadas.map((r) => r.numeroNota).join(', ')} deste frete foi recusada ou cancelada.`, achadas)
  const outras = registros.filter((r) => freteDaNota(r) !== '1')
  if (outras.length) {
    return responder('conferir', `A empresa paga este CT-e, mas ${outras.map((r) => `na NF ${r.numeroNota} o frete está como ${ROTULO_FRETE[freteDaNota(r)] ?? 'não informado'}`).join('; ')}.`, achadas)
  }
  const comFrete = registros.filter((r) => itensDe(r).some((i) => Number(i.detalheCusto?.frete) > 0))
  if (comFrete.length) {
    return responder('conferir', `A NF ${comFrete.map((r) => r.numeroNota).join(', ')} já cobra frete dentro dela. Confira para o frete não contar duas vezes.`, achadas)
  }
  if (!(valorDoCte(cte) > 0)) return responder('conferir', 'O CT-e está sem valor a pagar.', achadas)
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
  /** Contas a pagar criadas. Marcadas aqui para não nascerem de novo se alguém excluir a conta. */
  contas: string[]
  em: string
}
export const fretesDe = (r: Registro) => (r.fretes as FreteLancado[] | undefined) ?? []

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
function lancarNoCusto(banco: Banco, r: Registro, valor: number): Pick<FreteLancado, 'noCusto' | 'foraDoCusto' | 'motivoFora' | 'produtoIds'> {
  const fora = (motivoFora: string) => ({ noCusto: 0, foraDoCusto: valor, motivoFora, produtoIds: [] as string[] })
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
    i.freteCtePorUnidade = r4((Number(i.freteCtePorUnidade) || 0) + partes[n] / quantidade(i))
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
    if (!(recebido > 0) || !(custo > 0)) continue
    const ultimaCompra = compradoDepois === 0
    if (ultimaCompra && Number(produto.ultimoCustoCompra) > 0 && pesos.some((p) => p > 0)) produto.ultimoCustoCompra = r4(Number(produto.ultimoCustoCompra) + frete / recebido)
    if (produto.controlaEstoque === false) {
      if (!ultimaCompra) continue
      produto.precoCusto = r4(custo + frete / recebido)
      noCusto += frete
    } else {
      // O que saiu, saiu do mais antigo: o que resta desta nota é o saldo menos o que foi comprado depois dela.
      const estoque = Number(produto.estoque) || 0
      const resta = Math.min(recebido, Math.max(0, estoque - compradoDepois))
      if (resta > 0) {
        const parte = (frete * resta) / recebido
        produto.precoCusto = r4(custo + parte / estoque)
        noCusto += parte
      }
    }
    produtoIds.push(produtoId)
  }
  noCusto = r2(noCusto)
  const foraDoCusto = r2(valor - noCusto)
  return { noCusto, foraDoCusto, motivoFora: foraDoCusto > 0 ? 'mercadoria que já saiu do estoque ou produto sem custo' : '', produtoIds }
}

/** O que falta lançar de um CT-e vinculado, e o que já foi lançado. */
export function situacaoDoLancamento(banco: Banco, cte: CteDaFocus, registros: Registro[]) {
  const daqui = (r: Registro) => fretesDe(r).filter((f) => f.cteId === cte.id)
  const contas = colecao(banco, 'contasAPagar').filter((c) => c.origem === 'cte' && c.origemId === cte.id)
  const partes = colecao(banco, 'recebimentosCompra').flatMap((r) => daqui(r).map((frete) => ({ nota: String(r.numeroNota ?? ''), frete })))
  const entradas = registros.filter(entrou)
  const semConta = entradas.length > 0 && !contas.length && !partes.some((p) => p.frete.contas.length)
  return {
    contas,
    partes,
    /** Notas que já entraram e ainda não receberam a sua parte do frete no custo. */
    semCusto: entradas.filter((r) => !daqui(r).length),
    semConta,
    faltaVencimento: semConta && !parcelasDoCte(cte),
  }
}

/** Há algo para lançar agora? (falta de vencimento não conta: depende de alguém informar) */
export function temFreteALancar(banco: Banco, cte: CteDaFocus, notas: Map<string, Registro>, cnpjEmpresa: string): boolean {
  if (!cte.lido || classificar(cte, notas, cnpjEmpresa).situacao !== 'vinculado') return false
  const falta = situacaoDoLancamento(banco, cte, cte.lido.chavesNfe.flatMap((c) => notas.get(c) ?? []))
  return falta.semCusto.length > 0 || (falta.semConta && !falta.faltaVencimento)
}

/** Lança o que falta de um CT-e vinculado. Pode ser chamada quantas vezes for: não repete nada. Devolve true se lançou algo. */
export function lancarFrete(banco: Banco, cte: CteDaFocus, notas: Map<string, Registro>, cnpjEmpresa: string): boolean {
  const lido = cte.lido
  if (!lido || classificar(cte, notas, cnpjEmpresa).situacao !== 'vinculado') return false
  const registros = lido.chavesNfe.flatMap((c) => notas.get(c) ?? [])
  const { semCusto, semConta, faltaVencimento } = situacaoDoLancamento(banco, cte, registros)
  const partes = ratear(valorDoCte(cte), registros.map((r) => itensDe(r).reduce((s, i) => s + (Number(i.valorTotal) || 0), 0) || Number(r.valorTotal) || 0))
  const usuario = { id: '', nome: 'Sistema' } as Registro
  for (const r of semCusto) {
    const valor = partes[registros.indexOf(r)]
    const custo = lancarNoCusto(banco, r, valor)
    r.fretes = [...fretesDe(r), { cteId: cte.id, cteNumero: lido.numero, transportadoraNome: lido.transportadoraNome, valor, ...custo, contas: [], em: agora() } satisfies FreteLancado]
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

/** Notas FOB que já entraram e não têm nenhum CT-e: o frete delas não está no custo. */
export function notasFobSemCte(banco: Banco, ctes: CteDaFocus[], desde: string): Registro[] {
  const comCte = chavesComCte(ctes)
  return colecao(banco, 'recebimentosCompra').filter((r) => entrou(r) && !r.canceladaNaSefazEm && String(r.entradaEm).slice(0, 10) >= desde && freteDaNota(r) === '1' && !comCte.has(String(r.chaveAcesso)))
}
